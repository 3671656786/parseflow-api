# Java 与 Rust 接入指南

> 官方 API 地址：`https://api.xiaoqirui.top`
> 媒体解析完整接口：`POST https://api.xiaoqirui.top/api/v1/media/parse`
> 天气查询完整接口：`GET https://api.xiaoqirui.top/api/weather`

本教程适用于 Java 11+ 与 Rust 1.70+，零业务框架依赖；稍作修改即可接入任意 `/api/v1/*` 接口。完整可运行工程文件位于离线包 `示例/java/ParseFlowClient.java` 与 `示例/rust/`。

## 一、鉴权与响应约定

- 在请求头携带 `Authorization: Bearer <API_KEY>`（也支持 `X-API-Key` 与 `?key=`）。
- **统一以 HTTP 状态码判断成败**：200–299 成功，其余失败；响应不含 `ok` 字段，`code=0` 表示业务成功。
- 成功时 `meta.creditsCost` 为本次消耗积分，`meta.creditsRemaining` 为调用后剩余积分；失败不扣费。
- `meta.cached=true` 表示命中缓存，按实时价 5% 扣费；`meta.originalCost` 为原价、`meta.listedCost` 为折后实时价、`meta.discount` 为折扣乘数（0.0001 精度），`meta.discountSource` 为 `global`/`group`/`none`/`admin`。
- 全局折扣与用户组折扣**不叠加，取折扣更高者**；积分精确到 0.0001。

## 二、Java 11+ 示例（零第三方依赖）

保存为 `ParseFlowClient.java`：

```bash
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_你的密钥 javac ParseFlowClient.java
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_你的密钥 java ParseFlowClient "粘贴任意链接或含链接文本"
```

```java
import java.net.*; import java.nio.charset.StandardCharsets; import java.io.*;
import java.util.regex.*;

public class ParseFlowClient {
  public static void main(String[] args) throws Exception {
    String base = System.getenv().getOrDefault("API_BASE_URL", "https://api.xiaoqirui.top").replaceAll("/+$", "");
    String key = System.getenv().getOrDefault("API_KEY", "YOUR_API_KEY");
    String text = args.length > 0 ? args[0] : "https://www.bilibili.com/video/BV1xx411c7mD";
    HttpURLConnection c = (HttpURLConnection) new URL(base + "/api/v1/media/parse").openConnection();
    c.setRequestMethod("POST"); c.setConnectTimeout(15000); c.setReadTimeout(30000);
    c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
    c.setRequestProperty("Authorization", "Bearer " + key);
    c.setDoOutput(true);
    String body = "{\"text\":\"" + text.replace("\\", "\\\\").replace("\"", "\\\"") + "\"}";
    try (OutputStream os = c.getOutputStream()) { os.write(body.getBytes(StandardCharsets.UTF_8)); }
    int status = c.getResponseCode();
    String raw = new String((status >= 400 ? c.getErrorStream() : c.getInputStream()).readAllBytes(), StandardCharsets.UTF_8);
    if (status < 200 || status >= 300) throw new RuntimeException("HTTP " + status + " " + pick(raw, "message"));
    System.out.println("平台：" + pick(raw, "platformName") + " | 标题：" + pick(raw, "title"));
    System.out.println("视频：" + pick(raw, "videoUrl") + " | 消耗：" + pick(raw, "creditsCost") + " | 剩余：" + pick(raw, "creditsRemaining"));
    c.disconnect();
  }
  static String pick(String j, String f) {
    Matcher m = Pattern.compile("\"" + Pattern.quote(f) + "\"\\s*:\\s*(\"[^\"]*\"|true|false|null|-?\\d+(?:\\.\\d+)?)").matcher(j);
    return m.find() ? m.group(1) : "—";
  }
}
```

> 生产环境建议使用 Jackson / Gson 解析完整 JSON，并配置连接池（如 OkHttp / Apache HttpClient）与指数退避重试。`text` 必须做 JSON 转义，避免分享文案中的引号破坏请求体。

## 三、Rust 示例（reqwest + serde_json）

`Cargo.toml`：

```toml
[package]
name = "parseflow-example"
version = "0.1.0"
edition = "2021"

[dependencies]
reqwest = { version = "0.12", features = ["blocking", "json"] }
serde_json = "1"
```

`src/main.rs`：

```rust
use reqwest::blocking::Client;
use serde_json::{json, Value};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let base = std::env::var("API_BASE_URL").unwrap_or_else(|_| "https://api.xiaoqirui.top".into());
    let key = std::env::var("API_KEY").unwrap_or_else(|_| "YOUR_API_KEY".into());
    let text = std::env::args().nth(1).unwrap_or_else(|| "https://www.bilibili.com/video/BV1xx411c7mD".into());
    let res = Client::new()
        .post(format!("{}/api/v1/media/parse", base.trim_end_matches('/')))
        .header("Authorization", format!("Bearer {}", key))
        .json(&json!({ "text": text }))
        .send()?;
    let status = res.status();
    let body: Value = res.json()?;
    if !status.is_success() { eprintln!("HTTP {} {}", status, body["message"]); return Ok(()); }
    println!("平台：{} | 标题：{}", body["data"]["platformName"], body["data"]["title"]);
    println!("消耗：{} | 剩余：{}", body["meta"]["creditsCost"], body["meta"]["creditsRemaining"]);
    Ok(())
}
```

运行：

```bash
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_你的密钥 cargo run -- "粘贴任意链接或含链接文本"
```

> 异步项目可改用 `reqwest` 默认异步特性 + `tokio`，并把超时、重试与限流响应头 `X-RateLimit-Remaining` 纳入客户端逻辑。

## 四、直接下载单文件 SDK

| 语言 | 下载地址 |
|---|---|
| Java | `GET https://api.xiaoqirui.top/sdk/java` → `parseflow-java.java` |
| Rust | `GET https://api.xiaoqirui.top/sdk/rust` → `parseflow-rust.rs` |
| Node.js | `GET https://api.xiaoqirui.top/sdk/nodejs` |
| TypeScript | `GET https://api.xiaoqirui.top/sdk/typescript` |
| PHP | `GET https://api.xiaoqirui.top/sdk/php` |

也可在网站「API 文档 → 完整示例」切换 Java 11+ / Rust 标签直接复制代码。

## 五、常见错误码

| HTTP | code | 说明 |
|---|---|---|
| 401 | 40101 | 缺少或无效 API Key |
| 403 | 40300 | IP 被拉黑 / 40303 积分不足 / 40304 Key IP 白名单不符 |
| 404 | 40401 | 接口不存在（非法路径访问会被后台记录） |
| 422 | 42201 | 平台未识别 / 42202 未识别平台 / 42203 上游解析失败 |
| 429 | 42901~42904 | 全局/账号/Key QPS 或单日额度限流，按秒级退避重试 |
| 5xx | 50000 / 50201 / 50401 | 服务异常 / 上游不可用 / 超时 |

## 六、防盗链与代理下载

部分平台 CDN 校验 Referer，浏览器直接打开裸链可能 403。请按 `data.downloadHeaders` 在客户端带对应请求头下载；登录用户也可使用站内下载服务：

- `GET /api/user/proxy-download/info?url=<直链>`：先探测文件大小、直连服务费、代理预计积分、文件名与可用线程数（不传输文件、不扣费）。
- `POST /api/user/proxy-download/direct`：**浏览器直连下载**，服务端校验直链并按文件大小收取 **0.1 积分/MB** 服务费，返回 CDN 直链由浏览器直接下载，不消耗服务器流量。
- `GET /api/user/proxy-download?url=<直链>&threads=<1-10>`：**原有代理下载**，Range 分片流式下载，按实际已传输字节每 256KB 增量扣费（默认 1 积分/MB），失败只扣已消耗，支持多线程与断点续传。

## 七、其他新能力速览（1.3.6）

- **天气查询**：`GET https://api.xiaoqirui.top/api/weather?dz=广州市&hours=24&return=json`，支持 `dz`/`ip`/`adm`/`hours`/`from`/`return`。
- **积分有效期**：签到 7 天 / 邀请 90 天 / 注册 90 天 / 套餐及其他 30 天（后台可配置），FIFO 扣最早到期批次；管理员可按月给用户开通套餐并月初重置积分。
- **用户组与折扣**：后台可按组设置折扣、QPS、并发、日调用、日积分、Key 上限、缓存系数与代理线程，并设「用户在组内的到期时间」。
- **在线体验**：网站「API 文档 → 在线调试」支持媒体解析与天气查询，登录态无需 Key 即可体验。
