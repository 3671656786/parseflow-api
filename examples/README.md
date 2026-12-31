# ParseFlow 调用示例

> 官方完整接口地址（域名 + 路径）：`POST https://api.xiaoqirui.top/api/v1/media/parse`
> 域名 `https://api.xiaoqirui.top` + 路径 `/api/v1/media/parse`；自部署时把域名替换为你的服务地址，路径保持不变。

七种语言（py / js / ts / php / rust / java / cpp）均提供可直接复制运行的完整示例，统一以 **HTTP 状态码**判断成败（响应无 `ok` 字段，`code=0` 表示成功）。请先注册登录并在「用户中心 → API 密钥」创建密钥。

| 文件 | 语言 / 用途 | 运行方式 |
| --- | --- | --- |
| `python/parse.py` | Python 3.9+（仅标准库） | `API_KEY=apk_xxx python3 examples/python/parse.py "分享链接"` |
| `nodejs/parse.mjs` | JavaScript / Node.js 18+：最小可运行 | `API_KEY=apk_xxx node examples/nodejs/parse.mjs "分享链接"` |
| `nodejs/full-example.mjs` | JavaScript：完整示例（错误处理、保存 JSON、按 downloadHeaders 下载） | `API_KEY=apk_xxx node examples/nodejs/full-example.mjs "分享链接"` |
| `nodejs/parse.ts` | TypeScript | `API_KEY=apk_xxx npx tsx examples/nodejs/parse.ts "分享链接"` |
| `php/parse.php` | PHP 8.0+ | `API_KEY=apk_xxx php examples/php/parse.php "分享链接"` |
| `rust/src/main.rs` | Rust（reqwest + serde_json，见 `rust/Cargo.toml`） | `API_KEY=apk_xxx cargo run --manifest-path examples/rust/Cargo.toml -- "分享链接"` |
| `java/ParseFlowClient.java` | Java 11+（零第三方依赖，仅 JDK 标准库） | `API_KEY=apk_xxx javac examples/java/ParseFlowClient.java && API_KEY=apk_xxx java -cp examples/java ParseFlowClient "分享链接"` |
| `cpp/parse.cpp` | C++17（libcurl，零第三方 JSON 库，见 `cpp/Makefile` 与 `cpp/CMakeLists.txt`） | `cd examples/cpp && make && API_KEY=apk_xxx ./parseflow-parse "分享链接"` |
| `curl/parse.sh` | cURL：POST / GET / 批量 | `API_KEY=apk_xxx bash examples/curl/parse.sh "分享链接"` |
| `nodejs/batch-and-inspect.mjs` | Node.js：批量任务提交/轮询/导出与直链可用性诊断 | `API_KEY=apk_xxx node examples/nodejs/batch-and-inspect.mjs "链接1" "链接2"` |
| `nodejs/local-player-proxy.mjs` | Node.js：本机播放代理（补齐防盗链 Referer，流量不经服务器） | `node examples/nodejs/local-player-proxy.mjs` |
| `nodejs/webhook-verify.mjs` | Node.js：Webhook HMAC-SHA256 验签服务示例 | `WEBHOOK_SECRET=你的密钥 node examples/nodejs/webhook-verify.mjs` |

## 公共环境变量

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `API_BASE_URL` | API 域名（Base URL），与路径拼接成完整地址 | `https://api.xiaoqirui.top` |
| `API_KEY` | 在用户中心创建的 `apk_` 开头密钥 | 必填 |
| `API_SAVE_DIR` | `full-example.mjs` 输出目录 | `./parseflow-output` |
| `API_DOWNLOAD` | `full-example.mjs` 设为 `1` 时自动下载首条媒体 | 关闭 |
| `WEBHOOK_SECRET` | Webhook 回调密钥（配置在用户中心 Webhook） | 必填（仅验签示例） |
| `PLAYER_PROXY_PORT` | 本地播放代理端口 | `8788` |

## 其他接口完整地址

- 批量解析：`POST https://api.xiaoqirui.top/api/v1/media/batch`
- 批量进度 / 导出：`GET https://api.xiaoqirui.top/api/v1/media/batch?jobId=<jobId>&format=csv`
- 直链诊断：`POST https://api.xiaoqirui.top/api/v1/media/inspect`
- 天气查询：`GET https://api.xiaoqirui.top/api/weather?dz=广州市&hours=24&return=json`
- 公开定价：`GET https://api.xiaoqirui.top/api/auth/public`
- 状态码表：`GET https://api.xiaoqirui.top/status-codes.json`
- 单文件 SDK 下载：`GET https://api.xiaoqirui.top/sdk/{nodejs|typescript|php|java|rust|cpp}`

响应 `meta` 新增字段：`cached`（是否命中缓存）、`originalCost`（原价）、`listedCost`（折后实时价）、`discount`（折扣乘数，0.0001 精度）、`discountSource`（global/group/none/admin）、`groupId`、`groupName`、`pricing`（完整明细）。缓存命中按实时价 5% 扣费；全局折扣与用户组折扣不叠加，取更优。

防盗链提示：部分平台 CDN 校验 Referer，浏览器直接打开裸链可能 403；请按 `data.downloadHeaders` 在客户端下载，或运行 `local-player-proxy.mjs` 本地观看。服务端只返回 CDN 直链，不代理文件本体。
