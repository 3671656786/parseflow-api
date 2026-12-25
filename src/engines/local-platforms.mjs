/**
 * 本地平台解析扩展集（TS/JS 自研，参考 ucmao/media-parser 的公开协议与 MIT 思路）。
 * 全程在本机进程内抓取与提取，不调用任何外部解析服务或上游 API。
 */
import { UCMao_PLATFORMS, detectUCMaoPlatform } from '../registry/ucmao-catalog.mjs';
import { getPlatform, extractUrl, extractVideoAddress, isShortLink, getDomain } from './official/catalog.mjs';
import { hasOfficialParser, parseOfficialPlatform } from './official/index.mjs';

const UA_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const UA_M = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const TIMEOUT = 18000;

/* ───────────── 通用工具 ───────────── */

export function firstUrl(text) {
  // 中文分享文案里链接后常紧跟全角标点（，。！？；：、）和引号，需一并截断
  const m = /https?:\/\/[^\s"'<>\]）)，。！？；：、…「」『』【】]+/i.exec(String(text || ''));
  return m ? m[0].replace(/[.,;!?]+$/, '') : '';
}

async function request(url, { headers = {}, method = 'GET', body = null, timeout = TIMEOUT } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      method,
      headers: { 'User-Agent': UA_PC, ...headers },
      body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      signal: ctrl.signal,
      redirect: 'follow',
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(url, options = {}) {
  const r = await request(url, options);
  if (!r.ok) throw new Error(`请求失败（HTTP ${r.status}）`);
  try { return JSON.parse(r.text); } catch { throw new Error('上游页面未返回合法 JSON'); }
}

/** 从 HTML <script> 中按正则提取 JSON 字符串（平衡括号，容忍 undefined） */
function extractJsonPattern(html, pattern) {
  if (!html) return null;
  const m = pattern.exec(html);
  if (!m) return null;
  const start = html.indexOf('{', m.index);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (c === '\\') { esc = true; continue; }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        const raw = html.slice(start, i + 1).replace(/\bundefined\b/g, 'null');
        try { return JSON.parse(raw); } catch { return null; }
      }
    }
  }
  return null;
}

function pick(obj, path) {
  if (!obj) return undefined;
  return String(path).split('.').reduce((o, k) => {
    if (o == null) return undefined;
    const m = /^(\w+)(?:\[(\d+)\])?$/.exec(k);
    if (!m) return undefined;
    const v = o[m[1]];
    return m[2] !== undefined ? v?.[Number(m[2])] : v;
  }, obj);
}

function firstNonEmpty(...vals) {
  return vals.find((v) => v !== undefined && v !== null && v !== '') ?? '';
}
function toStr(v) {
  return typeof v === 'string' ? v : (v == null ? '' : String(v));
}
function cleanUrl(u) {
  return toStr(u || '').replace(/\\u002F/g, '/').replace(/\\\//g, '/').trim();
}
function stripHtml(s) {
  return toStr(s).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}
function htmlAttr(html, tag, attr) {
  const re = new RegExp(`<${tag}\\b[^>]*\\b${attr}=["']([^"']+)["']`, 'i');
  return re.exec(html || '')?.[1] || '';
}
function htmlText(html, selectorClass) {
  const cls = selectorClass.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<[^>]*class=["'][^"']*${cls}[^"']*["'][^>]*>([^<]*)<`, 'i');
  return stripHtml(re.exec(html || '')?.[1] || '');
}
function regexGroup(text, re, idx = 1) {
  return re.exec(String(text || ''))?.[idx] || '';
}

function out(partial = {}) {
  return {
    source: 'local-ext',
    platform: '',
    platformName: '',
    type: 'video',
    title: '',
    description: '',
    author: '',
    authorId: '',
    avatar: '',
    duration: null,
    publishTime: '',
    cover: '',
    videoUrl: null,
    videoList: [],
    audioUrl: '',
    images: [],
    subtitles: [],
    ...partial,
  };
}

/* ───────────── 各平台本地解析器 ───────────── */

const HANDLERS = {
  'AcFun': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC } });
    if (!r.ok) throw new Error(`AcFun 页面请求失败（HTTP ${r.status}）`);
    const data = extractJsonPattern(r.text, /window\.pageInfo\s*=/);
    if (!data) throw new Error('AcFun 未找到 window.pageInfo');
    let videoUrl = '';
    try {
      const play = JSON.parse(data?.currentVideoInfo?.ksPlayJson || '{}');
      videoUrl = cleanUrl(pick(play, 'adaptationSet.0.representation.0.url'));
    } catch { /* ignore */ }
    return out({
      platform: 'acfun', title: data.title || '', cover: cleanUrl(data.coverUrl),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
      author: data.user?.name || '', authorId: toStr(data.user?.id || ''), avatar: cleanUrl(data.user?.headUrl),
    });
  },

  '虎牙': async (url) => {
    const id = regexGroup(url, /(?:video|live|v)\/(\d+)/) || regexGroup(url, /[?&]videoId=(\d+)/);
    if (!id) throw new Error('无法从虎牙链接提取视频 ID');
    const data = await getJson(`https://liveapi.huya.com/moment/getMomentContent?videoId=${id}`, { headers: { Referer: 'https://www.huya.com/' } });
    const v = data?.data?.moment?.videoInfo;
    if (!v) throw new Error('虎牙未返回视频信息');
    const videoUrl = cleanUrl(v.definitions?.[0]?.url);
    return out({ platform: 'huya', title: v.videoTitle || '', cover: cleanUrl(v.videoCover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '微视': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC, Referer: 'https://isee.weishi.qq.com' } });
    const data = extractJsonPattern(r.text, /window\.Vise\.initState\s*=/);
    const f = data?.feedsList?.[0];
    if (!f) throw new Error('微视未找到视频数据');
    const videoUrl = cleanUrl(f.videoUrl);
    return out({
      platform: 'weishi', title: f.feedDesc || '', cover: cleanUrl(f.videoCover),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
      author: f.poster?.nick || '', authorId: toStr(f.poster?.id || ''), avatar: cleanUrl(f.poster?.avatar),
    });
  },

  '全民K歌': async (url) => {
    const id = regexGroup(url, /[?&]s=([^&]+)/);
    if (!id) throw new Error('无法从全民K歌链接提取作品 ID');
    const r = await request(`https://kg.qq.com/node/play?s=${encodeURIComponent(id)}`, { headers: { Referer: 'https://kg.qq.com/' } });
    const data = extractJsonPattern(r.text, /window\.__DATA__\s*=/);
    const d = data?.detail;
    if (!d) throw new Error('全民K歌未找到作品数据');
    const videoUrl = cleanUrl(d.playurl_video);
    return out({ platform: 'quanminkge', title: d.content || '', cover: cleanUrl(d.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], audioUrl: cleanUrl(d.playurl || '') });
  },

  '绿洲': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M, Referer: 'https://oasis.weibo.cn/' } });
    const videoUrl = htmlAttr(r.text, 'video', 'src');
    const images = [...r.text.matchAll(/<img[^>]*\bsrc=["']([^"']+)["']/gi)].map((m) => m[1]).filter((s) => /media|oasis|sinaimg/i.test(s));
    const cover = regexGroup(r.text, /background-image:url\((.*?)\)/) || images[0] || '';
    return out({
      platform: 'lvzhou', title: htmlText(r.text, 'status-text') || htmlText(r.text, 'status-title'),
      cover: cleanUrl(cover), videoUrl: cleanUrl(videoUrl) || null,
      videoList: videoUrl ? [cleanUrl(videoUrl)] : [], images: images.map(cleanUrl),
      author: htmlText(r.text, 'nickname'),
    });
  },

  '好看视频': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC } });
    const data = extractJsonPattern(r.text, /window\.jsonData\s*=/)
      || extractJsonPattern(r.text, /window\.__PRELOADED_STATE__\s*=/);
    if (!data) throw new Error('好看视频未找到页面数据');
    const videoUrl = cleanUrl(pick(data, 'videoInfo.videoUrls.0') || pick(data, 'videoInfo.downloadUrl') || pick(data, 'videoUrl') || data?.video?.url);
    return out({
      platform: 'haokan', title: pick(data, 'videoInfo.title') || data.title || '',
      cover: cleanUrl(pick(data, 'videoInfo.image') || data.cover || ''),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
      author: pick(data, 'videoInfo.author') || data.author || '',
      description: pick(data, 'videoInfo.desc') || '',
    });
  },

  '网易LOFTER': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC } });
    const data = extractJsonPattern(r.text, /window\.__initialize_data__\s*=/);
    if (!data) throw new Error('LOFTER 未找到初始化数据');
    const post = pick(data, 'data.post.postData') || pick(data, 'postData') || data;
    const videoUrl = cleanUrl(pick(post, 'videoInfo.url') || pick(post, 'video_url') || htmlAttr(r.text, 'video', 'src'));
    const images = (Array.isArray(post?.imageInfo) ? post.imageInfo : []).map((x) => cleanUrl(x?.big?.file || x?.photo?.url || x?.url)).filter(Boolean);
    return out({
      platform: 'lofter', title: post?.title || stripHtml(post?.text || '') || '',
      description: stripHtml(post?.text || ''), cover: cleanUrl(post?.cover || images[0]),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images,
      author: post?.blogInfo?.blogName || post?.author?.name || '',
    });
  },

  '微博': async (url) => {
    const id = regexGroup(url, /(?:\/(\d{10,})|show\?id=(\d{10,}))/) || regexGroup(url, /\/([A-Za-z0-9]{6,})(?:\?|$)/);
    let mblog = null;
    const api = id && /^\d+$/.test(id) ? `https://m.weibo.cn/statuses/show?id=${id}` : url;
    const r = await request(api, { headers: { 'User-Agent': UA_M, Referer: 'https://m.weibo.cn/' } });
    if (r.ok) {
      const j = extractJsonPattern(r.text, /window\.__INITIAL_STATE__\s*=/) || (() => { try { return JSON.parse(r.text); } catch { return null; } })();
      mblog = j?.data?.mblog || j?.data?.status || j?.mblog || j?.status || null;
      const hd = j?.data?.page_info?.media_info;
      if (hd && !mblog) mblog = { page_info: j.data.page_info };
    }
    if (!mblog) throw new Error('微博未找到作品数据（可能需要登录 Cookie）');
    const media = mblog.page_info?.media_info || mblog.page_pic || {};
    const videoUrl = cleanUrl(media.stream_url || media.mp4 || media.playback_list?.[0]?.playback_url);
    const images = Array.isArray(mblog.pics) ? mblog.pics.map((p) => cleanUrl(p.large?.url || p.url)).filter(Boolean) : [];
    return out({
      platform: 'weibo', title: stripHtml(mblog.page_info?.title || mblog.title || '') || stripHtml(mblog.text || ''),
      description: stripHtml(mblog.text || ''), cover: cleanUrl(mblog.page_info?.page_pic?.url || mblog.page_pic?.url || images[0]),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images,
      author: mblog.user?.screen_name || '', authorId: toStr(mblog.user?.id || ''), avatar: cleanUrl(mblog.user?.avatar_hd || mblog.user?.profile_image_url),
      duration: typeof media.duration === 'number' ? Math.round(media.duration / 1000) : null,
    });
  },

  '知乎': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC } });
    const lensId = regexGroup(r.text, /data-lens-id=["']([^"']+)["']/) || regexGroup(url, /data-lens-id=(\d+)/);
    if (!lensId) throw new Error('知乎未找到视频 lens ID（可能需要登录 Cookie）');
    const video = await getJson(`https://lens.zhihu.com/api/v4/videos/${lensId}`, { headers: { 'User-Agent': UA_PC, Referer: 'https://www.zhihu.com/' } });
    const play = video?.playlist || {};
    const hd = play.hd || play.sd || play.ld;
    const videoUrl = cleanUrl(hd?.play_url);
    return out({
      platform: 'zhihu', title: video?.title || regexGroup(r.text, /<title>([^<]+)<\/title>/),
      cover: cleanUrl(video?.cover?.url || video?.thumbnail),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
      duration: typeof hd?.duration === 'number' ? Math.round(hd.duration / 1000) : null,
    });
  },

  '西瓜视频': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M } });
    const data = extractJsonPattern(r.text, /window\.__INITIAL_STATE__\s*=/)
      || extractJsonPattern(r.text, /window\._ROUTER_DATA\s*=/);
    const info = data?.videoInfoRes?.item_list?.[0] || data?.videoDetail?.videoInfo || data;
    if (!info) throw new Error('西瓜视频未找到视频信息');
    const videoUrl = cleanUrl(info.play_auth?.data?.video_list?.[0]?.main_url || info.video_url);
    return out({
      platform: 'xigua', title: info.title || '', description: info.description || '',
      cover: cleanUrl(info.video_cover || info.cover), videoUrl: videoUrl || null,
      videoList: videoUrl ? [videoUrl] : [], author: info.author?.name || info.author_name || '',
      duration: typeof info.duration === 'number' ? Math.round(info.duration / 1000) : null,
    });
  },

  '梨视频': async (url) => {
    const id = regexGroup(url, /video\/(\d+)/) || regexGroup(url, /author_(\d+)/);
    if (!id) throw new Error('无法从梨视频链接提取 ID');
    const page = await request(url, { headers: { 'User-Agent': UA_PC, Referer: 'https://www.pearvideo.com/' } });
    const contId = regexGroup(page.text, /contId\s*=\s*["'](\d+)["']/) || id.replace(/^author_/, '');
    const data = await getJson(`https://www.pearvideo.com/videoStatus.jsp?contId=${contId}`, { headers: { Referer: url } });
    const v = data?.videoInfo;
    let videoUrl = cleanUrl(v?.sources?.srcUrl || data?.systemTime && v?.srcUrl);
    if (videoUrl && data?.systemTime) videoUrl = videoUrl.replace(data.systemTime, 'cont-' + contId);
    return out({ platform: 'lishipin', title: regexGroup(page.text, /<h1[^>]*>([^<]+)<\/h1>/) || v?.videoName || '', cover: cleanUrl(v?.imageUrl), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '得物': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M } });
    const meta = extractJsonPattern(r.text, /metaOGInfo/) || {};
    const videoUrl = cleanUrl(meta.video || htmlAttr(r.text, 'video', 'src'));
    return out({
      platform: 'dewu', title: meta.title || regexGroup(r.text, /<title>([^<]+)<\/title>/),
      description: meta.description || '', cover: cleanUrl(meta.image || htmlAttr(r.text, 'meta', 'content')),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
    });
  },

  '拼多多': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M } });
    const data = extractJsonPattern(r.text, /window\.rawData\s*=/);
    if (!data) throw new Error('拼多多未找到 rawData（可能需要 Cookie）');
    const goods = data?.goods || data?.data?.goods || {};
    const images = (Array.isArray(goods.imageUrl) ? goods.imageUrl : []).map(cleanUrl);
    return out({ platform: 'pinduoduo', type: images.length ? 'image' : 'video', title: goods.goodsName || '', description: goods.goodsDesc || '', cover: images[0] || '', images, videoUrl: cleanUrl(goods.videoUrl) || null, videoList: goods.videoUrl ? [cleanUrl(goods.videoUrl)] : [] });
  },

  '闲鱼': async (url) => {
    const itemId = regexGroup(url, /itemId=(\d+)/);
    if (!itemId) throw new Error('无法从闲鱼链接提取 itemId');
    const api = `https://h5api.m.goofish.com/h5/mtop.taobao.idle.item.info/1.0/?jsv=2.7.2&appKey=12574478&t=${Date.now()}&sign=&api=mtop.taobao.idle.item.info&v=1.0&type=originaljson&dataType=json&data=${encodeURIComponent(JSON.stringify({ itemId }))}`;
    const r = await request(api, { headers: { Referer: 'https://h5.m.goofish.com/', 'User-Agent': UA_M } });
    const data = JSON.parse(r.text);
    const item = data?.data?.item || {};
    const images = (Array.isArray(item.imageList) ? item.imageList : []).map((x) => cleanUrl(typeof x === 'string' ? x : x.url)).filter(Boolean);
    const videoUrl = cleanUrl(item.video?.video || item.mainVideo);
    return out({
      platform: 'xianyu', type: videoUrl ? 'video' : 'image', title: item.title || '',
      description: item.desc || '', cover: images[0] || '', images,
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
      author: item.sellerInfo?.nickName || '',
    });
  },

  '微信公众号': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M } });
    if (!r.ok) throw new Error(`微信公众号页面请求失败（HTTP ${r.status}）`);
    const title = regexGroup(r.text, /var msg_title\s*=\s*['"]([^'"]+)['"]/) || regexGroup(r.text, /<h1[^>]*id="activity-name"[^>]*>([^<]+)</) || regexGroup(r.text, /<title>([^<]+)<\/title>/);
    const author = regexGroup(r.text, /var nickname\s*=\s*["']([^"']+)["']/) || regexGroup(r.text, /nick_name\s*:\s*["']([^"']+)["']/);
    const cover = regexGroup(r.text, /var msg_cdn_url\s*=\s*["']([^"']+)["']/) || regexGroup(r.text, /cdn_url\s*:\s*["']([^"']+)["']/);
    const avatar = regexGroup(r.text, /(?:round_head_img|ori_head_img_url)\s*:\s*["']([^"']+)["']/);
    const body = r.text.split('id="js_content"')[1] || r.text;
    const videoUrl = cleanUrl(htmlAttr(body, 'video', 'src') || regexGroup(body, /data-src=["']([^"']+\.mp4[^"']*)["']/));
    const images = [...body.matchAll(/<img[^>]*\bdata-src=["']([^"']+)["']/gi)].map((m) => cleanUrl(m[1]));
    return out({ platform: 'wechat_mp', type: videoUrl ? 'video' : (images.length ? 'image' : 'unknown'), title: stripHtml(title), description: '', cover: cleanUrl(cover || images[0]), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images, author, avatar });
  },

  '视频号': async (url) => {
    const id = regexGroup(url, /(?:sph|feedId=)\/?([A-Za-z0-9_-]+)/);
    if (!id) throw new Error('无法从视频号链接提取 ID');
    const data = await getJson('https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': UA_M, Referer: 'https://channels.weixin.qq.com/' },
      body: { objectId: id },
    });
    const feed = data?.feed || data?.data?.feed || {};
    const videoUrl = cleanUrl(feed.videoUrl || feed.url || pick(data, 'data.objectDesc.media.0.url'));
    return out({
      platform: 'wechat_channels', title: feed.title || feed.desc || '', description: feed.desc || '',
      cover: cleanUrl(feed.coverUrl || feed.thumbUrl), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
      author: feed.nickname || '',
    });
  },

  'QQ音乐': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC, Referer: 'https://y.qq.com/' } });
    const mid = regexGroup(url, /\/(?:mv|mvDetail|songDetail|song)\/([A-Za-z0-9]+)/) || regexGroup(r.text, /"vid"\s*:\s*"([A-Za-z0-9]+)"/);
    if (!mid) throw new Error('QQ音乐未找到作品 mid');
    const payload = { req: [{ module: 'video.VideoDataServer', method: 'get_video_info', param: { video_ids: [mid] } }] };
    const data = await getJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Referer: 'https://y.qq.com/' }, body: payload,
    });
    const info = data?.req?.[0]?.data?.items?.[0] || {};
    const videoUrl = cleanUrl(info.video_url || pick(info, 'video_urls.0.url'));
    return out({
      platform: 'qqmusic', title: info.title || '', cover: cleanUrl(info.pic || `https://y.qq.com/music/photo_new/T002R800x800M000${info.album_mid}.jpg`),
      videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], author: info.singer_name || '',
    });
  },

  '网易云音乐': async (url) => {
    const mvId = regexGroup(url, /[?&](?:mvid|mv|id)=(\d+)/) || regexGroup(url, /\/mv\/(\d+)/);
    if (mvId) {
      const data = await getJson('https://music.163.com/api/mv/detail', {
        method: 'POST', headers: { Referer: 'https://music.163.com/', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `id=${mvId}&csrf_token=`,
      });
      const info = data?.data || {};
      const videoUrl = cleanUrl(pick(info, 'brs.1080') || pick(info, 'brs.720') || pick(info, 'brs.480'));
      return out({
        platform: 'netease_music', title: info.name || '', description: info.desc || '',
        cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [],
        author: info.artists?.map((a) => a.name).join(' / ') || '', duration: info.duration || null,
      });
    }
    const songId = regexGroup(url, /[?&]id=(\d+)/);
    if (songId) {
      const data = await getJson('https://music.163.com/api/song/detail/', {
        method: 'POST', headers: { Referer: 'https://music.163.com/', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `ids=[${songId}]&csrf_token=`,
      });
      const song = data?.songs?.[0];
      if (song) return out({ platform: 'netease_music', type: 'audio', title: song.name || '', cover: cleanUrl(song.album?.picUrl), audioUrl: `https://music.163.com/song/media/outer/url?id=${songId}.mp3`, author: song.artists?.map((a) => a.name).join(' / ') || '' });
    }
    throw new Error('网易云音乐未找到可解析的 MV 或歌曲 ID');
  },

  '酷狗音乐': async (url) => {
    const id = regexGroup(url, /mv_([0-9a-f]{32})\.html/) || regexGroup(url, /\/share\/([a-zA-Z0-9_-]+)\.html/);
    if (!id) throw new Error('无法从酷狗链接提取 ID');
    const data = await getJson(`https://m3ws.kugou.com/api/v1/mv/infov2?hash=${encodeURIComponent(id)}`, { headers: { Referer: 'https://m.kugou.com/', 'User-Agent': UA_M } });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url || pick(info, 'video_url_list.0.url'));
    return out({ platform: 'kugou_music', title: info.name || info.songname || '', cover: cleanUrl(info.pic || info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], author: info.author || info.singername || '' });
  },

  '汽水音乐': async (url) => {
    const trackId = regexGroup(url, /[?&]track_id=(\d+)/);
    if (!trackId) throw new Error('无法从汽水音乐链接提取 track_id');
    const data = await getJson(`https://music.douyin.com/qishui/share/track?track_id=${trackId}`, { headers: { 'User-Agent': UA_M, Referer: 'https://music.douyin.com/' } });
    const info = data?.data || data?.track || {};
    return out({ platform: 'qsmusic', type: 'audio', title: info.title || info.name || '', cover: cleanUrl(info.cover || info.cover_url), audioUrl: cleanUrl(info.play_url || info.url), author: info.author || info.artist || '' });
  },

  '皮皮虾': async (url) => {
    const id = regexGroup(url, /(\d{15,})/) || regexGroup(url, /[?&]cell_id=(\d+)/);
    if (!id) throw new Error('无法从皮皮虾链接提取作品 ID');
    const data = await getJson(`https://api.pipix.com/bds/cell/cell_comment/?offset=0&cell_type=1&api_version=1&cell_id=${id}&ac=wifi&channel=huawei_1319_64&aid=1319&app_name=super`, { headers: { 'User-Agent': UA_M } });
    const cell = data?.data?.cell || {};
    const videoUrl = cleanUrl(cell.video?.url || pick(cell, 'video.cdn.0.url'));
    return out({ platform: 'pipixia', title: cell.text || '', cover: cleanUrl(cell.image?.url || cell.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images: (cell.images || []).map((x) => cleanUrl(x.url)), author: cell.user?.nickname || '' });
  },

  '皮皮搞笑': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M } });
    const id = regexGroup(r.text, /"id"\s*:\s*"?(\d{8,})"?/) || regexGroup(url, /(\d{8,})/);
    if (!id) throw new Error('皮皮搞笑未找到作品 ID');
    const data = await getJson('https://h5.pipigx.com/ppapi/share/fetch_content', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_M },
      body: { id, type: 'post' },
    });
    const item = data?.data?.post || data?.data || {};
    const videoUrl = cleanUrl(item.video?.url || item.video_url);
    const images = (Array.isArray(item.imgs) ? item.imgs : []).map((x) => cleanUrl(typeof x === 'string' ? `https://file.ippzone.com/img/view/id/${x}` : x.url));
    return out({ platform: 'pipigaoxiao', type: videoUrl ? 'video' : 'image', title: item.content || '', cover: images[0] || '', videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images });
  },

  '最右': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M } });
    const id = regexGroup(r.text, /"post_id"\s*:\s*"?(\d{8,})"?/) || regexGroup(url, /(\d{8,})/);
    if (!id) throw new Error('最右未找到帖子 ID');
    const data = await getJson('https://share.xiaochuankeji.cn/planck/share/post/detail_h5', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_M }, body: { post_id: id },
    });
    const item = data?.data || {};
    const videoUrl = cleanUrl(item.video?.url || item.video_url);
    return out({ platform: 'zuiyou', title: item.content || item.title || '', cover: cleanUrl(item.image?.url || item.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images: (item.images || []).map((x) => cleanUrl(x.url)) });
  },

  '新片场': async (url) => {
    const id = regexGroup(url, /(?:article\/|a)(\d+)/);
    if (!id) throw new Error('无法从新片场链接提取作品 ID');
    const r = await request(`https://www.xinpianchang.com/a${id}`, { headers: { 'User-Agent': UA_PC } });
    const appKey = regexGroup(r.text, /appKey\s*[:=]\s*["']([^"']+)["']/);
    const vid = regexGroup(r.text, /"vid"\s*:\s*["']([^"']+)["']/);
    if (!appKey || !vid) throw new Error('新片场未找到作品资源标识');
    const data = await getJson(`https://mod-api.xinpianchang.com/mod/api/v2/media/${vid}?appKey=${appKey}`, { headers: { Referer: 'https://www.xinpianchang.com/' } });
    const videoUrl = cleanUrl(pick(data, 'data.resource.progressive.0.url') || pick(data, 'data.resource.url'));
    return out({ platform: 'xinpianchang', title: regexGroup(r.text, /<title>([^<]+)<\/title>/), cover: cleanUrl(data?.data?.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '美拍': async (url) => {
    const id = regexGroup(url, /media\/(\d+)/);
    if (!id) throw new Error('无法从美拍链接提取作品 ID');
    const r = await request(`https://www.meipai.com/media/${id}`, { headers: { 'User-Agent': UA_M } });
    const data = extractJsonPattern(r.text, /window\.__INITIAL_STATE__\s*=/) || {};
    const video = data?.video || {};
    const videoUrl = cleanUrl(video.url || video.playUrl || htmlAttr(r.text, 'video', 'src'));
    return out({ platform: 'meipai', title: video.caption || regexGroup(r.text, /<title>([^<]+)<\/title>/), cover: cleanUrl(video.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], author: video.user?.screenName || '' });
  },

  '通义千问': async (url) => {
    const id = regexGroup(url, /\/share\/chat\/([a-zA-Z0-9_-]+)/);
    if (!id) throw new Error('无法从通义千问链接提取分享 ID');
    const data = await getJson(`https://chat2-api.qianwen.com/api/v1/share/info?pr=qwen&fr=mac&shareId=${encodeURIComponent(id)}`, { headers: { 'User-Agent': UA_PC } });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.videoUrl || info.video_url || pick(info, 'messages.0.content'));
    return out({ platform: 'qianwen', title: info.title || '', description: stripHtml(info.content || info.summary || ''), cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '夸克AI': async (url) => HANDLERS['通义千问'](url),

  '可灵AI': async (url) => {
    const id = regexGroup(url, /[?&]id=([a-zA-Z0-9_-]+)/) || regexGroup(url, /\/([a-zA-Z0-9]{16,})(?:\?|$)/);
    if (!id) throw new Error('无法从可灵AI链接提取作品 ID');
    const data = await getJson('https://klingai-share.kuaishou.com/app/creatives/query', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_PC, Referer: 'https://klingai-share.kuaishou.com/' },
      body: { id },
    });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url || pick(info, 'video_info.url'));
    return out({ platform: 'kling', title: info.title || info.prompt || '', cover: cleanUrl(info.cover || info.poster), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '即梦AI': async (url) => {
    const id = regexGroup(url, /[?&]item_id=([a-zA-Z0-9_-]+)/) || regexGroup(url, /\/([a-zA-Z0-9_-]{12,})(?:\?|$)/);
    if (!id) throw new Error('无法从即梦AI链接提取作品 ID');
    const data = await getJson('https://jimeng.jianying.com/mweb/v1/get_item_info', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_PC, Referer: 'https://jimeng.jianying.com/' },
      body: { item_id: id },
    });
    const item = data?.data?.item || data?.data || {};
    const videoUrl = cleanUrl(item.video_url || pick(item, 'video.url'));
    const images = (Array.isArray(item.image_urls) ? item.image_urls : []).map(cleanUrl);
    return out({ platform: 'jimeng', type: videoUrl ? 'video' : (images.length ? 'image' : 'video'), title: item.title || item.prompt || '', cover: cleanUrl(item.cover || images[0]), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images });
  },

  '小云雀AI': async (url) => {
    const id = regexGroup(url, /[?&](?:share_id|id)=([a-zA-Z0-9_-]+)/);
    if (!id) throw new Error('无法从小云雀AI链接提取分享 ID');
    const data = await getJson(`https://xiaoyunque.jianying.com/luckycat/cn/jianying/campaign/v1/pippit/share/landing_page?id=${encodeURIComponent(id)}`, { headers: { 'User-Agent': UA_PC } });
    const item = data?.data || {};
    const videoUrl = cleanUrl(item.video_url || pick(item, 'data.video_url'));
    return out({ platform: 'xiaoyunque', title: item.title || item.prompt || '', cover: cleanUrl(item.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '海螺AI': async (url) => {
    const id = regexGroup(url, /\/share\/ai-video\/([a-zA-Z0-9_-]+)/);
    if (!id) throw new Error('无法从海螺AI链接提取作品 ID');
    const r = await request(`https://hailuoai.com/share/ai-video/${id}`, { headers: { 'User-Agent': UA_PC } });
    const chunks = [...r.text.matchAll(/self\.__next_f\.push\(\[1,\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
    const videoUrl = cleanUrl(regexGroup(chunks.join(''), /"video_url"\s*:\s*"([^"]+)"/) || regexGroup(r.text, /"play_url"\s*:\s*"([^"]+)"/));
    return out({ platform: 'hailuo', title: regexGroup(r.text, /<title>([^<]+)<\/title>/), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '豆包': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC } });
    const id = regexGroup(url, /[?&](?:share_id|id)=([a-zA-Z0-9_-]+)/) || regexGroup(r.text, /"share_id"\s*:\s*"([a-zA-Z0-9_-]+)"/);
    if (!id) throw new Error('豆包未找到分享 ID');
    const data = await getJson('https://www.doubao.com/creativity/share/get_video_share_info', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_PC, Referer: 'https://www.doubao.com/' },
      body: { share_id: id },
    });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url || pick(info, 'video.url'));
    return out({ platform: 'doubao', title: info.title || '', cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '剪映': async (url) => {
    const id = regexGroup(url, /\/share\/(\d+)/);
    if (!id) throw new Error('无法从剪映/CapCut 链接提取作品 ID');
    const data = await getJson('https://www.capcut.cn/lv/v1/coordination/share_detail_query', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_PC, Referer: 'https://www.capcut.cn/' },
      body: { share_id: id },
    });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url || pick(info, 'material.video.url'));
    return out({ platform: 'jianying', title: info.title || '', cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '快影': async (url) => {
    const id = regexGroup(url, /[?&](?:id|templateId|template_id)=(\d+)/);
    if (!id) throw new Error('无法从快影链接提取模板 ID');
    const data = await getJson(`https://api.kmovie.gifshow.com/rest/n/kmovie/app/resource/getTemplateById?templateId=${id}`, { headers: { 'User-Agent': UA_M } });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url || pick(info, 'template.video_url'));
    return out({ platform: 'kwaiying', title: info.title || '', cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '松果时刻': async (url) => {
    const id = regexGroup(url, /[?&](?:id|item_id)=([a-zA-Z0-9_-]+)/);
    if (!id) throw new Error('无法从松果时刻链接提取 ID');
    const data = await getJson('https://m.pineconemoment.com/share/item/detail', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_M }, body: { id },
    });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url);
    return out({ platform: 'pinecone_moment', title: info.title || '', cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images: (info.images || []).map(cleanUrl) });
  },

  'Soul': async (url) => {
    const id = regexGroup(url, /[?&](?:post_id|id)=([a-zA-Z0-9_-]+)/);
    if (!id) throw new Error('无法从 Soul 链接提取帖子 ID');
    const data = await getJson('https://api-h5.soulapp.cn/html/v3/post/detail', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_M }, body: { post_id: id },
    });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url);
    return out({ platform: 'soul', title: info.content || '', cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], images: (info.images || []).map(cleanUrl) });
  },

  '腾讯元宝': async (url) => {
    const id = regexGroup(url, /[?&](?:share_id|id|token)=([a-zA-Z0-9_-]+)/);
    if (!id) throw new Error('无法从腾讯元宝链接提取分享 ID');
    const data = await getJson('https://yb.tencent.com/api/share/general_share_detail', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': UA_PC, Referer: 'https://yb.tencent.com/' }, body: { share_id: id },
    });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url);
    return out({ platform: 'yuanbao', title: info.title || '', description: info.content || '', cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '腾讯频道': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC } });
    const data = extractJsonPattern(r.text, /window\.__INITIAL_STATE__\s*=/) || {};
    const videoUrl = cleanUrl(pick(data, 'feed.videoUrl') || htmlAttr(r.text, 'video', 'src'));
    return out({ platform: 'tencent_channel', title: regexGroup(r.text, /｜([^｜]+)｜腾讯频道/) || regexGroup(r.text, /<title>([^<]+)<\/title>/), cover: cleanUrl(htmlAttr(r.text, 'meta', 'content')), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '央视': async (url) => {
    const pid = regexGroup(url, /[?&]pid=([a-zA-Z0-9_-]+)/) || regexGroup(url, /item_id=([a-zA-Z0-9_-]+)/);
    if (!pid) throw new Error('无法从央视链接提取 pid');
    const data = await getJson(`https://vdn.apps.cntv.cn/api/getHttpVideoInfo.do?pid=${encodeURIComponent(pid)}`, { headers: { Referer: 'https://tv.cctv.com/' } });
    const videoUrl = cleanUrl(data?.video?.chapters?.[0]?.url || data?.video?.url);
    return out({ platform: 'cctv', title: data?.title || '', cover: cleanUrl(data?.image), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '央视频': async (url) => {
    const vid = regexGroup(url, /[?&]vid=([a-zA-Z0-9_]+)/) || regexGroup(url, /article(?:id)?=([0-9a-zA-Z_]+)/);
    if (!vid) throw new Error('无法从央视频链接提取 vid');
    const data = await getJson(`https://playvv.yangshipin.cn/playvinfo?vid=${encodeURIComponent(vid)}`, { headers: { 'User-Agent': UA_M, Referer: 'https://m.yangshipin.cn/' } });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url || pick(info, 'videoInfo.url'));
    return out({ platform: 'yangshipin', title: info.title || '', cover: cleanUrl(info.cover || info.image), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '星绘AI': async (url) => {
    const id = regexGroup(url, /\/s\/([a-zA-Z0-9_-]+)/);
    if (!id) throw new Error('无法从星绘AI链接提取作品 ID');
    const data = await getJson(`https://www.butterflyai.cn/butterfly/community/v1/share/record/get?aid=564650&share_id=${encodeURIComponent(id)}`, { headers: { Referer: 'https://www.butterflyai.cn/', 'User-Agent': UA_PC } });
    const info = data?.data || {};
    const videoUrl = cleanUrl(info.video_url);
    return out({ platform: 'butterflyai', title: info.title || '', cover: cleanUrl(info.cover), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },

  '配音秀': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_PC } });
    const videoUrl = cleanUrl(regexGroup(r.text, /"play_url"\s*:\s*"([^"]+)"/) || htmlAttr(r.text, 'video', 'src'));
    return out({ platform: 'peiyinxiu', title: regexGroup(r.text, /<title>([^<]+)<\/title>/), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [], audioUrl: cleanUrl(regexGroup(r.text, /"audio_url"\s*:\s*"([^"]+)"/)) });
  },

  '番茄小说': async (url) => HANDLERS['红果短剧'](url),
  '红果漫剧': async (url) => HANDLERS['红果短剧'](url),
  '红果短剧': async (url) => {
    const r = await request(url, { headers: { 'User-Agent': UA_M, Referer: 'https://www.hongguoduanju.com/' } });
    const data = extractJsonPattern(r.text, /window\.__INITIAL_STATE__\s*=/) || {};
    const videoUrl = cleanUrl(pick(data, 'video.url') || pick(data, 'detail.video_url') || htmlAttr(r.text, 'video', 'src'));
    return out({ platform: 'fanqie', title: regexGroup(r.text, /<title>([^<]+)<\/title>/), cover: cleanUrl(pick(data, 'detail.cover')), videoUrl: videoUrl || null, videoList: videoUrl ? [videoUrl] : [] });
  },
};

/** 8 个内置引擎平台（由 media-engine.mjs 处理）对应的中文名 */
const BUILTIN_CN = new Set(['哔哩哔哩', '抖音', '今日头条', '小红书', '快手']);

export const LOCAL_EXT_PLATFORMS = UCMao_PLATFORMS
  .filter((p) => !BUILTIN_CN.has(p.name))
  .map((p) => ({ ...p, handler: Boolean(HANDLERS[p.name] || hasOfficialParser(p.name)) }));

/** 平台识别：优先官方 185 域名目录（含特殊路径/后缀规则），兜底社区样本目录 */
export function detectExtPlatform(text) {
  const url = extractUrl(text) || firstUrl(text);
  if (!url) return null;
  const officialName = getPlatform(url);
  const name = officialName || detectUCMaoPlatform(text);
  if (!name || BUILTIN_CN.has(name)) return null;
  return name;
}

/** 跟随短链重定向拿到真实落地页（仅支持平台域名） */
async function resolveShortUrl(url) {
  if (!isShortLink(url)) return url;
  let current = url;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(current, {
        method: 'GET', redirect: 'manual',
        headers: { 'User-Agent': UA_M, Accept: 'text/html,*/*' },
        signal: AbortSignal.timeout(8000),
      });
      const loc = res.headers.get('location');
      if (!loc) break;
      const next = new URL(loc, current).toString();
      if (/\/(login|404|captcha|verify|error|visitor)/.test(next)) break;
      current = next;
      if (getPlatform(current) && !isShortLink(current)) break;
    } catch { break; }
  }
  return current;
}

/** 官方解析结果 → ParseFlow 统一响应字段（兼容旧版 UI 及官方字段语义） */
function normalizeOfficialResult(platformName, r) {
  const images = [];
  const liveItems = [];
  for (const item of r.images || r.image_list || []) {
    if (typeof item === 'string' && item) images.push(cleanUrl(item));
    else if (item && typeof item === 'object') {
      const u = cleanUrl(item.url || item.image_url || '');
      if (u) images.push(u);
      if (item.live_photo_url) liveItems.push({ image: u, video: cleanUrl(item.live_photo_url) });
    }
  }
  let videoList = [...new Set((r.videoList || r.video_list || []).filter(Boolean).map(cleanUrl).filter(Boolean))];
  let videoUrl = r.videoUrl || r.video_url ? cleanUrl(r.videoUrl || r.video_url) : null;
  if (!videoUrl && videoList.length) videoUrl = videoList[0];
  if (videoUrl && !videoList.includes(videoUrl)) videoList.unshift(videoUrl);
  const authorObj = r.author && typeof r.author === 'object' ? r.author : null;
  const subtitles = Array.isArray(r.subtitles) ? r.subtitles : [];
  return {
    source: 'official-port',
    platform: r.platform || platformName,
    platformName,
    type: videoUrl ? 'video' : (images.length ? 'image' : (r.audioUrl || r.audio_url ? 'audio' : 'unknown')),
    title: r.title || '',
    description: r.desc || r.description || '',
    author: authorObj ? (authorObj.nickname || authorObj.name || '') : (r.author || ''),
    authorId: r.authorId || (authorObj ? String(authorObj.author_id || authorObj.authorId || '') : ''),
    avatar: r.avatar || (authorObj ? authorObj.avatar || '' : ''),
    publishTime: r.publishTime || '',
    cover: cleanUrl(r.cover || r.cover_url || images[0] || ''),
    videoUrl,
    videoList,
    audioUrl: cleanUrl(r.audioUrl || r.audio_url || ''),
    images,
    liveItems,
    subtitles,
    isPreview: r.isPreview || r.is_preview || false,
    fullDuration: r.fullDuration || r.full_duration || null,
    videoId: r.videoId || r.video_id || '',
    tags: [],
    stats: {},
  };
}

/** 本地解析扩展平台：优先官方迁移解析器，其次旧版轻量处理器 */
export async function parseExtPlatform(platformName, text) {
  const url = extractUrl(text) || firstUrl(text);
  if (!url) throw new Error(`未能从文本中提取 ${platformName} 链接`);
  const resolved = await resolveShortUrl(url);
  const finalUrl = extractVideoAddress(resolved) || resolved;

  let result = null;
  let officialErr = null;
  if (hasOfficialParser(platformName)) {
    try {
      result = normalizeOfficialResult(platformName, await parseOfficialPlatform(platformName, resolved));
    } catch (e) {
      officialErr = e;
      if (!HANDLERS[platformName]) throw e;
    }
  }
  if (!result || (!result.videoUrl && !result.images.length && !result.audioUrl)) {
    if (!hasOfficialParser(platformName) || result) {
      const handler = HANDLERS[platformName];
      if (!handler) throw new Error(`平台「${platformName}」暂未实现本地解析器`);
      const legacy = await handler(finalUrl);
      if (result) {
        // 官方解析失败细节与旧结果合并，避免丢失字段
        if (legacy.videoUrl || legacy.images?.length || legacy.audioUrl) result = normalizeOfficialResult(platformName, legacy);
      } else {
        result = normalizeOfficialResult(platformName, legacy);
      }
    }
  }
  if (!result || (!result.videoUrl && !result.images.length && !result.audioUrl)) {
    if (officialErr?.message) throw new Error(officialErr.message);
    throw new Error(`已连接 ${platformName}，但未取到可下载媒体（平台可能改版或需要登录 Cookie）`);
  }
  result.platformName = platformName;
  return result;
}
