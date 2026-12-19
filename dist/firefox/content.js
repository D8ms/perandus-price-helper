// Perandus Price Helper — content script (bridge).
//
// Injected ONLY on our own domains (see manifest matches). It is the only way
// the page can reach the privileged background worker, and it is deliberately
// dumb: it relays a narrow, namespaced message shape and nothing else.
//
// Isolated-world note: variables this script sets on `window` are NOT visible
// to the page's own JS. So detection is a ping/pong over window.postMessage,
// not a window flag.
//
//   page  --postMessage({type:'PERANDUS_PING'})-->            content (replies PONG)
//   page  --postMessage({type:'PERANDUS_PRICE_CHECK', id, payload})--> content
//   content --chrome.runtime.sendMessage--> background --> content
//   content --postMessage({type:'PERANDUS_PRICE_RESULT', id, result})--> page

(function () {
  // Firefox: promise-based `browser.*`; Chromium: `chrome.*`.
  const api = (typeof browser !== 'undefined') ? browser : chrome;

  window.addEventListener('message', (event) => {
    // Only trust messages from this same window (the page), with our namespace.
    if (event.source !== window) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'PERANDUS_PING') {
      // Announce ourselves only when enabled, so the site hides its ↻ buttons
      // while the helper is toggled off (default on; still PONG if the read
      // fails, so a storage hiccup never silently disables the tool).
      const pong = () => window.postMessage({ type: 'PERANDUS_PONG' }, window.location.origin);
      try {
        api.storage.local.get('enabled').then((o) => { if (o.enabled !== false) pong(); }, pong);
      } catch (_) { pong(); }
      return;
    }

    if (data.type === 'PERANDUS_PRICE_CHECK') {
      const id = data.id;

      // Require a recent real user gesture in this page before touching the
      // user's trade session. A genuine click on a Perandus button produces
      // transient activation; a script firing on an idle page (an ad, injected
      // or compromised code) has none and is refused here. This does NOT prove
      // the click landed on our button — activation is a ~5s window for ANY
      // gesture — but it stops autonomous/background lookups, which is the case
      // that could quietly burn a contributor's trade rate limit. Every real
      // caller posts its request synchronously inside the click handler (the
      // "fetch whole pool" batch included — its pacing happens later in the
      // background queue), so the honest path is never rejected. Enforced only
      // where the API exists, so older engines degrade to prior behavior.
      const ua = (typeof navigator !== 'undefined') && navigator.userActivation;
      if (ua && !ua.isActive) {
        window.postMessage(
          { type: 'PERANDUS_PRICE_RESULT', id, result: { ok: false, error: 'ignored: no user gesture' } },
          window.location.origin,
        );
        return;
      }

      // The page sends { league, query, realm? }. The background builds the URL
      // itself from a fixed per-realm template — the page can never specify one.
      const payload = data.payload && typeof data.payload === 'object' ? data.payload : {};
      // Promise form works on both Chromium (MV3) and Firefox (browser.*); the
      // callback form is Chromium-only, so avoid it.
      Promise.resolve(api.runtime.sendMessage({ type: 'PERANDUS_PRICE_CHECK', payload }))
        .then((result) => {
          window.postMessage({ type: 'PERANDUS_PRICE_RESULT', id, result }, window.location.origin);
        })
        .catch((err) => {
          window.postMessage(
            { type: 'PERANDUS_PRICE_RESULT', id, result: { ok: false, error: err && err.message || 'send failed' } },
            window.location.origin,
          );
        });
    }
  });
})();
