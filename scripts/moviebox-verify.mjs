#!/usr/bin/env node
/**
 * Throwaway probe that verifies the unofficial MovieBox H5 API used by the
 * recommendations plan (guest bootstrap -> Search -> Recommend).
 *
 * No dependencies: plain Node 18+ `fetch`.
 * Run: node scripts/moviebox-verify.mjs
 *
 * The guest token and cookies are NEVER printed - only their presence/length.
 */

const BASE_HEADERS = {
  // Verbatim from moviebox_api/v1/constants.py DEFAULT_REQUEST_HEADERS
  // (Host header intentionally omitted - fetch manages it).
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36(KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 Firefox/137.0",
  Accept: "application/json",
  "Accept-Language": "en-US,en;q=0.5",
  Referer: "https://h5.aoneroom.com/",
  "X-Client-Info": '{"timezone":"Africa/Nairobi"}',
  "Content-Type": "application/json",
};

const SEARCH_SUGGEST_URL =
  "https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search-suggest";
const APP_PKGS_URL =
  "https://h5.aoneroom.com/wefeed-h5-bff/app/get-latest-app-pkgs?app_name=moviebox";
const SEARCH_URL =
  "https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search";
const RECOMMEND_URL =
  "https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail-rec";

/** Simple cookie jar: name -> value (server-assigned cookies only). */
const jar = new Map();

function collectCookies(res) {
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie")]
        : [];
  for (const raw of setCookies) {
    const pair = raw.split(";")[0];
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
  return setCookies.length;
}

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function redact(value) {
  if (value == null) return String(value);
  return `[redacted ${String(value).length} chars]`;
}

function getPath(obj, path) {
  return path.reduce((acc, key) => (acc == null ? acc : acc[key]), obj);
}

function pickSample(item) {
  const sample = {};
  for (const key of [
    "subjectId",
    "subjectType",
    "title",
    "releaseDate",
    "imdbRatingValue",
    "detailPath",
  ]) {
    if (key in item) sample[key] = item[key];
  }
  sample.posterUrl =
    item?.cover?.url ?? item?.image?.url ?? item?.poster?.url ?? null;
  return sample;
}

/**
 * Prints status, content-type, top-level JSON keys, the keys of the first
 * item and one trimmed sample item (including its poster URL).
 * Returns the parsed JSON (or undefined when the body is not JSON).
 */
function printSummary(label, res, text, { itemsPath } = {}) {
  console.log(`\n--- ${label} ---`);
  console.log(`status: ${res.status} ${res.statusText}`);
  console.log(`content-type: ${res.headers.get("content-type")}`);

  let json;
  try {
    json = JSON.parse(text);
  } catch {
    console.log(`body is not JSON - first 400 chars: ${text.slice(0, 400)}`);
    return undefined;
  }

  console.log(`top-level keys: ${Object.keys(json).join(", ")}`);

  const data = json.data;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    console.log(`data keys: ${Object.keys(data).join(", ")}`);
  }

  const items = itemsPath ? getPath(json, itemsPath) : undefined;
  if (Array.isArray(items)) {
    console.log(`items at ${itemsPath.join(".")}: ${items.length}`);
    if (items.length > 0) {
      console.log(`first item keys: ${Object.keys(items[0]).join(", ")}`);
      console.log(
        `sample item: ${JSON.stringify(pickSample(items[0]), null, 2)}`,
      );
      const types = {};
      for (const item of items) {
        const t = item?.subjectType;
        if (t !== undefined) types[t] = (types[t] ?? 0) + 1;
      }
      console.log(`subjectType values seen: ${JSON.stringify(types)}`);
    }
  } else if (Array.isArray(data) && data.length > 0) {
    // e.g. app pkgs endpoint returns data as a list
    console.log(`data is a list of ${data.length}`);
    console.log(`first entry keys: ${Object.keys(data[0]).join(", ")}`);
    console.log(
      `first entry (trimmed): ${JSON.stringify(
        {
          channelType: data[0].channelType,
          pkgName: data[0].pkgName,
          versionName: data[0].versionName,
          versionCode: data[0].versionCode,
        },
        null,
        2,
      )}`,
    );
  }

  return json;
}

function assertOk(label, res, json) {
  if (res.status !== 200 || !json) {
    failures.push(`${label}: status ${res.status}, json=${!!json}`);
  }
}

const failures = [];

async function main() {
  // 1. Guest bootstrap: search-suggest assigns cookies and returns x-user.
  const suggestRes = await fetch(SEARCH_SUGGEST_URL, {
    method: "POST",
    headers: BASE_HEADERS,
    body: JSON.stringify({ keyword: "avatar", perPage: 0 }),
  });
  const suggestText = await suggestRes.text();
  collectCookies(suggestRes);

  const xUserRaw = suggestRes.headers.get("x-user");
  let token;
  if (xUserRaw) {
    const xUser = JSON.parse(xUserRaw);
    token = xUser.token;
    console.log(
      `x-user keys: ${Object.keys(xUser).join(", ")} | token: ${redact(token)} | userId: ${redact(xUser.userId)} | userType: ${xUser.userType} | appType: ${xUser.appType}`,
    );
  } else {
    console.log("x-user header: MISSING");
  }
  const suggestJson = printSummary(
    "1. guest bootstrap POST search-suggest",
    suggestRes,
    suggestText,
    { itemsPath: ["data", "items"] },
  );
  assertOk("search-suggest", suggestRes, suggestJson);
  console.log(`cookie jar after bootstrap: ${[...jar.keys()].join(", ") || "(empty)"}`);

  // 2. App pkgs GET with cookies.
  const appRes = await fetch(APP_PKGS_URL, {
    headers: { ...BASE_HEADERS, Cookie: cookieHeader() },
  });
  const appText = await appRes.text();
  collectCookies(appRes);
  const appJson = printSummary(
    "2. GET get-latest-app-pkgs",
    appRes,
    appText,
  );
  assertOk("get-latest-app-pkgs", appRes, appJson);
  console.log(`cookie jar after app pkgs: ${[...jar.keys()].join(", ") || "(empty)"}`);

  // 3. Search POST with verified payload + Authorization + cookies.
  const searchBody = {
    keyword: "Inception",
    page: 1,
    perPage: 24,
    subjectType: 0,
  };
  console.log(`\nSearch request body: ${JSON.stringify(searchBody)}`);
  const searchRes = await fetch(SEARCH_URL, {
    method: "POST",
    headers: {
      ...BASE_HEADERS,
      Cookie: cookieHeader(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(searchBody),
  });
  const searchText = await searchRes.text();
  const searchJson = printSummary("3. POST subject/search", searchRes, searchText, {
    itemsPath: ["data", "items"],
  });
  assertOk("subject/search", searchRes, searchJson);

  const firstSubjectId = getPath(searchJson, ["data", "items", 0, "subjectId"]);
  if (!firstSubjectId) {
    failures.push("search returned no subjectId to feed Recommend");
    console.log("\nNo subjectId from search - cannot probe Recommend.");
    return;
  }

  // 4. Recommend GET with cookies + Authorization.
  const recUrl = new URL(RECOMMEND_URL);
  recUrl.searchParams.set("subjectId", firstSubjectId);
  recUrl.searchParams.set("page", "1");
  recUrl.searchParams.set("perPage", "24");
  console.log(`\nRecommend URL: ${recUrl.toString()}`);
  const recRes = await fetch(recUrl, {
    headers: {
      ...BASE_HEADERS,
      Cookie: cookieHeader(),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const recText = await recRes.text();
  const recJson = printSummary("4. GET web/subject/detail-rec", recRes, recText, {
    itemsPath: ["data", "items"],
  });
  assertOk("detail-rec", recRes, recJson);
}

main()
  .catch((err) => {
    console.error(`\nPROBE FAILED: ${err?.stack ?? err}`);
    process.exitCode = 1;
  })
  .finally(() => {
    if (failures.length > 0) {
      console.error(`\nFAILURES:\n- ${failures.join("\n- ")}`);
      process.exitCode = 1;
    }
  });
