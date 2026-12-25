/** 微博解析器（移植自官方 weibo_parser.py） */
import { Session, UA_PC, UA_M, pickUA, getPlatformCookie } from '../http.mjs';
import { cleanUrl, stripTags, jsonAfter, extractBalanced } from '../html.mjs';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';

function base62Decode(s) {
  let res = 0;
  for (const ch of s) {
    const idx = ALPHABET.indexOf(ch);
    res = res * 62 + (idx >= 0 ? idx : 0);
    res = Number(res);
  }
  return res;
}

function midToId(mid) {
  const m = String(mid).split('').reverse().join('');
  const size = m.length % 4 === 0 ? m.length / 4 : Math.floor(m.length / 4) + 1;
  const parts = [];
  for (let i = 0; i < size; i++) {
    const seg = m.slice(i * 4, i * 4 + 4).split('').reverse().join('');
    let part = String(base62Decode(seg));
    if (i !== size - 1) part = part.padStart(7, '0');
    parts.push(part);
  }
  parts.reverse();
  return String(Number(parts.join('')));
}

function extractVideoOid(url) {
  try {
    const u = new URL(url);
    const fid = u.searchParams.get('fid') || '';
    if (/^\d+:[a-zA-Z0-9]+$/.test(fid)) return fid;
    let m = /\/(?:tv\/|l\/wblive\/p\/)?show\/(\d+:[a-zA-Z0-9]+)/.exec(u.pathname);
    if (m) return m[1];
    m = /\/show\/(\d+:[a-zA-Z0-9]+)/.exec(url);
    if (m) return m[1];
  } catch { /* ignore */ }
  return null;
}

function extractId(url) {
  try {
    const u = new URL(url);
    const fid = u.searchParams.get('fid') || '';
    let m = /^\d+:([a-zA-Z0-9]+)$/.exec(fid);
    if (m) return m[1];
    m = /\/(?:tv\/|l\/wblive\/p\/)?show\/\d+:([a-zA-Z0-9]+)/.exec(u.pathname);
    if (m) return m[1];
    m = /\/show\/\d+:([a-zA-Z0-9]+)/.exec(url);
    if (m) return m[1];
    m = /weibo\.(?:com|cn)\/\d+\/([a-zA-Z0-9]+)(?:\/|\?|$)/.exec(url);
    if (m) return /^\d+$/.test(m[1]) ? m[1] : midToId(m[1]);
    m = /weibo\.(?:cn|com)\/(?:\d+\/)?(?:status\/|detail\/|statuses\/show\?id=)([a-zA-Z0-9]+)/.exec(url);
    if (m) return /^\d+$/.test(m[1]) ? m[1] : midToId(m[1]);
    m = /id=(\d+)/.exec(url);
    if (m) return m[1];
    m = /id=([a-zA-Z0-9]+)/.exec(url);
    if (m) return /^\d+$/.test(m[1]) ? m[1] : midToId(m[1]);
    m = /\/([a-zA-Z0-9]{9})\b/.exec(url);
    if (m) return /^\d+$/.test(m[1]) ? m[1] : midToId(m[1]);
  } catch { /* ignore */ }
  return null;
}

function parseJsonp(text) {
  try {
    return JSON.parse(text.slice(text.indexOf('(') + 1, text.lastIndexOf(')')));
  } catch { return {}; }
}

export async function parseWeibo(url) {
  const session = new Session();
  const cookie = getPlatformCookie('weibo');
  const headers = { 'User-Agent': pickUA(UA_PC), Referer: 'https://weibo.com/' };
  if (cookie) headers.Cookie = cookie;
  const videoOid = extractVideoOid(url);
  const numericId = extractId(url);
  let post = {};

  const initVisitor = async () => {
    const fp = JSON.stringify({ os: '1', browser: 'Chrome', fonts: 'undefined', screenInfo: '1440*900*24', plugins: '', ls: 'undefined', wh: '', version: '1.0.0', vendor: 'Google Inc.', ua: 'Mozilla/5.0' });
    const hs = { ...headers, Referer: 'https://weibo.com/' };
    try {
      const r1 = await session.get('https://passport.weibo.com/visitor/genvisitor?cb=parser_callback&fp=' + encodeURIComponent(fp), { headers: hs, timeout: 10000 });
      const tid = parseJsonp(r1.text)?.data?.tid;
      if (!tid) return false;
      const r2 = await session.get('https://passport.weibo.com/visitor/visitor?cb=parser_callback&from=weibo', {
        headers: hs, timeout: 10000,
      });
      // 官方需要带 a/t/w/c 等参数；这里使用 URLSearchParams 构造
      const qs = new URLSearchParams({ a: 'incarnate', t: tid, w: '2', c: '095', gc: '', cb: 'parser_callback', from: 'weibo', _rand: String(Math.random()) });
      const r3 = await session.get('https://passport.weibo.com/visitor/visitor?' + qs.toString(), { headers: hs, timeout: 10000 });
      return parseJsonp(r3.text)?.retcode === 20000000;
    } catch { return false; }
  };

  const fetchVideoPage = async () => {
    if (!(await initVisitor())) return {};
    try {
      const payload = { Component_Play_Playinfo: { oid: videoOid } };
      const body = 'data=' + encodeURIComponent(JSON.stringify(payload));
      const res = await session.post('https://weibo.com/tv/api/component', {
        headers: { ...headers, Referer: url, 'PAGE-REFERER': new URL(url).pathname, 'Content-Type': 'application/x-www-form-urlencoded' },
        body, timeout: 10000,
      });
      const j = res.jsonSafe();
      if (j?.code === '100000' && j?.data?.Component_Play_Playinfo) return j.data.Component_Play_Playinfo;
    } catch { /* ignore */ }
    if (videoOid?.startsWith('1022:')) {
      try {
        const res = await session.get('https://weibo.com/l/!/2/wblive/room/show_pc_live.json?live_id=' + encodeURIComponent(videoOid), { headers: { ...headers, Referer: url }, timeout: 10000 });
        const j = res.jsonSafe();
        if (j?.code === 100000 && j?.data) return j.data;
      } catch { /* ignore */ }
    }
    return {};
  };

  const fallback = async () => {
    if (!numericId) return {};
    try {
      const res = await session.get(`https://m.weibo.cn/detail/${numericId}`, { headers: { 'User-Agent': pickUA(UA_M), Accept: 'text/html,application/xhtml+xml,application/xml' }, timeout: 10000 });
      const raw = jsonAfter(res.text, /\$render_data\s*=\s*/);
      if (raw) {
        const arr = Array.isArray(raw) ? raw : [raw];
        const st = arr[0]?.status || arr[0]?.data || null;
        if (st) return st;
      }
    } catch { /* ignore */ }
    try {
      const res = await session.get(`https://weibo.com/ajax/statuses/show?id=${numericId}`, { headers: { 'User-Agent': pickUA(UA_PC), Referer: 'https://weibo.com/' }, timeout: 10000 });
      return res.jsonSafe() || {};
    } catch { return {}; }
  };

  if (videoOid) {
    post = await fetchVideoPage();
  } else if (numericId) {
    try {
      const res = await session.get(`https://m.weibo.cn/statuses/show?id=${numericId}`, {
        headers: { 'User-Agent': pickUA(UA_M), Accept: 'application/json, text/plain, */*', 'MWeibo-Pwa': '1', 'X-Requested-With': 'XMLHttpRequest', Referer: `https://m.weibo.cn/detail/${numericId}` },
        timeout: 10000,
      });
      const j = res.jsonSafe();
      if (j?.ok === 1) post = j.data || {};
      else post = await fallback();
    } catch { post = await fallback(); }
  }
  if (!post || !Object.keys(post).length) throw new Error('微博未找到作品数据（可能需要登录 Cookie）');

  let videoUrl = '';
  const live = post.replay_origin_url || post.live_origin_hls_url || post.live_origin_flv_url;
  if (live) videoUrl = live.startsWith('//') ? 'https:' + live : live;
  else if (post.urls && typeof post.urls === 'object') {
    const v = Object.values(post.urls).find(Boolean);
    if (v) videoUrl = v.startsWith('//') ? 'https:' + v : v;
  }
  if (!videoUrl) {
    const mi = post.page_info?.media_info || {};
    videoUrl = mi.mp4_hd_url || mi.mp4_sd_url || mi.stream_url_hd || mi.stream_url || '';
    if (!videoUrl) {
      for (const pb of mi.playback_list || []) {
        if (pb?.play_info?.url) { videoUrl = pb.play_info.url; break; }
      }
    }
  }
  if (!videoUrl && post.page_info?.urls) {
    const v = Object.values(post.page_info.urls).find(Boolean);
    if (v) videoUrl = v;
  }

  const stripWm = (u) => {
    if (!u) return '';
    let v = String(u).startsWith('//') ? 'https:' + u : String(u);
    // 从 sinaimg 缩略图链接还原为原图
    return v.replace(/(sinaimg\.cn\/)(?:mw\d+|large|bmiddle|thumbnail|thumb\d+|woriginal|orj\d+|wap\d+)(\/)/, '$1osj1080$2');
  };

  const title = post.title || '';
  const desc = stripTags(post.text_raw || post.text || post.content || post.title || '');
  let cover = post.cover || post.cover_image || '';
  if (cover && cover.startsWith('//')) cover = 'https:' + cover;
  if (!cover && post.page_info?.page_pic?.url) cover = post.page_info.page_pic.url;
  cover = stripWm(cover);

  const images = [];
  const pics = post.pics || [];
  const liveList = post.live_photo || [];
  if (pics.length) {
    const hasLive = pics.some((p) => p.type === 'livephoto' || p.videoSrc) || liveList.length > 0;
    pics.forEach((p, idx) => {
      const u = stripWm(p.large?.url || p.url);
      if (!u) return;
      if (hasLive) images.push({ url: u, live_photo_url: p.videoSrc || liveList[idx] || null });
      else images.push(u);
    });
  } else if ((post.pic_ids || []).length) {
    for (const pid of post.pic_ids) images.push(`https://wx1.sinaimg.cn/osj1080/${pid}.jpg`);
  }

  const user = post.user || {};
  const author = user.screen_name || user.screenName || post.author || '';
  const authorId = String(user.id || user.uid || post.author_id || '');
  const avatar = user.avatar_hd || user.profile_image_url || user.avatar || post.avatar || '';
  const duration = post.page_info?.media_info?.duration ? Math.round(post.page_info.media_info.duration / 1000) : null;

  return {
    platform: '微博', title, desc, videoUrl: cleanUrl(videoUrl) || null, videoList: videoUrl ? [cleanUrl(videoUrl)] : [],
    cover, author, authorId, avatar, images, audioUrl: '', subtitles: [], duration,
  };
}
