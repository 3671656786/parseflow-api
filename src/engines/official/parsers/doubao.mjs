/** 豆包分享解析器（移植自官方 doubao_parser.py） */
import { createHash, createDecipheriv } from 'node:crypto';
import { Session, UA_PC, getPlatformCookie } from '../http.mjs';
import { unescapeHtml, cleanUrl, extractBalanced } from '../html.mjs';

const VIDEO_API = 'https://www.doubao.com/creativity/share/get_video_share_info';
const PLAY_INFO_API = 'https://www.doubao.com/samantha/media/get_play_info';
const GET_VIDEO_MODEL_API = 'https://www.doubao.com/alice/resource/get_video_model';
const FPLAY_KDF_SALT = 'TdTC5rgxYgkOUrPHpnM7pByyRiuCmrWKGWs521cXdST0m69/COjWjSanLjfBqVovHwWlGJKu8pSXMrYqOKrdWA==';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36';

const unique = (arr) => [...new Set(arr.filter(Boolean))];
const first = (arr) => (arr && arr.length ? arr[0] : undefined);
const nested = (obj, ...keys) => keys.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
const sanitizeUrl = (u) => {
  if (typeof u !== 'string' || !u) return '';
  try {
    const p = new URL(u);
    for (const k of ['lr', 'logo_type', 'download']) p.searchParams.delete(k);
    return p.toString();
  } catch { return u; }
};
const isWatermarked = (u) => {
  const s = String(u || '').toLowerCase();
  return s.includes('video_gen_watermark') || s.includes('watermark_dyn');
};

function walkDicts(node, fn) {
  if (Array.isArray(node)) { for (const v of node) walkDicts(v, fn); return; }
  if (node && typeof node === 'object') { fn(node); for (const v of Object.values(node)) walkDicts(v, fn); }
}

function decipherFplay(urlRaw, keySeed) {
  if (!urlRaw || !keySeed) return '';
  try {
    const b64 = (s) => { const t = String(s).replace(/-/g, '+').replace(/_/g, '/'); return Buffer.from(t + '='.repeat((4 - (t.length % 4)) % 4), 'base64'); };
    const encrypted = b64(urlRaw);
    const seed = b64(keySeed);
    const ciphertext = encrypted.subarray(4);
    const firstHash = createHash('sha512').update(seed).digest();
    const salt = Buffer.from(FPLAY_KDF_SALT, 'base64');
    const derived = createHash('sha512').update(Buffer.concat([firstHash, salt])).digest();
    const key = derived.subarray(0, 16);
    const iv = derived.subarray(16, 32);
    const d = createDecipheriv('aes-128-cbc', key, iv);
    const out = Buffer.concat([d.update(ciphertext), d.final()]).toString('utf8');
    return out.trim();
  } catch { return ''; }
}

const BASE_PARAMS = {
  version_code: '20800', language: 'zh-CN', device_platform: 'web', aid: '497858',
  real_aid: '497858', pkg_type: 'release_version', samantha_web: '1', 'use-olympus-account': '1',
};

function headersWithCookie(cookie, referer = 'https://www.doubao.com/') {
  const h = { Accept: 'application/json, text/plain, */*', 'User-Agent': UA, Referer: referer };
  if (cookie) h.Cookie = cookie;
  return h;
}

async function fetchFplayCandidates(session, api, ua) {
  if (!api) return [];
  try {
    const parsed = new URL(api);
    const qs = parsed.searchParams;
    if (!qs.has('key_seed')) return [];
    const candidates = [{ codec_type: '1' }, { force_fids: Buffer.from('original').toString('base64'), codec_type: '5' }];
    for (const cand of candidates) {
      const test = new URLSearchParams(qs);
      test.delete('logo_type'); test.delete('force_fids');
      for (const [k, v] of Object.entries(cand)) test.set(k, v);
      const clean = parsed.origin + parsed.pathname + '?' + test.toString();
      const res = await session.get(clean, { headers: { 'User-Agent': ua, Referer: 'https://www.doubao.com/' }, timeout: 10000 });
      if (res.status !== 200) continue;
      const j = res.jsonSafe();
      const info = j?.video_info?.data;
      const keySeed = info?.key_seed;
      if (!keySeed) continue;
      const urls = [];
      for (const v of Object.values(info.video_list || {})) {
        for (const key of ['main_url', 'backup_url_1']) {
          const raw = v?.[key];
          if (!raw) continue;
          const dec = decipherFplay(raw, keySeed);
          if (dec && !urls.includes(dec)) urls.push(dec);
        }
      }
      if (urls.length) return urls;
    }
  } catch { /* ignore */ }
  return [];
}

async function fetchUnwatermarkedByVid(session, vid, cookie, referer) {
  if (!vid) return [[], null];
  try {
    const res = await session.post(GET_VIDEO_MODEL_API, {
      headers: { ...headersWithCookie(cookie, referer), 'Content-Type': 'application/json', Origin: 'https://www.doubao.com' },
      json: { params: [{ uri: vid }] }, timeout: 10000,
    });
    if (res.status !== 200) return [[], null];
    const data = res.jsonSafe();
    if (data?.code !== 0 || !data?.data?.results?.length) return [[], null];
    const res0 = data.data.results[0];
    const vModelRaw = res0?.video_model_result?.video_model;
    let poster = res0?.video_url_result?.poster_url;
    if (vModelRaw) {
      let vm; try { vm = JSON.parse(vModelRaw); } catch { vm = {}; }
      poster = poster || vm?.poster_url;
      if (vm?.fallback_api) {
        const urls = await fetchFplayCandidates(session, vm.fallback_api, UA);
        if (urls.length) return [urls, poster || null];
      }
    }
  } catch { /* ignore */ }
  return [[], null];
}

async function fetchPlayInfo(session, vid, cookie, referer) {
  if (!vid) return [null, null];
  try {
    const qs = new URLSearchParams(BASE_PARAMS).toString();
    const res = await session.post(`${PLAY_INFO_API}?${qs}`, {
      headers: { ...headersWithCookie(cookie, referer), 'Content-Type': 'application/json', Origin: 'https://www.doubao.com' },
      json: { key: vid }, timeout: 10000,
    });
    if (res.status !== 200) return [null, null];
    const pj = res.jsonSafe();
    if (pj?.code === 0 && pj?.data) {
      const raw = pj.data?.original_media_info?.main_url;
      return [raw ? sanitizeUrl(raw) : null, pj.data?.poster_url || null];
    }
  } catch { /* ignore */ }
  return [null, null];
}

function extractImageUrl(d) {
  if (!d || typeof d !== 'object') return null;
  return nested(d, 'image_ori_raw', 'url') || nested(d, 'image_raw', 'url') || nested(d, 'image_ori', 'url')
    || nested(d, 'image_origin', 'url') || d.raw_url || d.origin_url || d.url || null;
}

function collectCreations(node, out) {
  if (Array.isArray(node)) { for (const v of node) collectCreations(v, out); return; }
  if (node && typeof node === 'object') {
    const cb = node.creation_block;
    if (cb && Array.isArray(cb.creations)) out.push(...cb.creations.filter((x) => x && typeof x === 'object'));
    if (Array.isArray(node.creations)) out.push(...node.creations.filter((x) => x && typeof x === 'object'));
    for (const v of Object.values(node)) collectCreations(v, out);
  }
}

function collectAllImages(node, out) {
  if (Array.isArray(node)) { for (const v of node) collectAllImages(v, out); return; }
  if (node && typeof node === 'object') {
    if (Array.isArray(node.ref_images)) for (const it of node.ref_images) { const u = extractImageUrl(it); if (u) out.push(u); }
    if (Array.isArray(node.ref_resources)) for (const it of node.ref_resources) { const u = extractImageUrl(it?.image); if (u) out.push(u); }
    if (node.image && typeof node.image === 'object') { const u = extractImageUrl(node.image); if (u) out.push(u); }
    for (const v of Object.values(node)) collectAllImages(v, out);
  }
}

function expandJsonStrings(value) {
  if (Array.isArray(value)) return value.map(expandJsonStrings);
  if (value && typeof value === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(value)) o[k] = expandJsonStrings(v);
    return o;
  }
  if (typeof value === 'string') {
    const s = unescapeHtml(value).trim();
    if ((s.startsWith('{') && s.endsWith('}')) || (s.startsWith('[') && s.endsWith(']'))) {
      try { return expandJsonStrings(JSON.parse(s)); } catch { /* keep */ }
    }
  }
  return value;
}

function loadScriptPayloads(html) {
  const roots = [];
  for (const m of html.matchAll(/<script\b[^>]*\bdata-fn-args=["']([^"']+)["'][^>]*>/gi)) {
    try { roots.push(expandJsonStrings(JSON.parse(unescapeHtml(m[1])))); } catch { /* ignore */ }
  }
  const routerRe = /<script\b[^>]*\bdata-fn-name="r"[^>]*\bdata-fn-args="([\s\S]*?)"\s+nonce=/i;
  const rm = routerRe.exec(html);
  if (rm) {
    try { roots.push(expandJsonStrings(JSON.parse(unescapeHtml(rm[1])))); } catch { /* ignore */ }
  }
  return roots;
}

function extractThreadVideoUrls(video) {
  const urls = [], fallback = [];
  if (video.download_url) {
    const s = sanitizeUrl(video.download_url);
    if (s) { (isWatermarked(s) ? fallback : urls).push(s); }
  }
  let model = video.video_model;
  if (typeof model === 'string') { try { model = JSON.parse(model); } catch { model = null; } }
  walkDicts(model, (item) => {
    for (const key of ['main_url', 'backup_url_1']) {
      const enc = item[key];
      if (!enc) continue;
      try {
        const dec = Buffer.from(enc, 'base64').toString('utf8');
        const s = sanitizeUrl(dec);
        if (s) (isWatermarked(s) ? fallback : urls).push(s);
      } catch { /* ignore */ }
    }
  });
  const final = unique(urls);
  return final.length ? final : unique(fallback);
}

function findTitle(roots) {
  for (const key of ['title', 'prompt', 'description']) {
    let found = '';
    for (const root of roots) walkDicts(root, (item) => {
      if (found) return;
      const v = item[key];
      if (typeof v === 'string' && v.trim() && !/^[\[{]/.test(v.trim())) found = v.trim();
    });
    if (found) return found;
  }
  return '';
}

function findMessagesText(roots) {
  const texts = [];
  for (const root of roots) walkDicts(root, (item) => {
    const content = item.content;
    if (typeof content === 'string' && content.trim()) {
      const s = content.trim();
      if (!(s.startsWith('{') && s.endsWith('}')) && !(s.startsWith('[') && s.endsWith(']')) && s.length > 1 && !texts.includes(s)) texts.push(s);
    } else if (content && typeof content === 'object') {
      const t = content.text || content.message;
      if (typeof t === 'string' && t.trim() && !texts.includes(t.trim())) texts.push(t.trim());
    }
  });
  return texts.join('\n\n');
}

function findAuthor(roots) {
  for (const root of roots) {
    let out = null;
    walkDicts(root, (item) => {
      if (out) return;
      const nick = item.nickname || item.user_name;
      if (typeof nick !== 'string' || !nick.trim()) return;
      const id = item.user_id || item.uid || item.id || '';
      out = { nickname: nick.trim(), authorId: id ? String(id) : '', avatar: typeof item.avatar === 'string' ? item.avatar : (item.avatar_url || '') };
    });
    if (out) return out;
  }
  return null;
}

async function parseThread(session, cookie, url, data) {
  const res = await session.get(url, { headers: headersWithCookie(cookie, url), timeout: 15000 });
  const roots = loadScriptPayloads(res.text);
  const creations = [], imageUrls = [], videoUrls = [], coverUrls = [];
  for (const root of roots) { collectCreations(root, creations); collectAllImages(root, imageUrls); }
  for (const creation of creations) {
    const image = creation.image || {};
    const iu = extractImageUrl(image);
    if (iu) { imageUrls.push(iu); coverUrls.push(iu); }
    const video = creation.video || {};
    if (Object.keys(video).length) {
      const vid = video.vid || video.video_id;
      let clean = [];
      if (vid) {
        const [urls, poster] = await fetchUnwatermarkedByVid(session, vid, cookie, url);
        clean = urls;
        if (clean.length) videoUrls.push(...clean);
        if (poster) coverUrls.push(poster);
        if (!clean.length) {
          const [pu, pp] = await fetchPlayInfo(session, vid, cookie, url);
          if (pu) videoUrls.push(pu);
          if (pp) coverUrls.push(pp);
        }
      }
      if (!clean.length) videoUrls.push(...extractThreadVideoUrls(video));
      const poster = video.poster_url || nested(video, 'cover', 'url') || nested(video, 'poster', 'url');
      if (poster) coverUrls.push(poster);
    }
  }
  coverUrls.push(...imageUrls);
  const uniqImages = unique(imageUrls);
  let uniqVideos = unique(videoUrls);
  const cleanVideos = uniqVideos.filter((u) => !isWatermarked(u));
  if (cleanVideos.length) uniqVideos = cleanVideos;
  if (!uniqVideos.length && !uniqImages.length) data.noMedia = true;
  data.title = findTitle(roots) || '豆包对话分享';
  data.desc = findMessagesText(roots) || '';
  data.videoUrl = uniqVideos[0] || null;
  data.videoList = uniqVideos;
  data.cover = unique(coverUrls)[0] || '';
  const author = findAuthor(roots);
  if (author) { data.author = author.nickname; data.authorId = author.authorId; data.avatar = author.avatar; }
  data.images = uniqImages;
}

export async function parseDoubao(url) {
  const session = new Session();
  const cookie = getPlatformCookie('doubao');
  const data = { platform: '豆包', title: '', desc: '', videoUrl: null, videoList: [], cover: '', author: '', authorId: '', avatar: '', images: [], audioUrl: '', subtitles: [] };
  const path = new URL(url).pathname.replace(/\/+$/, '');
  if (path.startsWith('/thread/') || path.startsWith('/chat/')) {
    await parseThread(session, cookie, url, data);
  } else if (path === '/video-sharing') {
    const sp = new URL(url).searchParams;
    const shareId = sp.get('share_id'), vid = sp.get('video_id');
    if (!shareId || !vid) return data;
    const headers = { ...headersWithCookie(cookie, url), 'Content-Type': 'application/json', Origin: 'https://www.doubao.com' };
    const [unwatermarked, uposter] = await fetchUnwatermarkedByVid(session, vid, cookie, url);
    let original = unwatermarked[0] || null;
    let poster = uposter || null;
    if (!original) {
      const [pu, pp] = await fetchPlayInfo(session, vid, cookie, url);
      if (pu) original = pu;
      if (pp) poster = pp;
    }
    const qs = new URLSearchParams(BASE_PARAMS).toString();
    const res = await session.post(`${VIDEO_API}?${qs}`, {
      headers, json: { share_id: shareId, vid, creation_id: '' }, timeout: 15000,
    }).catch(() => null);
    if (!res) return data;
    const payload = res.jsonSafe() || {};
    if (payload.code !== 0 && !original) throw new Error(payload.msg || '豆包接口返回解析失败');
    const detail = payload.data || {};
    const playInfo = detail.play_info || {};
    const rawMain = playInfo.main || playInfo.backup;
    const shareUrl = rawMain ? sanitizeUrl(rawMain) : null;
    const user = detail.user_info || {};
    data.title = detail.prompt || '豆包 AI 视频';
    data.videoUrl = original || shareUrl || null;
    data.videoList = unwatermarked.length ? unwatermarked : (data.videoUrl ? [data.videoUrl] : []);
    data.cover = poster || playInfo.poster_url || '';
    data.author = user.nickname || user.user_name || '';
    data.authorId = user.user_id != null ? String(user.user_id) : '';
    data.avatar = user.avatar || user.avatar_url || '';
  } else if (path === '/music-sharing') {
    const sp = new URL(url).searchParams;
    const vid = sp.get('vid') || sp.get('video_id');
    const headers = { ...headersWithCookie(cookie, url), 'Content-Type': 'application/json', Origin: 'https://www.doubao.com' };
    const audioUrls = [], videoUrls = [];
    let cover = null;
    if (vid) {
      const [unw, poster] = await fetchUnwatermarkedByVid(session, vid, cookie, url);
      if (unw.length) videoUrls.push(...unw);
      if (poster) cover = poster;
      try {
        const qs = new URLSearchParams(BASE_PARAMS).toString();
        const pr = await session.post(`${PLAY_INFO_API}?${qs}`, { headers, json: { key: vid }, timeout: 10000 });
        const pj = pr.status === 200 ? pr.jsonSafe() : null;
        if (pj?.code === 0 && pj.data) {
          const raw = pj.data?.original_media_info?.main_url;
          if (raw) {
            const cu = sanitizeUrl(raw);
            if (pj.data.media_type === 'audio') audioUrls.push(cu); else videoUrls.push(cu);
          }
          if (!cover && pj.data.poster_url) cover = pj.data.poster_url;
        }
      } catch { /* ignore */ }
    }
    data.title = '豆包AI音乐分享';
    data.videoUrl = videoUrls[0] || null;
    data.videoList = videoUrls;
    data.audioUrl = audioUrls[0] || data.videoUrl || '';
    data.cover = cover || '';
  }
  data.cover = data.cover ? cleanUrl(data.cover) : '';
  data.images = (data.images || []).map(cleanUrl);
  return data;
}
