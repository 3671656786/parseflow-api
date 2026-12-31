# Java, Rust & C++ Integration Guide

> Official API base: `https://api.xiaoqirui.top`
> Media parse full endpoint: `POST https://api.xiaoqirui.top/api/v1/media/parse`
> Weather full endpoint: `GET https://api.xiaoqirui.top/api/weather`

This guide targets Java 11+, Rust 1.70+, and C++17 with libcurl. Runnable files are bundled in the offline ZIP under `示例/java/ParseFlowClient.java`, `示例/rust/`, and `示例/cpp/`.

## 1. Auth & Response Contract

- Send `Authorization: Bearer <API_KEY>` (also accepts `X-API-Key` or `?key=`).
- **Use HTTP status codes** for success/failure (200–299 = success). Responses do **not** contain an `ok` field; `code=0` means business success.
- `meta.creditsCost` is the charged credits; `meta.creditsRemaining` is the balance after the call. Failed calls are never charged.
- `meta.cached=true` means a cache hit charged at 5% of the live price. `meta.originalCost` / `meta.listedCost` / `meta.discount` / `meta.discountSource` expose pricing details.
- Global discounts and user-group discounts **never stack** — the higher discount wins. Credits are accurate to 0.0001.

## 2. Java 11+ (Zero Dependencies)

```bash
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_YOUR_KEY javac ParseFlowClient.java
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_YOUR_KEY java ParseFlowClient "paste any share text or URL"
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
    System.out.println("Platform: " + pick(raw, "platformName") + " | Title: " + pick(raw, "title"));
    System.out.println("Video: " + pick(raw, "videoUrl") + " | Cost: " + pick(raw, "creditsCost") + " | Left: " + pick(raw, "creditsRemaining"));
    c.disconnect();
  }
  static String pick(String j, String f) {
    Matcher m = Pattern.compile("\"" + Pattern.quote(f) + "\"\\s*:\\s*(\"[^\"]*\"|true|false|null|-?\\d+(?:\\.\\d+)?)").matcher(j);
    return m.find() ? m.group(1) : "—";
  }
}
```

For production, use Jackson/Gson and a connection pool (OkHttp / Apache HttpClient).

## 3. Rust (reqwest + serde_json)

`Cargo.toml`:

```toml
[package]
name = "parseflow-example"
version = "0.1.0"
edition = "2021"

[dependencies]
reqwest = { version = "0.12", features = ["blocking", "json"] }
serde_json = "1"
```

`src/main.rs`:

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
    println!("Platform: {} | Title: {}", body["data"]["platformName"], body["data"]["title"]);
    println!("Cost: {} | Left: {}", body["meta"]["creditsCost"], body["meta"]["creditsRemaining"]);
    Ok(())
}
```

```bash
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_YOUR_KEY cargo run -- "paste any share text or URL"
```

## 4. C++17 (libcurl, No Third-party JSON Library)

Prerequisites: `g++` and libcurl headers (Ubuntu: `sudo apt install g++ libcurl4-openssl-dev`; macOS: `brew install curl`).

```bash
g++ -std=c++17 -O2 parse.cpp -lcurl -o parseflow-parse
API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_YOUR_KEY ./parseflow-parse "paste any share text or URL"
```

Key snippet (full version bundled at `示例/cpp/parse.cpp`, with `Makefile` and `CMakeLists.txt`):

```cpp
#include <curl/curl.h>
#include <cstdlib>
#include <iostream>
#include <string>

static size_t onBody(char* ptr, size_t size, size_t nmemb, void* userdata) {
    auto* s = static_cast<std::string*>(userdata);
    s->append(ptr, size * nmemb);
    return size * nmemb;
}

int main(int argc, char** argv) {
    std::string base = std::getenv("API_BASE_URL") ? std::getenv("API_BASE_URL") : "https://api.xiaoqirui.top";
    while (!base.empty() && base.back() == '/') base.pop_back();
    const std::string apiKey = std::getenv("API_KEY") ? std::getenv("API_KEY") : "YOUR_API_KEY";
    const std::string text = argc > 1 ? argv[1] : "https://www.bilibili.com/video/BV1xx411c7mD";

    CURL* curl = curl_easy_init();
    std::string body;
    const std::string payload = "{\"text\":\"" + text + "\"}";
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/json; charset=utf-8");
    headers = curl_slist_append(headers, ("Authorization: Bearer " + apiKey).c_str());
    curl_easy_setopt(curl, CURLOPT_URL, (base + "/api/v1/media/parse").c_str());
    curl_easy_setopt(curl, CURLOPT_POST, 1L);
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, payload.c_str());
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, onBody);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &body);
    const CURLcode rc = curl_easy_perform(curl);
    long status = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);
    if (rc != CURLE_OK || status < 200 || status >= 300) {
        std::cerr << "Parse failed HTTP " << status << " " << body.substr(0, 200) << std::endl;
        return 1;
    }
    std::cout << body << std::endl;  // full example extracts platformName/title/videoUrl fields
    return 0;
}
```

> The snippet keeps parsing minimal; quote characters in `text` must be JSON-escaped (the full example ships a `jsonEscape` helper). For production prefer nlohmann/json for full response parsing with timeouts and exponential-backoff retries.

## 5. Direct SDK Downloads

| Language | URL |
|---|---|
| Java | `GET https://api.xiaoqirui.top/sdk/java` (`parseflow-java.java`) |
| Rust | `GET https://api.xiaoqirui.top/sdk/rust` (`parseflow-rust.rs`) |
| C++ 17 | `GET https://api.xiaoqirui.top/sdk/cpp` (`parseflow-cpp.cpp`) |
| Node.js | `GET https://api.xiaoqirui.top/sdk/nodejs` |
| TypeScript | `GET https://api.xiaoqirui.top/sdk/typescript` |
| PHP | `GET https://api.xiaoqirui.top/sdk/php` |

You can also switch to Java 11+ / Rust / C++ 17 tabs under **API Docs → Examples** on the website.

## 6. Error Codes

| HTTP | code | Meaning |
|---|---|---|
| 401 | 40101 | Missing or invalid API Key |
| 403 | 40300 / 40303 / 40304 | IP banned / insufficient credits / Key IP whitelist |
| 404 | 40401 | Endpoint not found (illegal probes logged in admin) |
| 422 | 42201 / 42202 / 42203 | Platform unsupported / unrecognized / upstream failure |
| 429 | 42901–42904 | Global / account / key QPS or daily quota limit |
| 5xx | 50000 / 50201 / 50401 | Server error / upstream unavailable / timeout |

## 7. Hotlink Protection & Proxy Download

Some CDNs require custom headers from `data.downloadHeaders`; logged-in users can use the site proxy download (`/api/user/proxy-download/info` then `/api/user/proxy-download`), charged by actual transferred bytes with Range retries, multi-threading and no caching.

## 8. Other Capabilities (1.3.6)

- **Weather**: `GET https://api.xiaoqirui.top/api/weather?dz=Guangzhou&hours=24&return=json`.
- **Credit expiry**: check-in 7d / invite 90d / registration 90d / plan & other 30d (configurable), FIFO deduction; admin-assigned monthly plans reset on the 1st.
- **User groups & discounts**: per-group discount, QPS, concurrency, quotas, cache factor, proxy threads, per-user membership expiry.
- **Live playground**: API Docs → Live console supports both media parse and weather with login session.
