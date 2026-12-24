# 02 · API Integration

## Endpoint
`POST /api/v1/media/parse` (also `GET`), auth header `Authorization: Bearer <API_KEY>`.
Parameter `text` accepts a URL or full share text containing a URL; `url` / `link` are aliases.

## HTTP status codes (no `ok` field)
200 success · 202 batch accepted · 400 bad request · 401 invalid key · 403 forbidden/credits · 404 not found · 405 method · 422 parse failure · 429 rate limit · 500 internal · 503 unavailable.
Full catalog: `GET /status-codes.json`.

## Examples
- Node.js: `examples/nodejs/parse.mjs`
- TypeScript: `examples/nodejs/parse.ts`
- PHP: `examples/php/parse.php`
- OpenAPI: `/openapi.json` · Postman: `/postman.json` · SDKs: `/sdk/nodejs`, `/sdk/typescript`, `/sdk/php`

## Direct links, zero bandwidth proxy
The server returns direct downloadable CDN URLs plus `downloadHeaders` hints. It never reads or streams media bytes; downloads go straight from the client to the CDN.
