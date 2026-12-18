// Popup test surface. Proves the search -> fetch -> floor loop end to end in
// the user's own session, with zero changes to the live site. Talks straight to
// the background worker (popups are extension pages, so no content-script
// bridge is needed here).

// Firefox: promise-based `browser.*`; Chromium: `chrome.*` (promises in MV3).
const api = (typeof browser !== 'undefined') ? browser : chrome;

const SAMPLES = [
  { name: 'Morior Invictus', base: 'Grand Regalia' },
  { name: 'The Pandemonius', base: 'Lapis Amulet' },
  { name: "Xoph's Blood", base: 'Amber Amulet' },
  { name: 'Beyond Reach', base: 'Visceral Quiver' },
  { name: 'Ingenuity', base: 'Utility Belt' },
];

const $ = (id) => document.getElementById(id);

const samplesEl = $('samples');
for (const s of SAMPLES) {
  const b = document.createElement('button');
  b.textContent = s.name;
  b.onclick = () => { $('name').value = s.name; $('base').value = s.base; };
  samplesEl.appendChild(b);
}

$('go').addEventListener('click', run);

// Build the trade query here (the extension is a dumb executor — callers own
// the query). Unid, instant-buyout, cheapest first.
function buildQuery(name, base) {
  const q = { status: { option: 'securable' } };
  if (name) q.name = name;
  if (base) q.type = base;
  q.filters = { misc_filters: { filters: { identified: { option: 'false' } } } };
  return { query: q, sort: { price: 'asc' } };
}

async function run() {
  const name = $('name').value.trim();
  const base = $('base').value.trim();
  if (!name && !base) {
    return render({ ok: false, error: 'Enter a name or base (or click a sample).' });
  }
  const payload = { league: $('league').value, query: buildQuery(name, base) };
  $('go').disabled = true;
  $('out').innerHTML = '<span class="meta">Fetching…</span>';
  try {
    const result = await api.runtime.sendMessage({ type: 'PERANDUS_PRICE_CHECK', payload });
    render(result);
  } catch (e) {
    render({ ok: false, error: e.message });
  } finally {
    $('go').disabled = false;
  }
}

function render(r) {
  if (!r || !r.ok) {
    const extra = r && r.status ? ` (HTTP ${r.status})` : '';
    const detail = r && r.detail ? '\n' + r.detail : '';
    $('out').innerHTML = `<div class="err">✗ ${esc((r && r.error) || 'failed')}${extra}${esc(detail)}</div>`;
    return;
  }
  // The worker returns raw listings; the popup (a caller, like the site) reads
  // price/currency off them itself. Already price-sorted ascending by the API.
  const prices = (r.listings || [])
    .map((row) => row && row.listing && row.listing.price)
    .filter((p) => p && typeof p.amount === 'number' && p.currency)
    .map((p) => ({ amount: p.amount, currency: p.currency }));
  if (prices.length === 0) {
    $('out').innerHTML = `<div class="meta">No instant-buyout listings found. <a href="${r.tradeUrl}" target="_blank">open on trade ↗</a></div>`;
    return;
  }
  const floor = prices[0];
  const next = prices.slice(1, 4).map((p) => `${fmt(p.amount)} ${p.currency}`).join(' · ');
  $('out').innerHTML = `
    <div class="floor">${fmt(floor.amount)} ${esc(floor.currency)}</div>
    <div class="meta">cheapest of ${prices.length} fetched${r.total > prices.length ? ` (${r.total}+ listed)` : ''}
      ${next ? '· next: ' + esc(next) : ''}</div>
    <div class="meta"><a href="${r.tradeUrl}" target="_blank">open on trade ↗</a></div>`;
}

const fmt = (n) => (Number.isInteger(n) ? n : +n.toFixed(2));
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
