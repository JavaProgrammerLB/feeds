#!/usr/bin/env node
/**
 * limboy.me/articles shows relative times ("3 天前"). feed-me-up-scotty
 * cannot parse those, so it stamps "now". The absolute time is the Astro
 * island `created` field. Rewrite <updated> / retrieved from that field.
 *
 * Runs after generation. A successful run still refreshes dates: it reads
 * the live page, it does not copy the previous JSON (CI_PAGES_URL points
 * at example.invalid so scotty cannot do that either).
 *
 *   node scripts/fix-limboy-dates.mjs [publicDir]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  articleIdFromHref,
  listArticleDates,
} from "./limboy-articles.mjs";
import { fetchArticlesHtml } from "./check-limboy-articles.mjs";

const DEFAULT_URL = "https://limboy.me/articles";

export function applyDatesToXml(xml, dates) {
  let fixed = 0;
  let missed = 0;
  const out = xml.replace(
    /<(entry|item)(\s[^>]*)?>([\s\S]*?)<\/\1>/g,
    (block, tag, attrs = "", body) => {
      const link =
        body.match(/<link\b[^>]*\bhref="([^"]+)"/)?.[1] ??
        body.match(/<link>([^<]+)<\/link>/)?.[1] ??
        body.match(/<id>([^<]+)<\/id>/)?.[1] ??
        body.match(/<guid[^>]*>([^<]+)<\/guid>/)?.[1];
      const id = link ? articleIdFromHref(link) : null;
      if (!id) return block;
      const iso = dates.get(id);
      if (!iso) {
        missed += 1;
        return block;
      }
      fixed += 1;
      let next = body;
      if (/<updated>[\s\S]*?<\/updated>/.test(next)) {
        next = next.replace(
          /<updated>[\s\S]*?<\/updated>/,
          `<updated>${iso}</updated>`
        );
      } else if (/<pubDate>[\s\S]*?<\/pubDate>/.test(next)) {
        next = next.replace(
          /<pubDate>[\s\S]*?<\/pubDate>/,
          `<pubDate>${iso}</pubDate>`
        );
      }
      return `<${tag}${attrs}>${next}</${tag}>`;
    }
  );
  return { xml: out, fixed, missed };
}

export function applyDatesToElements(elements, dates) {
  let fixed = 0;
  let missed = 0;
  if (!Array.isArray(elements)) return { fixed, missed };
  for (const element of elements) {
    const id = articleIdFromHref(element?.link ?? "");
    if (!id) continue;
    const iso = dates.get(id);
    if (!iso) {
      missed += 1;
      continue;
    }
    element.retrieved = Date.parse(iso);
    fixed += 1;
  }
  return { fixed, missed };
}

async function fetchWithRetry(url, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetchArticlesHtml(url);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
      }
    }
  }
  throw lastError;
}

function patchXmlFile(filePath, dates) {
  if (!fs.existsSync(filePath)) return null;
  const original = fs.readFileSync(filePath, "utf8");
  const result = applyDatesToXml(original, dates);
  fs.writeFileSync(filePath, result.xml);
  console.log(
    `${path.basename(filePath)}: updated ${result.fixed} entry dates` +
      (result.missed ? `, missing ${result.missed}` : "")
  );
  return result;
}

function patchJsonFile(filePath, dates) {
  if (!fs.existsSync(filePath)) return null;
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const elements = Array.isArray(data.elements)
    ? data.elements
    : Array.isArray(data)
      ? data
      : null;
  const result = applyDatesToElements(elements, dates);
  fs.writeFileSync(filePath, JSON.stringify(data));
  console.log(
    `${path.basename(filePath)}: updated ${result.fixed} retrieved timestamps` +
      (result.missed ? `, missing ${result.missed}` : "")
  );
  return result;
}

function runningAsCli() {
  const self = fileURLToPath(import.meta.url);
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === self;
}

if (runningAsCli()) {
  const publicDir = path.resolve(process.argv[2] ?? path.join(process.cwd(), "public"));
  const xmlPath = path.join(publicDir, "limboy.xml");
  if (!fs.existsSync(xmlPath)) {
    console.log(`skip: ${xmlPath} not found`);
    process.exit(0);
  }

  const jsonPath = path.join(publicDir, "limboy.json");
  let pageUrl = DEFAULT_URL;
  if (fs.existsSync(jsonPath)) {
    const meta = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    if (typeof meta.url === "string" && meta.url) pageUrl = meta.url;
  }

  try {
    const html = await fetchWithRetry(pageUrl);
    const dates = listArticleDates(html);
    if (dates.size === 0) {
      console.error(`no article created dates in ${pageUrl}`);
      process.exit(1);
    }
    const limboyXml = patchXmlFile(xmlPath, dates);
    const limboyJson = patchJsonFile(jsonPath, dates);
    const allXml = patchXmlFile(path.join(publicDir, "all.xml"), dates);
    const allJson = patchJsonFile(path.join(publicDir, "all.json"), dates);
    const missed =
      (limboyXml?.missed ?? 0) +
      (limboyJson?.missed ?? 0) +
      (allXml?.missed ?? 0) +
      (allJson?.missed ?? 0);
    const fixed = limboyXml?.fixed ?? 0;
    if (fixed < 1 || missed > 0) {
      process.exit(1);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
