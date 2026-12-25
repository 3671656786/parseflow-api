/**
 * ParseFlow 完整可直接使用的示例（Node.js 20+，零第三方依赖）
 *
 * 使用方法：
 *   export API_KEY="apk_你的密钥"
 *   node examples/nodejs/full-example.mjs "粘贴任意平台的分享链接或含链接文本"
 *
 * 完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
 *
 * 可选环境变量：
 *   API_BASE_URL  默认 https://api.xiaoxiaoqi.xyz
 *   API_SAVE_DIR  默认 ./parseflow-output（保存结果 JSON 与下载文件）
 *   API_DOWNLOAD  设为 1 时自动下载首条视频/音频/图片（按 downloadHeaders 请求）
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = (process.env.API_BASE_URL || 'https://api.xiaoxiaoqi.xyz').replace(/\/+$/, '');
const API_KEY = (process.env.API_KEY || '').trim();
const SAVE_DIR = path.resolve(process.env.API_SAVE_DIR || './parseflow-output');
const DO_DOWNLOAD = process.env.API_DOWNLOAD === '1';
const input = process.argv.slice(2).join(' ').trim();

function fail(msg) {
  console.error(`[ParseFlow] ${msg}`);
  process.exit(1);
}

if (!API_KEY) fail('请先设置环境变量 API_KEY=apk_你的密钥（在 ParseFlow 用户中心 → API 密钥创建）');
if (!input) fail('用法：node examples/nodejs/full-example.mjs "分享链接或含链接文本"');

async function parse(text) {
  const res = await fetch(`${BASE_URL}/api/v1/media/parse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({ text }),
    signal: AbortSignal.timeout(60000),
  });
  const json = await res.json().catch(() => ({}));
  // 统一成败标准：HTTP 状态码（响应没有 ok 字段）
  if (res.status < 200 || res.status >= 300) {
    const hint = {
      400: '参数有误或文本超长',
      401: 'API Key 无效，请检查密钥',
      403: '账号/密钥被禁用或积分不足，请到用户中心充值',
      422: '平台未识别或解析失败，请检查链接',
      429: '触发限流，请稍后重试并遵守 X-RateLimit-Remaining',
      503: '服务暂停，请稍后重试',
    }[res.status] || '请查看 message';
    throw new Error(`HTTP ${res.status} / code ${json.code ?? '?'}：${json.message || hint}（requestId=${json.requestId || '-'}）`);
  }
  return { data: json.data, meta: json.meta, requestId: json.requestId };
}

async function download(url, name, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
  if (!res.ok || !res.body) throw new Error(`下载失败：HTTP ${res.status}`);
  const dest = path.join(SAVE_DIR, name);
  fs.mkdirSync(SAVE_DIR, { recursive: true });
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`[下载] ${dest}（${(buf.length / 1024 / 1024).toFixed(2)} MB）`);
  return dest;
}

function safeName(name, fallback) {
  return String(name || fallback).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 80) || fallback;
}

try {
  console.log(`[ParseFlow] 请求 ${BASE_URL}/api/v1/media/parse ...`);
  const { data, meta, requestId } = await parse(input);

  console.log('\n===== 解析成功 =====');
  console.log('平台：', data.platformName || data.platform);
  console.log('标题：', data.title || '（无标题）');
  console.log('作者：', data.author || '—');
  console.log('类型：', data.type || '—');
  console.log('视频直链：', data.videoUrl || '—');
  console.log('视频大小：', data.videoSizeMb != null ? `${data.videoSizeMb} MB` : '未知');
  console.log('图集数量：', Array.isArray(data.images) ? data.images.length : 0);
  console.log('本次消耗积分：', meta?.creditsCost ?? 0);
  console.log('账号剩余积分：', meta?.creditsRemaining ?? '—');
  console.log('耗时：', meta?.elapsedMs ?? 0, 'ms');
  console.log('Request-ID：', requestId);

  fs.mkdirSync(SAVE_DIR, { recursive: true });
  const resultFile = path.join(SAVE_DIR, `result-${Date.now()}.json`);
  fs.writeFileSync(resultFile, JSON.stringify(data, null, 2), 'utf8');
  console.log('[结果已保存]', resultFile);

  if (DO_DOWNLOAD) {
    const headers = data.downloadHeaders || {};
    const target = data.videoUrl || data.audioUrl || data.images?.[0];
    if (target) {
      const ext = target.includes('.mp3') || target.includes('.m4a') ? 'm4a'
        : data.images?.[0] === target ? 'jpg' : 'mp4';
      const file = safeName(data.title, 'media') + '.' + ext;
      await download(target, file, headers);
    } else {
      console.log('[下载] 本次结果没有可下载直链');
    }
  }
  console.log('\n提示：部分平台 CDN 有防盗链校验，浏览器裸链可能 403；请按 data.downloadHeaders 请求头下载，或运行 examples/nodejs/local-player-proxy.mjs 本地观看。');
} catch (e) {
  fail(e?.message || String(e));
}
