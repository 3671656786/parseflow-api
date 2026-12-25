/** 腾讯频道解析器（移植自官方 tencent_channel_parser.py） */
import vm from 'node:vm';
import { Session, UA_PC, pickUA } from '../http.mjs';
import { unescapeHtml, cleanUrl, jsonAfter } from '../html.mjs';

function text(v) { return v != null ? unescapeHtml(String(v)).trim() : ''; }
function urlOf(v) { const t = text(v); return t ? t.replace(/\\\//g, '/').replace(/&amp;/g, '&') : ''; }

function match(text0, pattern) {
  const m = new RegExp(pattern, 'is').exec(text0);
  return m ? m[1] : '';
}

async function solveWaf(session, html, url, headers) {
  if (!/EO-Bot-Js-Token|Qua7lMrVs/.test(html)) return html;
  const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  if (!scripts.length) return html;
  try {
    const location = { href: url, search: '?b=2', pathname: '/s' };
    const noop = () => {};
    const fakeEl = { setAttribute: noop, appendChild: noop, getAttribute: () => '' };
    const sandbox = {
      window: null,
      location,
      document: {
        createElement: () => ({ ...fakeEl }),
        getElementsByTagName: () => [{ appendChild: noop }],
        head: { appendChild: noop }, body: { appendChild: noop }, cookie: '',
      },
      navigator: { userAgent: headers['User-Agent'] || '' },
      setTimeout, clearTimeout, console,
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(scripts[0], sandbox, { timeout: 2500 });
    const token = sandbox.r?.token || sandbox.token;
    const cookieName = sandbox.c || 'EO-Bot-Js-Token';
    if (!token) return html;
    const cookie = `${cookieName}=${token}`;
    const res = await session.get(url, { headers: { ...headers, Cookie: cookie }, timeout: 15000 });
    return res.text.length > html.length ? res.text : html;
  } catch {
    return html;
  }
}

export async function parseTencentChannel(url) {
  const session = new Session();
  const headers = {
    'User-Agent': pickUA(UA_PC),
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    Referer: 'https://pd.qq.com/',
  };
  const res = await session.get(url, { headers, timeout: 15000 });
  const html = await solveWaf(session, res.text || '', url, headers);

  let title = '', videoUrl = '', cover = '', author = { nickname: '', authorId: '', avatar: '' };
  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const data = JSON.parse(m[1]);
      if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
      title = title || text(data.headline || data.text);
      const a = data.author || {};
      if (a && typeof a === 'object') {
        author.nickname = author.nickname || text(a.name);
        author.avatar = author.avatar || urlOf(a.url);
      }
      const v = data.video || {};
      if (v && typeof v === 'object') {
        videoUrl = videoUrl || urlOf(v.contentUrl);
        cover = cover || urlOf(v.thumbnailUrl);
      }
    } catch { /* next */ }
  }
  title = title || text(match(html, '<meta[^>]+property=["\']og:title["\'][^>]+content=["\'](.*?)["\']'));
  cover = cover || urlOf(match(html, '<meta[^>]+property=["\']og:image["\'][^>]+content=["\'](.*?)["\']'));
  videoUrl = videoUrl || urlOf(
    match(html, '<video[^>]+src=["\']([^"\']+)["\']')
    || match(html, '"contentUrl"\\s*:\\s*"([^"]+qchannelvideo[^"]+)"')
    || match(html, '(https?://qchannelvideo\\.photo\\.qq\\.com/[^"\'< >\\s]+\\.mp4[^"\'< >\\s]*)')
  );
  author.nickname = author.nickname || text(match(html, '"poster":\\{.*?"nick":"([^"]+)"') || match(html, '发帖作者:([^,，]+)'));
  author.avatar = author.avatar || urlOf(match(html, '"poster":\\{.*?"avatar":"([^"]+)"'));
  author.authorId = author.authorId || text(match(html, '"poster":\\{.*?"str_tiny_id":"([^"]+)"') || match(html, '"poster":\\{.*?"tiny_id":([0-9]+)'));

  const videoList = videoUrl ? [cleanUrl(videoUrl)] : [];
  if (!videoUrl && !cover) throw new Error('腾讯频道未找到视频信息');
  return {
    platform: '腾讯频道', title, desc: '', videoUrl: cleanUrl(videoUrl) || null, videoList,
    cover: cleanUrl(cover), author: author.nickname, authorId: author.authorId, avatar: cleanUrl(author.avatar),
    images: [], audioUrl: '', subtitles: [],
  };
}
