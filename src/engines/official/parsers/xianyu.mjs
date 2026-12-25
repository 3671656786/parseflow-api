/** 闲鱼/淘宝短链解析器（移植自官方 xianyu_parser.py） */
import { createHash } from 'node:crypto';
import { Session } from '../http.mjs';
import { cleanUrl } from '../html.mjs';

const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';

function cleanImg(u) {
  if (!u) return '';
  let v = u.startsWith('//') ? 'https:' + u : (u.startsWith('http://') ? 'https://' + u.slice(7) : u);
  v = v.replace(/_[0-9]+x[0-9]+[a-z0-9]*\.(jpg|png|webp)$/i, '');
  return v;
}

async function mtopCall(session, api, itemId, timeout) {
  const appKey = '12574478';
  const dataStr = JSON.stringify({ itemId: String(itemId) });
  const headers = { 'User-Agent': UA_IPHONE, Referer: 'https://h5.m.goofish.com/', Accept: 'application/json' };
  const params = (t, sign) => ({
    jsv: '2.7.3', appKey, t, sign, api, v: '1.0', type: 'originaljson', dataType: 'json', data: dataStr,
  });
  const qs = (o) => new URLSearchParams(o).toString();
  // 首次拿 _m_h5_tk
  await session.get(`https://h5api.m.goofish.com/h5/${api}/1.0/?${qs(params(String(Date.now()), 'dummy'))}`, { headers, timeout: 5000 }).catch(() => null);
  const tokenCookie = session.cookies.get('_m_h5_tk') || '';
  const token = tokenCookie.split('_')[0];
  const t2 = String(Date.now());
  const sign = createHash('md5').update(`${token}&${t2}&${appKey}&${dataStr}`).digest('hex');
  const res = await session.get(`https://h5api.m.goofish.com/h5/${api}/1.0/?${qs(params(t2, sign))}`, { headers, timeout: timeout || 10000 });
  return res.jsonSafe();
}

function findVideo(obj) {
  if (!obj || typeof obj !== 'object') return null;
  if (Array.isArray(obj)) { for (const it of obj) { const r = findVideo(it); if (r) return r; } return null; }
  for (const [k, v] of Object.entries(obj)) {
    if (['videoUrl', 'mainVideoUrl', 'video_url', 'video'].includes(k) && typeof v === 'string' && v.startsWith('http')) return v;
    const r = findVideo(v); if (r) return r;
  }
  return null;
}

function extractSellerNick(data) {
  const seller = data.sellerDO || {};
  const fallback = seller.nick || '';
  const comps = data?.flowData?.floating?.components || [];
  for (const c of comps) {
    const cd = c?.data;
    if (cd && typeof cd === 'object') {
      const nick = cd.nick || cd.userNick;
      if (typeof nick === 'string' && nick && !nick.includes('*')) return nick;
    }
  }
  return fallback;
}

export async function parseXianyu(url) {
  const session = new Session();
  const headers = { 'User-Agent': UA_IPHONE, Referer: 'https://e.tb.cn/' };
  const data = { platform: '闲鱼', title: '', desc: '', videoUrl: null, videoList: [], cover: '', author: '', authorId: '', avatar: '', images: [], audioUrl: '', subtitles: [] };
  let itemId = null, price = null;
  try {
    const res = await session.get(url, { headers, timeout: 10000 });
    const m = /var\s+url\s*=\s*'([^']+)'/.exec(res.text);
    if (m) {
      try {
        const u = new URL(m[1]);
        itemId = u.searchParams.get('id') || u.searchParams.get('itemId');
        price = u.searchParams.get('price');
      } catch { /* ignore */ }
    }
    if (!itemId) {
      try {
        const p = new URL(url);
        itemId = p.searchParams.get('itemId') || p.searchParams.get('id') || p.searchParams.get('item_id');
        if (!price) price = p.searchParams.get('price');
      } catch { /* ignore */ }
    }
    data.title = itemId
      ? (price ? `闲鱼商品 (商品ID: ${itemId}, 标价: ¥${price})` : `闲鱼商品 (商品ID: ${itemId})`)
      : '';
  } catch (e) {
    // 短链页面可能被风控，仍尝试直接从 URL 提取
    try {
      const p = new URL(url);
      itemId = p.searchParams.get('itemId') || p.searchParams.get('id');
    } catch { /* ignore */ }
  }
  if (!itemId) throw new Error('无法从闲鱼链接提取 itemId');

  // 1) item.info 获取详情与图集
  try {
    const j = await mtopCall(session, 'mtop.taobao.idle.item.info', itemId, 10000);
    const retCode = Array.isArray(j?.ret) ? (j.ret[0] || '') : '';
    if (/FAIL_BIZ_ITEM_DEL_NOT_FOUND|FAIL_BIZ_ITEM_QUERY_FAILED/.test(retCode)) {
      throw new Error('该宝贝不存在或已被卖家删除/下架');
    }
    const d = j?.data;
    if (d && typeof d === 'object') {
      if (d.title) data.title = d.title;
      if (d.description) data.desc = d.description;
      if (d.reservePrice) price = String(d.reservePrice);
      const images = (d.imageInfos || []).map((x) => cleanImg(x?.url)).filter(Boolean);
      if (images.length) { data.images = images; data.cover = images[0]; }
      if (d.absoluteMajorPicture) data.cover = cleanImg(d.absoluteMajorPicture);
    }
  } catch (e) {
    if (/不存在|删除|下架/.test(e.message)) throw e;
  }
  if (!data.author || !data.videoUrl) {
    try {
      const j2 = await mtopCall(session, 'mtop.taobao.idle.awesome.detail', itemId, 5000);
      const d2 = j2?.data;
      if (d2 && typeof d2 === 'object') {
        const nick = extractSellerNick(d2);
        if (nick) data.author = nick;
        const v = findVideo(d2);
        if (v) { data.videoUrl = cleanUrl(v); data.videoList = [data.videoUrl]; }
      }
    } catch { /* ignore */ }
  }
  data.cover = cleanUrl(data.cover);
  // 闲鱼商品即使只有图片也算有效媒体
  if (!data.videoUrl && !data.images.length && !data.cover) {
    throw new Error('闲鱼解析失败：该链接需要登录 Cookie 校验或商品无公开图片');
  }
  return data;
}
