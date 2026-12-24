/** 静态资源内容版本化（仿 notes/utils/asset-version.js，零依赖 ESM）
 *  1. 按 mtime+size 缓存 js/mjs/css 内容哈希，文件变了才重算
 *  2. HTML 响应注入 ?v=<hash>；JS 模块内相对 import 同步注入
 *  3. 带 ?v= 的资源返回 Cache-Control: public, max-age=31536000, immutable
 *  4. HTML 返回 no-cache, must-revalidate + ETag，未变更仅回 304
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const hashCache = new Map(); // relPath -> { mtimeMs, size, hash }

export function hashOf(webDir, relPath) {
  const clean = String(relPath || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..')) return null;
  const abs = path.join(webDir, clean);
  try {
    const st = fs.statSync(abs);
    if (!st.isFile()) return null;
    const hit = hashCache.get(clean);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.hash;
    const hash = crypto.createHash('md5').update(fs.readFileSync(abs)).digest('hex').slice(0, 10);
    hashCache.set(clean, { mtimeMs: st.mtimeMs, size: st.size, hash });
    return hash;
  } catch {
    return null;
  }
}

export function hashBuffer(buf) {
  return crypto.createHash('md5').update(buf).digest('hex').slice(0, 16);
}

const VERSIONED_EXT = /\.(js|mjs|css)$/i;

function versionUrl(webDir, url) {
  if (/[?&]v=/.test(url)) return url;
  const clean = url.replace(/^\.?\//, '');
  if (!VERSIONED_EXT.test(clean)) return null;
  const hash = hashOf(webDir, clean);
  return hash ? `${url}${url.includes('?') ? '&' : '?'}v=${hash}` : null;
}

/** 给 HTML 中的本站 js/mjs/css 引用注入内容版本 */
export function injectHtml(webDir, html) {
  if (typeof html !== 'string' || !html) return html;
  return html
    .replace(/(<script\b[^>]*\bsrc=["'])(\.?\/[^"']+\.(?:js|mjs))([^"']*)(["'])/gi,
      (full, pre, url, tail, quote) => versionUrl(webDir, url) ? pre + versionUrl(webDir, url) + tail + quote : full)
    .replace(/(<link\b[^>]*\bhref=["'])(\.?\/[^"']+\.css)([^"']*)(["'])/gi,
      (full, pre, url, tail, quote) => versionUrl(webDir, url) ? pre + versionUrl(webDir, url) + tail + quote : full);
}

/** 给 JS/MJS 模块内相对 import/export 的静态资源注入内容版本 */
export function injectModule(webDir, code, relPath) {
  if (typeof code !== 'string' || !code) return code;
  const base = path.posix.dirname(String(relPath || '').replace(/\\/g, '/'));
  return code.replace(/(\b(?:from|import)\s*\(?\s*["'])(\.\.?\/[^"']+\.(?:js|mjs))(["'])/g,
    (full, pre, spec, quote) => {
      if (/[?&]v=/.test(spec)) return full;
      const resolved = path.posix.normalize(path.posix.join(base, spec)).replace(/^\/+/, '');
      const hash = hashOf(webDir, resolved);
      return hash ? `${pre}${spec}?v=${hash}${quote}` : full;
    });
}

export function etagOf(buf) {
  return `"${hashBuffer(buf)}"`;
}

export function notModified(req, etag, mtimeMs) {
  const inm = req.headers['if-none-match'];
  if (inm) {
    const list = String(inm).split(',').map((s) => s.trim());
    return list.includes(etag) || list.includes('*');
  }
  const ims = req.headers['if-modified-since'];
  if (ims && mtimeMs) {
    const since = Date.parse(ims);
    return Number.isFinite(since) && Math.floor(mtimeMs / 1000) <= Math.floor(since / 1000);
  }
  return false;
}
