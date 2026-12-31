/** Go / C# / Kotlin SDK 模板（零第三方依赖；与 /sdk/<lang> 路由、文档与示例文件同源生成） */

function go(baseUrl, apiKey, apiPath) {
  return `// ParseFlow API · Go 1.20+ 示例（仅标准库，零第三方依赖）
// 运行：API_BASE_URL=${baseUrl} API_KEY=${apiKey} go run main.go "粘贴任意链接或含链接文本"
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func pick(m map[string]any, key string) any {
	if m == nil {
		return nil
	}
	return m[key]
}

func main() {
	base := strings.TrimRight(env("API_BASE_URL", "${baseUrl}"), "/")
	apiKey := env("API_KEY", "YOUR_API_KEY")
	text := "粘贴 B站 / 抖音 / 小红书 / 快手 / TikTok / X / Telegram 分享链接"
	if len(os.Args) > 1 {
		text = strings.Join(os.Args[1:], " ")
	}
	payload, _ := json.Marshal(map[string]string{"text": text})
	req, err := http.NewRequest(http.MethodPost, base+"${apiPath}", bytes.NewReader(payload))
	if err != nil {
		fmt.Fprintln(os.Stderr, "请求构建失败：", err)
		os.Exit(1)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+apiKey)

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		fmt.Fprintln(os.Stderr, "请求失败：", err)
		os.Exit(1)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	var out map[string]any
	_ = json.Unmarshal(raw, &out)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		fmt.Fprintf(os.Stderr, "解析失败 HTTP %d: %v\\n", resp.StatusCode, out["message"])
		os.Exit(1)
	}
	data, _ := out["data"].(map[string]any)
	meta, _ := out["meta"].(map[string]any)
	fmt.Println("平台：", pick(data, "platformName"), "（引擎：", pick(data, "source"), "）")
	fmt.Println("标题：", pick(data, "title"))
	fmt.Println("作者：", pick(data, "author"))
	fmt.Println("视频：", pick(data, "videoUrl"))
	fmt.Println("本次消耗积分：", pick(meta, "creditsCost"), "| 剩余：", pick(meta, "creditsRemaining"))
	fmt.Println("命中缓存：", pick(data, "cached"), "| 耗时(ms)：", pick(meta, "elapsedMs"))
}
`;
}

function csharp(baseUrl, apiKey, apiPath) {
  return `// ParseFlow API · C# 示例（.NET 6+，仅 System.Net.Http 与 System.Text.Json）
// 运行：API_BASE_URL=${baseUrl} API_KEY=${apiKey} dotnet run -- "粘贴任意链接或含链接文本"
using System;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;

class Program
{
    static string Env(string key, string fallback)
    {
        var v = Environment.GetEnvironmentVariable(key);
        return string.IsNullOrWhiteSpace(v) ? fallback : v.Trim();
    }

    static string Pick(JsonElement parent, string name)
    {
        if (parent.ValueKind == JsonValueKind.Object && parent.TryGetProperty(name, out var el))
        {
            return el.ValueKind == JsonValueKind.String ? el.GetString() ?? "" : el.ToString();
        }
        return "—";
    }

    static async Task<int> Main(string[] args)
    {
        var baseUrl = Env("API_BASE_URL", "${baseUrl}").TrimEnd('/');
        var apiKey = Env("API_KEY", "YOUR_API_KEY");
        var text = args.Length > 0 ? string.Join(" ", args) : "粘贴 B站 / 抖音 / 小红书 / 快手 / TikTok / X / Telegram 分享链接";

        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        using var req = new HttpRequestMessage(HttpMethod.Post, baseUrl + "${apiPath}");
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        req.Content = new StringContent(JsonSerializer.Serialize(new { text }), Encoding.UTF8, "application/json");
        try
        {
            using var res = await http.SendAsync(req);
            var body = await res.Content.ReadAsStringAsync();
            if (!res.IsSuccessStatusCode)
            {
                Console.Error.WriteLine($"解析失败 HTTP {(int)res.StatusCode}: {body}");
                return 1;
            }
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            var data = root.TryGetProperty("data", out var d) ? d : default;
            var meta = root.TryGetProperty("meta", out var m) ? m : default;
            Console.WriteLine($"平台：{Pick(data, "platformName")}（引擎：{Pick(data, "source")}）");
            Console.WriteLine($"标题：{Pick(data, "title")}");
            Console.WriteLine($"作者：{Pick(data, "author")}");
            Console.WriteLine($"视频：{Pick(data, "videoUrl")}");
            Console.WriteLine($"本次消耗积分：{Pick(meta, "creditsCost")} | 剩余：{Pick(meta, "creditsRemaining")}");
            Console.WriteLine($"命中缓存：{Pick(data, "cached")} | 耗时(ms)：{Pick(meta, "elapsedMs")}");
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("请求异常：" + e.Message);
            return 1;
        }
    }
}
`;
}

function kotlin(baseUrl, apiKey, apiPath) {
  return `// ParseFlow API · Kotlin 示例（JVM 11+，仅 JDK 标准库 java.net.http）
// 文件：Main.kt
// 运行：API_BASE_URL=${baseUrl} API_KEY=${apiKey} kotlinc Main.kt -include-runtime -d parseflow.jar && java -jar parseflow.jar "粘贴任意链接或含链接文本"
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.charset.StandardCharsets
import java.time.Duration

fun env(name: String, fallback: String): String {
    val v = System.getenv(name)
    return if (v.isNullOrBlank()) fallback else v.trim()
}

fun jsonString(s: String): String = "\\"" + s
    .replace("\\\\", "\\\\\\\\")
    .replace("\\"", "\\\\\\"")
    .replace("\\n", "\\\\n")
    .replace("\\r", "\\\\r") + "\\""

fun pick(json: String, field: String): String {
    val regex = Regex("\\"" + Regex.escape(field) + "\\"\\\\s*:\\\\s*(\\"(?:\\\\\\\\.|[^\\"])*\\"|true|false|null|-?\\\\d+(?:\\\\.\\\\d+)?)")
    val m = regex.find(json) ?: return "—"
    val v = m.groupValues[1]
    return if (v.startsWith("\\"") && v.endsWith("\\"")) {
        v.substring(1, v.length - 1).replace("\\\\n", "\\n").replace("\\\\\\"", "\\"").replace("\\\\\\\\", "\\\\")
    } else v
}

fun main(args: Array<String>) {
    System.setOut(java.io.PrintStream(System.out, true, StandardCharsets.UTF_8))
    System.setErr(java.io.PrintStream(System.err, true, StandardCharsets.UTF_8))
    val base = env("API_BASE_URL", "${baseUrl}").trimEnd('/')
    val apiKey = env("API_KEY", "YOUR_API_KEY")
    val text = if (args.isNotEmpty()) args.joinToString(" ") else "粘贴 B站 / 抖音 / 小红书 / 快手 / TikTok / X / Telegram 分享链接"
    val endpoint = base + "${apiPath}"
    val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build()
    val body = "{\\"text\\":" + jsonString(text) + "}"
    val request = HttpRequest.newBuilder()
        .uri(URI.create(endpoint))
        .timeout(Duration.ofSeconds(30))
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Authorization", "Bearer " + apiKey)
        .POST(HttpRequest.BodyPublishers.ofString(body, StandardCharsets.UTF_8))
        .build()
    val response = client.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8))
    println("HTTP " + response.statusCode() + " | " + endpoint)
    val raw = response.body()
    if (response.statusCode() !in 200..299) {
        System.err.println("解析失败：" + pick(raw, "message"))
        return
    }
    println("平台：" + pick(raw, "platformName") + "（引擎：" + pick(raw, "source") + "）")
    println("标题：" + pick(raw, "title"))
    println("作者：" + pick(raw, "author"))
    println("视频：" + pick(raw, "videoUrl"))
    println("本次消耗积分：" + pick(raw, "creditsCost") + " | 剩余：" + pick(raw, "creditsRemaining"))
    println("命中缓存：" + pick(raw, "cached") + " | 耗时(ms)：" + pick(raw, "elapsedMs"))
}
`;
}

export function sdkExtraSource(lang, baseUrl, apiKey, apiPath = '/api/v1/media/parse') {
  const key = apiKey || 'YOUR_API_KEY';
  const base = baseUrl || 'https://api.xiaoqirui.top';
  if (lang === 'go') return go(base, key, apiPath);
  if (lang === 'csharp') return csharp(base, key, apiPath);
  if (lang === 'kotlin') return kotlin(base, key, apiPath);
  return '';
}
