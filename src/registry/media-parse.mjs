/**
 * 首个开放 API：多平台视频/图文解析（100% 本地执行，无任何上游服务依赖）。
 * 8 个主力平台由内置 TS 引擎处理，其余扩展平台由本地 TS/JS 解析器处理。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMedia, detectPlatform } from '../engines/media-engine.mjs';
import { LOCAL_EXT_PLATFORMS, detectExtPlatform, parseExtPlatform } from '../engines/local-platforms.mjs';
import { UCMao_PLATFORMS } from './ucmao-catalog.mjs';
import { cacheGet, cacheSet, cacheKey, withPlatformSlot } from '../cache.mjs';
import { dispatchWebhooks } from '../webhooks.mjs';
import { withVideoSizeMb } from '../video-size.mjs';
import { recordHealthSample } from '../health-check.mjs';
import { createShare } from '../shares.mjs';
import { baseUrlOf } from '../http.mjs';

/** C++ 示例与 examples/cpp/parse.cpp 同源：读取文件并替换默认域名与示例密钥，避免双份维护 */
function cppExample(baseUrl, apiKey) {
  try {
    const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples', 'cpp', 'parse.cpp');
    return fs.readFileSync(file, 'utf8')
      .replaceAll('https://api.xiaoqirui.top', baseUrl)
      .replaceAll('apk_xxx', apiKey || 'YOUR_API_KEY');
  } catch {
    return '// C++ 示例文件缺失（examples/cpp/parse.cpp），请重新拉取仓库或访问 /sdk/cpp';
  }
}

const DOWNLOAD_HEADERS = {
  blbl: { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' },
  dy: { Referer: 'https://www.douyin.com/', 'User-Agent': 'Mozilla/5.0' },
  xhs: { Referer: 'https://www.xiaohongshu.com/', 'User-Agent': 'Mozilla/5.0' },
  ks: { Referer: 'https://www.kuaishou.com/', 'User-Agent': 'Mozilla/5.0' },
  toutiao: { Referer: 'https://www.toutiao.com/', 'User-Agent': 'Mozilla/5.0' },
  tt: { Referer: 'https://www.tiktok.com/', 'User-Agent': 'Mozilla/5.0' },
  tg: { Referer: 'https://t.me/', 'User-Agent': 'Mozilla/5.0' },
  x: { Referer: 'https://x.com/', 'User-Agent': 'Mozilla/5.0' },
};

const BUILTIN_NAMES = {
  blbl: '哔哩哔哩',
  dy: '抖音',
  toutiao: '今日头条',
  xhs: '小红书',
  ks: '快手',
  tt: 'TikTok',
  x: 'X（推特）',
  tg: 'Telegram',
};

function normalizeBuiltin(r) {
  return {
    source: 'builtin',
    platform: r.platform || null,
    platformName: BUILTIN_NAMES[r.platform] || r.platform || '未知',
    type: r.type || 'unknown',
    title: r.title || '',
    description: r.description || '',
    author: r.author || '',
    authorId: '',
    avatar: '',
    duration: r.duration ?? null,
    publishTime: r.publishTime || '',
    sizeText: r.sizeText || '',
    videoSizeMb: r.videoSizeMb ?? null,
    cover: r.cover || '',
    videoUrl: r.videoUrl || null,
    videoList: r.videoUrl ? [r.videoUrl] : [],
    audioUrl: '',
    images: r.images || [],
    liveItems: r.liveItems || [],
    music: r.music || null,
    stats: r.stats || {},
    tags: r.tags || [],
    subtitles: [],
    message: r.message || '',
  };
}

/** 把 aweme 播放中转地址解析为可直接下载的 CDN 直链（不携带 Referer） */
async function resolvePlayRedirect(url) {
  if (!url || !/aweme\.snssdk\.com\/aweme\/v1\/play\//i.test(url)) return url;
  let current = url;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(current, {
        method: 'GET', redirect: 'manual',
        headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1' },
        signal: AbortSignal.timeout(6000),
      });
      const loc = res.headers.get('location');
      if (!loc) break;
      const next = new URL(loc, current).toString();
      current = next;
      if (!/aweme\.snssdk\.com\/aweme\/v1\/play\//i.test(current)) return current;
    } catch { break; }
  }
  return current || url;
}

export const mediaParseApi = {
  id: 'media.parse',
  path: '/api/v1/media/parse',
  methods: ['GET', 'POST'],
  version: '1.0',
  category: '媒体解析',
  title: '多平台视频/图文解析',
  description: '粘贴分享链接或含链接文本，返回标题、作者、封面、视频直链、图集、实况图、字幕等结构化数据。内置 8 平台 + 本地扩展 45 平台，全程在本机服务器完成，不依赖任何上游服务。',
  params: [
    { name: 'text', type: 'string', required: '与 url 二选一', description: '分享链接或含链接文本（GET query / POST JSON body）' },
    { name: 'url', type: 'string', required: '与 text 二选一', description: 'text 的别名，便于直接传 URL' },
  ],
  responseExample: {
    code: 0,
    message: 'ok',
    requestId: 'b3f7...',
    data: {
      source: 'builtin',
      platform: 'blbl',
      platformName: '哔哩哔哩',
      type: 'video',
      title: '示例视频标题',
      description: '视频简介',
      author: 'UP主名称',
      authorId: '',
      avatar: '',
      duration: 185,
      publishTime: '2026-12-20 08:29:12',
      sizeText: '12.34MB',
      videoSizeMb: 12.34,
      cover: 'https://...',
      videoUrl: 'https://...',
      videoList: ['https://...'],
      audioUrl: '',
      images: [],
      liveItems: [],
      music: null,
      stats: { views: 12345, likes: 678 },
      tags: ['示例'],
      subtitles: [],
      message: '',
      downloadHeaders: { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' },
      cached: false,
    },
    meta: { api: 'media.parse', version: '1.0', elapsedMs: 312, rateLimit: { limit: 60, remaining: 59 }, creditsCost: 1, creditsRemaining: 99 },
  },
  platforms: [
    ...Object.entries(BUILTIN_NAMES).map(([key, name]) => ({ key, name, source: '内置引擎' })),
    ...UCMao_PLATFORMS.filter((p) => !['哔哩哔哩', '抖音', '今日头条', '小红书', '快手'].includes(p.name))
      .map((p) => ({
        key: p.name,
        name: p.name,
        source: LOCAL_EXT_PLATFORMS.some((e) => e.name === p.name && e.handler) ? '本地扩展' : '本地通用',
      })),
  ],
  sandbox: true,
  async handler({ params, key, user, req, sandbox = false }) {
    const raw = params.text ?? params.url ?? params.link;
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) {
      return { status: 400, code: 40001, message: '缺少参数 text（或 url）：请传入分享链接或含链接文本' };
    }
    const wantSandbox = Boolean(sandbox || params.sandbox === true || params.sandbox === 'true' || params.sandbox === 1 || params.sandbox === '1');
    if (wantSandbox) {
      // 沙箱模式：不访问外部平台、不扣积分，返回结构一致的模拟数据
      const sbBuiltin = detectPlatform(text);
      const sbExt = sbBuiltin ? null : detectExtPlatform(text);
      const sbPlatform = sbBuiltin || sbExt || 'sandbox';
      const sbName = sbBuiltin ? (BUILTIN_NAMES[sbBuiltin] || sbBuiltin) : (sbExt || '沙箱示例平台');
      const headers = DOWNLOAD_HEADERS[sbBuiltin] || { 'User-Agent': 'Mozilla/5.0' };
      return {
        status: 200, code: 0, message: 'ok（沙箱模拟数据，未扣积分）',
        data: {
          source: 'sandbox',
          sandbox: true,
          platform: sbPlatform,
          platformName: sbName,
          type: 'video',
          title: `【沙箱】${sbName} 示例视频标题`,
          description: '这是沙箱模式返回的模拟解析结果，用于联调字段与错误处理，不会访问平台也不会消耗积分。',
          author: '沙箱示例作者',
          authorId: 'sandbox-author',
          avatar: '',
          duration: 120,
          publishTime: '2026-01-01 12:00:00',
          sizeText: '8.50MB',
          videoSizeMb: 8.5,
          cover: 'https://example.com/sandbox/cover.jpg',
          videoUrl: 'https://example.com/sandbox/video.mp4',
          videoList: ['https://example.com/sandbox/video.mp4'],
          audioUrl: 'https://example.com/sandbox/audio.mp3',
          images: [],
          liveItems: [],
          music: null,
          stats: { views: 1000, likes: 100 },
          tags: ['沙箱', '示例'],
          subtitles: [{ lang: 'zh', label: '中文', url: 'https://example.com/sandbox/zh.vtt' }],
          message: '沙箱模拟数据',
          downloadHeaders: headers,
          cached: false,
          sandboxNotice: '当前为测试模式（X-Sandbox: true），未扣积分，返回模拟数据',
        },
      };
    }
    if (text.length > 4096) {
      return { status: 400, code: 40002, message: '链接文本过长（上限 4096 字符）' };
    }

    const builtin = detectPlatform(text);
    const ext = builtin ? null : detectExtPlatform(text);
    const platform = builtin || ext || '';
    const platformName = builtin ? (BUILTIN_NAMES[builtin] || builtin) : (ext || '');

    // Key 平台白名单校验
    if (key?.platforms?.length && !key.platforms.includes(platformName) && !key.platforms.includes(platform)) {
      return { status: 403, code: 40304, message: `当前 API Key 不允许调用平台「${platformName || '未知'}」` };
    }

    const done = (result) => {
      let out = result;
      if (result.status === 200 && result.data) {
        const d = { ...result.data };
        // 健康巡检样本：记录真实成功解析得到的直链（每平台保留最近若干条）
        try {
          const sampleUrl = d.videoUrl || d.audioUrl || (Array.isArray(d.images) ? d.images[0] : '');
          if (sampleUrl) {
            recordHealthSample({
              platform: d.platform || platform,
              platformName: d.platformName || platformName,
              url: sampleUrl,
              headers: d.downloadHeaders || {},
              title: d.title || '',
            });
          }
        } catch { /* 巡检采样失败不影响解析 */ }
        // 短链分享：仅当显式传入 share=true/自定义有效期时创建，避免每次解析都落盘
        const wantShare = params.share === true || params.share === 'true' || params.share === 1 || params.share === '1'
          || params.shareHours !== undefined || params.expiresInHours !== undefined;
        if (wantShare && user?.id) {
          try {
            const r = createShare({
              userId: user.id,
              username: user.username || '',
              data: d,
              expiresInHours: params.shareHours ?? params.expiresInHours ?? 168,
              note: params.shareNote || '',
            });
            if (r.ok) {
              const origin = req ? baseUrlOf(req) : '';
              d.share = {
                ...r.share,
                url: `${origin}${r.share.path}`,
                qrUrl: `${origin}/api/share/${r.share.code}/qr.svg`,
              };
            }
          } catch { /* 分享创建失败不影响解析结果 */ }
        }
        out = { ...result, data: d };
      }
      if (user?.id) {
        dispatchWebhooks({
          userId: user.id,
          event: out.status === 200 ? 'parse.success' : 'parse.failed',
          payload: { input: text, platform: platformName, status: out.status, code: out.code, data: out.data || null },
        });
      }
      return out;
    };

    // 热点缓存（成功结果，5 分钟；Redis 开启时多实例共享）
    const ck = cacheKey(text);
    if (!params.skipCache) {
      const hit = await cacheGet(ck);
      if (hit) return done({ status: 200, code: 0, message: 'ok', data: { ...hit, cached: true } });
    }

    // 单平台并发控制
    return done(await withPlatformSlot(platform || 'unknown', async () => {
      if (builtin) {
        const r = await parseMedia(text);
        if (r.ok) {
          let nb = normalizeBuiltin(r);
          if (nb.videoUrl) {
            const direct = await resolvePlayRedirect(nb.videoUrl);
            if (direct && direct !== nb.videoUrl) {
              nb.videoList = [...new Set([direct, ...(nb.videoList || []).map((u) => (u === nb.videoUrl ? direct : u))])];
              nb.videoUrl = direct;
            }
          }
          const headers = DOWNLOAD_HEADERS[builtin] || { 'User-Agent': 'Mozilla/5.0' };
          nb = await withVideoSizeMb(nb, headers);
          const data = { ...nb, downloadHeaders: headers, cached: false };
          await cacheSet(ck, data);
          return { status: 200, code: 0, message: 'ok', data };
        }
        return {
          status: 422, code: 42201,
          message: r.message || '解析失败，请检查链接是否有效或稍后重试',
          data: { platform: builtin, platformName: BUILTIN_NAMES[builtin] || builtin },
        };
      }
      if (ext) {
        try {
          const headers = DOWNLOAD_HEADERS[ext] || { 'User-Agent': 'Mozilla/5.0' };
          const parsed = await withVideoSizeMb(await parseExtPlatform(ext, text), headers);
          const data = { ...parsed, downloadHeaders: headers, cached: false };
          await cacheSet(ck, data);
          return { status: 200, code: 0, message: 'ok', data };
        } catch (e) {
          return {
            status: 422, code: 42203,
            message: e.message || `${ext} 本地解析失败`,
            data: { platform: ext, platformName: ext },
          };
        }
      }
      return { status: 422, code: 42202, message: '未能识别平台：请检查分享链接是否属于支持列表' };
    }));
  },
  examples(baseUrl, apiKey) {
    const key = apiKey || 'YOUR_API_KEY';
    const url = `${baseUrl}${this.path}`;
    return {
      cpp: cppExample(baseUrl, key),
      nodejs: `// Node.js 18+（内置 fetch，零依赖）
// 运行：API_BASE_URL=https://your-domain API_KEY=apk_xxx node parse.mjs "粘贴任意链接或含链接文本"
// 下载/播放提示：按 data.downloadHeaders 客户端下载；本地观看用 examples/nodejs/local-player-proxy.mjs
const BASE = process.env.API_BASE_URL || '${baseUrl}';
const API_KEY = process.env.API_KEY || '${key}';
const TEXT = process.argv[2] || '粘贴 B站 / 抖音 / 小红书 / 快手 / TikTok / X / Telegram 分享链接';

const res = await fetch(BASE + '${this.path}', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
  body: JSON.stringify({ text: TEXT })
});
const json = await res.json();
if (res.status >= 200 && res.status < 300) {
  console.log(json.data.platformName, json.data.title, json.data.videoUrl);
} else {
  console.error('解析失败 HTTP', res.status, json.code, json.message);
}`,

      typescript: `// TypeScript（Node.js 18+）
// 运行：API_BASE_URL=https://your-domain API_KEY=apk_xxx npx tsx parse.ts "粘贴任意链接"
interface ApiEnvelope<T> {
  code: number; message: string; requestId: string; data: T | null;
}
interface ParseData {
  source: string; platform: string; platformName: string;
  title: string; author: string; cover: string;
  videoUrl: string | null; images: string[];
}

const BASE = process.env.API_BASE_URL ?? '${baseUrl}';
const API_KEY = process.env.API_KEY ?? '${key}';

export async function parseShareText(text: string): Promise<ApiEnvelope<ParseData>> {
  const res = await fetch(BASE + '${this.path}', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
    body: JSON.stringify({ text })
  });
  const json = (await res.json()) as ApiEnvelope<ParseData>;
  if (res.status < 200 || res.status >= 300 || !json.data) throw new Error('HTTP ' + res.status + ': ' + json.message);
  return json;
}

parseShareText(process.argv[2] ?? 'https://www.bilibili.com/video/BV1xx411c7mD')
  .then((r) => console.log(r.data!.platformName, r.data!.title, r.data!.videoUrl));`,

      php: `<?php
// PHP 8.0+（cURL 扩展，PHP 8.3.38 已验证）
// 运行：API_BASE_URL=https://your-domain API_KEY=apk_xxx php parse.php "粘贴任意链接"
declare(strict_types=1);

$baseUrl = getenv('API_BASE_URL') ?: '${baseUrl}';
$apiKey  = getenv('API_KEY') ?: '${key}';
$text    = $argv[1] ?? '粘贴 B站 / 抖音 / 小红书 / 快手 / TikTok / X / Telegram 分享链接';

$ch = curl_init($baseUrl . '${this.path}');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Content-Type: application/json',
        'Authorization: Bearer ' . $apiKey,
    ],
    CURLOPT_POSTFIELDS => json_encode(['text' => $text], JSON_UNESCAPED_UNICODE),
    CURLOPT_TIMEOUT => 45,
]);
$body = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
if ($body === false) {
    throw new RuntimeException('请求失败: ' . curl_error($ch));
}
curl_close($ch);
$json = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
if ($status >= 200 && $status < 300) {
    echo $json['data']['platformName'], ' | ', $json['data']['title'], PHP_EOL;
    echo $json['data']['videoUrl'] ?? '', PHP_EOL;
} else {
    fwrite(STDERR, '解析失败 HTTP ' . $status . ': ' . $json['message'] . PHP_EOL);
}`,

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
    private static final String DEFAULT_BASE = "${baseUrl}";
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
        .unwrap_or_else(|_| "${baseUrl}".to_string())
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
    };
  },
};
