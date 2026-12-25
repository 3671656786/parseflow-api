/** 最右解析器（移植自官方 zuiyou_parser.py） */
import { Session, UA_PC, pickUA } from '../http.mjs';
import { cleanUrl } from '../html.mjs';

const LIVE_PHOTO_MAX = 5;

function extractImageUrl(node) {
  if (!node || typeof node !== 'object') return '';
  const urls = node.urls;
  if (urls && typeof urls === 'object') {
    for (const k of ['origin', 'origin_webp', '540', '540_webp', '360', '360_webp']) {
      const arr = urls[k]?.urls;
      if (Array.isArray(arr) && arr.length) return arr[0];
    }
  }
  return node.url || '';
}

export async function parseZuiyou(url) {
  const session = new Session();
  const headers = { 'Content-Type': 'application/json', 'User-Agent': pickUA(UA_PC), Referer: 'https://share.xiaochuankeji.cn/' };
  let pid;
  try { pid = new URL(url).searchParams.get('pid'); } catch { pid = null; }
  if (!pid || !/^\d+$/.test(pid)) throw new Error('无法从最右链接提取 pid');
  const res = await session.post('https://share.xiaochuankeji.cn/planck/share/post/detail_h5', {
    headers, json: { h_av: '5.2.13.011', pid: Number(pid) }, timeout: 10000,
  });
  const post = res.jsonSafe()?.data?.post || {};
  if (!Object.keys(post).length) throw new Error('最右未返回作品数据');

  const videos = post.videos && typeof post.videos === 'object' ? post.videos : {};
  const isLive = (v) => v && typeof v === 'object' && typeof v.dur === 'number' && v.dur <= LIVE_PHOTO_MAX;
  const imgs = post.imgs || [];

  let videoUrl = '';
  const keys = [...(imgs[0]?.id != null ? [String(imgs[0].id)] : []), ...Object.keys(videos)];
  for (const k of keys) {
    const v = videos[k];
    if (v && typeof v === 'object' && v.url && !isLive(v)) { videoUrl = v.url; break; }
  }
  const images = [];
  for (const img of imgs) {
    const v = videos[String(img.id)];
    if (!v) { const u = extractImageUrl(img); if (u) images.push(u); continue; }
    if (isLive(v) && v.url) {
      const cover = extractImageUrl(img);
      if (cover) images.push({ url: cover, live_photo_url: v.url });
    }
  }
  const cover = post.cover || (imgs.length ? extractImageUrl(imgs[0]) : '');
  const member = post.member || {};
  const avatars = member.avatar_urls?.origin?.urls || [];
  return {
    platform: '最右', title: '', desc: post.content || '',
    videoUrl: cleanUrl(videoUrl) || null, videoList: videoUrl ? [cleanUrl(videoUrl)] : [],
    cover: cleanUrl(cover || ''),
    author: member.name || '', authorId: member.id != null ? String(member.id) : '',
    avatar: cleanUrl(avatars[0] || ''), images, audioUrl: '', subtitles: [],
  };
}
