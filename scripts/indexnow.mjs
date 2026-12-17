// Submits URLs to IndexNow (Bing, Yandex, Seznam, Naver, ...).
// Usage:
//   node scripts/indexnow.mjs             -> submits every URL in public/sitemap.xml
//   node scripts/indexnow.mjs <url> [...] -> submits the given URLs
// The key file must already be deployed at https://<host>/<key>.txt.

import { readFile } from "node:fs/promises";

const HOST = "assbox.vercel.app";
const KEY = "062e1b3255d9459091a89044596afa73";
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const ENDPOINT = "https://api.indexnow.org/indexnow";

async function urlsFromSitemap() {
  const xml = await readFile(new URL("../public/sitemap.xml", import.meta.url), "utf8");
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
}

const cliUrls = process.argv.slice(2);
const urlList = cliUrls.length > 0 ? cliUrls : await urlsFromSitemap();

if (urlList.length === 0) {
  console.error("No URLs to submit.");
  process.exit(1);
}

const res = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: KEY_LOCATION, urlList }),
});

console.log(`IndexNow responded ${res.status} ${res.statusText} for ${urlList.length} URL(s)`);
for (const url of urlList) console.log(`  ${url}`);

if (!res.ok) {
  const body = await res.text().catch(() => "");
  if (body) console.error(body);
  process.exit(1);
}
