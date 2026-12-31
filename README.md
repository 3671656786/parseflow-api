# ParseFlow · 析流

[![状态](https://img.shields.io/badge/status-in%20development-orange?style=flat-square)](https://github.com/3671656786/parseflow-api)
[![版本](https://img.shields.io/badge/version-1.0.0-2dd4bf?style=flat-square)](https://github.com/3671656786/parseflow-api)
[![License](https://img.shields.io/github/license/3671656786/parseflow-api?color=2dd4bf)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A520-brightgreen?style=flat-square)](https://nodejs.org/)

> ⚠️ **当前处于开发阶段（In Development）**：项目持续迭代中，接口契约、配置与功能可能调整，暂不建议用于生产关键业务。

一个独立、可自托管的多平台媒体解析 SaaS API 平台。基于 Node.js 原生 ESM，**依赖精简**（仅 `dotenv`，安装脚本自动下载/更新，无 CDN 外链），支持 Windows / Ubuntu 22.04 一键部署，**全程本地解析、不依赖任何上游解析服务**。简体中文 | [繁體中文](README.zh-TW.md) | [English](README.en-US.md)

## 特性

- 📐 **「温暖纸张 × 森林青绿」设计系统**：OKLCH 色彩、衬线标题、纸张纹理、明暗主题与手机 / 平板 / 桌面响应式
- 🌐 **三语一键切换**：简体中文 / 繁體中文 / English，新增界面自动适配
- 🔗 **多平台解析**：内置 8 平台（B站 / 抖音 / 今日头条 / 小红书 / 快手 / TikTok / X / Telegram）+ 本地扩展 42 平台（**按官方 `ucmao/media-parser` Python 版逐平台移植为 TS/JS**：185 域名官方识别目录、短链解析、官方字段语义）
- 🧩 **支持含链接文本**：`text` 参数直接吃整段中文分享文案，自动提取链接
- 🛡️ **完整运营 SaaS**：前台体验页、用户中心、管理后台、注册登录、API Key、积分扣费、三级 QPS 限流、调用日志
- 📚 **API 文档与示例**：网站内置完整文档与在线调试，附带 Python / JavaScript / TypeScript / PHP / Rust / Java / C++ 七语言完整可运行示例 + cURL
- ▶️ **前端在线观看**：解析结果页直接播放（浏览器直连 CDN，流量不经过本站服务器）；B 站用官方嵌入播放器，其它平台直连；防盗链 403 直链可用 `examples/nodejs/local-player-proxy.mjs` 本机代理观看/下载
- ⬇️ **浏览器直连下载 + 原有代理**：解析结果提供「浏览器直连下载」——浏览器直接向 CDN 发起下载，**不消耗服务器流量**，按文件大小收取 **0.1 积分/MB** 服务费；同时保留原有「代理下载」——服务器中转、按实际流量 1 积分/MB 实时扣费，支持多线程、断点续传与失败只扣已消耗；检测到防盗链（Referer 校验）时自动切换代理下载，保证可下载
- 📧 **邮箱唯一与找回密码**：一个邮箱仅可注册一个账号（忽略大小写与首尾空格）；登录弹窗支持「忘记密码？」通过邮箱验证码重置密码，重置后旧会话立即失效；验证码 / 找回密码 / 积分到期提醒 / Key 用量告警 / SMTP 测试邮件统一使用品牌化 HTML 模板并带纯文本回退
- 🤖 **完整 QQ 官方机器人插件**：`integrations/kakake-plugin/GF-plugin-parseflow` 可直接装入咔咔珂 `plugins/`，完整文档在网站「使用教程」直接展示
- ⬆️ **一键脚本**：Windows / Linux 双端 `install.*` 与 `onekey.*`，Linux 注册系统命令 `apikzt`
- 🌏 **跨系统与反代**：Ubuntu 22.04 systemd / Docker Compose；Nginx 反代真实 IP 识别（防伪造）
- 📦 **完整运营能力**：批量解析队列、直链诊断（零流量代理）、OpenAPI / Postman / SDK、套餐与积分流水、Webhook 回调、统计看板、Key 精细化权限、热点缓存与并发控制、定时监控、自愿开启的 2FA 与审计、注册邮箱验证码
- 🚀 **增长与开放能力**：分销返佣与提现、积分转赠、限时活动与折扣、多货币充值订单与支付网关验签回调、Go / C# / Kotlin SDK、OpenAPI 3.1（含 `webhooks` 与 `X-Sandbox` 参数）与文档页在线调试、`X-Sandbox` 沙箱调用、Webhook 事件订阅中心（5 类事件、失败重试与重放）、用量报表（JSON / CSV / PDF 与定时邮件订阅）、直链健康巡检、异常登录告警、在线会话列表（含外部应用会话）与单踢 / 一键全部下线、音频 / 字幕提取、AI 内容摘要、批量任务中心（txt / csv 清单、进度持久化、ZIP 导出）、解析结果短链分享（可选访问密码 / 浏览上限）与二维码、外部应用设备授权登录（类 2FA 确认，换取专用 Key + 会话 Token，可配授权费、每应用首次免费）
- 💾 **远程自动备份**：每天凌晨 04:00 自动备份 1 次（时间/保留份数可改，默认保留 14 份），支持远端目录 / WebDAV / S3 兼容存储 / SSH 密钥同步，后台可一键测试与修改
- 🗄️ **SQLite 历史归档（可选，默认开启）**：调用日志 / 积分流水 / 审计完整历史旁路归档到 `data/core/archive.db`（Node 22.5+ 内置零依赖），主存储保持权威、保留策略不变；批量异步写入不影响解析性能，Node 版本过低或出错自动禁用降级，备份前自动合并 WAL
- 🚀 **可选 Redis 统一加速（总开关 `OTP_REDIS_ENABLED`）**：开启后验证码、解析结果热点缓存、QPS/限流计数、登录会话（登出/失效即时生效）、批量任务队列与实时排行榜全部接入 Redis 并在多实例间共享；默认关闭使用本地实现，Redis 临时不可用自动熔断并回退本地，不影响正常使用
- 🗂️ **用户隔离与分类分片存储**：`data/` 按 core / users / apikeys / logs / runtime / backup 分类；每个用户拥有独立专属文件夹 `users/homes/<userId>/`，其 API Key（每 100 个一组）、个人日志与积分流水互不共用，管理员可全局查看；旧路径自动平滑迁移且保持兼容
- 📖 **站内教程**：7 篇简体/繁體教程 + 2 篇英文教程（含 Java/Rust 接入指南），网站「使用教程」页直接阅读
- 🖥️ **独立控制台页面**：`/user` 用户中心、`/admin` 管理后台各自独立，左侧边栏工作台 + 概览 KPI、调用统计、套餐积分、Webhook、定时任务、缓存与 2FA，桌面/平板/手机全适配
- ⚡ **浏览器本地缓存**：静态资源内容哈希版本化 + ETag 304，服务端未更新不重复下载，只传改动文件；图片/附件永久强缓存，回访零流量
- 🔌 **预留扩展**：声明式 API 注册表与适配器模板，后续新增接口自动接入鉴权、限流、计费、日志、文档与 SDK

## 架构

```
                    ┌──────────────────────────────────┐
                    │  Nginx (80/443)  可选            │
                    │  TLS 终止 + 反代 + 传 X-Real-IP  │
                    └──────────────┬───────────────────┘
                                   │
                              :8790
                                   │
              ┌────────────────────▼─────────────────────┐
              │   单个 Node.js 进程 (src/main.mjs)        │
              │  前台体验 / API 文档 / 用户中心 / 管理后台  │
              │  /api/v1/* 开放接口 + 鉴权/限流/积分/日志 │
              └──────────────┬───────────────────────────┘
                             │
         ┌───────────────────┴────────────────────┐
         │ 内置 8 平台引擎    │  本地扩展 45 平台   │
         └───────────────────┴────────────────────┘
                             │
                      data/db.json (原子写)
```

**为什么全本地？** 解析链路不调用任何第三方解析服务，避免上游失效、配额与隐私外泄；服务端只需 Node.js 20+，无 Python、无浏览器、无外部数据库。

## 目录结构

| 路径 | 说明 |
|---|---|
| `src/main.mjs` | HTTP 入口与静态资源缓存 |
| `src/engines/media-engine.mjs` | 内置 8 平台解析引擎（esbuild 打包） |
| `src/engines/local-platforms.mjs` | 本地扩展平台调度（官方目录识别 + 迁移解析器优先） |
| `src/engines/official/` | 官方 Python 解析器 TS/JS 迁移（catalog / http / html / parsers/*） |
| `src/registry/` | 声明式 API 注册表与平台域名目录 |
| `src/server/` | 开放接口 / 认证 / 用户中心 / 管理后台 |
| `web/` | 前台体验页 / API 文档 / 用户中心 / 管理后台 |
| `integrations/kakake-plugin/` | 咔咔珂插件适配（ESM JS） |
| `examples/` | Python / JavaScript / TypeScript / PHP / Rust / Java / C++ / cURL 七语言示例 |
| `scripts/` | `control.js`（控制中心）、`menu.js`、`register-cli.sh` |
| `install.bat` / `install.sh` | Windows / Linux 一键安装（自动下载依赖 + 启动） |
| `onekey.bat` / `onekey.sh` | Windows / Linux 一键运维菜单 |
| `deploy/` | `parseflow.service`、`nginx-parseflow.conf` |
| `scripts/install-ubuntu22.sh` | Ubuntu 22.04 systemd 一键安装 |

---

## 快速开始

### 环境要求

- **Node.js ≥ 20**（推荐 22 LTS；无需 npm 安装运行时依赖）
- Windows 10/11 或 Ubuntu 22.04 LTS（亦支持其它 Linux / macOS）
- 可选：Nginx（反向代理 + HTTPS）

### 一键安装（推荐，自动下载依赖 + 启动）

**Linux / Ubuntu 22.04**（一行命令完成克隆 + 装依赖 + 生成 `.env` + 注册 `apikzt` + 启动）：

```bash
curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash
# 指定目录:
curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash -s -- /opt/parseflow-api
```

**Windows**：下载 `install.bat` 双击运行，或：

```powershell
Invoke-WebRequest -Uri https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.bat -OutFile install.bat
.\install.bat
```

两个脚本都会自动检查/安装 Node.js 与依赖、克隆或更新代码、生成 `.env`（含随机初始管理员密码），且**保留已有 `data/` 与 `.env`**。

### 手动运行（Windows / Linux 通用）

```bash
npm install --omit=dev       # 自动安装后端依赖（脚本也会自动执行/更新）
cp .env.example .env         # 可选：设置端口与初始管理员密码
node src/main.mjs
# 控制台: https://api.xiaoqirui.top
# 接口:   https://api.xiaoqirui.top/api/v1/media/parse
```

Windows 也可双击 `onekey.bat`，Linux 可执行 `apikzt` 打开彩色运维菜单。

### 一键运维菜单与系统命令

| 操作 | Windows | Linux（注册后） |
|---|---|---|
| 打开运维菜单 | `onekey.bat` | `apikzt` |
| 启动 / 停止 / 重启 | `onekey.bat` → 1/2/3 | `apikzt start\|stop\|restart` |
| 状态 / 日志 | `onekey.bat` → 4/9 | `apikzt status` / `apikzt logs` |
| 备份 / 恢复 / 更新 | `onekey.bat` → 6/7/8/10 | `apikzt backup\|restore\|update\|backup-status\|backup-test` |

Linux 手动注册系统命令：

```bash
sudo bash scripts/register-cli.sh /opt/parseflow-api
```

**数据兼容适配**：`npm run compat:check` 只读体检、`npm run compat:migrate` 幂等迁移，完整兼容 v0 单文件 / v1 根分片 / v2 分类与用户专属目录及旧备份，13 项校验门禁保证不丢失、不重复。

**远程自动备份**：默认每天 04:00 自动备份 1 次并保留最新 14 份（可在「管理后台 → 系统维护 → 远程自动备份」或 `.env` 修改 `BACKUP_TIME`、`BACKUP_MAX_COUNT`、`REMOTE_BACKUP_*`）；远端支持 `dir` / `webdav` / `s3` / `ssh`，默认仅本地。2FA 为自愿开启，平台不强制启用。

**SQLite 历史归档**：全站调用日志、积分流水、审计记录在本地 JSON 保留策略之外，完整历史旁路写入 `data/core/archive.db`（Node 22.5+ 内置 `node:sqlite`，无第三方依赖；SQLITE_ENABLED 默认 true，Node 版本过低自动禁用）。查询走管理后台 `GET /admin/api/archive`（统计）与 `GET /admin/api/archive/query?table=calls|ledger|audit&userId=&from=&to=&limit=`（全参数化防注入），`POST /admin/api/archive/prune` 手动清理；`SQLITE_RETENTION_DAYS` 设为正数时每 6 小时自动清理过期数据，0 为永久保留。写入为 2 秒批量异步，失败自动禁用不影响 API；备份前自动 checkpoint 合并 WAL，`archive.db` 随 `data/` 一起备份。

**可选 Redis 加速**：在 `.env` 设置 `OTP_REDIS_ENABLED=true` 并配置 `REDIS_URL`（如 `redis://:密码@127.0.0.1:6379/0`）后，以下功能共用这一个总开关与同一连接：① 验证码与发码节流；② 解析结果热点缓存（5 分钟，多实例共享）；③ QPS/限流计数（全局/用户/Key/单日额度）；④ 登录会话（服务端会话白名单，登出/注销立即失效）；⑤ 批量解析任务队列（Redis 队列 + worker）；⑥ 实时排行榜（3 秒短缓存并随日志写入失效）。Redis 连接失败会自动熔断 15 秒并回退本地实现；未配置 Redis 时保持原有零依赖行为，无需安装 Redis。

---

## 开放接口

### `POST /api/v1/media/parse`（亦支持 `GET`）

鉴权：`Authorization: Bearer <API_KEY>` 或 `X-API-Key: <API_KEY>` 或 `?key=<API_KEY>`。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `text` | string | **链接或含链接文本**，支持整段中文分享文案 |
| `url` / `link` | string | `text` 的别名，方便直接传 URL |

```bash
curl -X POST https://api.xiaoqirui.top/api/v1/media/parse \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer apk_你的密钥' \
  -d '{"text":"7.22 复制打开抖音，看看【示例作品】https://v.douyin.com/xxxxx/"}'
```

**统一以 HTTP 状态码判断成败，响应不含 `ok` 字段**（完整码表见 `GET /status-codes.json`）：200 成功 · 202 批量受理 · 400 参数错误 · 401 密钥无效 · 403 禁用/积分不足/权限不足 · 404 不存在 · 405 方法不允许 · 422 解析失败 · 429 三级限流 · 500 内部错误 · 503 服务不可用。

成功响应：

```json
{
  "code": 0, "message": "ok", "requestId": "uuid",
  "data": {
    "source": "builtin", "platform": "blbl", "platformName": "哔哩哔哩",
    "type": "video", "title": "示例视频标题", "author": "UP主名称",
    "cover": "https://...", "videoUrl": "https://...",
    "videoList": ["https://..."], "images": [],
    "stats": { "views": 12345, "likes": 678 }
  },
  "meta": { "api": "media.parse", "version": "1.0", "elapsedMs": 312 }
}
```

错误码：`40001/40002/40003` 参数错误 · `40101` 密钥无效 · `40301–40304` 禁用/积分不足/黑名单 · `42201–42203` 解析失败 · `42901–42903` 三级限流 · `50300` 总开关关闭。

### 媒体扩展接口与沙箱

| 接口 | 说明 |
| --- | --- |
| `POST /api/v1/media/parse` | 多平台媒体解析（已有） |
| `POST /api/v1/media/inspect` | 直链诊断（HEAD/Range 探测，零流量代理） |
| `POST /api/v1/media/audio` | 音频与字幕提取（按平台源数据返回，部分平台无独立音频流返回 `42205`） |
| `POST /api/v1/media/summarize` | AI 内容摘要（未配置模型自动回退本地抽取式摘要） |
| `POST /api/v1/media/share` | 用标题 / 直链 / 描述等真实字段生成短链分享（不触发解析） |
| `POST /api/v1/media/batch` | 批量解析任务（`items` 数组，202 受理，配合任务中心查询与导出） |

- **沙箱模式**：请求头 `X-Sandbox: true`、查询参数 `?sandbox=true` 或请求体 `sandbox: true` 任一命中即可。跳过积分预检与扣费，**不消耗 QPS 与单 Key 单日额度**（响应头 `X-RateLimit-Sandbox: skipped`），返回结构一致的模拟数据：`meta.creditsCost = 0`、`data.sandbox = true`，响应头 `X-ParseFlow-Sandbox: true`；真实参数校验（如空请求体）仍会返回 400。
- **接口计费**：`apiCosts` 新增 `media.audio`、`media.summarize`、`media.share`、`media.batch`、`media.inspect` 独立定价，后台「全局设置 → 接口计费」可逐项修改；`/api/auth/public` 与 OpenAPI 3.1 自动反映。

### 用户中心与后台新接口速查

| 模块 | 用户接口 | 管理后台接口 |
| --- | --- | --- |
| 分销返佣 | `GET /api/user/affiliate`、`POST /api/user/affiliate/bind`、`POST /api/user/affiliate/withdraw` | `GET /admin/api/affiliate`、`POST /admin/api/affiliate/settings` |
| 积分转赠 | `GET /api/user/transfers`、`POST /api/user/transfer` | `GET /admin/api/transfers` |
| 多货币充值 | `GET /api/user/recharges`、`POST /api/user/recharge`、`POST /api/user/recharge/:id/cancel` | `GET /admin/api/orders`、`POST /admin/api/orders/:id/confirm`、`GET/POST /admin/api/payments/config`（公开回调 `POST /api/payments/callback/:channel`） |
| 限时活动 | 公开摘要见 `GET /api/auth/public` | `GET/POST/DELETE /admin/api/campaigns` |
| Webhook 事件中心 | `GET /api/user/webhook-events`、`CRUD /api/user/webhooks`、`GET /api/user/webhook-deliveries`、`POST /api/user/webhook-deliveries/:id/replay` | `GET /admin/api/webhook-deliveries`、`POST /admin/api/webhook-deliveries/prune` |
| 用量报表 | `GET /api/user/reports?period=daily\|weekly\|monthly\|yearly&format=json\|csv\|pdf`、`GET/POST /api/user/reports/pref` | `GET /admin/api/reports`、`POST /admin/api/reports/run` |
| 登录安全 | `GET /api/user/security/login-alerts`、`POST /api/user/security/freeze-sessions` | `GET /admin/api/ops/login-alerts`、`POST /admin/api/ops/login-alerts/freeze` |
| 直链巡检 | — | `GET /admin/api/ops/health`、`POST /admin/api/ops/health/check` |
| 批量任务中心 | `GET/POST /api/user/batch/jobs`、`GET /api/user/batch/jobs/:id`、`GET /api/user/batch/jobs/:id/export?format=zip\|csv\|json` | `GET /admin/api/batch/jobs` |
| 短链分享 | `GET/POST /api/user/shares`（支持 `password` / `maxViews`）、`DELETE /api/user/shares/:code` | —（公开访问 `/s/:code`、`/api/share/:code`、二维码 `/api/share/:code/qr.svg`） |
| 多语言 SDK | `GET /sdk/{nodejs\|typescript\|php\|java\|rust\|cpp\|go\|csharp\|kotlin}` | — |
| 开放规范 | `GET /openapi.json`（OpenAPI 3.1.0，含 `webhooks`、`components.securitySchemes.ApiKeyAuth`） | — |
| 外部登录 / 云端存储 | 公开 `POST /api/external-auth/start`、`POST /api/external-auth/poll`、`POST /api/external-auth/token/verify`；云端 KV `GET/PUT/DELETE /api/external-auth/cloud/{ns}[/{key}]` | 后台 `GET/POST /admin/api/external-auth(/apps...)`、吊销 `POST /admin/api/external-auth/grants/:id/revoke` |

**Webhook 事件**：`parse.success`、`parse.failed`、`credits.changed`、`key.alert`、`task.changed`；每次投递带 `X-ParseFlow-Event` 与 HMAC `X-ParseFlow-Signature` 头，失败按 `WEBHOOK_RETRY_BASE_MS`（默认 1000ms，间隔 base / base×5 / base×30，最多 4 次尝试）退避重试，成功与失败记录均可在用户中心 / 后台重放。`credits.changed` 由积分入账触发，内部记账使用 `silent` 标志避免递归派发。

**限时活动**：`type: 'bonus'` 对正向积分入账按 `multiplier` 加成（兑换码 / 邀请码入账返回 `entry.bonusExtra`，余额同时增加），可选 `sources`（`checkin` / `invite` / `register` / `plan` / `redeem` / `other`）限定只对指定来源生效，留空表示全部正向来源；`type: 'discount'` 按接口（`apiIds`）与平台（`platforms`）覆盖折扣，`pricing.priceBreakdown` 返回 `discount / discountSource: 'campaign' / listedCost`，公开价格与真实扣费同源。

**支付网关回调**：在后台「充值订单 → 支付币种与渠道配置」为渠道填写「回调密钥」后，网关可向 `POST /api/payments/callback/:channel` 发送 JSON：`{ orderId, amount, tradeNo, status: "paid", sign }`。`sign` 为使用该渠道回调密钥对 `orderId|amount|tradeNo|status` 计算的 HMAC-SHA256 十六进制摘要（可带 `sha256=` 前缀）；也支持对原始请求体签名并通过 `X-Pay-Signature` 请求头传递。验签通过、订单渠道一致且金额匹配时自动确认到账并开通套餐；重复回调幂等返回 `alreadyPaid: true`，不重复发放积分。未配置回调密钥的渠道无法使用该入口（403），公开充值配置不会返回密钥。

**短链分享保护**：创建分享（或 `media.share`）可选传 `password`（最长 64 位，加盐 scrypt 存储）与 `maxViews`（0 表示不限）。带密码的 `/s/:code` 首次访问返回密码输入页（不泄露标题/直链），提交正确密码后写入按分享隔离的 HttpOnly 解锁 Cookie；`/api/share/:code` 可通过 `?password=` 访问，未授权返回 `40305`；超过浏览次数返回 `41002`（页面 410）。二维码生成不校验密码也不计入浏览次数，只有 `/s/:code` 页面访问才累加浏览数。

**直链健康巡检**：只保留最近 7 天内的解析直链样本（自动淘汰过期样本），每条探测超时 6 秒，避免失效直链长期污染平台健康度。

**环境变量补充**：`WEBHOOK_RETRY_BASE_MS`（Webhook 重试基础延迟）；`AI_SUMMARY_API_URL`、`AI_SUMMARY_API_KEY`、`AI_SUMMARY_MODEL`、`AI_SUMMARY_TIMEOUT_MS`（OpenAI 兼容 `/chat/completions`，留空使用本地摘要）。返佣比例 / 门槛、转赠费率 / 日限额、充值开关与支付配置、巡检开关等运营参数均保存在后台设置中，无需重启。

## 七语言调用示例（均可直接复制运行、已实测通过）

| 语言 | 文件 | 运行命令 |
| --- | --- | --- |
| Python | `examples/python/parse.py` | `python3 examples/python/parse.py "链接"` |
| JavaScript | `examples/nodejs/parse.mjs` | `node examples/nodejs/parse.mjs "链接"` |
| TypeScript | `examples/nodejs/parse.ts` | `npx tsx examples/nodejs/parse.ts "链接"` |
| PHP | `examples/php/parse.php` | `php examples/php/parse.php "链接"` |
| Rust | `examples/rust/src/main.rs` | `cargo run --manifest-path examples/rust/Cargo.toml -- "链接"` |
| Java | `examples/java/ParseFlowClient.java` | `javac examples/java/ParseFlowClient.java && java -cp examples/java ParseFlowClient "链接"` |
| C++ 17 | `examples/cpp/parse.cpp` | `cd examples/cpp && make && ./parseflow-parse "链接"` |

统一设置 `API_BASE_URL=https://api.xiaoqirui.top` 与 `API_KEY=apk_你的密钥`；网站「API 文档 → 完整示例」也提供七语言完整代码一键复制，并支持 `/sdk/{nodejs|typescript|php|java|rust|cpp|go|csharp|kotlin}` 单文件下载（新增 Go / C# / Kotlin 与 OpenAPI 3.1 文档页在线调试）。详见 `使用教程/03-Java与Rust接入.md`。

## 咔咔珂（kakake）插件适配

`integrations/kakake-plugin/GF-plugin-parseflow` 是完整可直接使用的 QQ 官方机器人（API v2）解析插件，零第三方依赖。把**整个文件夹**拷进 kakake 的 `plugins/`（文件夹名须以 `GF-` 开头，且与 `package.json.name`、`plugin.json.name` 一致），在控制台配置 API Key 与 `https://api.xiaoqirui.top`（插件自动拼接 `/api/v1/media/parse`），或编辑 `data/<账号>/GF-plugin-parseflow/config.json`：

```json
{ "apiKey": "apk_你的密钥", "baseUrl": "https://api.xiaoqirui.top" }
```

支持 `解析帮助`（Markdown 蓝字按钮菜单）、`解析 <链接>`、`解析视频 <链接>`（官方分片上传）、`解析图集`、按群独立开关、自动解析、群白名单、素材复用与 `我的openid`；其它插件可通过 `ctx.getPluginExports('GF-plugin-parseflow').parse(text)` 复用。完整配置表、全部指令与 FAQ 已直接在网站「使用教程」页展示，并打包进一键下载的 ZIP。

## Ubuntu 22.04 与 Nginx 反代

systemd 一键安装（保留 `data/` 与 `.env`）：

```bash
git clone git@github.com:3671656786/parseflow-api.git
cd parseflow-api
sudo bash scripts/install-ubuntu22.sh
```

Docker Compose：

```bash
API_PLATFORM_ADMIN_PASSWORD='你的初始密码' docker compose up -d --build
```

Nginx 反代参考 `deploy/nginx-parseflow.conf`（默认示例域名 `api.xiaoqirui.top`，按实际域名与证书调整），并设置可信代理来源：

```env
API_PLATFORM_TRUSTED_PROXIES=127.0.0.1
```

仅 TCP 对端命中可信列表时才采信 `X-Real-IP` / `X-Forwarded-For`，真实 IP 写入调用日志并用于限流与黑名单；Linux 解析引擎默认直连，需代理时设 `HTTP_PROXY` / `HTTPS_PROXY` / `X_PROXY_URL`。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `API_PLATFORM_HOST` | `0.0.0.0` | 监听地址 |
| `API_PLATFORM_PORT` | `8790` | 监听端口 |
| `API_PLATFORM_ADMIN_PASSWORD` | 自动生成 | 首次初始化 `admin` 密码 |
| `API_PLATFORM_RATE_LIMIT` | `60` | 单 Key 默认 QPS（次/分） |
| `API_PLATFORM_CORS_ORIGINS` | `*` | 跨域来源，逗号分隔 |
| `API_PLATFORM_TRUSTED_PROXIES` | 空 | 可信 Nginx 代理 IP/CIDR |
| `API_PLATFORM_PUBLIC_URL` | 按请求 Host | 文档展示的对外地址（线上部署示例 `https://api.xiaoqirui.top`） |
| `API_PLATFORM_DATA_DIR` | `./data` | 数据目录 |
| `WEBHOOK_RETRY_BASE_MS` | `1000` | Webhook 失败重试基础延迟（毫秒），间隔 base / base×5 / base×30，最多 4 次尝试 |
| `AI_SUMMARY_API_URL` | 空 | OpenAI 兼容 `/chat/completions` 地址；留空使用本地抽取式摘要 |
| `AI_SUMMARY_API_KEY` | 空 | 外部摘要模型密钥 |
| `AI_SUMMARY_MODEL` | `gpt-4o-mini` | 外部摘要模型名称 |
| `AI_SUMMARY_TIMEOUT_MS` | `15000` | 外部摘要调用超时（毫秒），失败自动回退本地摘要 |

## 静态资源缓存策略

仿 `notes/utils/asset-version.js` 实现，兼顾弱网与回访零流量：

| 资源类型 | 响应头 | 行为 |
|---|---|---|
| `index.html` | `Cache-Control: no-cache, must-revalidate` + `ETag` | 每次协商校验；未变更仅回 `304`（空响应体），变更才返回新 HTML |
| `styles.css` / `design-tokens.css` / `app.mjs` / `i18n.js` | HTML 注入 `?v=<md5前10位>`，`public, max-age=31536000, immutable` | 首次下载后浏览器永久本地缓存；文件未变不请求、零字节；仅变化的文件 URL 改变并重新下载 |
| 图片 / 字体 / 附件（`.png/.jpg/.webp/.svg/.ico/.pdf/.zip/...`） | `public, max-age=31536000, immutable` | 永久强缓存，回访零流量 |
| `/openapi.json`、`/postman.json`、`/status-codes.json`、`/api/tutorials`、`/sdk/*` | `ETag` + `no-cache, must-revalidate` | 未变更回 `304`，只传改动内容 |

哈希按 `mtime + size` 缓存在进程内，文件不变不重算；JS 模块内的相对 `import` 也同步注入版本，避免重复下载无版本副本。Nginx 反代默认透传 `ETag` / `Cache-Control`，无需额外配置。

## 扩展新 API（预留扩展点）

平台为后续新增接口（如查询天气、随机一言、OCR 等）预留了**模块自动发现**机制，模板见 `src/registry/apis/_template.mjs` 与 `src/registry/api-template.mjs`：

1. 复制模板为 `src/registry/apis/<名称>.mjs`，导出 `api` 对象（实现 `id / path / methods / params / handler / examples`）；文件名不以 `_` 开头即自动加载；
2. 也可在 `src/registry/index.mjs` 的 `CORE_APIS` 手动注册；
3. **无需改动核心代码**：鉴权、三级 QPS 限流、积分扣费、调用日志、Key 权限、Webhook、缓存、控制台文档、在线调试、`/openapi.json`、`/postman.json` 与 SDK 生成器全部自动生效。

`handler({ params, req, key, user })` 返回 `{ status, code, message, data? }`，HTTP 状态码遵循 `/status-codes.json`；`code: 0` 表示成功。

**按接口积分**：管理后台「全局设置 → 接口计费」可为每个接口单独设置每次成功调用扣除的积分，支持一键批量填充全部接口后保存；未单独配置的接口回退全局 `creditCostPerCall`。

## 站内教程与安全配置

- 网站「使用教程」页与一键下载 ZIP 仅包含 **API 调用教程**（`使用教程/`：新人上手、API 对接与多语言示例、Java/Rust 接入、咔咔珂插件、批量 Webhook、2FA 与密钥安全、插件开发提示词），以及英文版 `使用教程/en/02-API.md`、`03-Java-Rust.md` 和六语言 `examples/`；项目安装、部署、SMTP、运营与运维文档单独放在 `部署文档/`，不进入网站教程与下载包。
- 注册需邮箱验证码：复制 `.env.example` 为 `.env` 并填写 `SMTP_*`（QQ 邮箱用授权码而非登录密码）；`.env` 已加入 `.gitignore`，绝不上传隐私信息。
- 端口在 `.env` 的 `API_PLATFORM_PORT` 修改，默认 8790；无 `.env` 时使用默认端口，**网站与 API 始终共用同一端口**。

## 测试

```bash
npm test          # 功能与集成测试（191 项）
npm run stress    # 高并发压力测试，最高已测试 1000 并发
```

**并发压力测试**：`scripts/stress-test.mjs` 在隔离的临时数据目录中启动完整服务，覆盖多用户并发创建与登录、并发创建 API Key、1000 并发开放接口调用、并发积分扣减一致性、并发兑换码防超发、教程 ZIP 每 IP 每小时 5 次限流与混合读写压力。

> **最高测试并发：1000**（连续 3 次通过，0 个 5xx 错误，积分扣减与余额完全一致，UID 无重复，单次兑换码仅成功 1 次，健康检查正常）。可自定义并发数：`node scripts/stress-test.mjs 200`。

关键并发优化：API Key 采用加盐 SHA-256（高熵随机密钥，旧 scrypt 密钥继续兼容）、开放接口异步鉴权、热路径数据/积分流水合并落盘、调用日志异步批量持久化。

## 安全须知

1. `.env`、`data/db.json`、`data/secret.json` 含凭据，已在 `.gitignore` 排除，绝不入库。
2. 在线更新（`apikzt update` / `onekey.bat → 8`）只覆盖代码，先自动备份 `data/` 与 `.env`。
3. 公网部署请配置 HTTPS、Nginx 可信代理与防火墙，并定期更换管理员密码与 API Key。
4. 密钥列表仅显示精简前缀掩码（`apk_xxxx••••`）；用户可在「用户中心 → API 密钥」输入登录密码校验后查看/复制完整密钥，操作会记入安全审计（密钥副本以服务端主密钥 AES-256-GCM 加密存储）。历史密钥无加密副本时无法找回，请新建替换。

## 许可与声明

MIT License。解析引擎参考/移植了 [ucmao/media-parser](https://github.com/ucmao/media-parser)（MIT）与 [kakake](https://github.com/tc-404/kakake)（MIT）的开源实现；仅用于公开 UGC 内容的技术研究与合法集成，请遵守各平台服务条款与相关法律法规。
