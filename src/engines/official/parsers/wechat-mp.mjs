/** 微信公众号文章解析器（移植自官方 wechat_mp_parser.py） */
import { Session } from '../http.mjs';
import { unescapeHtml, stripTags, cleanUrl } from '../html.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function metaContent(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)["']`, 'i');
  const re2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${prop}["']`, 'i');
  const m = re.exec(html) || re2.exec(html);
  return m ? unescapeHtml(m[1]) : '';
}

export async function parseWechatMp(url) {
  const session = new Session();
  const res = await session.get(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, timeout: 12000 });
  const html = res.text || '';
  if (html.includes('环境异常') && (html.includes('secitptpage/verify') || html.includes('完成验证后即可继续访问'))) {
    throw new Error('微信公众号访问触发安全验证，请稍后重试');
  }
  if (/该内容已被发布者删除|此内容因违规无法查看|此内容已被发布者删除|该内容因违规无法查看/.test(html)) {
    throw new Error('该公众号文章已被作者删除或违规下架');
  }
  const data = { platform: '微信公众号', title: '', desc: '', videoUrl: null, videoList: [], cover: '', author: '', authorId: '', avatar: '', images: [], audioUrl: '', subtitles: [] };

  // 标题
  let m = /(?:var msg_title\s*=\s*|msg_title\s*:\s*|title\s*:\s*(?:xml\s*\?\s*getXmlValue\([^)]*\)\s*:\s*)?)['"](.*?)['"]/.exec(html);
  data.title = m ? unescapeHtml(m[1].replace(/\\x26amp;/g, '&').replace(/&amp;/g, '&')) : '';
  if (!data.title) data.title = metaContent(html, 'og:title');
  if (!data.title) {
    const hm = /<h1[^>]*id=["']activity-name["'][^>]*>([\s\S]*?)<\/h1>/i.exec(html);
    data.title = hm ? stripTags(hm[1]) : '微信公众号文章';
  }
  // 作者
  m = /(?:var nickname\s*=\s*|nick_name\s*:\s*)['"](.*?)['"]/.exec(html);
  data.author = m ? unescapeHtml(m[1]) : '';
  if (!data.author) data.author = metaContent(html, 'og:article:author') || metaContent(html, 'author');
  if (!data.author) {
    const am = /<a[^>]*id=["']js_name["'][^>]*>([\s\S]*?)<\/a>/i.exec(html);
    data.author = am ? stripTags(am[1]) : '';
  }
  m = /(?:var user_name\s*=\s*|user_name\s*:\s*)['"](.*?)['"]/.exec(html);
  data.authorId = m ? m[1] : '';
  m = /(?:round_head_img|ori_head_img_url)\s*:\s*['"](.*?)['"]/.exec(html);
  data.avatar = m ? m[1].replace(/\\x26amp;/g, '&').replace(/&amp;/g, '&') : '';

  // 封面
  m = /(?:var msg_cdn_url\s*=\s*|cdn_url\s*:\s*)['"](.*?)['"]/.exec(html);
  data.cover = m ? m[1].replace(/\\x26amp;/g, '&').replace(/&amp;/g, '&') : metaContent(html, 'og:image');

  // 正文图集与描述
  const contentMatch = /<div[^>]*id=["']js_content["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  const contentHtml = contentMatch ? contentMatch[1] : html;
  data.desc = stripTags(contentHtml.replace(/<script[\s\S]*?<\/script>/gi, ''));
  const images = [];
  for (const im of contentHtml.matchAll(/<img[^>]+>/gi)) {
    const srcM = /(?:data-src|src)=["']([^"']+)["']/i.exec(im[0]);
    let src = srcM ? unescapeHtml(srcM[1]) : '';
    if (src.startsWith('http') && src.includes('qpic.cn')) {
      src = src.replace(/\/(?:640|300|0)\?/, '/0?');
      if (!images.includes(src)) images.push(src);
    }
  }
  if (!images.length && data.cover) images.push(data.cover);
  data.images = images;

  // 音频
  const voice = /<mpvoice[^>]+voice_encode_fileid=["']([^"']+)["']/i.exec(html);
  if (voice) data.audioUrl = `https://res.wx.qq.com/voice/getvoice?mediaid=${voice[1]}`;

  // 视频：优先按 mpvideo.qpic.cn 的 url 分组并选最优画质
  const groups = new Map();
  const blockRe = /\{[^{}]*?url\s*:\s*['"`](https?:\/\/mpvideo\.qpic\.cn\/[^'"`]+)['"`][^{}]*?\}/g;
  for (const bm of html.matchAll(blockRe)) {
    const bText = bm[0];
    const rawUrl = bm[1].replace(/\\x26amp;/g, '&').replace(/&amp;/g, '&');
    const w = Number((/width\s*:\s*['"`]?(\d+)/.exec(bText) || [0, 0])[1]) || 0;
    const h = Number((/height\s*:\s*['"`]?(\d+)/.exec(bText) || [0, 0])[1]) || 0;
    const size = Number((/filesize\s*:\s*['"`]?(\d+)/.exec(bText) || [0, 0])[1]) || 0;
    const quality = Number((/video_quality_level\s*:\s*['"`]?(\d+)/.exec(bText) || [0, 0])[1]) || 0;
    const f = /mpvideo\.qpic\.cn\/([a-zA-Z0-9_-]+)\.f\d+/.exec(rawUrl);
    const key = f ? f[1] : ((/mpvideo\.qpic\.cn\/([a-zA-Z0-9_-]+)/.exec(rawUrl) || [0, rawUrl.split('?')[0]])[1]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ url: rawUrl, width: w, height: h, filesize: size, quality });
  }
  const bestOf = (items) => items.sort((a, b) => (b.quality - a.quality) || ((b.width * b.height) - (a.width * a.height)) || (b.filesize - a.filesize))[0];
  const videos = [];
  if (html.includes('video_page_info') && !html.includes('video_page_infos') && !html.includes('videoPageInfos')) {
    const all = [...groups.values()].flat();
    if (all.length) videos.push(bestOf(all).url);
  } else if (groups.size) {
    for (const items of groups.values()) { const b = bestOf(items); if (b && !videos.includes(b.url)) videos.push(b.url); }
  } else {
    const seen = new Set();
    for (const dm of html.matchAll(/https?:\/\/mpvideo\.qpic\.cn\/[^\s'"`]+/g)) {
      const u = dm[0].replace(/\\x26amp;/g, '&').replace(/&amp;/g, '&');
      const km = /mpvideo\.qpic\.cn\/([a-zA-Z0-9_-]+)/.exec(u);
      const key = km ? km[1] : u.split('?')[0];
      if (!seen.has(key)) { seen.add(key); videos.push(u); }
    }
  }
  data.videoList = videos;
  data.videoUrl = cleanUrl(videos[0] || '') || null;
  data.cover = cleanUrl(data.cover);
  if (!data.videoUrl && !data.images.length && !data.audioUrl) throw new Error('微信公众号文章未找到可下载媒体');
  return data;
}
