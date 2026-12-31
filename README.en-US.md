# ParseFlow

[![Status](https://img.shields.io/badge/status-in%20development-orange?style=flat-square)](https://github.com/3671656786/parseflow-api)
[![Version](https://img.shields.io/badge/version-1.0.0-2dd4bf?style=flat-square)](https://github.com/3671656786/parseflow-api)
[![License](https://img.shields.io/github/license/3671656786/parseflow-api?color=2dd4bf)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-brightgreen?style=flat-square)](https://nodejs.org/)

> ⚠️ **In Development**: the project is actively evolving; API contracts, configuration, and features may change. Not yet recommended for mission-critical production use.

A self-hosted, extensible SaaS API platform for multi-platform media parsing. Built on Node.js native ESM with **minimal backend dependencies** (`dotenv` only, auto-installed/updated by setup scripts, no CDN links), one-click setup for Windows / Ubuntu 22.04, and **100% local parsing — no upstream parsing services**. [简体中文](README.md) | [繁體中文](README.zh-TW.md) | English

## Features

- 🔗 **Multi-platform parsing**: 8 built-in platforms + 42 local extended platforms ported per-parser from the official Python `ucmao/media-parser` (185-domain official detection catalog, short-link resolution, official field semantics)
- 🧩 **Share-text input**: pass an entire share message containing a URL; the link is extracted automatically
- 🛡️ **Complete SaaS ops**: landing demo page, user center, admin console, registration/login, API keys, credit billing, 3-tier QPS rate limiting, call logs
- 🚀 **Growth & open-platform features**: affiliate commission & withdrawal, credit transfers, limited-time campaigns & discounts, multi-currency top-up orders with signed payment-gateway callbacks, Go / C# / Kotlin SDKs, OpenAPI 3.1 (with `webhooks` and `X-Sandbox` parameter) plus in-page online debugging, `X-Sandbox` dry-run mode, Webhook event center (5 events, retries & replay), usage reports (JSON / CSV / PDF and scheduled email subscription), direct-link health checks, suspicious-login alerts, online session list (incl. external app sessions) with individual kick & kick-all, audio/subtitle extraction, AI summaries, batch job center (txt/csv lists, persisted progress, ZIP export), and short-link shares with optional password / view limit and QR codes, plus external-app device authorization login (2FA-style confirmation, issues a dedicated API key + session token)
- 📚 **Built-in API docs**: full reference, runnable Python / JavaScript / TypeScript / PHP / Rust / Java / C++ examples + cURL, live playground
- ▶️ **In-page playback**: results play directly from the CDN in the browser (no server relay); Bilibili uses the official embed player, other platforms stream directly; for 403 hotlink-protected CDN links use `examples/nodejs/local-player-proxy.mjs` as a local-only proxy
- ⬇️ **Browser-direct download + original proxy**: parse results offer **browser-direct download** — the browser requests the CDN directly with **zero server bandwidth**, charged a **0.1 credit/MB** service fee by file size; the original **proxy download** is retained — relayed by the server at 1 credit/MB charged live by actual bytes, with multi-threading, resume, and pay-only-for-transferred-bytes on failure; when hotlink (Referer) protection is detected it automatically switches to proxy download so the file stays downloadable
- 📧 **Unique email & password recovery**: one email can register only one account (case-insensitive and trimmed); the login dialog offers "Forgot password?" to reset via email verification code, and all existing sessions are invalidated immediately after reset. Verification, reset, credit-expiry, key-usage-alert and SMTP-test emails share a branded HTML template with a plain-text fallback
- 🤖 **Complete QQ Official Bot plugin**: `integrations/kakake-plugin/GF-plugin-parseflow` drops straight into kakake's `plugins/`; full documentation is displayed on the website Tutorials page
- ⬆️ **One-click scripts**: `install.*` and `onekey.*` for Windows and Linux; Linux system command `apikzt`
- 🌏 **Cross-platform & reverse proxy**: Ubuntu 22.04 systemd / Docker Compose; trusted Nginx real-IP detection
- 🖥️ **Separate console pages**: `/user` and `/admin` as dedicated pages with a sidebar dashboard, KPI cards, analytics, plans/credits, webhooks, scheduled tasks, cache, and optional 2FA — responsive on desktop, tablet, and mobile
- 💾 **Scheduled remote backups**: automatic daily backup at 04:00 (configurable time and retention, 14 copies by default) with remote sync to a mounted directory, WebDAV, S3-compatible storage, or SSH/SCP; 2FA is strictly opt-in, never enforced
- 🗄️ **SQLite history archive (optional, on by default)**: full call-log / credit-ledger / audit history archived to `data/core/archive.db` (built-in `node:sqlite`, zero third-party deps on Node 22.5+); the JSON sharded store stays authoritative with unchanged retention. Batched async writes never block parse hot paths, auto-disable on unsupported Node or errors, and WAL is checkpointed before backups
- 🚀 **Optional unified Redis acceleration (master switch `OTP_REDIS_ENABLED`)**: when enabled, verification codes, parse-result hot cache, QPS/rate-limit counters, login sessions (logout/revocation effective immediately), batch job queue and live rankings all use Redis and share state across instances. Off by default with local fallbacks; if Redis is temporarily unavailable it trips a circuit breaker and falls back locally
- 🗂️ **Per-user isolated sharded storage**: `data/` is organized into core / users / apikeys / logs / runtime / backup; every user has a dedicated folder `users/homes/<userId>/` holding their API keys (100 per group), personal logs, and credit ledger, with admins retaining a global view; legacy paths migrate automatically with full read compatibility

## Architecture

```
                    ┌──────────────────────────────────┐
                    │  Nginx (80/443)  optional        │
                    │  TLS + reverse proxy + real IP   │
                    └──────────────┬───────────────────┘
                                   │ :8790
              ┌────────────────────▼─────────────────────┐
              │   Single Node.js process (src/main.mjs)  │
              │  Demo / API Docs / User / Admin Console  │
              │  /api/v1/* + auth / limits / credits     │
              └──────────────┬───────────────────────────┘
                             │
        ┌────────────────────┴────────────────────┐
        │ 8 built-in engines │ 45 local extensions│
        └────────────────────┴────────────────────┘
                             │
                      data/db.json (atomic)
```

**Why fully local?** No third-party parsing service means no upstream outages, quotas, or data leakage. Only Node.js 20+ is required — no Python, no browser, no external database.

## Project Layout

| Path | Description |
|---|---|
| `src/main.mjs` | Zero-dependency HTTP entry |
| `src/engines/media-engine.mjs` | Bundled 8-platform parser engine |
| `src/engines/local-platforms.mjs` | 45 local TS/JS platform parsers |
| `src/registry/` | Declarative API registry & platform domain catalog |
| `src/server/` | Open API / auth / user center / admin console |
| `web/` | Demo page / API docs / user center / admin console |
| `integrations/kakake-plugin/` | kakake plugin adapter (ESM JS) |
| `examples/` | Python / JavaScript / TypeScript / PHP / Rust / Java / C++ / cURL examples |
| `scripts/` | `control.js`, `menu.js`, `register-cli.sh` |
| `install.bat` / `install.sh` | One-click installer (deps + start) |
| `onekey.bat` / `onekey.sh` | Interactive ops menu |
| `deploy/` | `parseflow.service`, `nginx-parseflow.conf` |
| `scripts/install-ubuntu22.sh` | Ubuntu 22.04 systemd installer |

---

## Quick Start

### Requirements

- **Node.js ≥ 20** (22 LTS recommended; no runtime npm packages required)
- Windows 10/11 or Ubuntu 22.04 LTS (other Linux / macOS also supported)
- Optional: Nginx (reverse proxy + HTTPS)

### One-Click Install (Recommended)

**Linux / Ubuntu 22.04** — clones, checks/installs dependencies, creates `.env`, registers `apikzt`, and starts:

```bash
curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash
# Custom directory:
curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash -s -- /opt/parseflow-api
```

**Windows** — download and double-click `install.bat`, or:

```powershell
Invoke-WebRequest -Uri https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.bat -OutFile install.bat
.\install.bat
```

Both scripts preserve existing `data/` and `.env` on update.

### Manual Run (Windows / Linux)

```bash
npm install --omit=dev       # install backend deps (also automated by setup/update scripts)
cp .env.example .env         # optional: port & initial admin password
node src/main.mjs
# Console: https://api.xiaoqirui.top
# API:     https://api.xiaoqirui.top/api/v1/media/parse
```

On Windows run `onekey.bat`; on Linux run `apikzt` for the colored ops menu.

### Ops Menu & System Command

| Action | Windows | Linux (after registration) |
|---|---|---|
| Ops menu | `onekey.bat` | `apikzt` |
| Start / Stop / Restart | `onekey.bat` → 1/2/3 | `apikzt start\|stop\|restart` |
| Status / Logs | `onekey.bat` → 4/9 | `apikzt status` / `apikzt logs` |
| Backup / Restore / Update | `onekey.bat` → 6/7/8/10 | `apikzt backup\|restore\|update\|backup-status\|backup-test` |

Register the Linux command manually:

```bash
sudo bash scripts/register-cli.sh /opt/parseflow-api
```

**Data compatibility adapter**: `npm run compat:check` (read-only audit) and `npm run compat:migrate` (idempotent migration) support v0 single-file, v1 root shards, and v2 categorized/per-user layouts plus legacy backups, with 13 integrity checks.

**Scheduled remote backups**: by default, data is backed up once daily at 04:00 and the latest 14 copies are kept. Change `BACKUP_TIME`, `BACKUP_MAX_COUNT`, and `REMOTE_BACKUP_*` in `.env` or in **Admin → System → Remote Auto Backup** (takes effect immediately). Remote types: `dir`, `webdav`, `s3`, `ssh` (default `none` = local only). 2FA is optional and never forced.

**SQLite history archive**: beyond the local JSON retention, the complete call-log, credit-ledger, and audit history is archived to `data/core/archive.db` (built-in `node:sqlite` on Node 22.5+, no third-party dependencies; `SQLITE_ENABLED` defaults to true, auto-disabled on older Node). Query via admin `GET /admin/api/archive` (stats) and `GET /admin/api/archive/query?table=calls|ledger|audit&userId=&from=&to=&limit=` (fully parameterized against SQL injection); `POST /admin/api/archive/prune` trims manually. Set `SQLITE_RETENTION_DAYS` to a positive number to auto-prune every 6 hours (0 = keep forever). Writes are batched async every 2 seconds with auto-disable on failure; WAL is checkpointed before backups so `archive.db` is included in `data/` backups.

**Optional Redis acceleration**: set `OTP_REDIS_ENABLED=true` and `REDIS_URL` (e.g. `redis://:password@127.0.0.1:6379/0`) in `.env` to share one master switch and one connection for: (1) verification codes and send throttling; (2) parse-result hot cache (5 min, shared across instances); (3) QPS/rate-limit counters (global/user/key/daily quotas); (4) login sessions (server-side session allowlist, logout/revocation immediate); (5) batch parse job queue (Redis queue + worker); (6) live rankings (3-second cache invalidated on log writes). Redis failures trip a 15-second circuit breaker and fall back to local implementations; without Redis the platform keeps its zero-dependency local behavior.

---

## Open API

### `POST /api/v1/media/parse` (also `GET`)

Auth: `Authorization: Bearer <API_KEY>`, `X-API-Key: <API_KEY>`, or `?key=<API_KEY>`.

| Parameter | Type | Description |
| --- | --- | --- |
| `text` | string | **URL or share text containing a URL** |
| `url` / `link` | string | Alias of `text` |

```bash
curl -X POST https://api.xiaoqirui.top/api/v1/media/parse \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer apk_YOUR_KEY' \
  -d '{"text":"Check out this video https://www.bilibili.com/video/BV1xx411c7mD"}'
```

**Success/failure is determined by HTTP status codes; responses contain no `ok` field** (full catalog: `GET /status-codes.json`): 200 success · 202 batch accepted · 400 bad request · 401 invalid key · 403 forbidden/credits · 404 not found · 405 method · 422 parse failure · 429 rate limits · 500 internal · 503 unavailable.

Success response:

```json
{
  "code": 0, "message": "ok", "requestId": "uuid",
  "data": {
    "source": "builtin", "platform": "blbl", "platformName": "Bilibili",
    "type": "video", "title": "Example title", "author": "Creator",
    "cover": "https://...", "videoUrl": "https://...",
    "videoList": ["https://..."], "images": [],
    "stats": { "views": 12345, "likes": 678 }
  },
  "meta": { "api": "media.parse", "version": "1.0", "elapsedMs": 312 }
}
```

Error codes: `40001–40003` bad request · `40101` invalid key · `40301–40304` disabled / insufficient credits / IP blocked · `42201–42203` parse failure · `42901–42903` rate limits · `50300` API disabled.

## Client Examples (6 languages, all verified runnable)

| Language | File | Run |
| --- | --- | --- |
| Python | `examples/python/parse.py` | `python3 examples/python/parse.py "link"` |
| JavaScript | `examples/nodejs/parse.mjs` | `node examples/nodejs/parse.mjs "link"` |
| TypeScript | `examples/nodejs/parse.ts` | `npx tsx examples/nodejs/parse.ts "link"` |
| PHP | `examples/php/parse.php` | `php examples/php/parse.php "link"` |
| Rust | `examples/rust/src/main.rs` | `cargo run --manifest-path examples/rust/Cargo.toml -- "link"` |
| Java 11+ | `examples/java/ParseFlowClient.java` | `javac examples/java/ParseFlowClient.java && java -cp examples/java ParseFlowClient "link"` |
| C++ 17 | `examples/cpp/parse.cpp` | `cd examples/cpp && make && ./parseflow-parse "link"` |

Set `API_BASE_URL=https://api.xiaoqirui.top` and `API_KEY=apk_YOUR_KEY`. All seven languages plus cURL are also copy-paste ready in **API Docs → Examples** on the website, with single-file SDKs at `/sdk/{nodejs|typescript|php|java|rust|cpp|go|csharp|kotlin}` (plus Go / C# / Kotlin and in-page OpenAPI 3.1 debugging). See `使用教程/en/03-Java-Rust.md`.

## kakake Plugin Adapter

`integrations/kakake-plugin/GF-plugin-parseflow` is a complete, ready-to-use QQ Official Bot (API v2) plugin with zero third-party dependencies. Copy the **entire folder** into kakake's `plugins/` (folder name must start with `GF-` and match `package.json.name` and `plugin.json.name`), set your API key and `https://api.xiaoqirui.top` in the console (the plugin appends `/api/v1/media/parse` automatically), or edit `data/<account>/GF-plugin-parseflow/config.json`:

```json
{ "apiKey": "apk_YOUR_KEY", "baseUrl": "https://api.xiaoqirui.top" }
```

Includes `解析帮助` (Markdown button menu), `解析 <link>`, `解析视频` (official chunked upload), `解析图集`, per-group toggles, auto-parse, group whitelist, asset reuse and `我的openid`; other plugins can reuse `ctx.getPluginExports('GF-plugin-parseflow').parse(text)`. The full config table, command list and FAQ are displayed directly on the website Tutorials page and included in the downloadable ZIP.

## Ubuntu 22.04 & Nginx

systemd one-click install (preserves `data/` and `.env`):

```bash
git clone git@github.com:3671656786/parseflow-api.git
cd parseflow-api
sudo bash scripts/install-ubuntu22.sh
```

Docker Compose:

```bash
API_PLATFORM_ADMIN_PASSWORD='your-password' docker compose up -d --build
```

See `deploy/nginx-parseflow.conf` and set trusted proxies:

```env
API_PLATFORM_TRUSTED_PROXIES=127.0.0.1
```

`X-Real-IP` / `X-Forwarded-For` are honored only when the TCP peer matches the trusted list, preventing spoofed IPs from bypassing limits or blacklists. On Linux the parser engine defaults to direct connections; set `HTTP_PROXY` / `HTTPS_PROXY` / `X_PROXY_URL` if needed.

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `API_PLATFORM_HOST` | `0.0.0.0` | Listen address |
| `API_PLATFORM_PORT` | `8790` | Listen port |
| `API_PLATFORM_ADMIN_PASSWORD` | generated | Initial `admin` password |
| `API_PLATFORM_RATE_LIMIT` | `60` | Default per-key QPS (per minute) |
| `API_PLATFORM_CORS_ORIGINS` | `*` | Allowed CORS origins |
| `API_PLATFORM_TRUSTED_PROXIES` | empty | Trusted Nginx proxy IPs / CIDRs |
| `API_PLATFORM_PUBLIC_URL` | request Host | Public base URL shown in docs |
| `API_PLATFORM_DATA_DIR` | `./data` | Data directory |

## Browser Local Caching

Modeled after `notes/utils/asset-version.js` to minimize repeat traffic on unstable networks:

| Resource | Headers | Behavior |
|---|---|---|
| `index.html` | `Cache-Control: no-cache, must-revalidate` + `ETag` | Revalidated on each visit; `304` with empty body when unchanged |
| `styles.css` / `design-tokens.css` / `app.mjs` / `i18n.js` | `?v=<10-char md5>` injected into HTML, `public, max-age=31536000, immutable` | Cached permanently in browser; unchanged files cause zero requests; only changed files get a new URL and are downloaded |
| Images / fonts / attachments (`.png/.jpg/.webp/.svg/.ico/.pdf/.zip/...`) | `public, max-age=31536000, immutable` | Permanent strong cache; zero traffic on return visits |
| `/openapi.json`, `/postman.json`, `/status-codes.json`, `/api/tutorials`, `/sdk/*` | `ETag` + `no-cache, must-revalidate` | `304` when unchanged, only changed content transferred |

Hashes are cached in-memory by `mtime + size`; relative `import` specifiers inside JS modules are versioned too. Nginx passes through `ETag` / `Cache-Control` by default.

## Per-API Credit Pricing

Admins can set the credit cost per call for each API under **Global Settings → Per-API Pricing**, with batch fill across all APIs before saving. APIs without a dedicated entry fall back to `creditCostPerCall`.

## Adding a New API (Extension Point)

The platform uses a declarative registry; start from `src/registry/api-template.mjs`:

1. Copy the template to `src/registry/<name>.mjs` and implement `id / path / methods / params / handler / examples`.
2. Append the exported object to `APIS` in `src/registry/index.mjs`.
3. **No core changes required**: auth, 3-tier QPS limiting, credit billing, call logs, key permissions, webhooks, caching, console docs, live playground, `/openapi.json`, `/postman.json`, and SDK generation all activate automatically.

`handler({ params, req, key, user })` returns `{ status, code, message, data? }` with HTTP status codes from `/status-codes.json`; `code: 0` means success.

**Drop-in modules**: create `src/registry/apis/<name>.mjs` exporting `api` (see `src/registry/apis/_template.mjs` with weather / quote examples); files not starting with `_` are auto-discovered at startup.

## In-app Tutorials & Security

- The site's "Tutorials" tab includes 8 Chinese guides plus English guides (`使用教程/`).
- Registration requires email verification: copy `.env.example` to `.env` and fill `SMTP_*` (use an app password, not your login password). `.env` is gitignored — private credentials are never uploaded.
- Port is configurable via `API_PLATFORM_PORT` in `.env` (default 8790 when absent). Website and API always share the same port.

## Tests

```bash
npm test          # Functional & integration tests (191 cases)
npm run stress    # High-concurrency stress test, verified up to 1000 concurrent requests
```

**Concurrency stress test**: `scripts/stress-test.mjs` starts an isolated server with a temporary data directory and covers concurrent user creation/login, concurrent API Key creation, 1000 concurrent open API calls, concurrent credit deduction consistency, single-use invite code race protection, tutorial ZIP per-IP hourly rate limit, and mixed read/write load.

> **Maximum tested concurrency: 1000** (3 consecutive passes, 0 5xx errors, exact credit balance consistency, unique UIDs, single-use code redeemed once, healthy `/health`). Customize with `node scripts/stress-test.mjs 200`.

## Security Notes

1. `.env`, `data/db.json`, and `data/secret.json` contain credentials and are excluded by `.gitignore`.
2. Online updates (`apikzt update` / `onekey.bat → 8`) back up `data/` and `.env` first, then only replace code.
3. For public deployment use HTTPS, configure trusted Nginx proxies, and rotate admin passwords and API keys regularly.
4. Key lists show only a short prefix mask (`apk_xxxx••••`); owners can reveal/copy the full key in "User Center → API Keys" after login-password verification (audited). Copies are encrypted at rest with AES-256-GCM using the server master key; legacy keys without an encrypted copy cannot be recovered and should be rotated.

## License & Disclaimer

MIT License. The parsing engine references/ports open-source implementations from [ucmao/media-parser](https://github.com/ucmao/media-parser) (MIT) and [kakake](https://github.com/tc-404/kakake) (MIT). Intended for technical research and lawful integration of public UGC content; comply with each platform's terms and applicable laws.
