#!/usr/bin/env node
/**
 * Generate only the limboy feed with feed-me-up-scotty, backfill dates,
 * and check limboy.xml. Other sources are not fetched.
 *
 *   npx playwright install --with-deps firefox
 *   node scripts/prove-limboy-feed.mjs
 *   node scripts/prove-limboy-feed.mjs '读《斯通纳》'
 *
 * Extra arguments are titles that must appear in the generated feed.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeHtml } from "./limboy-articles.mjs";
import { readFeedIdentity } from "./verify-feed-alignment.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function extractSections(toml, ids) {
  const wanted = new Set(ids);
  const lines = toml.split(/\n/);
  const chunks = [];
  let buffer = [];
  let keep = false;
  const flush = () => {
    if (keep && buffer.length > 0) chunks.push(buffer.join("\n").trimEnd());
    buffer = [];
  };
  for (const line of lines) {
    const section = line.match(/^\[([^\]]+)\]\s*$/);
    if (section) {
      flush();
      keep = wanted.has(section[1]);
    }
    if (keep) buffer.push(line);
  }
  flush();
  return `${chunks.join("\n\n")}\n`;
}

function entryTitles(xml) {
  const titles = [];
  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const title = match[1].match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (title) titles.push(decodeHtml(title[1]).replace(/\s+/g, " ").trim());
  }
  return titles;
}

function entryUpdated(xml) {
  const stamps = [];
  for (const match of xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const updated = match[1].match(/<updated>([^<]+)<\/updated>/i);
    if (updated) stamps.push(Date.parse(updated[1]));
  }
  return stamps;
}

function run(cmd, args, options) {
  const result = spawnSync(cmd, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runningAsCli() {
  const self = fileURLToPath(import.meta.url);
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === self;
}

if (runningAsCli()) {
  const expectedTitles = process.argv.slice(2);
  const source = fs.readFileSync(path.join(repoRoot, "feeds.toml"), "utf8");
  const mini = extractSections(source, ["default", "limboy"]);
  if (!mini.includes("[limboy]") || !mini.includes('onFail = "error"')) {
    console.error("could not extract [default] and [limboy] from feeds.toml");
    process.exit(1);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "limboy-feed-"));
  fs.writeFileSync(path.join(dir, "feeds.toml"), mini);
  console.log(`generating limboy feed in ${dir}`);
  run("npx", ["--yes", "feed-me-up-scotty", "feeds.toml"], {
    cwd: dir,
    env: {
      ...process.env,
      CI: "true",
      CI_PAGES_URL: "https://example.invalid/",
    },
  });
  run(process.execPath, [path.join(repoRoot, "scripts/fix-limboy-dates.mjs"), path.join(dir, "public")]);
  run(process.execPath, [
    path.join(repoRoot, "scripts/verify-feed-alignment.mjs"),
    path.join(dir, "feeds.toml"),
    path.join(dir, "public"),
  ]);

  const xml = fs.readFileSync(path.join(dir, "public", "limboy.xml"), "utf8");
  const identity = readFeedIdentity(xml);
  const titles = entryTitles(xml);
  console.log(`channel: ${identity.title}`);
  console.log(`id: ${identity.id}`);
  console.log(`entries: ${titles.length}`);
  for (const title of titles) console.log(`- ${title}`);

  if (identity.title !== "limboy blog") {
    console.error(`unexpected channel title: ${identity.title}`);
    process.exit(1);
  }
  if (titles.length < 1) {
    console.error("limboy.xml has no entries");
    process.exit(1);
  }
  const links = [...xml.matchAll(/<link\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]);
  if (links.some((link) => link.includes("/posts/"))) {
    console.error("limboy.xml contains a /posts/ timeline link");
    process.exit(1);
  }
  if (!links.some((link) => link.includes("/articles/"))) {
    console.error("limboy.xml has no /articles/ link");
    process.exit(1);
  }
  const stamps = entryUpdated(xml).filter((stamp) => !Number.isNaN(stamp));
  const now = Date.now();
  const allFresh =
    stamps.length > 0 &&
    stamps.every((stamp) => Math.abs(now - stamp) < 10 * 60 * 1000);
  if (stamps.length === 0 || allFresh) {
    console.error("entry dates were not backfilled from article created times");
    process.exit(1);
  }
  for (const title of expectedTitles) {
    if (!titles.some((entry) => entry.includes(title))) {
      console.error(`missing expected title: ${title}`);
      process.exit(1);
    }
  }
  console.log("limboy.xml ok");
}
