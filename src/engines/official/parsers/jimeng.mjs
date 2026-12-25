/** 即梦AI 分享解析器（移植自官方 jimeng_parser.py） */
import { Session, getPlatformCookie } from '../http.mjs';
import { cleanUrl } from '../html.mjs';

const API_URL = 'https://jimeng.jianying.com/mweb/v1/get_item_info';
const CAMPAIGN_API_URL = 'https://jimeng.jianying.com/luckycat/cn/jianying/campaign/v1/dreamina/share/landing_page';
const COMPETITION_PREVIEW_API = 'https://jimeng.jianying.com/competition/v1/preview_video';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36';

function sanitizeVideoUrl(url) {
  if (!url || typeof url !== 'string') return url;
  let u = url.replace(/&lr=[^&]+/g, '').replace(/\?lr=[^&]+&/g, '?').replace(/\?lr=[^&]+$/g, '');
  u = u.replace(/cd=0(%7C|\|)0(%7C|\|)1(%7C|\|)(\d+)/g, 'cd=0$10$20$3$4');
  return u;
}

function bestTranscoded(transcoded) {
  if (!transcoded || typeof transcoded !== 'object') return null;
  let best = null, bestScore = -1;
  for (const item of Object.values(transcoded)) {
    if (!item || typeof item !== 'object' || !item.video_url) continue;
    const score = Number(item.width || 0) * Number(item.height || 0) + Number(item.br || item.bitrate || 0) / 1e9;
    if (score > bestScore) { bestScore = score; best = item.video_url; }
  }
  return best;
}

function unique(arr) { return [...new Set(arr.filter(Boolean))]; }

function extractItemId(url) {
  try {
    const p = new URL(url);
    for (const k of ['published_item_id', 'item_id', 'id', 'work_id', 'feed_id', 'projectId']) {
      const v = p.searchParams.get(k);
      if (v && /^\d+$/.test(v)) return v;
    }
    const parts = p.pathname.split('/').filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) if (/^\d{10,}$/.test(parts[i])) return parts[i];
  } catch { /* ignore */ }
  return null;
}

function extractItemIdFromHtml(html) {
  const patterns = [
    /["']published_item_id["']\s*:\s*["']?(\d{10,25})/,
    /["']item_id["']\s*:\s*["']?(\d{10,25})/,
    /["']itemId["']\s*:\s*["']?(\d{10,25})/,
    /["']work_id["']\s*:\s*["']?(\d{10,25})/,
    /["']feed_id["']\s*:\s*["']?(\d{10,25})/,
    /["']id["']\s*:\s*["']?(\d{15,25})/,
  ];
  for (const re of patterns) { const m = re.exec(html || ''); if (m) return m[1]; }
  return null;
}

function coverFromMap(map) {
  if (!map || typeof map !== 'object') return '';
  for (const q of ['4096', '2400', '1080', '720', '480', '360', 'original']) if (map[q]) return map[q];
  return Object.values(map).find(Boolean) || '';
}

function formatData(detail) {
  const common = detail.common_attr || {};
  const author = detail.author || {};
  const video = detail.video || {};
  const originVideo = video.origin_video || {};
  const transcoded = video.transcoded_video || {};
  let primary = transcoded.origin?.video_url || originVideo.video_url || bestTranscoded(transcoded) || null;
  primary = sanitizeVideoUrl(primary) || null;
  const videoList = [];
  if (primary) videoList.push(primary);
  for (const item of Object.values(transcoded)) {
    if (item && typeof item === 'object' && item.video_url) {
      const u = sanitizeVideoUrl(item.video_url);
      if (u && !videoList.includes(u)) videoList.push(u);
    }
  }
  let cover = coverFromMap(common.cover_url_map) || common.cover_url || video.cover_url || '';
  let images = [];
  const rawImages = detail.image_infos || detail.image_list || detail.images || [];
  if (Array.isArray(rawImages)) {
    for (const img of rawImages) {
      if (typeof img === 'string' && img.startsWith('http')) images.push(img);
      else if (img && typeof img === 'object') {
        const map = img.image_url_map || img.cover_url_map || {};
        let u = '';
        if (map && typeof map === 'object') {
          for (const q of ['original', '4096', '2400', '1080', '720']) if (map[q]) { u = map[q]; break; }
          if (!u) u = Object.values(map).find(Boolean) || '';
        }
        u = u || img.image_url || img.url || img.origin_url || img.main_url || '';
        if (u) images.push(u);
      }
    }
  }
  images = unique(images);
  if (!primary && !images.length && cover) images = [cover];
  const aid = author.uid || author.sec_uid || '';
  return {
    title: common.title || '',
    desc: common.description || '',
    videoUrl: primary,
    videoList,
    cover,
    author: author.name || '',
    authorId: aid ? String(aid) : '',
    avatar: author.avatar_url || '',
    images,
  };
}

function textOf(v) {
  if (!v) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') return v.text || v.content || v.message || v.desc || v.description || '';
  return '';
}

function formatCampaign(data) {
  const pageInfo = data.page_info || {};
  const creation = pageInfo.creation || {};
  const meta = creation.metadata || {};
  const list = Array.isArray(pageInfo.creation_list) ? pageInfo.creation_list : [];
  const user = pageInfo.user_info || creation.author || creation?.creator_info?.creator || pageInfo.share_user || {};
  const candidates = [];
  const pushVideo = (u) => {
    if (typeof u !== 'string' || !u.startsWith('http')) return;
    const cl = sanitizeVideoUrl(u);
    if (cl && !candidates.includes(cl)) candidates.push(cl);
  };
  const di = meta.download_info && typeof meta.download_info === 'object' ? meta.download_info : {};
  pushVideo(di.watermark_ending_url);
  pushVideo(meta.video_url || creation.video_url);
  pushVideo(di.url);
  for (const item of list) {
    const m = item?.metadata || {};
    const d = m.download_info && typeof m.download_info === 'object' ? m.download_info : {};
    pushVideo(m.video_url || item?.video_url);
    pushVideo(d.watermark_ending_url);
    pushVideo(d.url);
  }
  const primary = candidates[0] || null;
  const cover = meta.cover_url || creation.cover_url || list[0]?.metadata?.cover_url || pageInfo.cover_url || '';
  const images = [];
  for (const c of [creation, ...list]) {
    const raw = c?.image_list || c?.metadata?.image_list || c?.images || [];
    if (!Array.isArray(raw)) continue;
    for (const img of raw) {
      if (typeof img === 'string' && img.startsWith('http')) images.push(img);
      else if (img && typeof img === 'object') {
        const u = img.image_url || img.url || img.origin_url;
        if (u) images.push(u);
      }
    }
  }
  const uniqImages = unique(images);
  if (!primary && !uniqImages.length && cover) uniqImages.push(cover);
  const aid = user.uid || user.sec_uid || user.author_id || user.user_id || '';
  const title = meta.title || creation.prompt || textOf(creation.description) || textOf(list[0]?.description) || pageInfo.title || '';
  const desc = meta.description || creation.desc || textOf(creation.description) || textOf(list[0]?.description) || pageInfo.desc || '';
  return {
    title,
    desc,
    videoUrl: sanitizeVideoUrl(primary) || null,
    videoList: candidates,
    cover,
    author: user.name || user.nickname || user.user_name || '',
    authorId: aid ? String(aid) : '',
    avatar: user.avatar_url || user.avatar || user.user_avatar || '',
    images: uniqImages,
  };
}

export async function parseJimeng(url) {
  const session = new Session();
  const cookie = getPlatformCookie('jimeng');
  const headers = { Accept: 'application/json, text/plain, */*', 'Content-Type': 'application/json', 'User-Agent': UA };
  if (cookie) { headers.Cookie = cookie; headers.appid = '581595'; headers['device-platform'] = 'web'; }
  const data = { platform: '即梦AI', title: '', desc: '', videoUrl: null, videoList: [], cover: '', author: '', authorId: '', avatar: '', images: [], audioUrl: '', subtitles: [] };
  let targetUrl = url;
  let itemId = extractItemId(targetUrl);
  if (!itemId || targetUrl.includes('/s/')) {
    try {
      const r = await session.get(targetUrl, { headers: { 'User-Agent': UA }, timeout: 15000 });
      targetUrl = r.url || targetUrl;
      if (!itemId) itemId = extractItemId(targetUrl) || extractItemIdFromHtml(r.text);
    } catch { /* ignore */ }
  }
  const tryCampaign = async () => {
    try {
      const p = new URL(targetUrl);
      const queryParams = Object.fromEntries(p.searchParams.entries());
      const secUid = queryParams.share_sec_uid || queryParams.author_id;
      const payload = { query_params: queryParams };
      if (itemId) payload.item_id = String(itemId);
      if (secUid) payload.sec_uid = String(secUid);
      const h = { ...headers, appid: '581595' };
      let res = await session.post(CAMPAIGN_API_URL, { headers: h, json: payload, timeout: 30000 });
      let j = res.jsonSafe();
      if ((j?.err_no !== 0 || !j?.data) && payload.item_id) {
        delete payload.item_id;
        res = await session.post(CAMPAIGN_API_URL, { headers: h, json: payload, timeout: 30000 });
        j = res.jsonSafe();
      }
      if (j?.err_no === 0 && j?.data) {
        const f = formatCampaign(j.data);
        if (f.videoUrl || f.images.length) { Object.assign(data, f); return true; }
      }
    } catch { /* ignore */ }
    return false;
  };
  if (itemId) {
    try {
      const res = await session.post(API_URL, { headers, json: { published_item_id: itemId }, timeout: 30000 });
      const payload = res.jsonSafe() || {};
      if (String(payload.ret) === '0') {
        Object.assign(data, formatData(payload.data || {}));
        if (!data.videoUrl && /reflux|mproject|share_token/.test(targetUrl)) {
          const base = { ...data };
          if (await tryCampaign()) {
            data.title = base.title || data.title;
            data.desc = base.desc || data.desc;
            data.author = base.author || data.author;
            data.authorId = base.authorId || data.authorId;
            data.avatar = base.avatar || data.avatar;
            if (base.images.length > (data.images || []).length && !data.videoUrl) data.images = base.images;
          }
        }
        data.cover = cleanUrl(data.cover);
        data.images = (data.images || []).map(cleanUrl);
        return data;
      }
      const errmsg = String(payload.errmsg || '');
      if (/itemId not exist/i.test(errmsg) || ['2032', '1000'].includes(String(payload.ret))) {
        if (await tryCampaign()) { data.cover = cleanUrl(data.cover); return data; }
      }
    } catch { /* ignore */ }
  }
  if (/reflux|mproject|share_token/.test(targetUrl)) await tryCampaign();
  data.cover = cleanUrl(data.cover || '');
  data.images = (data.images || []).map(cleanUrl);
  return data;
}
