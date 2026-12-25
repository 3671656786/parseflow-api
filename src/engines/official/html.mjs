/** 官方 HtmlVideoExtractor 与通用文本工具迁移（JS 版） */

export function unescapeHtml(s) {
  return String(s ?? '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return _; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch { return _; } });
}

export function stripTags(s) {
  return unescapeHtml(String(s ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function cleanUrl(url) {
  if (!url || typeof url !== 'string') return '';
  let v = url.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').trim();
  v = unescapeHtml(v);
  if (v.startsWith('//')) v = 'https:' + v;
  if (v.startsWith('http://')) v = 'https://' + v.slice(7);
  return v;
}

export function match1(text, re, group = 1) {
  const m = re.exec(String(text ?? ''));
  return m ? (m[group] ?? '') : '';
}

export function decodeUnicodeEscapes(s) {
  return String(s ?? '')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\n/g, '\n').replace(/\\t/g, '\t')
    .replace(/\\"/g, '"').replace(/\\\//g, '/');
}

/** 从指定起点提取平衡的 JSON 对象/数组文本（忽略字符串内括号） */
export function extractBalanced(text, startIdx) {
  const s = String(text ?? '');
  const open = s[startIdx];
  if (open !== '{' && open !== '[') return null;
  const close = open === '{' ? '}' : ']';
  let depth = 0, inStr = false, esc = false;
  for (let i = startIdx; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return s.slice(startIdx, i + 1);
    }
  }
  return null;
}

/** 找到 re 匹配后的首个平衡 JSON 并解析；自动把 undefined 替换为 null */
export function jsonAfter(text, re) {
  const s = String(text ?? '');
  const m = re.exec(s);
  if (!m) return null;
  const idx = m.index + m[0].length;
  let start = -1;
  for (let i = idx; i < s.length; i++) {
    if (s[i] === '{' || s[i] === '[') { start = i; break; }
    if (!/\s/.test(s[i])) { start = -1; break; }
  }
  if (start < 0) {
    const alt = s.indexOf('{', Math.max(0, m.index));
    if (alt < 0) return null;
    start = alt;
  }
  const raw = extractBalanced(s, start);
  if (!raw) return null;
  const fixed = raw.replace(/\bundefined\b/g, 'null');
  try { return JSON.parse(fixed); } catch { return null; }
}

/** 深度遍历 JSON 中所有对象 */
export function walkObjects(node, fn, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) walkObjects(item, fn, seen);
    return;
  }
  fn(node);
  for (const v of Object.values(node)) walkObjects(v, fn, seen);
}

/** 递归查找满足条件的值 */
export function findDeep(node, predicate, seen = new Set()) {
  if (!node || typeof node !== 'object' || seen.has(node)) return undefined;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) {
      const r = findDeep(item, predicate, seen);
      if (r !== undefined) return r;
    }
    return undefined;
  }
  for (const v of Object.values(node)) {
    const r = findDeep(v, predicate, seen);
    if (r !== undefined) return r;
  }
  return predicate(node) ? node : undefined;
}

/* ───────────── 官方 HtmlVideoExtractor ───────────── */

const META_KEYS = {
  title: ['og:title', 'twitter:title', 'og:description', 'description'],
  cover: ['og:image', 'twitter:image'],
};

export function parsePageByHtml(html) {
  const result = { title: '', videoUrl: '', coverUrl: '', author: '' };
  if (!html || typeof html !== 'string') return result;

  // 1) 提取 window._ROUTER_DATA / _SSR_DATA 及含 play_url 的 script JSON
  let data = jsonAfter(html, /window\._ROUTER_DATA\s*=\s*/)
    || jsonAfter(html, /window\._SSR_DATA\s*=\s*/);
  if (!data) {
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
    for (const m of scripts) {
      const body = m[1].trim();
      if (!/(play_url|video_url|series_data)/.test(body)) continue;
      const i = body.indexOf('{');
      if (i < 0) continue;
      const raw = extractBalanced(body, i);
      if (!raw) continue;
      try { data = JSON.parse(raw.replace(/\bundefined\b/g, 'null')); break; } catch { /* next */ }
    }
  }
  if (data) {
    walkObjects(data, (obj) => {
      if (!result.title) {
        for (const k of ['title', 'series_title', 'video_title', 'share_title', 'name']) {
          if (typeof obj[k] === 'string' && obj[k].trim()) { result.title = obj[k].trim(); break; }
        }
      }
      if (!result.videoUrl) {
        for (const k of ['play_url', 'video_url', 'video_play_url', 'url', 'mp4_url', 'playUrl', 'videoUrl', 'mainUrl']) {
          const v = obj[k];
          if (typeof v === 'string' && /(https?:\/\/|\.mp4|\/tos-cn-)/.test(v)) { result.videoUrl = v; break; }
        }
      }
      if (!result.coverUrl) {
        for (const k of ['cover_url', 'poster_url', 'cover', 'image_url', 'og:image', 'coverUrl']) {
          const v = obj[k];
          if (typeof v === 'string' && /^https?:\/\//.test(v)) { result.coverUrl = v; break; }
        }
      }
      if (!result.author) {
        for (const k of ['author', 'author_name', 'user_name', 'nick_name', 'nickname']) {
          if (typeof obj[k] === 'string' && obj[k].trim()) { result.author = obj[k].trim(); break; }
        }
      }
    });
  }

  // 2) meta 标签补全
  const metaRe = /<meta\s+(?:[^>]*?(?:name|property)\s*=\s*["']([^"']+)["'][^>]*?content\s*=\s*["']([^"']*)["']|[^>]*?content\s*=\s*["']([^"']*)["'][^>]*?(?:name|property)\s*=\s*["']([^"']+)["'])[^>]*>/gi;
  let mm;
  while ((mm = metaRe.exec(html))) {
    const name = (mm[1] || mm[4] || '').toLowerCase();
    const content = unescapeHtml(mm[2] || mm[3] || '');
    if (!content) continue;
    if (!result.coverUrl && META_KEYS.cover.includes(name)) result.coverUrl = content;
    if (!result.title && META_KEYS.title.includes(name) && content.trim()) {
      const t = content.trim();
      if (!/[\u4e00-\u9fff]{8,}/.test(t) || name.includes('title')) result.title = t;
      else if (!result.title) result.title = t;
    }
    if (!result.videoUrl && /(og:video|twitter:player|video:url)/i.test(name) && /(\.mp4|mime_type=video|\/tos-cn-|play)/i.test(content)) {
      result.videoUrl = content;
    }
  }
  if (!result.title) result.title = stripTags(match1(html, /<title[^>]*>([\s\S]*?)<\/title>/i));
  if (!result.videoUrl) {
    const vm = /<video[^>]+src=["']([^"']+)["']/i.exec(html);
    if (vm) result.videoUrl = unescapeHtml(vm[1]);
  }
  if (result.videoUrl) result.videoUrl = cleanUrl(result.videoUrl);
  if (result.coverUrl) result.coverUrl = cleanUrl(result.coverUrl);
  return result;
}

/** 通用 HTML 清理：只保留目录实际用到的少数便捷函数 */
export function stripHtml(s) { return stripTags(s); }
