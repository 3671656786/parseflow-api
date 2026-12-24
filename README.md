# ParseFlow · 析流

> 独立可扩展的多平台媒体解析 SaaS API 平台：把分享链接变成结构化 JSON，配齐用户体系、密钥计费与运营后台。全程在本地服务器完成解析，不依赖任何上游解析服务。

- 内置 8 平台解析引擎（B站 / 抖音 / 今日头条 / 小红书 / 快手 / TikTok / X(推特) / Telegram）
- 本地扩展 45 平台（参考 [ucmao/media-parser](https://github.com/ucmao/media-parser) MIT 协议的公开接口与正则规则，以 TypeScript / JavaScript 在本机实现，非上游代理）
- 支持 `text`（链接或含链接文本）与 `url` 参数，自动提取中文分享文案中的链接
- 完整运营 SaaS：前台体验页、用户中心、管理后台、注册登录、API Key、积分扣费、三级 QPS 限流、调用日志
- 多语言调用示例：Node.js / TypeScript / PHP（PHP 8.3.38 实测通过）
- 咔咔珂（kakake）框架插件适配：`integrations/kakake-plugin/kakake-plugin-parseflow`
- 零运行时依赖，Node.js 20+ 直接启动

---

## 快速启动

```bash
node src/main.mjs
npm start          # 同上
```

首次启动会自动生成管理员密码并打印在终端，打开 `http://127.0.0.1:8790`。

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `API_PLATFORM_HOST` | `0.0.0.0` | 监听地址 |
| `API_PLATFORM_PORT` | `8790` | 监听端口 |
| `API_PLATFORM_ADMIN_PASSWORD` | 自动生成 | 首次初始化管理员 `admin` 的密码 |
| `API_PLATFORM_RATE_LIMIT` | `60` | 单 Key 默认 QPS（次/分钟） |
| `API_PLATFORM_CORS_ORIGINS` | `*` | 跨域来源，逗号分隔 |
| `API_PLATFORM_TRUSTED_PROXIES` | 空 | 可信 Nginx 反代 IP/CIDR，逗号分隔；命中后才读取 `X-Real-IP` / `X-Forwarded-For` |
| `API_PLATFORM_PUBLIC_URL` | 按请求 Host | 文档中展示的对外接口地址 |
| `API_PLATFORM_DATA_DIR` | `./data` | 数据目录（可指向外部卷） |

也可复制 `.env.example` 为 `.env` 后修改，或改 `config.json`。

---

## Ubuntu 22.04 LTS 部署（推荐）

### 方式一：systemd 一键安装

```bash
git clone git@github.com:3671656786/parseflow-api.git
cd parseflow-api
sudo bash scripts/install-ubuntu22.sh
```

脚本自动完成：安装 Node.js 22 LTS（若本机 Node < 20）→ 创建 `parseflow` 系统用户 → 部署到 `/opt/parseflow-api` → 生成 `.env` 与初始管理员密码 → 注册并启动 `parseflow.service`。

```bash
systemctl status parseflow
journalctl -u parseflow -f
curl http://127.0.0.1:8790/health
```

升级：`git pull` 后重新执行 `sudo bash scripts/install-ubuntu22.sh`，脚本会保留 `data/` 与 `.env`。

### 方式二：Docker Compose

```bash
API_PLATFORM_ADMIN_PASSWORD='你的初始密码' docker compose up -d --build
docker compose logs -f
```

Linux 上解析引擎默认直连（不假设 Windows 的 7897 代理）；如需代理，设置 `HTTP_PROXY` / `HTTPS_PROXY` / `X_PROXY_URL` 即可。systemd 服务已启用 `ProtectSystem=strict`、`NoNewPrivileges`、`ReadWritePaths=data`，仅数据目录可写。

### Nginx 反向代理与真实 IP

参考 `deploy/nginx-parseflow.conf`，在 `.env` 中设置可信代理来源（只有 TCP 对端命中列表时才采信 `X-Real-IP` / `X-Forwarded-For`，防止伪造 IP 绕过限流与黑名单）：

```env
API_PLATFORM_TRUSTED_PROXIES=127.0.0.1
```

- Nginx 与 ParseFlow 同机：`127.0.0.1`
- Docker 桥接网络：`172.17.0.0/16`
- 多层代理：可填多个，逗号分隔，例如 `127.0.0.1,10.0.0.0/8`

解析出的真实 IP 会写入调用日志，并用于 IP 黑名单与体验页限流；`X-Forwarded-Proto` / `X-Forwarded-Host` 同时用于生成文档中的对外接口地址。

---

## 开放接口

### `POST /api/v1/media/parse`（亦支持 `GET`）

鉴权：`Authorization: Bearer <API_KEY>` 或 `X-API-Key: <API_KEY>` 或 `?key=<API_KEY>`。

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `text` | string | **链接或含链接文本**，支持整段中文分享文案 |
| `url` | string | `text` 的别名，方便直接传 URL |
| `link` | string | `text` 的别名 |

请求示例：

```bash
curl -X POST http://127.0.0.1:8790/api/v1/media/parse \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer apk_你的密钥' \
  -d '{"text":"7.22 复制打开抖音，看看【示例作品】https://v.douyin.com/xxxxx/"}'
```

成功响应：

```json
{
  "ok": true,
  "code": 0,
  "message": "ok",
  "requestId": "uuid",
  "data": {
    "source": "builtin",
    "platform": "dy",
    "platformName": "抖音",
    "type": "video",
    "title": "作品标题",
    "description": "作品文案",
    "author": "作者昵称",
    "cover": "https://...",
    "videoUrl": "https://...",
    "videoList": ["https://..."],
    "images": [],
    "stats": { "views": 12345, "likes": 678 }
  },
  "meta": { "api": "media.parse", "version": "1.0", "elapsedMs": 312 }
}
```

常见错误码：

| HTTP | code | 含义 |
| --- | --- | --- |
| 400 | 40001/40002/40003 | 缺少参数 / 参数过长 / JSON 非法 |
| 401 | 40101 | 未提供或无效 API Key |
| 403 | 40301–40304 | 账号禁用 / 密钥禁用 / 积分不足 / IP 黑名单 |
| 422 | 42201–42203 | 平台识别失败或解析失败 |
| 429 | 42901/42902/42903 | Key / 账号 / 平台全局限流 |
| 503 | 50300 | API 总开关已关闭 |

---

## 多语言调用示例

- Node.js：`examples/nodejs/parse.mjs`
- TypeScript：`examples/nodejs/parse.ts`
- PHP：`examples/php/parse.php`

```bash
API_KEY=apk_xxx API_BASE_URL=http://127.0.0.1:8790 node examples/nodejs/parse.mjs "https://www.bilibili.com/video/BV..."
API_KEY=apk_xxx API_BASE_URL=http://127.0.0.1:8790 php examples/php/parse.php "https://www.bilibili.com/video/BV..."
```

---

## 咔咔珂（kakake）插件适配

把 `integrations/kakake-plugin/kakake-plugin-parseflow` 整个目录拷进 kakake 的 `plugins/`，在 `data/kakake-plugin-parseflow/config.json` 配置：

```json
{ "baseUrl": "http://127.0.0.1:8790", "apiKey": "apk_你的密钥" }
```

群聊/私聊发送 `解析 <链接或含链接文本>` 即可得到解析结果；其它插件可通过 `ctx.getPluginExports('kakake-plugin-parseflow').parse(text)` 复用。

---

## 扩展新 API

平台采用声明式注册表：在 `src/registry/` 新建定义文件（包含 `id / path / methods / params / handler / examples`），加入 `src/registry/index.mjs` 的 `APIS` 数组即可。控制台列表、文档、在线示例、鉴权、限流与日志全部自动生效。

---

## 目录结构

```text
parseflow-api/
├─ src/
│  ├─ main.mjs                  # HTTP 入口（零依赖）
│  ├─ config.mjs / store.mjs    # 配置与原子 JSON 存储
│  ├─ auth.mjs / rate-limit.mjs # 会话与三级限流
│  ├─ engines/
│  │  ├─ media-engine.mjs       # 内置 8 平台解析引擎（esbuild 打包）
│  │  └─ local-platforms.mjs    # 本地扩展 45 平台解析器
│  ├─ registry/                 # API 注册表与平台域名目录
│  └─ server/                   # 开放接口 / 认证 / 用户中心 / 管理后台
├─ vendor/media-parser-ts/      # 内置引擎 TS 源码（MIT 派生）
├─ integrations/kakake-plugin/  # 咔咔珂插件适配
├─ web/                         # 前台体验页 / 用户中心 / 管理后台
├─ examples/                    # Node.js / TypeScript / PHP 示例
└─ tests/                       # 冒烟测试
```

## 测试

```bash
npm test
```

## 许可与声明

MIT License。解析引擎部分移植/参考了 [ucmao/media-parser](https://github.com/ucmao/media-parser)（MIT）与 [kakake](https://github.com/tc-404/kakake)（MIT）的开源实现，仅用于公开 UGC 内容的技术研究与合法集成；请遵守各平台服务条款与相关法律法规。
