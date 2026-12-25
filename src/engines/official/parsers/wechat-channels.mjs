/** 视频号解析器（移植自官方 wechat_channels_parser.py） */
import { randomBytes } from 'node:crypto';
import { Session, getPlatformCookie } from '../http.mjs';
import { cleanUrl } from '../html.mjs';

const FEED_INFO_API = 'https://channels.weixin.qq.com/finder-preview/api/feed/get_feed_info';
const FEED_PAGE = 'https://channels.weixin.qq.com/finder-preview/pages/feed';
const SPH_PAGE = 'https://channels.weixin.qq.com/finder-preview/pages/sph';
const YUANBAO_API = 'https://yuanbao.tencent.com/api/weixin/get_parse_result';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';

function normalizeFeed(result) {
  const data = result.data || {};
  const feed = data.feedInfo || {};
  const author = data.authorInfo || {};
  const videoUrl = feed.videoUrl || feed.h264VideoInfo?.videoUrl || feed.h265VideoInfo?.videoUrl || null;
  const images = (feed.picInfo || []).filter((x) => x && typeof x === 'object' && x.url).map((x) => x.url);
  return {
    platform: '视频号',
    title: feed.title || '',
    desc: feed.description || '',
    videoUrl: cleanUrl(videoUrl || '') || null,
    videoList: videoUrl ? [cleanUrl(videoUrl)] : [],
    cover: cleanUrl(feed.coverUrl || ''),
    author: author.nickname || '',
    authorId: author.id ? String(author.id) : '',
    avatar: author.headImgUrl || '',
    images: images.map(cleanUrl),
    audioUrl: cleanUrl(feed.bgmInfo?.bgmUrl || ''),
    subtitles: [],
  };
}

export async function parseWeChatChannels(url) {
  const session = new Session();
  let shortUri = '';
  try {
    const um = /(?:^|\/)sph\/([A-Za-z0-9]+)/.exec(new URL(url).pathname);
    if (um) shortUri = um[1];
    if (!shortUri) {
      const id = new URL(url).searchParams.get('id');
      if (id) shortUri = id;
    }
  } catch { /* ignore */ }
  if (!shortUri) {
    const r = await session.get(url, { headers: { 'User-Agent': UA }, timeout: 15000 });
    try { shortUri = new URL(r.url).searchParams.get('id') || ''; } catch { /* ignore */ }
  }
  if (!shortUri) throw new Error('链接不是可识别的视频号分享链接');

  const feedInfo = async (payload, referer, pageUrl) => {
    const rid = randomBytes(4).toString('hex');
    const res = await session.post(`${FEED_INFO_API}?_rid=${rid}&_pageUrl=${encodeURIComponent(pageUrl)}`, {
      headers: {
        Accept: 'application/json, text/plain, */*', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Content-Type': 'application/json', Origin: 'https://channels.weixin.qq.com', Referer: referer, 'User-Agent': UA,
      },
      json: payload, timeout: 20000,
    });
    const j = res.jsonSafe() || {};
    if (j.errCode !== 0 && j.errCode !== undefined && j.errCode !== null) throw new Error(j.errMsg || '视频号接口返回错误');
    return j;
  };

  // 优先元宝登录态兜底
  const cookie = getPlatformCookie('yuanbao');
  if (cookie) {
    try {
      const res = await session.post(YUANBAO_API, {
        headers: {
          Accept: 'application/json, text/plain, */*', 'Content-Type': 'application/json',
          Origin: 'https://yuanbao.tencent.com', Referer: 'https://yuanbao.tencent.com/chat',
          'User-Agent': UA, Cookie: cookie, 'x-source': 'web',
        },
        json: { type: 'video_channel_url', url, scene: 1 }, timeout: 20000,
      });
      const j = res.jsonSafe() || {};
      const playable = j.data?.playable_url;
      if (playable) {
        const p = new URL(playable);
        const token = p.searchParams.get('token') || '';
        const eid = p.searchParams.get('eid') || '';
        if (token && eid) {
          const referer = FEED_PAGE + '?' + new URLSearchParams({ entry_card_type: '48', comment_scene: '39', appid: '0', token, entry_scene: '0', eid }).toString();
          const r = await feedInfo({ baseReq: { generalToken: token }, exportId: eid }, referer, FEED_PAGE);
          return normalizeFeed(r);
        }
      }
    } catch { /* 匿名兜底 */ }
  }

  const result = await feedInfo({ baseReq: { generalToken: '' }, shortUri }, `${SPH_PAGE}?id=${encodeURIComponent(shortUri)}`, SPH_PAGE);
  return normalizeFeed(result);
}
