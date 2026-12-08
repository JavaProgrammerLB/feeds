#!/usr/bin/env node
/**
 * Stop a shifted scotty write from being deployed.
 *
 * feed-me-up-scotty@1.10.0 pairs feedsData[i] with feedConfigs[i] after
 * null feeds have been removed. Each public/<id>.xml must exist, its
 * channel title must equal the toml title, its feed id must equal the
 * toml url, and it must contain at least one entry.
 *
 *   node scripts/verify-feed-alignment.mjs [feeds.toml] [publicDir]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeHtml } from "./limboy-articles.mjs";

export function unescapeTomlString(value) {
  return value.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}

export function parseFeedConfigs(toml) {
  const feeds = [];
  let current = null;
  for (const rawLine of toml.split(/\n/)) {
    const line = rawLine.trim();
    const section = line.match(/^\[([A-Za-z0-9_-]+)\]$/);
    if (section) {
      if (current && current.id !== "default") feeds.push(current);
      current = { id: section[1], title: section[1], url: "" };
      continue;
    }
    if (!current || !line || line.startsWith("#")) continue;
    const title = line.match(/^title\s*=\s*"(.*)"\s*$/);
    if (title) current.title = unescapeTomlString(title[1]);
    const url = line.match(/^url\s*=\s*"(.*)"\s*$/);
    if (url && !current.url) current.url = unescapeTomlString(url[1]);
  }
  if (current && current.id !== "default") feeds.push(current);
  return feeds;
}

function firstText(xml, tag) {
  const match = xml.match(
    new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i")
  );
  if (!match) return "";
  return decodeHtml(match[2]).replace(/\s+/g, " ").trim();
}

export function readFeedIdentity(xml) {
  const head = xml.split(/<entry[\s>]/i)[0].split(/<item[\s>]/i)[0];
  const title = firstText(head, "title");
  const id = firstText(head, "id") || firstText(head, "link");
  const entries =
    xml.match(/<entry[\s>]/gi)?.length ??
    xml.match(/<item[\s>]/gi)?.length ??
    0;
  return { title, id, entries };
}

export function normalizeUrl(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    url.hash = "";
    const href = url.href;
    if (href.endsWith("/") && url.pathname !== "/") return href.slice(0, -1);
    return href;
  } catch {
    return trimmed.replace(/\/$/, "");
  }
}

export function verifyFeedFiles(toml, files) {
  const configs = parseFeedConfigs(toml);
  const errors = [];
  if (configs.length === 0) errors.push("feeds.toml has no feed tables");
  for (const config of configs) {
    const name = `${config.id}.xml`;
    const xml = files.get(name);
    if (typeof xml !== "string") {
      errors.push(`${name} missing`);
      continue;
    }
    const identity = readFeedIdentity(xml);
    if (identity.title !== config.title) {
      errors.push(
        `${name} title ${JSON.stringify(identity.title)} != ${JSON.stringify(config.title)}`
      );
    }
    if (!config.url) {
      errors.push(`${config.id} has no url in feeds.toml`);
    } else if (normalizeUrl(identity.id) !== normalizeUrl(config.url)) {
      errors.push(
        `${name} id ${JSON.stringify(identity.id)} != ${JSON.stringify(config.url)}`
      );
    }
    if (identity.entries < 1) {
      errors.push(`${name} has no entries`);
    }
  }
  return errors;
}

export function verifyDirectory(tomlPath, publicDir) {
  const toml = fs.readFileSync(tomlPath, "utf8");
  const configs = parseFeedConfigs(toml);
  const files = new Map();
  for (const config of configs) {
    const name = `${config.id}.xml`;
    const filePath = path.join(publicDir, name);
    if (!fs.existsSync(filePath)) continue;
    files.set(name, fs.readFileSync(filePath, "utf8"));
  }
  return verifyFeedFiles(toml, files);
}

function runningAsCli() {
  const self = fileURLToPath(import.meta.url);
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === self;
}

if (runningAsCli()) {
  const tomlPath = path.resolve(process.argv[2] ?? "feeds.toml");
  const publicDir = path.resolve(process.argv[3] ?? "public");
  const errors = verifyDirectory(tomlPath, publicDir);
  if (errors.length === 0) {
    const count = parseFeedConfigs(fs.readFileSync(tomlPath, "utf8")).length;
    console.log(`feed alignment ok (${count} feeds)`);
  } else {
    for (const error of errors) console.error(error);
    process.exit(1);
  }
}
