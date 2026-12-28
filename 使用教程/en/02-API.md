# 02 · API Integration

## Endpoint
Full URL (domain + path): `POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse` (also `GET`), auth header `Authorization: Bearer <API_KEY>`.
Parameter `text` accepts a URL or full share text containing a URL; `url` / `link` are aliases.

## HTTP status codes (no `ok` field)
200 success · 202 batch accepted · 400 bad request · 401 invalid key · 403 forbidden/credits · 404 not found · 405 method · 422 parse failure · 429 rate limit · 500 internal · 503 unavailable.
Full catalog: `GET /status-codes.json`.

## Flexible configuration (avoid hardcoding)
All examples read the base URL and API key from environment variables and accept any link as a CLI argument, so you can switch between localhost, a domain, or a reverse proxy without editing code:

```bash
export API_BASE_URL="https://api.xiaoxiaoqi.xyz"   # or your self-hosted domain
export API_KEY="apk_your_key"

node examples/nodejs/parse.mjs "paste any link or share text"
npx tsx examples/nodejs/parse.ts "https://www.bilibili.com/video/BV..."
php examples/php/parse.php "paste any link or share text"

curl -X POST "$API_BASE_URL/api/v1/media/parse" \
  -H "Authorization: Bearer $API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"text":"paste any link or share text"}'
```

You can also change the example base URL live in the site's "User Center → Examples" tab.

**Per-API pricing**: admins can set the credit cost per call for each API under *Admin → Settings → Per-API Pricing*, including batch fill for all APIs.

**New APIs**: drop a module at `src/registry/apis/<name>.mjs` (see `_template.mjs` for weather / quote examples); it is auto-discovered and appears in docs, OpenAPI, SDKs, and billing.

## Examples (6 languages, all runnable and verified)
- Python: `examples/python/parse.py` — `python3 examples/python/parse.py "link"`
- JavaScript: `examples/nodejs/parse.mjs` — `node examples/nodejs/parse.mjs "link"`
- TypeScript: `examples/nodejs/parse.ts` — `npx tsx examples/nodejs/parse.ts "link"`
- PHP: `examples/php/parse.php` — `php examples/php/parse.php "link"`
- Rust: `examples/rust/Cargo.toml` + `examples/rust/src/main.rs` — `cargo run -- "link"`
- Java 11+: `examples/java/ParseFlowClient.java` — `javac ParseFlowClient.java && java ParseFlowClient "link"`
- Detailed Java/Rust guide: `03-Java-Rust.md`
- OpenAPI: `/openapi.json` · Postman: `/postman.json` · SDKs: `/sdk/nodejs`, `/sdk/typescript`, `/sdk/php`, `/sdk/java`, `/sdk/rust`

The website's **API Docs → Examples** tab provides all six languages plus cURL, copy-paste ready with the full endpoint URL.

## Direct links, zero bandwidth proxy
The server returns direct downloadable CDN URLs plus `downloadHeaders` hints. It never reads or streams media bytes; downloads go straight from the client to the CDN.

**Why do bare CDN links return 403 in a browser?** Some platforms enforce hotlink checks (Bilibili requires `Referer: https://www.bilibili.com/`; Douyin rejects foreign Referers). Browsers cannot set a custom Referer, so bare links opened from the page get 403. The built-in player embeds Bilibili's official player and uses `referrerpolicy="no-referrer"` for other platforms.

To watch/download locally with proper headers without using server bandwidth, run the bundled local-only proxy:
```bash
node examples/nodejs/local-player-proxy.mjs
# open http://127.0.0.1:8788/?url=<encoded-cdn-url>&platform=blbl
```

## Complete runnable example (Node.js 20+, zero deps)

```bash
export API_BASE_URL="https://api.xiaoxiaoqi.xyz"
export API_KEY="apk_your_key"
node examples/nodejs/full-example.mjs "paste any link or share text"
```

`examples/nodejs/full-example.mjs` handles HTTP-status checks, error hints, saving JSON results, and downloading media using `downloadHeaders`.

## Pricing, rate limits & Webhooks

- Successful calls only are charged; failures return `meta.creditsCost = 0`. `meta.creditsRemaining` is the account's remaining credits after this call. See the site's "Live Prices" page for per-API and per-platform costs.
- Response `data` includes `videoSizeMb` (video size in MB, number with 2 decimals, or `null` when unknown) and `sizeText` (formatted size text). The HTTP response envelope has only `code`, `message`, `requestId`, `data`, `meta` — there is no `ok` or `status` field.
- Three-level QPS limits (global / account / key) with `X-RateLimit-*` response headers.
- Webhook delivery costs credits per successful push (default 1, admin configurable); failed pushes are free.
- Response `meta` also includes `cached`, `originalCost`, `listedCost`, `discount` (0.0001 precision), `discountSource`, `groupId`, `groupName`, `pricing`. Cache hits cost 5% of the live price; global and group discounts never stack (the higher discount wins).
- Credit expiry: check-in 7d / invite 90d / registration 90d / plan & other 30d (admin configurable), FIFO by earliest expiry. Admin-assigned monthly plans reset on the 1st of each month.
- Weather API: `GET https://api.xiaoxiaoqi.xyz/api/weather?dz=Guangzhou&hours=24&return=json`, also available in the site's Live Console.
- Proxy download: `/api/user/proxy-download/info` probes size/cost first, then `/api/user/proxy-download` streams Range chunks with multi-threading (1–10), billed per actual transferred byte, no prepayment or overcharge.
