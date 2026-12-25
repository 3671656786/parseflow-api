/** 视频大小（MB）解析与轻量探测：优先上游提供的大小，其次 HEAD / Range 请求 Content-Length */
const MB = 1024 * 1024;
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?)/i;

function roundMb(bytes) {
  const mb = bytes / MB;
  return Number.isFinite(mb) && mb > 0 ? Math.round(mb * 100) / 100 : null;
}

/** 把 "12.34MB" / "1.2GB" / "500KB" / 字节数 统一换算为 MB（数字，保留 2 位小数） */
export function parseSizeToMb(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? roundMb(value > 1024 ? value : value * MB) : null;
  }
  const s = String(value).trim().toUpperCase().replace(/,/g, '');
  if (!s) return null;
  const m = /([\d.]+)\s*(GB|MB|KB|B|G|M|K)?/.exec(s);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const factor = { GB: 1024, G: 1024, MB: 1, M: 1, KB: 1 / 1024, K: 1 / 1024, B: 1 / MB }[m[2] || 'B'] ?? 1;
  return roundMb(num * factor * MB);
}

export function bytesToMb(bytes) {
  const n = Number(bytes);
  return Number.isFinite(n) && n > 0 ? roundMb(n) : null;
}

/** 从上游结果字段中提取视频大小（MB） */
export function sizeFromResult(data) {
  for (const key of ['videoSizeMb', 'videoSizeMB', 'sizeMb', 'sizeMB', 'sizeText', 'videoSize', 'fileSize', 'size']) {
    const mb = parseSizeToMb(data?.[key]);
    if (mb != null) return mb;
  }
  return null;
}

/** 轻量 HEAD / Range 探测直链大小，不读取媒体内容；失败返回 null */
export async function probeVideoSizeMb(url, headers = {}, timeoutMs = 2500) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  let host = '';
  try { host = new URL(url).hostname; } catch { return null; }
  if (PRIVATE_HOST.test(host)) return null;

  const attempt = async (method, extraHeaders = {}, isRange = false) => {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0', ...headers, ...extraHeaders },
      signal: AbortSignal.timeout(timeoutMs),
    });
    try {
      const cr = res.headers.get('content-range');
      const cl = res.headers.get('content-length');
      if (cr) {
        const total = Number(cr.split('/')[1]);
        if (Number.isFinite(total) && total > 0) return bytesToMb(total);
      }
      if (isRange) return null; // Range 响应的 Content-Length 只是分段长度，不能当作总大小
      return bytesToMb(cl);
    } finally {
      res.body?.cancel?.().catch(() => {});
    }
  };

  try {
    const head = await attempt('HEAD');
    if (head != null) return head;
  } catch { /* 回退 Range GET */ }
  try {
    return await attempt('GET', { Range: 'bytes=0-0' }, true);
  } catch { return null; }
}

/** 为解析结果补齐 videoSizeMb（MB）与 sizeText，不修改入参 */
export async function withVideoSizeMb(data, headers = {}) {
  const out = { ...data };
  let mb = sizeFromResult(out);
  if (mb == null && out.videoUrl) {
    mb = await probeVideoSizeMb(out.videoUrl, headers);
  }
  out.videoSizeMb = mb;
  out.sizeText = mb != null ? `${mb.toFixed(2)}MB` : (out.sizeText || '');
  return out;
}
