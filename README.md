# Perandus Price Helper

A small browser extension that price-checks Path of Exile 2 drops against the
**official PoE2 trade API in your own logged-in session**, and feeds the result
back to [Perandus Ledger](https://xddbsns.com) as a market floor.

PoE2 has no public stash-tab API, so there's no automatic market price for
uniques/gear the way PoE1 has. This extension fills that gap: when you click the
↻ button next to a drop on Perandus Ledger, it runs the trade search **on your
account**, reads the cheapest listings, and pins the floor. Because every
contributor's lookups run on their own session, the work is spread across many
players instead of hammering one server — that's the whole point.

It is the same kind of tool as Awakened PoE Trade / Exiled Exchange: it uses the
sanctioned trade API, honors rate limits, and only ever acts when you click.

## Privacy

- It talks to **one** site: `pathofexile.com` (the trade API). Nothing else.
- It uses **your existing PoE login** (cookies) — there's no account setup, and
  it never sees or stores your password or session token.
- It stores a small price cache in the browser's local extension storage. No
  analytics, no external servers of its own.
- It only runs its on-page button on `xddbsns.com` (and `localhost` for devs).

## Install

The extension isn't in the web stores yet — install it unpacked (takes a minute).
Works on Windows, macOS, and Linux — it's the same files on every OS.

**Get the files** either way:
- **Ready-made zips (easiest):** grab `chrome.zip` or `firefox.zip` from the
  [latest release](https://github.com/D8ms/perandus-price-helper/releases/latest).
- **Or** clone/download this repo and use the `dist/chrome` / `dist/firefox` folders.

### Chrome / Edge / Brave / Opera (Chromium)

1. If you downloaded `chrome.zip`, unzip it (you'll get a `chrome` folder).
2. Go to `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and choose the **`chrome`** folder (from the zip, or
   `dist/chrome` in a clone).
5. Make sure you're logged into [pathofexile.com](https://www.pathofexile.com) in
   the same browser.

### Firefox

1. Go to `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and choose **`firefox.zip`** directly (or, in
   a clone, `dist/firefox/manifest.json`).
3. Open the extension's details and **grant it access to `pathofexile.com`**
   (Firefox treats that permission as optional — without it the lookups can't
   run). It may also prompt you on the first lookup.
4. Make sure you're logged into pathofexile.com in the same browser.

> A temporary add-on is removed when Firefox restarts — reload it from
> `about:debugging` each session until a signed build is published.

Once installed, open a priced page on Perandus Ledger: the ↻ buttons appear, and
clicking one fills the floor from trade.

## Using it

- **↻** next to a drop — fetch the cheapest instant-buyout floor and pin it.
- **↻ floors** on a section header — fetch the whole pool at once (rate-paced).
- If the only listings found are off-currency (chance/annul), the button becomes
  **↻ ex/d** to retry constrained to Exalted or Divine Orbs.

## For developers

```
src/            shared source (background worker, content bridge, popup)
manifests/      per-browser manifest.json (chrome.json, firefox.json)
build.mjs       assembles dist/<browser>/ — zero dependencies
dist/           built, loadable extensions (committed so testers need no build)
```

Edit `src/` or a manifest, then:

```sh
node build.mjs      # rebuilds dist/chrome and dist/firefox
```

Commit the regenerated `dist/` so testers can keep loading unpacked without a
toolchain.

### How it works

```
Perandus page  --postMessage-->  content.js  --runtime msg-->  background worker
                                                                   │ fetch (host permission
                                                                   │  → no CORS; your cookies → session)
                                                                   ▼
                                                   pathofexile.com/api/trade2
```

The background worker is the only privileged piece (it holds the host
permission). The page never hands it a URL — only `{name, base, league}` — so it
can't be used as a general cross-origin fetch proxy. All trade requests go
through one serialized, rate-limit-aware queue.
