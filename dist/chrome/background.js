// Perandus Price Helper — background service worker.
//
// This is the one privileged piece: it holds host_permissions for
// pathofexile.com, so its fetches are exempt from the same-origin policy and
// carry the user's PoE cookies (their session + Cloudflare clearance). The page
// cannot do this; it can only ASK (via the content script) and RECEIVE.
//
// SECURITY: the page never supplies a URL — it supplies a trade query BODY plus
// {league, realm}, and the worker builds the trade URL itself from a fixed
// per-realm template. That keeps the extension from being an open fetch proxy.
//
// DESIGN: the SITE owns the entire query (what to search, which filters, sort).
// This worker knows nothing about item shapes or filters, so query/filter
// changes on the trade site are site deploys and never require patching here.
//
// RATE: every request to pathofexile.com goes through one serialized queue with
// a minimum gap, and we back off on 429 / X-Rate-Limit. Because queries run on
// the contributor's own account, strict self-throttling is what keeps their
// account from ever being flagged.

// Cross-browser: Firefox exposes promise-based `browser.*`; Chromium exposes
// `chrome.*` (promises in MV3). Prefer `browser` when present.
const api = (typeof browser !== 'undefined') ? browser : chrome;

const TRADE_ORIGIN = 'https://www.pathofexile.com';
const MIN_GAP_MS = 400;      // floor between any two PoE requests
const MAX_LISTINGS = 10;     // one fetch batch — enough for a floor, cheap on budget

// ---- serialized, rate-aware request queue -------------------------------
let chain = Promise.resolve();
let nextAllowedAt = 0;

function schedule(fn) {
  const run = chain.then(async () => {
    const wait = nextAllowedAt - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      return await fn();
    } finally {
      nextAllowedAt = Date.now() + MIN_GAP_MS;
    }
  });
  // keep the chain alive even if this link rejects
  chain = run.catch(() => {});
  return run;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Honor GGG's rate headers: if a window is near-full or we got a 429, push the
// next-allowed time out so the queue naturally paces itself.
function absorbRateHeaders(res) {
  if (res.status === 429) {
    // Relay exactly what GGG tells us. Retry-After is in seconds (the trade API
    // uses the integer form, not an HTTP date); parse it, but only treat it as
    // real when the header was present and numeric — never invent a value.
    const raw = res.headers.get('Retry-After');
    const parsed = raw == null ? NaN : parseFloat(raw);
    const retry = Number.isFinite(parsed) ? parsed : null;
    // Pace the queue regardless: use the stated wait, or a small default when
    // the header is missing so we still back off. The default is internal only.
    nextAllowedAt = Math.max(nextAllowedAt, Date.now() + (retry != null ? retry : 5) * 1000);
    return retry; // the stated seconds to wait, or null if GGG sent none
  }
  // X-Rate-Limit-Ip-State: "hits:period:restricted,..." — if any rule is close
  // to its cap, add a little extra spacing.
  const state = res.headers.get('X-Rate-Limit-Ip-State') || res.headers.get('X-Rate-Limit-Account-State');
  const rules = res.headers.get('X-Rate-Limit-Ip') || res.headers.get('X-Rate-Limit-Account');
  if (state && rules) {
    try {
      const used = state.split(',').map((s) => parseInt(s.split(':')[0], 10));
      const cap = rules.split(',').map((s) => parseInt(s.split(':')[0], 10));
      const tight = used.some((u, i) => cap[i] && u / cap[i] > 0.7);
      if (tight) nextAllowedAt = Math.max(nextAllowedAt, Date.now() + 1500);
    } catch (_) { /* header shape changed — ignore */ }
  }
}

// ---- the trade2 loop: search -> fetch -> raw listings --------------------
// Thin executor: lock the origin + path + realm, run the two-step
// search->fetch on the user's session, return the raw price-sorted listings.
// The site decides WHAT to search; we only decide WHERE (always the trade2 API).

// Per-realm endpoint shape. PoE2 lives under /api/trade2 with a realm segment +
// &realm= param; PoE1 lives under /api/trade with neither. The only trade-site
// coupling in the whole extension.
const REALM_API = {
  poe2: {
    search: (lg) => `${TRADE_ORIGIN}/api/trade2/search/poe2/${encodeURIComponent(lg)}`,
    fetch:  (ids, id) => `${TRADE_ORIGIN}/api/trade2/fetch/${ids.join(',')}?query=${id}&realm=poe2`,
    page:   (lg, id) => `${TRADE_ORIGIN}/trade2/search/poe2/${encodeURIComponent(lg)}/${id}`,
  },
  poe1: {
    search: (lg) => `${TRADE_ORIGIN}/api/trade/search/${encodeURIComponent(lg)}`,
    fetch:  (ids, id) => `${TRADE_ORIGIN}/api/trade/fetch/${ids.join(',')}?query=${id}`,
    page:   (lg, id) => `${TRADE_ORIGIN}/trade/search/${encodeURIComponent(lg)}/${id}`,
  },
};

async function priceCheck(payload) {
  const league = String(payload.league || '').trim();
  const ep = REALM_API[payload.realm] || REALM_API.poe2;
  const query = payload.query;
  if (!league) return { ok: false, error: 'missing league' };
  if (!query || typeof query !== 'object') return { ok: false, error: 'missing query' };

  // The site supplies the query BODY ({ query, sort, ... }); the worker builds
  // the URL from a fixed per-realm template + validated league, never the page.
  // 1) search
  const search = await schedule(async () => {
    const res = await fetch(ep.search(league), {
      method: 'POST',
      credentials: 'include',           // ride the user's PoE session
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(query),
    });
    const retryAfter = absorbRateHeaders(res);
    if (!res.ok) throw httpError(res.status, await safeText(res), retryAfter);
    return res.json();
  });

  // Which 10-id slice to fetch. Default 0 = the cheapest page (behavior
  // unchanged for every existing caller). The site pages DEEPER by passing
  // fetchOffset (10, 20, …) against the SAME query, so it can walk past a
  // query it can no longer grow (e.g. a huge NOT block near the complexity
  // limit) one page at a time. `total` is the id-list length, so the caller
  // knows when it has reached the end.
  const all = Array.isArray(search.result) ? search.result : [];
  const offset = (Number.isInteger(payload.fetchOffset) && payload.fetchOffset > 0) ? payload.fetchOffset : 0;
  const ids = all.slice(offset, offset + MAX_LISTINGS);
  const total = all.length;
  const tradeUrl = ep.page(league, search.id);
  if (ids.length === 0) {
    return { ok: true, listings: [], total, offset, tradeUrl, at: Date.now() };
  }

  // 2) fetch the cheapest batch
  const fetchUrl = ep.fetch(ids, search.id);
  const detail = await schedule(async () => {
    const res = await fetch(fetchUrl, { credentials: 'include' });
    const retryAfter = absorbRateHeaders(res);
    if (!res.ok) throw httpError(res.status, await safeText(res), retryAfter);
    return res.json();
  });

  // 3) return the raw fetch listings VERBATIM, in the API's price-sorted order.
  //    The worker interprets nothing — the site reads price/currency/any field,
  //    so reading a different field later never needs an extension patch.
  return { ok: true, listings: Array.isArray(detail.result) ? detail.result : [], total, offset, tradeUrl, at: Date.now() };
}

function httpError(status, text, retryAfter) {
  const e = new Error(`PoE trade API ${status}`);
  e.status = status;
  e.detail = text ? text.slice(0, 300) : '';
  // Seconds the user must wait before retrying, exactly as GGG's Retry-After
  // stated it (429 only; null/absent when it sent none). The page UI reads
  // this to show how long the wait is, whatever GGG says it is.
  if (retryAfter != null) e.retryAfter = retryAfter;
  return e;
}
async function safeText(res) { try { return await res.text(); } catch (_) { return ''; } }

// ---- enable / disable (toolbar icon toggle) ------------------------------
// There is no popup: clicking the toolbar icon flips the helper on/off. When
// off, the content script stops answering the detect ping (so the site hides
// its ↻ buttons) and the background refuses any lookup. The state persists in
// local storage and is reflected on the icon as a badge + tooltip.
const ENABLED_KEY = 'enabled';
async function isEnabled() {
  try { const o = await api.storage.local.get(ENABLED_KEY); return o[ENABLED_KEY] !== false; }
  catch (_) { return true; }   // default on
}
async function reflect(enabled) {
  try {
    await api.action.setBadgeText({ text: enabled ? '' : 'off' });
    await api.action.setBadgeBackgroundColor({ color: '#555' });
    await api.action.setTitle({
      title: `Perandus Price Helper — ${enabled ? 'on (click to disable)' : 'off (click to enable)'}`,
    });
  } catch (_) { /* action API unavailable — ignore */ }
}
api.action.onClicked.addListener(async () => {
  const next = !(await isEnabled());
  try { await api.storage.local.set({ [ENABLED_KEY]: next }); } catch (_) {}
  await reflect(next);
});
isEnabled().then(reflect);   // show current state whenever the worker starts

// ---- message entry point -------------------------------------------------
// The content-script bridge forwards price-check requests here. Refuse while
// the helper is toggled off; otherwise run the lookup on the user's session.
api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'PERANDUS_PRICE_CHECK') return false;
  isEnabled().then((on) => {
    if (!on) { sendResponse({ ok: false, error: 'helper disabled' }); return; }
    priceCheck(msg.payload || {})
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, error: e.message, status: e.status, detail: e.detail, retryAfter: e.retryAfter }));
  });
  return true; // async response
});
