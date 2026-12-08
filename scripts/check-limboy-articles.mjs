#!/usr/bin/env node
/**
 * Fetch https://limboy.me/articles and count cards that match the [limboy]
 * entry selector (an article link that contains an h2). No Playwright.
 *
 *   node scripts/check-limboy-articles.mjs
 *   node scripts/check-limboy-articles.mjs '读《斯通纳》'
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listArticleCards } from "./limboy-articles.mjs";

const PAGE_URL = "https://limboy.me/articles";

export async function fetchArticlesHtml(url = PAGE_URL) {
  const response = await fetch(url, {
    redirect: "follow",
    headers: {
      accept: "text/html",
      "user-agent":
        "feeds-bot/1.0 (+https://github.com/JavaProgrammerLB/feeds)",
    },
  });
  if (!response.ok) {
    throw new Error(`GET ${url} -> ${response.status}`);
  }
  return response.text();
}

function runningAsCli() {
  const self = fileURLToPath(import.meta.url);
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === self;
}

if (runningAsCli()) {
  const expected = process.argv.slice(2);
  try {
    const html = await fetchArticlesHtml();
    const cards = listArticleCards(html);
    console.log(`article cards: ${cards.length}`);
    for (const card of cards) {
      console.log(`- ${card.title}  ${card.href}`);
    }
    if (cards.length < 1) {
      console.error("no article cards matched a[href^='/articles/']:has(h2)");
      process.exit(1);
    }
    for (const title of expected) {
      if (!cards.some((card) => card.title.includes(title))) {
        console.error(`missing expected title: ${title}`);
        process.exit(1);
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
