# 02 · API 对接与多语言示例

## 接口
`POST /api/v1/media/parse`（亦支持 `GET`），鉴权头 `Authorization: Bearer <API_KEY>`（或 `X-API-Key`）。

参数：`text`（链接或含链接文本，支持整段中文分享文案）、`url` / `link`（别名）、`skipCache`（可选，跳过缓存）。

## HTTP 状态码（统一成败标准，响应无 ok 字段）
| HTTP | 含义 |
|---|---|
| 200 | 成功 |
| 202 | 批量任务已受理 |
| 400 | 参数错误 |
| 401 | 密钥缺失或无效 |
| 403 | 禁用 / 积分不足 / 权限不足 / IP 黑名单 |
| 404 | 资源不存在 |
| 405 | 方法不允许 |
| 422 | 平台未识别或解析失败 |
| 429 | 触发限流 |
| 500 | 服务内部错误 |
| 503 | 服务暂停或依赖不可用 |

完整码表：`GET /status-codes.json`。

## 灵活配置（不要写死地址与密钥）
所有示例均通过环境变量读取服务地址与密钥，链接由命令行参数传入，可随时切换本地 / 域名 / 反代地址：

```bash
export API_BASE_URL="https://api.your-domain.com"   # 本地开发可设为 http://127.0.0.1:8790
export API_KEY="apk_你的密钥"

node examples/nodejs/parse.mjs "粘贴任意平台的链接或整段分享文案"
npx tsx examples/nodejs/parse.ts "https://www.bilibili.com/video/BV..."
php examples/php/parse.php "7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/"

# cURL 同样使用变量
curl -X POST "$API_BASE_URL/api/v1/media/parse" \
  -H "Authorization: Bearer $API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"text":"粘贴任意链接或含链接文本"}'
```

在网站「用户中心 → 调用示例」里可直接修改示例 API 地址，实时重新生成各语言代码。

**按接口积分**：管理员可在「管理后台 → 全局设置 → 接口计费」为每个接口单独设置单次消耗积分，并支持一键批量设置全部接口。

**新增接口**：把模块放到 `src/registry/apis/<名称>.mjs`（参考 `_template.mjs` 的天气/一言示例），重启自动出现在文档/OpenAPI/SDK 与计费列表中。

## 示例
- Node.js：`examples/nodejs/parse.mjs`
- TypeScript：`examples/nodejs/parse.ts`
- PHP：`examples/php/parse.php`
- 网站「API 文档」页提供 cURL / Node.js / TypeScript / PHP 完整代码与在线调试
- 自动生成的规范：`/openapi.json`、`/postman.json`，SDK 下载：`/sdk/nodejs`、`/sdk/typescript`、`/sdk/php`

## 批量与直链诊断
- `POST /api/v1/media/batch` `{ "items": ["链接1", "链接2"] }` → 202 + `jobId`
- `GET /api/v1/media/batch?jobId=...&format=csv` → 导出 CSV / JSON
- `POST /api/v1/media/inspect` `{ "url": "https://...", "platform": "blbl" }` → HEAD 探测直链状态与所需下载请求头

**下载流量说明**：服务器只返回可直接下载的 CDN 直链与 `downloadHeaders`（Referer/UA 提示），不读取、不代理文件本体，下载流量由客户端直连 CDN，不消耗服务器带宽。

**为什么浏览器直接打开直链会 403？** 部分平台 CDN 有防盗链校验（如 B 站要求 `Referer: https://www.bilibili.com/`，抖音要求不带站外 Referer）。浏览器 JS/`<video>` 无法自定义 Referer，所以裸链在浏览器直接打开会 403；站内播放器已对 B 站使用官方嵌入播放器，其它平台使用 `referrerpolicy="no-referrer"` 直连。

如需在本地浏览器观看/下载任意平台：运行客户端自带的本机代理（流量只经过你本机，不经过 ParseFlow 服务器）：
```bash
node examples/nodejs/local-player-proxy.mjs
# 打开 http://127.0.0.1:8788/?url=<URL编码的直链>&platform=blbl
```
