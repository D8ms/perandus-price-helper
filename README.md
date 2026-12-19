# Perandus Price Helper

A small browser extension in support of [Perandus Ledger](https://xddbsns.com)
that automates the logging and sharing of your manual price checks.
Price checks are performed against the official PoE trade API in your own session.

PoE2 has no public stash-tab API, so there's no automatic market price for
uniques/gear the way PoE1 tools do. This extension fills that gap: when you click the
↻ button next to an item on Perandus Ledger, it runs the trade search **on your
account**, reads the cheapest listings, and pins the floor.

It is the same kind of tool as Awakened PoE Trade / Exiled Exchange: it uses the
sanctioned trade API, honors rate limits, and runs a lookup only in response to
a click.

## Privacy

- It talks to **one** site: `pathofexile.com` (the trade API).
- It uses **your existing PoE login** via browser cookies; it never sees
  passwords or sensitive information like session tokens.
- No analytics; the only details sent are trade API requests and responses.
- It only runs its on-page button on `xddbsns.com`.
- A lookup only fires on a genuine click of the ↻ button.

## Install

This extension is not on web stores. Installation is manual and fast.
Works on Windows, macOS, and Linux.

**Get the files** one of two ways:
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
src/            shared source (background worker, content bridge)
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
permission). The page never hands it a URL — only `{league, query, realm}` — so it
can't be used as a general cross-origin fetch proxy. All trade requests go
through one serialized, rate-limit-aware queue.
