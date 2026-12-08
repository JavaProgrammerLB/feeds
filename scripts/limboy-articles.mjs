/**
 * Helpers for the current limboy.me /articles page.
 *
 * A post card is <a href="/articles/{id}">…<h2>title</h2>…</a>.
 * The sibling date link ("3 天前") has the same href and no h2.
 * The absolute timestamp is only in the Astro island props attribute
 * (`created`), which feed-me-up-scotty cannot read: it uses element text
 * or a datetime attribute.
 */

export function decodeHtml(text) {
  return String(text)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function stripTags(html) {
  return decodeHtml(String(html).replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

export function isArticlePath(href) {
  try {
    const url = new URL(href, "https://limboy.me");
    return (
      url.hostname === "limboy.me" && url.pathname.startsWith("/articles/")
    );
  } catch {
    return false;
  }
}

/** Article id from /articles/{id}, or null for rss.xml and other paths. */
export function articleIdFromHref(href) {
  try {
    const url = new URL(href, "https://limboy.me");
    const match = url.pathname.match(/^\/articles\/([A-Za-z0-9]+)\/?$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Cards matching `a[href^='/articles/']:has(h2)`.
 * @returns {{ href: string, title: string }[]}
 */
export function listArticleCards(html) {
  const cards = [];
  const re = /<a\b([^>]*?)>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(re)) {
    const hrefMatch = match[1].match(
      /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i
    );
    const href = hrefMatch?.[1] ?? hrefMatch?.[2];
    if (!href || !isArticlePath(href)) continue;
    if (!articleIdFromHref(href)) continue;
    const heading = match[2].match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    if (!heading) continue;
    const title = stripTags(heading[1]);
    if (!title) continue;
    cards.push({ href, title });
  }
  return cards;
}

/** `2026-12-05 14:03:40.340Z` -> ISO, or null. */
export function parseCreated(raw) {
  const iso = String(raw).trim().replace(" ", "T");
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * Post id -> created ISO.
 * The first `created` on an article island is the post; a later one is the
 * author account and is ignored.
 * @returns {Map<string, string>}
 */
export function listArticleDates(html) {
  const dates = new Map();
  const re = /<astro-island\b[^>]*\bprops="([^"]*)"/gi;
  for (const match of html.matchAll(re)) {
    const props = decodeHtml(match[1]);
    const type = props.match(/"type":\[0,"([^"]*)"\]/);
    if (!type || type[1] !== "article") continue;
    const id = props.match(/"id":\[0,"([^"]+)"\]/);
    const created = props.match(/"created":\[0,"([^"]+)"\]/);
    if (!id || !created) continue;
    const iso = parseCreated(created[1]);
    if (!iso) continue;
    dates.set(id[1], iso);
  }
  return dates;
}
