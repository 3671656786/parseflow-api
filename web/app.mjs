/* ParseFlow 控制台：前台体验 / API 文档 / 用户中心 / 管理后台（桌面 / 平板 / 手机自适应） */
import { getLang, setLang, applyI18n, translateText } from './i18n.js';
const PUBLIC_API_BASE = 'https://api.xiaoqirui.top';
const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const navEl = $('#sidebarNav');
const breadcrumbEl = $('#breadcrumb');
const PAGE = document.body.dataset.page || 'home';
const authArea = $('#authArea');
const backdrop = $('#modalBackdrop');
const modalBody = $('#modalBody');
const modalTitle = $('#modalTitle');
const toastStack = $('#toastStack');
const notifPanel = $('#notifPanel');
const notifBody = $('#notifBody');

const state = {
  user: null,
  publicSettings: {},
  userState: null,
  adminState: null,
  route: 'home',
  userTab: 'overview',
  adminTab: 'overview',
  exampleLang: 'nodejs',
  exampleBase: PUBLIC_API_BASE,
  tryApi: 'media.parse',
  tryWeather: {},
  trySandbox: false,
  redisTest: null,
  ledgerFilter: '',
  ledgerType: 'all',
  platformFilter: 'builtin',
  parseResult: null,
  pages: {},
  proxyTask: null,
  parseInput: '',
  parsing: false,
  selectedKey: '',
  tutorialDocs: [],
  tutorialIndex: 0,
  tutorialError: '',
  userExtras: {},
  health: null,
  uptimeBaseSec: 0,
  uptimeStartedAt: 0,
  checkinCaptcha: null,
  pendingInvite: '',
  pendingAffiliate: '',
  extAuthPending: null,
  extAppCreated: null,
  newKeyCreated: null,
  docsTab: 'spec',
  reportData: null,
  reportPeriod: 'monthly',
  orderFilter: '',
  campaignEditId: '',
  webhookEditId: '',
  openapiSpec: null,
  openapiOp: '',
  openapiResult: null,
  _openapiLoading: false,
  lastInvites: [],
  sysMessage: null,
  notifTab: 'notices',
  rankRange: 'week',
  rankings: null,
  inviteDetail: null,
  priceFilter: 'all',
  qqDraft: null,
  updateSource: '',
  sourcePing: null,
};

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/** 浏览器 fetch 的请求头只接受 ISO-8859-1 字符；掩码密钥（含 •）等非 Latin1 值不能直接作为请求头发送 */
function safeHeaderValue(v) {
  const s = String(v ?? '');
  return s.length > 0 && !s.includes('•') && [...s].every((ch) => ch.charCodeAt(0) <= 0xff);
}
function fmtTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}
function fmtNum(n) {
  return typeof n === 'number' ? n.toLocaleString('zh-CN', { maximumFractionDigits: 4 }) : '—';
}
function fmtDiscount(m) {
  const v = Number(m);
  return Number.isFinite(v) ? `${fmtNum(Number((v * 10).toFixed(4)))} 折` : '—';
}

/* 约 50 项自动分页：所有长列表统一使用 */
const PAGE_SIZE = 50;
function pageSlice(list, key) {
  const arr = Array.isArray(list) ? list : [];
  const total = Math.max(1, Math.ceil(arr.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(state.pages?.[key]) || 1), total);
  return { items: arr.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), page, total, count: arr.length };
}
function pagerHtml(key, p) {
  if (p.total <= 1) return '';
  return `<div class="pager"><button type="button" class="btn btn-soft btn-sm" data-action="page" data-key="${esc(key)}" data-value="${p.page - 1}" ${p.page <= 1 ? 'disabled' : ''}>上一页</button>
    <span class="muted">第 ${p.page} / ${p.total} 页 · 共 ${fmtNum(p.count)} 项</span>
    <button type="button" class="btn btn-soft btn-sm" data-action="page" data-key="${esc(key)}" data-value="${p.page + 1}" ${p.page >= p.total ? 'disabled' : ''}>下一页</button></div>`;
}
function roundCredits(n) {
  const v = Number(n);
  const r = Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 10000) / 10000 : 0;
  return Math.abs(r) < 0.0001 ? 0 : r;
}
function batchSelectedKeys(kind) {
  return [...document.querySelectorAll(`.batch-check[data-batch-kind="${kind}"]:checked`)]
    .map((el) => el.dataset.batchKey);
}
function toast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = translateText(msg, getLang());
  toastStack.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });
  const json = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
  return { ...json, status: res.status, ok: res.status >= 200 && res.status < 300 };
}
function codeExamples(baseUrl, apiKey) {
  const base = baseUrl || PUBLIC_API_BASE;
  const key = apiKey || 'YOUR_API_KEY';
  const tip = `# 完整接口地址（域名 + 路径）：POST ${base}/api/v1/media/parse\n# 提示：把 API_BASE_URL / API_KEY 配到环境变量，TEXT 或命令行参数换成任意分享链接\n# 直链防盗链：按响应 data.downloadHeaders 在客户端下载；本地观看可运行 examples/nodejs/local-player-proxy.mjs`;
  return {
    curl: `${tip}
BASE="\${API_BASE_URL:-${base}}"
API_KEY="\${API_KEY:-${key}}"
TEXT="7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/"

# POST：链接或含链接文本
curl -X POST "$BASE/api/v1/media/parse" \\
  -H 'Content-Type: application/json' \\
  -H "Authorization: Bearer $API_KEY" \\
  --data-binary "$(printf '{"text":"%s"}' "$TEXT")"

# GET：直接传 url 参数（密钥放请求头或 ?key=）
curl -G "$BASE/api/v1/media/parse" \\
  -H "Authorization: Bearer $API_KEY" \\
  --data-urlencode 'url=https://www.bilibili.com/video/BV1xx411c7mD'`,

    nodejs: `// Node.js 18+（内置 fetch，零依赖）
// 完整接口地址（域名 + 路径）：POST ${base}/api/v1/media/parse
// 运行：API_BASE_URL=https://your-domain API_KEY=apk_xxx node parse.mjs "粘贴任意链接或含链接文本"
const BASE = process.env.API_BASE_URL || '${base}';
const API_KEY = process.env.API_KEY || '${key}';
const TEXT = process.argv[2] || '7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接';

async function parse(text) {
  const res = await fetch(BASE + '/api/v1/media/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
    body: JSON.stringify({ text }),
  });
  const json = await res.json();
  if (res.status < 200 || res.status >= 300) throw new Error('HTTP ' + res.status + ' [' + json.code + '] ' + json.message);
  return json;
}

parse(TEXT).then(({ data, meta }) => {
  console.log('平台：', data.platformName, '（引擎：' + data.source + '）');
  console.log('标题：', data.title);
  console.log('作者：', data.author);
  console.log('封面：', data.cover);
  console.log('视频：', data.videoUrl || '（无）');
  console.log('视频大小：', data.videoSizeMb != null ? data.videoSizeMb + ' MB' : '未知');
  console.log('图集：', data.images.length, '张');
  console.log('本次消耗积分：', meta.creditsCost, '| 账号剩余积分：', meta.creditsRemaining);
  console.log('耗时：', meta.elapsedMs, 'ms');
}).catch((e) => { console.error('解析失败：', e.message); process.exitCode = 1; });`,

    typescript: `// TypeScript（Node.js 18+，可用 tsx parse.ts 运行）
// 完整接口地址（域名 + 路径）：POST ${base}/api/v1/media/parse
// 运行：API_BASE_URL=https://your-domain API_KEY=apk_xxx npx tsx parse.ts "粘贴任意链接"
interface Envelope<T> {
  code: number; message: string; requestId: string;
  data: T | null; meta?: { api: string; version: string; elapsedMs: number };
}
interface MediaData {
  source: string; platform: string; platformName: string; type: string;
  title: string; description: string; author: string;
  cover: string; videoUrl: string | null; images: string[];
}

const BASE = process.env.API_BASE_URL ?? '${base}';
const API_KEY = process.env.API_KEY ?? '${key}';

export async function parseShareText(text: string): Promise<Envelope<MediaData>> {
  const res = await fetch(BASE + '/api/v1/media/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
    body: JSON.stringify({ text }), // text 可为纯链接或含链接文本
  });
  const json = (await res.json()) as Envelope<MediaData>;
  if (res.status < 200 || res.status >= 300 || !json.data) throw new Error('HTTP ' + res.status + ' [' + json.code + '] ' + json.message);
  return json;
}

parseShareText(process.argv[2] ?? 'https://www.bilibili.com/video/BV1xx411c7mD')
  .then((r) => console.log(r.data!.platformName, r.data!.title, r.data!.videoUrl))
  .catch((e: unknown) => console.error(e));`,

    php: `<?php
// PHP 8.0+（cURL 扩展，PHP 8.3.38 已验证）
// 完整接口地址（域名 + 路径）：POST ${base}/api/v1/media/parse
// 运行：API_BASE_URL=https://your-domain API_KEY=apk_xxx php parse.php "粘贴任意链接"
declare(strict_types=1);

$baseUrl = getenv('API_BASE_URL') ?: '${base}';
$apiKey  = getenv('API_KEY') ?: '${key}';
$text    = $argv[1] ?? '7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接';

$ch = curl_init($baseUrl . '/api/v1/media/parse');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Content-Type: application/json; charset=utf-8',
        'Authorization: Bearer ' . $apiKey,
    ],
    CURLOPT_POSTFIELDS => json_encode(['text' => $text], JSON_UNESCAPED_UNICODE),
    CURLOPT_TIMEOUT => 45,
]);
$body = curl_exec($ch);
$err  = curl_error($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);
if ($body === false) throw new RuntimeException('请求失败：' . $err);

$json = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
if ($status < 200 || $status >= 300) {
    fwrite(STDERR, '解析失败 HTTP ' . $status . ': ' . ($json['message'] ?? '未知错误') . PHP_EOL);
    exit(1);
}
$data = $json['data'];
echo $data['platformName'], ' | ', $data['title'], PHP_EOL;
echo $data['videoUrl'] ?? '', PHP_EOL;`,

    python: `# Python 3.9+（仅标准库 urllib，零依赖）
# 完整接口地址（域名 + 路径）：POST ${base}/api/v1/media/parse
# 运行：API_BASE_URL=${base} API_KEY=apk_xxx python3 parse.py "粘贴任意链接"
import json, os, sys, urllib.request, urllib.error

BASE = os.environ.get("API_BASE_URL", "${base}").rstrip("/")
API_KEY = os.environ.get("API_KEY", "${key}")
TEXT = sys.argv[1] if len(sys.argv) > 1 else "7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/"

req = urllib.request.Request(
    BASE + "/api/v1/media/parse",
    data=json.dumps({"text": TEXT}, ensure_ascii=False).encode("utf-8"),
    headers={"Content-Type": "application/json; charset=utf-8", "Authorization": "Bearer " + API_KEY},
    method="POST",
)
try:
    with urllib.request.urlopen(req, timeout=60) as resp:
        body = json.loads(resp.read().decode("utf-8"))
        data, meta = body["data"], body.get("meta", {})
        print("平台：", data.get("platformName"))
        print("标题：", data.get("title"))
        print("视频：", data.get("videoUrl") or "—")
        print("视频大小：", f"{data['videoSizeMb']} MB" if data.get("videoSizeMb") is not None else "未知")
        print("图集：", len(data.get("images") or []), "张")
        print("本次消耗积分：", meta.get("creditsCost", 0), "| 账号剩余积分：", meta.get("creditsRemaining"))
except urllib.error.HTTPError as e:
    body = json.loads(e.read().decode("utf-8"))
    sys.exit(f"解析失败 HTTP {e.code} / code {body.get('code')}: {body.get('message')}")
`,

    java: `
/**
 * ParseFlow API · Java 11+ 示例（零第三方依赖，仅 JDK 标准库）
 * 完整接口地址（域名 + 路径）：POST https://api.xiaoqirui.top/api/v1/media/parse
 *
 * 编译运行：
 *   API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_xxx javac ParseFlowClient.java
 *   API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_xxx java ParseFlowClient "粘贴任意链接或含链接文本"
 *
 * 说明：
 * - 仅以 HTTP 状态码判断成败（200-299 成功），响应不含 ok 字段；code=0 表示业务成功。
 * - meta.creditsCost 为本次消耗积分，meta.creditsRemaining 为剩余可用积分，失败不扣费。
 * - 命中缓存时 meta.cached=true，按实时价 5% 扣费；折扣与用户组不叠加，取更优。
 * - 直链防盗链按 data.downloadHeaders 在客户端下载；服务端不代理文件本体。
 */
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class ParseFlowClient {
    private static final String DEFAULT_BASE = "${base}";
    private static final String PATH = "/api/v1/media/parse";

    public static void main(String[] args) {
        // 强制 UTF-8 输出，避免 Windows 控制台中文乱码
        System.setOut(new java.io.PrintStream(System.out, true, StandardCharsets.UTF_8));
        System.setErr(new java.io.PrintStream(System.err, true, StandardCharsets.UTF_8));
        String base = env("API_BASE_URL", DEFAULT_BASE).replaceAll("/+$", "");
        String apiKey = env("API_KEY", "YOUR_API_KEY");
        String text = args.length > 0 ? args[0]
            : "7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接";

        String endpoint = base + PATH;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(endpoint).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("Authorization", "Bearer " + apiKey);
            conn.setDoOutput(true);

            String body = "{\"text\":" + jsonString(text) + "}";
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.getBytes(StandardCharsets.UTF_8));
            }

            int status = conn.getResponseCode();
            String raw = readAll(status >= 400 ? conn.getErrorStream() : conn.getInputStream());
            System.out.println("HTTP " + status + " | " + endpoint);
            if (status < 200 || status >= 300) {
                System.err.println("解析失败：" + pick(raw, "message"));
                return;
            }

            System.out.println("平台：" + pick(raw, "platformName") + "（引擎：" + pick(raw, "source") + "）");
            System.out.println("标题：" + pick(raw, "title"));
            System.out.println("作者：" + pick(raw, "author"));
            System.out.println("视频：" + pick(raw, "videoUrl"));
            System.out.println("本次消耗积分：" + pick(raw, "creditsCost") + " | 剩余：" + pick(raw, "creditsRemaining"));
            System.out.println("命中缓存：" + pick(raw, "cached") + " | 原价：" + pick(raw, "originalCost"));
        } catch (Exception e) {
            System.err.println("请求异常：" + e.getMessage());
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String env(String key, String fallback) {
        String v = System.getenv(key);
        return v == null || v.trim().isEmpty() ? fallback : v.trim();
    }

    private static String readAll(java.io.InputStream in) throws Exception {
        if (in == null) return "";
        StringBuilder sb = new StringBuilder();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
        }
        return sb.toString();
    }

    /** 简易 JSON 字段提取（零依赖；生产环境建议 Jackson / Gson） */
    private static String pick(String json, String field) {
        Matcher m = Pattern.compile("\"" + Pattern.quote(field) + "\"\\s*:\\s*(\"(?:\\\\.|[^\"])*\"|true|false|null|-?\\d+(?:\\.\\d+)?)").matcher(json);
        if (!m.find()) return "—";
        String v = m.group(1);
        if (v.startsWith("\"") && v.endsWith("\"")) {
            return v.substring(1, v.length() - 1).replace("\\n", "\n").replace("\\\"", "\"").replace("\\\\", "\\");
        }
        return v;
    }

    private static String jsonString(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"")
            .replace("\n", "\\n").replace("\r", "\\r") + "\"";
    }
}
`,

    rust: `
//! ParseFlow API · Rust 示例（reqwest blocking + serde_json）
//! 完整接口地址（域名 + 路径）：POST https://api.xiaoqirui.top/api/v1/media/parse
//!
//! 运行：
//!   API_BASE_URL=https://api.xiaoqirui.top API_KEY=apk_xxx cargo run -- "粘贴任意链接或含链接文本"
//!
//! 说明：仅以 HTTP 状态码判断成败（200-299 成功），响应不含 ok 字段；
//! meta.creditsCost / creditsRemaining 为本次消耗与剩余积分，失败不扣费。

use reqwest::blocking::Client;
use serde_json::{json, Value};
use std::env;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let base = env::var("API_BASE_URL")
        .unwrap_or_else(|_| "${base}".to_string())
        .trim_end_matches('/')
        .to_string();
    let api_key = env::var("API_KEY").unwrap_or_else(|_| "YOUR_API_KEY".to_string());
    let text = env::args().nth(1).unwrap_or_else(|| {
        "7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接".to_string()
    });

    let endpoint = format!("{}/api/v1/media/parse", base);
    let client = Client::builder().timeout(std::time::Duration::from_secs(30)).build()?;
    let res = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {}", api_key))
        .json(&json!({ "text": text }))
        .send()?;

    let status = res.status();
    let body: Value = res.json()?;
    println!("HTTP {} · {}", status, endpoint);
    if !status.is_success() {
        eprintln!("解析失败：{}", body["message"].as_str().unwrap_or("unknown"));
        return Ok(());
    }

    let data = &body["data"];
    let meta = &body["meta"];
    println!("平台：{}（引擎：{}）", s(data, "platformName"), s(data, "source"));
    println!("标题：{}", s(data, "title"));
    println!("作者：{}", s(data, "author"));
    println!("视频：{}", s(data, "videoUrl"));
    println!("本次消耗积分：{} | 剩余：{}", s(meta, "creditsCost"), s(meta, "creditsRemaining"));
    println!("命中缓存：{} | 原价：{}", s(meta, "cached"), s(meta, "originalCost"));
    Ok(())
}

fn s(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::String(x) => x.clone(),
        Value::Null => "—".to_string(),
        other => other.to_string(),
    }
}
`,

    cpp: `// ParseFlow API · C++17 示例（libcurl，零第三方 JSON 库）
// 完整接口地址（域名 + 路径）：POST ${base}/api/v1/media/parse
//
// 编译（需 libcurl；Ubuntu: sudo apt install g++ libcurl4-openssl-dev）：
//   make                        # 或 g++ -std=c++17 -O2 parse.cpp -lcurl -o parseflow-parse
// 运行：
//   API_BASE_URL=${base} API_KEY=${key} ./parseflow-parse "粘贴任意链接或含链接文本"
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
            case '"':  out += "\\\\\\""; break;
            case '\\\\': out += "\\\\\\\\"; break;
            case '\\n': out += "\\\\n";  break;
            case '\\r': out += "\\\\r";  break;
            case '\\t': out += "\\\\t";  break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\\\u%04x", c);
                    out += buf;
                } else {
                    out += static_cast<char>(c);
                }
        }
    }
    return out;
}

// 定位 "key" : 后的 JSON 字符串值并反转义（示例级解析，不含 \\uXXXX 处理；
// 服务器返回中文为原样 UTF-8，无需 \\u 还原）
static std::string extractString(const std::string& body, const std::string& key) {
    const std::string needle = "\\"" + key + "\\":";
    std::size_t p = body.find(needle);
    if (p == std::string::npos) return "";
    p = body.find('"', p + needle.size());
    if (p == std::string::npos) return "";
    std::string out;
    for (std::size_t i = p + 1; i < body.size(); ++i) {
        const char c = body[i];
        if (c == '"' && body[i - 1] != '\\\\') break;
        if (c == '\\\\' && i + 1 < body.size()) {
            const char n = body[++i];
            switch (n) {
                case 'n': out += '\\n'; break;
                case 't': out += '\\t'; break;
                case 'r': out += '\\r'; break;
                case '"': out += '"';  break;
                case '\\\\': out += '\\\\'; break;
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
    const std::string needle = "\\"" + key + "\\":";
    std::size_t p = body.find(needle);
    if (p == std::string::npos) return 0;
    p += needle.size();
    while (p < body.size() && (body[p] == ' ' || body[p] == '\\t')) ++p;
    return std::strtod(body.c_str() + p, nullptr);
}

int main(int argc, char** argv) {
    std::string base = envOr("API_BASE_URL", "${base}");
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
    const std::string payload = "{\\\"text\\\":\\\"" + jsonEscape(text) + "\\\"}";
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
`,
  };
}

/* ───────────── 导航与登录态 ───────────── */

function syncRoute() {
  if (PAGE === 'user') {
    state.route = 'user';
    const tab = new URLSearchParams(location.search).get('tab');
    if (tab) {
      state.userTab = tab;
      // 用掉一次性 tab 参数后立即从地址栏清除，避免后续 refreshState 反复跳回该标签
      history.replaceState(null, '', location.pathname);
    }
  } else if (PAGE === 'admin') {
    state.route = 'admin';
    const tab = new URLSearchParams(location.search).get('tab');
    if (tab) {
      state.adminTab = tab;
      history.replaceState(null, '', location.pathname);
    }
  }
  else {
    const hash = (location.hash || '#/home').replace(/^#\/?/, '');
    const [route] = hash.split('/');
    state.route = ['home', 'docs', 'tutorials', 'rankings', 'prices'].includes(route) ? route : 'home';
  }
}

function sidebarGroup(label, items, activeKey) {
  return `<div class="sidebar-group-label">${label}</div><div class="sidebar-group">${items.map((it) => {
    const active = it.key === activeKey ? ' active' : '';
    if (it.action) return `<button type="button" class="sidebar-item${active}" data-action="${it.action}" data-value="${esc(it.value || '')}"><span class="si">${it.icon || '·'}</span><span>${esc(it.label)}</span></button>`;
    return `<a href="${it.href}" class="sidebar-item${active}"><span class="si">${it.icon || '·'}</span><span>${esc(it.label)}</span></a>`;
  }).join('')}</div>`;
}

/* ───────────── 网站公告（顶部铃铛弹层：通知 / 时间线） ───────────── */

function sortedAnnouncements() {
  const list = Array.isArray(state.publicSettings.announcements) ? state.publicSettings.announcements : [];
  return list.slice().sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
}

function updateNotifDot() {
  const dot = $('#notifDot');
  if (!dot) return;
  const latest = sortedAnnouncements().reduce((m, a) => Math.max(m, Number(a.createdAt) || 0), 0);
  let seen = 0;
  try { seen = Number(localStorage.getItem('pf_notif_seen') || 0); } catch { /* ignore */ }
  dot.hidden = !(latest > seen);
}

function renderNotif() {
  if (!notifBody) return;
  const list = sortedAnnouncements();
  document.querySelectorAll('.notif-tab').forEach((t) => t.classList.toggle('active', t.dataset.value === state.notifTab));
  if (!list.length) {
    notifBody.innerHTML = '<div class="notif-empty">暂无公告</div>';
    return;
  }
  if (state.notifTab === 'timeline') {
    notifBody.innerHTML = `<div class="notif-timeline">${list.map((a) => `<div class="notif-tl-item">
      <span class="notif-tl-dot"></span>
      <div class="notif-tl-body">
        <div class="notif-tl-title">${esc(a.title || '无标题')}</div>
        <div class="notif-tl-time">${a.createdAt ? fmtTime(a.createdAt) : '—'}</div>
        <div class="notif-tl-content">${esc(a.content || '').replace(/\n/g, '<br>')}</div>
      </div></div>`).join('')}</div>`;
  } else {
    notifBody.innerHTML = `<div class="notif-list">${list.map((a) => `<article class="notif-item">
      <h4>${esc(a.title || '无标题')}</h4>
      <p>${esc(a.content || '').replace(/\n/g, '<br>')}</p>
      <small>${a.createdAt ? fmtTime(a.createdAt) : ''}</small>
    </article>`).join('')}</div>`;
  }
}

function toggleNotif(force) {
  if (!notifPanel) return;
  const open = force === undefined ? notifPanel.hidden : Boolean(force);
  notifPanel.hidden = !open;
  if (!open) return;
  renderNotif();
  try { localStorage.setItem('pf_notif_seen', String(Date.now())); } catch { /* ignore */ }
  const dot = $('#notifDot');
  if (dot) dot.hidden = true;
  api('/api/auth/public').then((pub) => {
    if (pub.ok && notifPanel && !notifPanel.hidden) { state.publicSettings = pub.data; renderNotif(); }
  }).catch(() => {});
}

function renderNav() {
  let groups = '';
  let crumb = '控制台 / 概览';
  if (PAGE === 'user') {
    const tab = state.userTab;
    groups = sidebarGroup('概览', [
      { key: 'overview', label: '概览', icon: '◈', action: 'utab', value: 'overview' },
      { key: 'checkin', label: '每日签到', icon: '✓', action: 'utab', value: 'checkin' },
      { key: 'analytics', label: '调用统计', icon: '▤', action: 'utab', value: 'analytics' },
      { key: 'logs', label: '调用日志', icon: '≡', action: 'utab', value: 'logs' },
    ], tab) + sidebarGroup('API 资源', [
      { key: 'keys', label: 'API 密钥', icon: '⚿', action: 'utab', value: 'keys' },
      { key: 'examples', label: '调用示例', icon: '⌘', action: 'utab', value: 'examples' },
      { key: 'cache', label: '缓存管理', icon: '◌', action: 'utab', value: 'cache' },
      { key: 'downloads', label: '下载任务', icon: '⇩', action: 'utab', value: 'downloads' },
      { key: 'batchjobs', label: '批量任务', icon: '▥', action: 'utab', value: 'batchjobs' },
      { key: 'shares', label: '分享管理', icon: '⤴', action: 'utab', value: 'shares' },
    ], tab) + sidebarGroup('运营', [
      { key: 'billing', label: '套餐与积分', icon: '▣', action: 'utab', value: 'billing' },
      { key: 'recharge', label: '充值中心', icon: '¥', action: 'utab', value: 'recharge' },
      { key: 'affiliate', label: '分销返佣', icon: '◇', action: 'utab', value: 'affiliate' },
      { key: 'transfer', label: '积分转赠', icon: '⇄', action: 'utab', value: 'transfer' },
      { key: 'webhooks', label: 'Webhook', icon: '↗', action: 'utab', value: 'webhooks' },
      { key: 'tasks', label: '定时任务', icon: '◷', action: 'utab', value: 'tasks' },
    ], tab) + sidebarGroup('账户', [
      { key: 'reports', label: '用量报表', icon: '▦', action: 'utab', value: 'reports' },
      { key: 'security', label: '登录安全', icon: '◉', action: 'utab', value: 'security' },
      { key: 'extauth', label: '外部登录授权', icon: '⧉', action: 'utab', value: 'extauth' },
      { key: 'profile', label: '个人资料与安全', icon: '◎', action: 'utab', value: 'profile' },
      { key: 'home', label: '返回前台', icon: '←', href: '/' },
      ...(state.user?.role === 'admin' ? [{ key: 'admin', label: '管理后台', icon: '⚙', href: '/admin' }] : []),
    ], tab);
    crumb = '控制台 / 用户中心 / ' + ({ overview: '概览', checkin: '每日签到', analytics: '调用统计', keys: 'API 密钥', examples: '调用示例', logs: '调用日志', billing: '套餐与积分', webhooks: 'Webhook', tasks: '定时任务', cache: '缓存管理', downloads: '下载任务', batchjobs: '批量任务', shares: '分享管理', recharge: '充值中心', affiliate: '分销返佣', transfer: '积分转赠', reports: '用量报表', security: '登录安全', extauth: '外部登录授权', profile: '个人资料' }[tab] || '概览');
  } else if (PAGE === 'admin') {
    const tab = state.adminTab;
    groups = sidebarGroup('管理', [
      { key: 'overview', label: '概览', icon: '◈', action: 'atab', value: 'overview' },
      { key: 'analytics', label: '全站统计', icon: '▤', action: 'atab', value: 'analytics' },
      { key: 'logs', label: '全站日志', icon: '≡', action: 'atab', value: 'logs' },
    ], tab) + sidebarGroup('运营', [
      { key: 'users', label: '用户与积分', icon: '♙', action: 'atab', value: 'users' },
      { key: 'groups', label: '用户组与折扣', icon: '◈', action: 'atab', value: 'groups' },
      { key: 'invites', label: '兑换码与套餐', icon: '✉', action: 'atab', value: 'invites' },
      { key: 'campaigns', label: '限时活动', icon: '✦', action: 'atab', value: 'campaigns' },
      { key: 'orders', label: '充值订单', icon: '¥', action: 'atab', value: 'orders' },
      { key: 'affiliate', label: '分销返佣', icon: '◇', action: 'atab', value: 'affiliate' },
      { key: 'reports', label: '报表订阅', icon: '▦', action: 'atab', value: 'reports' },
      { key: 'deliveries', label: 'Webhook 投递', icon: '↗', action: 'atab', value: 'deliveries' },
      { key: 'batch', label: '批量任务', icon: '▥', action: 'atab', value: 'batch' },
      { key: 'settings', label: '全局设置', icon: '⚙', action: 'atab', value: 'settings' },
    ], tab) + sidebarGroup('系统', [
      { key: 'health', label: '直链巡检', icon: '✚', action: 'atab', value: 'health' },
      { key: 'loginalerts', label: '登录告警', icon: '⚑', action: 'atab', value: 'loginalerts' },
      { key: 'extapps', label: '外部应用', icon: '⧉', action: 'atab', value: 'extapps' },
      { key: 'system', label: '系统维护', icon: '⟳', action: 'atab', value: 'system' },
    ], tab) + sidebarGroup('导航', [
      { key: 'home', label: '返回前台', icon: '←', href: '/' },
      { key: 'user', label: '用户中心', icon: '◎', href: '/user' },
    ], tab);
    crumb = '控制台 / 管理后台 / ' + ({ overview: '概览', analytics: '全站统计', users: '用户与积分', groups: '用户组与折扣', invites: '兑换码与套餐', campaigns: '限时活动', orders: '充值订单', affiliate: '分销返佣', reports: '报表订阅', deliveries: 'Webhook 投递', batch: '批量任务', health: '直链巡检', loginalerts: '登录告警', extapps: '外部应用', settings: '全局设置', logs: '全站日志', system: '系统维护' }[tab] || '概览');
  } else {
    groups = sidebarGroup('平台', [
      { key: 'home', label: '前台体验', icon: '◈', href: '/#/home' },
      { key: 'rankings', label: '调用排行榜', icon: '♛', href: '/#/rankings' },
      { key: 'prices', label: '实时价格', icon: '¥', href: '/#/prices' },
      { key: 'docs', label: 'API 文档', icon: '⌘', href: '/#/docs' },
      { key: 'tutorials', label: '使用教程', icon: '▤', href: '/#/tutorials' },
    ], state.route) + sidebarGroup('控制台', [
      { key: 'extauth', label: '外部登录授权', icon: '⧉', href: '/user?tab=extauth' },
      { key: 'user', label: '用户中心', icon: '◎', href: '/user' },
      ...(state.user?.role === 'admin' ? [{ key: 'admin', label: '管理后台', icon: '⚙', href: '/admin' }] : []),
    ], state.route);
    crumb = '控制台 / ' + ({ home: '概览', rankings: '调用排行榜', prices: '实时价格', docs: 'API 文档', tutorials: '使用教程' }[state.route] || '概览');
  }
  navEl.innerHTML = groups;
  if (breadcrumbEl) breadcrumbEl.textContent = crumb;
  updateNotifDot();
  const langBtn = $('#langBtn');
  if (langBtn) langBtn.textContent = { 'zh-CN': '简', 'zh-TW': '繁', en: 'EN' }[getLang()] || '简';
  authArea.innerHTML = state.user
    ? `<span class="chip ${state.user.role === 'admin' ? 'builtin' : ''}">${esc(state.user.username)}${state.user.role === 'admin' ? ' · 管理员' : ''} · ${fmtNum(state.user.credits)} 积分</span>
       <button type="button" class="btn btn-soft btn-sm" data-action="logout">退出</button>`
    : `<button type="button" class="btn btn-primary btn-sm" data-action="open-auth">登录 / 注册</button>`;
  applyI18n(navEl, getLang(), true);
  if (breadcrumbEl) applyI18n(breadcrumbEl, getLang(), true);
  applyI18n(authArea, getLang(), true);
}

async function refreshState() {
  const auth = await api('/api/auth/me');
  state.user = auth.ok ? auth.data.user : null;
  const pub = await api('/api/auth/public');
  state.publicSettings = pub.ok ? pub.data : {};
  if (pub.ok && Number.isFinite(Number(pub.data.uptimeSeconds))) {
    state.uptimeBaseSec = Number(pub.data.uptimeSeconds);
    state.uptimeStartedAt = Date.now();
    updateServiceUptime();
  }
  if (state.user) {
    const us = await api('/api/user/state');
    if (us.ok) state.userState = us.data;
  } else {
    state.userState = null;
  }
  if (state.user?.role === 'admin') {
    const adm = await api('/admin/api/state');
    if (adm.ok) state.adminState = adm.data;
  } else {
    state.adminState = null;
  }
  syncRoute();
  renderNav();
  renderView();
  void loadExtras();
}

let loadExtrasSeq = 0;
async function loadExtras() {
  // 竞态保护：仅允许最新一次 loadExtras 落库并重绘，避免旧请求后完成覆盖新数据（如确认授权后的记录刷新）
  const seq = ++loadExtrasSeq;
  const h = await api('/health').catch(() => null);
  if (h?.ok) { state.health = h.data; updateServiceUptime(); }
  if (state.user && (PAGE === 'user' || PAGE === 'admin')) {
    const specs = PAGE === 'admin'
      ? [
          ['/admin/api/analytics', 'analytics'], ['/admin/api/invites', 'invites'], ['/admin/api/system', 'system'],
          ['/admin/api/system/update-sources', 'update-sources'], ['/admin/api/security/illegal-paths', 'illegal-paths'],
          ['/admin/api/realtime', 'realtime'], ['/api/user/billing', 'billing'], ['/api/user/cache', 'cache'],
          ['/admin/api/campaigns', 'campaigns'], ['/admin/api/affiliate', 'affiliate'], ['/admin/api/orders', 'orders'],
          ['/admin/api/payments/config', 'paymentsConfig'], ['/admin/api/webhook-deliveries', 'webhook-deliveries'],
          ['/admin/api/reports', 'reports'], ['/admin/api/ops/health', 'opsHealth'],
          ['/admin/api/ops/login-alerts', 'login-alerts'], ['/admin/api/transfers', 'transfers'],
          ['/admin/api/batch/jobs', 'adminJobs'],
          ['/admin/api/external-auth', 'extapps'],
        ]
      : [
          ['/api/user/analytics', 'analytics'], ['/api/user/billing', 'billing'], ['/api/user/credits', 'credits'],
          ['/api/user/webhooks', 'webhooks'], ['/api/user/tasks', 'tasks'], ['/api/user/cache', 'cache'],
          ['/api/user/proxy-tasks', 'proxy-tasks'], ['/api/user/checkin', 'checkin'],
          ['/api/user/affiliate', 'affiliate'], ['/api/user/transfers', 'transfers'],
          ['/api/user/recharges', 'recharges'], ['/api/user/reports/pref', 'pref'],
          ['/api/user/security/login-alerts', 'login-alerts'], ['/api/user/webhook-deliveries', 'webhook-deliveries'],
          ['/api/user/sessions', 'sessions'],
          ['/api/user/webhook-events', 'webhook-events'], ['/api/user/shares', 'shares'],
          ['/api/user/batch/jobs', 'jobs'],
          ['/api/user/external-auth/grants', 'extauth'],
        ];
    const paths = specs.map(([p]) => p);
    const results = await Promise.all(paths.map((p) => api(p).catch(() => null)));
    for (let i = 0; i < specs.length; i++) {
      if (results[i]?.ok) state.userExtras[specs[i][1]] = results[i].data;
    }
  }
  if (seq !== loadExtrasSeq) return; // 已有更新的加载，放弃本次旧结果
  renderView();
}

/* ───────────── 新模块渲染辅助 ───────────── */

const ORDER_STATUS_LABEL = { pending: '待支付', paid: '已支付', cancelled: '已取消', canceled: '已取消', expired: '已过期' };
const DELIVERY_STATUS_LABEL = { success: '推送成功', pending: '重试中', failed: '推送失败', insufficient_credits: '积分不足' };
const JOB_STATUS_LABEL = { queued: '排队中', running: '解析中', done: '已完成', failed: '失败' };
const CAMPAIGN_STATE_LABEL = { active: '进行中', upcoming: '未开始', expired: '已结束', disabled: '已停用' };
const HEALTH_STATUS_LABEL = { healthy: '健康', degraded: '降级', down: '不可用', unknown: '未知' };
const ALERT_STATUS_LABEL = { active: '待处理', frozen: '已冻结', expired: '已失效', ignored: '已忽略' };
const EXTREQ_STATUS_LABEL = { pending: '待确认', authorized: '已确认待换取', consumed: '已换取凭据', denied: '已拒绝', expired: '已过期' };

function campaignScopeText(c) {
  const apis = Array.isArray(c.apiIds) ? c.apiIds : [];
  const platforms = Array.isArray(c.platforms) ? c.platforms : [];
  const sources = Array.isArray(c.sources) ? c.sources : [];
  if (c.type === 'bonus') return sources.length ? `积分来源：${sources.join('、')}` : '全部正向积分来源';
  if (!apis.length && !platforms.length) return '全部接口 / 平台';
  const parts = [];
  if (apis.length) parts.push(`接口：${apis.join('、')}`);
  if (platforms.length) parts.push(`平台：${platforms.join('、')}`);
  return parts.join('；');
}

function campaignPeriodText(c) {
  if (!c.startsAt && !c.endsAt) return '长期有效';
  const f = (ts) => (ts ? fmtTime(ts).replace(/:\d{2}$/, '') : '');
  if (c.startsAt && c.endsAt) return `${f(c.startsAt)} ~ ${f(c.endsAt)}`;
  return c.startsAt ? `${f(c.startsAt)} 起` : `至 ${f(c.endsAt)}`;
}

function sampleFromSchema(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 4) return {};
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  const t = Array.isArray(schema.type) ? schema.type.find((x) => x !== 'null') : schema.type;
  if (t === 'object' || schema.properties) {
    const out = {};
    for (const [k, v] of Object.entries(schema.properties || {})) out[k] = sampleFromSchema(v, depth + 1);
    return out;
  }
  if (t === 'array') return [sampleFromSchema(schema.items || {}, depth + 1)];
  if (t === 'boolean') return false;
  if (t === 'integer' || t === 'number') return schema.minimum ?? 0;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  return '';
}

async function loadReport() {
  const r = await api(`/api/user/reports?period=${encodeURIComponent(state.reportPeriod || 'monthly')}`);
  if (r.ok) state.reportData = r.data;
  else toast(r.message || '加载报表失败', true);
  if (state.userTab === 'reports') renderView();
}

/* ───────────── 前台体验页（截图同款解析面板） ───────────── */

/** 前端在线播放器：浏览器直连 CDN，流量不经过本站服务器 */
function playerHtml(d) {
  if (!d || !d.videoUrl) return '';
  const text = String(state.parseInput || '');
  const bv = d.platform === 'blbl' ? (/(BV[0-9A-Za-z]{10})/.exec(text)?.[1] || /(BV[0-9A-Za-z]{10})/.exec(d.title || '')?.[1] || '') : '';
  if (bv) {
    const src = `https://player.bilibili.com/player.html?bvid=${bv}&page=1&high_quality=1&danmaku=0&autoplay=0`;
    return `<div class="player-shell">
      <div class="player-bar"><div><strong>在线观看</strong><span class="player-hint">B 站官方嵌入播放器 · 浏览器直连 B 站，不经过本站服务器</span></div>
        <div class="player-actions"><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(d.videoUrl)}">复制直链</button>
        <a class="btn btn-soft btn-sm" href="${esc(d.videoUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">打开直链</a></div></div>
      <div class="player-frame"><iframe src="${esc(src)}" title="Bilibili Player" loading="lazy" allowfullscreen referrerpolicy="no-referrer" allow="autoplay; fullscreen; picture-in-picture"></iframe></div>
      <p class="player-note">CDN 直链带 Referer 校验，页面内无法直接下载；需要离线保存文件请接入客户端按 API 返回的 downloadHeaders 下载。</p>
    </div>`;
  }
  return `<div class="player-shell">
    <div class="player-bar"><div><strong>在线观看</strong><span class="player-hint">浏览器直连 CDN 播放，不经过本站服务器</span></div>
      <div class="player-actions"><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(d.videoUrl)}">复制地址</button>
      <a class="btn btn-soft btn-sm" href="${esc(d.videoUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">新窗口打开</a>
      <a class="btn btn-soft btn-sm" href="${esc(d.videoUrl)}" download referrerpolicy="no-referrer">下载视频</a></div></div>
    <div class="player-frame"><video id="pfPlayer" class="video-player" controls playsinline preload="metadata" referrerpolicy="no-referrer" src="${esc(d.videoUrl)}"></video></div>
    <p class="player-note" id="playerNote" hidden>当前平台 CDN 限制了跨源直接播放（常见于防盗链），可点击「新窗口打开」或「下载视频」，也可以复制地址到本地播放器打开。</p>
  </div>`;
}

function wirePlayer() {
  const v = $('#pfPlayer');
  if (!v) return;
  const showNote = () => { const n = $('#playerNote'); if (n) n.hidden = false; };
  v.addEventListener('error', showNote, { once: true });
  if (v.error) showNote();
}

function proxyDownloadLink(url, platform = '') {
  if (!url || !state.user || state.publicSettings?.pricing?.proxyEnabled === false) return '';
  const rate = state.publicSettings?.pricing?.proxyCreditPerMB ?? 1;
  const directRate = state.publicSettings?.pricing?.directCreditPerMB ?? 0.1;
  return `<button type="button" class="btn btn-soft btn-sm" data-action="proxy-info" data-url="${esc(url)}" data-platform="${esc(platform || '')}" title="浏览器直接向 CDN 发起下载请求，不消耗本站服务器流量；按文件大小收取 ${fmtNum(directRate)} 积分/MB 服务费">浏览器直连下载（${fmtNum(directRate)} 积分/MB）</button>
    <button type="button" class="btn btn-soft btn-sm" data-action="proxy-info" data-url="${esc(url)}" data-platform="${esc(platform || '')}" title="原有代理下载保留：服务器中转，按实际传输流量实时扣费，不预扣、不多扣">代理下载（${fmtNum(rate)} 积分/MB）</button>`;
}

function renderProxyProgress() {
  const t = state.proxyTask;
  if (!t) return '';
  const pct = t.total > 0 ? Math.min(100, Math.round((t.received / t.total) * 1000) / 10) : 0;
  const isDirect = t.mode === 'direct';
  const rate = Number(state.publicSettings?.pricing?.proxyCreditPerMB ?? 1) || 1;
  const used = isDirect
    ? Number(t.chargedFee ?? t.estimatedCost ?? 0)
    : roundCredits(((t.chargedBytes ?? t.received) / 1048576) * rate * (t.threadMultiplier || 1));
  const statusText = ({
    done: '下载完成', error: '下载失败', canceled: '已取消', open: '直连已开通',
  }[t.status]) || (isDirect ? '浏览器直连中' : '实时下载中');
  const fallback = isDirect && t.status === 'open';
  return `<div class="proxy-progress" id="proxyProgress">
    <div class="proxy-progress-head"><strong>${esc(t.filename || '代理下载')}</strong><span class="tag ${t.status === 'done' ? 'ok' : t.status === 'error' ? 'off' : ''}">${statusText}</span></div>
    <div class="proxy-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>
    <div class="proxy-progress-meta">
      <span>${pct}% · ${fmtNum(Math.round(t.received / 1024) / 1024)} / ${fmtNum(Math.round((t.total || 0) / 1024) / 1024)} MB</span>
      <span>${isDirect ? `服务费 <strong>${fmtNum(used)}</strong> 积分（已按文件大小预扣）` : `已消耗积分 <strong>${fmtNum(used)}</strong> · 预计 ${fmtNum(t.estimatedCost || 0)}`}</span>
    </div>
    ${fallback ? '<div class="warn-box" style="margin:10px 0;font-size:12px">浏览器受跨域或防盗链限制无法直接保存文件：请点击「在新窗口打开直链」后右键另存，或改用原有代理下载。</div>' : ''}
    <div class="btn-row">
      ${t.status === 'downloading' ? '<button type="button" class="btn btn-soft btn-sm" data-action="proxy-cancel">取消下载</button>' : ''}
      ${fallback && t.url ? `<a class="btn btn-primary btn-sm" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">在新窗口打开直链</a>` : ''}
      ${fallback && t.rawUrl ? `<button type="button" class="btn btn-soft btn-sm" data-action="proxy-info" data-url="${esc(t.rawUrl)}" data-platform="${esc(t.platform || '')}">改用代理下载</button>` : ''}
      <button type="button" class="btn btn-soft btn-sm" data-action="proxy-dismiss">关闭</button>
    </div>
  </div>`;
}

function updateProxyProgress() {
  const slot = $('#proxyProgressSlot');
  if (slot) slot.innerHTML = renderProxyProgress();
}

let proxyAbort = null;
function closeProxyConfirm() {
  const box = $('#proxyBackdrop');
  if (box) box.remove();
}

const PROXY_THREAD_MULTIPLIER = { 1: 1, 2: 1.02, 3: 1.03, 4: 1.04, 5: 1.05, 6: 1.06, 7: 1.07, 8: 1.08, 9: 1.09, 10: 1.1 };

function openProxyConfirm(info) {
  state.proxyInfo = info;
  closeProxyConfirm();
  const maxThreads = Math.min(10, Math.max(1, Number(info.maxThreads) || 1));
  const options = Array.from({ length: maxThreads }, (_, i) => {
    const n = i + 1;
    return `<option value="${n}" ${n === info.threads ? 'selected' : ''}>${n} 线程${n > 1 ? `（×${PROXY_THREAD_MULTIPLIER[n]} 积分）` : ''}</option>`;
  }).join('');
  const box = document.createElement('div');
  box.id = 'proxyBackdrop';
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="proxyTitle">
    <div class="modal-head"><h3 id="proxyTitle">准备下载</h3>
      <button type="button" class="icon-btn" data-action="proxy-close" aria-label="关闭">✕</button></div>
    <table class="kv-table"><tbody>
      <tr><td>文件名</td><td class="mono">${esc(info.filename)}</td></tr>
      <tr><td>文件大小</td><td>${fmtNum(info.sizeMb)} MB（${fmtNum(info.sizeBytes)} 字节）</td></tr>
      <tr><td>浏览器直连</td><td>${info.directSupported === false ? '<span class="tag off">防盗链受限，将自动切换代理下载</span>' : '<span class="tag ok">可用</span>'}</td></tr>
      <tr><td>浏览器直连服务费</td><td>${info.directSupported === false ? '不可用（防盗链校验）' : `${fmtNum(info.directEstimatedCost ?? 0)} 积分（${fmtNum(info.directRate ?? 0.1)} 积分/MB，按文件大小预扣）`}</td></tr>
      <tr><td>代理并发线程</td><td><select class="input" id="proxyThreads" style="width:170px;padding:4px 6px">${options}</select></td></tr>
      <tr><td>代理预计消耗</td><td>${fmtNum(info.estimatedCost)} 积分${info.threadMultiplier > 1 ? `（含 ${info.threadMultiplier} 倍多线程系数）` : ''}</td></tr>
      <tr><td>当前余额</td><td>${fmtNum(info.creditsRemaining)} 积分</td></tr>
    </tbody></table>
    <p class="card-sub" style="margin:12px 0">${info.directSupported === false ? '检测到该平台直链有防盗链校验，浏览器直接下载会被拒绝，将自动改用原有代理下载（服务器中转，按实际传输流量计费）。' : '浏览器直连：由你的浏览器直接向 CDN 发起下载请求，不消耗本站服务器流量，按文件大小预收服务费；部分平台有防盗链或跨域限制，受限时请使用原有代理下载。代理下载：服务器中转，按实际传输流量实时扣费，不预扣、不多扣，失败只扣已消耗。'}</p>
    <div class="btn-row">${info.directSupported === false
      ? '<button type="button" class="btn btn-primary" data-action="proxy-start">代理下载（推荐）</button>'
      : '<button type="button" class="btn btn-primary" data-action="direct-start">浏览器直连下载</button><button type="button" class="btn btn-soft" data-action="proxy-start">代理下载</button>'}
      <button type="button" class="btn btn-soft" data-action="proxy-close">取消</button></div>
  </div>`;
  document.body.appendChild(box);
  box.addEventListener('click', (e) => { if (e.target === box) closeProxyConfirm(); });
  $('#proxyThreads')?.addEventListener('change', async (e) => {
    const raw = state.proxyRaw || {};
    const r = await api(`/api/user/proxy-download/info?url=${encodeURIComponent(raw.url || '')}&platform=${encodeURIComponent(raw.platform || '')}&threads=${Number(e.target.value) || 1}`);
    if (r.ok) openProxyConfirm(r.data);
  });
  applyI18n(box, getLang());
}

function openPlanModal(userId, username) {
  const bill = state.userExtras?.billing || {};
  const plans = (bill.allPlans || bill.plans || state.publicSettings?.plans || []).filter((p) => p.enabled !== false);
  const freeCredits = plans.find((p) => p.id === 'free')?.credits ?? state.adminState?.settings?.freePlanCredits ?? 500;
  const opts = plans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ¥${fmtNum(p.price ?? 0)} · ${fmtNum(p.creditsPerMonth ?? p.credits ?? 0)} 积分/月</option>`).join('');
  const box = document.createElement('div');
  box.id = 'planBackdrop';
  box.className = 'modal-backdrop';
  box.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="planTitle">
    <div class="modal-head"><h3 id="planTitle">为 ${esc(username)} 开通套餐</h3>
      <button type="button" class="icon-btn" data-action="close-plan" aria-label="关闭">✕</button></div>
    <div class="field"><label>套餐（默认免费套餐 ${fmtNum(freeCredits)} 积分，可在套餐配置修改）</label><select class="input" id="planId">${opts}</select></div>
    <div class="field"><label>持续月数（1-120，免费套餐永久有效）</label><input class="input" id="planMonths" type="number" min="1" max="120" value="1" /></div>
    <p class="card-sub" style="margin:10px 0">每月月初自动重置套餐积分（有效期 30 天，0=永久），即时生效；历史积分按 90 天有效期继续扣减。</p>
    <div class="btn-row"><button type="button" class="btn btn-primary" data-action="save-plan" data-value="${esc(userId)}">确认开通</button>
      <button type="button" class="btn btn-soft" data-action="close-plan">取消</button></div>
  </div>`;
  document.body.appendChild(box);
  box.addEventListener('click', (e) => { if (e.target === box) box.remove(); });
  applyI18n(box, getLang());
}

const PROXY_CHUNK = 2 * 1024 * 1024; // 2MB 分片：抗高丢包 TCP，按片确认后扣费

async function startProxyDownload(info) {
  closeProxyConfirm();
  proxyAbort = new AbortController();
  const total = info.sizeBytes || 0;
  state.proxyTask = {
    filename: info.filename, total, received: 0, chargedBytes: 0,
    estimatedCost: info.estimatedCost || 0, threadMultiplier: info.threadMultiplier || 1,
    status: 'downloading',
  };
  updateProxyProgress();

  const fetchOnce = async (start, end, onChunk) => {
    const res = await fetch(info.downloadUrl, {
      credentials: 'same-origin', cache: 'no-store', signal: proxyAbort.signal,
      headers: { Range: `bytes=${start}-${end}` },
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j.message || `HTTP ${res.status}`);
    }
    if (res.body?.getReader) {
      const reader = res.body.getReader();
      const parts = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        size += value.length;
        if (onChunk) onChunk(value.length);
      }
      const merged = new Uint8Array(size);
      let off = 0;
      for (const p of parts) { merged.set(p, off); off += p.length; }
      return { status: res.status, bytes: merged };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (onChunk) onChunk(bytes.length);
    return { status: res.status, bytes };
  };
  const fetchWithRetry = async (start, end, onChunk) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await fetchOnce(start, end, onChunk); }
      catch (e) {
        if (e?.name === 'AbortError' || attempt === 2) throw e;
        await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
      }
    }
  };
  const commit = (deltaBytes) => {
    if (!state.proxyTask) return;
    state.proxyTask.received = Math.min(state.proxyTask.total || Infinity, state.proxyTask.received + deltaBytes);
    // 与后端每 256KB 增量扣费对齐，避免前端预估超前
    state.proxyTask.chargedBytes = Math.floor(state.proxyTask.received / (256 * 1024)) * (256 * 1024);
    updateProxyProgress();
  };

  try {
    const chunks = [];
    let ranged = false;
    if (total > 0) {
      const ranges = [];
      for (let start = 0; start < total; start += PROXY_CHUNK) {
        ranges.push({ start, end: Math.min(start + PROXY_CHUNK - 1, total - 1) });
      }
      const first = await fetchWithRetry(ranges[0].start, ranges[0].end, commit);
      if (first.status === 206) {
        ranged = true;
        const results = new Array(ranges.length);
        results[0] = first.bytes;
        let cursor = 1;
        const workerCount = Math.min(Math.max(1, Number(info.threads) || 1), ranges.length);
        const worker = async () => {
          for (;;) {
            const idx = cursor++;
            if (idx >= ranges.length) break;
            const part = await fetchWithRetry(ranges[idx].start, ranges[idx].end, commit);
            results[idx] = part.bytes;
          }
        };
        await Promise.all(Array.from({ length: workerCount }, worker));
        chunks.push(...results);
      }
    }
    if (!ranged) {
      chunks.length = 0;
      state.proxyTask.received = 0;
      state.proxyTask.chargedBytes = 0;
      const res = await fetch(info.downloadUrl, { credentials: 'same-origin', cache: 'no-store', signal: proxyAbort.signal });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.message || `HTTP ${res.status}`);
      }
      if (res.body?.getReader) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          commit(value.length);
        }
      } else {
        const buf = new Uint8Array(await res.arrayBuffer());
        chunks.push(buf);
        commit(buf.length);
      }
    }
    if (!state.proxyTask || state.proxyTask.status === 'canceled') return;
    const blob = new Blob(chunks, { type: info.contentType || 'application/octet-stream' });
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = info.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
    state.proxyTask.status = 'done';
    updateProxyProgress();
    const auth = await api('/api/auth/me');
    if (auth.ok) { state.user = auth.data.user; renderNav(); }
  } catch (e) {
    if (state.proxyTask) {
      state.proxyTask.status = e?.name === 'AbortError' ? 'canceled' : 'error';
      updateProxyProgress();
    }
    if (e?.name !== 'AbortError') toast(e?.message || '代理下载失败', true);
  } finally {
    proxyAbort = null;
  }
}

/** 浏览器直连下载：服务端仅校验直链并按文件大小收服务费，文件由浏览器直连 CDN，不经过本站流量；
 *  防盗链直链（Referer 校验）无法由浏览器伪造请求头，自动改用原有代理下载完成。 */
async function startDirectDownload(info) {
  if (!info) return;
  const switchProxy = (msg = '该平台直链有防盗链限制，已自动切换为代理下载') => {
    closeProxyConfirm();
    state.proxyTask = null;
    updateProxyProgress();
    toast(msg);
    return startProxyDownload(state.proxyInfo || info);
  };
  if (info.directSupported === false) return switchProxy();
  closeProxyConfirm();
  const raw = state.proxyRaw || {};
  state.proxyTask = {
    mode: 'direct', filename: info.filename, total: info.sizeBytes || 0, received: 0,
    estimatedCost: info.directEstimatedCost ?? 0, status: 'downloading',
    rawUrl: raw.url || '', platform: raw.platform || '',
  };
  updateProxyProgress();
  let r;
  try {
    r = await api('/api/user/proxy-download/direct', {
      method: 'POST', body: { url: raw.url || '', platform: raw.platform || '' },
    });
  } catch (e) {
    if (state.proxyTask) { state.proxyTask.status = 'error'; updateProxyProgress(); }
    toast(e?.message || '浏览器直连下载失败', true);
    return;
  }
  if (!r.ok) {
    if (r.code === 42204) return switchProxy();
    if (state.proxyTask) { state.proxyTask.status = 'error'; updateProxyProgress(); }
    toast(r.message || '浏览器直连下载失败', true);
    return;
  }
  proxyAbort = new AbortController();
  try {
    const d = r.data || {};
    state.proxyTask.filename = d.filename || info.filename;
    state.proxyTask.total = d.sizeBytes || info.sizeBytes || 0;
    state.proxyTask.chargedFee = Number(d.charged ?? 0);
    state.proxyTask.url = d.url || '';
    state.proxyTask.rawUrl = raw.url || '';
    state.proxyTask.platform = raw.platform || '';
    if (state.user && typeof d.creditsRemaining === 'number') state.user.credits = d.creditsRemaining;
    renderNav();
    updateProxyProgress();
    if (d.canFetch !== false && d.url) {
      try {
        const res = await fetch(d.url, {
          mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: proxyAbort.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const chunks = [];
        let received = 0;
        if (res.body?.getReader) {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.length;
            if (state.proxyTask) { state.proxyTask.received = received; updateProxyProgress(); }
          }
        } else {
          const buf = new Uint8Array(await res.arrayBuffer());
          chunks.push(buf);
          received = buf.length;
        }
        if (!state.proxyTask || state.proxyTask.status === 'canceled') return;
        const blob = new Blob(chunks, { type: d.contentType || 'application/octet-stream' });
        const objUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objUrl;
        a.download = d.filename || state.proxyTask.filename || 'download';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
        state.proxyTask.received = received;
        state.proxyTask.status = 'done';
        updateProxyProgress();
        return;
      } catch (e) {
        if (e?.name === 'AbortError') throw e;
        // 跨域导致浏览器无法读取文件：保留直链打开/代理下载兜底
      }
    }
    if (!state.proxyTask || state.proxyTask.status === 'canceled') return;
    state.proxyTask.status = 'open';
    updateProxyProgress();
    toast('浏览器直连已开通，请在新窗口打开直链另存，或改用原有代理下载');
  } catch (e) {
    if (state.proxyTask) {
      state.proxyTask.status = e?.name === 'AbortError' ? 'canceled' : 'error';
      updateProxyProgress();
    }
    if (e?.name !== 'AbortError') toast(e?.message || '浏览器直连下载失败', true);
  } finally {
    proxyAbort = null;
  }
}

function renderParseResult(r) {
  if (!r) return '';
  if (!r.ok) {
    return `<div class="card result warn-box">解析失败（${esc(r.code)}）：${esc(r.message)}</div>`;
  }
  const d = r.data || {};
  const rows = [];
  if (d.source) rows.push(['引擎', d.source === 'builtin' ? '内置引擎' : '本地扩展解析器']);
  if (d.platformName) rows.push(['平台', d.platformName]);
  if (d.type) rows.push(['类型', d.type]);
  if (d.author) rows.push(['作者', d.author]);
  if (d.duration) rows.push(['时长', `${d.duration} 秒`]);
  if (d.videoSizeMb != null) rows.push(['视频大小', `${d.videoSizeMb} MB`]);
  else if (d.sizeText) rows.push(['视频大小', d.sizeText]);
  if (d.publishTime) rows.push(['发布时间', d.publishTime]);
  if (d.description) rows.push(['简介', d.description]);
  if (typeof r.meta?.creditsCost === 'number' && r.meta.creditsCost > 0) rows.push(['本次消耗（现价）', `${fmtNum(r.meta.creditsCost)} 积分`]);
  if (r.meta?.pricing) {
    rows.push(['缓存命中', r.meta.cached ? `是（按实时价 ${r.meta.pricing.cacheFactor * 100}% 计费）` : '否']);
    rows.push(['原价消耗', `${fmtNum(r.meta.pricing.originalCost)} 积分`]);
    rows.push(['折后实时价', `${fmtNum(r.meta.pricing.listedCost)} 积分${r.meta.pricing.discount < 1 ? `（${fmtDiscount(r.meta.pricing.discount)}，${r.meta.pricing.discountSource === 'group' ? '用户组' : '全局活动'}）` : ''}`]);
    rows.push(['用户组', r.meta.pricing.groupName || '默认用户组']);
  }
  if (typeof r.meta?.creditsRemaining === 'number') rows.push(['剩余积分', `${fmtNum(r.meta.creditsRemaining)} 积分`]);
  return `<div class="card result">
    <div class="section-head"><div><h2 class="card-title">解析结果</h2><p class="card-sub">耗时 ${r.meta?.elapsedMs ?? 0} ms${typeof r.meta?.creditsCost === 'number' ? ` · 消耗 ${r.meta.creditsCost} 积分` : ''} · 请求 ID ${esc(r.requestId || '')}</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy-json">复制 JSON</button></div>
    <div class="result-head">
      ${d.cover ? `<img class="result-cover" src="${esc(d.cover)}" alt="封面" referrerpolicy="no-referrer" />` : ''}
      <div class="result-info">
        <h3 class="result-title">${esc(d.title || '（无标题）')}</h3>
        <div class="result-meta"><span class="chip builtin">${esc(d.platformName || d.platform || '未知平台')}</span>
          <span>来源：${esc(d.source === 'builtin' ? '内置本地引擎' : '本地扩展解析器')}</span></div>
        <div class="result-desc">${esc(d.description || '')}</div>
      </div>
    </div>
    <table class="kv-table">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
    ${playerHtml(d)}
    ${d.videoUrl ? `<div class="btn-row"><a class="btn btn-primary btn-sm" href="${esc(d.videoUrl)}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">打开视频直链</a>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(d.videoUrl)}">复制视频地址</button>
      ${proxyDownloadLink(d.videoUrl, d.platform)}</div>` : ''}
    ${d.audioUrl ? `<div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(d.audioUrl)}">复制音频地址</button>
      ${proxyDownloadLink(d.audioUrl, d.platform)}</div>` : ''}
    ${Array.isArray(d.images) && d.images.length ? `<div class="gallery">${d.images.slice(0, 24).map((img) => {
      const url = typeof img === 'string' ? img : img?.url || img?.image || '';
      return url ? `<img src="${esc(url)}" alt="图集" loading="lazy" referrerpolicy="no-referrer" />` : '';
    }).join('')}</div>` : ''}
    <div id="proxyProgressSlot">${renderProxyProgress()}</div>
  </div>`;
}

/* ───────────── 实时价格（来自站点设置，首页展示并定时刷新） ───────────── */

/** 平台维度最优折扣：平台专属活动与全局活动取更优，均与用户组折扣不叠加 */
function platformDiscountOf(discounts, name, key, fallback = 1) {
  let best = roundCredits(Math.max(0.0001, Number(fallback) || 1));
  let label = '';
  for (const d of (Array.isArray(discounts) ? discounts : [])) {
    const list = Array.isArray(d.platforms) ? d.platforms : [];
    if (list.length && !list.includes(name) && !list.includes(key)) continue;
    const apiIds = Array.isArray(d.apiIds) ? d.apiIds : [];
    if (apiIds.length && !apiIds.includes('media.parse')) continue;
    const m = roundCredits(Math.max(0.0001, Number(d.multiplier) || 1));
    if (m < best) { best = m; label = d.name || ''; }
  }
  return { multiplier: best, label };
}

function parsePriceInfo() {
  const ps = state.publicSettings || {};
  const pr = ps.pricing || {};
  const baseEntry = pr.apiPrices?.['media.parse'] || {};
  const fallback = roundCredits(Math.max(0, Number(ps.apiCosts?.['media.parse'] ?? ps.creditCostPerCall ?? 1)));
  const original = roundCredits(baseEntry.originalCost ?? fallback);
  const discount = roundCredits(baseEntry.discount ?? 1);
  const base = roundCredits(baseEntry.listedCost ?? original * discount);
  const map = ps.platformCosts || {};
  const overrides = Object.entries(map)
    .filter(([, v]) => Number.isFinite(Number(v)))
    .map(([k, v]) => {
      const orig = roundCredits(Math.max(0, Number(v)));
      const pd = platformDiscountOf(pr.discounts, k, '', discount);
      return [k, orig, roundCredits(orig * pd.multiplier), pd.multiplier];
    })
    .sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0], 'zh-CN'));
  return { base, original, discount, overrides, cacheFactor: pr.cacheCostFactor ?? 0.05, discounts: pr.discounts || [], apiPrices: pr.apiPrices || {} };
}

function priceTag(current, original = null) {
  const cur = fmtNum(current);
  return original !== null && original > current
    ? `<del class="muted" style="margin-right:4px">${fmtNum(original)}</del><strong>${cur}</strong>`
    : `<strong>${cur}</strong>`;
}

function priceStripHtml() {
  const { base, original, discount, overrides, cacheFactor } = parsePriceInfo();
  const items = overrides.slice(0, 8).map(([name, orig, cur]) => `<span class="price-chip">${esc(name)} ${priceTag(cur, orig)}</span>`).join('');
  return `<div class="price-strip" id="priceStrip">
    <span class="price-label">实时价格</span>
    <span class="price-chip base">基础解析 ${priceTag(base, original)} 积分/次${discount < 1 ? `（${fmtDiscount(discount)}）` : ''}</span>
    ${items}
    ${overrides.length > 8 ? `<span class="price-more">等 ${overrides.length} 个平台单独定价</span>` : ''}
    <span class="price-chip">缓存命中 ${cacheFactor * 100}%</span>
    <a class="price-more" href="/#/prices" style="text-decoration:underline">查看全部价格 →</a>
    <span class="price-note">失败不扣费</span>
  </div>`;
}

/* 独立实时价格页：逐项展示每个接口 / 每个平台的当前积分消耗 */
function renderPrices() {
  const ps = state.publicSettings || {};
  const apis = state.adminState?.apis || state.userState?.apis || state.publicSettings?.apis || [];
  const platforms = apis[0]?.platforms || [];
  const map = ps.platformCosts || {};
  const pi = parsePriceInfo();
  const apiCostOf = (id) => pi.apiPrices?.[id]?.listedCost ?? pi.apiPrices?.[id]?.cost ?? 0;
  const apiOriginalOf = (id) => pi.apiPrices?.[id]?.originalCost ?? apiCostOf(id);
  const base = pi.base;
  const whCost = roundCredits(Math.max(0, Number(ps.webhookCostPerDelivery ?? 1) || 0));
  const rows = platforms.map((p) => {
    const own = map[p.name] !== undefined ? map[p.name] : (map[p.key] !== undefined ? map[p.key] : undefined);
    const custom = own !== undefined && Number.isFinite(Number(own));
    const original = custom ? roundCredits(Math.max(0, Number(own))) : pi.original;
    const pd = platformDiscountOf(pi.discounts, p.name, p.key, pi.discount);
    return { ...p, original, discount: pd.multiplier, discountLabel: pd.label, price: roundCredits(original * pd.multiplier), custom };
  }).sort((a, b) => b.price - a.price || a.name.localeCompare(b.name, 'zh-CN'));
  const filter = state.priceFilter || 'all';
  const shown = rows.filter((r) => {
    if (filter === 'custom') return r.custom;
    if (filter === 'builtin') return r.source === '内置引擎';
    if (filter === 'ext') return r.source !== '内置引擎';
    return true;
  });
  const customCount = rows.filter((r) => r.custom).length;
  const tabs = [['all', `全部平台 (${rows.length})`], ['custom', `单独定价 (${customCount})`], ['builtin', '内置引擎'], ['ext', '本地扩展']];
  app.innerHTML = `<div class="section-head"><div><h1>实时价格</h1><p>现价与原价对照展示，精确到 0.0001 积分，每 15 秒自动刷新</p></div>
      <span class="chip builtin">实时同步 · 失败不扣费</span></div>
    ${pi.discounts.length ? `<div class="warn-box" style="margin-bottom:14px">当前生效折扣：${pi.discounts.map((d) => `${esc(d.name || '活动折扣')} ${fmtDiscount(d.multiplier)}${d.platforms?.length ? `（仅 ${esc(d.platforms.join(' / '))}）` : '（全部平台）'}${d.endsAt ? `（至 ${esc(fmtTime(d.endsAt))}）` : ''}`).join('；')}。全局 / 平台折扣与用户组折扣不叠加，自动取更优。</div>` : ''}
    <div class="grid-stats">
      <div class="stat-card"><small>开放接口</small><strong>${apis.length} 个</strong><small>逐接口计费</small></div>
      <div class="stat-card"><small>支持平台</small><strong>${rows.length} 个</strong><small>${customCount} 个单独定价</small></div>
      <div class="stat-card"><small>解析基础价（现价 / 原价）</small><strong>${fmtNum(base)}</strong><small>${pi.discount < 1 ? `原价 ${fmtNum(pi.original)} · ${fmtDiscount(pi.discount)}` : '未单独定价平台适用'}</small></div>
      <div class="stat-card"><small>缓存命中 / Webhook</small><strong>${fmtNum(roundCredits(base * pi.cacheFactor))} / ${fmtNum(whCost)}</strong><small>缓存按实时价 ${pi.cacheFactor * 100}% · 推送成功才扣费</small></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">接口价格</h3><p class="card-sub">现价 / 原价对照；全局折扣与用户组折扣取更优，缓存命中再按 ${pi.cacheFactor * 100}% 计费</p>
      ${apis.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>接口</th><th>路径</th><th>方法</th><th>现价（积分/次）</th><th>原价</th><th>缓存价</th></tr></thead><tbody>
        ${apis.map((a) => `<tr><td><strong>${esc(a.title || a.id)}</strong><br><span class="muted mono" style="font-size:10.5px">${esc(a.id)}</span></td>
          <td class="mono">${esc(a.path)}</td><td class="mono">${esc((a.methods || []).join(' / '))}</td>
          <td><span class="price-chip base">${priceTag(apiCostOf(a.id), apiOriginalOf(a.id))}</span></td>
          <td class="muted">${fmtNum(apiOriginalOf(a.id))}</td>
          <td>${fmtNum(roundCredits(apiCostOf(a.id) * (a.id === 'media.parse' ? pi.cacheFactor : 1)))}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无接口</div>'}
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">平台价格</h3><p class="card-sub">单独定价优先，其余跟随解析基础价 ${fmtNum(base)} 积分/次；浏览器直连 ${fmtNum(ps.pricing?.directCreditPerMB ?? 0.1)} 积分/MB（按文件大小服务费），代理下载 ${fmtNum(ps.pricing?.proxyCreditPerMB ?? 1)} 积分/MB（按实际流量）</p></div>
        <div class="tabs" style="margin:0">${tabs.map(([k, label]) => `<button type="button" class="tab ${filter === k ? 'active' : ''}" data-action="price-filter" data-value="${k}">${label}</button>`).join('')}</div></div>
      ${shown.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>平台</th><th>引擎</th><th>定价方式</th><th>折扣</th><th>现价（积分/次）</th><th>原价</th><th>缓存价</th></tr></thead><tbody>
        ${shown.map((r) => `<tr><td>${esc(r.name)}<br><span class="muted mono" style="font-size:10.5px">${esc(r.key || '')}</span></td>
          <td>${esc(r.source || '—')}</td>
          <td><span class="tag ${r.custom ? 'ok' : ''}">${r.custom ? '单独定价' : '跟随基础价'}</span></td>
          <td>${r.discount < 1 ? `<span class="tag ok">${fmtDiscount(r.discount)}</span>` : '<span class="muted">—</span>'}</td>
          <td><span class="price-chip ${r.custom ? 'base' : ''}">${priceTag(r.price, r.original)}</span></td>
          <td class="muted">${fmtNum(r.original)}</td>
          <td>${fmtNum(roundCredits(r.price * pi.cacheFactor))}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">该筛选下暂无平台</div>'}
    </div>
    <div class="card"><h3 class="card-title">计费规则</h3>
      <ul class="ov-list">
        <li>仅成功请求扣费，解析失败 / 参数错误 / 触发限流均不扣积分</li>
        <li>媒体解析按识别到的平台单独定价；未配置单独价格的平台按「媒体解析」接口基础价 ${base} 积分/次</li>
        <li>Webhook 每条成功推送消耗 ${whCost} 积分（推送失败不扣费，账户积分不足时跳过推送）</li>
        <li>实际价格以本页实时数据为准，接口与平台计费相互独立：解析接口优先按平台定价</li>
      </ul>
    </div>`;
}

function qqGroupsHtml(groups) {
  const list = Array.isArray(groups) ? groups.filter((g) => g && (g.number || g.link)) : [];
  return list.map((g) => `<div class="qq-group-row">
    <strong>${esc(g.name || '官方 QQ 交流群')}</strong>
    ${g.number ? `<code class="mono">${esc(g.number)}</code><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(g.number)}">复制群号</button>` : ''}
    ${g.link ? `<a class="btn btn-primary btn-sm" href="${esc(g.link)}" target="_blank" rel="noopener noreferrer">加入群聊</a>` : ''}
  </div>`).join('');
}

function collectQqDraft() {
  const map = new Map();
  document.querySelectorAll('[data-qq]').forEach((el) => {
    const i = Number(el.dataset.index) || 0;
    if (!map.has(i)) map.set(i, { name: '', number: '', link: '' });
    map.get(i)[el.dataset.qq] = el.value.trim();
  });
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => g);
}

function qqAuthHelpHtml() {
  const groups = state.publicSettings?.qqGroups || [];
  if (!groups.length) return '无法正常登录？请稍后重试或联系管理员协助处理。';
  return `<div style="font-weight:600;margin-bottom:6px">无法正常登录？请加入官方 QQ 交流群获取协助</div>
    ${qqGroupsHtml(groups)}`;
}

function announcementBanner() {
  const text = String(state.publicSettings.announcement || '').trim();
  if (!text) return '';
  return `<div class="notice-bar"><strong>公告</strong><span>${esc(text).replace(/\n/g, '<br>')}</span></div>`;
}

function uptimeCardHtml() {
  const units = [['upYears', '年'], ['upMonths', '月'], ['upDays', '日'], ['upHours', '时'], ['upMinutes', '分'], ['upSeconds', '秒']];
  return `<div class="card uptime-card">
    <div class="section-head" style="margin-bottom:10px"><div><h3 class="card-title">累计运行时间</h3><p class="card-sub">自平台启动以来累计运行，重启不清零</p></div>
      <span class="chip builtin">永久累计</span></div>
    <div class="uptime-grid">${units.map(([id, label]) => `<div class="uptime-cell"><strong id="${id}">0</strong><small>${label}</small></div>`).join('')}</div>
  </div>`;
}

function tickAutoCacheFactor() {
  const el = $('#autoCacheFactor');
  if (!el) return;
  const st = state.adminState?.settings || {};
  const factor = st.cacheCostFactor ?? 0.05;
  const listed = state.publicSettings?.pricing?.apiPrices?.['media.parse']?.listedCost ?? 0;
  const txt = `${fmtNum(factor)}（当前缓存价 ${fmtNum(roundCredits(listed * factor))} 积分/次）`;
  if (el.value !== txt) el.value = txt;
}

function formatCumulativeUptime(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}日 ${h}时 ${m}分 ${s}秒`;
  if (h > 0) return `${h}时 ${m}分 ${s}秒`;
  return `${m}分 ${s}秒`;
}

function updateServiceUptime() {
  const el = document.getElementById('serviceUptime');
  if (!el) return;
  const sec = state.uptimeStartedAt
    ? Math.max(0, state.uptimeBaseSec + Math.floor((Date.now() - state.uptimeStartedAt) / 1000))
    : Math.max(0, Number(state.publicSettings?.uptimeSeconds) || 0);
  const txt = formatCumulativeUptime(sec);
  if (el.textContent !== txt) el.textContent = txt;
}

function tickUptime() {
  if (!state.uptimeStartedAt) return;
  const sec = Math.max(0, state.uptimeBaseSec + Math.floor((Date.now() - state.uptimeStartedAt) / 1000));
  updateServiceUptime();
  const p = {
    upYears: Math.floor(sec / 31104000),
    upMonths: Math.floor((sec % 31104000) / 2592000),
    upDays: Math.floor((sec % 2592000) / 86400),
    upHours: Math.floor((sec % 86400) / 3600),
    upMinutes: Math.floor((sec % 3600) / 60),
    upSeconds: sec % 60,
  };
  for (const [id, v] of Object.entries(p)) {
    const el = document.getElementById(id);
    if (el && el.textContent !== String(v)) el.textContent = String(v);
  }
}

function renderHome() {
  const apis = state.adminState?.apis || state.userState?.apis || state.publicSettings?.apis || [];
  const platforms = apis[0]?.platforms || [];
  const builtin = platforms.filter((p) => p.source === '内置引擎');
  const extended = platforms.filter((p) => p.source !== '内置引擎');
  const shown = state.platformFilter === 'ext' ? extended : builtin;
  const engine = state.adminState?.engines?.local;

  app.innerHTML = `
  <div class="section-head">
    <div><h1>多平台链接解析，一个 API 全覆盖</h1><p>粘贴分享文本即可拿到结构化媒体数据；支持 Node.js / TypeScript / PHP 调用</p></div>
    <span class="chip builtin">内置 8 平台 · 本地</span>
    <span class="chip ext">本地扩展 ${engine?.platforms ?? 42} 平台 · 在线</span>
  </div>

  <div class="hero">
    <div class="parse-panel">
      <label class="field-label" for="parseInput">链接或含链接文本</label>
      <textarea id="parseInput" class="parse-textarea" placeholder="粘贴 B 站 / 抖音 / 小红书 / 快手 / TikTok / X(推特) / Telegram 分享链接...">${esc(state.parseInput)}</textarea>
      ${priceStripHtml()}
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-action="parse" ${state.parsing ? 'disabled' : ''}>${state.parsing ? '解析中…' : '<svg class="parse-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg> 解析'}</button>
        <button type="button" class="btn btn-soft" data-action="clear-input">清空</button>
        ${!state.user ? '<span class="muted" style="font-size:12px;align-self:center">登录后可使用个人额度与 API Key</span>' : ''}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">快速开始</h3>
      <p class="card-sub">三步接入你的业务</p>
      <div class="stat-card" style="margin-bottom:10px"><small>1 · 注册登录并进入用户中心</small><strong style="font-size:14px">创建 API Key</strong></div>
      <div class="stat-card" style="margin-bottom:10px"><small>2 · 在代码请求头携带密钥</small><strong class="mono" style="font-size:12px">Authorization: Bearer apk_…</strong></div>
      <div class="stat-card"><small>3 · POST 分享链接获取 JSON（完整接口地址 = 域名 + 路径）</small><strong class="mono" style="font-size:12px;overflow-wrap:anywhere">POST ${esc(state.exampleBase || PUBLIC_API_BASE)}/api/v1/media/parse</strong></div>
      <div class="btn-row"><a class="btn btn-soft btn-sm" href="/#/tutorials">新人快速上手 →</a>
        <a class="btn btn-soft btn-sm" href="/user?tab=examples">查看调用示例 →</a></div>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="download-tutorials">一键下载全部教程（含示例与插件 · ZIP）</button></div>
      <p class="muted" style="font-size:11px;margin:8px 0 0">联系管理员可按需提高并发与 QPS 限额</p>
      <p class="muted" style="font-size:11px;margin:8px 0 0">包含全部使用教程、多语言代码示例与示例插件，每 IP 每小时限 5 次</p>
    </div>
  </div>

  ${uptimeCardHtml()}

  <div class="card" style="margin-top:18px;border:2px solid var(--accent, var(--brand));position:relative" id="extAuthBanner">
    <div class="section-head">
      <div>
        <h2 class="card-title">⧉ 外部应用登录授权 · 让第三方应用用本站账号登录</h2>
        <p class="card-sub">第三方应用（如 chat-deepseek）发起授权 → 你在本站输入验证码确认（类 2FA 二次验证）→ 应用获得绑定你账号的<strong>专用 API Key + 会话 Token</strong>。应用首次授权免费，每日另有免费额度（默认 1 次），可随时吊销。</p>
      </div>
      <span class="chip ok">首次免费</span>
    </div>
    <div class="btn-row">
      ${state.user ? '<a class="btn btn-primary btn-sm" href="/user?tab=extauth">进入授权确认页 →</a>' : '<button type="button" class="btn btn-primary btn-sm" data-action="open-auth">登录后确认授权 →</button>'}
      <a class="btn btn-soft btn-sm" href="/#/docs">开发者接入文档 →</a>
      ${state.user?.role === 'admin' ? '<a class="btn btn-soft btn-sm" href="/admin?tab=extapps">管理外部应用 →</a>' : ''}
    </div>
  </div>

  <div id="parseResultSlot">${renderParseResult(state.parseResult)}</div>

  <div class="card" style="margin-top:18px">
    <div class="section-head"><div><h2 class="card-title">支持平台</h2><p class="card-sub">内置 8 平台 + 本地扩展 45 平台，全部在本机服务器解析，不依赖任何上游服务</p></div>
      <div class="tabs" style="margin:0">
        <button type="button" class="tab ${state.platformFilter === 'builtin' ? 'active' : ''}" data-action="filter" data-value="builtin">内置 ${builtin.length}</button>
        <button type="button" class="tab ${state.platformFilter === 'ext' ? 'active' : ''}" data-action="filter" data-value="ext">扩展 ${extended.length}</button>
      </div>
    </div>
    <div class="chip-row">${shown.map((p) => `<span class="chip ${state.platformFilter === 'ext' ? 'ext' : 'builtin'}">${esc(p.name)}</span>`).join('') || '<span class="muted">—</span>'}</div>
  </div>
  <div class="card" style="margin-top:18px" id="qqGroupsSection"><div class="section-head"><div><h3 class="card-title">官方 QQ 交流群</h3><p class="card-sub">接口对接、账号登录与常见问题协助</p></div></div>
    ${qqGroupsHtml(state.publicSettings.qqGroups) || '<div class="empty">暂未配置官方交流群，管理员可在「管理后台 → 全局设置」填写群号与加入链接</div>'}
  </div>`;
}

async function runParse() {
  const input = $('#parseInput');
  const text = input?.value.trim();
  if (!text) return toast('请先粘贴链接或含链接文本', true);
  state.parseInput = input?.value || text;
  state.parsing = true;
  renderHome();
  const payload = { text };
  const res = state.user
    ? await api('/api/user/demo', { method: 'POST', body: payload })
    : await api('/api/auth/public', { method: 'GET' }).then(async (p) => {
        // 未登录用户提示登录（体验页与用户积分绑定）
        return { status: 401, ok: false, code: 40101, message: '请先登录后再使用在线解析体验' };
      });
  state.parsing = false;
  state.parseResult = res;
  if (res.ok && state.user) {
    const us = await api('/api/user/state');
    if (us.ok) state.userState = us.data;
    state.user.credits = us.data.user.credits;
  }
  renderNav();
  renderView();
  if (!res.ok) toast(res.message || '解析失败', true);
}

/* ───────────── 用户中心 ───────────── */

function sparkBars(daily) {
  const list = (daily || []).slice(-7);
  const totals = [...Array(Math.max(0, 7 - list.length)).fill(0), ...list.map((d) => d.total || 0)];
  const max = Math.max(1, ...totals);
  return `<div class="spark">${totals.map((v, i) => `<i class="${i === totals.length - 1 ? 'last' : ''}" style="height:${v ? Math.max(4, Math.round((v / max) * 24)) : 3}px" title="${esc(list[i - (totals.length - list.length)]?.date || '')} · ${v} 次"></i>`).join('')}</div>`;
}

function ovKpi(label, value, foot, bars) {
  return `<div class="card ov-kpi"><div><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-foot">${foot}</div></div>${bars || ''}</div>`;
}

function renderUserOverview(s) {
  const an = state.userExtras.analytics || {};
  const bill = state.userExtras.billing || {};
  const daily = an.daily || [];
  const total = an.total ?? s.stats.totalCalls;
  const rate = an.successRate ?? (total ? Math.round((s.stats.successCalls / Math.max(1, total)) * 1000) / 10 : 0);
  const avg = an.avgElapsedMs ?? 0;
  const quota = Math.max(0, Number(s.user.credits) || 0);
  const parseCost = Math.max(0, Number(s.settings.apiCosts?.['media.parse'] ?? s.settings.creditCostPerCall ?? 1));
  const quotaMax = Math.max(100, quota, Math.max(1, parseCost) * 100);
  const pct = Math.min(100, Math.round((quota / quotaMax) * 100));
  const base = s.baseUrl || location.origin;
  return `
  <div class="section-head"><div><h1>概览</h1><p>用量概览、额度与请求量</p></div><span class="chip builtin">开发阶段</span></div>
  <div class="ov-grid">
    ${ovKpi('近 24 小时请求', fmtNum(daily[daily.length - 1]?.total ?? s.stats.totalCalls), '按日聚合的请求量', sparkBars(daily))}
    ${ovKpi('累计请求', fmtNum(total), `成功 ${fmtNum(an.success ?? s.stats.successCalls)} · 失败 ${fmtNum(an.failed ?? s.stats.failedCalls)}`, sparkBars(daily))}
    ${ovKpi('成功率 / 平均耗时', `${rate}%`, `平均 ${fmtNum(avg)}ms · 已消耗 ${fmtNum(an.creditsUsed ?? 0)} 积分`)}
    <div class="ov-quota">
      <div class="q-title"><span>剩余额度</span><span class="tag ok">正常</span></div>
      <div class="q-num">${fmtNum(quota)} <small style="font-size:12px;font-weight:500">积分</small></div>
      <div class="q-bar"><span style="width:${pct}%"></span></div>
      <div class="q-foot">可用 ${fmtNum(Math.floor(quota / Math.max(0.01, parseCost)))} 次解析</div>
      <div class="btn-row" style="margin-top:2px">
        <button type="button" class="btn btn-primary btn-sm" data-action="utab" data-value="checkin">每日签到</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="utab" data-value="billing">套餐与积分</button>
      </div>
    </div>
  </div>
  <div class="ov-panels">
    <div class="card"><h3 class="card-title">API 信息</h3><p class="card-sub">已配置密钥即可开始调用</p>
      <div class="kv-table"><table><tbody>
        <tr><td>接口地址</td><td class="mono">${esc(base)}/api/v1/media/parse</td></tr>
        <tr><td>支持方法</td><td>POST / GET</td></tr>
        <tr><td>当前价格</td><td>${parseCost} 积分/次起</td></tr>
        <tr><td>用户编号</td><td class="mono">${esc(String(s.user.no || '—'))}</td></tr>
        <tr><td>用户 UID</td><td class="mono">${esc(s.user.uid || '—')}</td></tr>
        <tr><td>我的邀请码</td><td class="mono">${esc(s.user.inviteCode || '—')}</td></tr>
        <tr><td>密钥数量</td><td>${s.keys.filter((k) => k.enabled).length} 个启用</td></tr>
        <tr><td>状态</td><td><span class="tag ok">在线</span></td></tr>
      </tbody></table></div>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(base)}/api/v1/media/parse">复制地址</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="utab" data-value="keys">管理密钥</button></div>
      <p class="muted" style="font-size:11px;margin:8px 0 0">联系管理员可按需提高并发与 QPS 限额</p>
    </div>
    <div class="card"><h3 class="card-title">公告</h3><p class="card-sub">最新平台动态与通知</p>
      ${String(s.settings.announcement || '').trim()
        ? `<ul class="ov-list">${String(s.settings.announcement).trim().split(/\n+/).map((line) => `<li>${esc(line)}</li>`).join('')}</ul>`
        : `<ul class="ov-list">
        <li>项目当前处于开发阶段，接口与功能持续迭代<small>请关注版本变更</small></li>
        <li>每日签到随机获取 ${Number(s.settings.checkinMin ?? 100)}–${Number(s.settings.checkinMax ?? 300)} 积分<small>答题正确即可领取</small></li>
        <li>邀请好友注册，双方均可获得积分奖励<small>在「套餐与积分」查看我的邀请码</small></li>
      </ul>`}
    </div>
    <div class="card"><h3 class="card-title">运行状态</h3><p class="card-sub">本机服务与解析引擎状态</p>
      <div class="switch-row"><div><strong>API 服务</strong><small>累计运行时间 <span id="serviceUptime">${formatCumulativeUptime(state.uptimeStartedAt ? state.uptimeBaseSec + Math.floor((Date.now() - state.uptimeStartedAt) / 1000) : Number(state.publicSettings?.uptimeSeconds) || 0)}</span></small></div><span class="tag ok">正常</span></div>
      <div class="switch-row"><div><strong>解析引擎</strong><small>内置 8 平台 + 本地扩展 45 平台</small></div><span class="tag ok">本地运行</span></div>
      <div class="switch-row"><div><strong>下载模式</strong><small>仅返回 CDN 直链，流量不经过服务端</small></div><span class="tag ok">零代理</span></div>
    </div>
  </div>
  <div class="card ov-faq"><h3 class="card-title">常见问题</h3><p class="card-sub">接入前常见疑问</p>
    <details><summary>如何获取 API Key？</summary><p>进入「API 密钥」创建并立即复制保存，密钥仅完整显示一次；调用时在 Authorization 头传 Bearer &lt;KEY&gt;，或使用 X-API-Key 头。</p></details>
    <details><summary>支持哪些输入格式？</summary><p>支持纯链接与含链接文本（中文分享文案），自动提取 URL；支持内置 8 平台及本地扩展 45 平台。</p></details>
    <details><summary>积分如何扣除？</summary><p>每次成功解析扣 ${parseCost} 积分起，不同接口与不同平台单独定价，详见「实时价格」页；失败不扣费。</p></details>
    <details><summary>如何邀请好友获得奖励？</summary><p>在「套餐与积分」复制你的邀请码或注册链接，好友注册时填写后双方自动获得积分奖励。</p></details>
    <details><summary>下载会消耗服务器带宽吗？</summary><p>不会。服务端只返回可直接下载的 CDN 直链与防盗链请求头提示，文件本体由客户端直连 CDN。</p></details>
  </div>`;
}

function renderAnalyticsBlocks(an) {
  const daily = an.daily || [];
  const max = Math.max(1, ...daily.map((d) => d.total || 0));
  return `<div class="grid-stats">
    <div class="stat-card"><small>总请求</small><strong>${fmtNum(an.total ?? 0)}</strong></div>
    <div class="stat-card"><small>成功率</small><strong>${an.successRate ?? 0}%</strong></div>
    <div class="stat-card"><small>平均耗时</small><strong>${fmtNum(an.avgElapsedMs ?? 0)}ms</strong></div>
    <div class="stat-card"><small>积分消耗</small><strong>${fmtNum(an.creditsUsed ?? 0)}</strong></div>
  </div>
  <div class="card" style="margin-top:16px"><h3 class="card-title">调用趋势</h3><p class="card-sub">最近 ${daily.length} 天</p>
    ${daily.length ? `<div class="bar-chart">${daily.map((d) => `<div class="bc-col"><div class="bc-bar" style="height:${Math.max(3, Math.round((d.total / max) * 100))}px" title="${esc(d.date)} · ${d.total} 次"></div><span class="bc-label">${esc(d.date.slice(5))}</span></div>`).join('')}</div>` : '<div class="empty">暂无统计数据</div>'}
  </div>
  <div class="ov-panels">
    <div class="card"><h3 class="card-title">按平台</h3>${(an.platforms || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>平台</th><th>请求</th><th>成功</th><th>平均耗时</th></tr></thead><tbody>${an.platforms.slice(0, 12).map((p) => `<tr><td>${esc(p.platform)}</td><td>${p.total}</td><td>${p.success}</td><td>${Math.round(p.elapsedMs / Math.max(1, p.total))}ms</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">暂无数据</div>'}</div>
    <div class="card"><h3 class="card-title">按密钥</h3>${(an.keys || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>密钥</th><th>请求</th><th>积分</th></tr></thead><tbody>${an.keys.slice(0, 12).map((k) => `<tr><td>${esc(k.keyName)}</td><td>${k.total}</td><td>${k.credits}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">暂无数据</div>'}</div>
  </div>`;
}

function renderUserAnalytics() {
  return `<div class="section-head"><div><h1>调用统计</h1><p>按平台、密钥与日期聚合的成功率、平均耗时与积分消耗</p></div></div>${renderAnalyticsBlocks(state.userExtras.analytics || {})}`;
}

/* ───────────── 每日签到（20 以内加减法验证） ───────────── */

function newCheckinCaptcha() {
  let a = Math.floor(Math.random() * 11);
  let b = Math.floor(Math.random() * 11);
  const plus = Math.random() < 0.5;
  if (plus) return { a, b, op: '+', answer: a + b };
  if (a < b) { const t = a; a = b; b = t; }
  return { a, b, op: '-', answer: a - b };
}

function renderUserCheckin() {
  const c = state.userExtras.checkin;
  if (!c) return `<div class="section-head"><div><h1>每日签到</h1><p>每日答题签到，随机领取积分奖励</p></div></div><div class="card">正在加载签到信息…</div>`;
  const cap = state.checkinCaptcha || (state.checkinCaptcha = newCheckinCaptcha());
  const history = c.history || [];
  const disabledMsg = c.enabled ? '' : `<div class="warn-box" style="margin-bottom:14px">每日签到活动当前已关闭</div>`;
  const actionBox = !c.enabled ? '' : (c.checkedToday
    ? `<div class="checkin-done"><strong>今日已签到</strong><span>明天再来可继续领取随机积分</span></div>`
    : `<div class="checkin-box">
        <div class="captcha-q"><span>${cap.a} ${cap.op} ${cap.b} = ?</span></div>
        <div class="captcha-row">
          <input class="input captcha-input" id="checkinAnswer" inputmode="numeric" autocomplete="off" placeholder="请输入答案" aria-label="算术题答案" />
          <button type="button" class="btn btn-primary" id="checkinBtn" data-action="do-checkin" disabled>确定签到</button>
        </div>
        <p class="muted" style="font-size:12px;margin:8px 0 0">回答正确后「确定签到」才可点击；随机获得 ${fmtNum(c.min)}–${fmtNum(c.max)} 积分，每日限一次。</p>
      </div>`);
  return `<div class="section-head"><div><h1>每日签到</h1><p>每日答题签到，随机领取积分奖励</p></div></div>
    ${disabledMsg}
    <div class="grid-stats">
      <div class="stat-card"><small>今日状态</small><strong style="font-size:18px">${c.checkedToday ? '已签到' : '未签到'}</strong></div>
      <div class="stat-card"><small>连续签到</small><strong>${fmtNum(c.streak || 0)} 天</strong></div>
      <div class="stat-card"><small>累计签到</small><strong>${fmtNum(c.days || 0)} 次</strong></div>
      <div class="stat-card"><small>累计获得</small><strong>${fmtNum(c.totalCredits || 0)} 积分</strong></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">今日签到</h3>
      <p class="card-sub">奖励区间 ${fmtNum(c.min)}–${fmtNum(c.max)} 积分（管理员可调整）</p>
      ${actionBox}
    </div>
    <div class="card"><h3 class="card-title">最近签到记录</h3>
      ${history.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>日期</th><th>奖励</th></tr></thead><tbody>
        ${history.slice(0, 15).map((h) => `<tr><td>${esc(h.date)}</td><td><span class="tag ok">+${fmtNum(h.amount)} 积分</span></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无签到记录</div>'}
    </div>`;
}

const CREDIT_SOURCE_LABEL = {
  checkin: '每日签到', invite: '邀请奖励', register: '注册赠送',
  plan: '套餐积分', legacy: '历史积分迁移', other: '其他入账',
};

function renderUserCenter() {
  if (!state.user) return app.innerHTML = `<div class="section-head"><div><h1>用户中心</h1><p>请先登录以查看个人信息与 API 密钥</p></div></div>
    <div class="card"><div class="empty">尚未登录<button type="button" class="btn btn-primary btn-sm" style="margin-left:12px" data-action="open-auth">登录 / 注册</button></div></div>`;
  const s = state.userState;
  if (!s) return app.innerHTML = '<div class="card">正在加载…</div>';
  if (state.userTab === 'overview') return renderUserOverview(s);
  if (state.userTab === 'checkin') return renderUserCheckin();
  if (state.userTab === 'analytics') return renderUserAnalytics();

  let content = '';
  if (state.userTab === 'keys') {
    const keyAlerts = state.userState?.keyAlerts || [];
    content = (keyAlerts.length ? `<div class="warn-box" style="margin-bottom:14px">${keyAlerts.map((a) => `<div>⚠️ 密钥「${esc(a.name)}」${a.type === 'daily' ? `今日已用 ${fmtNum(a.used)}/${fmtNum(a.limit)} 次（${a.pct}%），达到预警线` : `将于 ${fmtTime(a.expireAt)} 到期，请及时更换`}。</div>`).join('')}</div>` : '')
      + `<div class="card"><h3 class="card-title">创建 API Key</h3><p class="card-sub">密钥仅在创建时完整显示一次，请妥善保存</p>
      <div class="form-grid">
        <div class="field"><label>名称</label><input class="input" id="newKeyName" placeholder="例如：我的生产环境" /></div>
        <div class="field"><label>单 Key 限流（次/分，0=跟随账号）</label><input class="input" id="newKeyRate" type="number" min="0" value="0" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-key">创建密钥</button></div>
      ${state.newKeyCreated ? `<div class="warn-box" style="margin-top:12px"><div>密钥「<strong>${esc(state.newKeyCreated.name)}</strong>」创建成功，仅显示一次，请立即保存：</div>
        <div style="margin-top:8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap"><code class="mono" style="flex:1;word-break:break-all">${esc(state.newKeyCreated.secret)}</code>
        <button type="button" class="btn btn-primary btn-sm" data-action="copy" data-value="${esc(state.newKeyCreated.secret)}">复制</button></div></div>` : ''}
      </div>
      <div class="card"><h3 class="card-title">我的密钥（${s.keys.length}）</h3>
      ${s.keys.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>编号</th><th>名称</th><th>掩码</th><th>限流</th><th>调用次数</th><th>状态</th><th>操作</th></tr></thead><tbody>
        ${s.keys.map((k) => `<tr><td class="mono">#${esc(String(k.no || '—'))}</td><td>${esc(k.name)}</td><td class="mono">${esc(k.mask)}</td><td>${k.rateLimit || '跟随账号'}</td><td>${fmtNum(k.calls)}</td>
          <td><span class="tag ${k.enabled ? 'ok' : 'off'}">${k.enabled ? '启用' : '禁用'}</span></td>
          <td><button type="button" class="btn btn-soft btn-sm" data-action="reveal-key" data-value="${esc(k.id)}" data-name="${esc(k.name)}">查看密钥</button>
            <button type="button" class="btn btn-soft btn-sm" data-action="toggle-key" data-value="${esc(k.id)}">${k.enabled ? '禁用' : '启用'}</button>
            <button type="button" class="btn btn-danger btn-sm" data-action="delete-key" data-value="${esc(k.id)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">还没有 API Key，先创建一个吧</div>'}</div>`;
  } else if (state.userTab === 'examples') {
    const key = state.selectedKey || s.keys.find((k) => k.enabled)?.mask || 'YOUR_API_KEY';
    const base = state.exampleBase || PUBLIC_API_BASE;
    const codes = codeExamples(base, key);
    content = `<div class="card"><h3 class="card-title">多语言调用示例</h3><p class="card-sub">同一接口，Node.js / TypeScript / PHP / C++ 等均可直接调用；地址与密钥均可通过环境变量配置</p>
      <div class="form-grid" style="margin-bottom:14px">
        <div class="field"><label>示例 API 域名（与下方路径拼接为完整接口地址）</label><input class="input mono" id="exampleBase" value="${esc(base)}" /></div>
        <div class="field"><label>示例使用的密钥（可粘贴完整 Key）</label><input class="input mono" id="exampleKey" value="${esc(key)}" /></div>
      </div>
      <div class="warn-box" style="margin-bottom:12px">完整接口地址（域名 + 路径）：<code class="mono" style="overflow-wrap:anywhere">POST ${esc(base)}/api/v1/media/parse</code></div>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="apply-example-base">应用地址并生成示例</button></div>
      <div class="tabs">${['nodejs', 'typescript', 'php', 'cpp'].map((l) => `<button type="button" class="tab ${state.exampleLang === l ? 'active' : ''}" data-action="elang" data-value="${l}">${l === 'nodejs' ? 'Node.js' : l === 'typescript' ? 'TypeScript' : l === 'cpp' ? 'C++ 17' : 'PHP 8.3'}</button>`).join('')}</div>
      <pre class="code"><code>${esc(codes[state.exampleLang])}</code></pre>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="copy-code">复制代码</button>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(base + '/api/v1/media/parse')}">复制完整接口地址</button></div>
      <div class="warn-box" style="margin-top:14px">GET 方式也支持：<code class="mono" style="overflow-wrap:anywhere">GET ${esc(base)}/api/v1/media/parse?url=ENCODED_URL</code>（密钥放 Authorization 头或 ?key= 参数）。跨域 CORS 已开放。</div>
    </div>`;
  } else if (state.userTab === 'billing') {
    const b = state.userExtras.billing || {};
    const inv = b.invite || {};
    const invLink = `${location.origin}/?invite=${encodeURIComponent(inv.code || '')}`;
    content = `<div class="card invite-card"><h3 class="card-title">我的邀请码</h3>
      <p class="card-sub">好友注册时填写你的邀请码，双方都获得积分奖励</p>
      <div class="secret-box invite-box">
        <code class="mono invite-code">${esc(inv.code || '—')}</code>
        <button type="button" class="btn btn-primary btn-sm" data-action="copy" data-value="${esc(inv.code || '')}">复制邀请码</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(invLink)}">复制邀请链接</button>
      </div>
      <div class="invite-reward">
        <span class="price-chip">你获得 <strong>${fmtNum(inv.rewardInviter ?? 0)}</strong> 积分</span>
        <span class="price-chip">好友额外获得 <strong>${fmtNum(inv.rewardInvitee ?? 0)}</strong> 积分</span>
        <span class="price-chip base">好友注册赠送 <strong>${fmtNum(inv.registerBonus ?? s.settings.defaultCredits ?? 0)}</strong> 积分</span>
      </div>
      <p class="muted" style="font-size:12px;margin:8px 0 0">已成功邀请 ${fmtNum(inv.invitedCount || 0)} 位好友${(inv.invitedUsers || []).length ? `：${esc(inv.invitedUsers.slice(0, 8).map((x) => x.username).join('、'))}` : ''}</p>
    </div>
    <div class="card"><h3 class="card-title">套餐与积分</h3><p class="card-sub">当前余额 ${fmtNum(s.user.credits)} 积分${s.user.creditsExpireAt ? ` · 套餐有效期至 ${fmtTime(s.user.creditsExpireAt)}` : ''} · 单次解析扣 ${Number(s.settings.apiCosts?.['media.parse'] ?? s.settings.creditCostPerCall ?? 0)} 积分起</p>
      <div class="grid-stats">${(b.plans || []).filter((p) => p.enabled).map((p) => `<div class="stat-card"><small>${esc(p.name)}</small><strong>${fmtNum(p.credits)} 积分</strong><small>¥${p.price}${p.validityDays ? ' · ' + p.validityDays + ' 天' : ''}</small></div>`).join('')}</div>
      <div class="form-grid" style="margin-top:16px"><div class="field"><label>兑换码</label><input class="input" id="redeemCode" placeholder="输入兑换码（如 PF-XXXX）" /></div></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="redeem">兑换积分</button>
        <button type="button" class="btn btn-soft" data-action="utab" data-value="checkin">每日签到领积分</button></div>
    </div>`;
    const ledgerAll = b.ledger || [];
    const ledgerRows = ledgerAll.filter((l) => {
      if (state.ledgerType === 'in' && Number(l.delta) < 0) return false;
      if (state.ledgerType === 'out' && Number(l.delta) > 0) return false;
      if (state.ledgerFilter && !String(l.reason || '').toLowerCase().includes(state.ledgerFilter.toLowerCase())) return false;
      return true;
    });
    state.filteredLedger = ledgerRows;
    content += `<div class="card"><div class="section-head"><div><h3 class="card-title">积分流水（${ledgerRows.length}）</h3><p class="card-sub">可按说明关键词与收支类型筛选，并导出筛选结果 CSV</p></div>
        <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="export-ledger">导出 CSV</button></div></div>
      <div class="form-grid" style="margin-bottom:12px">
        <div class="field"><label>说明关键词</label><input class="input" id="ledgerFilter" value="${esc(state.ledgerFilter)}" placeholder="例如 签到 / 解析 / 代理下载" /></div>
        <div class="field"><label>收支类型</label><select class="input" id="ledgerType">
          <option value="all" ${state.ledgerType === 'all' ? 'selected' : ''}>全部</option>
          <option value="in" ${state.ledgerType === 'in' ? 'selected' : ''}>仅收入</option>
          <option value="out" ${state.ledgerType === 'out' ? 'selected' : ''}>仅支出</option>
        </select></div>
      </div>
      ${ledgerRows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>变动</th><th>余额</th><th>说明</th></tr></thead><tbody>
      ${pageSlice(ledgerRows, 'user-ledger').items.map((l) => `<tr><td>${fmtTime(l.at)}</td><td class="${l.delta >= 0 ? 'tag ok' : ''}">${l.delta >= 0 ? '+' : ''}${l.delta}</td><td>${fmtNum(l.balance)}</td><td>${esc(l.reason)}</td></tr>`).join('')}
    </tbody></table></div>${pagerHtml('user-ledger', pageSlice(ledgerRows, 'user-ledger'))}` : '<div class="empty">暂无流水</div>'}</div>`;
    const cr = state.userExtras.credits || {};
    const lots = cr.lots || [];
    const plan = cr.plan;
    const freePlan = (cr.plans || []).find((p) => p.id === 'free');
    const monthlyPlanCredits = plan?.creditsPerMonth ?? plan?.credits ?? freePlan?.credits ?? 0;
    const activeLots = lots.filter((l) => l.status === 'active');
    const ttl = cr.ttlRules || {};
    const fc = cr.forecast || {};
    const alerts = cr.alerts || [];
    content += `<div class="card"><div class="section-head"><div><h3 class="card-title">积分状态与有效期</h3>
      <p class="card-sub">可用 ${fmtNum(cr.credits ?? s.user.credits)} 积分 · 按最早到期优先扣减；签到 ${ttl.checkinDays ?? 7} 天 / 邀请 ${ttl.inviteDays ?? 90} 天 / 注册 ${ttl.registerDays ?? 90} 天 / 套餐 ${ttl.planDays ?? 30} 天 / 其他 ${ttl.otherDays ?? 30} 天</p></div>
      <span class="chip builtin">${activeLots.length} 笔有效</span></div>
      ${alerts.length ? `<div class="warn-box" style="margin:12px 0">${alerts.map((a) => `<div>⏰ 您有 <strong>${fmtNum(a.amount)}</strong> 积分将在 <strong>${a.days} 天内</strong>到期（${fmtTime(a.expireAt)}），来源：${esc((a.sources || []).map((x) => CREDIT_SOURCE_LABEL[x] || x).join('、'))}。</div>`).join('')}</div>` : ''}
      ${fc.lowCredit ? `<div class="warn-box" style="margin:12px 0">⚠️ 当前积分低于预警阈值 ${fmtNum(fc.threshold)}，请联系管理员充值或开通套餐。</div>` : ''}
      <div class="grid-stats">
        <div class="stat-card"><small>近 7 天消耗 / 日均</small><strong>${fmtNum(fc.spent7d ?? 0)} / ${fmtNum(fc.avgDaily ?? 0)}</strong><small>按积分流水统计</small></div>
        <div class="stat-card"><small>预计可用天数</small><strong>${fc.estimatedDaysLeft === null || fc.estimatedDaysLeft === undefined ? '—' : fmtNum(fc.estimatedDaysLeft) + ' 天'}</strong><small>基于近 7 天日均消耗</small></div>

        <div class="stat-card"><small>当前套餐</small><strong style="font-size:16px">${esc(plan?.name || '免费套餐')}</strong><small>${plan?.expiresAt ? `至 ${fmtTime(plan.expiresAt)}` : '默认 0 元免费套餐'}</small></div>
        <div class="stat-card"><small>每月套餐积分</small><strong>${fmtNum(monthlyPlanCredits)}</strong><small>每月月初重置</small></div>
        <div class="stat-card"><small>即将到期积分</small><strong>${fmtNum(activeLots.length ? Math.min(...activeLots.map((l) => l.remaining)) : 0)}</strong><small>最早 ${activeLots.length ? activeLots[0].daysLeft + ' 天后' : '—'}</small></div>
        <div class="stat-card"><small>已过期 / 已用完</small><strong>${fmtNum(lots.filter((l) => l.status !== 'active').length)} 笔</strong><small>不再计入可用余额</small></div>
      </div>
      ${lots.length ? `<div class="table-wrap table-scroll" style="margin-top:14px"><table class="data"><thead><tr><th>来源</th><th>剩余 / 总额</th><th>到期时间</th><th>剩余天数</th><th>状态</th></tr></thead><tbody>
        ${pageSlice(lots, 'user-lots').items.map((l) => `<tr><td>${esc(CREDIT_SOURCE_LABEL[l.source] || l.source)}${l.note ? `<br><span class="muted" style="font-size:10.5px">${esc(l.note)}</span>` : ''}</td>
          <td class="mono">${fmtNum(l.remaining)} / ${fmtNum(l.amount)}</td>
          <td>${fmtTime(l.expireAt)}</td>
          <td>${l.daysLeft} 天</td>
          <td><span class="tag ${l.status === 'active' ? 'ok' : 'off'}">${l.status === 'active' ? '有效' : l.status === 'expired' ? '已过期' : '已用完'}</span></td></tr>`).join('')}
      </tbody></table></div>${pagerHtml('user-lots', pageSlice(lots, 'user-lots'))}` : '<div class="empty">暂无积分批次</div>'}</div>`;
  } else if (state.userTab === 'webhooks') {
    const wh = state.userExtras.webhooks?.webhooks || [];
    const whEvents = state.userExtras['webhook-events']?.events || state.userExtras.webhooks?.events || state.publicSettings.webhookEvents || [];
    const deliveries = state.userExtras['webhook-deliveries']?.deliveries || [];
    const whCost = Math.max(0, Number(state.publicSettings.webhookCostPerDelivery ?? 1) || 0);
    const whStatus = (w) => ({
      success: '<span class="tag ok">推送成功</span>',
      ok: '<span class="tag ok">推送成功</span>',
      fail: '<span class="tag off">推送失败</span>',
      failed: '<span class="tag off">推送失败</span>',
      insufficient_credits: '<span class="tag off">积分不足</span>',
    }[w.lastStatus] || '—');
    const deliveryRows = deliveries.slice(0, 30);
    content = `<div class="section-head"><div><h1>Webhook 事件订阅中心</h1><p>解析完成 / 失败、积分变动、Key 异常、任务状态等事件主动 POST 通知，支持 HMAC 签名、失败自动重试、投递日志与手动重放</p></div>
      <span class="chip builtin">每条成功推送 ${fmtNum(whCost)} 积分</span></div>
    <div class="card"><h3 class="card-title">新增 Webhook</h3><p class="card-sub">解析完成/失败时主动 POST 通知，支持 HMAC 签名验签；每条成功推送消耗 <strong>${fmtNum(whCost)}</strong> 积分${whCost ? '（推送失败不扣费，积分不足不推送）' : '（当前免费）'}</p>
      <div class="form-grid"><div class="field"><label>回调地址</label><input class="input" id="whUrl" placeholder="https://example.com/hook" /></div>
      <div class="field"><label>签名密钥（可选）</label><input class="input" id="whSecret" placeholder="留空自动生成" /></div></div>
      <div class="field"><label>订阅事件（至少一项）</label><div style="display:flex;flex-wrap:wrap;gap:8px 14px">
        ${whEvents.map((ev) => `<label class="switch-inline"><input type="checkbox" class="wh-event" value="${esc(ev.id)}" ${['parse.success', 'parse.failed'].includes(ev.id) ? 'checked' : ''} /> ${esc(ev.label)}</label>`).join('')}
      </div><p class="muted" style="font-size:11px;margin:6px 0 0">${esc(whEvents.map((e) => `${e.id}：${e.description}`).join('；'))}</p></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-webhook">添加 Webhook</button></div>
    </div>
    <div class="card"><h3 class="card-title">我的 Webhook（${wh.length}）</h3>${wh.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>地址</th><th>事件</th><th>状态</th><th>最近推送</th><th>操作</th></tr></thead><tbody>
      ${pageSlice(wh, 'user-webhooks').items.map((w) => `<tr><td class="mono" style="overflow-wrap:anywhere">${esc(w.url)}</td><td>${esc((w.events || []).join(', '))}</td><td><span class="tag ${w.enabled ? 'ok' : 'off'}">${w.enabled ? '启用' : '禁用'}</span></td>
        <td>${whStatus(w)}${w.lastAt ? `<br><span class="muted" style="font-size:10.5px">${fmtTime(w.lastAt)}</span>` : ''}</td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="edit-webhook" data-value="${esc(w.id)}">编辑</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete-webhook" data-value="${esc(w.id)}">删除</button></td></tr>`).join('')}
    </tbody></table></div>${pagerHtml('user-webhooks', pageSlice(wh, 'user-webhooks'))}` : '<div class="empty">暂无 Webhook</div>'}</div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">投递日志（最近 ${deliveryRows.length} 条）</h3><p class="card-sub">失败自动重试最多 4 次（1s / 5s / 30s 指数退避），也可手动重放；未成功推送不扣费</p></div></div>
      ${deliveryRows.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>事件</th><th>回调地址</th><th>状态</th><th>尝试</th><th>HTTP</th><th>费用</th><th>错误 / 摘要</th><th>操作</th></tr></thead><tbody>
      ${deliveryRows.map((d) => `<tr><td>${fmtTime(d.at || d.createdAt)}</td><td class="mono">${esc(d.event)}</td><td class="mono" style="overflow-wrap:anywhere">${esc(d.url || '')}</td>
        <td><span class="tag ${d.status === 'success' ? 'ok' : d.status === 'pending' ? 'builtin' : 'off'}">${esc(DELIVERY_STATUS_LABEL[d.status] || d.status)}</span></td>
        <td>${d.attempts || 0}/${d.maxAttempts || 4}</td><td class="mono">${d.statusCode || '—'}</td><td>${fmtNum(d.charged || 0)}</td>
        <td title="${esc(d.error || '')}">${esc((d.error || d.payloadPreview || '').slice(0, 50))}</td>
        <td>${d.status === 'success' ? '—' : `<button type="button" class="btn btn-soft btn-sm" data-action="replay-delivery" data-value="${esc(d.id)}">重放</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无投递记录</div>'}</div>`;
  } else if (state.userTab === 'affiliate') {
    const af = state.userExtras.affiliate || {};
    const records = af.records || [];
    const link = `${location.origin}${af.linkPath || `/?ref=${encodeURIComponent(af.code || '')}`}`;
    const boundCode = state.user.affiliateBy || '';
    content = `${af.enabled === false ? '<div class="warn-box" style="margin-bottom:14px">分销返佣功能已由管理员关闭，暂不可绑定或提现。</div>' : ''}
    <div class="section-head"><div><h1>分销返佣</h1><p>分享推广码，好友通过你的推广码注册并消费后按比例获得返佣，满门槛可提现到积分账户</p></div>
      <span class="chip builtin">返佣比例 ${fmtNum(Number(((af.rate || 0) * 100).toFixed(2)))}%</span></div>
    <div class="grid-stats">
      <div class="stat-card"><small>我的推广码</small><strong class="mono">${esc(af.code || '—')}</strong><small>${boundCode ? `已绑定上级：${esc(boundCode)}` : '未绑定上级推广人'}</small></div>
      <div class="stat-card"><small>累计返佣</small><strong>${fmtNum(af.totalCommission || 0)}</strong><small>积分</small></div>
      <div class="stat-card"><small>可提现返佣</small><strong>${fmtNum(af.available || 0)}</strong><small>满 ${fmtNum(af.withdrawMin || 0)} 积分可提现</small></div>
      <div class="stat-card"><small>已提现 / 邀请人数</small><strong>${fmtNum(af.withdrawn || 0)} / ${fmtNum(af.invitedCount || 0)}</strong><small>提现进入积分账户（30 天有效）</small></div>
    </div>
    <div class="card"><h3 class="card-title">推广链接与提现</h3>
      <p class="card-sub">好友通过推广链接注册会自动绑定推广关系（仅首次生效，不可绑定自己）；返佣在好友实际消费积分时按比例入账</p>
      <div class="secret-box" style="flex-wrap:wrap"><code class="mono" style="flex:1;word-break:break-all">${esc(link)}</code>
        <button type="button" class="btn btn-primary btn-sm" data-action="copy" data-value="${esc(link)}">复制推广链接</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(af.code || '')}">复制推广码</button></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="withdraw-affiliate" ${af.canWithdraw ? '' : 'disabled'}>提现 ${fmtNum(af.available || 0)} 积分</button></div>
    </div>
    ${boundCode ? '' : `<div class="card"><h3 class="card-title">绑定推广人</h3><p class="card-sub">填写推广员提供的推广码（AF-XXXXXX），绑定后不可修改；也可以直接通过推广链接注册自动绑定</p>
      <div class="form-grid"><div class="field"><label>上级推广码</label><input class="input mono" id="affBindCode" placeholder="AF-XXXXXX" /></div></div>
      <div class="btn-row"><button type="button" class="btn btn-soft" data-action="bind-affiliate">绑定推广码</button></div></div>`}
    <div class="card"><h3 class="card-title">返佣记录（${records.length}）</h3>
      ${records.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>类型</th><th>下级用户</th><th>消费积分</th><th>返佣 / 提现</th><th>说明</th></tr></thead><tbody>
      ${records.map((r) => `<tr><td>${fmtTime(r.at)}</td><td><span class="tag ${r.type === 'withdraw' ? 'builtin' : 'ok'}">${r.type === 'withdraw' ? '提现' : '消费返佣'}</span></td>
        <td>${esc(r.fromUsername || '—')}</td><td>${r.type === 'withdraw' ? '—' : fmtNum(r.amount || 0)}</td>
        <td>${fmtNum(r.type === 'withdraw' ? (r.amount || 0) : (r.commission || 0))}</td>
        <td>${esc(r.type === 'withdraw' ? '提现至积分账户' : `${r.source || '消费返佣'}${r.rate ? `（${fmtNum(Number((r.rate * 100).toFixed(2)))}%）` : ''}`)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无返佣记录，快去分享推广链接吧</div>'}</div>
    ${(af.invitedUsers || []).length ? `<div class="card"><h3 class="card-title">已邀请用户（${fmtNum(af.invitedCount || 0)}）</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>用户</th><th>绑定时间</th></tr></thead><tbody>
      ${(af.invitedUsers || []).map((x) => `<tr><td>${esc(x.username)}</td><td>${fmtTime(x.at)}</td></tr>`).join('')}
      </tbody></table></div></div>` : ''}`;
  } else if (state.userTab === 'transfer') {
    const tf = state.userExtras.transfers || {};
    const cfg = tf.config || {};
    const sent = tf.sent || [];
    const received = tf.received || [];
    content = `${cfg.enabled === false ? '<div class="warn-box" style="margin-bottom:14px">积分转赠功能已由管理员关闭。</div>' : ''}
    <div class="section-head"><div><h1>积分转赠</h1><p>把积分转赠给其他用户：接收方到账所填积分，发送方额外支付手续费；转赠不参与活动加成、不计返佣</p></div>
      <span class="chip builtin">今日已转 ${fmtNum(tf.dailyUsed || 0)}${cfg.dailyLimit > 0 ? ` / ${fmtNum(cfg.dailyLimit)}` : ''}</span></div>
    <div class="grid-stats">
      <div class="stat-card"><small>手续费率</small><strong>${fmtNum(Number(((cfg.feeRate || 0) * 100).toFixed(2)))}%</strong><small>按转赠积分计算，不返还</small></div>
      <div class="stat-card"><small>单日转赠限额</small><strong>${cfg.dailyLimit > 0 ? fmtNum(cfg.dailyLimit) : '不限'}</strong><small>每日 0 点重置</small></div>
      <div class="stat-card"><small>单次最小转赠</small><strong>${fmtNum(cfg.min ?? 1)}</strong><small>积分</small></div>
      <div class="stat-card"><small>今日已转</small><strong>${fmtNum(tf.dailyUsed || 0)}</strong><small>按发出方统计</small></div>
    </div>
    <div class="card"><h3 class="card-title">转赠积分</h3>
      <div class="form-grid">
        <div class="field"><label>接收用户（用户名 / UID / 编号 / 邮箱）</label><input class="input mono" id="transferTo" placeholder="例如 alice 或 12345678" /></div>
        <div class="field"><label>转赠积分（接收方到账数量）</label><input class="input" id="transferAmount" type="number" min="0.01" step="0.0001" placeholder="例如 100" /></div>
        <div class="field"><label>备注（可选）</label><input class="input" id="transferNote" placeholder="例如 还款 / 活动奖励" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="do-transfer">确认转赠</button></div>
    </div>
    <div class="card"><h3 class="card-title">我发出的转赠（${sent.length}）</h3>
      ${sent.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>接收方</th><th>到账积分</th><th>手续费</th><th>实扣</th><th>备注</th></tr></thead><tbody>
      ${sent.map((r) => `<tr><td>${fmtTime(r.at)}</td><td>${esc(r.toUsername)}</td><td>${fmtNum(r.amount)}</td><td>${fmtNum(r.fee || 0)}</td><td>${fmtNum(r.debit || (r.amount + (r.fee || 0)))}</td><td>${esc(r.note || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无转出记录</div>'}</div>
    <div class="card"><h3 class="card-title">我收到的转赠（${received.length}）</h3>
      ${received.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>发送方</th><th>到账积分</th><th>备注</th></tr></thead><tbody>
      ${received.map((r) => `<tr><td>${fmtTime(r.at)}</td><td>${esc(r.fromUsername)}</td><td class="tag ok">+${fmtNum(r.amount)}</td><td>${esc(r.note || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无收到记录</div>'}</div>`;
  } else if (state.userTab === 'recharge') {
    const rc = state.userExtras.recharges || {};
    const cfg = rc.config || {};
    const currencies = cfg.currencies || [];
    const channels = cfg.channels || [];
    const plans = cfg.plans || [];
    const orders = rc.orders || [];
    content = `${cfg.rechargeEnabled === false ? '<div class="warn-box" style="margin-bottom:14px">在线充值功能已由管理员关闭。</div>' : ''}
    <div class="section-head"><div><h1>充值中心</h1><p>多货币套餐充值：选择套餐、币种与支付渠道提交订单，管理员确认到账后自动开通套餐并发放积分</p></div>
      <span class="chip builtin">${currencies.length} 种币种 · ${channels.length} 个渠道</span></div>
    <div class="card"><h3 class="card-title">创建充值订单</h3>
      <div class="form-grid">
        <div class="field"><label>选择套餐</label><select class="input" id="rechargePlan">
          ${plans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${fmtNum(p.credits)} 积分 · ¥${fmtNum(p.priceCny)}</option>`).join('') || '<option value="">暂无可充值套餐</option>'}
        </select></div>
        <div class="field"><label>支付币种</label><select class="input" id="rechargeCurrency">
          ${currencies.map((c) => `<option value="${esc(c.code)}">${esc(c.name)}（${esc(c.symbol || '')}${esc(c.code)}）</option>`).join('') || '<option value="">暂无可用币种</option>'}
        </select></div>
        <div class="field"><label>支付渠道</label><select class="input" id="rechargeChannel">
          ${channels.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('') || '<option value="">暂无可用渠道</option>'}
        </select></div>
      </div>
      ${plans.length ? `<div class="table-wrap" style="margin-top:12px"><table class="data"><thead><tr><th>套餐</th><th>积分</th><th>有效期</th>${currencies.map((c) => `<th>${esc(c.code)}</th>`).join('')}</tr></thead><tbody>
        ${plans.map((p) => `<tr><td>${esc(p.name)}</td><td>${fmtNum(p.credits)}</td><td>${p.validityDays ? `${p.validityDays} 天` : '永久'}</td>
          ${currencies.map((c) => `<td class="mono">${esc((c.symbol || ''))}${fmtNum(p.prices?.[c.code] ?? 0)}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>` : ''}
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-recharge" ${plans.length && currencies.length && channels.length ? '' : 'disabled'}>提交充值订单</button></div>
      <p class="muted" style="font-size:12px;margin:8px 0 0">当前为人工确认模式：提交订单后请按订单说明完成转账或联系管理员，管理员确认后自动到账并开通套餐。</p>
    </div>
    <div class="card"><h3 class="card-title">我的充值订单（${orders.length}）</h3>
      ${orders.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>订单号</th><th>套餐</th><th>金额</th><th>渠道</th><th>状态</th><th>创建 / 到期</th><th>说明</th><th>操作</th></tr></thead><tbody>
      ${orders.map((o) => `<tr><td class="mono">${esc(o.id)}</td><td>${esc(o.planName)}<br><span class="muted" style="font-size:10.5px">${fmtNum(o.credits)} 积分${o.validityDays ? ` · ${o.validityDays} 天` : ''}</span></td>
        <td class="mono">${esc(o.currency)} ${fmtNum(o.amount)}<br><span class="muted" style="font-size:10.5px">折合 ¥${fmtNum(o.basePrice)}</span></td>
        <td>${esc(o.channelName || o.channel)}</td>
        <td><span class="tag ${o.status === 'paid' ? 'ok' : o.status === 'pending' ? 'builtin' : 'off'}">${esc(ORDER_STATUS_LABEL[o.status] || o.status)}</span></td>
        <td style="font-size:11px">${fmtTime(o.createdAt)}${o.expiresAt ? `<br><span class="muted">至 ${fmtTime(o.expiresAt)}</span>` : ''}</td>
        <td style="max-width:220px;overflow-wrap:anywhere">${esc(o.instructions || o.note || '—')}</td>
        <td>${o.status === 'pending' ? `<button type="button" class="btn btn-soft btn-sm" data-action="cancel-recharge" data-value="${esc(o.id)}">取消订单</button>` : '—'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无充值订单</div>'}</div>`;
  } else if (state.userTab === 'reports') {
    const rd = state.reportData || {};
    const rep = rd.report || null;
    const pref = rd.pref || state.userExtras.pref?.pref || {};
    const smtpOn = rd.smtpConfigured ?? state.userExtras.pref?.smtpConfigured ?? state.publicSettings.smtpConfigured;
    const email = rd.email || state.user.email || '';
    const t = rep?.totals || {};
    content = `<div class="section-head"><div><h1>用量报表导出</h1><p>按日 / 周 / 月统计调用量、成功率、平台与接口分布、密钥用量，支持导出 CSV / PDF 并定时发送到邮箱</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="load-report">刷新报表</button></div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">报表周期与导出</h3><p class="card-sub">${rep ? `${fmtTime(rep.from)} ~ ${fmtTime(rep.to)} · 共 ${fmtNum(rep.days)} 天` : '选择周期后自动加载'}</p></div>
      <div class="btn-row">
        <select class="input" id="reportPeriod" style="max-width:160px">
          ${[['monthly', '本月'], ['weekly', '近 7 天'], ['daily', '今日']].map(([k, label]) => `<option value="${k}" ${state.reportPeriod === k ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <button type="button" class="btn btn-soft btn-sm" data-action="export-report" data-format="csv">导出 CSV</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="export-report" data-format="pdf">导出 PDF</button>
      </div></div>
      <div class="grid-stats">
        <div class="stat-card"><small>调用次数</small><strong>${fmtNum(t.calls ?? 0)}</strong><small>成功 ${fmtNum(t.success ?? 0)} / 失败 ${fmtNum(t.failed ?? 0)}</small></div>
        <div class="stat-card"><small>成功率</small><strong>${fmtNum(t.successRate ?? 0)}%</strong><small>平均耗时 ${fmtNum(t.avgElapsedMs ?? 0)} ms</small></div>
        <div class="stat-card"><small>消耗积分</small><strong>${fmtNum(t.creditsSpent ?? 0)}</strong><small>周期内实际扣费</small></div>
        <div class="stat-card"><small>活跃天数</small><strong>${fmtNum(rep ? (rep.daily || []).filter((d) => d.calls > 0).length : 0)}</strong><small>${(rep?.keys || []).length} 个密钥有调用</small></div>
      </div>
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">报表订阅邮件</h3><p class="card-sub">开启后按频率自动生成报表并发送到绑定邮箱；当前邮箱：${esc(email || '未绑定')}${smtpOn === false ? '（邮件服务未配置，无法发送）' : ''}</p></div></div>
      <div class="form-grid">
        <div class="field"><label>订阅开关</label><label class="switch-inline"><input type="checkbox" id="reportPrefEnabled" ${pref.enabled ? 'checked' : ''} /> 启用定时报表邮件</label></div>
        <div class="field"><label>发送频率</label><select class="input" id="reportPrefFreq">
          ${[['daily', '每日'], ['weekly', '每周'], ['monthly', '每月']].map(([k, label]) => `<option value="${k}" ${(pref.frequency || 'weekly') === k ? 'selected' : ''}>${label}</option>`).join('')}
        </select></div>
        <div class="field"><label>附件格式</label><select class="input" id="reportPrefFormat">
          <option value="pdf" ${(pref.format || 'pdf') === 'pdf' ? 'selected' : ''}>PDF</option>
          <option value="csv" ${pref.format === 'csv' ? 'selected' : ''}>CSV</option>
        </select></div>
      </div>
      <p class="muted" style="font-size:12px;margin:4px 0 0">上次发送：${pref.lastSentAt ? fmtTime(pref.lastSentAt) : '尚未发送'}${pref.enabled ? '' : ' · 当前未开启'}</p>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="save-report-pref">保存订阅设置</button>
        <button type="button" class="btn btn-soft" data-action="send-report-test">立即发送测试邮件</button></div>
    </div>
    ${rep ? `<div class="card"><h3 class="card-title">按平台统计（${(rep.platforms || []).length}）</h3>
      ${(rep.platforms || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>平台</th><th>调用</th><th>成功</th><th>成功率</th><th>消耗积分</th></tr></thead><tbody>
      ${(rep.platforms || []).map((p) => `<tr><td>${esc(p.platform)}</td><td>${fmtNum(p.calls)}</td><td>${fmtNum(p.success)}</td><td>${fmtNum(p.successRate)}%</td><td>${fmtNum(p.credits)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">周期内暂无平台调用</div>'}</div>
    <div class="card"><h3 class="card-title">按接口统计（${(rep.apis || []).length}）</h3>
      ${(rep.apis || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>接口</th><th>调用</th><th>成功</th><th>成功率</th><th>消耗积分</th></tr></thead><tbody>
      ${(rep.apis || []).map((a) => `<tr><td class="mono">${esc(a.api)}</td><td>${fmtNum(a.calls)}</td><td>${fmtNum(a.success)}</td><td>${fmtNum(a.successRate)}%</td><td>${fmtNum(a.credits)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">周期内暂无接口调用</div>'}</div>
    <div class="card"><h3 class="card-title">按日明细（最近 14 天）</h3>
      ${(rep.daily || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>日期</th><th>调用</th><th>成功</th><th>失败</th><th>成功率</th><th>消耗积分</th></tr></thead><tbody>
      ${(rep.daily || []).slice(-14).reverse().map((d) => `<tr><td class="mono">${esc(d.day)}</td><td>${fmtNum(d.calls)}</td><td>${fmtNum(d.success)}</td><td>${fmtNum(d.failed)}</td><td>${fmtNum(d.successRate)}%</td><td>${fmtNum(d.credits)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无日明细</div>'}</div>
    <div class="card"><h3 class="card-title">按密钥统计（Top ${Math.min(20, (rep.keys || []).length)}）</h3>
      ${(rep.keys || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>密钥名称</th><th>调用</th><th>消耗积分</th></tr></thead><tbody>
      ${(rep.keys || []).map((k) => `<tr><td>${esc(k.keyName)}</td><td>${fmtNum(k.calls)}</td><td>${fmtNum(k.credits)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无密钥统计</div>'}</div>` : '<div class="card"><div class="empty">正在加载报表数据…</div></div>'}`;
  } else if (state.userTab === 'security') {
    const sec = state.userExtras['login-alerts'] || {};
    const alerts = sec.alerts || [];
    const frozenAt = Number(sec.sessionFrozenAt) || 0;
    const allSessions = state.userExtras.sessions?.sessions || [];
    const onlineSessions = allSessions.filter((x) => x.online && !x.revoked);
    const KIND_LABEL = { web: '🌐 网页浏览器', external: '⧉ 外部应用' };
    content = `<div class="section-head"><div><h1>登录安全</h1><p>在线会话管理（含外部应用登录）、异常登录告警（新 IP / 新设备）与一键全部下线</p></div>
      <span class="chip ok">在线 ${onlineSessions.length} · 共 ${allSessions.length}</span></div>
    <div class="card"><h3 class="card-title">在线会话（${allSessions.length}）</h3>
      <p class="card-sub">列出本账号的全部登录会话：网页浏览器登录与外部应用授权登录（如 chat-deepseek）。可单独踢下线，也可一键全部下线（含当前会话，需重新登录）；外部应用被踢会同时吊销其专用 API Key</p>
      ${allSessions.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>类型 / 设备</th><th>IP</th><th>登录时间</th><th>最后活跃</th><th>状态</th><th>操作</th></tr></thead><tbody>      ${allSessions.map((x) => `<tr><td><strong>${esc(KIND_LABEL[x.kind] || x.kind)}</strong>${x.appName ? ` · ${esc(x.appName)}` : ''}<br><span class="muted" style="font-size:10.5px">${esc(x.device || '')}</span></td>
        <td class="mono" style="font-size:11px">${esc(x.ip || '—')}</td>
        <td>${fmtTime(x.createdAt)}</td><td>${fmtTime(x.lastSeenAt)}</td>
        <td>${x.revokedAt || x.revoked ? '<span class="tag off">已下线</span>' : (x.current ? '<span class="tag ok">当前会话</span>' : (x.online ? '<span class="tag builtin">在线</span>' : '<span class="tag off">离线</span>'))}</td>
        <td>${x.revokedAt || x.revoked ? '—' : (x.current ? '<span class="muted" style="font-size:11px">本机</span>' : `<button type="button" class="btn btn-danger btn-sm" data-action="kick-session" data-value="${esc(x.id)}">踢下线</button>`)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无会话记录，登录后自动登记</div>'}
      ${frozenAt ? `<div class="warn-box" style="margin-top:12px">上次一键全部下线时间：${fmtTime(frozenAt)}</div>` : ''}
      <div class="btn-row" style="margin-top:12px"><button type="button" class="btn btn-danger" data-action="freeze-sessions">一键全部下线（含当前会话）</button></div>
    </div>
    <div class="card"><h3 class="card-title">异常登录告警（${alerts.length}）</h3>
      ${alerts.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>IP</th><th>设备</th><th>触发原因</th><th>状态</th><th>告警邮件</th><th>冻结时间</th></tr></thead><tbody>
      ${alerts.map((a) => `<tr><td>${fmtTime(a.at)}</td><td class="mono">${esc(a.ip || '')}</td><td>${esc(a.device || '未知设备')}</td>
        <td><span class="tag ${a.newIp && a.newDevice ? 'fail' : 'builtin'}">${a.newIp && a.newDevice ? '新 IP + 新设备' : a.newIp ? '新 IP' : '新设备'}</span></td>
        <td><span class="tag ${a.status === 'active' ? 'builtin' : 'off'}">${esc(ALERT_STATUS_LABEL[a.status] || a.status)}</span></td>
        <td>${a.emailSent ? '已发送' : '未发送'}</td><td>${a.frozenAt ? fmtTime(a.frozenAt) : '—'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无异常登录告警</div>'}</div>`;
  } else if (state.userTab === 'extauth') {
    const grants = state.userExtras.extauth?.grants || [];
    const active = grants.filter((g) => !g.revokedAt);
    const pd = state.extAuthPending;
    content = `<div class="section-head"><div><h1>外部登录授权</h1><p>第三方应用（如 chat-deepseek）发起登录后，在这里输入验证码并确认；授权后应用将获得绑定你账号的专用 API Key 与会话 Token，可随时吊销</p></div>
      <span class="chip builtin">${active.length} 条有效授权</span></div>
    <div class="card"><h3 class="card-title">输入授权验证码</h3><p class="card-sub">验证码形如 XXXX-XXXX，5 分钟内有效；请核对应用名称、设备与发起时间后再确认，这就是本站账号的二次验证（2FA）环节</p>
      <div class="form-grid">
        <div class="field"><label>授权验证码</label><input class="input mono" id="extCode" maxlength="12" placeholder="例如 AB2C-9XYK" value="${esc(pd?.code || '')}" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="query-extauth">查询待授权请求</button></div>
      ${pd ? `<div class="warn-box" style="margin-top:12px">
        <div><strong>${esc(pd.appName)}</strong> <span class="mono muted" style="font-size:11px">${esc(pd.appClientId)}</span> 请求访问你的账号</div>
        <div class="muted" style="font-size:12px;margin-top:4px">设备：${esc(pd.deviceName || '未提供')} · 来源 IP：${esc(pd.ip || '未知')} · 发起于 ${fmtTime(pd.createdAt)} · ${Math.max(0, Math.round((pd.expiresAt - Date.now()) / 1000))} 秒后过期</div>
        <div class="muted" style="font-size:12px;margin-top:2px">本次授权费用：${pd.authCost > 0 ? `<strong>${fmtNum(pd.authCost)} 积分</strong>（确认后从余额扣除）` : (pd.freeReason === 'daily' ? `免费（今日免费额度，剩余 ${fmtNum(Math.max(0, (pd.dailyFreeLeft || 1) - 1))} 次）` : '免费（该应用首次授权）')}</div>
        <div class="btn-row" style="margin-top:10px">
          <button type="button" class="btn btn-primary btn-sm" data-action="confirm-extauth" data-approve="true" data-value="${esc(pd.code)}">确认授权</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="confirm-extauth" data-approve="false" data-value="${esc(pd.code)}">拒绝</button>
        </div></div>` : ''}
    </div>
    <div class="card"><h3 class="card-title">我的授权记录</h3>
      ${grants.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>应用 / 设备</th><th>专用 Key</th><th>授权时间</th><th>最近使用</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${grants.map((g) => `<tr><td><strong>${esc(g.appName)}</strong><br><span class="muted" style="font-size:10.5px">${esc(g.deviceName || g.clientId)}</span></td>
        <td class="mono" style="font-size:11px">${esc(g.keyMask || g.keyName)}</td>
        <td>${fmtTime(g.createdAt)}</td><td>${fmtTime(g.lastUsedAt)}</td>
        <td><span class="tag ${g.revokedAt ? 'off' : (g.keyEnabled ? 'ok' : 'off')}">${g.revokedAt ? '已吊销' : (g.keyEnabled ? '有效' : 'Key 已禁用')}</span></td>
        <td>${g.revokedAt ? '—' : `<button type="button" class="btn btn-danger btn-sm" data-action="revoke-extauth" data-value="${esc(g.id)}">吊销</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">还没有外部应用授权记录</div>'}</div>`;
  } else if (state.userTab === 'batchjobs') {
    const jobs = state.userExtras.jobs?.jobs || [];
    content = `<div class="section-head"><div><h1>批量解析任务</h1><p>上传 txt / csv 清单或粘贴多行链接，后台并发解析并持久化进度，完成后可导出 ZIP / CSV / JSON</p></div>
      <span class="chip builtin">最多 100 条 / 次</span></div>
    <div class="card"><h3 class="card-title">提交批量任务</h3><p class="card-sub">每行一条链接或含链接文本，也支持 CSV（表头 url / text / link / 链接 / 分享链接 / 内容）与 JSON 行，# 开头为注释；每个成功解析的链接扣 1 积分，失败不扣费</p>
      <div class="field"><label>链接清单（txt / csv 内容）</label><textarea class="input" id="batchContent" rows="6" placeholder="https://www.bilibili.com/video/BV1xx411c7mD&#10;https://v.douyin.com/xxxxx/"></textarea></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-batch-job">提交批量任务</button></div>
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">我的批量任务（${jobs.length}）</h3><p class="card-sub">任务进度实时写入存储，刷新页面或重启后仍可查询；导出 ZIP 包含 summary.csv、results.json 与每条结果 JSON</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新任务</button></div>
      ${jobs.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>任务编号</th><th>状态</th><th>进度</th><th>成功 / 失败</th><th>创建时间</th><th>结果</th><th>导出 / 操作</th></tr></thead><tbody>
      ${jobs.map((j) => `<tr><td class="mono">${esc(String(j.id).slice(0, 12))}</td>
        <td><span class="tag ${j.status === 'done' ? 'ok' : j.status === 'failed' ? 'fail' : 'builtin'}">${esc(JOB_STATUS_LABEL[j.status] || j.status)}</span></td>
        <td>${fmtNum(j.done || 0)} / ${fmtNum(j.total || 0)}</td><td>${fmtNum(j.success || 0)} / ${fmtNum(j.failed || 0)}</td>
        <td>${fmtTime(j.createdAt)}</td>
        <td><details><summary>查看（${(j.results || []).length}）</summary><div style="max-width:340px;max-height:200px;overflow:auto;font-size:11px">
          ${(j.results || []).slice(0, 100).map((r) => `<div style="padding:3px 0;border-bottom:1px solid var(--border)"><span class="tag ${r.ok ? 'ok' : 'off'}">${r.ok ? '成功' : '失败'}</span> ${esc(r.platformName || '')} ${esc((r.title || r.input || '').slice(0, 60))}<br><span class="muted">${esc((r.message || '').slice(0, 80))}</span></div>`).join('') || '<div class="muted">暂无结果</div>'}
        </div></details></td>
        <td><button type="button" class="btn btn-primary btn-sm" data-action="export-batch" data-value="${esc(j.id)}" data-format="zip">ZIP</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="export-batch" data-value="${esc(j.id)}" data-format="csv">CSV</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="export-batch" data-value="${esc(j.id)}" data-format="json">JSON</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无批量任务</div>'}</div>`;
  } else if (state.userTab === 'shares') {
    const shares = state.userExtras.shares?.shares || [];
    content = `<div class="section-head"><div><h1>分享管理</h1><p>把解析结果生成短链分享页（标题 / 封面 / 直链 / 二维码），可设置有效期并随时删除</p></div>
      <span class="chip builtin">${shares.length} 条分享</span></div>
    <div class="card"><h3 class="card-title">创建分享</h3><p class="card-sub">填写直链与标题即可生成分享页；调用 media.parse / media.share 接口时传 share: true 也会自动生成分享</p>
      <div class="form-grid">
        <div class="field"><label>标题</label><input class="input" id="shareTitle" placeholder="例如：示例视频" /></div>
        <div class="field"><label>视频 / 音频 / 图片直链</label><input class="input mono" id="shareUrl" placeholder="https://..." /></div>
        <div class="field"><label>封面图地址（可选）</label><input class="input mono" id="shareCover" placeholder="https://..." /></div>
        <div class="field"><label>有效期（小时，0 = 永久，最长 720）</label><input class="input" id="shareHours" type="number" min="0" max="720" value="168" /></div>
        <div class="field"><label>访问密码（可选，最长 64 位）</label><input class="input" id="sharePassword" maxlength="64" placeholder="留空表示公开访问" autocomplete="off" /></div>
        <div class="field"><label>最大浏览次数（0 = 不限）</label><input class="input" id="shareMaxViews" type="number" min="0" max="100000" value="0" /></div>
        <div class="field"><label>备注（可选）</label><input class="input" id="shareNote" placeholder="分享备注" /></div>
        <div class="field"><label>简介（可选）</label><input class="input" id="shareDesc" placeholder="作品简介" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-share">生成分享链接</button></div>
      <div id="shareCreatedSlot"></div>
    </div>
    <div class="card"><h3 class="card-title">我的分享（${shares.length}）</h3>
      ${shares.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>标题 / 备注</th><th>平台</th><th>创建时间</th><th>有效期</th><th>浏览</th><th>操作</th></tr></thead><tbody>
      ${shares.map((s) => `<tr><td><strong>${esc(s.title || '未命名分享')}</strong> ${s.hasPassword ? '<span class="tag builtin">密码保护</span>' : ''} ${s.limitReached ? '<span class="tag off">已达浏览上限</span>' : (s.maxViews ? `<span class="tag builtin">限 ${fmtNum(s.maxViews)} 次</span>` : '')}<br><span class="muted" style="font-size:10.5px">${esc(s.note || s.author || '')}</span></td>
        <td>${esc(s.platformName || '—')}</td><td>${fmtTime(s.createdAt)}</td>
        <td>${s.expiresAt ? (s.expired ? `<span class="tag off">已过期</span>` : `<span class="tag ok">至 ${fmtTime(s.expiresAt)}</span>`) : '<span class="tag builtin">永久</span>'}</td>
        <td>${fmtNum(s.views || 0)}</td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(`${location.origin}${s.path}`)}">复制短链</button>
          <a class="btn btn-soft btn-sm" href="${esc(s.path)}" target="_blank" rel="noopener">打开</a>
          <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(`${location.origin}/api/share/${s.code}/qr.svg`)}">复制二维码</button>
          <a class="btn btn-soft btn-sm" href="/api/share/${esc(s.code)}/qr.svg?size=160" target="_blank" rel="noopener">二维码</a>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete-share" data-value="${esc(s.code)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">还没有分享，创建一个吧</div>'}</div>`;
  } else if (state.userTab === 'tasks') {
    const tasks = state.userExtras.tasks?.tasks || [];
    content = `<div class="card"><h3 class="card-title">新增定时监控任务</h3><p class="card-sub">定时解析订阅链接并按 Webhook 推送变更</p>
      <div class="form-grid"><div class="field"><label>任务名称</label><input class="input" id="taskName" placeholder="例如：每日热榜" /></div>
      <div class="field"><label>链接或含链接文本</label><input class="input" id="taskText" placeholder="https://..." /></div>
      <div class="field"><label>间隔（分钟）</label><input class="input" id="taskInterval" type="number" min="5" value="60" /></div></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-task">创建任务</button></div>
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">我的任务（${tasks.length}）</h3><p class="card-sub">失败自动重试最多 3 次，保留最近 50 条执行日志</p></div></div>
      ${tasks.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>名称</th><th>间隔</th><th>上次运行 / 结果</th><th>执行日志</th><th>操作</th></tr></thead><tbody>
      ${pageSlice(tasks, 'user-tasks').items.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.intervalMinutes} 分钟</td>
        <td>${fmtTime(t.lastRunAt)}<br><span class="tag ${t.lastResult?.ok ? 'ok' : 'off'}">${t.lastResult?.ok ? '成功' : '失败'}</span></td>
        <td><details><summary>查看（${(t.history || []).length}）</summary><div style="max-width:320px;max-height:180px;overflow:auto;font-size:11px">
          ${(t.history || []).slice(0, 15).map((h) => `<div style="padding:3px 0;border-bottom:1px solid var(--border)">${fmtTime(h.at)} · <span class="tag ${h.ok ? 'ok' : 'off'}">${h.ok ? '成功' : '失败'}</span>${h.changed ? ' · 有变化' : ''}${h.attempt > 1 ? ` · 第${h.attempt}次` : ''}<br><span class="muted">${esc((h.message || '').slice(0, 120))}</span></div>`).join('') || '<div class="muted">暂无日志</div>'}
        </div></details></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="run-task" data-value="${esc(t.id)}">立即运行</button>
        <button type="button" class="btn btn-danger btn-sm" data-action="delete-task" data-value="${esc(t.id)}">删除</button></td></tr>`).join('')}
    </tbody></table></div>${pagerHtml('user-tasks', pageSlice(tasks, 'user-tasks'))}` : '<div class="empty">暂无定时任务</div>'}</div>`;
  } else if (state.userTab === 'cache') {
    const c = state.userExtras.cache || {};
    const entries = c.entries ?? c.size ?? 0;
    const hitRate = typeof c.hitRate === 'number' ? c.hitRate : 0;
    content = `<div class="section-head"><div><h1>缓存管理</h1><p>热点结果缓存状态与命中统计</p></div>
      <span class="chip builtin">命中按实时价 5% 计费</span></div>
    <div class="grid-stats">
      <div class="stat-card"><small>缓存条目</small><strong>${fmtNum(entries)}</strong><small>上限 ${fmtNum(c.max ?? 300)} 条</small></div>
      <div class="stat-card"><small>累计命中次数</small><strong>${fmtNum(c.hits ?? 0)}</strong><small>未命中 ${fmtNum(c.misses ?? 0)} 次</small></div>
      <div class="stat-card"><small>命中率</small><strong>${fmtNum(hitRate)}%</strong><small>LRU 自动淘汰</small></div>
      <div class="stat-card"><small>有效期</small><strong>${fmtNum(Math.round((c.ttlMs ?? 300000) / 60000))} 分钟</strong><small>相同链接不重复请求远端</small></div>
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">热点缓存</h3><p class="card-sub">相同链接在有效期内直接命中缓存，命中按实时价的 5% 扣费（精确到 0.0001）；清空后下次解析重新生成</p></div>
      <button type="button" class="btn btn-danger btn-sm" data-action="clear-cache">清空缓存</button></div></div>`;
  } else if (state.userTab === 'downloads') {
    const items = state.userExtras['proxy-tasks']?.items || [];
    content = `<div class="section-head"><div><h1>下载任务中心</h1><p>浏览器直连与代理下载历史、文件大小、流量与积分消耗，支持一键重新下载</p></div>
      <button type="button" class="btn btn-danger btn-sm" data-action="clear-proxy-tasks">清空记录</button></div>
    <div class="card">${items.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>文件 / 时间</th><th>方式</th><th>大小</th><th>线程</th><th>消耗积分</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${pageSlice(items, 'user-downloads').items.map((t) => `<tr>
        <td style="overflow-wrap:anywhere"><strong>${esc(t.filename || '下载文件')}</strong><br><span class="muted" style="font-size:10.5px">${fmtTime(t.at)}</span></td>
        <td><span class="tag ${t.mode === 'direct' ? 'ok' : 'builtin'}">${t.mode === 'direct' ? '浏览器直连' : '代理下载'}</span></td>
        <td>${fmtNum(Math.round(((t.sent || 0) / 1048576) * 100) / 100)} MB</td>
        <td>${t.mode === 'direct' ? '—' : (t.threads || 1)}</td>
        <td>${fmtNum(roundCredits(t.creditsCost || 0))}</td>
        <td><span class="tag ${t.status === 'done' ? 'ok' : 'off'}">${t.status === 'done' ? '已完成' : '部分完成'}</span></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="proxy-info" data-url="${esc(t.url || '')}" data-platform="${esc(t.platform || '')}">重新下载</button></td></tr>`).join('')}
    </tbody></table></div>${pagerHtml('user-downloads', pageSlice(items, 'user-downloads'))}` : '<div class="empty">暂无下载记录</div>'}</div>`;
  } else if (state.userTab === 'profile') {
    content = `<div class="card"><h3 class="card-title">个人资料</h3>
      <div class="kv-table"><table><tbody>
        <tr><td>用户名</td><td>${esc(state.user.username)}</td></tr>
        <tr><td>用户编号（注册顺序，账号文件名）</td><td class="mono">#${esc(String(state.user.no || '—'))}${state.user.role === 'admin' ? '（系统账号）' : ''}</td></tr>
        <tr><td>用户 UID（8 位唯一）</td><td class="mono">${esc(state.user.uid || '—')} <button type="button" class="btn btn-soft btn-sm" style="margin-left:8px" data-action="copy" data-value="${esc(state.user.uid || '')}">复制</button></td></tr>
        <tr><td>角色</td><td>${state.user.role === 'admin' ? '管理员' : '普通用户'}</td></tr>
        <tr><td>邮箱</td><td>${esc(state.user.email || '未绑定')}</td></tr>
        <tr><td>积分余额</td><td>${fmtNum(state.user.credits)}</td></tr>
        <tr><td>我的邀请码</td><td class="mono">${esc(state.user.inviteCode || '—')} <button type="button" class="btn btn-soft btn-sm" style="margin-left:8px" data-action="copy" data-value="${esc(state.user.inviteCode || '')}">复制</button></td></tr>
        <tr><td>已邀请好友</td><td>${fmtNum(state.user.invitedCount || 0)} 人</td></tr>
        <tr><td>推广关系</td><td>${state.user.affiliateBy ? `已绑定上级推广码 <span class="mono">${esc(state.user.affiliateBy)}</span>` : '未绑定推广人'}</td></tr>
        <tr><td>账号 QPS</td><td>${fmtNum(state.user.qps)} 次/分 <span class="muted">${state.user.qpsCustom ? '（单独设置）' : '（跟随全局 / 用户组）'}</span></td></tr>
      </tbody></table></div>
    </div>
    <div class="card"><h3 class="card-title">安全与访问</h3><p class="card-sub">两步验证（2FA）与登录保护</p>
      <div class="switch-row"><div><strong>两步验证 2FA</strong><small>${state.user.twoFactorEnabled ? '已启用，登录需输入动态验证码' : '未启用，建议开启以提升账号安全'}</small></div>
        <button type="button" class="btn btn-soft btn-sm" data-action="setup-2fa">${state.user.twoFactorEnabled ? '关闭 2FA' : '启用 2FA'}</button></div>
      <div id="twoFaSlot"></div>
    </div>`;
  } else {
    const logsP = pageSlice(s.logs, 'user-logs');
    content = `<div class="card"><div class="section-head"><div><h2 class="card-title">调用日志</h2><p class="card-sub">最近 ${fmtNum(s.logs.length)} 条个人调用记录（上限 200 条 · 1 个分片文件，超出自动清除旧文件）· 每页 ${PAGE_SIZE} 条</p></div>
      <button type="button" class="btn btn-danger btn-sm" data-action="clear-user-logs">清空日志</button></div>
      ${s.logs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>接口</th><th>状态</th><th>积分</th><th>耗时</th><th>说明</th></tr></thead><tbody>
      ${logsP.items.map((l) => `<tr><td>${fmtTime(l.at)}</td><td class="mono">${esc(l.api)}</td>
        <td><span class="tag ${l.ok ? 'ok' : 'fail'}">${l.status} ${esc(l.code)}</span></td><td>${l.creditsCost || 0}</td><td>${l.elapsedMs || 0}ms</td>
        <td title="${esc(l.message)}">${esc((l.message || '').slice(0, 40))}</td></tr>`).join('')}
      </tbody></table></div>${pagerHtml('user-logs', logsP)}` : '<div class="empty">暂无调用记录</div>'}</div>`;
  }

  return content;
}

/* ───────────── 管理后台 ───────────── */

function dtLocal(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const GROUP_EXP_PRESETS = [['', '永久'], ['7', '7 天'], ['30', '30 天'], ['90', '90 天'], ['180', '180 天'], ['365', '365 天'], ['custom', '自定义']];

function groupRowHtml(g, readonly = false, globalSettings = {}) {
  const dt = (ts) => ts ? new Date(ts).toISOString().slice(0, 16) : '';
  if (readonly) {
    return `<tr>
      <td class="mono" style="font-size:11px">default <span class="tag off">默认</span></td>
      <td><strong>默认用户组</strong></td>
      <td>1（不打折）</td>
      <td>${esc(globalSettings.defaultQps ?? 30)} <span class="muted">（跟随全局）</span></td>
      <td>5 <span class="muted">（默认并发）</span></td>
      <td class="muted">不限</td>
      <td class="muted">不限</td>
      <td class="muted">跟随全局</td>
      <td>${esc(globalSettings.cacheCostFactor ?? 0.05)}</td>
      <td>2 <span class="muted">（普通用户上限）</span></td>
      <td class="muted">按用户设置</td>
      <td>—</td>
    </tr>`;
  }
  const field = (k, v, type = 'number', extra = '') => `<input class="input" style="width:86px;padding:4px 6px" type="${type}" data-gid="${esc(g.id)}" data-gfield="${k}" value="${esc(v ?? '')}" ${extra} />`;
  return `<tr>
    <td class="mono" style="font-size:11px">${esc(g.id)}</td>
    <td>${field('name', g.name, 'text')}</td>
    <td>${field('discount', g.discount, 'number', 'min="0.0001" max="1" step="0.0001"')}</td>
    <td>${field('rateLimit', g.rateLimit, 'number', 'min="0"')}</td>
    <td>${field('concurrency', g.concurrency, 'number', 'min="0"')}</td>
    <td>${field('dailyCalls', g.dailyCalls, 'number', 'min="0"')}</td>
    <td>${field('dailyCredits', g.dailyCredits, 'number', 'min="0" step="0.0001"')}</td>
    <td>${field('maxKeys', g.maxKeys, 'number', 'min="0"')}</td>
    <td>${field('cacheFactor', g.cacheFactor, 'number', 'min="0.0001" max="1" step="0.0001"')}</td>
    <td>${field('proxyThreads', g.proxyThreads, 'number', 'min="0" max="10" title="0=跟随默认2；管理员组可设1-10"')}</td>
    <td class="muted">按用户设置</td>
    <td><button type="button" class="btn btn-danger btn-sm" data-action="delete-group" data-value="${esc(g.id)}">删除</button></td>
  </tr>`;
}

function discountRowHtml(d, platformNames = []) {
  const dt = (ts) => ts ? new Date(ts).toISOString().slice(0, 16) : '';
  const field = (k, v, type = 'text', extra = '') => `<input class="input" style="width:110px;padding:4px 6px" type="${type}" data-did="${esc(d.id)}" data-dfield="${k}" value="${esc(v ?? '')}" ${extra} />`;
  const selected = (d.platforms || [])[0] || '';
  const options = ['<option value="">全部平台</option>', ...platformNames.map((n) => `<option value="${esc(n)}" ${n === selected ? 'selected' : ''}>${esc(n)}</option>`)].join('');
  return `<tr>
    <td class="mono" style="font-size:10.5px">${esc(d.id)}</td>
    <td>${field('name', d.name)}</td>
    <td>${field('multiplier', d.multiplier, 'number', 'min="0.0001" max="1" step="0.0001"')}</td>
    <td><select class="input" style="width:150px;padding:4px 6px" data-did="${esc(d.id)}" data-dfield="platform">${options}</select><div class="muted" style="font-size:10px">留空=全部平台</div></td>
    <td>${field('startsAt', dt(d.startsAt), 'datetime-local')}</td>
    <td>${field('endsAt', dt(d.endsAt), 'datetime-local')}</td>
    <td>${field('note', d.note)}</td>
    <td><button type="button" class="btn btn-danger btn-sm" data-action="delete-discount" data-value="${esc(d.id)}">删除</button></td>
  </tr>`;
}

function illegalPathsCardHtml() {
  const illegal = state.userExtras['illegal-paths'] || {};
  const ipaths = Array.isArray(illegal.paths) ? illegal.paths : [];
  return `<div class="card"><div class="section-head"><div><h3 class="card-title">非法路径访问记录（${illegal.total || 0}）</h3><p class="card-sub">记录 404 探测与扫描行为，支持一键拉黑来源 IP；全站日志保留 2000 条，每文件 200 条分片</p></div></div>
      ${ipaths.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>路径</th><th>次数</th><th>来源 IP</th><th>最近访问</th><th>操作</th></tr></thead><tbody>
        ${pageSlice(ipaths, 'illegal-paths').items.map((x) => `<tr><td class="mono" style="overflow-wrap:anywhere">${esc(x.path)}</td><td>${x.count}</td>
          <td class="mono" style="font-size:11px;overflow-wrap:anywhere">${esc((x.ips || []).slice(0, 3).join('、'))}${(x.ips || []).length > 3 ? ` 等 ${x.ips.length} 个` : ''}</td>
          <td>${fmtTime(x.lastAt)}</td>
          <td>${(x.ips || []).slice(0, 2).map((ip) => `<button type="button" class="btn btn-soft btn-sm" data-action="ban-ip" data-value="${esc(ip)}">拉黑 ${esc(ip)}</button>`).join(' ')}</td></tr>`).join('')}
      </tbody></table></div>${pagerHtml('illegal-paths', pageSlice(ipaths, 'illegal-paths'))}` : '<div class="empty">暂无非法路径访问</div>'}
    </div>`;
}

function renderAdminGroups() {
  const s = state.adminState;
  const st = s.settings || {};
  const groups = [{ id: 'default', name: '默认用户组', discount: 1, rateLimit: 0, concurrency: 5, dailyCalls: 0, dailyCredits: 0, maxKeys: 0, cacheFactor: st.cacheCostFactor ?? 0.05, expiresAt: 0 }, ...(Array.isArray(st.groups) ? st.groups : [])];
  const discounts = Array.isArray(st.discounts) ? st.discounts : [];
  const platformNames = [...new Set((s.apis?.[0]?.platforms || []).map((p) => p?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const users = Array.isArray(s.users) ? s.users : [];
  const banned = Array.isArray(s.bannedIps) ? s.bannedIps : [];
  return `<div class="section-head"><div><h1>用户组与折扣</h1><p>按用户组设置专属折扣、QPS、并发、额度；到期时间为「用户在组内的到期时间」，到期后该用户自动回退默认组</p></div>
      <span class="chip builtin">精确到 0.0001</span></div>
    <div class="warn-box" style="margin-bottom:14px">默认用户组<strong>永久有效、不可删除</strong>，其 QPS 跟随「全局设置 → 新用户 QPS（当前 ${esc(st.defaultQps ?? 30)}）」，折扣为 1（不打折）；自定义组填 <strong>0 表示跟随全局 / 不限</strong>。推荐配置维度：<strong>① 折扣（0.8=8折）② QPS ③ 并发 ④ 日调用 ⑤ 日积分 ⑥ Key上限 ⑦ 缓存系数 ⑧ 代理权限 ⑨ 用户在组内到期时间</strong>。普通用户默认归属「默认用户组」，需管理员在下方手动移动；<strong>到期时间按用户单独设置</strong>，可用下拉一键选择时长，到期后仅该用户回退默认组，不影响同组其他成员。</div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">用户组</h3><p class="card-sub">自定义组修改后点击「保存用户组」；组内到期时间请在下方「用户归属」中按用户设置</p></div>
        <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="add-group">新增用户组</button>
        <button type="button" class="btn btn-primary btn-sm" data-action="save-groups">保存用户组</button></div></div>
      <div class="table-wrap table-scroll"><table class="data"><thead><tr><th>ID</th><th>名称</th><th>折扣</th><th>QPS/分</th><th>并发</th><th>日调用</th><th>日积分</th><th>Key上限</th><th>缓存系数</th><th>代理线程</th><th>组内到期</th><th>操作</th></tr></thead>
        <tbody id="groupRows">${groups.map((g) => groupRowHtml(g, g.id === 'default', st)).join('')}</tbody></table></div>
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">用户归属（手动移动）</h3><p class="card-sub">选择用户组与到期时间后点「保存归属」；快捷下拉可一键选择时长，留空=永久</p></div></div>
      <div class="table-wrap table-scroll"><table class="data"><thead><tr><th>用户名</th><th>角色</th><th>当前用户组</th><th>一键选择到期时间</th><th>组内到期时间</th><th>操作</th></tr></thead><tbody>
        ${users.map((u) => `<tr><td>${esc(u.username)}</td><td>${esc(u.role)}</td>
          <td><select class="input" id="groupOf-${esc(u.id)}">${groups.map((g) => `<option value="${esc(g.id)}" ${(u.groupId || 'default') === g.id ? 'selected' : ''}>${esc(g.name)} (${esc(g.id)})</option>`).join('')}</select></td>
          <td><select class="input" id="groupPreset-${esc(u.id)}" data-group-preset="${esc(u.id)}">${GROUP_EXP_PRESETS.map(([k, label]) => `<option value="${k}">${label}</option>`).join('')}</select></td>
          <td><input class="input" style="min-width:160px" type="datetime-local" id="groupExp-${esc(u.id)}" value="${esc(dtLocal(u.groupExpiresAt))}" /></td>
          <td><button type="button" class="btn btn-soft btn-sm" data-action="assign-group" data-value="${esc(u.id)}">保存归属</button></td></tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">平台折扣活动</h3><p class="card-sub">下拉选择指定平台或全部平台，可设持续时间；与用户组折扣不叠加、取折扣更高者，精确到 0.0001</p></div>
        <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="add-discount">新增折扣</button>
        <button type="button" class="btn btn-primary btn-sm" data-action="save-discounts">保存折扣</button></div></div>
      <div class="table-wrap table-scroll"><table class="data"><thead><tr><th>ID</th><th>名称</th><th>乘数(0.5=5折)</th><th>适用平台</th><th>开始时间</th><th>结束时间</th><th>备注</th><th>操作</th></tr></thead>
        <tbody id="discountRows">${discounts.map((d) => discountRowHtml(d, platformNames)).join('')}</tbody></table></div>
    </div>
    <div class="card"><h3 class="card-title">下载与缓存计费</h3><p class="card-sub">浏览器直连由用户浏览器直接请求 CDN、不消耗服务器流量，按文件大小收服务费；原有代理下载按实际传输字节扣费、不提前扣、不多扣且无缓存；缓存命中按实时价 5% 自动计算，随接口价格 / 折扣实时更新</p>
      <div class="form-grid">
        <div class="field"><label>开启下载服务（直连 + 代理）</label><select class="input" data-psetting="proxyEnabled"><option value="true" ${st.proxyEnabled !== false ? 'selected' : ''}>开启</option><option value="false" ${st.proxyEnabled === false ? 'selected' : ''}>关闭</option></select></div>
        <div class="field"><label>浏览器直连服务费 / MB</label><input class="input" type="number" min="0.0001" step="0.0001" data-psetting="directCreditPerMB" value="${st.directCreditPerMB ?? 0.1}" /></div>
        <div class="field"><label>原有代理下载积分 / MB</label><input class="input" type="number" min="0.0001" step="0.0001" data-psetting="proxyCreditPerMB" value="${st.proxyCreditPerMB ?? 1}" /></div>
        <div class="field"><label>单文件上限（MB）</label><input class="input" type="number" min="1" step="1" data-psetting="proxyMaxMB" value="${st.proxyMaxMB ?? 500}" /></div>
        <div class="field"><label>缓存命中系数（自动，随实时价更新）</label><input class="input" id="autoCacheFactor" value="${fmtNum(st.cacheCostFactor ?? 0.05)}（当前缓存价 ${fmtNum(roundCredits((state.publicSettings?.pricing?.apiPrices?.['media.parse']?.listedCost ?? 0) * (st.cacheCostFactor ?? 0.05)))} 积分/次）" disabled /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="save-pricing">保存计费设置</button></div>
    </div>
    <div class="card"><div class="section-head"><div><h3 class="card-title">积分有效期与到期策略</h3><p class="card-sub">按来源自由调整有效天数（1-3650），修改后对新入账积分生效；套餐到期策略与低余额预警可实时调整</p></div>
        <button type="button" class="btn btn-primary btn-sm" data-action="save-ttl-policy">保存有效期策略</button></div>
      <div class="form-grid">
        ${[['checkin', '签到积分（天）'], ['invite', '邀请积分（天）'], ['register', '注册赠送（天）'], ['plan', '套餐积分（天）'], ['other', '其他积分（天）']].map(([k, label]) => `<div class="field"><label>${label}</label><input class="input" type="number" min="1" max="3650" data-ttl="${k}" value="${Number(st.creditTtlDays?.[k] ?? ({ checkin: 7, invite: 90, register: 90, plan: 30, other: 30 })[k])}" /></div>`).join('')}
        <div class="field"><label>套餐到期策略</label><select class="input" id="planExpirePolicy">
          <option value="downgrade" ${(st.planExpirePolicy || 'downgrade') === 'downgrade' ? 'selected' : ''}>到期降级免费套餐</option>
          <option value="extend_free" ${st.planExpirePolicy === 'extend_free' ? 'selected' : ''}>到期自动免费续期 1 个月</option>
          <option value="notify_only" ${st.planExpirePolicy === 'notify_only' ? 'selected' : ''}>仅提醒，不自动变更</option>
        </select></div>
        <div class="field"><label>低余额预警阈值（积分）</label><input class="input" type="number" min="0" step="0.0001" id="lowCreditAlert" value="${Number(st.lowCreditAlert ?? 50)}" /></div>
      </div>
    </div>
    <div class="card"><h3 class="card-title">IP 自动封禁（1 小时后自动解除）</h3><p class="card-sub">连续登录失败达阈值自动封禁 1 小时，管理员可在此提前解除</p>
      ${banned.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>IP</th><th>类型</th><th>到期时间</th><th>操作</th></tr></thead><tbody>
        ${banned.map((b) => `<tr><td class="mono">${esc(b.ip)}</td><td>${b.manual ? '手动永久' : '自动临时'}</td>
          <td>${b.until ? esc(fmtTime(b.until)) + `（剩余 ${Math.ceil(b.remainingMs / 60000)} 分钟）` : '永久'}</td>
          <td><button type="button" class="btn btn-soft btn-sm" data-action="unban-ip" data-value="${esc(b.ip)}">提前解除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">当前无封禁 IP</div>'}
    </div>
    ${illegalPathsCardHtml()}`;
}

function backupConfigCardHtml(b, backups) {
  const st = b.state || {};
  const statusLabel = { ok: '全部成功', local: '仅本地成功', partial: '远端失败', failed: '备份失败' }[st.lastStatus] || '尚未执行';
  const statusCls = st.lastStatus === 'ok' ? 'ok' : st.lastStatus === 'failed' || st.lastStatus === 'partial' ? 'fail' : '';
  const remoteTarget = b.remoteType === 'dir' ? (b.remoteDir || '') : (b.remoteUrl || '');
  return `<div class="card" style="margin-top:16px"><h3 class="card-title">远程自动备份</h3>
    <p class="card-sub">每天 ${esc(b.time || '04:00')} 自动备份 1 次（data / .env / config.json 打包为 .tar.gz），本地与远端各最多保留 ${esc(String(b.maxCount || 14))} 份，超出自动轮转删除</p>
    <div class="grid-stats">
      <div class="stat-card"><small>自动备份</small><strong style="font-size:17px">${b.enabled ? '已开启' : '已关闭'}</strong><small>每天 ${esc(b.time || '04:00')} · 保留 ${esc(String(b.maxCount || 14))} 份</small></div>
      <div class="stat-card"><small>远端目标</small><strong style="font-size:17px">${esc(String(b.remoteType || 'none').toUpperCase())}</strong><small>${esc(b.remoteBucket || remoteTarget || '仅本地备份')}</small></div>
      <div class="stat-card"><small>上次执行</small><strong style="font-size:15px">${esc(fmtTime(st.lastRunAt))}</strong><small><span class="tag ${statusCls}">${statusLabel}</span>${st.lastError ? ` · ${esc(String(st.lastError).slice(0, 60))}` : ''}</small></div>
      <div class="stat-card"><small>下次执行</small><strong style="font-size:15px">${b.enabled ? esc(fmtTime(b.nextRunAt)) : '—'}</strong><small>累计 ${esc(String(st.runs || 0))} 次 · 失败 ${esc(String(st.failures || 0))} 次</small></div>
    </div>
    <div class="form-grid" style="max-width:820px;margin-top:14px">
      <div class="field"><label>自动备份开关</label><select class="input" id="bkEnabled"><option value="true" ${b.enabled ? 'selected' : ''}>开启（每天定时）</option><option value="false" ${!b.enabled ? 'selected' : ''}>关闭</option></select></div>
      <div class="field"><label>每天备份时间（服务器本地时间）</label><input class="input" type="time" id="bkTime" value="${esc(b.time || '04:00')}" /></div>
      <div class="field"><label>最多保留份数（1~100）</label><input class="input" type="number" id="bkMaxCount" min="1" max="100" value="${esc(String(b.maxCount || 14))}" /></div>
      <div class="field"><label>远端类型</label><select class="input" id="bkRemoteType">
        ${[['none', '仅本地（不传远端）'], ['dir', '已挂载远端目录 / NAS'], ['webdav', 'WebDAV'], ['s3', 'S3 兼容对象存储（OSS/COS/MinIO/R2）'], ['ssh', 'SSH / SCP（密钥免密）']]
          .map(([k, label]) => `<option value="${k}" ${(b.remoteType || 'none') === k ? 'selected' : ''}>${label}</option>`).join('')}
      </select></div>
      <div class="field" style="grid-column:1/-1"><label>远端地址 / 挂载路径（按远端类型填写）</label><input class="input" id="bkRemoteTarget" value="${esc(remoteTarget)}" placeholder="dir: /mnt/nas/backup · webdav: https://dav.example.com/ · s3: https://oss-cn-hongkong.aliyuncs.com · ssh: user@host:/backup" /></div>
      <div class="field"><label>用户名 / AccessKey ID</label><input class="input" id="bkRemoteUser" value="${esc(b.remoteUser || '')}" placeholder="WebDAV 用户名 / S3 AccessKey" /></div>
      <div class="field"><label>密码 / SecretAccessKey${b.hasRemotePass ? '（已配置，留空则不修改）' : ''}</label><input class="input" type="password" id="bkRemotePass" autocomplete="new-password" placeholder="${b.hasRemotePass ? '已保存，留空保持原值' : 'WebDAV 密码 / S3 SecretKey'}" /></div>
      <div class="field"><label>存储桶（S3）</label><input class="input" id="bkRemoteBucket" value="${esc(b.remoteBucket || '')}" placeholder="my-backups" /></div>
      <div class="field"><label>区域（S3）</label><input class="input" id="bkRemoteRegion" value="${esc(b.remoteRegion || 'us-east-1')}" /></div>
      <div class="field"><label>SSH 私钥路径（ssh 类型必填）</label><input class="input" id="bkRemoteKey" value="${esc(b.remoteKey || '')}" placeholder="/root/.ssh/id_ed25519" /></div>
      <div class="field"><label>SSH 端口 / 远端子目录前缀</label><div style="display:flex;gap:8px"><input class="input" id="bkRemotePort" type="number" min="1" max="65535" style="width:96px" value="${esc(String(b.remotePort || 22))}" /><input class="input" id="bkRemotePrefix" value="${esc(b.remotePrefix || 'parseflow-backups')}" /></div></div>
    </div>
    <div class="btn-row" style="margin-top:12px">
      <button type="button" class="btn btn-primary btn-sm" data-action="bk-save">保存备份配置</button>
      <button type="button" class="btn btn-soft btn-sm" data-action="bk-test">测试远端连接</button>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-backup">立即备份并同步远端</button>
    </div>
    ${state.backupTest ? `<div class="sys-log ${state.backupTest.ok ? '' : 'err'}">${esc(state.backupTest.message)}</div>` : ''}
    <div class="warn-box" style="margin-top:12px">备份包包含 .env 与 data/ 中的密钥、用户数据，请仅上传到可信的私密远端并优先使用 HTTPS / SSH 加密传输；备份时间、保留份数与远端配置保存在 .env，修改后立即生效，无需重启。${st.lastArchive ? ` 最近归档：<span class="mono">${esc(st.lastArchive)}</span>` : ''} ${backups.length ? ` 本地可恢复：<span class="mono">${esc(backups.slice(0, 3).join('、'))}</span>` : ''}</div>
  </div>`;
}

function renderAdmin() {
  if (state.user?.role !== 'admin') return app.innerHTML = `<div class="section-head"><div><h1>管理后台</h1><p>仅管理员可访问</p></div></div>
    <div class="card"><div class="empty">无管理员权限<a class="btn btn-soft btn-sm" style="margin-left:12px" href="/">返回前台</a></div></div>`;
  const s = state.adminState;
  if (!s) return app.innerHTML = '<div class="card">正在加载…</div>';
  let content = '';
  if (state.adminTab === 'overview') {
    const an = state.userExtras.analytics || {};
    content = `<div class="section-head"><div><h1>概览</h1><p>全站用量、引擎与密钥状态</p></div><span class="chip builtin">开发阶段</span></div>
    <div class="ov-grid">
      ${ovKpi('累计请求', fmtNum(an.total ?? s.stats.successCalls + s.stats.failedCalls), `成功 ${fmtNum(an.success ?? s.stats.successCalls)} · 失败 ${fmtNum(an.failed ?? s.stats.failedCalls)}`, sparkBars(an.daily))}
      ${ovKpi('成功率', `${an.successRate ?? 0}%`, `平均耗时 ${fmtNum(an.avgElapsedMs ?? 0)}ms`)}
      ${ovKpi('注册用户 / 密钥', `${fmtNum(s.stats.userCount)} / ${fmtNum(s.stats.keyCount)}`, `积分消耗 ${fmtNum(an.creditsUsed ?? 0)}`)}
      <div class="ov-quota"><div class="q-title"><span>服务状态</span><span class="tag ok">在线</span></div>
        <div class="q-num">${esc(s.version)}</div><div class="q-foot">本地解析 · 8 + 45 平台</div>
        <button type="button" class="btn btn-primary btn-sm" data-action="atab" data-value="settings">全局设置 →</button></div>
    </div>
    <div class="grid-stats" style="margin-top:14px">
      <div class="stat-card"><small>注册用户</small><strong>${fmtNum(s.stats.userCount)}</strong></div>
      <div class="stat-card"><small>API Key 总数</small><strong>${fmtNum(s.stats.keyCount)}</strong></div>
      <div class="stat-card"><small>成功调用</small><strong>${fmtNum(s.stats.successCalls)}</strong></div>
      <div class="stat-card"><small>失败调用</small><strong>${fmtNum(s.stats.failedCalls)}</strong></div>
    </div>
    <div class="card" style="margin-top:16px"><div class="section-head"><div><h3 class="card-title">实时流量看板（近 60 分钟）</h3><p class="card-sub">按分钟统计请求量、p95 延迟与 5xx；近 5 分钟 QPS 实时反映当前负载</p></div>
        <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button></div>
      ${(() => { const rt = state.userExtras.realtime || {}; const mins = rt.minutes || []; const max = Math.max(1, ...mins.map((m) => m.calls));
        return `<div class="grid-stats">
          <div class="stat-card"><small>近 5 分钟 QPS</small><strong>${fmtNum(rt.qps5m ?? 0)}</strong><small>共 ${fmtNum(rt.calls5m ?? 0)} 次</small></div>
          <div class="stat-card"><small>p95 延迟</small><strong>${fmtNum(rt.p95Ms ?? 0)} ms</strong><small>近 60 分钟</small></div>
          <div class="stat-card"><small>5xx 错误</small><strong>${fmtNum(rt.err5xx5m ?? 0)}</strong><small>近 5 分钟</small></div>
          <div class="stat-card"><small>积分消耗</small><strong>${fmtNum(rt.credits60m ?? 0)}</strong><small>近 60 分钟</small></div>
        </div>
        <div class="table-wrap table-scroll" style="margin-top:12px"><div style="display:flex;align-items:flex-end;gap:3px;min-height:76px;min-width:420px;padding:6px 4px 0;background:var(--surface-soft);border-radius:8px;border:1px solid var(--border)">
          ${mins.map((m) => `<div title="${fmtTime(m.at)} · ${m.calls} 次 · p95 ${m.p95Ms}ms · 5xx ${m.err5xx}" style="flex:1;height:${m.calls ? Math.max(6, Math.round((m.calls / max) * 60)) : 4}px;background:${m.err5xx ? 'var(--danger)' : 'var(--primary)'};opacity:${m.calls ? 0.85 : 0.14};border-radius:3px 3px 0 0"></div>`).join('')}
        </div><div class="muted" style="display:flex;justify-content:space-between;font-size:11px;margin-top:4px"><span>60 分钟前</span><span>30 分钟前</span><span>现在</span></div>
        ${rt.calls5m === 0 ? '<p class="muted" style="font-size:11px;margin:6px 0 0">当前进程暂无实时请求（重启后从 0 开始累计，产生调用后自动刷新）</p>' : ''}</div>`; })()}
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">解析引擎状态</h3>
      <div class="switch-row"><div><strong>内置解析引擎</strong><small>${esc(s.engines.builtin.name)}</small></div><span class="tag ok">在线 · 8 平台</span></div>
      <div class="switch-row"><div><strong>本地扩展解析器</strong><small>${esc(s.engines.local.name)}</small></div>
        <span class="tag ok">在线 · ${s.engines.local.platforms} 平台</span></div>
      <div class="warn-box" style="margin-top:12px">全部解析在本机 Node.js 进程内完成，不调用任何第三方解析服务；无需配置上游地址或 API Key。</div>
    </div>
    <div class="card"><h3 class="card-title">全站 API Key（${s.keys.length}）</h3>
      ${s.keys.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>编号</th><th>名称</th><th>掩码</th><th>所属用户</th><th>调用</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${s.keys.map((k) => `<tr><td class="mono">#${esc(String(k.no || '—'))}</td><td>${esc(k.name)}</td><td class="mono">${esc(k.mask)}</td><td>${esc(s.users.find((u) => u.id === k.userId)?.username || '—')}</td><td>${fmtNum(k.calls)}</td>
        <td><span class="tag ${k.enabled ? 'ok' : 'off'}">${k.enabled ? '启用' : '禁用'}</span></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="admin-toggle-key" data-value="${esc(k.id)}">${k.enabled ? '禁用' : '启用'}</button>
        <button type="button" class="btn btn-danger btn-sm" data-action="admin-delete-key" data-value="${esc(k.id)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无密钥</div>'}
    </div>` + illegalPathsCardHtml();
  } else if (state.adminTab === 'users') {
    content = `<div class="card"><h3 class="card-title">新建用户</h3>
      <div class="form-grid"><div class="field"><label>用户名</label><input class="input" id="newUserName" placeholder="3-32 位字母数字" /></div>
      <div class="field"><label>密码（至少 6 位）</label><input class="input" id="newUserPass" type="password" /></div></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-user">创建用户</button>
        <button type="button" class="btn btn-soft" data-action="export" data-value="users">导出用户 CSV</button></div>
    </div>
    <div class="card"><h3 class="card-title">用户列表（${s.users.length}）</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>编号</th><th>用户名 / 邀请码</th><th>UID</th><th>角色</th><th>积分</th><th>QPS/分</th><th>状态</th><th>积分操作</th><th>操作</th></tr></thead><tbody>
      ${pageSlice(s.users, 'admin-users').items.map((u) => `<tr><td class="mono">#${esc(String(u.no || '—'))}</td><td>${esc(u.username)}${u.invitedCount ? ` <span class="muted">（已邀 ${u.invitedCount}）</span>` : ''}<br><span class="muted mono" style="font-size:10.5px">${esc(u.inviteCode || '—')}</span></td>
        <td class="mono">${esc(u.uid || '—')}</td>
        <td>${u.role === 'admin' ? '<span class="tag admin">管理员</span>' : '<span class="tag">用户</span>'}</td>
        <td class="mono">${fmtNum(u.credits)}</td><td>${u.qpsCustom ? `${fmtNum(u.qps)}（单独）` : `${fmtNum(s.settings?.defaultQps ?? 30)}（跟随全局）`}</td>
        <td><span class="tag ${u.enabled ? 'ok' : 'off'}">${u.enabled ? '正常' : '禁用'}</span></td>
        <td><input class="input" style="width:92px;padding:4px 8px" type="number" step="0.0001" id="creditDelta-${esc(u.id)}" placeholder="+100 / -50" />
          <button type="button" class="btn btn-soft btn-sm" data-action="adjust-credits" data-value="${esc(u.id)}">调整</button></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="toggle-user" data-value="${esc(u.id)}">${u.enabled ? '禁用' : '启用'}</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="admin-reset-pass" data-value="${esc(u.id)}" data-name="${esc(u.username)}">改密</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="open-plan" data-value="${esc(u.id)}" data-name="${esc(u.username)}">开通套餐</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="clear-user-perms" data-value="${esc(u.id)}" data-name="${esc(u.username)}">清除权限</button></td></tr>`).join('')}
      </tbody></table></div>${pagerHtml('admin-users', pageSlice(s.users, 'admin-users'))}
    </div>`;
  } else if (state.adminTab === 'groups') {
    content = renderAdminGroups();
  } else if (state.adminTab === 'invites') {
    const inv = state.userExtras.invites?.invites || [];
    const bill = state.userExtras.billing || {};
    const plans = bill.allPlans || bill.plans || [];
    const detail = state.inviteDetail;
    const rewardText = (i) => {
      if (i.rewardType === 'random') return `随机 ${fmtNum(i.creditsMin)}–${fmtNum(i.creditsMax)} 积分`;
      if (i.rewardType === 'package') return `${fmtNum(i.credits)} 积分 · ${i.packageDays || 0} 天`;
      if (i.rewardType === 'tiered') return `阶梯 ${(i.tiers || []).map((t) => t.credits).join('/')} 积分${i.packageDays ? ` · ${i.packageDays} 天` : ''}`;
      return `${fmtNum(i.credits)} 积分`;
    };
    const ruleText = (i) => (i.maxUses === 1 && i.perUserLimit === 1)
      ? '单次使用'
      : `总量 ${i.maxUses === 0 ? '不限' : fmtNum(i.maxUses)} · 每人 ${i.perUserLimit === 0 ? '不限' : fmtNum(i.perUserLimit)}`;
    const periodText = (i) => {
      if (!i.startsAt && !i.endsAt) return '长期';
      const f = (ts) => fmtTime(ts).replace(/:\d{2}$/, '');
      if (i.startsAt && i.endsAt) return `${f(i.startsAt)} ~ ${f(i.endsAt)}`;
      return i.startsAt ? `${f(i.startsAt)} 起` : `${f(i.endsAt)} 止`;
    };
    const audienceText = (i) => [...(i.audienceUsers || []), ...(i.audienceEmails || [])].join(' / ') || '—';
    content = `<div class="section-head"><div><h1>兑换码与套餐</h1><p>单次 / 总量多次 / 每用户限次 · 随机礼包 · 套餐有效期 · 阶梯奖励 · 限时 · 定向人群</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="export" data-value="invites">导出兑换码 CSV</button></div>
    <div class="card"><h3 class="card-title">生成兑换码</h3><p class="card-sub">用户在「用户中心 → 套餐与积分」输入兑换码即可领取奖励</p>
      <div class="form-grid">
        <div class="field"><label>每码积分（固定 / 套餐 / 阶梯默认值）</label><input class="input" id="inviteCredits" type="number" min="0.01" step="0.0001" value="100" /></div>
        <div class="field"><label>生成数量（1-50）</label><input class="input" id="inviteCount" type="number" min="1" max="50" value="1" /></div>
        <div class="field"><label>备注</label><input class="input" id="inviteNote" placeholder="例如：活动赠送" /></div>
      </div>
      <div class="form-grid" style="margin-top:4px">
        <div class="field"><label>使用规则</label><select class="input" id="inviteUsage">
          <option value="single">单次使用（整码仅可兑换 1 次）</option>
          <option value="total">多次使用（总量上限）</option>
          <option value="per_user">每用户限次（每人 N 次）</option>
          <option value="custom">自定义（同时限制总量与每人次数）</option>
        </select></div>
        <div class="field"><label>总次数上限（0 = 不限）</label><input class="input" id="inviteMaxUses" type="number" min="0" value="1" /></div>
        <div class="field"><label>每用户限次（0 = 不限）</label><input class="input" id="invitePerUser" type="number" min="0" value="1" /></div>
        <div class="field"><label>奖励形式</label><select class="input" id="inviteReward">
          <option value="fixed">固定积分</option>
          <option value="random">随机礼包（积分区间）</option>
          <option value="package">套餐兑换（积分 + 有效期）</option>
          <option value="tiered">阶梯奖励（按第 N 次兑换）</option>
        </select></div>
      </div>
      <div class="form-grid" style="margin-top:4px">
        <div class="field"><label>随机最小积分</label><input class="input" id="inviteCreditsMin" type="number" min="0.01" step="0.0001" placeholder="仅随机礼包" /></div>
        <div class="field"><label>随机最大积分</label><input class="input" id="inviteCreditsMax" type="number" min="0.01" step="0.0001" placeholder="仅随机礼包" /></div>
        <div class="field"><label>套餐有效期（天，0 = 永久）</label><input class="input" id="invitePackageDays" type="number" min="0" value="0" placeholder="套餐 / 阶梯使用" /></div>
        <div class="field"><label>阶梯奖励积分（逗号分隔，按第 1/2/3 次）</label><input class="input" id="inviteTiers" placeholder="例如 100,200,300" /></div>
      </div>
      <div class="form-grid" style="margin-top:4px">
        <div class="field"><label>生效时间（可选）</label><input class="input" id="inviteStartsAt" type="datetime-local" /></div>
        <div class="field"><label>失效时间（可选）</label><input class="input" id="inviteEndsAt" type="datetime-local" /></div>
        <div class="field"><label>限定用户名 / ID（逗号分隔，留空不限）</label><input class="input" id="inviteUsers" placeholder="例如 alice,bob" /></div>
        <div class="field"><label>限定邮箱 / 域名（逗号分隔，留空不限）</label><input class="input" id="inviteEmails" placeholder="例如 @qq.com, alice@test.com" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-invite">生成兑换码</button></div>
      ${state.lastInvites.length ? `<div class="secret-box" style="margin-top:14px;flex-wrap:wrap"><code class="mono" style="flex:1;word-break:break-all">${esc(state.lastInvites.join('  '))}</code>
        <button type="button" class="btn btn-primary btn-sm" data-action="copy" data-value="${esc(state.lastInvites.join('\n'))}">复制全部</button></div>` : ''}
    </div>
    <div class="card"><h3 class="card-title">兑换码列表（${inv.length}）</h3>
      ${inv.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>兑换码</th><th>规则</th><th>奖励</th><th>已用</th><th>有效期</th><th>适用人群</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${pageSlice(inv, 'admin-invites').items.map((i) => `<tr><td class="mono">${esc(i.code)}<br><span class="muted" style="font-size:10.5px">${esc(i.note || '')}</span></td>
        <td>${esc(ruleText(i))}</td><td>${esc(rewardText(i))}</td>
        <td>${fmtNum(i.used || 0)}${i.maxUses ? ' / ' + fmtNum(i.maxUses) : ' / ∞'}</td>
        <td style="font-size:11px">${esc(periodText(i))}</td>
        <td style="font-size:11px;max-width:160px;word-break:break-all">${esc(audienceText(i))}</td>
        <td><span class="tag ${i.enabled ? 'ok' : 'off'}">${i.enabled ? '启用' : '禁用'}</span></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(i.code)}">复制</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="view-invite" data-value="${esc(i.code)}">明细</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="toggle-invite" data-value="${esc(i.code)}">${i.enabled ? '禁用' : '启用'}</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete-invite" data-value="${esc(i.code)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>${pagerHtml('admin-invites', pageSlice(inv, 'admin-invites'))}` : '<div class="empty">还没有兑换码，先在上方生成一批吧</div>'}
    </div>
    ${detail ? `<div class="card"><h3 class="card-title">兑换明细${detail.code ? ` · <span class="mono">${esc(detail.code)}</span>` : ''}</h3>
      <p class="card-sub">共 ${fmtNum(detail.redemptions?.length || 0)} 条 · 合计发放 ${fmtNum(detail.totalCredits || 0)} 积分</p>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="export" data-value="redemptions" data-code="${esc(detail.code || '')}">导出明细 CSV</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="close-invite-detail">收起</button></div>
      ${(detail.redemptions || []).length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>兑换码</th><th>用户</th><th>奖励</th><th>类型</th><th>第几次</th><th>IP</th></tr></thead><tbody>
        ${detail.redemptions.map((r) => `<tr><td>${fmtTime(r.at)}</td><td class="mono">${esc(r.code)}</td><td>${esc(r.username)}</td>
          <td>+${fmtNum(r.credits)}${r.packageDays ? ` · ${r.packageDays} 天` : ''}</td><td>${esc(({ fixed: '固定积分', random: '随机礼包', package: '套餐', tiered: '阶梯奖励' })[r.rewardType] || r.rewardType || '')}</td>
          <td>${r.userUseIndex || '—'}</td><td class="mono">${esc(r.ip || '')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无兑换记录</div>'}
    </div>` : ''}
    <div class="card"><div class="section-head"><div><h3 class="card-title">套餐配置</h3><p class="card-sub">唯一套餐数据源，同步「开通套餐」与用户中心；可自由新增、修改、删除，免费套餐默认 500 积分且可修改</p></div>
        <button type="button" class="btn btn-soft btn-sm" data-action="add-plan">新增套餐</button></div>
      ${plans.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>套餐 / ID</th><th>积分 / 月</th><th>价格（元）</th><th>有效期（天，0=永久）</th><th>状态</th><th>操作</th></tr></thead><tbody id="planRows">
      ${plans.map((p) => `<tr><td><input class="input" style="width:130px;padding:4px 8px" type="text" id="planName-${esc(p.id)}" value="${esc(p.name)}" ${p.id === 'free' ? 'disabled' : ''} /> <span class="muted mono" style="font-size:10.5px">${esc(p.id)}</span></td>
        <td><input class="input" style="width:96px;padding:4px 8px" type="number" min="0" step="0.0001" id="planCredits-${esc(p.id)}" value="${Number(p.credits) || 0}" /></td>
        <td><input class="input" style="width:80px;padding:4px 8px" type="number" min="0" step="0.0001" id="planPrice-${esc(p.id)}" value="${Number(p.price) || 0}" ${p.id === 'free' ? 'disabled' : ''} /></td>
        <td><input class="input" style="width:84px;padding:4px 8px" type="number" min="0" id="planDays-${esc(p.id)}" value="${Number(p.validityDays) || 0}" ${p.id === 'free' ? 'disabled' : ''} /></td>
        <td><label class="switch-inline"><input type="checkbox" id="planEnabled-${esc(p.id)}" ${p.enabled ? 'checked' : ''} ${p.id === 'free' ? 'disabled' : ''} /> 启用</label></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="save-plan" data-value="${esc(p.id)}">保存</button>
          ${p.id !== 'free' ? `<button type="button" class="btn btn-danger btn-sm" data-action="delete-plan" data-value="${esc(p.id)}">删除</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无套餐</div>'}
    </div>`;
  } else if (state.adminTab === 'campaigns') {
    const cm = state.userExtras.campaigns || {};
    const list = cm.campaigns || [];
    content = `<div class="section-head"><div><h1>限时活动中心</h1><p>节日双倍积分（积分加成）与限时折扣活动，到点自动生效 / 失效，无需手动开关</p></div>
      <button type="button" class="btn btn-primary btn-sm" data-action="new-campaign">新建活动</button></div>
    <div class="grid-stats">
      <div class="stat-card"><small>全部活动</small><strong>${list.length}</strong><small>最多保留 200 个</small></div>
      <div class="stat-card"><small>进行中 / 即将开始</small><strong>${(cm.active || []).filter((c) => c.state === 'active').length} / ${(cm.active || []).filter((c) => c.state === 'upcoming').length}</strong><small>公开接口同步展示</small></div>
      <div class="stat-card"><small>当前积分加成</small><strong>×${fmtNum(cm.bonus || 1)}</strong><small>作用于正向积分入账</small></div>
      <div class="stat-card"><small>生效折扣</small><strong>${(state.publicSettings.pricing?.discounts || []).length} 项</strong><small>与用户组折扣取更优</small></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">活动列表（${list.length}）</h3>
      ${list.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>活动名称 / 备注</th><th>类型</th><th>力度</th><th>适用范围</th><th>时间</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${list.map((c) => `<tr><td><strong>${esc(c.name)}</strong><br><span class="muted" style="font-size:10.5px">${esc(c.note || '')}</span></td>
        <td><span class="tag ${c.type === 'bonus' ? 'ok' : 'builtin'}">${c.type === 'bonus' ? '积分加成' : '限时折扣'}</span></td>
        <td>${c.type === 'bonus' ? `×${fmtNum(c.multiplier)}` : fmtDiscount(c.multiplier)}</td>
        <td style="font-size:11px;max-width:220px;overflow-wrap:anywhere">${esc(campaignScopeText(c))}</td>
        <td style="font-size:11px">${esc(campaignPeriodText(c))}</td>
        <td><span class="tag ${c.state === 'active' ? 'ok' : c.state === 'upcoming' ? 'builtin' : 'off'}">${esc(CAMPAIGN_STATE_LABEL[c.state] || c.state)}</span></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="edit-campaign" data-value="${esc(c.id)}">编辑</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete-campaign" data-value="${esc(c.id)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无活动，点击「新建活动」创建双倍积分或限时折扣</div>'}
      <div class="warn-box" style="margin-top:12px">积分加成在入账时自动乘以倍率（提现、转赠等标记为不参与加成的流水除外）；限时折扣仅影响对应接口 / 平台价格，与用户组折扣不叠加，自动取更优。</div>
    </div>`;
  } else if (state.adminTab === 'orders') {
    const od = state.userExtras.orders || {};
    const rev = od.revenue || {};
    const all = od.orders || [];
    const filter = state.orderFilter || '';
    const orders = filter ? all.filter((o) => o.status === filter) : all;
    const pcfg = state.userExtras.paymentsConfig || { currencies: [], channels: [] };
    const byCurrency = Object.values(rev.byCurrency || {});
    content = `<div class="section-head"><div><h1>充值订单</h1><p>多货币充值订单、人工确认到账与营收统计（已支付订单按币种汇总）</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button></div>
    <div class="grid-stats">
      <div class="stat-card"><small>已支付订单</small><strong>${fmtNum(rev.paidCount ?? 0)}</strong><small>确认后自动开通套餐</small></div>
      <div class="stat-card"><small>待处理订单</small><strong>${fmtNum(rev.pendingCount ?? 0)}</strong><small>请在下方确认或取消</small></div>
      ${byCurrency.length ? byCurrency.map((b) => `<div class="stat-card"><small>${esc(b.currency)} 营收</small><strong>${fmtNum(b.amount)}</strong><small>${b.orders} 笔 · 折合 ¥${fmtNum(b.cny)}</small></div>`).join('') : '<div class="stat-card"><small>营收</small><strong>0</strong><small>暂无已支付订单</small></div><div class="stat-card"><small>币种</small><strong>—</strong><small>暂无数据</small></div>'}
    </div>
    <div class="card" style="margin-top:16px"><div class="section-head"><div><h3 class="card-title">订单列表（${orders.length} / ${all.length}）</h3><p class="card-sub">人工确认到账后按套餐发放积分并开通有效期，订单状态不可重复确认</p></div>
      <div class="btn-row">${[['', '全部'], ['pending', '待支付'], ['paid', '已支付'], ['canceled', '已取消'], ['expired', '已过期']].map(([k, label]) => `<button type="button" class="btn ${filter === k ? 'btn-primary' : 'btn-soft'} btn-sm" data-action="order-filter" data-value="${k}">${label}</button>`).join('')}</div></div>
      ${orders.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>订单号</th><th>用户</th><th>套餐 / 积分</th><th>金额</th><th>渠道</th><th>状态</th><th>时间</th><th>操作</th></tr></thead><tbody>
      ${orders.map((o) => `<tr><td class="mono">${esc(o.id)}</td><td>${esc(o.username || o.userId)}</td>
        <td>${esc(o.planName)}<br><span class="muted" style="font-size:10.5px">${fmtNum(o.credits)} 积分${o.validityDays ? ` · ${o.validityDays} 天` : ''}</span></td>
        <td class="mono">${esc(o.currency)} ${fmtNum(o.amount)}<br><span class="muted" style="font-size:10.5px">¥${fmtNum(o.basePrice)}</span></td>
        <td>${esc(o.channelName || o.channel)}</td>
        <td><span class="tag ${o.status === 'paid' ? 'ok' : o.status === 'pending' ? 'builtin' : 'off'}">${esc(ORDER_STATUS_LABEL[o.status] || o.status)}</span></td>
        <td style="font-size:11px">${fmtTime(o.createdAt)}${o.paidAt ? `<br><span class="muted">支付 ${fmtTime(o.paidAt)}</span>` : ''}</td>
        <td>${o.status === 'pending' ? `<button type="button" class="btn btn-primary btn-sm" data-action="confirm-order" data-value="${esc(o.id)}">确认到账</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="cancel-order" data-value="${esc(o.id)}">取消</button>` : '—'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无充值订单</div>'}
    </div>
    <details class="card"><summary style="cursor:pointer;font-weight:600">支付币种与渠道配置（${(pcfg.currencies || []).length} 种币种 · ${(pcfg.channels || []).length} 个渠道）</summary>
      <p class="card-sub" style="margin-top:10px">汇率 rate 表示 1 人民币折合多少该币种（如 USD 0.14 表示 ¥100 ≈ $14）；停用的币种与渠道不会出现在用户充值页</p>
      <p class="card-sub">支付网关回调地址：<span class="mono">${esc(location.origin)}/api/payments/callback/渠道标识</span>（POST JSON：orderId、amount、tradeNo、status=paid、sign）；sign 为使用该渠道「回调密钥」对 <span class="mono">orderId|amount|tradeNo|status</span> 或原始请求体计算的 HMAC-SHA256 十六进制摘要，验签通过且金额一致自动确认到账，重复回调幂等</p>
      <h3 class="card-title" style="font-size:13px">币种</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>代码</th><th>名称</th><th>符号</th><th>汇率</th><th>启用</th><th></th></tr></thead><tbody id="payCurRows">
        ${(pcfg.currencies || []).map((c, i) => `<tr><td><input class="input mono" style="width:76px;padding:4px 8px" data-pcf="code" value="${esc(c.code)}" /></td>
          <td><input class="input" style="width:120px;padding:4px 8px" data-pcf="name" value="${esc(c.name)}" /></td>
          <td><input class="input" style="width:60px;padding:4px 8px" data-pcf="symbol" value="${esc(c.symbol || '')}" /></td>
          <td><input class="input" style="width:96px;padding:4px 8px" data-pcf="rate" type="number" min="0.000001" step="0.000001" value="${Number(c.rate) || 0}" /></td>
          <td><label class="switch-inline"><input type="checkbox" data-pcf="enabled" ${c.enabled ? 'checked' : ''} /></label></td>
          <td><button type="button" class="btn btn-danger btn-sm" data-action="remove-pay-row">删除</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="add-pay-currency">新增币种</button></div>
      <h3 class="card-title" style="font-size:13px;margin-top:14px">支付渠道</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>标识</th><th>名称</th><th>收款账号 / 地址</th><th>说明</th><th>回调密钥</th><th>启用</th><th></th></tr></thead><tbody id="payChRows">
        ${(pcfg.channels || []).map((c) => `<tr><td><input class="input mono" style="width:90px;padding:4px 8px" data-pcf="id" value="${esc(c.id)}" /></td>
          <td><input class="input" style="width:120px;padding:4px 8px" data-pcf="name" value="${esc(c.name)}" /></td>
          <td><input class="input" style="width:170px;padding:4px 8px" data-pcf="account" value="${esc(c.account || '')}" /></td>
          <td><input class="input" style="width:200px;padding:4px 8px" data-pcf="note" value="${esc(c.note || '')}" /></td>
          <td><input class="input mono" style="width:150px;padding:4px 8px" data-pcf="callbackSecret" value="${esc(c.callbackSecret || '')}" placeholder="留空不启用回调" /></td>
          <td><label class="switch-inline"><input type="checkbox" data-pcf="enabled" ${c.enabled ? 'checked' : ''} /></label></td>
          <td><button type="button" class="btn btn-danger btn-sm" data-action="remove-pay-row">删除</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="add-pay-channel">新增渠道</button>
        <button type="button" class="btn btn-primary" data-action="save-payments-config">保存支付配置</button></div>
    </details>`;
  } else if (state.adminTab === 'affiliate') {
    const ax = state.userExtras.affiliate || {};
    const totals = ax.totals || {};
    const cfg = ax.settings || {};
    const accounts = ax.accounts || [];
    const records = ax.records || [];
    const tf = state.userExtras.transfers || {};
    const transferRecords = tf.records || [];
    const tcfg = tf.config || {};
    content = `<div class="section-head"><div><h1>分销返佣与转赠</h1><p>推广码绑定、下级消费返佣汇总、提现记录与用户间积分转赠记录</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button></div>
    <div class="grid-stats">
      <div class="stat-card"><small>推广员账户</small><strong>${fmtNum(totals.affiliates ?? accounts.length)}</strong><small>已邀请 ${fmtNum(totals.invited ?? 0)} 人</small></div>
      <div class="stat-card"><small>累计返佣</small><strong>${fmtNum(totals.totalCommission ?? 0)}</strong><small>积分</small></div>
      <div class="stat-card"><small>可提现 / 已提现</small><strong>${fmtNum(totals.available ?? 0)} / ${fmtNum(totals.withdrawn ?? 0)}</strong><small>满门槛自动可提现</small></div>
      <div class="stat-card"><small>转赠记录</small><strong>${fmtNum(transferRecords.length)}</strong><small>手续费率 ${fmtNum(Number(((tcfg.feeRate || 0) * 100).toFixed(2)))}% · 单日限额 ${tcfg.dailyLimit > 0 ? fmtNum(tcfg.dailyLimit) : '不限'}</small></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">返佣设置</h3>
      <div class="form-grid">
        <div class="field"><label>分销返佣开关</label><label class="switch-inline"><input type="checkbox" id="affSettingsEnabled" ${cfg.affiliateEnabled !== false ? 'checked' : ''} /> 启用分销返佣</label></div>
        <div class="field"><label>返佣比例（0-1，0.1 即 10%）</label><input class="input" id="affSettingsRate" type="number" min="0" max="1" step="0.01" value="${Number(cfg.affiliateRate ?? 0.1)}" /></div>
        <div class="field"><label>提现门槛（积分）</label><input class="input" id="affSettingsWithdrawMin" type="number" min="0" step="0.0001" value="${Number(cfg.affiliateWithdrawMin ?? 0)}" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="save-affiliate-settings">保存返佣设置</button></div>
    </div>
    <div class="card"><h3 class="card-title">推广员账户（${accounts.length}）</h3>
      ${accounts.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>用户</th><th>推广码</th><th>邀请人数</th><th>累计返佣</th><th>可提现</th><th>已提现</th><th>创建时间</th></tr></thead><tbody>
      ${accounts.map((a) => `<tr><td>${esc(a.username || a.userId)}</td><td class="mono">${esc(a.code)}</td><td>${fmtNum(a.invitedCount || 0)}</td><td>${fmtNum(a.totalCommission || 0)}</td><td>${fmtNum(a.available || 0)}</td><td>${fmtNum(a.withdrawn || 0)}</td><td>${fmtTime(a.createdAt)}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无推广员账户</div>'}</div>
    <div class="card"><h3 class="card-title">返佣与提现记录（${records.length}）</h3>
      ${records.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>类型</th><th>下级用户</th><th>消费积分</th><th>返佣 / 提现</th><th>比例</th><th>来源</th></tr></thead><tbody>
      ${records.map((r) => `<tr><td>${fmtTime(r.at)}</td><td><span class="tag ${r.type === 'withdraw' ? 'builtin' : 'ok'}">${r.type === 'withdraw' ? '提现' : '消费返佣'}</span></td>
        <td>${esc(r.fromUsername || '—')}</td><td>${r.type === 'withdraw' ? '—' : fmtNum(r.amount || 0)}</td><td>${fmtNum(r.type === 'withdraw' ? (r.amount || 0) : (r.commission || 0))}</td>
        <td>${r.rate ? `${fmtNum(Number((r.rate * 100).toFixed(2)))}%` : '—'}</td><td>${esc(r.source || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无返佣记录</div>'}</div>
    <div class="card"><h3 class="card-title">积分转赠记录（${transferRecords.length}）</h3>
      ${transferRecords.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>发送方</th><th>接收方</th><th>到账积分</th><th>手续费</th><th>实扣</th><th>备注</th></tr></thead><tbody>
      ${transferRecords.map((r) => `<tr><td>${fmtTime(r.at)}</td><td>${esc(r.fromUsername)}</td><td>${esc(r.toUsername)}</td><td>${fmtNum(r.amount)}</td><td>${fmtNum(r.fee || 0)}</td><td>${fmtNum(r.debit || (r.amount + (r.fee || 0)))}</td><td>${esc(r.note || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无转赠记录</div>'}</div>`;
  } else if (state.adminTab === 'reports') {
    const rp = state.userExtras.reports || {};
    const subs = rp.subscribers || [];
    content = `<div class="section-head"><div><h1>用量报表订阅</h1><p>查看开启定时报表邮件的用户，并手动触发一次到期报表发送</p></div>
      <button type="button" class="btn btn-primary btn-sm" data-action="admin-run-reports">立即执行到期报表邮件</button></div>
    <div class="grid-stats">
      <div class="stat-card"><small>报表调度器</small><strong>${rp.schedulerEnabled === false ? '已关闭' : '已开启'}</strong><small>每分钟检查到期订阅</small></div>
      <div class="stat-card"><small>SMTP 邮件服务</small><strong>${rp.smtpConfigured ? '已配置' : '未配置'}</strong><small>未配置时仅记录跳过</small></div>
      <div class="stat-card"><small>订阅用户</small><strong>${fmtNum(rp.subscriberCount ?? 0)}</strong><small>共 ${fmtNum(rp.totalUsers ?? 0)} 个用户</small></div>
      <div class="stat-card"><small>数据生成时间</small><strong style="font-size:14px">${fmtTime(rp.generatedAt)}</strong></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">订阅用户（${subs.length}）</h3>
      ${subs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>用户</th><th>邮箱</th><th>账户状态</th><th>频率</th><th>格式</th><th>上次发送</th></tr></thead><tbody>
      ${subs.map((x) => `<tr><td>${esc(x.username)}</td><td class="mono">${esc(x.email || '—')}</td>
        <td><span class="tag ${x.enabled ? 'ok' : 'off'}">${x.enabled ? '正常' : '禁用'}</span></td>
        <td>${esc(({ daily: '每日', weekly: '每周', monthly: '每月' })[x.pref?.frequency] || x.pref?.frequency || '')}</td>
        <td>${esc(String(x.pref?.format || 'pdf').toUpperCase())}</td>
        <td>${x.pref?.lastSentAt ? fmtTime(x.pref.lastSentAt) : '尚未发送'}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无订阅用户</div>'}</div>`;
  } else if (state.adminTab === 'deliveries') {
    const dl = state.userExtras['webhook-deliveries']?.deliveries || [];
    content = `<div class="section-head"><div><h1>Webhook 投递日志</h1><p>全站 Webhook 投递记录：成功 / 重试中 / 失败 / 积分不足，支持手动重放与清理 30 天前记录</p></div>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button>
        <button type="button" class="btn btn-danger btn-sm" data-action="admin-prune-deliveries">清理 30 天前日志</button></div></div>
    <div class="card"><h3 class="card-title">投递记录（最近 ${dl.length} 条）</h3>
      ${dl.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>时间</th><th>用户</th><th>事件</th><th>回调地址</th><th>状态</th><th>尝试</th><th>HTTP</th><th>费用</th><th>错误</th><th>操作</th></tr></thead><tbody>
      ${dl.slice(0, 100).map((d) => `<tr><td>${fmtTime(d.at || d.createdAt)}</td><td class="mono">${esc(String(d.userId || '—').slice(0, 10))}</td><td class="mono">${esc(d.event)}</td>
        <td class="mono" style="max-width:220px;overflow-wrap:anywhere">${esc(d.url || '')}</td>
        <td><span class="tag ${d.status === 'success' ? 'ok' : d.status === 'pending' ? 'builtin' : 'off'}">${esc(DELIVERY_STATUS_LABEL[d.status] || d.status)}</span></td>
        <td>${d.attempts || 0}/${d.maxAttempts || 4}</td><td class="mono">${d.statusCode || '—'}</td><td>${fmtNum(d.charged || 0)}</td>
        <td title="${esc(d.error || '')}">${esc((d.error || '').slice(0, 40))}</td>
        <td>${d.status === 'success' ? '—' : `<button type="button" class="btn btn-soft btn-sm" data-action="admin-replay-delivery" data-value="${esc(d.id)}">重放</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无投递记录</div>'}</div>`;
  } else if (state.adminTab === 'batch') {
    const jobs = state.userExtras.adminJobs?.jobs || [];
    content = `<div class="section-head"><div><h1>批量解析任务</h1><p>全站批量任务队列状态（内存 + Redis 队列，进度持久化）</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button></div>
    <div class="card"><h3 class="card-title">任务列表（${jobs.length}）</h3>
      ${jobs.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>任务编号</th><th>用户 ID</th><th>状态</th><th>进度</th><th>成功 / 失败</th><th>创建 / 完成时间</th></tr></thead><tbody>
      ${jobs.map((j) => `<tr><td class="mono">${esc(j.id)}</td><td class="mono">${esc(String(j.userId || '—').slice(0, 12))}</td>
        <td><span class="tag ${j.status === 'done' ? 'ok' : j.status === 'failed' ? 'fail' : 'builtin'}">${esc(JOB_STATUS_LABEL[j.status] || j.status)}</span></td>
        <td>${fmtNum(j.done || 0)} / ${fmtNum(j.total || 0)}</td><td>${fmtNum(j.success || 0)} / ${fmtNum(j.failed || 0)}</td>
        <td style="font-size:11px">${fmtTime(j.createdAt)}${j.finishedAt ? `<br><span class="muted">完成 ${fmtTime(j.finishedAt)}</span>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无批量任务</div>'}</div>`;
  } else if (state.adminTab === 'health') {
    const h = state.userExtras.opsHealth || {};
    const totals = h.totals || {};
    const platforms = h.platforms || [];
    const samples = h.sampleCounts || {};
    content = `<div class="section-head"><div><h1>直链健康巡检</h1><p>记录真实解析得到的直链样本，定时抽样探测可用性；平台异常时向管理员邮箱发送告警</p></div>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="admin-health-check">立即巡检</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button></div></div>
    <div class="grid-stats">
      <div class="stat-card"><small>巡检状态</small><strong>${h.enabled === false ? '已关闭' : '已开启'}</strong><small>每 ${fmtNum(h.intervalMin ?? 30)} 分钟 · 每平台抽样 ${fmtNum(h.sampleSize ?? 3)} 条</small></div>
      <div class="stat-card"><small>平台健康度</small><strong>${fmtNum(totals.healthy ?? 0)} / ${fmtNum(totals.platforms ?? 0)}</strong><small>降级 ${fmtNum(totals.degraded ?? 0)} · 不可用 ${fmtNum(totals.down ?? 0)}</small></div>
      <div class="stat-card"><small>最近巡检</small><strong style="font-size:14px">${h.lastRunAt ? fmtTime(h.lastRunAt) : '尚未执行'}</strong><small>累计执行 ${fmtNum(h.runs ?? 0)} 次</small></div>
      <div class="stat-card"><small>告警阈值</small><strong>${fmtNum(Number(((h.alertSuccessRate ?? 0.5) * 100).toFixed(0)))}%</strong><small>成功率低于阈值判定为降级</small></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">平台健康状态（${platforms.length}）</h3>
      ${platforms.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>平台</th><th>状态</th><th>最近巡检</th><th>成功率</th><th>可达 / 检测</th><th>连续失败</th><th>样本数</th><th>最近错误</th></tr></thead><tbody>
      ${platforms.map((p) => `<tr><td><strong>${esc(p.platformName || p.platform)}</strong><br><span class="muted mono" style="font-size:10.5px">${esc(p.platform)}</span></td>
        <td><span class="tag ${p.status === 'healthy' ? 'ok' : p.status === 'degraded' ? 'builtin' : 'fail'}">${esc(HEALTH_STATUS_LABEL[p.status] || p.status)}</span></td>
        <td>${p.lastCheckAt ? fmtTime(p.lastCheckAt) : '—'}</td><td>${fmtNum(Number(((p.successRate || 0) * 100).toFixed(1)))}%</td>
        <td>${fmtNum(p.reachable ?? 0)} / ${fmtNum(p.checked ?? 0)}</td><td>${fmtNum(p.consecutiveFailures || 0)}</td><td>${fmtNum(samples[p.platform] ?? 0)}</td>
        <td title="${esc(p.lastError || '')}">${esc((p.lastError || '—').slice(0, 50))}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无巡检样本：需要至少一次成功解析产生直链样本后，巡检才会开始探测</div>'}
      <p class="muted" style="font-size:12px;margin:10px 0 0">巡检仅使用 HEAD 或 GET Range 0-0 探测直链，不下载文件本体；部分平台有防盗链或时效签名，样本过期后自动被新样本替换。</p>
    </div>`;
  } else if (state.adminTab === 'loginalerts') {
    const la = state.userExtras['login-alerts'] || {};
    const alerts = la.alerts || [];
    content = `<div class="section-head"><div><h1>登录告警</h1><p>新 IP / 新设备登录告警记录，可一键冻结对应用户的全部登录会话</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button></div>
    <div class="card"><h3 class="card-title">告警记录（${alerts.length}）</h3>
      ${alerts.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>时间</th><th>用户</th><th>IP</th><th>设备</th><th>触发原因</th><th>状态</th><th>告警邮件</th><th>操作</th></tr></thead><tbody>
      ${alerts.map((a) => `<tr><td>${fmtTime(a.at)}</td><td>${esc(a.username || a.userId)}</td><td class="mono">${esc(a.ip || '')}</td><td>${esc(a.device || '')}</td>
        <td><span class="tag ${a.newIp && a.newDevice ? 'fail' : 'builtin'}">${a.newIp && a.newDevice ? '新 IP + 新设备' : a.newIp ? '新 IP' : '新设备'}</span></td>
        <td><span class="tag ${a.status === 'active' ? 'builtin' : 'off'}">${esc(ALERT_STATUS_LABEL[a.status] || a.status)}</span></td>
        <td>${a.emailSent ? '已发送' : '未发送'}</td>
        <td><button type="button" class="btn btn-danger btn-sm" data-action="admin-freeze-user" data-value="${esc(a.userId)}" data-name="${esc(a.username || '')}">冻结该用户会话</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无异常登录告警</div>'}</div>`;
  } else if (state.adminTab === 'extapps') {
    const ex = state.userExtras.extapps || {};
    const st = ex.stats || {};
    const apps = ex.apps || [];
    const reqs = ex.requests || [];
    const grants = ex.grants || [];
    content = `<div class="section-head"><div><h1>外部应用</h1><p>为第三方服务（如 chat-deepseek 后端网关）签发 client_id，用户在本站输入验证码确认后，应用可换取绑定其账号的专用 API Key 与会话 Token</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新</button></div>
    <div class="grid-stats">
      <div class="stat-card"><small>外部应用</small><strong>${fmtNum(st.apps ?? apps.length)}</strong><small>启用 ${fmtNum(st.appsEnabled ?? 0)} 个</small></div>
      <div class="stat-card"><small>待确认请求</small><strong>${fmtNum(st.pending ?? 0)}</strong><small>5 分钟有效期</small></div>
      <div class="stat-card"><small>有效授权</small><strong>${fmtNum(st.grants ?? 0)}</strong><small>已吊销 ${fmtNum(st.grantsRevoked ?? 0)} 条</small></div>
      <div class="stat-card"><small>功能开关</small><strong>${esc((s.settings?.externalAuthEnabled === false) ? '已关闭' : '开启')}</strong><small>全局设置可切换</small></div>
    </div>
    <div class="card"><h3 class="card-title">创建外部应用</h3><p class="card-sub">纯前端应用选「公共客户端」（仅 client_id，无密钥）；有后端的服务选「机密客户端」（额外签发 client_secret，仅显示一次）</p>
      <div class="form-grid">
        <div class="field"><label>应用名称</label><input class="input" id="extAppName" placeholder="例如 chat-deepseek 网关" /></div>
        <div class="field"><label>客户端类型</label><select class="input" id="extAppPublic"><option value="true" selected>公共客户端（仅 client_id）</option><option value="false">机密客户端（client_id + secret）</option></select></div>
        <div class="field"><label>备注（可选）</label><input class="input" id="extAppNote" placeholder="用途说明" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="create-extapp">创建应用</button></div>
      ${state.extAppCreated ? `<div class="warn-box" style="margin-top:12px">
        <div>创建成功：<strong>${esc(state.extAppCreated.name)}</strong> · clientId <code class="mono">${esc(state.extAppCreated.clientId)}</code>
          <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(state.extAppCreated.clientId)}">复制 Client ID</button></div>
        ${state.extAppCreated.secret ? `<div style="margin-top:8px">client_secret（仅显示一次，请立即保存）：<code class="mono" style="word-break:break-all">${esc(state.extAppCreated.secret)}</code>
          <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(state.extAppCreated.secret)}">复制 Secret</button></div>` : ''}
      </div>` : ''}
    </div>
    <div class="card"><h3 class="card-title">应用列表（${apps.length}）</h3>
      ${apps.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>应用</th><th>Client ID</th><th>类型</th><th>状态</th><th>待确认 / 授权</th><th>创建时间</th><th>操作</th></tr></thead><tbody>
      ${apps.map((a) => `<tr><td><strong>${esc(a.name)}</strong><br><span class="muted" style="font-size:10.5px">${esc(a.note || '')}</span></td>
        <td class="mono" style="font-size:11px">${esc(a.clientId)}</td>
        <td>${a.publicClient ? '<span class="tag builtin">公共</span>' : `<span class="tag ok">机密</span><br><span class="muted mono" style="font-size:10.5px">${esc(a.clientSecretMask || '')}</span>`}</td>
        <td><span class="tag ${a.enabled ? 'ok' : 'off'}">${a.enabled ? '启用' : '禁用'}</span></td>
        <td>${fmtNum(a.pending ?? 0)} / ${fmtNum(a.grants ?? 0)}</td>
        <td>${fmtTime(a.createdAt)}</td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="toggle-extapp" data-value="${esc(a.id)}" data-on="${a.enabled ? '1' : '0'}">${a.enabled ? '禁用' : '启用'}</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete-extapp" data-value="${esc(a.id)}" data-name="${esc(a.name)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">还没有外部应用，先创建一个</div>'}</div>
    <div class="card"><h3 class="card-title">最近授权请求（${reqs.length}）</h3>
      ${reqs.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>验证码</th><th>应用 / 设备</th><th>状态</th><th>发起 IP</th><th>发起时间</th><th>授权用户</th></tr></thead><tbody>
      ${reqs.map((r) => `<tr><td class="mono">${esc(r.userCode)}</td><td><strong>${esc(r.appName)}</strong><br><span class="muted" style="font-size:10.5px">${esc(r.deviceName || '—')}</span></td>
        <td><span class="tag ${r.pending ? 'builtin' : r.status === 'consumed' || r.status === 'authorized' ? 'ok' : 'off'}">${esc(EXTREQ_STATUS_LABEL[r.status] || r.status)}</span></td>
        <td class="mono" style="font-size:11px">${esc(r.ip || '—')}</td><td>${fmtTime(r.createdAt)}</td>
        <td>${esc(r.authorizedUsername || '—')}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无授权请求</div>'}</div>
    <div class="card"><h3 class="card-title">全部授权记录（${grants.length}）</h3>
      ${grants.length ? `<div class="table-wrap table-scroll"><table class="data"><thead><tr><th>应用</th><th>用户</th><th>专用 Key</th><th>授权时间</th><th>最近使用</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${grants.map((g) => `<tr><td>${esc(g.appName)}<br><span class="muted" style="font-size:10.5px">${esc(g.deviceName || g.clientId)}</span></td>
        <td>${esc(g.username)}</td><td class="mono" style="font-size:11px">${esc(g.keyMask || g.keyName)}</td>
        <td>${fmtTime(g.createdAt)}</td><td>${fmtTime(g.lastUsedAt)}</td>
        <td><span class="tag ${g.revokedAt ? 'off' : (g.keyEnabled ? 'ok' : 'off')}">${g.revokedAt ? '已吊销' : (g.keyEnabled ? '有效' : 'Key 已禁用')}</span></td>
        <td>${g.revokedAt ? '—' : `<button type="button" class="btn btn-danger btn-sm" data-action="revoke-extgrant" data-value="${esc(g.id)}">吊销</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无授权记录</div>'}</div>`;
  } else if (state.adminTab === 'settings') {
    const st = s.settings;
    const costs = st.apiCosts || {};
    const pcosts = st.platformCosts || {};
    const baseParseCost = Number(costs['media.parse'] ?? st.creditCostPerCall ?? 0);
    const platformNames = [];
    const seenP = new Set();
    for (const p of (s.apis?.[0]?.platforms || [])) {
      if (!p?.name || seenP.has(p.name)) continue;
      seenP.add(p.name);
      platformNames.push({ name: p.name, source: p.source || '' });
    }
    content = `<div class="card"><h3 class="card-title">接口计费（积分 / 次）</h3>
      <p class="card-sub">可为每个接口单独设置每次成功调用消耗的积分（精确到 0.0001）；<strong>已单独定价的接口不受「默认单次扣费（回退值）」影响</strong>，当前回退值 ${fmtNum(st.creditCostPerCall ?? 0)}，已单独定价接口：${Object.keys(costs).length} 个。若想让回退值生效，请先将对应接口价格改为与回退值一致或清空后重新保存。</p>
      <div class="form-grid" style="margin-bottom:12px">
        <div class="field"><label>批量填充已勾选接口为（支持 0.0001 精度）</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" id="batchApiCost" type="number" min="0" step="0.0001" placeholder="例如 0.5" />
          <button type="button" class="btn btn-soft btn-sm" data-action="apply-batch-cost" style="white-space:nowrap">批量填充</button></div></div>
      </div>
      <div class="table-wrap"><table class="data"><thead><tr><th style="width:36px"><input type="checkbox" data-batch-all="api" title="全选 / 取消全选" /></th><th>接口</th><th>路径</th><th>分组</th><th>单次积分</th></tr></thead><tbody>
      ${(s.apis || []).map((a) => `<tr><td><input type="checkbox" class="batch-check" data-batch-kind="api" data-batch-key="${esc(a.id)}" /></td><td>${esc(a.title)}<br><span class="muted mono" style="font-size:11px">${esc(a.id)}</span></td>
        <td class="mono">${esc(a.path)}</td><td>${esc(a.category || '开放接口')}</td>
        <td><input class="input" style="width:100px;padding:4px 8px" type="number" min="0" step="0.0001" data-api-cost="${esc(a.id)}" value="${Number(costs[a.id] ?? st.creditCostPerCall ?? 0)}" /></td></tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card"><h3 class="card-title">平台计费（积分 / 次）</h3>
      <p class="card-sub">按平台单独定价（例如快手 3 积分、抖音 2 积分）；留空则跟随「媒体解析」接口价格（当前 ${baseParseCost} 积分）。</p>
      <div class="form-grid" style="margin-bottom:12px">
        <div class="field"><label>批量填充已勾选平台为（支持 0.0001 精度）</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap"><input class="input" id="batchPlatformCost" type="number" min="0" step="0.0001" placeholder="例如 0.5" />
          <button type="button" class="btn btn-soft btn-sm" data-action="apply-batch-platform-cost" style="white-space:nowrap">批量填充</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="clear-selected-platform-cost" style="white-space:nowrap">清空已选</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="clear-batch-platform-cost" style="white-space:nowrap">全部清空</button></div></div>
      </div>
      <div class="table-wrap table-scroll"><table class="data"><thead><tr><th style="width:36px"><input type="checkbox" data-batch-all="platform" title="全选 / 取消全选" /></th><th>平台</th><th>来源</th><th>单次积分</th></tr></thead><tbody>
      ${platformNames.map((p) => `<tr><td><input type="checkbox" class="batch-check" data-batch-kind="platform" data-batch-key="${esc(p.name)}" /></td><td>${esc(p.name)}</td><td>${esc(p.source)}</td>
        <td><input class="input" style="width:110px;padding:4px 8px" type="number" min="0" step="0.0001" data-platform-cost="${esc(p.name)}" value="${pcosts[p.name] !== undefined ? Number(pcosts[p.name]) : ''}" placeholder="${baseParseCost}" /></td></tr>`).join('')}
      </tbody></table></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="save-settings">保存设置</button></div>
    </div>
    <div class="card"><h3 class="card-title">运营开关</h3>
      ${[
        ['apiEnabled', 'API 服务总开关', '关闭后所有 /api/v1/* 请求立即返回 503'],
        ['homepageEnabled', '前台体验页', '是否允许访问首页'],
        ['demoEnabled', '在线体验解析', '登录用户在首页的解析体验（10 次/分）'],
        ['registrationEnabled', '开放用户注册', '关闭后新用户无法自助注册'],
        ['strictCredits', '积分严格校验', '积分不足时拒绝调用'],
        ['checkinEnabled', '每日签到', '开启后用户可答题签到领取随机积分'],
        ['externalAuthEnabled', '外部登录授权', '允许第三方应用通过设备授权流获取用户凭据（用户中心确认）'],
      ].map(([k, label, desc]) => `<div class="switch-row"><div><strong>${label}</strong><small>${desc}</small></div>
        <input type="checkbox" data-setting="${k}" ${st[k] ? 'checked' : ''} /></div>`).join('')}
      <div class="form-grid" style="margin-top:16px">
        ${[['defaultCredits', '新用户注册赠送积分'], ['inviteRewardInviter', '邀请人奖励积分'], ['inviteRewardInvitee', '被邀请人额外奖励积分'], ['checkinMin', '签到最低积分'], ['checkinMax', '签到最高积分'], ['emailCooldownSeconds', '邮箱验证码冷却（秒）'], ['emailHourlyLimit', '同邮箱每小时发码上限'], ['ipEmailHourlyLimit', '同 IP 每小时发码上限'], ['emailCodeTtlMinutes', '验证码有效期（分钟）'], ['emailCodeMaxAttempts', '验证码最多错误次数'], ['defaultQps', '新用户 QPS（次/分）'], ['globalQps', '平台全局 QPS（次/分）'], ['creditCostPerCall', '默认单次扣费（仅接口未单独定价时生效）'], ['webhookCostPerDelivery', 'Webhook 每条推送积分（0=免费）'], ['externalAuthCost', '外部登录授权费（积分/次，0=免费；应用首次免费）'], ['externalAuthFreePerDay', '外部登录每日免费次数（0=无免费）'], ['dailyRegisterLimit', '每日注册上限'], ['autoBanThreshold', '登录失败自动封禁阈值']]
          .map(([k, label]) => `<div class="field"><label>${label}</label><input class="input" type="number" min="0" ${['defaultCredits', 'inviteRewardInviter', 'inviteRewardInvitee', 'checkinMin', 'checkinMax', 'creditCostPerCall', 'webhookCostPerDelivery'].includes(k) ? 'step="0.0001"' : 'step="1"'} data-setting="${k}" value="${Number(st[k] ?? 0)}" /></div>`).join('')}
        <div class="field"><label>IP 黑名单（逗号分隔）</label><input class="input" data-setting="ipBlacklist" value="${esc((st.ipBlacklist || []).join(', '))}" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="save-settings">保存设置</button></div>
    </div>
    <div class="card"><h3 class="card-title">官方 QQ 交流群</h3><p class="card-sub">支持多个群组：填写群号与/或加入链接，前台「官方 QQ 交流群」板块与登录界面将同步展示</p>
      <div id="qqGroupsEditor">
        ${(state.qqDraft || st.qqGroups || []).map((g, i) => `<div class="qq-edit-row">
          <input class="input" data-qq="name" data-index="${i}" placeholder="群名称（可选）" value="${esc(g.name || '')}" />
          <input class="input" data-qq="number" data-index="${i}" placeholder="群号" value="${esc(g.number || '')}" />
          <input class="input" data-qq="link" data-index="${i}" placeholder="加入链接（如 https://qm.qq.com/...）" value="${esc(g.link || '')}" />
          <button type="button" class="btn btn-danger btn-sm" data-action="qq-remove" data-value="${i}">删除</button>
        </div>`).join('')}
      </div>
      <div class="btn-row"><button type="button" class="btn btn-soft" data-action="qq-add">添加群组</button>
        <button type="button" class="btn btn-primary" data-action="qq-save">保存交流群</button></div>
    </div>
    <div class="card"><h3 class="card-title">网站公告</h3><p class="card-sub">显示在顶部铃铛弹层的「通知 / 时间线」，可发布多条公告</p>
      <div class="form-grid">
        <div class="field"><label>公告标题</label><input class="input" id="annTitle" placeholder="例如：平台升级通知" /></div>
      </div>
      <div class="field" style="margin-top:10px"><label>公告内容（支持换行）</label><textarea class="input" id="annContent" rows="4" placeholder="填写公告正文…"></textarea></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="add-announcement">发布公告</button></div>
      <div class="ann-admin-list">${(st.announcements || []).length
        ? (st.announcements || []).map((a) => `<div class="ann-admin-item">
            <div class="ann-admin-body"><strong>${esc(a.title || '无标题')}</strong><small>${fmtTime(a.createdAt)}</small><p>${esc(a.content || '').replace(/\n/g, '<br>')}</p></div>
            <button type="button" class="btn btn-danger btn-sm" data-action="delete-announcement" data-value="${esc(a.id)}">删除</button>
          </div>`).join('')
        : '<div class="empty">暂无公告</div>'}</div>
    </div>`;
  } else if (state.adminTab === 'system') {
    const sys = state.userExtras.system || {};
    const git = sys.git || {};
    const upd = state.sysMessage;
    content = `<div class="section-head"><div><h1>系统维护</h1><p>版本信息、在线更新、备份、重启与数据导出</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="sys-refresh">刷新状态</button></div>
    <div class="grid-stats">
      <div class="stat-card"><small>平台版本</small><strong>v${esc(sys.version || '')}</strong><small>${esc(sys.platform || '')} · ${esc(sys.arch || '')}</small></div>
      <div class="stat-card"><small>Node.js</small><strong style="font-size:17px">${esc(sys.node || '—')}</strong><small>PID ${esc(String(sys.pid ?? '—'))}</small></div>
      <div class="stat-card"><small>Git 提交</small><strong style="font-size:17px" class="mono">${git.available ? esc(git.commit) : '—'}</strong><small>${git.available ? `${esc(git.branch)}${git.dirty ? ' · 有本地修改' : ' · 工作区干净'}` : '非 git 仓库'}</small></div>
      <div class="stat-card"><small>运行时长</small><strong>${fmtNum(Math.floor((sys.uptime || 0) / 60))} 分钟</strong><small>备份 ${(sys.backups || []).length} / ${sys.backup?.maxCount || 14} 份</small></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">维护操作</h3>
      <div class="btn-row">
        <button type="button" class="btn btn-soft" data-action="sys-check-update">检查更新</button>
        <button type="button" class="btn btn-primary" data-action="sys-update">一键安全更新</button>
        <button type="button" class="btn btn-soft" data-action="sys-backup">备份数据</button>
        <button type="button" class="btn btn-danger" data-action="sys-clear-cache">清空缓存</button>
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-soft btn-sm" data-action="export" data-value="users">导出用户 CSV</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="export" data-value="logs">导出日志 CSV</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="export" data-value="ledger">导出积分流水 CSV</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="export" data-value="invites">导出兑换码 CSV</button>
      </div>
      <div class="switch-row" style="margin-top:14px"><div><strong>SMTP 邮件服务</strong><small>${sys.smtp?.configured ? `已配置 · ${esc(sys.smtp.host)}:${sys.smtp.port}${sys.smtp.secure ? ' · TLS' : ' · STARTTLS'} · 认证 ${esc(sys.smtp.authMethod || 'auto')}` : '未配置：请在 .env 填写 SMTP_*（兼容 QQ / 163 / Gmail / Outlook / 企业邮）后重启'}</small></div>
        <button type="button" class="btn btn-soft btn-sm" data-action="sys-test-mail">发送测试邮件</button></div>
      <div class="switch-row"><div><strong>Redis 存储（总开关）</strong><small>${sys.otp?.redisEnabled ? (sys.otp.reachable ? `Redis 已启用并连接 · ${esc(sys.otp.redisUrl)} · 前缀 ${esc(sys.otp.keyPrefix)} · 已接入：验证码 / 解析热点缓存 / QPS 限流 / 会话 / 任务队列 / 实时排行榜` : `Redis 已开启但暂不可达，全部功能自动回退本地 · ${esc(sys.otp.lastError || '')} · 目标 ${esc(sys.otp.config?.host)}:${esc(sys.otp.config?.port)}/${esc(sys.otp.config?.db)}（密码 ${sys.otp.config?.hasPassword ? '已读取' : '未读取'}）`) : '当前使用本地存储（验证码 / 缓存 / 限流 / 会话 / 任务队列 / 排行榜）；在 .env 设置 OTP_REDIS_ENABLED=true 与 REDIS_* 后点击「重新加载 .env」或重启即可全部启用 Redis（共用同一个总开关）'}</small></div>
        <span class="tag ${sys.otp?.redisEnabled && sys.otp?.reachable ? 'ok' : ''}">${sys.otp?.redisEnabled && sys.otp?.reachable ? 'Redis' : '本地'}</span></div>
      <div class="switch-row"><div><strong>SQLite 历史归档</strong><small>${sys.sqlite?.available ? `已启用 · <span class="mono">${esc(sys.sqlite.file)}</span> · ${fmtNum(Math.round((sys.sqlite.sizeBytes || 0) / 1024))} KB · 日志 ${fmtNum(sys.sqlite.counts?.calls?.c || 0)} / 流水 ${fmtNum(sys.sqlite.counts?.ledger?.c || 0)} / 审计 ${fmtNum(sys.sqlite.counts?.audit?.c || 0)} 条 · 保留 ${sys.sqlite.retentionDays > 0 ? sys.sqlite.retentionDays + ' 天' : '永久'}` : `未启用（${esc(sys.sqlite?.disabledReason || 'SQLITE_ENABLED=false 或 Node 版本低于 22.5')}）；主存储保留策略不受影响`}</small></div>
        <span class="tag ${sys.sqlite?.available ? 'ok' : ''}">${sys.sqlite?.available ? 'SQLite' : '关闭'}</span></div>
      <div class="btn-row" style="margin-top:10px"><button type="button" class="btn btn-soft btn-sm" data-action="reload-env">重新加载 .env（SMTP / Redis 立即生效）</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="sys-test-redis">测试 Redis 连接</button></div>
      ${state.redisTest ? `<pre class="code" style="margin-top:10px"><code>${esc(JSON.stringify(state.redisTest, null, 2))}</code></pre>` : ''}
      ${upd ? `<div class="sys-log ${upd.kind === 'err' ? 'err' : ''}">${upd.lines.map((l) => `<div>${esc(l)}</div>`).join('')}</div>` : ''}
      <div class="warn-box" style="margin-top:14px">一键安全更新会先备份 data / .env / config.json，再快进拉取代码；若检测到本地已修改的跟踪文件会直接中止，绝不覆盖你的修改。更新成功后请在服务器执行 <code class="mono">apikzt restart</code> 生效（网页不提供重启按钮，避免脱离 PM2 启动）。等价命令：<code class="mono">apikzt update</code>。</div>
      <p class="muted" style="font-size:12px;margin:10px 0 0">数据目录：<span class="mono">${esc(sys.dataDir || '')}</span> · 日志目录：<span class="mono">logs/</span>（或 PM2_LOG_DIR）</p>
      <p class="muted" style="font-size:12px;margin:6px 0 0">PM2：<span class="mono">pm2 start ecosystem.config.cjs</span> · <span class="mono">pm2 logs parseflow-api</span> · <span class="mono">apikzt start-pm2</span></p>
      ${(sys.backups || []).length ? `<p class="muted" style="font-size:12px;margin:6px 0 0">最近备份：<span class="mono">${esc((sys.backups || []).slice(0, 3).join('、'))}</span></p>` : ''}
    </div>
    ${backupConfigCardHtml(sys.backup || {}, sys.backups || [])}
    <div class="card"><h3 class="card-title">下载源与加速</h3><p class="card-sub">支持 GitHub 直链、GitHub API、https://gh-proxy.com/ 代理加速；自动 ping 延迟选择最快可用源；无 Release 发布包的仓库将自动回退 Git 源码更新</p>
      <div class="form-grid" style="max-width:420px"><div class="field"><label>更新下载源</label><select class="input" id="updateSource">
        ${[['auto', '自动（延迟最低）'], ['github', 'GitHub 直链'], ['githubapi', 'GitHub API'], ['ghproxy', 'gh-proxy.com 代理加速']]
          .map(([k, label]) => `<option value="${k}" ${(state.updateSource || state.userExtras['update-sources']?.selected || 'auto') === k ? 'selected' : ''}>${label}</option>`).join('')}
      </select></div></div>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="sys-ping-sources">自动测速</button>
        <button type="button" class="btn btn-primary btn-sm" data-action="sys-save-source">保存下载源</button></div>
      ${state.sourcePing ? `<div class="sys-log ${state.sourcePing.reachable ? '' : 'err'}">${state.sourcePing.sources.map((x) => `<div>${esc(x.label)}：${x.ok ? `${x.latencyMs} ms` : `不可用（${esc(x.error || '超时')}）`}${x.id === state.sourcePing.recommended ? ' · 推荐' : ''}</div>`).join('')}</div>` : ''}
    </div>`;
  } else if (state.adminTab === 'analytics') {
    content = `<div class="section-head"><div><h1>全站统计</h1><p>按平台、密钥与日期聚合的全站调用分析</p></div></div>${renderAnalyticsBlocks(state.userExtras.analytics || {})}`;
  } else {
    content = `<div class="card"><div class="section-head"><div><h2 class="card-title">全站调用日志</h2><p class="card-sub">最近 ${fmtNum(s.logs.length)} 条（上限 2000 条 · 每文件 200 条分片，超出整文件删除）· 每页 ${PAGE_SIZE} 条</p></div>
      <button type="button" class="btn btn-danger btn-sm" data-action="clear-all-logs">清空全部</button></div>
      ${s.logs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>用户</th><th>接口</th><th>状态</th><th>积分</th><th>耗时</th><th>IP</th><th>说明</th></tr></thead><tbody>
      ${pageSlice(s.logs, 'admin-logs').items.map((l) => `<tr><td>${fmtTime(l.at)}</td><td>${esc(l.username || '—')}</td><td class="mono">${esc(l.api)}</td>
        <td><span class="tag ${l.ok ? 'ok' : 'fail'}">${l.status} ${esc(l.code)}</span></td><td>${l.creditsCost || 0}</td><td>${l.elapsedMs || 0}ms</td>
        <td class="mono">${esc(l.ip || '')}</td><td title="${esc(l.message)}">${esc((l.message || '').slice(0, 36))}</td></tr>`).join('')}
      </tbody></table></div>${pagerHtml('admin-logs', pageSlice(s.logs, 'admin-logs'))}` : '<div class="empty">暂无调用记录</div>'}</div>`;
  }
  return content;
}

/* ───────────── API 文档与完整示例 ───────────── */

function openApiOperations(spec) {
  const ops = [];
  for (const [pathKey, item] of Object.entries(spec?.paths || {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = item?.[method];
      if (!op) continue;
      ops.push({ path: pathKey, method: method.toUpperCase(), op, operationId: op.operationId || `${method}:${pathKey}` });
    }
  }
  return ops;
}

async function ensureOpenApi() {
  if (state.openapiSpec || state._openapiLoading) return;
  state._openapiLoading = true;
  try {
    const r = await api('/openapi.json');
    if (r?.ok && r.openapi) {
      const { status, ok, ...spec } = r;
      state.openapiSpec = spec;
    }
  } catch { /* ignore */ }
  state._openapiLoading = false;
  if (state.docsTab === 'openapi') renderView();
}

function renderOpenApiTab() {
  const spec = state.openapiSpec;
  if (!spec) {
    void ensureOpenApi();
    return '<div class="card"><div class="empty">正在加载 OpenAPI 3.1 规范…</div></div>';
  }
  const ops = openApiOperations(spec);
  const info = spec.info || {};
  const servers = spec.servers || [];
  const current = state.openapiOp ? ops.find((o) => o.operationId === state.openapiOp) : null;
  const tags = [...new Set(ops.map((o) => (o.op.tags || ['开放接口'])[0]))];
  const webhooks = Object.entries(spec.webhooks || {});
  const key = safeHeaderValue(state.selectedKey) ? state.selectedKey : '';
  let debug = '';
  if (current) {
    const params = (current.op.parameters || []).filter((p) => !(p.in === 'header' && p.name === 'X-Sandbox'));
    const hasBody = Boolean(current.op.requestBody);
    let bodySample = '';
    if (hasBody) {
      const schema = current.op.requestBody?.content?.['application/json']?.schema || {};
      bodySample = JSON.stringify(sampleFromSchema(schema), null, 2);
    }
    debug = `<div class="card" id="openapiDebug"><h3 class="card-title">在线调试 · ${esc(current.op.summary || current.operationId)}</h3>
      <p class="card-sub"><span class="tag ${current.method === 'GET' ? 'builtin' : 'ok'}">${current.method}</span> <code class="mono">${esc(current.path)}</code> · operationId <span class="mono">${esc(current.operationId)}</span></p>
      <div class="form-grid">
        <div class="field"><label>服务器地址（servers）</label><input class="input mono" id="oaBase" value="${esc(state.exampleBase || servers[0]?.url || PUBLIC_API_BASE)}" /></div>
        <div class="field"><label>API Key（沙箱同样需要鉴权）</label><input class="input mono" id="oaKey" value="${esc(key)}" placeholder="apk_..." /></div>
      </div>
      ${params.length ? `<div class="form-grid">${params.map((p) => `<div class="field"><label>${esc(p.name)}（${esc(p.in)}${p.required ? ' · 必填' : ''}）</label><input class="input" id="oaParam-${esc(p.name)}" data-param-in="${esc(p.in)}" data-param-name="${esc(p.name)}" placeholder="${esc(p.description || '')}" /></div>`).join('')}</div>` : ''}
      ${hasBody ? `<div class="field"><label>请求体 JSON（requestBody）</label><textarea class="input mono" id="oaBody" rows="8">${esc(bodySample)}</textarea></div>` : ''}
      <label class="switch-inline" style="margin-top:10px"><input type="checkbox" id="oaSandbox" ${state.openapiSandbox ? 'checked' : ''} /> X-Sandbox 沙箱模式（不扣积分，返回模拟数据）</label>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="openapi-send">发送请求</button>
        <button type="button" class="btn btn-soft" data-action="openapi-clear">清除结果</button></div>
      <div id="oaResultSlot" style="margin-top:12px">${state.openapiResult ? `<p class="card-sub">HTTP ${state.openapiResult.httpStatus}</p><pre class="code"><code>${esc(JSON.stringify(state.openapiResult.body, null, 2))}</code></pre>` : ''}</div>
    </div>`;
  }
  return `<div class="card"><h3 class="card-title">OpenAPI 3.1 规范</h3>
    <p class="card-sub">${esc(info.title || '')} v${esc(info.version || '')} · ${esc(info.description || '')}</p>
    <div class="grid-stats">
      <div class="stat-card"><small>接口路径</small><strong>${Object.keys(spec.paths || {}).length}</strong><small>操作 ${ops.length} 个</small></div>
      <div class="stat-card"><small>Webhook 事件</small><strong>${webhooks.length}</strong><small>异步回调定义</small></div>
      <div class="stat-card"><small>服务器</small><strong style="font-size:13px" class="mono">${esc(servers[0]?.url || '—')}</strong><small>${esc(servers[0]?.description || '')}</small></div>
      <div class="stat-card"><small>Schema 方言</small><strong style="font-size:12px" class="mono">${esc(spec.jsonSchemaDialect || '')}</strong><small>离线内嵌调试，无需外网 CDN</small></div>
    </div>
    <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="copy-openapi">复制 OpenAPI JSON</button>
      <button type="button" class="btn btn-soft btn-sm" data-action="openapi-refresh">重新加载规范</button></div>
  </div>
  ${debug}
  <div class="card"><h3 class="card-title">接口列表（按标签分组）</h3>
    ${tags.map((tag) => `<h4 style="margin:12px 0 6px;font-size:13px">${esc(tag)}</h4>
      <div class="table-wrap table-scroll"><table class="data"><thead><tr><th>方法</th><th>路径</th><th>摘要</th><th>operationId</th><th>调试</th></tr></thead><tbody>
      ${ops.filter((o) => (o.op.tags || ['开放接口'])[0] === tag).map((o) => `<tr><td><span class="tag ${o.method === 'GET' ? 'builtin' : 'ok'}">${o.method}</span></td>
        <td class="mono">${esc(o.path)}</td><td>${esc(o.op.summary || '')}</td><td class="mono" style="font-size:10.5px">${esc(o.operationId)}</td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="openapi-select" data-value="${esc(o.operationId)}">选择</button></td></tr>`).join('')}
      </tbody></table></div>`).join('')}
  </div>
  <div class="card"><h3 class="card-title">Webhook 定义（webhooks）</h3>
    ${webhooks.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>事件</th><th>POST 说明</th></tr></thead><tbody>
      ${webhooks.map(([name, def]) => `<tr><td class="mono">${esc(name)}</td><td>${esc(def?.post?.summary || def?.post?.description || '')}</td></tr>`).join('')}
    </tbody></table></div>` : '<div class="empty">未声明 Webhook</div>'}
  </div>`;
}

function renderDocs() {
  const baseUrl = state.exampleBase || PUBLIC_API_BASE;
  const key = state.selectedKey || state.userState?.keys?.find((k) => k.enabled)?.mask || 'YOUR_API_KEY';
  const codes = codeExamples(baseUrl, key);
  const langs = [['curl', 'cURL'], ['nodejs', 'Node.js'], ['typescript', 'TypeScript'], ['php', 'PHP 8.3'], ['python', 'Python 3'], ['java', 'Java 11+'], ['rust', 'Rust'], ['cpp', 'C++ 17']];
  const tabs = [['spec', '接口规范'], ['examples', '完整示例'], ['try', '在线调试'], ['openapi', 'OpenAPI 3.1'], ['faq', '常见问题 Q&A']];
  if (!state.docsTab) state.docsTab = 'spec';

  let content = '';
  if (state.docsTab === 'spec') {
    content = `
    <div class="card"><h3 class="card-title">接口概览</h3>
      <table class="kv-table">
        <tr><td>完整接口地址</td><td class="mono" style="overflow-wrap:anywhere">POST ${esc(baseUrl)}/api/v1/media/parse</td></tr>
        <tr><td>域名（Base URL）</td><td class="mono" style="overflow-wrap:anywhere">${esc(baseUrl)}</td></tr>
        <tr><td>接口路径</td><td class="mono">/api/v1/media/parse</td></tr>
        <tr><td>兼容方法</td><td>POST（JSON body） / GET（query 参数） / OPTIONS（CORS 预检）</td></tr>
        <tr><td>鉴权方式</td><td class="mono">Authorization: Bearer &lt;API_KEY&gt;</td></tr>
        <tr><td>备选鉴权</td><td class="mono">X-API-Key: &lt;API_KEY&gt;</td> 或 <span class="mono">?key=&lt;API_KEY&gt;</span></td></tr>
        <tr><td>内容类型</td><td class="mono">application/json; charset=utf-8</td></tr>
        <tr><td>跨域 CORS</td><td>已开放，浏览器 / 后端 / 移动端均可直接调用</td></tr>
        <tr><td>解析范围</td><td>内置 8 平台 + 本地扩展 45 平台，全程本地解析、零上游依赖</td></tr>
      </table>
    </div>
    <div class="card"><h3 class="card-title">请求参数</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>参数</th><th>类型</th><th>必填</th><th>说明</th></tr></thead><tbody>
        <tr><td class="mono">text</td><td>string</td><td>与 url 二选一</td><td>链接或含链接文本（支持整段中文分享文案，自动提取 URL）</td></tr>
        <tr><td class="mono">url</td><td>string</td><td>与 text 二选一</td><td>text 的别名，适合直接传 URL</td></tr>
        <tr><td class="mono">link</td><td>string</td><td>与 text 二选一</td><td>text 的别名</td></tr>
      </tbody></table></div>
    </div>
    <div class="card"><h3 class="card-title">响应字段（data）</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>字段</th><th>类型</th><th>说明</th></tr></thead><tbody>
        ${[
          ['source', 'string', 'builtin（内置引擎）/ local-ext（本地扩展）'],
          ['platform', 'string', '平台代码，如 blbl / dy / xhs'],
          ['platformName', 'string', '平台中文名'],
          ['type', 'string', 'video / image / audio / live / animated / unknown'],
          ['title', 'string', '作品标题'],
          ['description', 'string', '作品文案或简介'],
          ['author', 'string', '作者昵称'],
          ['authorId', 'string', '作者 ID（部分平台提供，其余为空字符串）'],
          ['avatar', 'string', '作者头像地址（部分平台提供，其余为空字符串）'],
          ['duration', 'number|null', '时长（秒）'],
          ['publishTime', 'string', '发布时间'],
          ['sizeText', 'string', '视频大小文本（如 12.34MB；未知为空字符串）'],
          ['videoSizeMb', 'number|null', '视频大小（MB，保留 2 位小数；未知为 null）'],
          ['cover', 'string', '封面图片地址'],
          ['videoUrl', 'string|null', '无水印视频直链'],
          ['videoList', 'string[]', '多视频列表（首项与 videoUrl 相同）'],
          ['audioUrl', 'string', '背景音乐 / 独立音频地址'],
          ['images', 'string[]', '图集地址列表'],
          ['liveItems', 'array', '实况图（封面 + 动态片段）'],
          ['music', 'object|null', '背景音乐信息（name / artist / url，部分平台提供）'],
          ['stats', 'object', '播放 / 点赞 / 评论 / 分享 / 收藏等计数'],
          ['tags', 'string[]', '标签列表'],
          ['subtitles', 'array', '平台字幕或歌词（部分平台）'],
          ['message', 'string', '解析提示信息（无提示时为空字符串）'],
          ['downloadHeaders', 'object', '下载直链所需请求头（Referer / UA 提示）'],
          ['cached', 'boolean', '是否命中 5 分钟热点缓存'],
        ].map(([k, t, d]) => `<tr><td class="mono">${k}</td><td class="mono">${t}</td><td>${d}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="card-sub" style="margin:12px 0 0">外层统一信封：<span class="mono">{ code, message, requestId, data, meta }</span></p>
    </div>
    <div class="card"><h3 class="card-title">响应元数据（meta）</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>字段</th><th>类型</th><th>说明</th></tr></thead><tbody>
        ${[
          ['api', 'string', '接口标识，如 media.parse'],
          ['version', 'string', '接口版本'],
          ['elapsedMs', 'number', '本次请求耗时（毫秒）'],
          ['rateLimit', 'object', '当前密钥限流信息（limit / remaining）'],
          ['creditsCost', 'number', '本次调用消耗积分（失败为 0）'],
          ['creditsRemaining', 'number', '本次调用后账号剩余可用积分'],
        ].map(([k, t, d]) => `<tr><td class="mono">${k}</td><td class="mono">${t}</td><td>${d}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card"><h3 class="card-title">错误码</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>HTTP</th><th>code</th><th>说明</th></tr></thead><tbody>
        ${[
          ['400', '40001 / 40002 / 40003', '缺少参数 / 文本过长 / JSON 非法'],
          ['401', '40101', '未提供或无效 API Key'],
          ['403', '40301–40304', '账号禁用 / 密钥禁用 / 积分不足 / IP 黑名单'],
          ['422', '42201–42203', '平台未识别或解析失败'],
          ['429', '42901 / 42902 / 42903', 'Key / 账号 / 平台全局三级限流'],
          ['503', '50300', 'API 总开关已关闭'],
        ].map(([h, c, d]) => `<tr><td>${h}</td><td class="mono">${c}</td><td>${d}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card"><h3 class="card-title">全部开放接口（${(state.publicSettings?.apis || []).length}）</h3>
      <p class="card-sub">由接口注册表自动生成，所有接口共用鉴权、限流、计费与文档</p>
      <div class="table-wrap table-scroll"><table class="data"><thead><tr><th>接口</th><th>路径</th><th>方法</th><th>说明与参数</th></tr></thead><tbody>
        ${(state.publicSettings?.apis || []).map((a) => `<tr><td><strong>${esc(a.title || a.id)}</strong><br><span class="muted mono" style="font-size:10.5px">${esc(a.id)}</span></td>
          <td class="mono">${esc(a.path)}</td><td class="mono">${esc((a.methods || []).join(' / '))}</td>
          <td>${esc(a.description || '')}${(a.params || []).length ? `<ul class="muted" style="margin:6px 0 0;padding-left:18px;font-size:11px">${a.params.map((p) => `<li><code class="mono">${esc(p.name)}</code>（${esc(p.type)}）${esc(p.description || '')}</li>`).join('')}</ul>` : ''}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  } else if (state.docsTab === 'examples') {
    const fullCode = `# 完整接口地址（域名 + 路径）：POST ${baseUrl}/api/v1/media/parse
# 1) 配置环境变量（密钥在用户中心 → API 密钥创建，仅显示一次）
export API_BASE_URL="${baseUrl}"
export API_KEY="apk_你的密钥"

# 2) 一条命令直接调用（POST，支持整段中文分享文案）
curl -X POST "$API_BASE_URL/api/v1/media/parse" \\
  -H 'Content-Type: application/json' \\
  -H "Authorization: Bearer $API_KEY" \\
  -d '{"text":"7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/"}'

# 3) 完整 Node.js 脚本（复制保存为 parse.mjs 即可运行）
#    node parse.mjs "粘贴任意链接或含链接文本"
const BASE = process.env.API_BASE_URL || '${baseUrl}';
const KEY  = process.env.API_KEY || 'apk_你的密钥';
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
  throw new Error('HTTP ' + res.status + ' / ' + json.code + ': ' + json.message);
}
const d = json.data;
console.log('平台：', d.platformName, '| 标题：', d.title, '| 作者：', d.author);
console.log('视频：', d.videoUrl || '无', '| 大小：', d.videoSizeMb != null ? d.videoSizeMb + ' MB' : '未知', '| 图集：', (d.images || []).length, '张');
console.log('下载所需请求头：', d.downloadHeaders || {});
console.log('本次消耗积分：', json.meta.creditsCost, '| 账号剩余积分：', json.meta.creditsRemaining, '| 耗时：', json.meta.elapsedMs, 'ms');`;
    content = `<div class="card"><h3 class="card-title">完整可直接使用的示例</h3>
      <p class="card-sub">从配置环境变量到成功解析、处理错误与下载直链，一次跑通；完整接口地址（域名 + 路径）<span class="mono" style="overflow-wrap:anywhere">POST ${esc(baseUrl)}/api/v1/media/parse</span></p>
      <pre class="code"><code>${esc(fullCode)}</code></pre>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="copy" data-value="${esc(fullCode)}">复制完整示例</button>
        <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(baseUrl + '/api/v1/media/parse')}">复制完整接口地址</button></div>
      <div class="warn-box" style="margin-top:14px">仓库 <span class="mono">examples/</span> 附带全部可直接运行的示例（含 cURL / Node.js / TypeScript / PHP / Python、批量与直链诊断、Webhook 验签、本地播放代理），清单见 <span class="mono">examples/README.md</span>；完整版 <span class="mono">examples/nodejs/full-example.mjs</span> 含错误处理、结果保存与按 downloadHeaders 下载。本页示例不含咔咔珂插件相关内容。</div>
    </div>
    <div class="card"><h3 class="card-title">多语言调用示例</h3>
      <p class="card-sub">可填入完整 API Key 实时生成各语言代码，覆盖 POST / GET、含链接文本与 UTF-8 编码</p>
      <div class="field" style="max-width:420px;margin-bottom:14px"><label>示例使用的 API Key</label><input class="input mono" id="exampleKey" value="${esc(key)}" /></div>
      <div class="tabs">${langs.map(([k, label]) => `<button type="button" class="tab ${state.exampleLang === k ? 'active' : ''}" data-action="elang" data-value="${k}">${label}</button>`).join('')}</div>
      <pre class="code"><code>${esc(codes[state.exampleLang] || codes.nodejs)}</code></pre>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="copy-code">复制代码</button></div>
      <div class="warn-box" style="margin-top:14px">部分平台 CDN 有防盗链校验（如 B 站校验 Referer、抖音拒绝站外 Referer），浏览器直接打开裸链可能 403；请按返回的 <span class="mono">downloadHeaders</span> 在客户端下载，或用本地播放代理（流量不经过本站服务器）。</div>
    </div>`;
  } else if (state.docsTab === 'openapi') {
    content = renderOpenApiTab();
  } else if (state.docsTab === 'try') {
    const tryApi = state.tryApi || 'media.parse';
    const w = state.tryWeather || {};
    const sandboxOn = Boolean(state.trySandbox);
    const needKey = !['media.parse', 'weather'].includes(tryApi);
    let fields = '';
    if (tryApi === 'weather') {
      fields = `<div class="form-grid" style="margin-top:12px">
        <div class="field"><label>城市 / 省份（dz，与 ip 二选一）</label><input class="input" id="tryWeatherDz" value="${esc(w.dz || '')}" placeholder="例如 广州市、湖南、东京" /></div>
        <div class="field"><label>公网 IP（ip）</label><input class="input" id="tryWeatherIp" value="${esc(w.ip || '')}" placeholder="例如 1.2.3.4" /></div>
        <div class="field"><label>上级区域（adm，同名消歧）</label><input class="input" id="tryWeatherAdm" value="${esc(w.adm || '')}" placeholder="例如 上海" /></div>
        <div class="field"><label>逐小时预报（hours，1-168）</label><input class="input" id="tryWeatherHours" type="number" min="1" max="168" value="${esc(w.hours || '24')}" /></div>
        <div class="field"><label>数据源（from）</label><select class="input" id="tryWeatherFrom">
          ${[['', '自动（推荐）'], ['qweather', '和风天气'], ['wtr.in', 'wtr.in'], ['open-meteo', 'Open-Meteo']].map(([k, label]) => `<option value="${k}" ${(w.from || '') === k ? 'selected' : ''}>${label}</option>`).join('')}
        </select></div>
        <div class="field"><label>返回格式（return）</label><select class="input" id="tryWeatherReturn">
          <option value="json" ${(w.return || 'json') === 'json' ? 'selected' : ''}>JSON</option>
          <option value="text" ${w.return === 'text' ? 'selected' : ''}>文本</option>
        </select></div>
      </div>`;
    } else if (tryApi === 'media.summarize') {
      fields = `<div class="field" style="margin-top:12px"><label>链接或含链接文本（可选，自动解析后摘要）</label>
        <textarea class="parse-textarea" id="tryText" placeholder="可选：粘贴分享链接自动解析；也可只填下方标题 / 简介 / 标签"></textarea></div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>标题（title）</label><input class="input" id="tryTitle" placeholder="直接提供标题" /></div>
          <div class="field"><label>标签（tags，逗号分隔）</label><input class="input" id="tryTags" placeholder="例如 美食, 探店" /></div>
        </div>
        <div class="field"><label>简介 / 文案（description）</label><textarea class="input" id="tryDesc" rows="3" placeholder="直接提供简介或文案"></textarea></div>`;
    } else if (tryApi === 'media.share') {
      fields = `<div class="field" style="margin-top:12px"><label>链接或含链接文本</label>
        <textarea class="parse-textarea" id="tryText" placeholder="粘贴分享链接或整段分享文案，生成短链分享页"></textarea></div>
        <div class="form-grid" style="margin-top:12px">
          <div class="field"><label>有效期（小时，0 = 永久，最长 720）</label><input class="input" id="tryShareHours" type="number" min="0" max="720" value="168" /></div>
          <div class="field"><label>备注（note）</label><input class="input" id="tryShareNote" placeholder="分享备注" /></div>
        </div>`;
    } else if (tryApi === 'media.batch') {
      fields = `<div class="field" style="margin-top:12px"><label>链接清单（每行一条，最多 100 条，支持 CSV 表头）</label>
        <textarea class="parse-textarea" id="tryBatchItems" placeholder="每行一个链接或含链接文本，最多 100 条"></textarea></div>`;
    } else if (tryApi === 'media.audio') {
      fields = `<div class="field" style="margin-top:12px"><label>链接或含链接文本</label>
        <textarea class="parse-textarea" id="tryText" placeholder="粘贴分享链接，提取音频直链与字幕"></textarea></div>`;
    } else {
      fields = `<div class="field" style="margin-top:12px"><label>链接或含链接文本</label>
        <textarea class="parse-textarea" id="tryText" placeholder="粘贴分享链接或整段分享文案..."></textarea></div>`;
    }
    content = `<div class="card"><h3 class="card-title">在线调试与体验</h3>
      <p class="card-sub">使用当前密钥或登录态发起真实请求，立即查看完整 JSON 响应${needKey ? '；新增内容能力接口需填写 API Key 调用' : ''}</p>
      <div class="field"><label>选择接口</label><select class="input" id="tryApi">
        <option value="media.parse" ${tryApi === 'media.parse' ? 'selected' : ''}>媒体解析 · POST /api/v1/media/parse</option>
        <option value="media.audio" ${tryApi === 'media.audio' ? 'selected' : ''}>音频 / 字幕提取 · POST /api/v1/media/audio</option>
        <option value="media.summarize" ${tryApi === 'media.summarize' ? 'selected' : ''}>AI 内容摘要 · POST /api/v1/media/summarize</option>
        <option value="media.share" ${tryApi === 'media.share' ? 'selected' : ''}>解析结果短链分享 · POST /api/v1/media/share</option>
        <option value="media.batch" ${tryApi === 'media.batch' ? 'selected' : ''}>批量解析 · POST /api/v1/media/batch</option>
        <option value="weather" ${tryApi === 'weather' ? 'selected' : ''}>天气查询 · GET /api/weather</option>
      </select></div>
      <div class="field" style="margin-top:12px"><label>API Key（留空则使用登录态体验额度）</label><input class="input mono" id="tryKey" placeholder="${esc(state.userState?.keys?.find((k) => k.enabled)?.mask || 'apk_...')}" /></div>
      ${tryApi === 'weather' ? '' : `<label class="switch-inline" style="margin-top:12px"><input type="checkbox" id="trySandbox" ${sandboxOn ? 'checked' : ''} /> 沙箱模式（X-Sandbox：不扣积分，返回模拟数据，需填写 API Key）</label>`}
      ${fields}
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="docs-try">发送请求</button></div>
      <div id="tryResultSlot" style="margin-top:14px">${state.tryResult ? `<pre class="code"><code>${esc(JSON.stringify(state.tryResult, null, 2))}</code></pre>` : ''}</div>
    </div>`;
  } else {
    const baseCost = Math.max(0, Number(state.publicSettings.apiCosts?.['media.parse'] ?? state.publicSettings.creditCostPerCall ?? 1) || 0);
    const whCost = Math.max(0, Number(state.publicSettings.webhookCostPerDelivery ?? 1) || 0);
    const qas = [
      ['Q1：如何获取 API Key？密钥泄露了怎么办？',
        '登录 → 用户中心 → API 密钥 → 创建密钥，完整密钥仅创建时显示一次，请立即保存到安全位置。泄露后可在密钥列表禁用或删除该密钥并新建；每个账号最多 20 个密钥，支持设置单密钥 QPS、单日额度、IP 白名单与过期时间。'],
      ['Q2：返回里为什么没有 ok 字段？怎么判断成功？',
        '统一以 HTTP 状态码判断：200–299 为成功，其余为失败。成功时 meta.creditsCost 为本次扣除积分，meta.creditsRemaining 为本次调用后账号剩余可用积分；失败时 meta.creditsCost = 0。响应信封为 { code, message, requestId, data, meta }，code=0 表示成功，排查时请附上 requestId。'],
      ['Q3：为什么返回 401 / 403？',
        '401 表示缺少或无效 API Key，检查 Authorization: Bearer <KEY> 或 X-API-Key 请求头；403 常见原因：账号或密钥被禁用、积分不足（40303）、IP 不在密钥白名单（40304）、来源 IP 被拉黑（40300）。到用户中心查看余额与密钥状态即可定位。'],
      ['Q4：为什么返回 429 限流？如何合理调用？',
        '平台实施「全局 QPS → 账号 QPS → 单密钥 QPS」三级限流，另有单密钥单日额度。响应头 X-RateLimit-Limit / X-RateLimit-Remaining 表示当前密钥剩余额度；遇到 429 请按秒级退避重试，并为业务增加队列与缓存。'],
      ['Q5：为什么返回 422 解析失败？支持哪些输入？',
        '支持纯链接与整段中文分享文案（自动提取 URL，上限 4096 字符），text / url / link 三选一。42201 表示平台未识别，请确认链接属于支持列表；42202 表示未能识别平台；42203 表示上游解析失败（链接失效、需要登录态或平台风控），可稍后重试或传 skipCache: true 跳过缓存。'],
      ['Q6：为什么浏览器直接打开视频/图片直链会 403？',
        '部分平台 CDN 有防盗链校验（如 B 站要求 Referer: https://www.bilibili.com/，抖音要求不带站外 Referer），浏览器 <video> 与 JS 无法自定义 Referer。请按响应 data.downloadHeaders 在客户端请求头中带上对应字段下载；本地观看可运行 examples/nodejs/local-player-proxy.mjs（流量只经过你本机）。服务端仅返回 CDN 直链，不代理文件本体。'],
      ['Q7：重复解析同一个链接会重复扣积分吗？',
        '相同链接默认缓存 5 分钟，缓存命中会标记 data.cached=true 并仍按成功解析计费；传入 skipCache: true 可强制重新解析。管理员可在后台清空缓存。'],
      ['Q8：积分如何计算？失败会扣费吗？',
        `仅成功请求扣费，参数错误、鉴权失败、限流、解析失败均不扣积分。媒体解析优先按平台单独定价，未单独定价的平台按接口基础价 ${baseCost} 积分/次；可在前台「实时价格」页查看每个接口与每个平台的当前价格。Webhook 每条成功推送默认消耗 ${whCost} 积分（推送失败不扣费，积分不足不推送），管理员可在全局设置修改。`],
      ['Q9：GET 和 POST 有什么区别？可以浏览器直调吗？',
        'POST 传 JSON body {"text": "..."} 推荐用于含链接文本；GET 用 ?url=... 或 ?text=... 传参。接口已开放 CORS 与 OPTIONS 预检，浏览器、Node.js、Python、PHP 均可直接调用；前端公开调用时请勿把密钥写死在页面源码中，应通过后端代理（密钥放服务端环境变量）。'],
      ['Q10：如何批量解析与导出结果？',
        `POST ${baseUrl}/api/v1/media/batch { "items": ["链接1", "链接2"] } 返回 202 与 jobId；随后 GET ${baseUrl}/api/v1/media/batch?jobId=<jobId>&format=csv 查询进度并导出 CSV / JSON。另提供 POST ${baseUrl}/api/v1/media/inspect 探测直链状态与所需下载请求头。`],
      ['Q11：Webhook 如何验签？为什么没有收到推送？',
        '用户中心 → Webhook 添加回调 URL 与事件（parse.success / parse.failed / task.changed）。推送头含 X-ParseFlow-Event、X-ParseFlow-Delivery、X-ParseFlow-Signature（sha256=HMAC(密钥, 原始 body)），失败自动重试一次。未收到请检查：回调地址公网可达、事件已勾选、账户积分 ≥ 每条推送费用；Webhook 列表会显示最近推送状态。'],
    ];
    content = `<div class="card"><h3 class="card-title">常见问题 Q&amp;A</h3>
      <p class="card-sub">API 接入中最常遇到的 11 个问题（不含咔咔珂插件内容）</p>
      ${qas.map(([q, a]) => `<details style="margin-bottom:8px"><summary>${esc(q)}</summary><p style="margin:8px 0 2px">${esc(a).replace(/&lt;code&gt;|&lt;\/code&gt;/g, '')}</p></details>`).join('')}
    </div>
    <div class="card"><h3 class="card-title">API 接入速查</h3>
      <table class="kv-table">
        <tr><td>1. 获取密钥</td><td>注册登录 → 用户中心 → API Key → 创建密钥（仅显示一次，请保存）</td></tr>
        <tr><td>2. 计费与限流</td><td>仅成功扣积分；Key / 账号 / 平台全局三级 QPS 限流，响应头带 X-RateLimit-*</td></tr>
        <tr><td>3. 实时价格</td><td>前台「实时价格」页逐项展示每个接口、每个平台与 Webhook 的当前积分</td></tr>
      </table>
    </div>`;
  }

  app.innerHTML = `
  <div class="section-head"><div><h1>API 文档</h1><p>完整接口规范、多语言示例与在线调试</p></div>
    <span class="chip builtin">RESTful · JSON · CORS</span></div>
  <div class="tabs">${tabs.map(([k, label]) => `<button type="button" class="tab ${state.docsTab === k ? 'active' : ''}" data-action="dtab" data-value="${k}">${label}</button>`).join('')}</div>
  ${content}`;
}

/* ───────────── 使用教程（从 使用教程/*.md 加载） ───────────── */

function inlineMd(s) {
  return esc(s).replace(/\\\|/g, '|').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function mdToHtml(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  let html = '', inCode = false, inTable = false;
  for (const line of lines) {
    if (/^```/.test(line)) {
      if (inCode) { html += '</code></pre>'; inCode = false; }
      else { html += '<pre class="code"><code>'; inCode = true; }
      continue;
    }
    if (inCode) { html += esc(line) + '\n'; continue; }
    if (/^\|/.test(line)) {
      if (!inTable) { html += '<div class="table-wrap"><table><thead><tr>'; inTable = 'head'; }
      const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
      if (inTable === 'head') { html += cells.map((c) => `<th>${inlineMd(c)}</th>`).join('') + '</tr></thead><tbody>'; inTable = 'body'; }
      else if (!/^[\s|:-]+$/.test(line)) html += '<tr>' + cells.map((c) => `<td>${inlineMd(c)}</td>`).join('') + '</tr>';
      continue;
    }
    if (inTable) { html += '</tbody></table></div>'; inTable = false; }
    if (/^#\s/.test(line)) html += `<h1>${inlineMd(line.replace(/^#\s/, ''))}</h1>`;
    else if (/^##\s/.test(line)) html += `<h2>${inlineMd(line.replace(/^##\s/, ''))}</h2>`;
    else if (/^###\s/.test(line)) html += `<h3>${inlineMd(line.replace(/^###\s/, ''))}</h3>`;
    else if (/^\s*[-*]\s/.test(line)) html += `<li>${inlineMd(line.replace(/^\s*[-*]\s/, ''))}</li>`;
    else if (line.trim()) html += `<p>${inlineMd(line)}</p>`;
  }
  if (inCode) html += '</code></pre>';
  if (inTable) html += '</tbody></table></div>';
  return html;
}

async function loadTutorials() {
  const lang = getLang() === 'en' ? 'en' : 'zh';
  state._tutorialError = '';
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    let res;
    try {
      res = await api(`/api/tutorials?lang=${encodeURIComponent(lang)}`, { signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
    state.tutorialDocs = res.ok && Array.isArray(res.data?.items) ? res.data.items : [];
    if (!res.ok) state._tutorialError = res.message || `HTTP ${res.status}`;
    if (!state.tutorialDocs.length && !state._tutorialError) state._tutorialError = '暂无教程文档';
    if (state.tutorialIndex >= state.tutorialDocs.length) state.tutorialIndex = 0;
  } catch (e) {
    state._tutorialError = e?.name === 'AbortError' ? '加载超时' : (e?.message || '网络异常');
    state.tutorialDocs = [];
  } finally {
    state._tutorialLoaded = true;
    renderView();
  }
}

function renderTutorials() {
  const docs = state.tutorialDocs;
  if (!docs.length) {
    const err = state._tutorialError;
    app.innerHTML = `<div class="section-head"><div><h1>使用教程</h1><p>${err ? '加载失败' : '加载中…'}</p></div></div>
      <div class="card"><div class="empty">${err ? esc(err) : '正在加载教程…'}${err ? `<div style="margin-top:12px"><button type="button" class="btn btn-primary btn-sm" data-action="tutorial-retry">重试加载</button></div>` : ''}</div></div>`;
    if (!state._tutorialLoaded) { state._tutorialLoaded = true; void loadTutorials(); }
    return;
  }
  const cur = docs[state.tutorialIndex] || docs[0];
  app.innerHTML = `
  <div class="section-head"><div><h1>使用教程</h1><p>从注册到调用 API，从入门到进阶的完整指南</p></div>
    <span class="chip builtin">${docs.length} 篇文档</span></div>
  <div class="doc-layout">
    <div class="card doc-nav">${docs.map((d, i) => `<button type="button" class="${i === state.tutorialIndex ? 'active' : ''}" data-action="tutorial" data-value="${i}">${esc(d.title)}</button>`).join('')}</div>
    <div class="card doc-body">${mdToHtml(cur.content)}</div>
  </div>`;
}

/* ───────────── 调用排行榜（今天 / 本周 / 本月 / 今年） ───────────── */

async function ensureRankings() {
  if (state._rankLoading) return;
  const reqRange = state.rankRange;
  state._rankLoading = true;
  const res = await api(`/api/rankings?range=${encodeURIComponent(reqRange)}`).catch(() => null);
  state._rankLoading = false;
  if (state.rankRange !== reqRange) return;
  state.rankings = res && res.ok ? { ...res.data, _range: reqRange } : { error: (res && res.message) || '排行榜加载失败', _range: reqRange };
  if (PAGE === 'home' && state.route === 'rankings') renderView();
}

function rankCardHtml(title, sub, rows, unit, mode) {
  const max = Math.max(1, ...rows.map((r) => Number(r.calls) || 0));
  return `<div class="card rank-card"><h3 class="card-title">${title}</h3><p class="card-sub">${sub}</p>
    ${rows.length ? `<ol class="rank-list">${rows.map((row, i) => {
      const name = mode === 'api' ? (row.name || row.path || '') : (row.name || row.username || '');
      const calls = Number(row.calls) || 0;
      const pct = Math.max(4, Math.round((calls / max) * 100));
      return `<li class="rank-item">
        <span class="rank-no ${i < 3 ? 'top' : ''}">${i + 1}</span>
        <div class="rank-main">
          <div class="rank-line"><span class="rank-name">${esc(name)}</span><strong>${fmtNum(calls)} ${unit}</strong></div>
          <div class="rank-track"><span style="width:${pct}%"></span></div>
        </div></li>`;
    }).join('')}</ol>` : '<div class="empty">暂无数据</div>'}
  </div>`;
}

function renderRankings() {
  const cur = state.rankings && state.rankings._range === state.rankRange ? state.rankings : null;
  if (!cur && !state._rankLoading) void ensureRankings();
  const tabs = [['today', '今天'], ['week', '本周'], ['month', '本月'], ['year', '今年']];
  const head = `<div class="section-head">
      <div><h1>调用排行榜</h1><p>统计平台真实调用量，含全站累计调用，按平台、接口与用户聚合排行</p></div>
      <span class="chip builtin">实时数据</span>
    </div>
    <div class="tabs rank-tabs">${tabs.map(([k, label]) => `<button type="button" class="tab ${state.rankRange === k ? 'active' : ''}" data-action="rank-range" data-value="${k}">${label}</button>`).join('')}</div>`;
  if (!cur) {
    app.innerHTML = `${head}<div class="card"><div class="empty">正在加载排行榜…</div></div>`;
    return;
  }
  if (cur.error) {
    app.innerHTML = `${head}<div class="card"><div class="empty">${esc(cur.error)}</div></div>`;
    return;
  }
  const t = cur.totals || {};
  const series = Array.isArray(cur.series) ? cur.series : [];
  const max = Math.max(1, ...series.map((s) => Number(s.total) || 0));
  const chart = series.length ? `<div class="rank-chart">${series.map((s) => {
    const v = Number(s.total) || 0;
    const h = v ? Math.max(4, Math.round((v / max) * 148)) : 2;
    return `<div class="rank-col" title="${esc(s.label)} · ${v} 次"><div class="rank-bar" style="height:${h}px"></div><span class="rank-x">${esc(s.label)}</span></div>`;
  }).join('')}</div>` : '<div class="empty">暂无数据</div>';
  app.innerHTML = `${head}
    <div class="card rank-hero">
      <div class="rank-hero-head">
        <div><span class="rank-kpi-label">区间调用量</span><div class="rank-total">${fmtNum(t.calls ?? 0)}</div>
          <div class="rank-alltime"><span class="price-chip base">全站累计调用 <strong>${fmtNum(cur.allTime?.calls ?? 0)}</strong> 次</span></div></div>
        <div class="rank-hero-meta">
          <span class="price-chip">成功率 <strong>${t.successRate ?? 0}%</strong></span>
          <span class="price-chip">成功 <strong>${fmtNum(t.success ?? 0)}</strong></span>
          <span class="price-chip">消耗积分 <strong>${fmtNum(t.credits ?? 0)}</strong></span>
          <span class="price-chip">累计成功 <strong>${fmtNum(cur.allTime?.success ?? 0)}</strong></span>
          <span class="price-chip">累计消耗 <strong>${fmtNum(cur.allTime?.credits ?? 0)}</strong></span>
        </div>
      </div>
      <div class="rank-chart-wrap">${chart}</div>
    </div>
    <div class="rank-grid">
      ${rankCardHtml('平台排行', '各平台调用次数排行', cur.platforms || [], '次')}
      ${rankCardHtml('接口排行', '各接口调用次数排行', cur.apis || [], '次', 'api')}
      ${rankCardHtml('用户排行', '调用次数最多的用户', cur.users || [], '次')}
    </div>`;
}

function renderView() {
  try {
    if (PAGE === 'user') app.innerHTML = renderUserCenter();
    else if (PAGE === 'admin') app.innerHTML = renderAdmin();
    else if (state.route === 'tutorials') renderTutorials();
    else if (state.route === 'docs') renderDocs();
    else if (state.route === 'rankings') renderRankings();
    else if (state.route === 'prices') renderPrices();
    else renderHome();
    applyI18n(app, getLang(), true);
    tickUptime();
    tickAutoCacheFactor();
    wirePlayer();
  } catch (e) {
    console.error('[渲染异常]', e);
    app.innerHTML = `<div class="card"><div class="empty">界面渲染异常：${esc(e?.message || e)}</div></div>`;
  }
}

/* ───────────── 登录 / 注册弹窗 ───────────── */

function openAuth(mode = 'login') {
  // 打开弹窗时拉取最新公开设置，确保「注册赠送积分 / 邀请奖励」随管理员修改实时更新
  void api('/api/auth/public').then((pub) => {
    if (!pub?.ok) return;
    state.publicSettings = pub.data;
    if (!backdrop.hidden) {
      const hint = $('#authRewardHint');
      if (hint) hint.textContent = `填写邀请码：好友得 ${fmtNum(pub.data.inviteRewardInviter ?? 500)} 积分，你额外得 ${fmtNum(pub.data.inviteRewardInvitee ?? 1000)} 积分。`;
      const foot = $('#authFootHint');
      if (foot) foot.textContent = `注册需邮箱验证，即赠送 ${fmtNum(pub.data.defaultCredits ?? 100)} 积分${pub.data.inviteRewardInvitee ? `；填写有效邀请码可额外获得 ${fmtNum(pub.data.inviteRewardInvitee)} 积分` : ''}。`;
      const qqHelp = $('#authQqHelp');
      if (qqHelp) qqHelp.innerHTML = qqAuthHelpHtml();
    }
  }).catch(() => {});
  modalTitle.textContent = mode === 'register' ? '注册新账号' : '登录 ParseFlow';
  if (mode === 'forgot') {
    modalTitle.textContent = '找回密码';
    modalBody.innerHTML = `
      <p class="muted" style="font-size:12.5px;margin:0 0 12px">输入注册时使用的邮箱，获取验证码后重新设置登录密码。</p>
      <div class="field"><label>注册邮箱</label><input class="input" id="resetEmail" type="email" placeholder="you@example.com" /></div>
      <div class="field"><label>邮箱验证码</label>
        <div style="display:flex;gap:8px"><input class="input" id="resetCode" placeholder="6 位验证码" /><button type="button" class="btn btn-soft btn-sm" data-action="send-reset-code" style="white-space:nowrap">发送验证码</button></div>
      </div>
      <div class="field"><label>新密码</label><input class="input" id="resetPass" type="password" autocomplete="new-password" placeholder="至少 6 位" /></div>
      <div class="field"><label>确认新密码</label><input class="input" id="resetPass2" type="password" autocomplete="new-password" placeholder="再次输入新密码" /></div>
      ${state.publicSettings.smtpConfigured === false ? '<div class="warn-box" style="margin-bottom:12px">邮件服务暂不可用，请稍后重试或联系管理员。</div>' : ''}
      <div class="btn-row"><button type="button" class="btn btn-primary" style="flex:1" data-action="reset-submit">重置密码</button>
        <button type="button" class="btn btn-soft" data-action="auth-mode" data-value="login">返回登录</button></div>`;
    applyI18n(modalBody, getLang());
    backdrop.hidden = false;
    return;
  }
  modalBody.innerHTML = `
    <div class="tabs">
      <button type="button" class="tab ${mode === 'login' ? 'active' : ''}" data-action="auth-mode" data-value="login">登录</button>
      <button type="button" class="tab ${mode === 'register' ? 'active' : ''}" data-action="auth-mode" data-value="register">注册</button>
    </div>
    <div class="field"><label>用户名</label><input class="input" id="authUser" autocomplete="username" placeholder="3-32 位字母、数字、下划线" /></div>
    <div class="field"><label>密码</label><input class="input" id="authPass" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" placeholder="至少 6 位" /></div>
    ${mode === 'login' ? '<div style="text-align:right;margin:-6px 0 10px"><button type="button" class="btn btn-soft btn-sm" data-action="open-forgot">忘记密码？</button></div>' : ''}
    ${mode === 'register' ? `
      <div class="field"><label>邮箱（用于接收验证码）</label><input class="input" id="authEmail" type="email" placeholder="you@example.com" /></div>
      <div class="field"><label>邮箱验证码</label>
        <div style="display:flex;gap:8px"><input class="input" id="authCode" placeholder="6 位验证码" /><button type="button" class="btn btn-soft btn-sm" data-action="send-email-code" style="white-space:nowrap">发送验证码</button></div>
      </div>
      <div class="field"><label>邀请码（选填）</label><input class="input mono" id="authInvite" placeholder="好友的邀请码（如 PFU-XXXXXX）" value="${esc(state.pendingInvite || '')}" /></div>
      <p class="muted" id="authRewardHint" style="font-size:12px;margin:-4px 0 10px">填写邀请码：好友得 ${fmtNum(state.publicSettings.inviteRewardInviter ?? 500)} 积分，你额外得 ${fmtNum(state.publicSettings.inviteRewardInvitee ?? 1000)} 积分。</p>
      ${state.publicSettings.affiliate?.enabled === false ? '' : `<div class="field"><label>推广码（选填）</label><input class="input mono" id="authAffiliate" placeholder="推广员的推广码（如 AF-XXXXXX）" value="${esc(state.pendingAffiliate || '')}" /></div>
      <p class="muted" style="font-size:12px;margin:-4px 0 10px">填写推广员的推广码后，你将绑定为其下级用户（仅首次生效）；邀请码用于领取注册奖励，两者可同时填写。</p>`}
      ${state.publicSettings.smtpConfigured === false ? '<div class="warn-box" style="margin-bottom:12px">邮件服务暂不可用，请稍后重试或加入官方 QQ 交流群获取协助。</div>' : ''}
    `     : '<div class="field"><label>2FA 动态验证码（若已开启）</label><input class="input" id="authTotp" placeholder="6 位动态码，未开启可留空" /></div>'}
    <div class="btn-row"><button type="button" class="btn btn-primary" style="flex:1" data-action="auth-submit" data-value="${mode}">${mode === 'login' ? '登录' : '注册并登录'}</button></div>
    ${mode === 'login' ? `<div class="warn-box" id="authQqHelp" style="margin-top:14px">${qqAuthHelpHtml()}</div>` : ''}
    ${mode === 'register' ? `<p class="muted" id="authFootHint" style="font-size:12px;margin:10px 0 0">注册需邮箱验证，即赠送 ${fmtNum(state.publicSettings.defaultCredits ?? 100)} 积分${state.publicSettings.inviteRewardInvitee ? `；填写有效邀请码可额外获得 ${fmtNum(state.publicSettings.inviteRewardInvitee)} 积分` : ''}。</p>` : ''}`;
  backdrop.hidden = false;
}
function closeAuth() { backdrop.hidden = true; }

function openRevealKey(id, name) {
  modalTitle.textContent = '查看完整 API Key';
  modalBody.innerHTML = `
    <p class="muted" style="font-size:12.5px;margin:0 0 14px">密钥 <strong>${esc(name || '')}</strong> 仅支持本人输入登录密码后查看，操作会记入安全审计。</p>
    <div class="field"><label>登录密码</label><input class="input" id="revealPass" type="password" autocomplete="current-password" placeholder="请输入登录密码" /></div>
    <div class="btn-row"><button type="button" class="btn btn-primary" style="flex:1" data-action="reveal-key-submit" data-value="${esc(id)}">验证并查看</button></div>
    <div id="revealSlot"></div>`;
  backdrop.hidden = false;
  $('#revealPass')?.focus();
}

async function submitRevealKey(id) {
  const password = $('#revealPass')?.value || '';
  if (!password) return toast('请输入登录密码', true);
  const res = await api(`/api/user/keys/${id}/reveal`, { method: 'POST', body: { password } });
  if (!res.ok) return toast(res.message || '验证失败', true);
  const slot = $('#revealSlot');
  if (slot) slot.innerHTML = `<div class="secret-box" style="margin-top:14px;flex-wrap:wrap">
      <code class="mono" style="flex:1;word-break:break-all">${esc(res.data.secret)}</code>
      <button type="button" class="btn btn-primary btn-sm" data-action="copy" data-value="${esc(res.data.secret)}">复制完整密钥</button>
    </div>
    <p class="muted" style="font-size:11.5px;margin:8px 0 0">请勿在公开渠道分享此密钥；如怀疑泄露请立即禁用并重建。</p>`;
  $('#revealPass').value = '';
  toast('已验证，密钥仅本次显示');
}

async function submitAuth(mode) {
  const username = $('#authUser')?.value.trim();
  const password = $('#authPass')?.value || '';
  const payload = mode === 'register'
    ? { username, password, email: $('#authEmail')?.value.trim(), code: $('#authCode')?.value.trim(), inviteCode: $('#authInvite')?.value.trim() || '', affiliateCode: $('#authAffiliate')?.value.trim() || '' }
    : { username, password, totpCode: $('#authTotp')?.value.trim() };
  const res = await api(`/api/auth/${mode}`, { method: 'POST', body: payload });
  if (!res.ok) return toast(res.message || '操作失败', true);
  closeAuth();
  const rw = res.data?.rewards;
  if (mode === 'register' && rw && rw.inviteExtra > 0) toast(`注册成功，共获得 ${rw.total} 积分（含邀请奖励 ${rw.inviteExtra}）`);
  else if (mode === 'register' && rw?.affiliate) toast(`注册成功，已绑定推广人 ${rw.affiliate}`);
  else toast(mode === 'register' ? '注册成功，欢迎使用' : '登录成功');
  state.pendingInvite = '';
  state.pendingAffiliate = '';
  await refreshState();
}

/* ───────────── 新模块弹窗 ───────────── */

function openCampaignModal(c) {
  const isEdit = Boolean(c);
  state.campaignEditId = c?.id || '';
  modalTitle.textContent = isEdit ? '编辑限时活动' : '新建限时活动';
  const toLocal = (ts) => (ts ? dtLocal(ts) : '');
  modalBody.innerHTML = `<div class="field"><label>活动名称</label><input class="input" id="campaignName" value="${esc(c?.name || '')}" placeholder="例如：双十一双倍积分" /></div>
    <div class="form-grid">
      <div class="field"><label>活动类型</label><select class="input" id="campaignType">
        <option value="bonus" ${(c?.type || 'bonus') === 'bonus' ? 'selected' : ''}>积分加成（入账翻倍）</option>
        <option value="discount" ${c?.type === 'discount' ? 'selected' : ''}>限时折扣（接口 / 平台降价）</option>
      </select></div>
      <div class="field"><label>活动力度（加成倍率如 2；折扣如 0.8 表示 8 折）</label><input class="input" id="campaignMultiplier" type="number" min="0.0001" step="0.01" value="${Number(c?.multiplier ?? 2)}" /></div>
    </div>
    <div class="form-grid">
      <div class="field"><label>限定接口 ID（逗号分隔，折扣用，留空不限）</label><input class="input" id="campaignApiIds" value="${esc((c?.apiIds || []).join(', '))}" placeholder="例如 media.parse" /></div>
      <div class="field"><label>限定平台（逗号分隔，折扣用，留空不限）</label><input class="input" id="campaignPlatforms" value="${esc((c?.platforms || []).join(', '))}" placeholder="例如 网易云音乐, QQ音乐" /></div>
    </div>
    <div class="field"><label>加成来源（可选，逗号分隔，留空表示全部正向入账）</label><input class="input" id="campaignSources" value="${esc((c?.sources || []).join(', '))}" placeholder="可选 checkin / invite / register / plan / redeem / other" /></div>
    <div class="form-grid">
      <div class="field"><label>开始时间（可选）</label><input class="input" id="campaignStartsAt" type="datetime-local" value="${esc(toLocal(c?.startsAt))}" /></div>
      <div class="field"><label>结束时间（可选）</label><input class="input" id="campaignEndsAt" type="datetime-local" value="${esc(toLocal(c?.endsAt))}" /></div>
    </div>
    <div class="field"><label>备注（可选）</label><input class="input" id="campaignNote" value="${esc(c?.note || '')}" /></div>
    <label class="switch-inline"><input type="checkbox" id="campaignEnabled" ${c?.enabled !== false ? 'checked' : ''} /> 启用该活动</label>
    <div class="btn-row"><button type="button" class="btn btn-primary" style="flex:1" data-action="save-campaign">保存活动</button></div>`;
  backdrop.hidden = false;
}

/* ───────────── 事件委托 ───────────── */

document.addEventListener('input', (e) => {
  if (e.target?.id === 'parseInput') state.parseInput = e.target.value;
  if (e.target?.id === 'checkinAnswer') {
    const cap = state.checkinCaptcha;
    const btn = $('#checkinBtn');
    if (btn && cap) {
      const v = e.target.value.trim();
      btn.disabled = !(v !== '' && Number.isFinite(Number(v)) && Number(v) === cap.answer);
    }
  }
});
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const value = el.dataset.value;

  if (action === 'proxy-info') {
    const u = el.dataset.url || '';
    const p = el.dataset.platform || '';
    state.proxyRaw = { url: u, platform: p };
    const r = await api(`/api/user/proxy-download/info?url=${encodeURIComponent(u)}&platform=${encodeURIComponent(p)}&threads=1`);
    if (!r.ok) return toast(r.message || '获取文件大小失败', true);
    return openProxyConfirm(r.data);
  }
  if (action === 'direct-start') return startDirectDownload(state.proxyInfo || {});
  if (action === 'proxy-start') return startProxyDownload(state.proxyInfo || {});
  if (action === 'proxy-close') return closeProxyConfirm();
  if (action === 'proxy-cancel') {
    proxyAbort?.abort();
    if (state.proxyTask) { state.proxyTask.status = 'canceled'; updateProxyProgress(); }
    return;
  }
  if (action === 'proxy-dismiss') { state.proxyTask = null; updateProxyProgress(); return; }

  if (action === 'page') {
    state.pages[el.dataset.key || ''] = Math.max(1, Number(value) || 1);
    return renderView();
  }
  if (action === 'open-auth') return openAuth('login');
  if (action === 'auth-mode') return openAuth(value);
  if (action === 'open-forgot') return openAuth('forgot');
  if (action === 'send-reset-code') {
    const email = $('#resetEmail')?.value.trim();
    if (!email) return toast('请先填写注册邮箱', true);
    const r = await api('/api/auth/password/forgot', { method: 'POST', body: { email } });
    toast(r.ok ? '验证码已发送，请查收邮箱' : (r.message || '发送失败'), !r.ok);
    return;
  }
  if (action === 'reset-submit') {
    const email = $('#resetEmail')?.value.trim();
    const code = $('#resetCode')?.value.trim();
    const password = $('#resetPass')?.value || '';
    const password2 = $('#resetPass2')?.value || '';
    if (!email) return toast('请填写注册邮箱', true);
    if (!code) return toast('请填写邮箱验证码', true);
    if (password.length < 6) return toast('新密码至少 6 位', true);
    if (password !== password2) return toast('两次输入的新密码不一致', true);
    const r = await api('/api/auth/password/reset', { method: 'POST', body: { email, code, password } });
    if (!r.ok) return toast(r.message || '重置失败', true);
    toast('密码已重置，请使用新密码登录');
    openAuth('login');
    const u = $('#authUser');
    if (u && r.data?.username) u.value = r.data.username;
    $('#authPass')?.focus();
    return;
  }
  if (action === 'auth-submit') return submitAuth(value);
  if (action === 'close-modal') return closeAuth();
  if (action === 'logout') {
    await api('/api/auth/logout', { method: 'POST' });
    state.parseResult = null;
    toast('已退出登录');
    return refreshState();
  }
  if (action === 'parse') return runParse();
  if (action === 'clear-input') {
    state.parseInput = '';
    state.parseResult = null;
    renderView();
    $('#parseInput')?.focus();
    return;
  }
  if (action === 'filter') { state.platformFilter = value; return renderView(); }
  if (action === 'copy' || action === 'copy-json' || action === 'copy-code') {
    // api() 会附加 status/ok 供前端判断；复制 JSON 时剔除，保证与真实 HTTP 响应一致
    const text = action === 'copy-json' ? JSON.stringify((({ status, ok, ...rest }) => rest)(state.parseResult || {}), null, 2)
      : action === 'copy-code' ? codeExamples($('#exampleBase')?.value || state.exampleBase || PUBLIC_API_BASE, $('#exampleKey')?.value || 'YOUR_API_KEY')[state.exampleLang]
      : value || '';
    try { await navigator.clipboard.writeText(text); toast('已复制到剪贴板'); }
    catch { toast('复制失败，请手动选择文本', true); }
    return;
  }
  if (action === 'utab') {
    state.userTab = value;
    if (value !== 'keys') state.newKeyCreated = null;
    renderNav();
    closeSidebar();
    if (value === 'reports') {
      renderView();
      await loadReport();
      return;
    }
    renderView();
    // 切换用户中心标签时刷新服务端设置（注册赠送积分、邀请奖励、签到区间等均为实时值）
    void refreshState();
    return;
  }
  if (action === 'atab') {
    state.adminTab = value;
    if (value !== 'extapps') state.extAppCreated = null;
    renderNav();
    closeSidebar();
    renderView();
    if (['campaigns', 'orders', 'affiliate', 'reports', 'deliveries', 'batch', 'health', 'loginalerts', 'extapps'].includes(value)) void loadExtras();
    return;
  }
  if (action === 'dtab') {
    state.docsTab = value;
    if (value === 'openapi') void ensureOpenApi();
    return renderView();
  }
  if (action === 'tutorial') { state.tutorialIndex = Number(value) || 0; return renderView(); }
  if (action === 'tutorial-retry') { state._tutorialLoaded = false; state.tutorialDocs = []; state._tutorialError = ''; return renderView(); }
  if (action === 'send-email-code') {
    const email = $('#authEmail')?.value.trim();
    if (!email) return toast('请先填写邮箱', true);
    const r = await api('/api/auth/email/code', { method: 'POST', body: { email } });
    toast(r.ok ? '验证码已发送，请查收邮箱' : (r.message || '发送失败'), !r.ok);
    return;
  }
  if (action === 'elang') { state.exampleLang = value; return renderView(); }
  if (action === 'apply-example-base') {
    const v = $('#exampleBase')?.value.trim();
    if (!v || !/^https?:\/\//i.test(v)) return toast('请输入合法的 http(s) 地址', true);
    state.exampleBase = v.replace(/\/+$/, '');
    state.selectedKey = $('#exampleKey')?.value.trim() || state.selectedKey;
    toast('示例地址已更新'); return renderView();
  }
  if (action === 'docs-try') {
    const k = $('#tryKey')?.value.trim();
    if (k && !safeHeaderValue(k)) return toast('API Key 含非法字符（可能复制到的是掩码），请粘贴完整密钥', true);
    const base = state.userState?.baseUrl || location.origin;
    const apiSel = $('#tryApi')?.value || 'media.parse';
    const sandbox = Boolean($('#trySandbox')?.checked);
    state.trySandbox = sandbox;
    const headers = {};
    if (k) headers.Authorization = `Bearer ${k}`;
    if (sandbox) headers['X-Sandbox'] = 'true';
    let url = '';
    let options = {};
    if (apiSel === 'weather') {
      const w = {
        dz: $('#tryWeatherDz')?.value.trim() || '',
        ip: $('#tryWeatherIp')?.value.trim() || '',
        adm: $('#tryWeatherAdm')?.value.trim() || '',
        hours: $('#tryWeatherHours')?.value.trim() || '',
        from: $('#tryWeatherFrom')?.value || '',
        return: $('#tryWeatherReturn')?.value || 'json',
      };
      state.tryWeather = w;
      const qs = new URLSearchParams();
      for (const [key, val] of Object.entries(w)) if (val) qs.set(key, val);
      url = k ? `${base}/api/weather?${qs}` : `/api/user/weather-demo?${qs}`;
      options = { method: 'GET', headers };
    } else if (apiSel === 'media.parse') {
      const text = $('#tryText')?.value.trim();
      if (!text) return toast('请输入链接或含链接文本', true);
      if (!k) {
        if (sandbox) return toast('沙箱模式需填写 API Key', true);
        url = '/api/user/demo';
        options = { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ text }) };
      } else {
        url = `${base}/api/v1/media/parse`;
        options = { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ text, ...(sandbox ? { sandbox: true } : {}) }) };
      }
    } else {
      if (!k) return toast('该接口需填写 API Key 后调用', true);
      const post = (path, body) => {
        url = `${base}${path}`;
        options = { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ ...body, ...(sandbox ? { sandbox: true } : {}) }) };
      };
      if (apiSel === 'media.audio') {
        const text = $('#tryText')?.value.trim();
        if (!text) return toast('请输入链接或含链接文本', true);
        post('/api/v1/media/audio', { text });
      } else if (apiSel === 'media.summarize') {
        const text = $('#tryText')?.value.trim() || '';
        const title = $('#tryTitle')?.value.trim() || '';
        const description = $('#tryDesc')?.value.trim() || '';
        const tags = ($('#tryTags')?.value || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean);
        if (!text && !title && !description && !tags.length) return toast('请输入链接，或填写标题 / 简介 / 标签中的至少一项', true);
        post('/api/v1/media/summarize', { ...(text ? { text } : {}), ...(title ? { title } : {}), ...(description ? { description } : {}), ...(tags.length ? { tags } : {}) });
      } else if (apiSel === 'media.share') {
        const text = $('#tryText')?.value.trim();
        if (!text) return toast('请输入链接或含链接文本', true);
        const hoursRaw = $('#tryShareHours')?.value;
        const expiresInHours = hoursRaw === '' || hoursRaw === undefined ? 168 : Number(hoursRaw);
        post('/api/v1/media/share', { text, ...(Number.isFinite(expiresInHours) ? { expiresInHours } : {}), ...($('#tryShareNote')?.value.trim() ? { note: $('#tryShareNote').value.trim() } : {}) });
      } else if (apiSel === 'media.batch') {
        const items = String($('#tryBatchItems')?.value || '').split('\n').map((x) => x.trim()).filter(Boolean);
        if (!items.length) return toast('请填写至少一条链接', true);
        if (items.length > 100) return toast('一次最多提交 100 条链接', true);
        post('/api/v1/media/batch', { items });
      }
    }
    if (!url) return;
    try {
      const res = await fetch(url, options);
      state.tryResult = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
      state.tryResult.httpStatus = res.status;
      renderView();
      if (res.status < 200 || res.status >= 300) toast(state.tryResult.message || '请求失败', true);
    } catch (e) { toast(e.message || '请求失败', true); }
    return;
  }

  if (action === 'create-key') {
    const res = await api('/api/user/keys', { method: 'POST', body: { name: $('#newKeyName')?.value, rateLimit: Number($('#newKeyRate')?.value) || 0 } });
    if (!res.ok) return toast(res.message, true);
    toast('API Key 创建成功');
    state.selectedKey = res.data.secret;
    // 存入状态由模板渲染，避免异步刷新重绘后提示丢失（secret 仅本次会话内显示）
    state.newKeyCreated = { name: res.data.key?.name || $('#newKeyName')?.value || 'API Key', secret: res.data.secret };
    await refreshState();
    return;
  }
  if (action === 'reveal-key') return openRevealKey(value, el.dataset.name);
  if (action === 'reveal-key-submit') return submitRevealKey(value);
  if (action === 'toggle-key' || action === 'delete-key') {
    const url = action === 'toggle-key' ? `/api/user/keys/${value}/toggle` : `/api/user/keys/${value}`;
    const res = await api(url, { method: action === 'toggle-key' ? 'POST' : 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast(action === 'toggle-key' ? '状态已更新' : '密钥已删除');
    return refreshState();
  }
  if (action === 'clear-user-logs') {
    if (!confirm('确认清空个人调用日志？')) return;
    const res = await api('/api/user/logs', { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已清空'); return refreshState();
  }
  if (action === 'redeem') {
    const res = await api('/api/user/redeem', { method: 'POST', body: { code: $('#redeemCode')?.value.trim() } });
    if (!res.ok) return toast(res.message, true);
    const d = res.data || {};
    toast(d.packageDays > 0 ? `兑换成功：+${d.credits} 积分（有效期 ${d.packageDays} 天）` : `兑换成功：+${d.credits} 积分`);
    return refreshState();
  }
  if (action === 'create-webhook') {
    const events = [...document.querySelectorAll('.wh-event:checked')].map((x) => x.value);
    if (!events.length) return toast('请至少选择一个订阅事件', true);
    const res = await api('/api/user/webhooks', { method: 'POST', body: { url: $('#whUrl')?.value.trim(), secret: $('#whSecret')?.value.trim(), events } });
    if (!res.ok) return toast(res.message, true);
    toast('Webhook 已添加'); return refreshState();
  }
  if (action === 'delete-webhook') {
    const res = await api(`/api/user/webhooks/${value}`, { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已删除'); return refreshState();
  }
  if (action === 'edit-webhook') {
    const w = (state.userExtras.webhooks?.webhooks || []).find((x) => x.id === value);
    if (!w) return toast('Webhook 不存在', true);
    const evs = state.userExtras['webhook-events']?.events || state.userExtras.webhooks?.events || state.publicSettings.webhookEvents || [];
    state.webhookEditId = w.id;
    modalTitle.textContent = '编辑 Webhook';
    modalBody.innerHTML = `<div class="field"><label>回调地址</label><input class="input mono" id="whEditUrl" value="${esc(w.url)}" /></div>
      <div class="field"><label>订阅事件（至少一项）</label><div style="display:flex;flex-wrap:wrap;gap:8px 14px">
        ${evs.map((ev) => `<label class="switch-inline"><input type="checkbox" class="wh-edit-event" value="${esc(ev.id)}" ${(w.events || []).includes(ev.id) ? 'checked' : ''} /> ${esc(ev.label)}</label>`).join('')}
      </div></div>
      <div class="field"><label>签名密钥（留空保持不变）</label><input class="input" id="whEditSecret" placeholder="留空不修改" /></div>
      <label class="switch-inline"><input type="checkbox" id="whEditEnabled" ${w.enabled ? 'checked' : ''} /> 启用该 Webhook</label>
      <div class="btn-row"><button type="button" class="btn btn-primary" style="flex:1" data-action="save-webhook" data-value="${esc(w.id)}">保存修改</button></div>`;
    backdrop.hidden = false;
    return;
  }
  if (action === 'save-webhook') {
    const events = [...document.querySelectorAll('.wh-edit-event:checked')].map((x) => x.value);
    if (!events.length) return toast('请至少选择一个订阅事件', true);
    const body = { url: $('#whEditUrl')?.value.trim(), events, enabled: Boolean($('#whEditEnabled')?.checked) };
    const sec = $('#whEditSecret')?.value.trim();
    if (sec) body.secret = sec;
    const res = await api(`/api/user/webhooks/${encodeURIComponent(value)}`, { method: 'PATCH', body });
    if (!res.ok) return toast(res.message || '保存失败', true);
    closeAuth();
    toast('Webhook 已更新'); return refreshState();
  }
  if (action === 'replay-delivery') {
    const res = await api(`/api/user/webhook-deliveries/${encodeURIComponent(value)}/replay`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '重放失败', true);
    toast('已重新入队投递'); return refreshState();
  }
  if (action === 'bind-affiliate') {
    const code = $('#affBindCode')?.value.trim();
    if (!code) return toast('请输入推广码', true);
    const res = await api('/api/user/affiliate/bind', { method: 'POST', body: { code } });
    if (!res.ok) return toast(res.message || '绑定失败', true);
    toast(`已绑定推广人 ${res.data.inviter || ''}`);
    return refreshState();
  }
  if (action === 'withdraw-affiliate') {
    if (!confirm(translateText('确认将可提现返佣转入积分账户？', getLang()))) return;
    const res = await api('/api/user/affiliate/withdraw', { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '提现失败', true);
    toast(`提现成功：+${res.data.amount} 积分`);
    return refreshState();
  }
  if (action === 'do-transfer') {
    const to = $('#transferTo')?.value.trim();
    const amount = Number($('#transferAmount')?.value);
    if (!to) return toast('请输入接收用户', true);
    if (!(amount > 0)) return toast('请输入大于 0 的转赠积分', true);
    if (!confirm(translateText(`确认转赠 ${amount} 积分给 ${to}？`, getLang()))) return;
    const res = await api('/api/user/transfer', { method: 'POST', body: { to, amount, note: $('#transferNote')?.value.trim() || '' } });
    if (!res.ok) return toast(res.message || '转赠失败', true);
    toast(`转赠成功，已到账 ${res.data.transfer.amount} 积分`);
    return refreshState();
  }
  if (action === 'create-recharge') {
    const planId = $('#rechargePlan')?.value;
    if (!planId) return toast('请选择充值套餐', true);
    const res = await api('/api/user/recharge', { method: 'POST', body: { planId, currency: $('#rechargeCurrency')?.value, channel: $('#rechargeChannel')?.value } });
    if (!res.ok) return toast(res.message || '创建订单失败', true);
    toast('订单已创建，请按说明完成支付');
    return refreshState();
  }
  if (action === 'cancel-recharge') {
    if (!confirm(translateText('确认取消该充值订单？', getLang()))) return;
    const res = await api(`/api/user/recharge/${encodeURIComponent(value)}/cancel`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '取消失败', true);
    toast('订单已取消'); return refreshState();
  }
  if (action === 'load-report') { await loadReport(); return; }
  if (action === 'export-report') {
    const fmt = el.dataset.format || 'csv';
    try {
      const res = await fetch(`/api/user/reports?period=${encodeURIComponent(state.reportPeriod || 'monthly')}&format=${encodeURIComponent(fmt)}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return toast('导出失败', true);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `parseflow-report.${fmt}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('已开始下载报表');
    } catch { toast('导出失败', true); }
    return;
  }
  if (action === 'save-report-pref') {
    const res = await api('/api/user/reports/pref', { method: 'POST', body: {
      enabled: Boolean($('#reportPrefEnabled')?.checked),
      frequency: $('#reportPrefFreq')?.value || 'weekly',
      format: $('#reportPrefFormat')?.value || 'pdf',
    } });
    if (!res.ok) return toast(res.message || '保存失败', true);
    toast('报表订阅设置已保存'); return refreshState();
  }
  if (action === 'send-report-test') {
    toast('正在发送测试邮件…');
    const res = await api('/api/user/reports/test-email', { method: 'POST', body: { period: state.reportPeriod || 'monthly', format: $('#reportPrefFormat')?.value || 'pdf' } });
    if (!res.ok) return toast(res.message || '发送失败', true);
    toast('测试报表邮件已发送');
    return loadExtras();
  }
  if (action === 'kick-session') {
    if (!confirm(translateText('确认将该会话踢下线？外部应用会话会同时吊销其专用 API Key。', getLang()))) return;
    const res = await api(`/api/user/sessions/${encodeURIComponent(value)}/revoke`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '操作失败', true);
    toast('已踢下线'); return refreshState();
  }
  if (action === 'freeze-sessions') {
    if (!confirm(translateText('确认冻结全部登录会话？当前会话也会失效并需要重新登录。', getLang()))) return;
    const res = await api('/api/user/security/freeze-sessions', { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '操作失败', true);
    toast('已冻结全部登录会话，请重新登录');
    return refreshState();
  }
  if (action === 'create-batch-job') {
    const batchContent = $('#batchContent')?.value || '';
    if (!batchContent.trim()) return toast('请粘贴链接清单', true);
    const res = await api('/api/user/batch/jobs', { method: 'POST', body: { content: batchContent } });
    if (!res.ok) return toast(res.message || '提交失败', true);
    toast('批量任务已提交');
    return refreshState();
  }
  if (action === 'export-batch') {
    const format = el.dataset.format || 'zip';
    try {
      const res = await fetch(`/api/user/batch/jobs/${encodeURIComponent(value)}/export?format=${encodeURIComponent(format)}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return toast('导出失败', true);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `parseflow-batch-${value}.${format}`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('已开始下载');
    } catch { toast('导出失败', true); }
    return;
  }
  if (action === 'create-share') {
    const shareUrl = $('#shareUrl')?.value.trim();
    const title = $('#shareTitle')?.value.trim();
    if (!shareUrl || !/^https?:\/\//i.test(shareUrl)) return toast('请填写合法的直链地址', true);
    const hours = Number($('#shareHours')?.value ?? 168);
    const maxViews = Number($('#shareMaxViews')?.value || 0);
    const res = await api('/api/user/shares', { method: 'POST', body: {
      data: { title: title || '分享', videoUrl: shareUrl, cover: $('#shareCover')?.value.trim() || '', description: $('#shareDesc')?.value.trim() || '' },
      expiresInHours: Number.isFinite(hours) ? hours : 168,
      note: $('#shareNote')?.value.trim() || '',
      password: $('#sharePassword')?.value || '',
      maxViews: Number.isFinite(maxViews) && maxViews >= 0 ? maxViews : 0,
    } });
    if (!res.ok) return toast(res.message || '创建失败', true);
    toast('分享已创建');
    return refreshState();
  }
  if (action === 'delete-share') {
    if (!confirm(translateText('确认删除该分享？短链将立即失效。', getLang()))) return;
    const res = await api(`/api/user/shares/${encodeURIComponent(value)}`, { method: 'DELETE' });
    if (!res.ok) return toast(res.message || '删除失败', true);
    toast('分享已删除'); return refreshState();
  }
  if (action === 'query-extauth') {
    const code = $('#extCode')?.value.trim() || '';
    if (!code) return toast('请输入授权验证码', true);
    const res = await api(`/api/user/external-auth/pending?code=${encodeURIComponent(code)}`);
    if (!res.ok) {
      state.extAuthPending = null;
      renderView();
      return toast(res.message || '未找到待授权请求', true);
    }
    state.extAuthPending = { ...res.data, code: res.data.code };
    return renderView();
  }
  if (action === 'confirm-extauth') {
    const approve = el.dataset.approve === 'true';
    if (!approve && !confirm(translateText('确认拒绝该授权请求？', getLang()))) return;
    const pd = state.extAuthPending;
    const res = await api('/api/user/external-auth/confirm', { method: 'POST', body: { code: value, approve } });
    if (!res.ok) return toast(res.message || '操作失败', true);
    toast(approve ? `已授权，外部应用轮询后即可换取凭据${pd?.authCost > 0 ? `（已扣 ${fmtNum(pd.authCost)} 积分）` : ''}` : '已拒绝该授权请求');
    state.extAuthPending = null;
    // 授权记录在外部应用轮询换取时才生成：自动延迟刷新几次，无需手动刷新页面
    for (const delay of [2500, 5000, 9000, 15000]) {
      setTimeout(() => { if (state.userTab === 'extauth' && state.user) void loadExtras(); }, delay);
    }
    return refreshState();
  }
  if (action === 'revoke-extauth') {
    if (!confirm(translateText('确认吊销该授权？对应的专用 API Key 将被禁用。', getLang()))) return;
    const res = await api(`/api/user/external-auth/grants/${encodeURIComponent(value)}`, { method: 'DELETE' });
    if (!res.ok) return toast(res.message || '吊销失败', true);
    toast('授权已吊销'); return refreshState();
  }
  if (action === 'create-extapp') {
    const name = $('#extAppName')?.value.trim();
    if (!name) return toast('请填写应用名称', true);
    const res = await api('/admin/api/external-auth/apps', { method: 'POST', body: {
      name,
      publicClient: ($('#extAppPublic')?.value || 'true') === 'true',
      note: $('#extAppNote')?.value.trim() || '',
    } });
    if (!res.ok) return toast(res.message || '创建失败', true);
    toast('外部应用已创建');
    // 存入状态由模板渲染，避免 loadExtras 异步重绘后 secret 提示丢失（仅当前标签页会话内显示）
    state.extAppCreated = { name: res.data.app.name, clientId: res.data.app.clientId, secret: res.data.clientSecret || '' };
    await refreshState();
    return;
  }
  if (action === 'toggle-extapp') {
    const enable = el.dataset.on !== '1';
    const res = await api(`/admin/api/external-auth/apps/${encodeURIComponent(value)}`, { method: 'POST', body: { enabled: enable } });
    if (!res.ok) return toast(res.message || '操作失败', true);
    toast(enable ? '应用已启用' : '应用已禁用'); return refreshState();
  }
  if (action === 'delete-extapp') {
    if (!confirm(translateText(`确认删除应用「${el.dataset.name || value}」？其全部授权将被吊销并禁用对应 Key。`, getLang()))) return;
    const res = await api(`/admin/api/external-auth/apps/${encodeURIComponent(value)}`, { method: 'DELETE' });
    if (!res.ok) return toast(res.message || '删除失败', true);
    toast('应用已删除，授权已吊销'); return refreshState();
  }
  if (action === 'revoke-extgrant') {
    if (!confirm(translateText('确认吊销该授权？对应 API Key 将被禁用。', getLang()))) return;
    const res = await api(`/admin/api/external-auth/grants/${encodeURIComponent(value)}/revoke`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '吊销失败', true);
    toast('授权已吊销'); return refreshState();
  }
  if (action === 'create-task') {
    const res = await api('/api/user/tasks', { method: 'POST', body: { name: $('#taskName')?.value.trim(), text: $('#taskText')?.value.trim(), intervalMinutes: Number($('#taskInterval')?.value) || 60 } });
    if (!res.ok) return toast(res.message, true);
    toast('任务已创建'); return refreshState();
  }
  if (action === 'run-task') {
    const res = await api(`/api/user/tasks/${value}/run`, { method: 'POST' });
    if (!res.ok) return toast(res.message, true);
    toast('已触发执行'); return refreshState();
  }
  if (action === 'delete-task') {
    const res = await api(`/api/user/tasks/${value}`, { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已删除'); return refreshState();
  }
  if (action === 'clear-cache') {
    const res = await api('/api/user/cache', { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('缓存已清空'); return refreshState();
  }
  if (action === 'clear-proxy-tasks') {
    const res = await api('/api/user/proxy-tasks', { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('下载记录已清空'); return refreshState();
  }
  if (action === 'setup-2fa') {
    const slot = $('#twoFaSlot');
    if (state.user.twoFactorEnabled) {
      const code = prompt('请输入 6 位动态验证码或登录密码以关闭 2FA：');
      if (!code) return;
      const res = await api('/api/auth/2fa/disable', { method: 'POST', body: { code } });
      if (!res.ok) return toast(res.message, true);
      toast('2FA 已关闭'); return refreshState();
    }
    const pass = prompt('请输入登录密码以生成 2FA 密钥：');
    if (!pass) return;
    const res = await api('/api/auth/2fa/setup', { method: 'POST', body: { password: pass } });
    if (!res.ok) return toast(res.message, true);
    if (slot) slot.innerHTML = `<div class="secret-box" style="margin-top:12px"><code class="mono" style="flex:1;word-break:break-all">${esc(res.data.secret)}</code>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(res.data.secret)}">复制</button></div>
      <div class="form-grid" style="margin-top:12px"><div class="field"><label>输入验证器中的 6 位动态码以启用</label><input class="input" id="twoFaCode" placeholder="000000" /></div></div>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="enable-2fa">启用 2FA</button></div>`;
    return;
  }
  if (action === 'enable-2fa') {
    const res = await api('/api/auth/2fa/enable', { method: 'POST', body: { code: $('#twoFaCode')?.value.trim() } });
    if (!res.ok) return toast(res.message, true);
    toast('2FA 已启用'); return refreshState();
  }
  if (action === 'create-user') {
    const res = await api('/admin/api/users', { method: 'POST', body: { username: $('#newUserName')?.value, password: $('#newUserPass')?.value } });
    if (!res.ok) return toast(res.message, true);
    toast('用户创建成功'); return refreshState();
  }
  if (action === 'open-plan') return openPlanModal(value, el.dataset.name || value);
  if (action === 'close-plan') { $('#planBackdrop')?.remove(); return; }
  if (action === 'save-plan') {
    const res = await api(`/admin/api/users/${value}/plan`, {
      method: 'POST', body: { planId: $('#planId')?.value, months: Number($('#planMonths')?.value) || 1 },
    });
    if (!res.ok) return toast(res.message, true);
    $('#planBackdrop')?.remove();
    toast('套餐已开通，月初自动重置积分'); return refreshState();
  }
  if (action === 'adjust-credits') {
    const delta = Number($(`#creditDelta-${value}`)?.value);
    if (!Number.isFinite(delta) || delta === 0) return toast('请输入非零积分变动值', true);
    const res = await api(`/admin/api/users/${value}`, { method: 'POST', body: { creditsDelta: delta } });
    if (!res.ok) return toast(res.message, true);
    toast('积分已调整'); return refreshState();
  }
  if (action === 'toggle-user') {
    const u = state.adminState?.users.find((x) => x.id === value);
    if (!u) return toast('用户不存在', true);
    const res = await api(`/admin/api/users/${value}`, { method: 'POST', body: { enabled: !u.enabled } });
    if (!res.ok) return toast(res.message, true);
    toast('用户状态已更新'); return refreshState();
  }
  if (action === 'admin-toggle-key' || action === 'admin-delete-key') {
    const url = action === 'admin-toggle-key' ? `/admin/api/keys/${value}/toggle` : `/admin/api/keys/${value}`;
    const res = await api(url, { method: action === 'admin-toggle-key' ? 'POST' : 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已更新'); return refreshState();
  }
  if (action === 'apply-batch-cost') {
    const keys = new Set(batchSelectedKeys('api'));
    if (!keys.size) return toast('请先勾选要填充的接口（可点表头全选）', true);
    const v = roundCredits($('#batchApiCost')?.value);
    if (!Number.isFinite(v) || v < 0 || $('#batchApiCost')?.value.trim() === '') return toast('请输入不小于 0 的积分（最多 2 位小数）', true);
    document.querySelectorAll('[data-api-cost]').forEach((el) => {
      if (keys.has(el.dataset.apiCost)) el.value = String(v);
    });
    return toast(`已填充 ${keys.size} 个接口，请点击保存设置使其生效`);
  }
  if (action === 'add-announcement') {
    const title = $('#annTitle')?.value.trim() || '';
    const content = $('#annContent')?.value.trim() || '';
    if (!title && !content) return toast('请填写公告标题或内容', true);
    const cur = Array.isArray(state.adminState?.settings?.announcements) ? state.adminState.settings.announcements : [];
    const next = [{ id: Math.random().toString(36).slice(2, 12), title: title || '站点公告', content, createdAt: Date.now() }, ...cur];
    const res = await api('/admin/api/settings', { method: 'POST', body: { announcements: next } });
    if (!res.ok) return toast(res.message, true);
    toast('公告已发布');
    return refreshState();
  }
  if (action === 'delete-announcement') {
    if (!confirm(translateText('确认删除该公告？', getLang()))) return;
    const cur = Array.isArray(state.adminState?.settings?.announcements) ? state.adminState.settings.announcements : [];
    const res = await api('/admin/api/settings', { method: 'POST', body: { announcements: cur.filter((x) => x.id !== value) } });
    if (!res.ok) return toast(res.message, true);
    toast('公告已删除');
    return refreshState();
  }
  if (action === 'notif-tab') { state.notifTab = value; return renderNotif(); }
  if (action === 'notif-close') return toggleNotif(false);
  if (action === 'rank-range') {
    state.rankRange = value;
    state.rankings = null;
    return renderView();
  }
  if (action === 'price-filter') { state.priceFilter = value; return renderView(); }
  if (action === 'apply-batch-platform-cost') {
    const keys = new Set(batchSelectedKeys('platform'));
    if (!keys.size) return toast('请先勾选要填充的平台（可点表头全选）', true);
    const raw = $('#batchPlatformCost')?.value.trim();
    if (raw === '') return toast('请输入不小于 0 的积分（最多 2 位小数）', true);
    const v = roundCredits(raw);
    if (!Number.isFinite(v) || v < 0) return toast('请输入不小于 0 的积分（最多 2 位小数）', true);
    document.querySelectorAll('[data-platform-cost]').forEach((el) => {
      if (keys.has(el.dataset.platformCost)) el.value = String(v);
    });
    return toast(`已填充 ${keys.size} 个平台，请点击保存设置使其生效`);
  }
  if (action === 'clear-selected-platform-cost') {
    const keys = new Set(batchSelectedKeys('platform'));
    if (!keys.size) return toast('请先勾选要清空的平台', true);
    document.querySelectorAll('[data-platform-cost]').forEach((el) => {
      if (keys.has(el.dataset.platformCost)) el.value = '';
    });
    return toast(`已清空 ${keys.size} 个平台单独定价，保存后生效`);
  }
  if (action === 'clear-batch-platform-cost') {
    document.querySelectorAll('[data-platform-cost]').forEach((el) => { el.value = ''; });
    return toast('已清空全部平台单独定价，保存后生效');
  }
  if (action === 'save-settings') {
    const patch = {};
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const k = el.dataset.setting;
      if (el.type === 'checkbox') patch[k] = el.checked;
      else if (k === 'ipBlacklist') patch[k] = el.value.split(',').map((s) => s.trim()).filter(Boolean);
      else if (k === 'announcement') patch[k] = el.value;
      else patch[k] = Number(el.value);
    });
    const apiCosts = {};
    document.querySelectorAll('[data-api-cost]').forEach((el) => {
      const id = el.dataset.apiCost;
      const n = Number(el.value);
      if (id && Number.isFinite(n) && n >= 0) apiCosts[id] = roundCredits(n);
    });
    if (Object.keys(apiCosts).length) patch.apiCosts = apiCosts;
    const platformCosts = {};
    document.querySelectorAll('[data-platform-cost]').forEach((el) => {
      const name = el.dataset.platformCost;
      if (!name) return;
      const raw = el.value.trim();
      if (raw === '') platformCosts[name] = null;
      else {
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) platformCosts[name] = roundCredits(n);
      }
    });
    if (Object.keys(platformCosts).length) patch.platformCosts = platformCosts;
    const res = await api('/admin/api/settings', { method: 'POST', body: patch });
    if (!res.ok) return toast(res.message, true);
    toast('设置已保存'); return refreshState();
  }
  if (action === 'qq-add') {
    const cur = collectQqDraft();
    cur.push({ name: '', number: '', link: '' });
    state.qqDraft = cur;
    return renderView();
  }
  if (action === 'qq-remove') {
    const cur = collectQqDraft();
    cur.splice(Number(value) || 0, 1);
    state.qqDraft = cur;
    return renderView();
  }
  if (action === 'qq-save') {
    const qqGroups = collectQqDraft().filter((g) => g.number || g.link);
    const res = await api('/admin/api/settings', { method: 'POST', body: { qqGroups } });
    if (!res.ok) return toast(res.message, true);
    state.qqDraft = null;
    toast('官方 QQ 交流群已保存');
    return refreshState();
  }
  if (action === 'admin-reset-pass') {
    const name = el.dataset.name || '';
    const pass = prompt(translateText(`为用户 ${name} 设置新密码（至少 6 位）：`, getLang()));
    if (!pass) return;
    if (String(pass).length < 6) return toast('密码至少 6 位', true);
    const res = await api(`/admin/api/users/${value}`, { method: 'POST', body: { password: pass } });
    if (!res.ok) return toast(res.message, true);
    toast('密码已重置'); return refreshState();
  }
  if (action === 'create-invite') {
    const toTime = (v) => {
      if (!v) return null;
      const t = Date.parse(v);
      return Number.isFinite(t) ? t : null;
    };
    const body = {
      credits: Number($('#inviteCredits')?.value) || 100,
      count: Number($('#inviteCount')?.value) || 1,
      note: $('#inviteNote')?.value.trim() || '',
      maxUses: Math.max(0, Math.floor(Number($('#inviteMaxUses')?.value ?? 1))),
      perUserLimit: Math.max(0, Math.floor(Number($('#invitePerUser')?.value ?? 1))),
      rewardType: $('#inviteReward')?.value || 'fixed',
      packageDays: Math.max(0, Math.floor(Number($('#invitePackageDays')?.value) || 0)),
      tiers: String($('#inviteTiers')?.value || '').split(/[,\s，]+/).map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0).map((n) => ({ credits: roundCredits(n) })),
      startsAt: toTime($('#inviteStartsAt')?.value),
      endsAt: toTime($('#inviteEndsAt')?.value),
      audienceUsers: String($('#inviteUsers')?.value || '').split(/[,\s，]+/).map((x) => x.trim()).filter(Boolean),
      audienceEmails: String($('#inviteEmails')?.value || '').split(/[,\s，]+/).map((x) => x.trim()).filter(Boolean),
    };
    const minV = Number($('#inviteCreditsMin')?.value);
    const maxV = Number($('#inviteCreditsMax')?.value);
    if (Number.isFinite(minV) && minV > 0) body.creditsMin = roundCredits(minV);
    if (Number.isFinite(maxV) && maxV > 0) body.creditsMax = roundCredits(maxV);
    if (body.rewardType === 'random' && (!body.creditsMin || !body.creditsMax)) {
      return toast('随机礼包请填写最小与最大积分', true);
    }
    if (body.rewardType === 'tiered' && !body.tiers.length) {
      return toast('阶梯奖励请填写至少一档积分（如 100,200,300）', true);
    }
    const res = await api('/admin/api/invites', { method: 'POST', body });
    if (!res.ok) return toast(res.message, true);
    state.lastInvites = (res.data.invites || []).map((x) => x.code);
    toast(`已生成 ${state.lastInvites.length} 个兑换码`);
    return refreshState();
  }
  if (action === 'view-invite') {
    const res = await api(`/admin/api/redemptions?code=${encodeURIComponent(value)}`).catch(() => null);
    if (!res?.ok) return toast(res?.message || '加载明细失败', true);
    state.inviteDetail = res.data;
    return renderView();
  }
  if (action === 'close-invite-detail') {
    state.inviteDetail = null;
    return renderView();
  }
  if (action === 'toggle-invite') {
    const res = await api(`/admin/api/invites/${encodeURIComponent(value)}/toggle`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message, true);
    toast('兑换码状态已更新'); return refreshState();
  }
  if (action === 'delete-invite') {
    if (!confirm(translateText('确认删除该兑换码？已兑换记录不受影响。', getLang()))) return;
    const res = await api(`/admin/api/invites/${encodeURIComponent(value)}`, { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('兑换码已删除'); return refreshState();
  }
  if (action === 'add-plan') {
    const tbody = $('#planRows');
    if (!tbody) return;
    const id = 'plan_' + Math.random().toString(36).slice(2, 8);
    tbody.insertAdjacentHTML('beforeend', `<tr>
      <td><input class="input" style="width:130px;padding:4px 8px" type="text" id="planName-${id}" value="新套餐" /> <span class="muted mono" style="font-size:10.5px">${id}</span></td>
      <td><input class="input" style="width:96px;padding:4px 8px" type="number" min="0" step="0.0001" id="planCredits-${id}" value="1000" /></td>
      <td><input class="input" style="width:80px;padding:4px 8px" type="number" min="0" step="0.0001" id="planPrice-${id}" value="0" /></td>
      <td><input class="input" style="width:84px;padding:4px 8px" type="number" min="0" id="planDays-${id}" value="30" /></td>
      <td><label class="switch-inline"><input type="checkbox" id="planEnabled-${id}" checked /> 启用</label></td>
      <td><button type="button" class="btn btn-soft btn-sm" data-action="save-plan" data-value="${id}">保存</button>
        <button type="button" class="btn btn-danger btn-sm" data-action="delete-plan" data-value="${id}">删除</button></td></tr>`);
    return toast('请填写新套餐后点击「保存」');
  }
  if (action === 'delete-plan') {
    if (!confirm(translateText('确认删除该套餐？对已开通该套餐的用户将清除权限并回退免费套餐。', getLang()))) return;
    const res = await api('/admin/api/plans/delete', { method: 'POST', body: { id: value } });
    if (!res.ok) return toast(res.message, true);
    toast('套餐已删除，用户权限已清除并回退免费套餐'); return refreshState();
  }
  if (action === 'export-ledger') {
    const rows = state.filteredLedger || [];
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = '\uFEFF' + [['时间', '变动', '余额', '说明'], ...rows.map((l) => [fmtTime(l.at), l.delta >= 0 ? '+' + l.delta : l.delta, l.balance, l.reason || ''])]
      .map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `parseflow-credits-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return toast(`已导出 ${rows.length} 条流水`);
  }
  if (action === 'clear-user-perms') {
    if (!confirm(translateText('确认清除该用户的自定义 QPS、用户组与套餐权限？积分余额不受影响。', getLang()))) return;
    const res = await api(`/admin/api/users/${value}/clear-perms`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message, true);
    toast('权限已清除并回退默认组 / 免费套餐'); return refreshState();
  }
  if (action === 'save-plan') {
    const id = value;
    const plan = {
      id,
      name: String($(`#planName-${id}`)?.value || '').trim() || '套餐',
      credits: roundCredits(Math.max(0, Number($(`#planCredits-${id}`)?.value) || 0)),
      price: Math.max(0, Number($(`#planPrice-${id}`)?.value) || 0),
      validityDays: Math.max(0, Math.floor(Number($(`#planDays-${id}`)?.value) || 0)),
      enabled: Boolean($(`#planEnabled-${id}`)?.checked),
    };
    const res = await api('/admin/api/plans', { method: 'POST', body: plan });
    if (!res.ok) return toast(res.message, true);
    toast('套餐已保存'); return refreshState();
  }
  if (action === 'do-checkin') {
    const cap = state.checkinCaptcha;
    const raw = $('#checkinAnswer')?.value.trim() || '';
    if (!cap || raw === '' || Number(raw) !== cap.answer) return toast('算术验证答案不正确，请重新计算', true);
    const res = await api('/api/user/checkin', { method: 'POST', body: { captcha: { ...cap, answer: Number(raw) } } });
    if (!res.ok) {
      state.checkinCaptcha = null;
      toast(res.message || '签到失败', true);
      return renderView();
    }
    state.checkinCaptcha = null;
    if (res.data?.checkin) state.userExtras.checkin = res.data.checkin;
    toast(`签到成功，获得 ${res.data?.amount ?? 0} 积分`);
    return refreshState();
  }
  if (action === 'export') {
    try {
      const codeParam = el.dataset.code ? `&code=${encodeURIComponent(el.dataset.code)}` : '';
      const res = await fetch(`/admin/api/export?type=${encodeURIComponent(value)}${codeParam}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) return toast('导出失败', true);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `${value}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast('已开始下载');
    } catch { toast('导出失败', true); }
    return;
  }
  if (action === 'download-tutorials') {
    toast('正在准备教程压缩包…');
    try {
      const res = await fetch('/api/downloads/tutorials', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        return toast(j.message || '下载失败', true);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'parseflow-tutorials.zip';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      toast(`已开始下载（本小时剩余 ${res.headers.get('X-RateLimit-Remaining') ?? '?'} 次）`);
    } catch { toast('下载失败，请稍后重试', true); }
    return;
  }
  if (action === 'sys-refresh') return loadExtras();
  if (action === 'sys-ping-sources') {
    toast('正在自动 ping 各下载源…');
    const res = await api('/admin/api/system/update-sources/ping', { method: 'POST', body: { timeoutMs: 3000 } });
    if (!res.ok) return toast(res.message || '测速失败', true);
    state.sourcePing = res.data;
    state.sysMessage = { kind: res.data.reachable ? 'ok' : 'err', lines: [
      `推荐下载源：${res.data.recommended}`,
      ...(res.data.sources || []).map((x) => `${x.label}：${x.ok ? x.latencyMs + ' ms' : '不可用（' + (x.error || '超时') + '）'}`),
    ] };
    toast(res.data.reachable ? `测速完成，推荐 ${res.data.recommended}` : '所有下载源暂不可达', !res.data.reachable);
    return renderView();
  }
  if (action === 'sys-save-source') {
    const source = $('#updateSource')?.value || 'auto';
    const res = await api('/admin/api/system/update-sources', { method: 'POST', body: { source } });
    if (!res.ok) return toast(res.message || '保存失败', true);
    state.updateSource = source;
    toast('下载源已保存');
    return renderView();
  }
  if (action === 'sys-check-update') {
    const res = await api('/admin/api/system/check-update', { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message, true);
    const d = res.data || {};
    state.sysMessage = d.ok
      ? { kind: 'ok', lines: [
          d.message || `下载源：${d.source || 'auto'}`,
          ...(d.available
            ? [`发现 ${d.behind} 个新提交（当前 ${d.current}，分支 ${d.branch}）：`, ...(d.commits || [])]
            : [`当前已是最新版本（${d.current}，分支 ${d.branch}）`]),
        ] }
      : { kind: 'err', lines: [d.message || '检查更新失败'] };
    toast(d.ok ? (d.available ? `发现 ${d.behind} 个新提交` : '当前已是最新版本') : (d.message || '检查更新失败'), !d.ok);
    return renderView();
  }
  if (action === 'sys-update') {
    if (!confirm(translateText('确认执行安全更新？将先备份数据，再拉取最新代码（不会覆盖本地修改）。', getLang()))) return;
    toast('正在更新，请稍候…');
    const res = await api('/admin/api/system/update', { method: 'POST', body: {} });
    const r = res.data || {};
    if (res.ok) {
      state.sysMessage = { kind: 'ok', lines: [...(r.log || []), r.updated ? '代码已更新，请点击「重启服务」使其生效。' : '当前已是最新版本，无需重启。'] };
      toast(r.updated ? '更新完成，请重启服务' : '当前已是最新版本');
    } else {
      state.sysMessage = { kind: 'err', lines: [res.message || '更新失败', ...(r.log || [])] };
      toast(res.message || '更新失败', true);
    }
    await refreshState();
    state.sysMessage = state.sysMessage;
    return renderView();
  }
  if (action === 'sys-backup') {
    toast('正在备份并同步远端，请稍候…');
    const res = await api('/admin/api/system/backup', { method: 'POST', body: {} });
    const d = res.data || {};
    if (!res.ok) return toast(d.message || res.message || '备份失败', true);
    toast(d.remote?.uploaded ? `备份与远端同步完成（${d.archive || ''}）` : `备份完成（${d.files ?? 0} 个文件）`);
    return refreshState();
  }
  if (action === 'bk-save') {
    const type = $('#bkRemoteType')?.value || 'none';
    const targetKey = type === 'dir' ? 'REMOTE_BACKUP_DIR' : 'REMOTE_BACKUP_URL';
    const body = {
      BACKUP_ENABLED: $('#bkEnabled')?.value || 'true',
      BACKUP_TIME: $('#bkTime')?.value || '04:00',
      BACKUP_MAX_COUNT: $('#bkMaxCount')?.value || '14',
      REMOTE_BACKUP_TYPE: type,
      [targetKey]: $('#bkRemoteTarget')?.value || '',
      REMOTE_BACKUP_USER: $('#bkRemoteUser')?.value || '',
      REMOTE_BACKUP_BUCKET: $('#bkRemoteBucket')?.value || '',
      REMOTE_BACKUP_REGION: $('#bkRemoteRegion')?.value || 'us-east-1',
      REMOTE_BACKUP_KEY: $('#bkRemoteKey')?.value || '',
      REMOTE_BACKUP_PORT: $('#bkRemotePort')?.value || '22',
      REMOTE_BACKUP_PREFIX: $('#bkRemotePrefix')?.value || 'parseflow-backups',
    };
    const pass = $('#bkRemotePass')?.value || '';
    if (pass) body.REMOTE_BACKUP_PASS = pass;
    const res = await api('/admin/api/system/backup/config', { method: 'POST', body });
    if (!res.ok) return toast(res.message || '保存备份配置失败', true);
    toast(`备份配置已保存：每天 ${res.data?.time} · 保留 ${res.data?.maxCount} 份 · 远端 ${res.data?.remoteType}`);
    state.backupTest = null;
    return refreshState();
  }
  if (action === 'bk-test') {
    const type = $('#bkRemoteType')?.value || 'none';
    const targetKey = type === 'dir' ? 'REMOTE_BACKUP_DIR' : 'REMOTE_BACKUP_URL';
    const override = {
      remoteType: type,
      [type === 'dir' ? 'remoteDir' : 'remoteUrl']: $('#bkRemoteTarget')?.value || '',
      remoteUser: $('#bkRemoteUser')?.value || '',
      remoteBucket: $('#bkRemoteBucket')?.value || '',
      remoteRegion: $('#bkRemoteRegion')?.value || 'us-east-1',
      remoteKey: $('#bkRemoteKey')?.value || '',
      remotePort: Number($('#bkRemotePort')?.value) || 22,
      remotePrefix: $('#bkRemotePrefix')?.value || 'parseflow-backups',
    };
    const pass = $('#bkRemotePass')?.value || '';
    if (pass) override.remotePass = pass;
    toast('正在测试远端连接…');
    const res = await api('/admin/api/system/backup/test', { method: 'POST', body: override });
    state.backupTest = res.data || { ok: false, message: res.message || '测试失败' };
    toast(state.backupTest.message, !state.backupTest.ok);
    return renderView();
  }
  if (action === 'sys-test-mail') {
    const to = prompt(translateText('输入接收测试邮件的邮箱地址：', getLang()));
    if (!to) return;
    const res = await api('/admin/api/system/test-mail', { method: 'POST', body: { to: to.trim() } });
    if (!res.ok) return toast(res.message || '发送失败', true);
    toast('测试邮件已发送，请查收');
    return;
  }
  if (action === 'add-group') {
    const id = 'grp_' + Math.random().toString(36).slice(2, 8);
    const tbody = $('#groupRows');
    if (tbody) tbody.insertAdjacentHTML('beforeend', groupRowHtml({ id, name: '新用户组', discount: 0.8, rateLimit: 0, concurrency: 0, dailyCalls: 0, dailyCredits: 0, maxKeys: 0, cacheFactor: 0.05, expiresAt: 0 }));
    return;
  }
  if (action === 'delete-group') {
    const row = document.querySelector(`#groupRows tr:has([data-gid="${value}"])`);
    if (row) row.remove();
    return;
  }
  if (action === 'save-groups') {
    const byId = new Map();
    document.querySelectorAll('[data-gid]').forEach((el) => {
      const id = el.dataset.gid;
      if (!byId.has(id)) byId.set(id, { id });
      byId.get(id)[el.dataset.gfield] = el.value;
    });
    const groups = [...byId.values()].filter((g) => g.id !== 'default').map((g) => ({
      ...g,
      expiresAt: g.expiresAt ? new Date(g.expiresAt).getTime() : 0,
    }));
    const res = await api('/admin/api/groups', { method: 'POST', body: { groups } });
    if (!res.ok) return toast(res.message, true);
    toast('用户组已保存'); return refreshState();
  }
  if (action === 'assign-group') {
    const gid = $(`#groupOf-${value}`)?.value;
    const rawExp = $(`#groupExp-${value}`)?.value || '';
    const groupExpiresAt = rawExp ? Date.parse(rawExp) : 0;
    if (rawExp && !Number.isFinite(groupExpiresAt)) return toast('到期时间格式无效', true);
    const res = await api('/admin/api/groups/assign', { method: 'POST', body: { userId: value, groupId: gid, groupExpiresAt } });
    if (!res.ok) return toast(res.message, true);
    toast('用户归属与到期时间已更新'); return refreshState();
  }
  if (action === 'add-discount') {
    const tbody = $('#discountRows');
    const platformNames = [...new Set((state.adminState?.apis?.[0]?.platforms || []).map((p) => p?.name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    if (tbody) tbody.insertAdjacentHTML('beforeend', discountRowHtml({ id: 'disc_' + Math.random().toString(36).slice(2, 8), name: '限时活动', multiplier: 0.5, platforms: [], apiIds: [], startsAt: 0, endsAt: 0, note: '' }, platformNames));
    return;
  }
  if (action === 'delete-discount') {
    const row = document.querySelector(`#discountRows tr:has([data-did="${value}"])`);
    if (row) row.remove();
    return;
  }
  if (action === 'save-discounts') {
    const byId = new Map();
    document.querySelectorAll('[data-did]').forEach((el) => {
      const id = el.dataset.did;
      if (!byId.has(id)) byId.set(id, { id });
      byId.get(id)[el.dataset.dfield] = el.value;
    });
    const discounts = [...byId.values()].map((d) => ({
      ...d,
      platforms: d.platform ? [d.platform] : [],
      apiIds: String(d.apiIds || '').split(',').map((x) => x.trim()).filter(Boolean),
      startsAt: d.startsAt ? new Date(d.startsAt).getTime() : 0,
      endsAt: d.endsAt ? new Date(d.endsAt).getTime() : 0,
    }));
    const res = await api('/admin/api/discounts', { method: 'POST', body: { discounts } });
    if (!res.ok) return toast(res.message, true);
    toast('折扣活动已保存'); return refreshState();
  }
  if (action === 'save-pricing') {
    const patch = {};
    document.querySelectorAll('[data-psetting]').forEach((el) => {
      const k = el.dataset.psetting;
      patch[k] = k === 'proxyEnabled' ? el.value === 'true' : Number(el.value);
    });
    const res = await api('/admin/api/settings', { method: 'POST', body: patch });
    if (!res.ok) return toast(res.message, true);
    toast('计费设置已保存'); return refreshState();
  }
  if (action === 'save-ttl-policy') {
    const creditTtlDays = {};
    document.querySelectorAll('[data-ttl]').forEach((el) => { creditTtlDays[el.dataset.ttl] = Math.max(1, Math.floor(Number(el.value) || 1)); });
    const body = {
      creditTtlDays,
      planExpirePolicy: $('#planExpirePolicy')?.value || 'downgrade',
      lowCreditAlert: Math.max(0, Number($('#lowCreditAlert')?.value) || 0),
    };
    const res = await api('/admin/api/settings', { method: 'POST', body });
    if (!res.ok) return toast(res.message, true);
    toast('有效期与到期策略已保存'); return refreshState();
  }
  if (action === 'ban-ip') {
    const res = await api('/admin/api/security/ban-ip', { method: 'POST', body: { ip: value } });
    if (!res.ok) return toast(res.message, true);
    toast('IP 已加入永久黑名单'); return refreshState();
  }
  if (action === 'unban-ip') {
    const res = await api('/admin/api/security/unban-ip', { method: 'POST', body: { ip: value } });
    if (!res.ok) return toast(res.message, true);
    toast(`已解除 ${value}`); return refreshState();
  }
  if (action === 'reload-env') {
    const res = await api('/admin/api/system/reload-env', { method: 'POST' });
    if (!res.ok) return toast(res.message || '重新加载失败', true);
    state.redisTest = res.data?.otp || null;
    toast(`已重新加载 .env（${res.data.count} 项），SMTP / Redis 已刷新`);
    return refreshState();
  }
  if (action === 'sys-test-redis') {
    const res = await api('/admin/api/system/test-redis', { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '测试失败', true);
    state.redisTest = res.data;
    toast(res.data?.reachable ? 'Redis 连接正常' : `Redis 连接失败：${res.data?.lastError || '未知原因'}`, !res.data?.reachable);
    return renderView();
  }
  if (action === 'sys-clear-cache') {
    const res = await api('/admin/api/cache', { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('缓存已清空'); return refreshState();
  }
  if (action === 'clear-all-logs') {
    if (!confirm('确认清空全站调用日志？')) return;
    const res = await api('/admin/api/logs', { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已清空'); return refreshState();
  }
  if (action === 'new-campaign') return openCampaignModal(null);
  if (action === 'edit-campaign') {
    const c = (state.userExtras.campaigns?.campaigns || []).find((x) => x.id === value);
    if (!c) return toast('活动不存在', true);
    return openCampaignModal(c);
  }
  if (action === 'save-campaign') {
    const id = state.campaignEditId || '';
    const type = $('#campaignType')?.value || 'bonus';
    const multiplier = Number($('#campaignMultiplier')?.value);
    const toTime = (v) => { if (!v) return 0; const t = Date.parse(v); return Number.isFinite(t) ? t : 0; };
    const body = {
      ...(id ? { id } : {}),
      name: $('#campaignName')?.value.trim(),
      type,
      multiplier,
      apiIds: String($('#campaignApiIds')?.value || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean),
      platforms: String($('#campaignPlatforms')?.value || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean),
      sources: String($('#campaignSources')?.value || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean),
      startsAt: toTime($('#campaignStartsAt')?.value),
      endsAt: toTime($('#campaignEndsAt')?.value),
      note: $('#campaignNote')?.value.trim() || '',
      enabled: Boolean($('#campaignEnabled')?.checked),
    };
    if (!body.name) return toast('请填写活动名称', true);
    if (!Number.isFinite(multiplier) || multiplier <= 0) return toast('请填写正确的活动力度', true);
    const res = await api('/admin/api/campaigns', { method: 'POST', body });
    if (!res.ok) return toast(res.message || '保存失败', true);
    closeAuth();
    state.campaignEditId = '';
    toast('活动已保存'); return refreshState();
  }
  if (action === 'delete-campaign') {
    if (!confirm(translateText('确认删除该活动？', getLang()))) return;
    const res = await api(`/admin/api/campaigns/${encodeURIComponent(value)}`, { method: 'DELETE' });
    if (!res.ok) return toast(res.message || '删除失败', true);
    toast('活动已删除'); return refreshState();
  }
  if (action === 'order-filter') { state.orderFilter = value || ''; return renderView(); }
  if (action === 'confirm-order') {
    if (!confirm(translateText('确认该订单已到账？将立即向用户发放积分并开通套餐。', getLang()))) return;
    const res = await api(`/admin/api/orders/${encodeURIComponent(value)}/confirm`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '确认失败', true);
    toast(`订单已确认，到账 ${res.data.order.amount} ${res.data.order.currency}`);
    return refreshState();
  }
  if (action === 'cancel-order') {
    if (!confirm(translateText('确认取消该充值订单？', getLang()))) return;
    const res = await api(`/admin/api/orders/${encodeURIComponent(value)}/cancel`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '取消失败', true);
    toast('订单已取消'); return refreshState();
  }
  if (action === 'remove-pay-row') { el.closest('tr')?.remove(); return; }
  if (action === 'add-pay-currency') {
    const tbody = $('#payCurRows');
    if (!tbody) return;
    tbody.insertAdjacentHTML('beforeend', `<tr><td><input class="input mono" style="width:76px;padding:4px 8px" data-pcf="code" value="" /></td>
      <td><input class="input" style="width:120px;padding:4px 8px" data-pcf="name" value="" /></td>
      <td><input class="input" style="width:60px;padding:4px 8px" data-pcf="symbol" value="" /></td>
      <td><input class="input" style="width:96px;padding:4px 8px" data-pcf="rate" type="number" min="0.000001" step="0.000001" value="1" /></td>
      <td><label class="switch-inline"><input type="checkbox" data-pcf="enabled" checked /></label></td>
      <td><button type="button" class="btn btn-danger btn-sm" data-action="remove-pay-row">删除</button></td></tr>`);
    return;
  }
  if (action === 'add-pay-channel') {
    const tbody = $('#payChRows');
    if (!tbody) return;
    tbody.insertAdjacentHTML('beforeend', `<tr><td><input class="input mono" style="width:90px;padding:4px 8px" data-pcf="id" value="" /></td>
      <td><input class="input" style="width:120px;padding:4px 8px" data-pcf="name" value="" /></td>
      <td><input class="input" style="width:170px;padding:4px 8px" data-pcf="account" value="" /></td>
      <td><input class="input" style="width:200px;padding:4px 8px" data-pcf="note" value="" /></td>
      <td><input class="input mono" style="width:150px;padding:4px 8px" data-pcf="callbackSecret" value="" placeholder="留空不启用回调" /></td>
      <td><label class="switch-inline"><input type="checkbox" data-pcf="enabled" checked /></label></td>
      <td><button type="button" class="btn btn-danger btn-sm" data-action="remove-pay-row">删除</button></td></tr>`);
    return;
  }
  if (action === 'save-payments-config') {
    const readRows = (sel) => [...document.querySelectorAll(`${sel} tr`)].map((tr) => {
      const v = (f) => tr.querySelector(`[data-pcf="${f}"]`);
      return {
        code: v('code')?.value.trim() || '', id: v('id')?.value.trim() || '', name: v('name')?.value.trim() || '',
        symbol: v('symbol')?.value.trim() || '', rate: Number(v('rate')?.value) || 0,
        account: v('account')?.value.trim() || '', note: v('note')?.value.trim() || '',
        callbackSecret: v('callbackSecret')?.value.trim() || '',
        enabled: Boolean(v('enabled')?.checked),
      };
    });
    const currencies = readRows('#payCurRows').filter((r) => r.code).map(({ code, name, symbol, rate, enabled }) => ({ code, name: name || code, symbol, rate, enabled }));
    const channels = readRows('#payChRows').filter((r) => r.id).map(({ id, name, account, note, callbackSecret, enabled }) => ({ id, name: name || id, account, note, callbackSecret, enabled }));
    const res = await api('/admin/api/payments/config', { method: 'POST', body: { currencies, channels } });
    if (!res.ok) return toast(res.message || '保存失败', true);
    toast('支付配置已保存'); return refreshState();
  }
  if (action === 'save-affiliate-settings') {
    const rate = Number($('#affSettingsRate')?.value);
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) return toast('返佣比例需在 0-1 之间', true);
    const res = await api('/admin/api/settings', { method: 'POST', body: {
      affiliateEnabled: Boolean($('#affSettingsEnabled')?.checked),
      affiliateRate: rate,
      affiliateWithdrawMin: Math.max(0, Number($('#affSettingsWithdrawMin')?.value) || 0),
    } });
    if (!res.ok) return toast(res.message || '保存失败', true);
    toast('返佣设置已保存'); return refreshState();
  }
  if (action === 'admin-run-reports') {
    const res = await api('/admin/api/reports/run', { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '执行失败', true);
    const d = res.data || {};
    toast(`已执行：发送 ${d.sent ?? 0} 封${d.skipped ? `（${d.skipped}）` : ''}`);
    return loadExtras();
  }
  if (action === 'admin-prune-deliveries') {
    if (!confirm(translateText('确认清理 30 天前的 Webhook 投递日志？', getLang()))) return;
    const res = await api('/admin/api/webhook-deliveries/prune', { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '清理失败', true);
    toast(`已清理 ${res.data.removed ?? 0} 条日志`); return loadExtras();
  }
  if (action === 'admin-replay-delivery') {
    const res = await api(`/admin/api/webhook-deliveries/${encodeURIComponent(value)}/replay`, { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '重放失败', true);
    toast('已重新入队投递'); return loadExtras();
  }
  if (action === 'admin-health-check') {
    toast('正在抽样巡检直链，请稍候…');
    const res = await api('/admin/api/ops/health/check', { method: 'POST', body: {} });
    if (!res.ok) return toast(res.message || '巡检失败', true);
    const d = res.data || {};
    toast(d.skipped ? `已跳过：${d.reason || '未启用'}` : `巡检完成：健康 ${d.healthy} / 降级 ${d.degraded} / 不可用 ${d.down}`);
    return loadExtras();
  }
  if (action === 'admin-freeze-user') {
    const name = el.dataset.name || value;
    if (!confirm(translateText(`确认冻结用户 ${name} 的全部登录会话？`, getLang()))) return;
    const res = await api('/admin/api/ops/login-alerts/freeze', { method: 'POST', body: { userId: value } });
    if (!res.ok) return toast(res.message || '操作失败', true);
    toast('已冻结该用户的全部登录会话'); return loadExtras();
  }
  if (action === 'openapi-select') { state.openapiOp = value; state.openapiResult = null; return renderView(); }
  if (action === 'openapi-clear') { state.openapiResult = null; return renderView(); }
  if (action === 'openapi-refresh') { state.openapiSpec = null; state._openapiLoading = false; state.openapiResult = null; await ensureOpenApi(); return renderView(); }
  if (action === 'copy-openapi') {
    try { await navigator.clipboard.writeText(JSON.stringify(state.openapiSpec || {}, null, 2)); toast('已复制到剪贴板'); }
    catch { toast('复制失败，请手动选择文本', true); }
    return;
  }
  if (action === 'openapi-send') {
    const spec = state.openapiSpec;
    const ops = openApiOperations(spec);
    const cur = ops.find((o) => o.operationId === state.openapiOp);
    if (!cur) return toast('请选择要调试的接口', true);
    const base = ($('#oaBase')?.value || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) return toast('请输入合法的服务器地址', true);
    const key = $('#oaKey')?.value.trim() || '';
    if (key && !safeHeaderValue(key)) return toast('API Key 含非法字符（可能复制到的是掩码），请粘贴完整密钥', true);
    const sandbox = Boolean($('#oaSandbox')?.checked);
    state.openapiSandbox = sandbox;
    let path = cur.path;
    const qs = new URLSearchParams();
    const headers = {};
    if (key) headers.Authorization = `Bearer ${key}`;
    if (sandbox) headers['X-Sandbox'] = 'true';
    document.querySelectorAll('[data-param-name]').forEach((inp) => {
      const name = inp.dataset.paramName;
      const v = inp.value.trim();
      if (!v) return;
      if (inp.dataset.paramIn === 'path') path = path.replace(`{${name}}`, encodeURIComponent(v));
      else if (inp.dataset.paramIn === 'query') qs.set(name, v);
      else {
        if (!safeHeaderValue(name) || !safeHeaderValue(v)) return toast(`请求头 ${name} 含非 ISO-8859-1 字符，请修改后重试`, true);
        headers[name] = v;
      }
    });
    const url = base + path + (qs.toString() ? `?${qs}` : '');
    const options = { method: cur.method, headers };
    if (!['GET', 'HEAD'].includes(cur.method)) {
      const raw = $('#oaBody')?.value.trim() || '';
      headers['Content-Type'] = 'application/json';
      if (raw) {
        try { JSON.parse(raw); } catch { return toast('请求体不是合法 JSON', true); }
        options.body = raw;
      }
    }
    try {
      const res = await fetch(url, options);
      const body = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
      state.openapiResult = { httpStatus: res.status, body };
      renderView();
      if (res.status < 200 || res.status >= 300) toast(body.message || '请求失败', true);
    } catch (e) { toast(e.message || '请求失败', true); }
    return;
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'exampleKey') state.selectedKey = e.target.value.trim();
  if (e.target.id === 'inviteUsage') {
    const v = e.target.value;
    const maxU = $('#inviteMaxUses');
    const perU = $('#invitePerUser');
    if (v === 'single') { if (maxU) maxU.value = '1'; if (perU) perU.value = '1'; }
    else if (v === 'total') { if (maxU && Number(maxU.value) <= 1) maxU.value = '10'; if (perU) perU.value = '0'; }
    else if (v === 'per_user') { if (maxU) maxU.value = '0'; if (perU && Number(perU.value) === 0) perU.value = '1'; }
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeAuth(); toggleNotif(false); }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && state.route === 'home') runParse();
});
function closeSidebar() {
  $('#sidebar')?.classList.remove('open');
  const mask = $('#sidebarMask');
  if (mask) mask.hidden = true;
}
$('#menuToggle')?.addEventListener('click', () => {
  const open = $('#sidebar')?.classList.toggle('open');
  const mask = $('#sidebarMask');
  if (mask) mask.hidden = !open;
});
$('#sidebarMask')?.addEventListener('click', closeSidebar);
document.addEventListener('click', (e) => { if (e.target.closest('#sidebarNav a')) closeSidebar(); });
$('#modalClose').addEventListener('click', closeAuth);
backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeAuth(); });
$('#notifBtn')?.addEventListener('click', (e) => { e.stopPropagation(); toggleNotif(); });
document.addEventListener('click', (e) => {
  if (notifPanel && !notifPanel.hidden && !e.target.closest('#notifPanel') && !e.target.closest('#notifBtn')) toggleNotif(false);
});
$('#themeToggle').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  if (typeof window.__setTheme === 'function') window.__setTheme(next);
  else { document.documentElement.dataset.theme = next; localStorage.setItem('pf_theme', next); }
});
document.addEventListener('change', (e) => {
  const all = e.target.closest?.('[data-batch-all]');
  if (!all) return;
  const kind = all.dataset.batchAll;
  document.querySelectorAll(`.batch-check[data-batch-kind="${kind}"]`).forEach((el) => { el.checked = all.checked; });
});
window.addEventListener('hashchange', () => { syncRoute(); renderNav(); renderView(); });
$('#langBtn').addEventListener('click', () => {
  const order = ['zh-CN', 'zh-TW', 'en'];
  const next = order[(order.indexOf(getLang()) + 1) % order.length];
  setLang(next);
  document.documentElement.lang = next === 'zh-TW' ? 'zh-Hant' : next === 'zh-CN' ? 'zh-Hans' : 'en';
  // 重新渲染整页（从简体中文源生成），确保所有界面与提示同步切换
  renderNav();
  if (state.route === 'tutorials') { state._tutorialLoaded = false; state.tutorialDocs = []; void loadTutorials(); }
  else { renderView(); applyI18n(document.body, next, true); }
});

(function initTheme() {
  const saved = localStorage.getItem('pf_theme');
  document.documentElement.dataset.theme = saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
})();
document.documentElement.lang = getLang() === 'zh-TW' ? 'zh-Hant' : getLang() === 'zh-CN' ? 'zh-Hans' : 'en';
applyI18n(document.body, getLang());

// 邀请链接：/?invite=PFU-XXXXXX 自动带上注册邀请码；推广链接：/?ref=AF-XXXXXX 自动带上推广码
try {
  const params = new URLSearchParams(location.search);
  const inv = params.get('invite');
  if (inv) state.pendingInvite = inv.trim();
  const ref = params.get('ref') || params.get('affiliate') || params.get('aff');
  if (ref) state.pendingAffiliate = ref.trim();
} catch { /* ignore */ }

refreshState().then(() => {
  if ((state.pendingInvite || state.pendingAffiliate) && !state.user) openAuth('register');
});

// 首页与实时价格页：定时刷新公开设置（不打断首页输入）
setInterval(async () => {
  if (document.hidden || PAGE !== 'home' || !['home', 'prices'].includes(state.route)) return;
  const pub = await api('/api/auth/public').catch(() => null);
  if (!pub?.ok) return;
  state.publicSettings = pub.data;
  if (Number.isFinite(Number(pub.data.uptimeSeconds))) {
    state.uptimeBaseSec = Number(pub.data.uptimeSeconds);
    state.uptimeStartedAt = Date.now();
  }
  tickAutoCacheFactor();
  if (state.route === 'prices') return renderView();
  const el = $('#priceStrip');
  if (el) {
    const tmp = document.createElement('div');
    tmp.innerHTML = priceStripHtml();
    const next = tmp.firstElementChild;
    if (next) { el.replaceWith(next); applyI18n(next, getLang()); }
  }
}, 15000);

// 累计运行时间：每秒本地递增（不重绘整页，不影响输入与播放器）
setInterval(tickUptime, 1000);

// 在线体验切换接口 / 用户归属一键选择到期时间
document.addEventListener('change', (e) => {
  if (e.target?.id === 'tryApi') {
    state.tryApi = e.target.value;
    renderView();
    return;
  }
  if (e.target?.id === 'trySandbox') {
    state.trySandbox = e.target.checked;
    return;
  }
  if (e.target?.id === 'reportPeriod') {
    state.reportPeriod = e.target.value || 'monthly';
    void loadReport();
    return;
  }
  if (e.target?.id === 'ledgerFilter' || e.target?.id === 'ledgerType') {
    state.ledgerFilter = $('#ledgerFilter')?.value.trim() || '';
    state.ledgerType = $('#ledgerType')?.value || 'all';
    state.pages = {};
    renderView();
    return;
  }
  const uid = e.target?.dataset?.groupPreset;
  if (uid) {
    const raw = e.target.value;
    const inp = document.getElementById('groupExp-' + uid);
    if (!inp) return;
    if (raw === 'custom') return;
    if (!raw) { inp.value = ''; return; }
    const d = new Date(Date.now() + Number(raw) * 86400_000);
    const pad = (n) => String(n).padStart(2, '0');
    inp.value = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
});
