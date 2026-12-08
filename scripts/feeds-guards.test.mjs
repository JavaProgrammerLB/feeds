import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { applyDatesToElements, applyDatesToXml } from "./fix-limboy-dates.mjs";
import {
  listArticleCards,
  listArticleDates,
} from "./limboy-articles.mjs";
import { extractSections } from "./prove-limboy-feed.mjs";
import {
  parseFeedConfigs,
  readFeedIdentity,
  verifyFeedFiles,
} from "./verify-feed-alignment.mjs";

const snippet = fs.readFileSync(
  new URL("./fixtures/limboy-articles-snippet.html", import.meta.url),
  "utf8"
);
const feedsToml = fs.readFileSync(new URL("../feeds.toml", import.meta.url), "utf8");

function atom(title, id, entryTitle, entryLink) {
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${title}</title>
  <id>${id}</id>
  <updated>2026-12-08T00:00:00.000Z</updated>
  <entry>
    <title>${entryTitle}</title>
    <id>${entryLink}</id>
    <link href="${entryLink}"/>
    <updated>2026-12-08T22:00:00.000Z</updated>
  </entry>
</feed>`;
}

test("limboy cards are article h2 links, not the timeline", () => {
  const cards = listArticleCards(snippet);
  assert.deepEqual(
    cards.map((card) => card.title),
    ["读《斯通纳》", "一个人该如何衡量 Ta 的人生？"]
  );
  assert.equal(cards[0].href, "/articles/j64rthlcaaf7km0");
  assert.equal(cards[1].href, "https://limboy.me/articles/1h9yuu5sfmlq58o");
});

test("article created date is the post, not the author account", () => {
  const dates = listArticleDates(snippet);
  assert.equal(dates.get("j64rthlcaaf7km0"), "2026-12-05T14:03:40.340Z");
  assert.equal(dates.get("1h9yuu5sfmlq58o"), "2026-12-04T04:07:32.610Z");
  assert.equal(dates.has("video1"), false);
  assert.equal(
    [...dates.values()].includes("2025-07-06T14:17:57.008Z"),
    false
  );
});

test("date backfill rewrites entry updated and leaves the feed updated", () => {
  const dates = listArticleDates(snippet);
  const xml = atom(
    "limboy blog",
    "https://limboy.me/articles",
    "读《斯通纳》",
    "https://limboy.me/articles/j64rthlcaaf7km0"
  );
  const result = applyDatesToXml(xml, dates);
  assert.equal(result.fixed, 1);
  assert.equal(result.missed, 0);
  assert.match(result.xml, /<updated>2026-12-08T00:00:00\.000Z<\/updated>/);
  assert.match(
    result.xml,
    /<entry>[\s\S]*<updated>2026-12-05T14:03:40\.340Z<\/updated>/
  );
  const elements = [
    {
      title: "读《斯通纳》",
      link: "https://limboy.me/articles/j64rthlcaaf7km0",
      retrieved: Date.now(),
    },
    { title: "other", link: "https://example.com/x", retrieved: 1 },
  ];
  const json = applyDatesToElements(elements, dates);
  assert.equal(json.fixed, 1);
  assert.equal(json.missed, 0);
  assert.equal(elements[0].retrieved, Date.parse("2026-12-05T14:03:40.340Z"));
  assert.equal(elements[1].retrieved, 1);
});

test("feeds.toml points limboy at articles and fails closed", () => {
  const feeds = parseFeedConfigs(feedsToml);
  assert.equal(feeds.length, 10);
  assert.equal(feeds[0].id, "limboy");
  assert.equal(feeds[0].title, "limboy blog");
  assert.equal(feeds[0].url, "https://limboy.me/articles");
  assert.equal(feeds.find((feed) => feed.id === "yihong").title, "Yihong’s Blog");
  assert.match(feedsToml, /onFail = "error"/);
  assert.doesNotMatch(feedsToml, /onFail = "stale"/);
  assert.match(
    feedsToml,
    /entrySelector = "a\[href\^='\/articles\/'\]:has\(h2\)"/
  );
});

test("alignment check rejects a one-slot shift and a missing file", () => {
  const toml = `[limboy]
title = "limboy blog"
url = "https://limboy.me/articles"

[yihong]
title = "Yihong’s Blog"
url = "https://blog.yihong0618.me/"
`;
  const shifted = new Map([
    [
      "limboy.xml",
      atom(
        "Yihong’s Blog",
        "https://blog.yihong0618.me/",
        "post",
        "https://blog.yihong0618.me/posts/1"
      ),
    ],
    [
      "yihong.xml",
      atom("Frost Ming — Blog", "https://frostming.com/", "post", "https://frostming.com/posts/1"),
    ],
  ]);
  const errors = verifyFeedFiles(toml, shifted);
  assert.ok(errors.some((error) => error.includes("limboy.xml title")));
  assert.ok(errors.some((error) => error.includes("yihong.xml title")));

  const missing = verifyFeedFiles(toml, new Map([["limboy.xml", shifted.get("limboy.xml")]]));
  assert.ok(missing.some((error) => error === "yihong.xml missing"));
});

test("alignment check rejects an empty feed with the right title", () => {
  const toml = `[limboy]
title = "limboy blog"
url = "https://limboy.me/articles"
`;
  const empty = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>limboy blog</title>
  <id>https://limboy.me/articles</id>
</feed>`;
  const errors = verifyFeedFiles(toml, new Map([["limboy.xml", empty]]));
  assert.deepEqual(errors, ["limboy.xml has no entries"]);
});

test("alignment check accepts a matching atom feed", () => {
  const toml = `[limboy]
title = "limboy blog"
url = "https://limboy.me/articles/"
`;
  const xml = atom(
    "limboy blog",
    "https://limboy.me/articles",
    "读《斯通纳》",
    "https://limboy.me/articles/j64rthlcaaf7km0"
  );
  assert.deepEqual(verifyFeedFiles(toml, new Map([["limboy.xml", xml]])), []);
  assert.equal(readFeedIdentity(xml).title, "limboy blog");
});

test("prove helper keeps only default and limboy", () => {
  const mini = extractSections(feedsToml, ["default", "limboy"]);
  assert.match(mini, /^\[default\]/);
  assert.match(mini, /\[limboy\]/);
  assert.doesNotMatch(mini, /\[yihong\]/);
  assert.doesNotMatch(mini, /\[fox\]/);
  assert.match(mini, /https:\/\/limboy\.me\/articles/);
});
