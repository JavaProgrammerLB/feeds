#!/usr/bin/env node
/**
 * Yihong's homepage Recent Posts list exposes a <time datetime> that is the
 * GitHub issue Updated time (article:modified_time). feed-me-up-scotty copies
 * that into each entry's retrieved timestamp, and the feed package writes it
 * only as Atom <updated> (there is no <published>). Readers that prefer
 * <published> fall back to <updated>, so this script replaces that timestamp
 * with the post page's article:published_time.
 *
 * Entry order and membership stay whatever the homepage scrape produced.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.cwd();
const XML_PATH = path.join(ROOT, "public", "yihong.xml");
const JSON_PATH = path.join(ROOT, "public", "yihong.json");
const ALL_XML_PATH = path.join(ROOT, "public", "all.xml");
const ALL_JSON_PATH = path.join(ROOT, "public", "all.json");

const ENTRY_RE = /<entry>([\s\S]*?)<\/entry>/g;
const UPDATED_RE = /<updated>[\s\S]*?<\/updated>/;
const DATE_PUBLISHED_LD_RE = /"datePublished"\s*:\s*"([^"]+)"/;

function metaPublishedTime(html) {
  const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!/\bproperty\s*=\s*["']article:published_time["']/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
    if (content) return content[1];
  }
  return null;
}

function entryBodies(xml) {
  ENTRY_RE.lastIndex = 0;
  return [...xml.matchAll(ENTRY_RE)].map((match) => match[1]);
}

function entryLink(body) {
  return body.match(/<link href="([^"]+)"/)?.[1] ?? null;
}

function assertYihongPost(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    throw new Error(`bad entry link: ${link}`);
  }
  if (url.hostname !== "blog.yihong0618.me" || !url.pathname.startsWith("/posts/")) {
    throw new Error(`unexpected yihong entry link: ${link}`);
  }
}

export function publishedTimeFromHtml(html, pageUrl) {
  const ld = html.match(DATE_PUBLISHED_LD_RE);
  const raw = metaPublishedTime(html) ?? ld?.[1];
  if (!raw) {
    throw new Error(`missing article:published_time on ${pageUrl}`);
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`unparseable article:published_time ${raw} on ${pageUrl}`);
  }
  return date.toISOString();
}

async function fetchText(url) {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, {
        redirect: "follow",
        headers: {
          accept: "text/html",
          "user-agent":
            "Mozilla/5.0 (compatible; feeds-yihong-dates/1.0; +https://feeds.yitianyigexiangfa.com/yihong.xml)",
        },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} for ${url}`);
      }
      const finalHost = new URL(response.url).hostname;
      if (finalHost !== "blog.yihong0618.me") {
        throw new Error(`${url} redirected to ${response.url}`);
      }
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
      }
    }
  }
  throw lastError;
}

async function mapPool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index], index);
    }
  }
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return results;
}

function patchXml(xml, linkToIso) {
  const seen = new Set();
  ENTRY_RE.lastIndex = 0;
  const out = xml.replace(ENTRY_RE, (block, body) => {
    const link = entryLink(body);
    if (!link || !linkToIso.has(link)) return block;
    if (!UPDATED_RE.test(body)) {
      throw new Error(`entry missing <updated>: ${link}`);
    }
    seen.add(link);
    const iso = linkToIso.get(link);
    const nextBody = body.replace(UPDATED_RE, `<updated>${iso}</updated>`);
    return `<entry>${nextBody}</entry>`;
  });
  return { xml: out, seen };
}

function requireAllLinks(seen, linkToIso, label) {
  const missing = [...linkToIso.keys()].filter((link) => !seen.has(link));
  if (missing.length > 0) {
    throw new Error(`${label} did not contain: ${missing.join(", ")}`);
  }
}

function patchJsonElements(data, linkToIso) {
  const elements = data?.elements;
  if (!Array.isArray(elements)) {
    throw new Error("feed json is missing elements");
  }
  const seen = new Set();
  for (const element of elements) {
    if (!element?.link || !linkToIso.has(element.link)) continue;
    const iso = linkToIso.get(element.link);
    const retrieved = Date.parse(iso);
    if (Number.isNaN(retrieved)) {
      throw new Error(`unparseable timestamp ${iso} for ${element.link}`);
    }
    element.retrieved = retrieved;
    seen.add(element.link);
  }
  return seen;
}

async function main() {
  if (!fs.existsSync(XML_PATH)) {
    console.log(`skip: ${XML_PATH} not found`);
    return;
  }

  const originalXml = fs.readFileSync(XML_PATH, "utf8");
  const bodies = entryBodies(originalXml);
  if (bodies.length === 0) {
    throw new Error("yihong.xml has no entries");
  }

  const links = bodies.map((body) => {
    const link = entryLink(body);
    if (!link) throw new Error("yihong entry missing link");
    assertYihongPost(link);
    return link;
  });

  const published = await mapPool(links, 4, async (link) => {
    const html = await fetchText(link);
    return publishedTimeFromHtml(html, link);
  });

  const linkToIso = new Map();
  for (let i = 0; i < links.length; i += 1) {
    const link = links[i];
    const iso = published[i];
    const previous = linkToIso.get(link);
    if (previous && previous !== iso) {
      throw new Error(`conflicting publish times for ${link}: ${previous} vs ${iso}`);
    }
    linkToIso.set(link, iso);
    const previousUpdated = bodies[i].match(UPDATED_RE)?.[0] ?? "";
    console.log(`${link} ${previousUpdated} -> <updated>${iso}</updated>`);
  }

  const { xml, seen } = patchXml(originalXml, linkToIso);
  requireAllLinks(seen, linkToIso, "yihong.xml");
  const rewrittenLinks = entryBodies(xml).map((body) => entryLink(body));
  if (rewrittenLinks.join("\n") !== links.join("\n")) {
    throw new Error("yihong.xml entry order or membership changed");
  }
  fs.writeFileSync(XML_PATH, xml);
  console.log(`yihong.xml: set ${seen.size} entry timestamps to article:published_time`);

  if (fs.existsSync(JSON_PATH)) {
    const data = JSON.parse(fs.readFileSync(JSON_PATH, "utf8"));
    const jsonSeen = patchJsonElements(data, linkToIso);
    requireAllLinks(jsonSeen, linkToIso, "yihong.json");
    fs.writeFileSync(JSON_PATH, JSON.stringify(data));
    console.log(`yihong.json: set ${jsonSeen.size} retrieved timestamps`);
  }

  if (fs.existsSync(ALL_XML_PATH)) {
    const allXml = fs.readFileSync(ALL_XML_PATH, "utf8");
    const patched = patchXml(allXml, linkToIso);
    requireAllLinks(patched.seen, linkToIso, "all.xml");
    fs.writeFileSync(ALL_XML_PATH, patched.xml);
    console.log(`all.xml: set ${patched.seen.size} yihong entry timestamps`);
  }

  if (fs.existsSync(ALL_JSON_PATH)) {
    const all = JSON.parse(fs.readFileSync(ALL_JSON_PATH, "utf8"));
    const allSeen = patchJsonElements(all, linkToIso);
    requireAllLinks(allSeen, linkToIso, "all.json");
    fs.writeFileSync(ALL_JSON_PATH, JSON.stringify(all));
    console.log(`all.json: set ${allSeen.size} yihong retrieved timestamps`);
  }
}

const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
