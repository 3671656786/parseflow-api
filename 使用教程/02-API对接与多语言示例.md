# 02 · API 接入文档与多语言示例

> 官方完整接口地址（域名 + 路径）：`POST https://api.xiaoqirui.top/api/v1/media/parse`

## 一、接入前准备

1. 访问 `https://api.xiaoqirui.top`，注册并登录（邮箱验证码注册，新用户默认赠送积分）。
2. 进入「用户中心 → API 密钥」，创建密钥（`apk_` 开头）。**完整密钥仅在创建时显示一次**，请保存到环境变量或密钥管理器。
3. 确认账户积分充足；可在首页「实时价格」查看每个接口、每个平台与 Webhook 推送的当前积分消耗。
4. 建议将地址与密钥配置为环境变量，不要写死在代码或前端页面：

```bash
export API_BASE_URL="https://api.xiaoqirui.top"
export API_KEY="apk_你的密钥"
```

## 二、核心接口

| 项目 | 说明 |
| --- | --- |
| 完整调用地址（域名 + 路径） | `POST https://api.xiaoqirui.top/api/v1/media/parse`（兼容 `GET` 与 `OPTIONS`；域名 `https://api.xiaoqirui.top` + 路径 `/api/v1/media/parse`） |
| 内容类型 | `application/json; charset=utf-8` |
| 鉴权 | `Authorization: Bearer <API_KEY>`，或 `X-API-Key: <API_KEY>`，或 `?key=<API_KEY>` |
| CORS | 已开放，浏览器 / 后端 / 移动端均可调用 |

### 请求参数

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `text` | string | 与 `url` 二选一 | 链接或含链接文本，支持整段中文分享文案（自动提取 URL），上限 4096 字符 |
| `url` | string | 与 `text` 二选一 | `text` 的别名，适合直接传纯 URL |
| `link` | string | 与 `text` 二选一 | `text` 的别名 |
| `skipCache` | boolean | 否 | 为 `true` 时跳过 5 分钟热点缓存，强制重新解析 |

GET 方式示例：

```bash
curl -G "$API_BASE_URL/api/v1/media/parse" \
  -H "Authorization: Bearer $API_KEY" \
  --data-urlencode 'url=https://www.bilibili.com/video/BV1xx411c7mD'
```

### 统一响应信封

```json
{
  "code": 0,
  "message": "ok",
  "requestId": "b8a9e2d0-4fe3-44b0-b858-b5f81b449beb",
  "data": {
    "source": "builtin",
    "platform": "blbl",
    "platformName": "哔哩哔哩",
    "type": "video",
    "title": "示例标题",
    "description": "作品简介",
    "author": "UP主",
    "authorId": "",
    "avatar": "",
    "duration": 120,
    "publishTime": "2026-12-20 08:29:12",
    "sizeText": "12.34MB",
    "videoSizeMb": 12.34,
    "cover": "https://...",
    "videoUrl": "https://...",
    "videoList": ["https://..."],
    "audioUrl": "",
    "images": [],
    "liveItems": [],
    "music": null,
    "stats": { "view": 1000, "like": 100 },
    "tags": ["示例"],
    "subtitles": [],
    "message": "",
    "downloadHeaders": { "Referer": "https://www.bilibili.com/", "User-Agent": "Mozilla/5.0" },
    "cached": false
  },
  "meta": {
    "api": "media.parse",
    "version": "1.0",
    "elapsedMs": 356,
    "rateLimit": { "limit": 60, "remaining": 59 },
    "creditsCost": 1,
    "creditsRemaining": 99
  }
}
```

> **重要：HTTP 响应顶层只有 `code`、`message`、`requestId`、`data`、`meta`，没有 `ok` 或 `status` 字段。请一律以 HTTP 状态码判断成败**（2xx 成功，其余失败）。排查问题时请提供 `requestId`。

### `data` 字段说明

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `source` | string | `builtin`（内置引擎）/ `local-ext`（本地扩展） |
| `platform` | string | 平台代码，如 `blbl` / `dy` / `xhs` |
| `platformName` | string | 平台中文名 |
| `type` | string | `video` / `image` / `audio` / `live` / `animated` / `unknown` |
| `title` | string | 作品标题 |
| `description` | string | 作品文案或简介 |
| `author` | string | 作者昵称 |
| `authorId` | string | 作者 ID（部分平台提供，其余为空字符串） |
| `avatar` | string | 作者头像地址（部分平台提供，其余为空字符串） |
| `duration` | number\|null | 时长（秒） |
| `publishTime` | string | 发布时间 |
| `sizeText` | string | 视频大小文本（如 `12.34MB`；未知为空字符串） |
| `videoSizeMb` | number\|null | 视频大小（MB，保留 2 位小数；未知为 `null`） |
| `cover` | string | 封面图地址 |
| `videoUrl` | string\|null | 无水印视频直链 |
| `videoList` | string[] | 多视频列表（首项与 `videoUrl` 相同） |
| `audioUrl` | string | 背景音乐 / 独立音频地址 |
| `images` | string[] | 图集地址列表 |
| `liveItems` | array | 实况图（封面 + 动态片段） |
| `music` | object\|null | 背景音乐信息（`name` / `artist` / `url`，部分平台提供） |
| `stats` | object | 互动数据（点赞 / 评论 / 分享 / 收藏等） |
| `tags` | string[] | 标签列表 |
| `subtitles` | array | 字幕/歌词（部分平台） |
| `message` | string | 解析提示信息（无提示时为空字符串） |
| `downloadHeaders` | object | 下载直链所需请求头（Referer / UA 提示） |
| `cached` | boolean | 是否命中 5 分钟热点缓存 |

### `meta` 字段说明

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `api` | string | 接口标识，如 `media.parse` |
| `version` | string | 接口版本 |
| `elapsedMs` | number | 本次请求耗时（毫秒） |
| `rateLimit` | object | 当前密钥限流信息（`limit` / `remaining`） |
| `creditsCost` | number | 本次调用消耗积分（现价，失败为 0，精确到 0.0001） |
| `creditsRemaining` | number | 本次调用后账号剩余可用积分 |
| `cached` | boolean | 是否命中 5 分钟热点缓存 |
| `originalCost` | number | 原价消耗（未打折前） |
| `listedCost` | number | 折后实时价（缓存命中前） |
| `discount` | number | 生效折扣乘数（如 0.5 = 5 折） |
| `discountSource` | string | `global`（全局活动）/ `group`（用户组）/ `none` / `admin` |
| `groupId` / `groupName` | string | 生效用户组 |
| `pricing` | object | 完整价格明细（含 `cacheFactor`） |

## 三、HTTP 状态码与错误码

| HTTP | `code` | 含义与处理建议 |
| --- | --- | --- |
| 200 | 0 | 成功 |
| 202 | 0 | 批量任务已受理，返回 `jobId` |
| 400 | 40001 / 40002 / 40003 | 缺少参数 / 文本过长 / JSON 非法 |
| 401 | 40101 | 缺少或无效 API Key |
| 403 | 40300 / 40301 / 40302 / 40303 / 40304 | IP 黑名单 / 密钥禁用或过期 / 账号禁用 / 积分不足 / IP 不在密钥白名单 |
| 404 | 40401 | 接口不存在 |
| 405 | 40501 | 请求方法不允许 |
| 422 | 42201 / 42202 / 42203 | 平台未识别 / 未能识别平台 / 上游解析失败（可稍后重试或 `skipCache: true`） |
| 429 | 42901 / 42902 / 42903 / 42904 | 密钥 / 账号 / 平台全局限流 / 单日额度用尽 |
| 500 | 50000 | 服务内部错误 |
| 503 | 50300 | API 总开关已关闭或依赖不可用 |

完整码表：`GET https://api.xiaoqirui.top/status-codes.json`。

## 四、限流、计费与安全

- **三级 QPS 限流**：全局 QPS → 账号 QPS → 单密钥 QPS；响应头 `X-RateLimit-Limit`、`X-RateLimit-Remaining` 与 `X-Request-Id`。遇 429 请做指数退避重试。
- **计费**：仅成功扣费，失败/限流/鉴权错误 `creditsCost = 0`。媒体解析优先按「平台单独定价」，未配置则按接口基础价；可在「实时价格」页逐项查看。
- **Webhook**：每条成功推送消耗积分（默认 1 积分/条，以实时价格为准；推送失败不扣费、积分不足不推送）。
- **缓存**：相同链接默认缓存 5 分钟，`skipCache: true` 可跳过；**命中缓存按实时价格的 5% 扣费**（精确到 0.0001）。
- **可选 Redis 加速**：`.env` 设置 `OTP_REDIS_ENABLED=true` 与 `REDIS_URL` 后，这一个总开关同时启用：验证码存储、解析结果热点缓存、QPS/限流计数、登录会话（登出立即失效）、批量任务队列与实时排行榜；Redis 不可用时自动熔断并回退本地，无需改任何调用方式。未开启时全部使用本地实现。
- **折扣与用户组**：折扣活动可通过下拉栏选择「指定平台」或「全部平台」，可设持续时间；平台/全局折扣与用户组专属折扣**不叠加，取折扣更高者**。管理员可在「管理后台 → 用户组与折扣」设置折扣、限流、并发、到期时间并手动调整用户归属；账号 QPS 默认跟随全局「新用户 QPS」，仅单独设置时固定。
- **积分有效期与套餐**：签到 7 天 / 邀请 90 天 / 注册赠送 90 天 / 套餐及其他 30 天（后台可按来源配置），FIFO 优先扣最早到期批次；管理员可按月给指定用户开通套餐，每月月初东八区自动重置套餐积分，到期策略（降级免费 / 免费续期 / 仅提醒）可在后台设置。用户中心「套餐与积分」可查看积分批次、到期提醒与近 7 天用量预测。
- **天气查询**：`GET https://api.xiaoqirui.top/api/weather?dz=广州市&hours=24&return=json`，支持 `dz`/`ip`/`adm`/`hours`/`from`/`return`，可在网站「API 文档 → 在线调试」直接体验。
- **下载方式（直连 + 原有代理）**：网站解析结果提供两种下载，先 `GET /api/user/proxy-download/info` 探测大小、直连服务费与代理预计消耗，确认后选择：
  - **浏览器直连下载**：`POST /api/user/proxy-download/direct` 校验直链并按文件大小收取 **0.1 积分/MB** 服务费，返回 CDN 直链后由用户浏览器直接下载，**不消耗服务器带宽流量**；`GET /api/user/proxy-download/info` 会返回 `directSupported` 标记直链是否支持浏览器直连，检测到防盗链（Referer 校验）或跨域受限时会自动切换为原有代理下载。
  - **原有代理下载**：`GET /api/user/proxy-download?url=<直链>&threads=<1-10>`，Range 分片流式下载（普通用户最多 2 线程、管理员组可设 1–10），按实际传输字节每 256KB 增量扣费（默认 **1 积分/MB**，多线程按固定倍率 1=1.00 / 2=1.02 / 5=1.05 / 10=1.10），不预扣、不多扣、失败只扣已消耗；支持断点重试、全程禁缓存与下载任务中心。
- **非法路径记录**：404 探测与扫描行为会被标记并记录到后台「概览 → 非法路径访问记录」，支持一键拉黑来源 IP。
- **并发提升**：如需更高并发 / QPS，可联系管理员按需调整用户组。
- **安全建议**：密钥只放服务端；按业务创建多个密钥分别设置 QPS/单日额度/IP 白名单/有效期；开启账号 2FA；不要把密钥提交到 Git。

## 五、完整可以直接使用的示例

### 1. cURL

```bash
export API_BASE_URL="https://api.xiaoqirui.top"
export API_KEY="apk_你的密钥"

curl -X POST "$API_BASE_URL/api/v1/media/parse" \
  -H 'Content-Type: application/json; charset=utf-8' \
  -H "Authorization: Bearer $API_KEY" \
  --data-binary "$(printf '{"text":"%s"}' '7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/')"
```

### 2. Node.js（零依赖，可直接运行）

保存为 `parse.mjs` 后执行 `API_KEY=apk_xxx node parse.mjs "粘贴任意链接或分享文案"`：

```js
const BASE = process.env.API_BASE_URL || 'https://api.xiaoqirui.top';
const KEY = process.env.API_KEY || '';
const TEXT = process.argv[2];
if (!KEY || !TEXT) throw new Error('请设置 API_KEY 并传入链接');

const res = await fetch(BASE + '/api/v1/media/parse', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + KEY },
  body: JSON.stringify({ text: TEXT }),
  signal: AbortSignal.timeout(60000),
});
const json = await res.json();
if (res.status < 200 || res.status >= 300) {
  const hint = { 401: 'API Key 无效', 403: '积分不足或账号/密钥禁用', 422: '平台未识别或解析失败', 429: '触发限流', 503: '服务暂停' }[res.status] || '';
  throw new Error(`HTTP ${res.status} / code ${json.code}: ${json.message} ${hint} (requestId=${json.requestId})`);
}
const d = json.data;
console.log('平台：', d.platformName, '| 标题：', d.title, '| 作者：', d.author);
console.log('视频：', d.videoUrl || '无', '| 图集：', (d.images || []).length, '张');
console.log('视频大小：', d.videoSizeMb != null ? d.videoSizeMb + ' MB' : '未知');
console.log('下载请求头：', d.downloadHeaders || {});
console.log('本次消耗积分：', json.meta.creditsCost, '| 账号剩余积分：', json.meta.creditsRemaining, '| 耗时：', json.meta.elapsedMs, 'ms');
```

仓库 `examples/` 目录收录全部可直接运行的示例（清单见 `examples/README.md`）：`examples/nodejs/full-example.mjs`（自动保存结果 JSON、按 `downloadHeaders` 下载媒体、细粒度错误处理）、`examples/curl/parse.sh`、`examples/python/parse.py`、`examples/nodejs/parse.ts`、`examples/php/parse.php`、批量与直链诊断 `examples/nodejs/batch-and-inspect.mjs`、Webhook 验签 `examples/nodejs/webhook-verify.mjs` 与本地播放代理。也可直接打开网站「API 文档 → 完整示例」或「用户中心 → 调用示例」实时生成代码。

### 3. Python（仅标准库）

```python
import json, os, sys, urllib.request, urllib.error

BASE = os.environ.get("API_BASE_URL", "https://api.xiaoqirui.top").rstrip("/")
API_KEY = os.environ.get("API_KEY", "")
TEXT = sys.argv[1]
req = urllib.request.Request(
    BASE + "/api/v1/media/parse",
    data=json.dumps({"text": TEXT}, ensure_ascii=False).encode("utf-8"),
    headers={"Content-Type": "application/json; charset=utf-8", "Authorization": "Bearer " + API_KEY},
    method="POST",
)
try:
    with urllib.request.urlopen(req, timeout=60) as resp:
        body = json.loads(resp.read().decode("utf-8"))
        print(body["data"]["platformName"], body["data"]["title"], body["data"].get("videoUrl"))
except urllib.error.HTTPError as e:
    body = json.loads(e.read().decode("utf-8"))
    sys.exit(f"HTTP {e.code} / code {body.get('code')}: {body.get('message')}")
```

### 4. TypeScript（Node.js 18+，可用 `node --experimental-strip-types` 或 `npx tsx` 运行）

```bash
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_你的密钥 npx tsx examples/nodejs/parse.ts "粘贴任意链接"
```

```ts
const BASE = process.env.API_BASE_URL ?? 'https://api.xiaoqirui.top';
const API_KEY = process.env.API_KEY ?? 'YOUR_API_KEY';
const text = process.argv[2] ?? 'https://www.bilibili.com/video/BV1GJ411x7h7';
const res = await fetch(`${BASE}/api/v1/media/parse`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
  body: JSON.stringify({ text }),
});
const json = await res.json() as any;
if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}: ${json.message}`);
console.log(json.data.platformName, json.data.title, json.data.videoUrl, json.meta.creditsCost);
```

### 5. PHP 8.0+（cURL 扩展）

```bash
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_你的密钥 php examples/php/parse.php "粘贴任意链接"
```

```php
<?php
$base = getenv('API_BASE_URL') ?: 'https://api.xiaoqirui.top';
$key  = getenv('API_KEY') ?: 'YOUR_API_KEY';
$text = $argv[1] ?? 'https://www.bilibili.com/video/BV1GJ411x7h7';
$ch = curl_init($base . '/api/v1/media/parse');
curl_setopt_array($ch, [
    CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => ['Content-Type: application/json; charset=utf-8', 'Authorization: Bearer ' . $key],
    CURLOPT_POSTFIELDS => json_encode(['text' => $text], JSON_UNESCAPED_UNICODE),
]);
$body = curl_exec($ch); $status = curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
$json = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
if ($status < 200 || $status >= 300) { fwrite(STDERR, "HTTP $status: {$json['message']}\n"); exit(1); }
echo $json['data']['platformName'], ' | ', $json['data']['title'], ' | 积分 ', $json['meta']['creditsCost'], PHP_EOL;
```

### 6. Java 11+ 与 Rust（完整教程见 `03-Java与Rust接入.md`）

- Java 11+ 零依赖示例：`examples/java/ParseFlowClient.java`，`javac ParseFlowClient.java && java ParseFlowClient "链接"`。
- Rust 示例：`examples/rust/Cargo.toml` + `examples/rust/src/main.rs`，`cargo run -- "链接"`。

> 六种语言（py / js / ts / php / rust / java）的完整可运行示例均在 `examples/` 目录，并已打包进一键下载的教程 ZIP；网站「API 文档 → 完整示例」可直接切换并复制。

自动生成的规范与单文件 SDK：`/openapi.json`、`/postman.json`、`/status-codes.json`、`/sdk/nodejs`、`/sdk/typescript`、`/sdk/php`、`/sdk/java`、`/sdk/rust`。

## 六、批量、直链诊断与 Webhook

### 批量解析

```bash
curl -X POST "$API_BASE_URL/api/v1/media/batch" \
  -H "Authorization: Bearer $API_KEY" -H 'Content-Type: application/json' \
  -d '{"items":["https://...","https://..."]}'
# 返回 HTTP 202 + jobId
curl "$API_BASE_URL/api/v1/media/batch?jobId=<jobId>&format=csv" \
  -H "Authorization: Bearer $API_KEY"
```

### 直链诊断

```bash
curl -X POST "$API_BASE_URL/api/v1/media/inspect" \
  -H "Authorization: Bearer $API_KEY" -H 'Content-Type: application/json' \
  -d '{"url":"https://...","platform":"blbl"}'
```

### Webhook 回调

用户中心 → Webhook 添加回调 URL 与事件（`parse.success` / `parse.failed` / `task.changed`）。推送头包含 `X-ParseFlow-Event`、`X-ParseFlow-Delivery` 与 `X-ParseFlow-Signature`（`sha256=HMAC(密钥, rawBody)`），失败自动重试一次；每条成功推送消耗积分（默认 1 积分/条，管理员可修改），失败不扣费。

## 七、下载与防盗链说明

- 服务器只返回可直接下载的 CDN 直链与 `downloadHeaders`（Referer/UA 提示），**不读取、不代理文件本体**，下载流量由客户端直连 CDN，不消耗服务器带宽。
- 部分平台 CDN 有防盗链校验（B 站要求 `Referer: https://www.bilibili.com/`，抖音要求不带站外 Referer）。浏览器 JS/`<video>` 无法自定义 Referer，裸链直接打开可能 403；请按 `downloadHeaders` 在客户端下载。
- 本地浏览器观看任意平台可运行客户端自带的本机代理（流量只经过你本机，不经过 ParseFlow 服务器）：

```bash
node examples/nodejs/local-player-proxy.mjs
# 打开 http://127.0.0.1:8788/?url=<URL编码的直链>&platform=blbl
```

## 八、常见问题 Q&A（不含咔咔珂插件）

1. **返回没有 `ok` 字段**：以 HTTP 状态码为准，2xx 成功；出错带上 `requestId` 排查。
2. **401 / 403**：检查鉴权头、密钥是否禁用/过期、账号余额、IP 白名单与黑名单。
3. **429 限流**：查看 `X-RateLimit-Remaining`，按秒级退避；可为不同业务创建独立密钥。
4. **422 解析失败**：确认链接属于支持平台；链接失效或需登录态时上游可能拒绝，可稍后重试或 `skipCache: true`。
5. **直链 403 防盗链**：按 `data.downloadHeaders` 设置请求头，或使用本地播放代理。
6. **重复调用是否重复扣费**：缓存命中仍按成功计费；5 分钟后缓存过期。
7. **前端直调安全吗**：不要把密钥写进前端源码，应通过自己的后端代理转发。
8. **如何新增接口**：参考 `src/registry/apis/_template.mjs`，在 `src/registry/` 新增定义，文档/鉴权/限流/日志自动生成。
