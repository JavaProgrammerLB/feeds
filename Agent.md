# Feed configuration notes

This repo uses Feed me up, Scotty! to generate RSS feeds from web pages using CSS selectors defined in `feeds.toml`.

## Limboy blog feed

- Table: `[limboy]`
- Source: https://limboy.me/articles
- Scope: long-form posts. `https://limboy.me/posts` is the short-post timeline (photos and one-liners) and is not this feed.
- Selectors:
  - `entrySelector = "a[href^='/articles/']:has(h2)"` (the card link; the date link beside it has no `h2`)
  - `titleSelector = "h2"`
  - `linkSelector = "*"`
  - `contentSelector = "p"`
  - `waitUntil = "domcontentloaded"`
  - `waitForSelector = "a[href^='/articles/'] h2"`
- The visible time is relative (`3 天前`). `scripts/fix-limboy-dates.mjs` rewrites `<updated>` from the `created` field in each Astro island's props. That read happens on every run, so dates still refresh while `CI_PAGES_URL` points at `https://example.invalid/`.

## Failed sources

`[default] onFail = "error"`. scotty 1.10.0 drops a null feed and then names files with `feedConfigs[i]`, which shifts every later file. `onFail = "stale"` returns null in this workflow because `CI_PAGES_URL=https://example.invalid/` cannot serve the previous JSON. `error` aborts before any file is written. The workflow retries that command, and `scripts/verify-feed-alignment.mjs` refuses to deploy if a file is missing, empty, or paired with the wrong channel title / id.

Successful runs still republish dates parsed from the page: scotty only keeps old dates when it can download `<id>.json` from `CI_PAGES_URL`.

## How to generate locally (optional)

Requires Node.js.

```bash
node --test scripts/*.test.mjs
node scripts/check-limboy-articles.mjs

# Install the Firefox build scotty launches, then prove limboy.xml only:
npx playwright install --with-deps firefox
node scripts/prove-limboy-feed.mjs

# Full site (every source in feeds.toml):
CI_PAGES_URL=https://example.invalid/ npx feed-me-up-scotty
node scripts/fix-yadongxie-dates.mjs
node scripts/fix-limboy-dates.mjs
node scripts/verify-feed-alignment.mjs
```

Generated XML feeds are written to `public/`.
