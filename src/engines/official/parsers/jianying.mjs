/** 剪映 / CapCut 分享解析器（移植自官方 jianying_parser.py） */
import { createHash } from 'node:crypto';
import { Session } from '../http.mjs';
import { cleanUrl } from '../html.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DETAIL_API = 'https://lv-api.ulikecam.com/lv/v1/web/replicate/multi_get_templates';
const CAPCUT_CLUSTER_API = 'https://www.capcut.cn/lv/v1/coordination/cluster_list';
const CAPCUT_DETAIL_API = 'https://www.capcut.cn/lv/v1/coordination/share_detail_query';

function extractParams(url) {
  let p;
  try { p = new URL(url); } catch { return ['jianying_template', '', 0]; }
  if (p.hostname.includes('capcut') || p.pathname.includes('/share/')) {
    const m = /\/share\/(\d+)/.exec(p.pathname);
    return ['capcut', m ? m[1] : '', 0];
  }
  const tid = p.searchParams.get('template_id') || '';
  const it = Number(p.searchParams.get('item_type') || '0') || 0;
  return ['jianying_template', tid, it];
}

async function resolveUnwatermarked(session, previewUrl) {
  if (!previewUrl) return previewUrl;
  try {
    const res = await fetch(previewUrl, {
      headers: { Range: 'bytes=0-131072', 'User-Agent': UA },
      signal: AbortSignal.timeout(6000),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const m = /vid:(v[0-9a-zA-Z]+)/.exec(buf.toString('latin1'));
    if (!m) return previewUrl;
    const ies = `https://www.iesdouyin.com/aweme/v1/play/?video_id=${m[1]}&ratio=default&line=0&is_play_url=1&watermark=0&source=PackSourceEnum_PUBLISH`;
    const head = await fetch(ies, { method: 'GET', redirect: 'manual', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) });
    const loc = head.headers.get('location');
    return loc || ies;
  } catch { return previewUrl; }
}

export async function parseJianying(url) {
  const session = new Session();
  const [shareType, targetId, itemType] = extractParams(url);
  const data = { platform: '剪映', title: '', desc: '', videoUrl: null, videoList: [], cover: '', author: '', authorId: '', avatar: '', images: [], audioUrl: '', subtitles: [] };
  if (!targetId) throw new Error('无法从剪映/CapCut 链接提取作品 ID');
  if (shareType === 'capcut') {
    const ts = Math.floor(Date.now() / 1000);
    const signFor = (path) => createHash('md5').update(`9e2c|${path.slice(-7)}|7||${ts}||11ac`).digest('hex').toLowerCase();
    const baseHeaders = { 'pf': '7', 'sign-ver': '1', 'User-Agent': UA, 'Content-Type': 'application/json', Origin: 'https://www.capcut.cn', Referer: url };
    let innerId = targetId;
    try {
      const r1 = await session.post(CAPCUT_CLUSTER_API, {
        headers: { ...baseHeaders, sign: signFor('/lv/v1/coordination/cluster_list'), 'device-time': String(ts) },
        json: { share_id: targetId, password: '' }, timeout: 12000,
      });
      const d1 = r1.jsonSafe()?.data || {};
      const first = d1?.share_info_list?.[0];
      if (first?.share_id) innerId = first.share_id;
    } catch { /* ignore */ }
    const r2 = await session.post(CAPCUT_DETAIL_API, {
      headers: { ...baseHeaders, sign: signFor('/lv/v1/coordination/share_detail_query'), 'device-time': String(ts) },
      json: { share_id: innerId }, timeout: 12000,
    });
    const d2 = r2.jsonSafe()?.data || {};
    if (!d2 || !Object.keys(d2).length) throw new Error('CapCut 未返回分享详情');
    const pickMain = (obj) => obj?.player_720p?.main_url || obj?.player_480p?.main_url || obj?.player_360p?.main_url || '';
    const urlVideo = pickMain(d2.normal_video || {}) || pickMain(d2.video || {});
    const cov = d2.cover_image || {};
    data.videoUrl = cleanUrl(urlVideo) || null;
    data.videoList = data.videoUrl ? [data.videoUrl] : [];
    data.title = d2.file_name || d2.share_name || 'CapCut视频';
    data.cover = cleanUrl(cov.preview_1080p_url || cov.preview_720p_url || cov.preview_360p_url || '');
    data.author = d2.uploader_name || '';
    data.authorId = d2.uploader_id != null ? String(d2.uploader_id) : '';
    const dur = Number(d2.duration || 0);
    if (Number.isFinite(dur) && dur > 0) data.duration = Math.round(dur / 1000);
    return data;
  }
  // 剪映移动端模板
  const ts = Math.floor(Date.now() / 1000);
  const sign = createHash('md5').update(`9e2c|mplates|0||${ts}||11ac`).digest('hex');
  const res = await session.post(DETAIL_API, {
    headers: { sign, pf: '0', 'sign-ver': '1', 'device-time': String(ts), 'User-Agent': UA, 'Content-Type': 'application/json', Origin: 'https://lv.ulikecam.com', Referer: 'https://lv.ulikecam.com/' },
    json: { sdk_version: '100.0.0', id: [targetId], scene: 'share', item_type: itemType }, timeout: 15000,
  });
  const tpl = res.jsonSafe()?.data?.templates?.[0];
  if (!tpl) throw new Error('剪映未返回模板数据');
  let videoUrl = tpl.video_url || '';
  if (videoUrl) videoUrl = await resolveUnwatermarked(session, videoUrl);
  const author = tpl.author || {};
  const aweme = author.aweme_info || {};
  data.title = tpl.title || tpl.short_title || '剪映模板';
  data.desc = author.description || '';
  data.videoUrl = cleanUrl(videoUrl) || null;
  data.videoList = data.videoUrl ? [data.videoUrl] : [];
  data.cover = cleanUrl(tpl.cover_url || tpl.cover || '');
  data.author = author.name || author.nickname || aweme.name || '';
  data.authorId = String(author.uid || author.id || aweme.uid || '');
  data.avatar = author.avatar || author.avatar_url || aweme.avatar_url || '';
  data.audioUrl = cleanUrl(tpl.music_info?.play_url || '');
  data.images = (tpl.images || []).map(cleanUrl).filter(Boolean);
  return data;
}
