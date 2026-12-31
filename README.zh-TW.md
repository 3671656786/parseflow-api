# ParseFlow · 析流

[![狀態](https://img.shields.io/badge/status-in%20development-orange?style=flat-square)](https://github.com/3671656786/parseflow-api)
[![版本](https://img.shields.io/badge/version-1.0.0-2dd4bf?style=flat-square)](https://github.com/3671656786/parseflow-api)
[![License](https://img.shields.io/github/license/3671656786/parseflow-api?color=2dd4bf)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-brightgreen?style=flat-square)](https://nodejs.org/)

> ⚠️ **目前處於開發階段（In Development）**：專案持續迭代中，介面契約、設定與功能可能調整，暫不建議用於正式關鍵業務。

獨立、可自架設的多平台媒體解析 SaaS API 平台。基於 Node.js 原生 ESM，**精簡後端依賴**（僅 `dotenv`，安裝腳本自動下載/更新，無 CDN 外連），支援 Windows / Ubuntu 22.04 一鍵部署，**全程本機解析、不依賴任何上游解析服務**。[简体中文](README.md) | 繁體中文 | [English](README.en-US.md)

## 特性

- 🔗 **多平台解析**：內建 8 平台（嗶哩嗶哩 / 抖音 / 今日頭條 / 小紅書 / 快手 / TikTok / X / Telegram）＋ 本地擴充 42 平台（**依官方 `ucmao/media-parser` Python 版逐平台移植為 TS/JS**：185 網域官方辨識目錄、短鏈解析、官方欄位語意）
- 🧩 **支援含連結文字**：`text` 參數可直接傳入整段中文分享文案，自動擷取連結
- 🛡️ **完整營運 SaaS**：前台體驗頁、使用者中心、管理後台、註冊登入、API Key、積分扣費、三級 QPS 限流、呼叫日誌
- 🚀 **成長與開放能力**：分銷返傭與提現、積分轉贈、限時活動與折扣、多幣種儲值訂單與支付網關簽名回調、Go / C# / Kotlin SDK、OpenAPI 3.1（含 `webhooks` 與 `X-Sandbox` 參數）與文件頁線上除錯、`X-Sandbox` 沙箱呼叫、Webhook 事件訂閱中心（5 類事件、失敗重試與重放）、用量報表（JSON / CSV / PDF 與定時郵件訂閱）、直連健康巡檢、異常登入告警、線上會話清單（含外部應用會話）與單踢 / 一鍵全部下線、音訊／字幕擷取、AI 內容摘要、批次任務中心（txt / csv 清單、進度持久化、ZIP 匯出）、解析結果短鏈分享（可選存取密碼／瀏覽上限）與二維碼、外部應用裝置授權登入（類 2FA 確認，換取專用 Key＋工作階段 Token）
- 📚 **API 文件與範例**：網站內建完整文件與線上除錯，附 Python / JavaScript / TypeScript / PHP / Rust / Java / C++ 七語言完整可執行範例 + cURL
- ▶️ **前端線上觀看**：解析結果頁直接播放（瀏覽器直連 CDN，流量不經過本站伺服器）；B 站用官方嵌入播放器，其他平台直連；防盜鏈 403 直鏈可用 `examples/nodejs/local-player-proxy.mjs` 本機代理觀看／下載
- ⬇️ **瀏覽器直連下載 + 原有代理**：解析結果提供「瀏覽器直連下載」——瀏覽器直接向 CDN 發起下載，**不消耗伺服器流量**，依檔案大小收取 **0.1 積分/MB** 服務費；同時保留原有「代理下載」——伺服器中轉、依實際流量 1 積分/MB 即時扣費，支援多執行緒、斷點續傳與失敗只扣已消耗；偵測到防盜鏈（Referer 校驗）時自動切換代理下載，確保可下載
- 📧 **信箱唯一與找回密碼**：一個信箱僅可註冊一個帳號（忽略大小寫與前後空白）；登入彈窗支援「忘記密碼？」透過信箱驗證碼重設密碼，重設後舊工作階段立即失效；驗證碼／找回密碼／積分到期提醒／Key 用量告警／SMTP 測試郵件統一使用品牌化 HTML 範本並附純文字回退
- 🤖 **完整 QQ 官方機器人外掛**：`integrations/kakake-plugin/GF-plugin-parseflow` 可直接放入咔咔珂 `plugins/`，完整文件在網站「使用教程」直接展示
- ⬆️ **一鍵腳本**：Windows / Linux 雙端 `install.*` 與 `onekey.*`，Linux 註冊系統指令 `apikzt`
- 🌏 **跨系統與反向代理**：Ubuntu 22.04 systemd / Docker Compose；Nginx 反代真實 IP 辨識（防偽造）
- 🌐 **多語言介面**：網站一鍵切換簡體中文 / 繁體中文 / English，所有介面同步適配
- 🖥️ **獨立控制台頁面**：`/user` 使用者中心、`/admin` 管理後台各自獨立，左側邊欄工作台＋概覽 KPI、呼叫統計、套餐積分、Webhook、定時任務、快取與 2FA，桌面／平板／手機全適配
- 💾 **遠端自動備份**：每天凌晨 04:00 自動備份 1 次（時間／保留份數可改，預設保留 14 份），支援遠端目錄／WebDAV／S3 相容儲存／SSH 金鑰同步，後台可一鍵測試與修改；2FA 為自願開啟，不強制啟用
- 🗄️ **SQLite 歷史歸檔（可選，預設開啟）**：呼叫日誌／積分流水／稽核完整歷史旁路歸檔到 `data/core/archive.db`（Node 22.5+ 內建零依賴），主儲保持權威、保留策略不變；批次非同步寫入不影響解析效能，Node 版本過低或出錯自動停用降級，備份前自動合併 WAL
- 🚀 **可選 Redis 統一加速（總開關 `OTP_REDIS_ENABLED`）**：開啟後驗證碼、解析結果熱點快取、QPS／限流計數、登入工作階段（登出／失效即時生效）、批次任務佇列與即時排行榜全部接入 Redis 並跨實例共享；預設關閉使用本地實作，Redis 暫時不可用自動熔斷並回退本地，不影響正常使用
- 🗂️ **使用者隔離與分類分片儲存**：`data/` 依 core／users／apikeys／logs／runtime／backup 分類；每個使用者擁有獨立專屬資料夾 `users/homes/<userId>/`，其 API Key（每 100 個一組）、個人日誌與積分流水的互不共用，管理員仍可全域查看；舊路徑自動平滑遷移且保持相容

## 架構

```
                    ┌──────────────────────────────────┐
                    │  Nginx (80/443)  選用            │
                    │  TLS 終止 + 反代 + 傳 X-Real-IP  │
                    └──────────────┬───────────────────┘
                                   │ :8790
              ┌────────────────────▼─────────────────────┐
              │   單一 Node.js 行程 (src/main.mjs)        │
              │  前台體驗 / API 文件 / 使用者 / 管理後台   │
              │  /api/v1/* 開放介面 + 鑑權/限流/積分/日誌 │
              └──────────────┬───────────────────────────┘
                             │
        ┌────────────────────┴────────────────────┐
        │ 內建 8 平台引擎   │  本地擴充 45 平台    │
        └────────────────────┴────────────────────┘
                             │
                      data/db.json (原子寫)
```

**為什麼全本地？** 解析鏈路不呼叫任何第三方解析服務，避免上游失效、配額與隱私外洩；伺服器只需 Node.js 20+，無 Python、無瀏覽器、無外部資料庫。

## 目錄結構

| 路徑 | 說明 |
|---|---|
| `src/main.mjs` | HTTP 入口與靜態資源快取 |
| `src/engines/media-engine.mjs` | 內建 8 平台解析引擎（esbuild 打包） |
| `src/engines/local-platforms.mjs` | 本地擴充 45 平台 TS/JS 解析器 |
| `src/registry/` | 宣告式 API 註冊表與平台網域目錄 |
| `src/server/` | 開放介面 / 認證 / 使用者中心 / 管理後台 |
| `web/` | 前台體驗頁 / API 文件 / 使用者中心 / 管理後台 / `i18n.js` |
| `integrations/kakake-plugin/` | 咔咔珂外掛適配（ESM JS） |
| `examples/` | Python / JavaScript / TypeScript / PHP / Rust / Java / C++ / cURL 七語言範例 |
| `scripts/` | `control.js`（控制中心）、`menu.js`、`register-cli.sh` |
| `install.bat` / `install.sh` | Windows / Linux 一鍵安裝（自動下載依賴 + 啟動） |
| `onekey.bat` / `onekey.sh` | Windows / Linux 一鍵運維選單 |
| `deploy/` | `parseflow.service`、`nginx-parseflow.conf` |
| `scripts/install-ubuntu22.sh` | Ubuntu 22.04 systemd 一鍵安裝 |

---

## 快速開始

### 環境要求

- **Node.js ≥ 20**（建議 22 LTS；無需安裝執行期依賴）
- Windows 10/11 或 Ubuntu 22.04 LTS（亦支援其它 Linux / macOS）
- 選用：Nginx（反向代理 + HTTPS）

### 一鍵安裝（建議，自動下載依賴 + 啟動）

**Linux / Ubuntu 22.04**（一行指令完成複製 + 檢查依賴 + 產生 `.env` + 註冊 `apikzt` + 啟動）：

```bash
curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash
# 指定目錄:
curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash -s -- /opt/parseflow-api
```

**Windows**：下載 `install.bat` 雙擊執行，或：

```powershell
Invoke-WebRequest -Uri https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.bat -OutFile install.bat
.\install.bat
```

兩個腳本都會自動檢查/安裝 Node.js 與依賴、複製或更新程式碼、產生 `.env`（含隨機初始管理員密碼），且**保留既有 `data/` 與 `.env`**。

### 手動執行（Windows / Linux 通用）

```bash
npm install --omit=dev       # 自動安裝後端依賴（腳本也會自動執行/更新）
cp .env.example .env         # 選用：設定埠與初始管理員密碼
node src/main.mjs
# 控制台: https://api.xiaoqirui.top
# 介面:   https://api.xiaoqirui.top/api/v1/media/parse
```

Windows 可雙擊 `onekey.bat`，Linux 可執行 `apikzt` 開啟彩色運維選單。

### 運維選單與系統指令

| 操作 | Windows | Linux（註冊後） |
|---|---|---|
| 開啟運維選單 | `onekey.bat` | `apikzt` |
| 啟動 / 停止 / 重啟 | `onekey.bat` → 1/2/3 | `apikzt start\|stop\|restart` |
| 狀態 / 日誌 | `onekey.bat` → 4/9 | `apikzt status` / `apikzt logs` |
| 備份 / 還原 / 更新 | `onekey.bat` → 6/7/8/10 | `apikzt backup\|restore\|update\|backup-status\|backup-test` |

手動註冊 Linux 系統指令：

```bash
sudo bash scripts/register-cli.sh /opt/parseflow-api
```

**資料相容適配**：`npm run compat:check` 唯讀體檢、`npm run compat:migrate` 冪等遷移，完整相容 v0 單檔／v1 根分片／v2 分類與使用者專屬目錄及舊備份，13 項校驗門檻保證不遺失、不重複。

**遠端自動備份**：每天 04:00 自動備份 1 次並保留最新 14 份（可在「管理後台 → 系統維護 → 遠端自動備份」或 `.env` 修改 `BACKUP_TIME`、`BACKUP_MAX_COUNT`、`REMOTE_BACKUP_*`）；遠端支援 `dir`／`webdav`／`s3`／`ssh`，預設僅本機。2FA 為自願開啟，平台不強制啟用。

**SQLite 歷史歸檔**：全站呼叫日誌、積分流水、稽核記錄在本機 JSON 保留策略之外，完整歷史旁路寫入 `data/core/archive.db`（Node 22.5+ 內建 `node:sqlite`，無第三方依賴；`SQLITE_ENABLED` 預設 true，Node 版本過低自動停用）。查詢走管理後台 `GET /admin/api/archive`（統計）與 `GET /admin/api/archive/query?table=calls|ledger|audit&userId=&from=&to=&limit=`（全參數化防注入），`POST /admin/api/archive/prune` 手動清理；`SQLITE_RETENTION_DAYS` 設為正數時每 6 小時自動清理過期資料，0 為永久保留。寫入為 2 秒批次非同步，失敗自動停用不影響 API；備份前自動 checkpoint 合併 WAL，`archive.db` 隨 `data/` 一起備份。

**可選 Redis 加速**：在 `.env` 設定 `OTP_REDIS_ENABLED=true` 並配置 `REDIS_URL`（如 `redis://:密碼@127.0.0.1:6379/0`）後，以下功能共用這一個總開關與同一連線：① 驗證碼與發碼節流；② 解析結果熱點快取（5 分鐘，多實例共享）；③ QPS／限流計數（全域／使用者／Key／單日額度）；④ 登入工作階段（伺服器端工作階段白名單，登出／註銷立即失效）；⑤ 批次解析任務佇列（Redis 佇列 + worker）；⑥ 即時排行榜（3 秒短快取並隨日誌寫入失效）。Redis 連線失敗會自動熔斷 15 秒並回退本地實作；未配置 Redis 時維持原有零依賴行為。

---

## 開放介面

### `POST /api/v1/media/parse`（亦支援 `GET`）

鑑權：`Authorization: Bearer <API_KEY>` 或 `X-API-Key: <API_KEY>` 或 `?key=<API_KEY>`。

| 參數 | 類型 | 說明 |
| --- | --- | --- |
| `text` | string | **連結或含連結文字**，支援整段中文分享文案 |
| `url` / `link` | string | `text` 的別名，方便直接傳 URL |

```bash
curl -X POST https://api.xiaoqirui.top/api/v1/media/parse \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer apk_你的金鑰' \
  -d '{"text":"7.22 複製開啟抖音，看看【範例作品】https://v.douyin.com/xxxxx/"}'
```

**統一以 HTTP 狀態碼判斷成敗，回應不含 `ok` 欄位**（完整碼表：`GET /status-codes.json`）：200 成功 · 202 批次受理 · 400 參數錯誤 · 401 金鑰無效 · 403 停用/積分不足/權限不足 · 404 不存在 · 405 方法不允許 · 422 解析失敗 · 429 三級限流 · 500 內部錯誤 · 503 服務不可用。

成功回應：

```json
{
  "code": 0, "message": "ok", "requestId": "uuid",
  "data": {
    "source": "builtin", "platform": "blbl", "platformName": "嗶哩嗶哩",
    "type": "video", "title": "範例影片標題", "author": "UP主名稱",
    "cover": "https://...", "videoUrl": "https://...",
    "videoList": ["https://..."], "images": [],
    "stats": { "views": 12345, "likes": 678 }
  },
  "meta": { "api": "media.parse", "version": "1.0", "elapsedMs": 312 }
}
```

錯誤碼：`40001–40003` 參數錯誤 · `40101` 金鑰無效 · `40301–40304` 停用/積分不足/IP 封鎖 · `42201–42203` 解析失敗 · `42901–42903` 三級限流 · `50300` 總開關關閉。

## 六語言呼叫範例（均可直接複製執行、已實測通過）

| 語言 | 檔案 | 執行命令 |
| --- | --- | --- |
| Python | `examples/python/parse.py` | `python3 examples/python/parse.py "連結"` |
| JavaScript | `examples/nodejs/parse.mjs` | `node examples/nodejs/parse.mjs "連結"` |
| TypeScript | `examples/nodejs/parse.ts` | `npx tsx examples/nodejs/parse.ts "連結"` |
| PHP | `examples/php/parse.php` | `php examples/php/parse.php "連結"` |
| Rust | `examples/rust/src/main.rs` | `cargo run --manifest-path examples/rust/Cargo.toml -- "連結"` |
| Java | `examples/java/ParseFlowClient.java` | `javac examples/java/ParseFlowClient.java && java -cp examples/java ParseFlowClient "連結"` |
| C++ 17 | `examples/cpp/parse.cpp` | `cd examples/cpp && make && ./parseflow-parse "連結"` |

統一設定 `API_BASE_URL=https://api.xiaoqirui.top` 與 `API_KEY=apk_你的金鑰`；網站「API 文件 → 完整範例」亦提供七語言完整程式碼一鍵複製，並支援 `/sdk/{nodejs|typescript|php|java|rust|cpp|go|csharp|kotlin}` 單檔下載（新增 Go / C# / Kotlin 與 OpenAPI 3.1 文件頁線上除錯）。詳見 `使用教程/03-Java与Rust接入.md`。

## 咔咔珂（kakake）外掛適配

`integrations/kakake-plugin/GF-plugin-parseflow` 是完整可直接使用的 QQ 官方機器人（API v2）解析外掛，零第三方依賴。將**整個資料夾**放入 kakake 的 `plugins/`（資料夾名須以 `GF-` 開頭，且與 `package.json.name`、`plugin.json.name` 一致），在主控台設定 API Key 與 `https://api.xiaoqirui.top`（外掛自動拼接 `/api/v1/media/parse`），或編輯 `data/<帳號>/GF-plugin-parseflow/config.json`：

```json
{ "apiKey": "apk_你的金鑰", "baseUrl": "https://api.xiaoqirui.top" }
```

支援 `解析幫助`（Markdown 藍字按鈕選單）、`解析 <連結>`、`解析影片`（官方分片上傳）、`解析圖集`、按群獨立開關、自動解析、群白名單、素材複用與 `我的openid`；其它外掛可透過 `ctx.getPluginExports('GF-plugin-parseflow').parse(text)` 複用。完整設定表、全部指令與 FAQ 已直接在網站「使用教程」頁展示，並打入一鍵下載 ZIP。

## Ubuntu 22.04 與 Nginx 反向代理

systemd 一鍵安裝（保留 `data/` 與 `.env`）：

```bash
git clone git@github.com:3671656786/parseflow-api.git
cd parseflow-api
sudo bash scripts/install-ubuntu22.sh
```

Docker Compose：

```bash
API_PLATFORM_ADMIN_PASSWORD='你的初始密碼' docker compose up -d --build
```

Nginx 反向代理參考 `deploy/nginx-parseflow.conf`（預設範例網域 `api.xiaoqirui.top`，依實際網域與憑證調整），並設定可信代理來源：

```env
API_PLATFORM_TRUSTED_PROXIES=127.0.0.1
```

僅當 TCP 對端命中可信清單時才採信 `X-Real-IP` / `X-Forwarded-For`，真實 IP 寫入呼叫日誌並用於限流與黑名單；Linux 解析引擎預設直連，需代理時設定 `HTTP_PROXY` / `HTTPS_PROXY` / `X_PROXY_URL`。

## 環境變數

| 變數 | 預設值 | 說明 |
| --- | --- | --- |
| `API_PLATFORM_HOST` | `0.0.0.0` | 監聽位址 |
| `API_PLATFORM_PORT` | `8790` | 監聽埠 |
| `API_PLATFORM_ADMIN_PASSWORD` | 自動產生 | 首次初始化 `admin` 密碼 |
| `API_PLATFORM_RATE_LIMIT` | `60` | 單 Key 預設 QPS（次/分） |
| `API_PLATFORM_CORS_ORIGINS` | `*` | 跨域來源，逗號分隔 |
| `API_PLATFORM_TRUSTED_PROXIES` | 空 | 可信 Nginx 代理 IP/CIDR |
| `API_PLATFORM_PUBLIC_URL` | 依請求 Host | 文件顯示的對外位址 |
| `API_PLATFORM_DATA_DIR` | `./data` | 資料目錄 |

## 靜態資源快取策略

仿 `notes/utils/asset-version.js` 實作，兼顧弱網與回訪零流量：

| 資源類型 | 回應標頭 | 行為 |
|---|---|---|
| `index.html` | `Cache-Control: no-cache, must-revalidate` + `ETag` | 每次協商校驗；未變更僅回 `304`（空回應體），變更才回傳新 HTML |
| `styles.css` / `design-tokens.css` / `app.mjs` / `i18n.js` | HTML 注入 `?v=<md5前10位>`，`public, max-age=31536000, immutable` | 首次下載後瀏覽器永久本機快取；檔案未變不請求、零位元組；僅變動檔案 URL 改變並重新下載 |
| 圖片 / 字型 / 附件（`.png/.jpg/.webp/.svg/.ico/.pdf/.zip/...`） | `public, max-age=31536000, immutable` | 永久強快取，回訪零流量 |
| `/openapi.json`、`/postman.json`、`/status-codes.json`、`/api/tutorials`、`/sdk/*` | `ETag` + `no-cache, must-revalidate` | 未變更回 `304`，只傳變動內容 |

雜湊依 `mtime + size` 快取於行程內，檔案不變不重算；JS 模組內相對 `import` 亦同步注入版本，避免重複下載無版本副本。Nginx 反向代理預設透傳 `ETag` / `Cache-Control`，無需額外設定。

## 擴充新 API（預留擴充點）

平台為後續新增介面（如天氣查詢、隨機一言等）預留**模組自動探索**機制，範本見 `src/registry/apis/_template.mjs` 與 `src/registry/api-template.mjs`：

1. 複製範本為 `src/registry/apis/<名稱>.mjs`，匯出 `api` 物件（實作 `id / path / methods / params / handler / examples`）；檔名不以 `_` 開頭即自動載入；
2. 也可在 `src/registry/index.mjs` 的 `CORE_APIS` 手動註冊；
3. **無需修改核心程式碼**：鑑權、三級 QPS 限流、積分扣費、呼叫日誌、Key 權限、Webhook、快取、控制台文件、線上除錯、`/openapi.json`、`/postman.json` 與 SDK 產生器全部自動生效。

`handler({ params, req, key, user })` 回傳 `{ status, code, message, data? }`，HTTP 狀態碼遵循 `/status-codes.json`；`code: 0` 表示成功。

**按介面積分**：管理後台「全域設定 → 介面計費」可為每個介面單獨設定每次成功呼叫扣除的積分，支援一鍵批量填寫全部介面後儲存；未單獨設定的介面回退全域 `creditCostPerCall`。

## 站內教程與安全設定

- 網站「使用教程」頁內建 8 篇簡體/繁體教程與英文教程，倉庫對應 `使用教程/` 目錄。
- 註冊需郵箱驗證碼：複製 `.env.example` 為 `.env` 並填寫 `SMTP_*`（QQ 郵箱用授權碼）；`.env` 已加入 `.gitignore`，絕不上傳隱私資訊。
- 埠在 `.env` 的 `API_PLATFORM_PORT` 修改，預設 8790；無 `.env` 時使用預設埠，**網站與 API 始終共用同一埠**。

## 測試

```bash
npm test          # 功能與整合測試（191 項）
npm run stress    # 高並發壓力測試，最高已測試 1000 並發
```

**並發壓力測試**：`scripts/stress-test.mjs` 在隔離的暫存資料目錄啟動完整服務，覆蓋多使用者並發註冊/登入、並發建立 API Key、1000 並發開放介面呼叫、並發積分扣減一致性、並發兌換碼防超發、教程 ZIP 每 IP 每小時 5 次限流與混合讀寫壓力。

> **最高測試並發：1000**（連續 3 次通過，0 個 5xx，積分扣減與餘額一致，UID 無重複，單次兌換碼僅成功 1 次，健康檢查正常）。可自訂並發數：`node scripts/stress-test.mjs 200`。

## 安全須知

1. `.env`、`data/db.json`、`data/secret.json` 含憑據，已在 `.gitignore` 排除，絕不入庫。
2. 線上更新（`apikzt update` / `onekey.bat → 8`）只覆寫程式碼，先自動備份 `data/` 與 `.env`。
3. 公開網路部署請設定 HTTPS、Nginx 可信代理與防火牆，並定期更換管理員密碼與 API Key。
4. 金鑰清單僅顯示精簡前綴遮罩（`apk_xxxx••••`）；使用者可在「使用者中心 → API 金鑰」輸入登入密碼驗證後查看/複製完整金鑰，操作會記入安全稽核（金鑰副本以服務端主金鑰 AES-256-GCM 加密儲存）。歷史金鑰無加密副本時無法找回，請新建替換。

## 授權與聲明

MIT License。解析引擎參考/移植 [ucmao/media-parser](https://github.com/ucmao/media-parser)（MIT）與 [kakake](https://github.com/tc-404/kakake)（MIT）的開源實作；僅用於公開 UGC 內容的技術研究與合法整合，請遵守各平台服務條款與相關法規。
