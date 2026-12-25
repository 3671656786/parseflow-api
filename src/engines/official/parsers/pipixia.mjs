/** 皮皮虾解析器（移植自官方 pipixia_parser.py） */
import { Session, UA_PC, pickUA } from '../http.mjs';
import { cleanUrl } from '../html.mjs';

function extractItemFromHtml(html) {
  for (const m of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
    const st = m[1].trim();
    if (st.includes('%22ppxItemDetail%22') || st.includes('%22itemId%22') || st.includes('%7B%22')) {
      try {
        const payload = JSON.parse(decodeURIComponent(st));
        const item = payload?.ppxItemDetail?.item;
        if (item) return { item, title: payload?.seoTDK?.title || '' };
      } catch { /* next */ }
    } else if (st.includes('ppxItemDetail')) {
      try {
        const payload = JSON.parse(st);
        const item = payload?.ppxItemDetail?.item;
        if (item) return { item, title: payload?.seoTDK?.title || '' };
      } catch { /* next */ }
    }
  }
  return null;
}

function ogTitle(html) {
  const m = /<meta\s+property=["']og:title["']\s+content=["'](.*?)["']/i.exec(html || '');
  return m ? m[1].replace(/\s*-\s*皮皮虾\s*$/, '').trim() : '';
}

export async function parsePipixia(url) {
  const session = new Session();
  const headers = { 'User-Agent': pickUA(UA_PC), Referer: 'https://h5.pipix.com/' };
  let pageTitle = '', item = {};
  let location = url;
  try {
    const res = await session.get(url, { headers, redirect: 'manual', timeout: 10000 });
    if (res.text) {
      const found = extractItemFromHtml(res.text);
      if (found) {
        item = found.item;
        pageTitle = (found.title || '').replace(/\s*-\s*皮皮虾\s*$/, '').trim() || ogTitle(res.text);
      }
      if (!pageTitle) pageTitle = ogTitle(res.text);
    }
    const loc = res.headers.get('location');
    if (loc) location = new URL(loc, url).toString();
    else if (res.url) location = res.url;
  } catch { /* fall through to API */ }

  if (!Object.keys(item).length) {
    const videoId = location.split('?')[0].split('/').pop();
    if (!/^\d+$/.test(videoId)) throw new Error('无法从皮皮虾链接提取作品 ID');
    try {
      const apiUrl = `https://api.pipix.com/bds/cell/cell_comment/?offset=0&cell_type=1&api_version=1&cell_id=${videoId}&ac=wifi&channel=huawei_1319_64&aid=1319&app_name=super`;
      const r = await session.get(apiUrl, { headers, timeout: 10000 });
      const j = r.jsonSafe() || {};
      const comment = j?.data?.cell_comments?.[0]?.comment_info?.item;
      if (comment) item = comment;
      if (!pageTitle) {
        const pr = await session.get(location, { headers, timeout: 10000 }).catch(() => null);
        if (pr) pageTitle = ogTitle(pr.text);
      }
    } catch { /* ignore */ }
  }
  if (!Object.keys(item).length) throw new Error('皮皮虾未找到作品数据（可能需要登录 Cookie）');

  let videoUrl = '';
  const video = item.video;
  if (video && typeof video === 'object') {
    for (const k of ['video_download', 'video_high', 'video_fallback', 'video_mid', 'video_low']) {
      const v = video[k];
      if (v && Array.isArray(v.url_list) && v.url_list[0]?.url) { videoUrl = v.url_list[0].url; break; }
    }
  }
  const images = [];
  if (item.note?.multi_image && Array.isArray(item.note.multi_image)) {
    for (const img of item.note.multi_image) if (img?.url_list?.[0]?.url) images.push(img.url_list[0].url);
  }
  let cover = '';
  if (item.cover?.url_list?.[0]?.url) cover = item.cover.url_list[0].url;
  else if (video?.cover_image?.url_list?.[0]?.url) cover = video.cover_image.url_list[0].url;
  const author = item.author || {};
  const avatarList = author.avatar?.download_list || author.avatar?.url_list || [];
  const avatar = avatarList[0] ? (avatarList[0].url || String(avatarList[0])) : '';
  return {
    platform: '皮皮虾', title: pageTitle || '', desc: item.content || '',
    videoUrl: cleanUrl(videoUrl) || null, videoList: videoUrl ? [cleanUrl(videoUrl)] : [],
    cover: cleanUrl(cover || images[0] || ''),
    author: author.name || '', authorId: String(author.id || author.id_str || ''),
    avatar: cleanUrl(avatar), images: images.map(cleanUrl), audioUrl: '', subtitles: [],
  };
}
