# MovieBox upstream API - live verification

- **Date:** 2026-12-18
- **Task:** Task 1 of the MovieBox recommendations plan
- **Probe:** `scripts/moviebox-verify.mjs` (throwaway, no deps, Node `fetch`)
- **Run:** `node scripts/moviebox-verify.mjs` on Node v26.15.0, all four calls HTTP 200 JSON.
- **Reference clone:** `moviebox-api` v1 (`src/moviebox_api/v1/core.py`, `requests.py`, `constants.py`, `helpers.py`, `models.py`).

All upstream details below were observed live, not assumed.

## Exact URLs

| Purpose | Method | URL |
| --- | --- | --- |
| Guest bootstrap / user info | POST | `https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search-suggest` |
| App info (assigns `account` cookie) | GET | `https://h5.aoneroom.com/wefeed-h5-bff/app/get-latest-app-pkgs?app_name=moviebox` |
| Search | POST | `https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search` |
| Recommend ("More Like This") | GET | `https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail-rec` |

Note the two hosts: Search and search-suggest live on `h5-api.aoneroom.com`; app-pkgs and Recommend live on `h5.aoneroom.com`.

## Required headers

Verbatim from the clone's `DEFAULT_REQUEST_HEADERS` minus `Host` (fetch manages `Host` itself; it worked without it), plus `Content-Type: application/json`:

```
User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36(KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36 Firefox/137.0
Accept: application/json
Accept-Language: en-US,en;q=0.5
Referer: https://h5.aoneroom.com/
X-Client-Info: {"timezone":"Africa/Nairobi"}
Content-Type: application/json
```

After bootstrap, every subsequent request also sends:

```
Cookie: <jar>
Authorization: Bearer <token>   (token from the x-user header; sent on Search and Recommend)
```

Responses had `content-type: application/json` exactly (no charset), which matters because the clone's `process_api_response` does a strict string equality check.

## Cookie / token flow (verified)

1. `POST search-suggest` with `{"keyword":"avatar","perPage":0}` returns `200`, sets a `token` cookie, and returns an `x-user` response header containing JSON: `{token, userId, userType, appType}` (observed `userType: 0`, `appType: 3`; token/userId redacted here). The clone uses `x-user.token` as `Authorization: Bearer <token>`.
2. `GET get-latest-app-pkgs?app_name=moviebox` with the cookies from step 1 sets the `account` cookie. After this call the jar contains `token` and `account`, which is exactly what the clone's `ensure_cookies_are_assigned` checks.
3. Every later request (Search, Recommend) carries both cookies and the bearer token.

Cookie names only (values never printed): after bootstrap `token`; after app pkgs `token, account`.

## Response envelope

All endpoints return `{ code, message, data }` with `code: 0` and `message: "ok"` (checked explicitly on search-suggest; the clone's `process_api_response` requires exactly this and succeeded on all calls).

## Search request body (verified from `Search._create_payload` + live)

`POST https://h5-api.aoneroom.com/wefeed-h5api-bff/subject/search`

```json
{ "keyword": "Inception", "page": 1, "perPage": 24, "subjectType": 0 }
```

`subjectType` follows the clone's `SubjectType` enum: `0` = all, `1` = movies, `2` = TV series. The probe used `0`.

## Recommend query (verified from `Recommend._create_payload` + live)

`GET https://h5.aoneroom.com/wefeed-h5-bff/web/subject/detail-rec?subjectId=977486567826752424&page=1&perPage=24`

Query params: `subjectId`, `page` (starts at 1), `perPage`.

## Live response samples

### Search (`data` keys: `pager, items, counts`; 11 items)

`data.items` is the right path. First item keys:

```
subjectId, subjectType, title, description, releaseDate, duration, genre, cover,
countryName, imdbRatingValue, subtitles, ops, hasResource, trailer, detailPath,
staffList, appointmentCnt, appointmentDate, corner, imdbRatingCount, stills,
postTitle, season, dubs, accessStrategy, webHighRisk, isPornographic,
updateInfo, countryIso
```

Real sample item (trimmed; `ops` omitted/redacted):

```json
{
  "subjectId": "977486567826752424",
  "subjectType": 1,
  "title": "Inception [Hindi]",
  "releaseDate": "2010-09-01",
  "imdbRatingValue": "8.8",
  "detailPath": "inception-hindi-scvPmbJTca1",
  "posterUrl": "https://pbcdnw.aoneroom.com/image/2026/01/27/ca253305a555591c771c8122e2cfd051.jpg"
}
```

`subjectType` values seen in Search: `{"1": 9, "2": 2}`.
Poster URL is at `cover.url` (a `ContentImageModel`: `url, width, height, size, format, thumbnail, blurHash, gif, avgHueLight, avgHueDark, id`).

### Recommend (`data` keys: `items`; 24 items)

`data.items` is the right path. First item keys:

```
subjectId, subjectType, title, description, releaseDate, duration, genre, cover,
countryName, imdbRatingValue, subtitles, ops, hasResource, trailer, detailPath,
staffList, appointmentCnt, appointmentDate, corner, imdbRatingCount, stills,
postTitle
```

(the Recommend item did not carry `season`, `dubs`, `accessStrategy`, `webHighRisk`, `isPornographic`, `updateInfo`, `countryIso` that the Search item had)

Real sample item (trimmed; `ops` omitted/redacted):

```json
{
  "subjectId": "6071361600823381168",
  "subjectType": 1,
  "title": "Avengers Endgame: Encore",
  "releaseDate": "2026-11-13",
  "imdbRatingValue": "6.0",
  "detailPath": "avengers-endgame-encore-Y8fDUGPTue7",
  "posterUrl": "https://pbcdnw.aoneroom.com/image/2026/11/15/48ff13626753ac0a4d8e0c6f23bfcd9d.jpeg"
}
```

`subjectType` values seen in Recommend: `{"1": 20, "2": 4}`.

Across this run only `subjectType` 1 and 2 appeared. Music/education/other types (`5, 6, 7, 8, 9, 10` in the clone enum) were not observed, so the "drop non 1/2" filter must stay defensive rather than rely on them never appearing.

### App info

`data` is a **list** of 34 app entries; first entry keys: `channelType, pkgName, url, versionCode, versionName` (e.g. `channelType: CHANNEL_WEB`, `pkgName: com.community.mbox.in`). The clone handles the list by taking `[0]`.

### search-suggest

`data` keys: `items, keyword, ops`; `data.items` are 10 **suggestion** entries shaped `{type, word, subject}` - not media items. `perPage: 0` was accepted.

## Differences from / notes on the clone

- Search `data` has an extra `counts` key that the clone's `SearchResultsModel` does not model; Pydantic ignores extras, so this is harmless, but our own code should not reject unknown keys.
- Recommend `data` has **no `pager`** - confirmed, matching the clone's comment and its injected pagination hack.
- The clone's `Session` defaults to `DOWNLOAD_REQUEST_HEADERS` for its httpx client, while this probe used the `DEFAULT_REQUEST_HEADERS` set described in the task brief; the bootstrap worked with the brief's headers, so the browser-like API header set is sufficient.
- Search titles can contain bracketed language tags (e.g. `Inception [Hindi]`); the clone's `sanitize_item_name` only strips season markers, so a title-based TMDB match must tolerate such suffixes.

## Decisions

- Followed the brief's header list (constants-style headers) instead of the clone's `Session` default download headers, and omitted `Host` since `fetch` manages it. Both worked.
- Used `subjectType: 0` (all) for the probe Search to maximize the chance of getting a `subjectId` for Recommend.
- Redacted the guest token, user id and cookie values from all output; only names/lengths are printed.
