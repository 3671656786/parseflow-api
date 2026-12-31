// ParseFlow API · C++17 示例（libcurl，零第三方 JSON 库）
// 完整接口地址（域名 + 路径）：POST https://api.xiaoqirui.top/api/v1/media/parse
//
// 编译（需 libcurl；Ubuntu: sudo apt install g++ libcurl4-openssl-dev）：
//   make                        # 或 g++ -std=c++17 -O2 parse.cpp -lcurl -o parseflow-parse
// 运行：
//   API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_xxx ./parseflow-parse "粘贴任意链接或含链接文本"
//
// 说明：
// - 仅以 HTTP 状态码判断成败（200-299 成功），响应不含 ok 字段；code=0 表示业务成功。
// - meta.creditsCost / meta.creditsRemaining 为本次消耗与剩余积分，失败不扣费。
// - 命中缓存 meta.cached=true 按实时价 5% 扣费；直链防盗链按 data.downloadHeaders 在客户端下载。
// - 本示例用简易字符串/数字提取核心字段演示；生产项目建议使用 nlohmann/json 等成熟 JSON 库。

#include <curl/curl.h>

#include <cstdlib>
#include <iomanip>
#include <iostream>
#include <string>

static size_t onBody(char* ptr, size_t size, size_t nmemb, void* userdata) {
    auto* s = static_cast<std::string*>(userdata);
    s->append(ptr, size * nmemb);
    return size * nmemb;
}

static std::string envOr(const char* name, const char* fallback) {
    const char* v = std::getenv(name);
    return (v && *v) ? std::string(v) : std::string(fallback);
}

static std::string jsonEscape(const std::string& in) {
    std::string out;
    out.reserve(in.size() + 8);
    for (unsigned char c : in) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n";  break;
            case '\r': out += "\\r";  break;
            case '\t': out += "\\t";  break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

// 定位 "key" : 后的 JSON 字符串值并反转义（示例级解析，不含 \uXXXX 处理；
// 服务器返回中文为原样 UTF-8，无需 \u 还原）
static std::string extractString(const std::string& body, const std::string& key) {
    const std::string needle = "\"" + key + "\":";
    std::size_t p = body.find(needle);
    if (p == std::string::npos) return "";
    p = body.find('"', p + needle.size());
    if (p == std::string::npos) return "";
    std::string out;
    for (std::size_t i = p + 1; i < body.size(); ++i) {
        const char c = body[i];
        if (c == '"' && body[i - 1] != '\\') break;
        if (c == '\\' && i + 1 < body.size()) {
            const char n = body[++i];
            switch (n) {
                case 'n': out += '\n'; break;
                case 't': out += '\t'; break;
                case 'r': out += '\r'; break;
                case '"': out += '"';  break;
                case '\\': out += '\\'; break;
                case '/': out += '/';  break;
                default:  out += n;    break;
            }
        } else {
            out += c;
        }
    }
    return out;
}

// 提取 "key": 后的数字（creditsCost / elapsedMs 等）
static double extractNumber(const std::string& body, const std::string& key) {
    const std::string needle = "\"" + key + "\":";
    std::size_t p = body.find(needle);
    if (p == std::string::npos) return 0;
    p += needle.size();
    while (p < body.size() && (body[p] == ' ' || body[p] == '\t')) ++p;
    return std::strtod(body.c_str() + p, nullptr);
}

int main(int argc, char** argv) {
    std::string base = envOr("API_BASE_URL", "https://api.xiaoqirui.top");
    while (!base.empty() && base.back() == '/') base.pop_back();
    const std::string apiKey = envOr("API_KEY", "YOUR_API_KEY");
    const std::string text = argc > 1 ? argv[1]
        : "7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接";

    CURL* curl = curl_easy_init();
    if (!curl) {
        std::cerr << "libcurl 初始化失败" << std::endl;
        return 1;
    }
    std::string body;
    const std::string endpoint = base + "/api/v1/media/parse";
    const std::string payload = "{\"text\":\"" + jsonEscape(text) + "\"}";
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/json; charset=utf-8");
    headers = curl_slist_append(headers, ("Authorization: Bearer " + apiKey).c_str());

    curl_easy_setopt(curl, CURLOPT_URL, endpoint.c_str());
    curl_easy_setopt(curl, CURLOPT_POST, 1L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, 60L);
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, payload.c_str());
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, onBody);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &body);
    curl_easy_setopt(curl, CURLOPT_USERAGENT, "ParseFlow-CPP-Example/1.0");

    const CURLcode rc = curl_easy_perform(curl);
    long status = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);

    if (rc != CURLE_OK) {
        std::cerr << "请求失败：" << curl_easy_strerror(rc) << std::endl;
        return 1;
    }
    if (status < 200 || status >= 300) {
        std::cerr << "解析失败 HTTP " << status
                  << " [" << extractString(body, "code") << "] "
                  << extractString(body, "message") << std::endl;
        return 1;
    }

    const std::string video = extractString(body, "videoUrl");
    std::cout << "平台：" << extractString(body, "platformName")
              << "（引擎：" << extractString(body, "source") << "）" << std::endl;
    std::cout << "标题：" << extractString(body, "title") << std::endl;
    std::cout << "作者：" << extractString(body, "author") << std::endl;
    std::cout << "视频：" << (video.empty() ? "（无）" : video) << std::endl;
    std::cout << "本次消耗积分：" << std::fixed << std::setprecision(4) << extractNumber(body, "creditsCost")
              << " | 账号剩余积分：" << extractNumber(body, "creditsRemaining") << std::endl;
    std::cout << "耗时：" << extractNumber(body, "elapsedMs") << " ms" << std::endl;
    return 0;
}
