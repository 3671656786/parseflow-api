// vendor/media-parser-ts/bili-session.ts
import { createHash } from "node:crypto";

// vendor/media-parser-ts/http-utils.ts
var DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36";
var EDGE_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36 Edg/122.0.0.0";
var FETCH_TIMEOUT_MS = 15e3;
var PAGE_TIMEOUT_MS = 2e4;
function fetchWithTimeout(url, init = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const timer = AbortSignal.timeout(timeoutMs);
  if (!init.signal) return fetch(url, { ...init, signal: timer });
  const ctrl = new AbortController();
  const forward = () => ctrl.abort();
  init.signal.addEventListener("abort", forward, { once: true });
  timer.addEventListener("abort", forward, { once: true });
  return fetch(url, { ...init, signal: ctrl.signal }).finally(() => {
    init.signal?.removeEventListener("abort", forward);
  });
}
async function fetchWithConnectTimeout(url, init = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("上游连接超时")), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}
function createDeadline(ms) {
  const end = Date.now() + ms;
  return {
    expired: () => Date.now() >= end,
    leftMs: () => Math.max(0, end - Date.now())
  };
}
async function fetchText(url, init = {}, userAgent = DEFAULT_USER_AGENT) {
  const headers = new Headers(init.headers);
  if (!headers.has("User-Agent")) {
    headers.set("User-Agent", userAgent);
  }
  const res = await fetchWithTimeout(url, {
    ...init,
    headers,
    redirect: init.redirect ?? "follow"
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.text();
}
async function followRedirect(url, userAgent = DEFAULT_USER_AGENT, isAllowed) {
  if (!isAllowed) {
    const res = await fetchWithTimeout(url, {
      method: "GET",
      redirect: "follow",
      headers: { "User-Agent": userAgent }
    });
    return res.url || url;
  }
  const r = await fetchFollowingAllowedRedirects({
    url,
    headers: { "User-Agent": userAgent },
    isAllowed,
    maxRedirects: 5,
    timeoutMs: PAGE_TIMEOUT_MS
  });
  if (!r.ok) throw new Error(r.message);
  r.response.body?.cancel().catch(() => {
  });
  return r.url;
}
function cleanUrlTail(url) {
  return url.replace(/[^\w\-./?=&:#]+$/u, "");
}
function isAllowedDomain(url, allowedDomains) {
  const cleaned = cleanUrlTail(String(url || ""));
  if (!cleaned) return false;
  let host;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    host = parsed.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!host) return false;
  return allowedDomains.some((allowed) => {
    const domain = String(allowed || "").trim().toLowerCase().replace(/^\./, "");
    return Boolean(domain) && (host === domain || host.endsWith(`.${domain}`));
  });
}
async function fetchFollowingAllowedRedirects(opts) {
  const maxRedirects = opts.maxRedirects ?? 4;
  let current = opts.url;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!opts.isAllowed(current)) {
      return { ok: false, status: 403, message: `该域名不允许代理下载：${hostnameOf(current)}` };
    }
    let res;
    try {
      res = await fetchWithConnectTimeout(
        current,
        {
          method: opts.method ?? "GET",
          redirect: "manual",
          headers: opts.headers ?? {}
        },
        opts.timeoutMs
      );
    } catch (e) {
      return { ok: false, status: 502, message: e instanceof Error ? e.message : "拉取资源失败" };
    }
    const location = res.headers.get("location");
    const isRedirect = [301, 302, 303, 307, 308].includes(res.status) && Boolean(location);
    if (!isRedirect) return { ok: true, response: res, url: current };
    res.body?.cancel().catch(() => {
    });
    let next;
    try {
      next = new URL(String(location), current).toString();
    } catch {
      return { ok: false, status: 502, message: "上游返回了无法解析的跳转地址" };
    }
    if (!opts.isAllowed(next)) {
      return {
        ok: false,
        status: 403,
        message: `跳转目标不在白名单：${hostnameOf(next)}`
      };
    }
    current = next;
  }
  return { ok: false, status: 502, message: "重定向次数过多" };
}
function hostnameOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return String(url).slice(0, 60);
  }
}
function extractBalancedJsonFrom(html, marker) {
  const startIdx = html.indexOf(marker);
  if (startIdx < 0) return null;
  const eqIdx = html.indexOf("=", startIdx);
  if (eqIdx < 0) return null;
  const braceStart = html.indexOf("{", eqIdx);
  if (braceStart < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  let quote = "";
  for (let i = braceStart; i < html.length; i++) {
    const ch = html[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return html.slice(braceStart, i + 1);
      }
    }
  }
  return null;
}

// vendor/media-parser-ts/bili-session.ts
var BILI_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var API = "https://api.bilibili.com";
var HOME = "https://www.bilibili.com/";
var SESSION_TTL_MS = 6 * 60 * 60 * 1e3;
var SESSION_FAIL_TTL_MS = 60 * 1e3;
var WBI_KEY_TTL_MS = 20 * 60 * 1e3;
var MIXIN_KEY_ENC_TAB = [
  46,
  47,
  18,
  2,
  53,
  8,
  23,
  32,
  15,
  50,
  10,
  31,
  58,
  3,
  45,
  35,
  27,
  43,
  5,
  49,
  33,
  9,
  42,
  19,
  29,
  28,
  14,
  39,
  12,
  38,
  41,
  13,
  37,
  48,
  7,
  16,
  24,
  55,
  40,
  11,
  26,
  54,
  1,
  34,
  21,
  52,
  30,
  60,
  20,
  51,
  17,
  25,
  44,
  6,
  57,
  4,
  36,
  22,
  59,
  0,
  61,
  56,
  31,
  62,
  63
];
var session = null;
var sessionPending = null;
var wbiKeys = null;
var wbiPending = null;
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function browserHeaders(cookie) {
  const headers = {
    "User-Agent": BILI_USER_AGENT,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    Referer: HOME,
    Origin: "https://www.bilibili.com",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-site"
  };
  if (cookie) headers.Cookie = cookie;
  return headers;
}
async function loadSession() {
  const now = Date.now();
  if (session) {
    const ttl = session.ok ? SESSION_TTL_MS : SESSION_FAIL_TTL_MS;
    if (now - session.fetchedAt < ttl) return session;
  }
  if (sessionPending) return sessionPending;
  sessionPending = (async () => {
    const override = (process.env.BILI_COOKIE || "").trim();
    if (override) {
      return { cookie: override, ok: true, fetchedAt: now };
    }
    try {
      const raw = await fetchText(
        `${API}/x/frontend/finger/spi`,
        { headers: browserHeaders("") },
        BILI_USER_AGENT
      );
      const json = JSON.parse(raw);
      const b3 = String(json.data?.b_3 ?? "").trim();
      const b4 = String(json.data?.b_4 ?? "").trim();
      if (!b3 && !b4) return { cookie: "", ok: false, fetchedAt: Date.now() };
      const parts = [`b_nut=${Math.floor(Date.now() / 1e3)}`];
      if (b3) parts.push(`buvid3=${b3}`);
      if (b4) parts.push(`buvid4=${b4}`);
      return { cookie: parts.join("; "), ok: true, fetchedAt: Date.now() };
    } catch {
      return { cookie: "", ok: false, fetchedAt: Date.now() };
    }
  })().finally(() => {
    sessionPending = null;
  });
  session = await sessionPending;
  return session;
}
function fileKey(url) {
  return String(url || "").split("/").pop()?.split(".")[0] ?? "";
}
async function loadWbiKeys() {
  const now = Date.now();
  if (wbiKeys && now - wbiKeys.fetchedAt < WBI_KEY_TTL_MS) return wbiKeys;
  if (wbiPending) return wbiPending;
  wbiPending = (async () => {
    try {
      const s = await loadSession();
      const raw = await fetchText(
        `${API}/x/web-interface/nav`,
        { headers: browserHeaders(s.cookie) },
        BILI_USER_AGENT
      );
      const json = JSON.parse(raw);
      const imgKey = fileKey(json.data?.wbi_img?.img_url ?? "");
      const subKey = fileKey(json.data?.wbi_img?.sub_url ?? "");
      if (!imgKey || !subKey) return null;
      wbiKeys = { imgKey, subKey, fetchedAt: Date.now() };
      return { imgKey, subKey };
    } catch {
      return null;
    }
  })().finally(() => {
    wbiPending = null;
  });
  return wbiPending;
}
function mixinKey(orig) {
  return MIXIN_KEY_ENC_TAB.map((n) => orig[n] ?? "").join("").slice(0, 32);
}
function signWbi(url, imgKey, subKey) {
  const u = new URL(url);
  const params = [...u.searchParams.entries()];
  params.push(["wts", String(Math.floor(Date.now() / 1e3))]);
  params.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const query = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v.replace(/[!'()*]/g, ""))}`).join("&");
  const wRid = createHash("md5").update(query + mixinKey(imgKey + subKey)).digest("hex");
  return `${u.origin}${u.pathname}?${query}&w_rid=${wRid}`;
}
function isRiskBlocked(e) {
  const msg = e instanceof Error ? e.message : String(e);
  return /HTTP (412|429)/.test(msg);
}
function resetBiliSession() {
  session = null;
  wbiKeys = null;
}
async function biliFetchText(url, opts = {}) {
  const wantSign = opts.sign !== false;
  const run = async () => {
    const s = await loadSession();
    let target = url;
    if (wantSign && url.includes("/wbi/")) {
      const keys = await loadWbiKeys();
      if (keys) target = signWbi(url, keys.imgKey, keys.subKey);
    }
    return fetchText(target, { headers: browserHeaders(s.cookie) }, BILI_USER_AGENT);
  };
  try {
    return await run();
  } catch (e) {
    if (!isRiskBlocked(e)) throw e;
    resetBiliSession();
    await sleep(400);
    return await run();
  }
}
function isRiskCode(code) {
  return code === -352 || code === -412;
}
async function biliGetJson(url) {
  const parse9 = (text) => JSON.parse(text);
  const first = parse9(await biliFetchText(url));
  if (!isRiskCode(first.code)) return first;
  resetBiliSession();
  await sleep(600);
  const second = parse9(await biliFetchText(url));
  if (!isRiskCode(second.code) || !url.includes("/wbi/")) return second;
  const third = parse9(await biliFetchText(url, { sign: false }));
  return third;
}
async function biliFollowRedirect(url, isAllowed) {
  const run = async () => {
    const s = await loadSession();
    const r = await fetchFollowingAllowedRedirects({
      url,
      headers: browserHeaders(s.cookie),
      isAllowed,
      maxRedirects: 5,
      timeoutMs: PAGE_TIMEOUT_MS
    });
    if (!r.ok) throw new Error(r.message);
    const status = r.response.status;
    r.response.body?.cancel().catch(() => {
    });
    if (status >= 400) throw new Error(`HTTP ${status}`);
    return r.url;
  };
  try {
    return await run();
  } catch (e) {
    if (!isRiskBlocked(e)) throw e;
    resetBiliSession();
    await sleep(400);
    return await run();
  }
}

// vendor/media-parser-ts/bili-domains.ts
var BILI_SHORT_LINK_HOSTS = [
  "b23.tv",
  "bili2233.cn",
  "bili22.cn",
  "bili23.cn",
  "bili33.cn"
];
var BILI_CONTENT_HOST_SUFFIXES = [
  "bilibili.com",
  "bilibili.cn",
  "bilibili.cc",
  "bilibili.net",
  "bilibili.tv",
  "biliintl.com",
  "acg.tv"
];
var BILI_HOST_SUFFIXES = [
  ...BILI_SHORT_LINK_HOSTS,
  ...BILI_CONTENT_HOST_SUFFIXES
];
function hostMatches(host, list) {
  const h = host.toLowerCase().replace(/^www\./, "");
  return list.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}
function isBiliHost(host) {
  return hostMatches(host, BILI_HOST_SUFFIXES);
}
var BILI_SHORT_LINK_RE = new RegExp(
  `https?:\\/\\/(?:${BILI_SHORT_LINK_HOSTS.map((h) => h.replace(/\./g, "\\.")).join("|")})\\/[^\\s"'<>]+`,
  "i"
);
var BILI_CONTENT_URL_RE = new RegExp(
  `https?:\\/\\/[^\\s"'<>]*(?:${BILI_CONTENT_HOST_SUFFIXES.map((h) => h.replace(/\./g, "\\.")).join("|")})\\/(?:video|bangumi|opus)\\/[^\\s"'<>]+`,
  "i"
);
function findBiliShortLink(text) {
  return String(text || "").match(BILI_SHORT_LINK_RE)?.[0] ?? null;
}
function stripBiliShortLinks(text) {
  return String(text || "").replace(new RegExp(BILI_SHORT_LINK_RE, "gi"), " ");
}

// vendor/media-parser-ts/blbl.ts
function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds % 3600 / 60);
  const s = seconds % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}
function formatPubDate(ts) {
  const d = new Date(ts * 1e3);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
function stripHtml(s) {
  return String(s || "").replace(/<[^>]*>/g, "").trim();
}
function findBv(text) {
  return text.match(/BV[a-zA-Z0-9]{10}/i)?.[0] ?? null;
}
function findAv(text) {
  return text.match(/(?:^|[^\w])av(\d{1,12})(?!\d)/i)?.[1] ?? null;
}
function findEp(text) {
  return text.match(/(?:^|[^\w])ep(\d{1,10})(?!\d)/i)?.[1] ?? null;
}
function findSs(text) {
  return text.match(/(?:^|[^\w])ss(\d{1,10})(?!\d)/i)?.[1] ?? null;
}
function findOpus(text) {
  return text.match(/\/opus\/(\d{6,25})/i)?.[1] ?? null;
}
function isBiliUrl(url) {
  try {
    return isBiliHost(new URL(url).hostname.toLowerCase());
  } catch {
    return false;
  }
}
async function fetchPlayUrl(bvid, cid, pgc) {
  const attempts = pgc ? ["bvid=%s&cid=%s&qn=80&fnval=0&fourk=1&platform=html5", "bvid=%s&cid=%s&platform=html5"] : [
    "bvid=%s&cid=%s&fnval=0&qn=80&fourk=1",
    "bvid=%s&cid=%s&fnval=1&qn=80&fourk=1",
    "gaia_source=view-card&fnval=4048&platform=html5&bvid=%s&cid=%s"
  ];
  const base = pgc ? "https://api.bilibili.com/pgc/player/web/playurl" : "https://api.bilibili.com/x/player/wbi/playurl";
  for (const tpl of attempts) {
    const query = tpl.replace("%s", bvid).replace("%s", String(cid));
    try {
      const json = await biliGetJson(`${base}?${query}`);
      const durl = (json.data ?? json.result)?.durl?.[0];
      if (durl?.url) return { url: durl.url, length: durl.length, size: durl.size };
    } catch {
    }
  }
  return null;
}
async function lookupAv(aid) {
  const json = await biliGetJson(
    `https://api.bilibili.com/x/web-interface/view?aid=${encodeURIComponent(aid)}`
  );
  return json.code === 0 && json.data?.bvid ? json.data.bvid : null;
}
async function parsePgc(ep, ss) {
  const query = ep ? `ep_id=${encodeURIComponent(ep)}` : `season_id=${encodeURIComponent(String(ss))}`;
  const json = await biliGetJson(`https://api.bilibili.com/pgc/view/web/season?${query}`);
  const result = json.result;
  if (json.code !== 0 || !result?.episodes?.length) {
    return { 状态码: 403, 消息: json.message || "番剧信息获取失败（可能需要大会员或地区受限）", 数据: null };
  }
  const episode = (ep ? result.episodes.find((e) => String(e.id) === ep) : void 0) ?? result.episodes[0];
  if (!episode.bvid || !episode.cid) {
    return { 状态码: 403, 消息: "该剧集没有可用的播放信息（可能需要大会员）", 数据: null };
  }
  const play = await fetchPlayUrl(episode.bvid, episode.cid, true);
  if (!play) {
    return { 状态码: 403, 消息: "获取播放地址失败（该剧集可能需要大会员或已下架）", 数据: null };
  }
  const 时长秒 = episode.duration ? Math.round(episode.duration / 1e3) : 0;
  const 大小 = play.size != null ? Math.round(play.size / (1024 * 1024) * 100) / 100 : 0;
  const 标题 = [result.title, episode.title, episode.long_title].filter(Boolean).join(" · ");
  const stat = result.stat ?? {};
  const tags = [result.type_name, ...(result.styles ?? []).map((s) => s.name)].map((t) => String(t || "").trim()).filter(Boolean);
  return {
    状态码: 200,
    消息: "获取成功",
    数据: {
      视频标题: 标题,
      视频封面: episode.cover || result.cover || "",
      发布时间: episode.pub_time ? formatPubDate(episode.pub_time) : result.pubdate ? formatPubDate(result.pubdate) : "未知",
      视频描述: stripHtml(result.evaluate ?? "") || "无描述",
      视频链接: play.url.replace(/\\/g, ""),
      视频时长: formatDuration(时长秒),
      视频时长秒: 时长秒,
      视频大小: `${大小}MB`,
      播放次数: num(stat.views),
      弹幕数量: num(stat.danmaku),
      点赞数量: num(stat.likes),
      投币数量: num(stat.coins),
      收藏数量: num(stat.favorite),
      分享数量: num(stat.share),
      评论数量: num(stat.reply),
      标签: [...new Set(tags)]
    }
  };
}
async function fetchOpusFromPage(opusId) {
  const html = await biliFetchText(
    `https://www.bilibili.com/opus/${encodeURIComponent(opusId)}`
  );
  const keyIdx = html.indexOf('"pics":');
  if (keyIdx === -1) return null;
  const start = html.indexOf("[", keyIdx);
  if (start === -1) return null;
  let depth = 0;
  let end = -1;
  for (let i = start; i < html.length; i++) {
    if (html[i] === "[") depth++;
    else if (html[i] === "]") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return null;
  try {
    const arr = JSON.parse(html.slice(start, end + 1));
    const pics = arr.map((p) => String(p?.url ?? "")).filter(Boolean);
    if (!pics.length) return null;
    const title = stripHtml(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "") || "B站图文动态";
    return { pics, title };
  } catch {
    return null;
  }
}
async function parseOpus(opusId) {
  const json = await biliGetJson(
    `https://api.bilibili.com/x/polymer/web-dynamic/v1/detail?timezone_offset=-480&id=${encodeURIComponent(opusId)}&features=itemOpusStyle`
  );
  const item = json.data?.item;
  if (json.code !== 0 || !item) {
    const fromPage = await fetchOpusFromPage(opusId).catch(() => null);
    if (fromPage) {
      return {
        状态码: 200,
        消息: "获取成功",
        数据: {
          视频标题: fromPage.title,
          视频封面: fromPage.pics[0] ?? "",
          发布时间: "未知",
          视频描述: "无描述",
          视频链接: "",
          视频时长: "00:00:00",
          视频时长秒: 0,
          视频大小: "",
          播放次数: 0,
          弹幕数量: 0,
          点赞数量: 0,
          投币数量: 0,
          收藏数量: 0,
          分享数量: 0,
          评论数量: 0,
          标签: [],
          图片: fromPage.pics
        }
      };
    }
    return { 状态码: 403, 消息: json.message || "动态信息获取失败（可能已删除或仅好友可见）", 数据: null };
  }
  const major = item.modules?.module_dynamic?.major;
  const bvid = major?.archive?.bvid;
  if (bvid) return await parse(bvid);
  const opus = major?.opus;
  const pics = (opus?.pics ?? []).map((p) => String(p?.url ?? "")).filter(Boolean);
  if (!pics.length) {
    return { 状态码: 403, 消息: "该动态没有可解析的图片内容（可能是纯文字或抽奖动态）", 数据: null };
  }
  const author = item.modules?.module_author ?? {};
  const stat = item.modules?.module_stat ?? {};
  const 正文 = stripHtml(opus?.summary?.text ?? item.modules?.module_dynamic?.desc?.text ?? "");
  const 标题 = stripHtml(opus?.title ?? "") || (正文 ? 正文.slice(0, 30) : "B站图文动态");
  const tags = [];
  for (const m of 正文.matchAll(/#([^\s#]+)/g)) {
    const t = m[1]?.trim();
    if (t && !tags.includes(t)) tags.push(t);
  }
  const 头像 = author.face || author.avatar?.layers?.[0]?.resource?.res_image?.image_src?.remote?.url || "";
  return {
    状态码: 200,
    消息: "获取成功",
    数据: {
      视频标题: 标题,
      视频封面: pics[0] ?? "",
      发布时间: author.pub_time ?? (author.pub_ts ? formatPubDate(author.pub_ts) : "未知"),
      视频描述: 正文 || "无描述",
      // 图文没有视频轨，留空；parse-media 靠 图片 字段判定为图文
      视频链接: "",
      视频时长: "00:00:00",
      视频时长秒: 0,
      视频大小: "",
      播放次数: 0,
      弹幕数量: 0,
      点赞数量: num(stat.like?.count),
      投币数量: 0,
      收藏数量: 0,
      分享数量: num(stat.forward?.count),
      评论数量: num(stat.comment?.count),
      标签: tags,
      图片: pics,
      ...author.mid != null || author.name ? { UP主信息: { UP主ID: author.mid ?? "", UP主名称: author.name ?? "", UP主头像: 头像 } } : {}
    }
  };
}
async function parse(lq) {
  const 原始链接 = lq.trim();
  if (!原始链接) {
    return { 状态码: 403, 消息: "参数lq为空", 数据: null };
  }
  try {
    let 链接 = 原始链接;
    const 短链 = findBiliShortLink(原始链接);
    if (短链) {
      const 跳转后链接 = await biliFollowRedirect(短链, isBiliUrl).catch(() => "");
      if (跳转后链接 && !isBiliUrl(跳转后链接)) {
        return { 状态码: 403, 消息: `短链跳转到了非 B站 域名：${跳转后链接.slice(0, 80)}`, 数据: null };
      }
      if (跳转后链接) 链接 = `${原始链接} ${跳转后链接}`;
    }
    const 无短链文本 = stripBiliShortLinks(链接);
    let BV号 = findBv(链接);
    if (!BV号) {
      const av号 = findAv(无短链文本);
      if (av号) {
        BV号 = await lookupAv(av号).catch(() => null);
        if (!BV号) return { 状态码: 403, 消息: `av${av号} 转换 BV 号失败（视频可能已删除或仅会员可见）`, 数据: null };
      }
    }
    if (!BV号) {
      const opusId = findOpus(链接);
      if (opusId) return await parseOpus(opusId);
    }
    if (!BV号) {
      const ep = findEp(无短链文本);
      const ss = findSs(无短链文本);
      if (ep || ss) return await parsePgc(ep, ss);
      if (/\/bangumi\/play\//i.test(链接)) {
        return { 状态码: 403, 消息: "番剧链接里没有找到 ep / ss 号", 数据: null };
      }
      return { 状态码: 403, 消息: "未找到 BV 号 / av 号 / 图文动态号 / 番剧 ep 号（支持 BV、av、B站短链、opus 动态与 bangumi 链接）", 数据: null };
    }
    const 视频信息 = await biliGetJson(`https://api.bilibili.com/x/web-interface/wbi/view?bvid=${BV号}`);
    if (视频信息.code !== 0 || !视频信息.data) {
      return { 状态码: 403, 消息: 视频信息.message || "获取视频信息失败", 数据: null };
    }
    const cid = 视频信息.data.cid;
    if (!cid) return { 状态码: 403, 消息: "视频信息里没有 cid，无法取播放地址", 数据: null };
    const play = await fetchPlayUrl(BV号, cid, false);
    if (!play) {
      return { 状态码: 403, 消息: "获取播放地址失败（视频可能已下架或仅会员可见）", 数据: null };
    }
    const 时长秒 = play.length != null ? Math.round(play.length / 1e3) : 0;
    const 大小 = play.size != null ? Math.round(play.size / (1024 * 1024) * 100) / 100 : 0;
    const stat = 视频信息.data.stat ?? {};
    const tags = [];
    const tname = 视频信息.data.tname_v2 || 视频信息.data.tname;
    if (tname) tags.push(tname);
    const desc = 视频信息.data.desc ?? "";
    for (const m of desc.matchAll(/#([^\s#]+)/g)) {
      const t = m[1]?.trim();
      if (t && !tags.includes(t)) tags.push(t);
    }
    const 数据 = {
      视频标题: 视频信息.data.title ?? "",
      视频封面: 视频信息.data.pic ?? "",
      发布时间: 视频信息.data.pubdate ? formatPubDate(视频信息.data.pubdate) : "未知",
      // B 站未填简介时返回空字符串，?? 兜不住，需按空白判断
      视频描述: String(视频信息.data.desc ?? "").trim() || "无描述",
      视频链接: play.url.replace(/\\/g, ""),
      视频时长: formatDuration(时长秒),
      视频时长秒: 时长秒,
      视频大小: `${大小}MB`,
      播放次数: stat.view ?? 0,
      弹幕数量: stat.danmaku ?? 0,
      点赞数量: stat.like ?? 0,
      投币数量: stat.coin ?? 0,
      收藏数量: stat.favorite ?? 0,
      分享数量: stat.share ?? 0,
      评论数量: stat.reply ?? 0,
      标签: tags
    };
    if (视频信息.data.owner?.mid != null) {
      数据.UP主信息 = {
        UP主ID: 视频信息.data.owner.mid,
        UP主名称: 视频信息.data.owner.name ?? "",
        UP主头像: 视频信息.data.owner.face ?? ""
      };
    }
    return { 状态码: 200, 消息: "获取成功", 数据 };
  } catch (e) {
    const 原因 = e instanceof Error ? e.message : String(e);
    if (/HTTP (412|429)/.test(原因)) {
      return {
        状态码: 403,
        消息: "哔哩哔哩风控拦截（412）：当前服务器出口 IP 被限制，请稍后重试，或为该出口配置代理",
        数据: null
      };
    }
    return {
      状态码: 500,
      消息: `解析失败：${原因}`,
      数据: null
    };
  }
}

// vendor/media-parser-ts/cookie-ref.ts
import { randomUUID } from "node:crypto";
var COOKIE_TTL_MS = 10 * 60 * 1e3;
var COOKIE_MAX_ENTRIES = 200;
var cookieRefs = /* @__PURE__ */ new Map();
function createCookieRef(cookie) {
  const value = String(cookie || "").trim();
  if (!value) return "";
  const now = Date.now();
  for (const [k, v] of cookieRefs) {
    if (v.expire <= now) cookieRefs.delete(k);
  }
  while (cookieRefs.size >= COOKIE_MAX_ENTRIES) {
    const oldest = cookieRefs.keys().next().value;
    if (oldest == null) break;
    cookieRefs.delete(oldest);
  }
  const ref = randomUUID();
  cookieRefs.set(ref, { cookie: value, expire: now + COOKIE_TTL_MS });
  return ref;
}
function resolveCookieRef(ref) {
  const key = String(ref || "").trim();
  const hit = cookieRefs.get(key);
  if (!hit) return "";
  if (hit.expire <= Date.now()) {
    cookieRefs.delete(key);
    return "";
  }
  return hit.cookie;
}

// vendor/media-parser-ts/dy.ts
var MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1";
var ANDROID_UA = "Mozilla/5.0 (Linux; Android 12; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
var FEED_NODES = [
  "https://api5-normal-c-hl.amemv.com/aweme/v1/feed/",
  "https://aweme.snssdk.com/aweme/v1/feed/"
];
function output(code, msg, data) {
  return { code, msg, data };
}
function stripTags(text) {
  return text.replace(/<[^>]*>/g, "");
}
function extractDouyinUrl(text) {
  const shortMatch = text.match(/https?:\/\/v\.douyin\.com\/[\w-]+/i);
  if (shortMatch) return shortMatch[0].trim();
  const longMatch = text.match(/https?:\/\/(?:www\.)?douyin\.com\/[^\s]+/i);
  if (longMatch) return longMatch[0].trim().replace(/[^\w\-./?=&:#]+$/i, "");
  const anyMatch = text.match(/https?:\/\/[^\s]*douyin\.com[^\s]*/i);
  if (anyMatch) return anyMatch[0].trim().replace(/[^\w\-./?=&:#]+$/i, "");
  return text.trim();
}
function extractId(url) {
  const patterns = [
    /\/share\/note\/(\d+)/,
    /\/share\/video\/(\d+)/,
    /\/share\/slides\/(\d+)/,
    /\/video\/(\d+)/,
    /\/note\/(\d+)/,
    /\/slides\/(\d+)/,
    /modal_id=(\d+)/,
    /[?&]item_ids=(\d+)/,
    /^(\d+)$/
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  return null;
}
function isNoteUrl(url) {
  return /\/note\/|share\/note/i.test(url);
}
function isSlidesUrl(url) {
  return /\/slides\/|share\/slides/i.test(url);
}
function buildShareFetchUrls(resolvedUrl, id) {
  const urls = [];
  if (isNoteUrl(resolvedUrl) || isSlidesUrl(resolvedUrl)) {
    urls.push(`https://m.douyin.com/share/note/${id}`);
    urls.push(`https://m.douyin.com/share/video/${id}`);
    urls.push(`https://m.douyin.com/share/slides/${id}/`);
    urls.push(`https://www.iesdouyin.com/share/note/${id}/`);
    urls.push(`https://www.iesdouyin.com/share/slides/${id}/`);
    urls.push(`https://www.douyin.com/note/${id}`);
  } else {
    urls.push(`https://m.douyin.com/share/video/${id}`);
    urls.push(`https://m.douyin.com/share/note/${id}`);
  }
  urls.push(`https://m.douyin.com/share/note/${id}`);
  urls.push(`https://m.douyin.com/share/video/${id}`);
  urls.push(`https://www.iesdouyin.com/share/video/${id}/`);
  urls.push(`https://www.douyin.com/video/${id}`);
  urls.push(`https://www.douyin.com/user/self?modal_id=${id}&showTab=like`);
  return [...new Set(urls)];
}
async function getRealUrl(url) {
  try {
    const res = await fetchWithTimeout(url, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": MOBILE_UA }
    });
    const location = res.headers.get("location");
    if (location) {
      const loc = location;
      if (extractId(loc)) return loc;
      return loc;
    }
  } catch {
  }
  return followRedirect(url, MOBILE_UA);
}
function isBlockedHtml(html) {
  if (html.includes("waf-js") && html.length < 1e4) return true;
  if (html.length < 800 && !html.includes("_ROUTER_DATA") && !html.includes("RENDER_DATA")) return true;
  return false;
}
async function requestPage(url, userAgent = MOBILE_UA) {
  try {
    const html = await fetchText(
      url,
      {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          Referer: "https://www.douyin.com/",
          "Cache-Control": "no-cache",
          Pragma: "no-cache"
        }
      },
      userAgent
    );
    if (isBlockedHtml(html)) return false;
    return html;
  } catch {
    return false;
  }
}
async function fetchDetailById(resolvedUrl, id, deadline) {
  const fetchUrls = buildShareFetchUrls(resolvedUrl, id).slice(0, 3);
  for (const pageUrl of fetchUrls) {
    if (deadline.expired()) return null;
    const html = await requestPage(pageUrl, ANDROID_UA);
    if (!html) continue;
    const detail = extractJsonFromHtml(html);
    if (detail) return detail;
  }
  return null;
}
var WEB_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
var DETAIL_API = "https://www.douyin.com/aweme/v1/web/aweme/detail/";
function sleep2(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
var OPEN_ORIGIN = "https://open.douyin.com";
var OPEN_REFERER = "https://open.douyin.com/";
async function fetchDetailByApi(id, deadline) {
  let filterMsg = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (deadline.expired()) break;
    if (attempt > 0) await sleep2(400 + Math.floor(Math.random() * 500));
    const url = `${DETAIL_API}?aweme_id=${encodeURIComponent(id)}&aid=6383`;
    try {
      const res = await fetchWithTimeout(url, {
        headers: {
          Accept: "application/json, text/plain, */*",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
          "User-Agent": WEB_UA,
          Origin: OPEN_ORIGIN,
          Referer: OPEN_REFERER
        }
      });
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim()) continue;
      if (text.includes("ArgusSecurityPlugin")) break;
      const json = JSON.parse(text);
      const detail = json.aweme_detail ?? json.aweme_details?.[0];
      if (detail && String(detail.aweme_id ?? "") === id && (detail.video || detail.images)) {
        return { detail };
      }
      const msg = json.filter_detail?.detail_msg || json.filter_detail?.notice || "";
      if (msg) {
        filterMsg = msg;
        break;
      }
    } catch {
    }
  }
  return filterMsg ? { filterMsg } : {};
}
async function fetchDetailByFeed(id, deadline) {
  for (const node of FEED_NODES) {
    if (deadline.expired()) return null;
    const url = `${node}?aweme_id=${encodeURIComponent(id)}&aid=1128`;
    try {
      const res = await fetchWithTimeout(url, {
        headers: {
          "User-Agent": ANDROID_UA,
          Accept: "application/json",
          "Accept-Language": "zh-CN,zh;q=0.9"
        }
      });
      if (!res.ok) continue;
      const text = await res.text();
      if (!text.trim()) continue;
      const json = JSON.parse(text);
      const list = json.aweme_list;
      if (!Array.isArray(list) || !list.length) continue;
      const hit = list.find((item) => String(item?.aweme_id) === id);
      if (hit) return hit;
    } catch {
    }
  }
  return null;
}
function looksLikeDetail(node) {
  const hasMedia = node.video && typeof node.video === "object" || Array.isArray(node.images) && node.images.length > 0;
  if (!hasMedia) return false;
  return typeof node.desc === "string" || typeof node.aweme_id === "string" || typeof node.awemeId === "string" || node.author !== void 0 || node.authorInfo !== void 0;
}
function findDetailNode(node, depth = 0) {
  if (!node || typeof node !== "object" || depth > 8) return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findDetailNode(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const obj = node;
  if (looksLikeDetail(obj)) return obj;
  for (const key of Object.keys(obj)) {
    const found = findDetailNode(obj[key], depth + 1);
    if (found) return found;
  }
  return null;
}
function extractJsonFromHtml(html) {
  const renderStart = '<script id="RENDER_DATA" type="application/json">';
  const posStart = html.indexOf(renderStart);
  if (posStart >= 0) {
    const jsonStr = html.slice(posStart + renderStart.length);
    const posEnd = jsonStr.indexOf("</script>");
    if (posEnd >= 0) {
      try {
        const decoded = decodeURIComponent(jsonStr.slice(0, posEnd));
        const data = JSON.parse(decoded);
        if (data.app?.videoDetail) return data.app.videoDetail;
      } catch {
      }
    }
  }
  const routerJson = extractBalancedJsonFrom(html, "window._ROUTER_DATA");
  if (routerJson) {
    try {
      const json = JSON.parse(routerJson);
      const loaderData = json.loaderData;
      if (loaderData) {
        for (const key of Object.keys(loaderData)) {
          const page = loaderData[key];
          if (page?.videoInfoRes?.item_list?.[0]) {
            return page.videoInfoRes.item_list[0];
          }
        }
        const found = findDetailNode(loaderData);
        if (found) return found;
      }
    } catch {
    }
  }
  return null;
}
function pickBestPlayUrl(candidates) {
  if (!candidates.length) return null;
  let v26Link = null;
  for (const candidate of candidates) {
    if (candidate.includes("v3-web")) return candidate;
    if (candidate.includes("v26-web")) v26Link = candidate;
  }
  if (v26Link) return v26Link.replace(/:\/\/([^/]+)/, "://v26-luna.douyinvod.com");
  return candidates[0];
}
function isAnimatedImageUrl(url) {
  const u = String(url || "").toLowerCase();
  if (!u) return false;
  if (u.includes(".gif")) return true;
  if (u.includes("awebp") || u.includes("animated")) return true;
  if (u.includes("lqen") || u.includes("livephoto") || u.includes("live_photo")) return true;
  return false;
}
function collectImageUrls(img) {
  const out = [];
  const lists = [img.url_list, img.urlList, img.download_url_list, img.downloadUrlList];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const s = String(item || "").trim();
      if (s && !out.includes(s)) out.push(s);
    }
  }
  return out;
}
function pickImageUrl(img) {
  const all = collectImageUrls(img);
  if (!all.length) return "";
  const animated = all.find((u) => isAnimatedImageUrl(u));
  if (animated) return animated;
  const clean = all.find((u) => !isWatermarkedUrl(u));
  return clean || all[0];
}
function isWatermarkedUrl(url) {
  const u = String(url || "");
  if (!u) return false;
  if (/playwm/i.test(u)) return true;
  if (/[?&]watermark=(1|true)(?=[&#]|$)/i.test(u)) return true;
  if (/tplv-dy-water/i.test(u)) return true;
  return false;
}
function stripWatermark(url) {
  let u = String(url || "");
  if (!u) return "";
  u = u.replace(/playwm/gi, "play");
  u = u.replace(/([?&]watermark=)(?:1|true)(?=[&#]|$)/gi, (_m, prefix) => `${prefix}0`);
  return u;
}
function cdnRank(url) {
  if (url.includes("v3-web")) return 0;
  if (url.includes("v26-web")) return 1;
  return 2;
}
function buildPlayApiUrl(videoInfo) {
  const fromPlayAddr = videoInfo.play_addr?.uri;
  const fromCamel = videoInfo.playAddr?.uri;
  const uri = [fromPlayAddr, fromCamel, videoInfo.uri].find((v) => typeof v === "string" && v);
  if (!uri) return null;
  return `https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodeURIComponent(String(uri))}&ratio=1080p&line=0`;
}
function extractLiveVideoUrl(videoInfo) {
  if (!videoInfo || typeof videoInfo !== "object") return null;
  const candidates = [];
  const push = (value, weight) => {
    const s = typeof value === "string" ? value.trim() : "";
    if (s) candidates.push({ url: s, weight });
  };
  const pushList = (list, weight) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (typeof item === "string") push(item, weight);
      else if (item && typeof item === "object") push(item.src, weight);
    }
  };
  const playAddr = videoInfo.playAddr;
  if (Array.isArray(playAddr)) {
    for (const addr of playAddr) push(addr?.src, 0);
  } else if (playAddr && typeof playAddr === "object") {
    pushList(playAddr.url_list, 0);
  }
  pushList(videoInfo.play_addr?.url_list, 0);
  for (const key of ["play_addr_h264", "play_addr_265", "play_addr_lowbr"]) {
    pushList(videoInfo[key]?.url_list, 1);
  }
  const bitRates = videoInfo.bit_rate || videoInfo.bitRateList || videoInfo.bit_rate_list;
  if (Array.isArray(bitRates)) {
    for (const rate of bitRates) {
      pushList(rate.play_addr?.url_list, 2);
      const pa2 = rate.playAddr;
      if (Array.isArray(pa2)) for (const a of pa2) push(a?.src, 2);
    }
  }
  push(videoInfo.playApi, 3);
  push(videoInfo.play_api, 3);
  if (videoInfo.download_addr && typeof videoInfo.download_addr === "object") {
    pushList(videoInfo.download_addr.url_list, 9);
  }
  let media = candidates.filter((c) => !/ies-music|\/obj\/ies-music\//i.test(c.url));
  if (!media.length) media = candidates;
  if (!media.length) return null;
  const score = (c) => (isWatermarkedUrl(c.url) ? 1e3 : 0) + c.weight * 10 + cdnRank(c.url);
  media.sort((a, b) => score(a) - score(b));
  const best = media[0];
  let url = stripWatermark(best.url);
  if (url.includes("v26-web")) url = url.replace(/:\/\/([^/]+)/, "://v26-luna.douyinvod.com");
  if (isWatermarkedUrl(url) || best.weight >= 9) {
    const clean = buildPlayApiUrl(videoInfo);
    if (clean) return clean;
  }
  return url;
}
function extractImageLiveVideo(img) {
  const nested = img.video || img.live_photo || img.livePhoto || img.clip || {};
  let url = extractLiveVideoUrl(nested);
  if (!url && typeof img.video === "string") url = img.video;
  if (!url && typeof img.live_video_url === "string") url = img.live_video_url;
  return url ? stripWatermark(url) : null;
}
function extractHighestQualityVideo(detail) {
  let url = null;
  const backup = [];
  const video = detail.video;
  const bitRateList = video?.bitRateList ?? video?.bit_rate ?? video?.bit_rate_list;
  if (Array.isArray(bitRateList) && bitRateList.length) {
    const sorted = [...bitRateList].sort(
      (a, b) => (Number(b.bitRate ?? b.bit_rate) || 0) - (Number(a.bitRate ?? a.bit_rate) || 0)
    );
    for (const rateItem of sorted) {
      const candidates = [];
      const playAddr = rateItem.playAddr;
      if (Array.isArray(playAddr)) {
        for (const pa of playAddr) {
          if (pa.src) candidates.push(pa.src);
        }
      } else {
        const playAddrSnake = rateItem.play_addr;
        if (playAddrSnake?.url_list) candidates.push(...playAddrSnake.url_list);
      }
      if (!candidates.length) continue;
      const cleanOnes = candidates.filter((c) => !isWatermarkedUrl(c));
      const pool = cleanOnes.length ? cleanOnes : candidates;
      const currentBest = pickBestPlayUrl(pool);
      if (!url && currentBest) url = currentBest;
      for (let candidate of pool) {
        if (candidate.includes("v26-web")) {
          candidate = candidate.replace(/:\/\/([^/]+)/, "://v26-luna.douyinvod.com");
        }
        candidate = stripWatermark(candidate);
        if (candidate !== url && !backup.includes(candidate)) backup.push(candidate);
      }
      if (url && backup.length) break;
    }
  }
  if (!url && video) {
    const uri = video.uri;
    const playApi = video.playApi ?? video.play_addr?.url_list?.[0];
    if (playApi) {
      url = stripWatermark(playApi);
    } else if (uri) {
      url = `https://aweme.snssdk.com/aweme/v1/play/?video_id=${encodeURIComponent(uri)}&ratio=720p&line=0`;
    }
    const urlList = video.play_addr?.url_list ?? [];
    for (let i = 1; i < urlList.length; i++) {
      backup.push(stripWatermark(urlList[i]));
    }
  }
  if (url) url = stripWatermark(url);
  if (url && isWatermarkedUrl(url) && video) {
    const clean = buildPlayApiUrl(video);
    if (clean) url = clean;
  }
  return { url, backup };
}
function extractCover(detail) {
  const video = detail.video;
  let cover = "";
  const originCover = video?.originCover;
  const originCoverSnake = video?.origin_cover;
  if (originCover?.urlList?.[0]) cover = originCover.urlList[0];
  else if (originCoverSnake?.url_list?.[0]) cover = originCoverSnake.url_list[0];
  else if (typeof video?.originCover === "string") cover = video.originCover;
  else if (Array.isArray(video?.originCoverUrlList) && video.originCoverUrlList[0]) {
    cover = String(video.originCoverUrlList[0]);
  }
  if (!cover && video) {
    const coverObj = video.cover;
    if (typeof coverObj === "string") cover = coverObj;
    else cover = coverObj?.urlList?.[0] ?? coverObj?.url_list?.[0] ?? "";
  }
  const detailCover = detail.cover;
  if (!cover && detailCover?.url_list?.[0]) cover = detailCover.url_list[0];
  if (!cover && video) {
    const dynamicCover = video.dynamicCover;
    const dynamicCoverSnake = video.dynamic_cover;
    cover = dynamicCover?.urlList?.[0] ?? dynamicCoverSnake?.url_list?.[0] ?? "";
  }
  return cover;
}
function extractDyTags(detail, desc) {
  const tags = [];
  const push = (t) => {
    const s = typeof t === "string" ? t.trim() : "";
    if (s && !tags.includes(s)) tags.push(s);
  };
  const textExtra = detail.text_extra;
  if (Array.isArray(textExtra)) {
    for (const item of textExtra) push(item.hashtag_name || item.name);
  }
  const textExtraCamel = detail.textExtra;
  if (Array.isArray(textExtraCamel)) {
    for (const item of textExtraCamel) push(item.hashtagName || item.name);
  }
  const chaList = detail.cha_list;
  if (Array.isArray(chaList)) {
    for (const item of chaList) push(item.cha_name);
  }
  const videoTag = detail.video_tag;
  if (Array.isArray(videoTag)) {
    for (const item of videoTag) push(item.tag_name);
  }
  for (const m of desc.matchAll(/#([^\s#]+)/g)) push(m[1]);
  return tags;
}
function extractDyStats(detail) {
  const s = detail.statistics || detail.stats || {};
  const n = (v) => {
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
  };
  return {
    views: n(s.play_count ?? s.playCount ?? s.view_count ?? detail.playCount),
    likes: n(s.digg_count ?? s.diggCount ?? s.like_count ?? s.admire_count),
    comments: n(s.comment_count ?? s.commentCount),
    shares: n(s.share_count ?? s.shareCount),
    favorites: n(s.collect_count ?? s.collectCount ?? s.forward_count)
  };
}
function normalizeDuration(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return ms / 1e3;
}
function formatData(detail) {
  const authorInfo = detail.authorInfo;
  const author = detail.author;
  const music = detail.music;
  const video = detail.video;
  const desc = detail.desc ?? "";
  const result = {
    type: "unknown",
    title: desc,
    desc,
    author: {
      name: authorInfo?.nickname ?? author?.nickname ?? "",
      id: String(authorInfo?.uid ?? author?.uid ?? ""),
      avatar: authorInfo?.avatarUri ?? (author?.avatar_thumb?.url_list?.[0] ?? "")
    },
    cover: extractCover(detail),
    url: null,
    // 部分响应把 duration 放在顶层而不是 video 下，两处都兜
    duration: normalizeDuration(video?.duration ?? detail.duration),
    create_time: Number(detail.createTime ?? detail.create_time) || void 0,
    video_backup: null,
    images: [],
    live_photo: [],
    music: {
      title: music?.musicName ?? music?.title ?? "",
      author: music?.ownerNickname ?? music?.author ?? "",
      url: music?.playUrl?.uri ?? music?.play_url?.uri ?? "",
      cover: music?.coverThumb?.urlList?.[0] ?? music?.cover_thumb?.url_list?.[0] ?? ""
    },
    tags: extractDyTags(detail, desc),
    stats: extractDyStats(detail)
  };
  const imagePostInfo = detail.image_post_info;
  const images = (Array.isArray(detail.images) ? detail.images : void 0) ?? (Array.isArray(imagePostInfo?.images) ? imagePostInfo.images : void 0) ?? (Array.isArray(imagePostInfo?.image_list) ? imagePostInfo.image_list : void 0);
  if (Array.isArray(images) && images.length) {
    result.type = "image";
    let animatedCount = 0;
    for (const img of images) {
      const imgUrl = pickImageUrl(img);
      if (imgUrl) {
        result.images.push(imgUrl);
        if (isAnimatedImageUrl(imgUrl)) animatedCount++;
      }
      const liveVideoUrl = extractImageLiveVideo(img);
      if (liveVideoUrl) {
        result.live_photo.push({ image: imgUrl || liveVideoUrl, video: liveVideoUrl });
      }
    }
    const descHint = /动图|实况|live\s*photo/i.test(result.desc || result.title || "");
    if (result.live_photo.length) {
      result.type = "live";
    } else if (animatedCount > 0 || descHint) {
      result.type = "animated";
      result.live_photo = result.images.map((image) => ({ image, video: "" }));
    }
    if (!result.cover && result.images.length) result.cover = result.images[0];
    if (!result.cover && result.live_photo.length) result.cover = result.live_photo[0].image;
  } else {
    result.type = "video";
    const videoInfo = extractHighestQualityVideo(detail);
    result.url = videoInfo.url;
    result.video_backup = videoInfo.backup.length ? videoInfo.backup : null;
    result.video_id = video?.uri ?? "";
  }
  return output(200, "解析成功", result);
}
async function parse2(urlInput) {
  let url = cleanUrlTail(stripTags(extractDouyinUrl(urlInput)));
  if (!url) return output(400, "请输入抖音链接");
  try {
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      return output(400, "链接格式错误");
    }
    if (host === "v.douyin.com" || !url.includes("douyin.com") || !extractId(url)) {
      url = await getRealUrl(url);
    }
    const id = extractId(url);
    if (!id) {
      return output(400, `链接格式错误，无法提取ID。处理后的链接: ${url}`);
    }
    const deadline = createDeadline(35 * 1e3);
    const api = await fetchDetailByApi(id, deadline);
    let detail = api.detail ?? null;
    const filterMsg = api.filterMsg ?? "";
    if (!detail) detail = await fetchDetailByFeed(id, deadline);
    if (!detail) detail = await fetchDetailById(url, id, deadline);
    if (!detail) {
      if (filterMsg) return output(404, `解析失败：${filterMsg}`);
      const routes = "详情接口、移动端 Feed、分享页 三条路线都失败";
      if (deadline.expired()) return output(504, `解析失败：抖音响应太慢，已到总时限（${routes}）`);
      return output(404, `解析失败：${routes}（作品可能未收录，或链接已失效）`);
    }
    return formatData(detail);
  } catch (e) {
    return output(500, e instanceof Error ? e.message : "解析失败");
  }
}

// vendor/media-parser-ts/toutiao.ts
var MOBILE_UA2 = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
function str(v) {
  return v == null ? "" : typeof v === "string" ? v : String(v);
}
function num2(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : void 0;
}
function decodeHtml(s) {
  return s.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0?39;/gi, "'");
}
function extractToutiaoId(text) {
  const s = String(text || "");
  if (!/(?:^|\/\/)(?:[\w-]+\.)*toutiao\.com\//i.test(s)) return null;
  const patterns = [
    /\/article\/(\d+)/i,
    /\/video\/(\d+)/i,
    /\/i(\d+)(?:[/?]|$)/i,
    /\/w\/(\d+)/i,
    /\/group\/(\d+)/i,
    /\/item\/(\d+)/i,
    /[?&](?:item_id|group_id)=(\d+)/i
  ];
  for (const re of patterns) {
    const m = re.exec(s);
    if (m) return m[1];
  }
  return null;
}
function cleanToutiaoDescription(content) {
  if (typeof content !== "string" || !content) return void 0;
  let s = content.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(?:p|div|section|li|h[1-6]|blockquote)>/gi, "\n").replace(/<[^>]*>/g, "");
  s = decodeHtml(s).replace(/\xa0/g, " ");
  const lines = s.split(/\r?\n/).map((line) => line.replace(/[\t\f\v ]+/g, " ").trim()).filter(Boolean);
  return lines.join("\n") || void 0;
}
function normalizeToutiaoArticle(raw) {
  const source = raw?.articleInfo;
  if (!source || typeof source !== "object") return null;
  const info = { ...source };
  const threadBase = source.thread?.threadBase ?? {};
  if (threadBase && Object.keys(threadBase).length) {
    if (!info.title) {
      const seo = str(raw.seoTDK?.title).replace(/-今日头条\s*$/, "").trim();
      info.title = seo || threadBase.title;
    }
    if (!info.content) info.content = threadBase.content || threadBase.richContent;
    if (!info.mediaUser && threadBase.user?.info) {
      info.mediaUser = {
        screenName: threadBase.user.info.name,
        avatarUrl: threadBase.user.info.avatarUrl
      };
    }
    info.threadImageList = (threadBase.largeImageList || threadBase.originImageList || []).filter((img) => img && typeof img === "object" && str(img.url)).map((img) => decodeHtml(str(img.url)));
  }
  if (!info.title && raw.seoTDK?.title) {
    info.title = str(raw.seoTDK.title).replace(/-今日头条\s*$/, "").trim();
  }
  return info;
}
function collectToutiaoImages(info) {
  const images = [];
  for (const url of info?.threadImageList ?? []) {
    if (typeof url === "string" && url) images.push(decodeHtml(url));
  }
  const content = info?.content;
  if (typeof content === "string") {
    for (const m of content.matchAll(/<img\b[^>]*?(?:src|data-src)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
      images.push(decodeHtml(m[1]));
    }
  }
  return [...new Set(images.filter(Boolean))];
}
function selectBestVodUrl(vodData) {
  const list = Array.isArray(vodData?.PlayInfoList) ? vodData.PlayInfoList : [];
  const valid = list.filter((p) => p && typeof p === "object" && (str(p.MainPlayUrl) || str(p.BackupPlayUrl))).sort((a, b) => (num2(b.Bitrate) ?? 0) - (num2(a.Bitrate) ?? 0));
  if (valid.length) {
    const best = valid[0];
    return str(best.MainPlayUrl || best.BackupPlayUrl) || null;
  }
  return null;
}
function renderDataScript(html) {
  const m = /<script\b[^>]*id=["']RENDER_DATA["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!m) return null;
  try {
    return JSON.parse(decodeURIComponent(m[1].trim()));
  } catch {
    return null;
  }
}
function vodTokenUrl(token) {
  if (typeof token !== "string" || !token) return null;
  try {
    const decoded = JSON.parse(Buffer.from(token, "base64").toString("utf8"));
    const query = str(decoded.GetPlayInfoToken);
    return query ? `https://vod.bytedanceapi.com/?${query}` : null;
  } catch {
    return null;
  }
}
async function fetchVodData(token) {
  const url = vodTokenUrl(token);
  if (!url) return null;
  try {
    const res = await fetchWithTimeout(url, {
      method: "GET",
      headers: { "User-Agent": MOBILE_UA2 }
    });
    const json = await res.json();
    return json?.Result?.Data ?? null;
  } catch {
    return null;
  }
}
function buildResult(info, vod, id) {
  const url = selectBestVodUrl(vod ?? {}) || str(info?.playUrlList?.[0]?.mainUrl || info?.playUrlList?.[0]?.backupUrl) || null;
  const images = collectToutiaoImages(info);
  const title = str(info?.title);
  const user = info?.mediaUser ?? {};
  const desc = cleanToutiaoDescription(info?.content) ?? "";
  const type = url ? "video" : images.length ? "image" : "unknown";
  return {
    code: 200,
    msg: "解析成功",
    data: {
      type,
      title,
      desc,
      author: {
        name: str(user.screenName || info?.userName || info?.source),
        id: str(user.id || info?.creatorUid),
        avatar: decodeHtml(str(user.avatarUrl))
      },
      cover: decodeHtml(str(info?.posterUrl || vod?.CoverUrl)),
      url: url ? decodeHtml(url) : null,
      duration: num2(info?.videoDuration) ?? null,
      create_time: num2(info?.publishTime),
      video_backup: null,
      images,
      live_photo: [],
      music: { title: "", author: "", url: "", cover: "" },
      tags: Array.isArray(info?.tags) ? info.tags.map(str).filter(Boolean) : [],
      stats: {
        views: num2(info?.videoPlayCount || info?.impressionCount) ?? 0,
        likes: num2(info?.diggCount) ?? 0,
        comments: num2(info?.commentCount) ?? 0,
        shares: num2(info?.repostCount) ?? 0,
        favorites: num2(info?.repinCount) ?? 0
      }
    }
  };
}
async function parse3(text) {
  const id = extractToutiaoId(text);
  if (!id) return { code: 400, msg: "链接格式错误，无法提取头条作品 ID" };
  const primary = /\/article\//i.test(text) ? `https://m.toutiao.com/article/${id}/` : `https://m.toutiao.com/video/${id}/`;
  const candidates = [
    primary,
    `https://m.toutiao.com/w/${id}/`,
    `https://m.toutiao.com/i${id}/`,
    `https://m.toutiao.com/group/${id}/`,
    `https://m.toutiao.com/item/${id}/`
  ];
  for (const target of candidates) {
    try {
      const html = await fetchText(target, {
        headers: {
          "User-Agent": MOBILE_UA2,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh-Hans;q=0.9"
        }
      }, MOBILE_UA2);
      const raw = renderDataScript(html);
      if (!raw) continue;
      const info = normalizeToutiaoArticle(raw);
      if (!info) continue;
      const vod = await fetchVodData(info.playAuthTokenV2);
      const result = buildResult(info, vod, id);
      if (result.data?.url || result.data?.images.length || result.data?.desc) return result;
    } catch {
    }
  }
  const fallback = await parse2(`https://www.douyin.com/video/${id}`);
  if (fallback.code === 200 && fallback.data) {
    return {
      code: 200,
      msg: fallback.msg,
      data: { ...fallback.data, type: fallback.data.type === "unknown" ? "unknown" : fallback.data.type }
    };
  }
  return { code: 404, msg: "头条解析失败：SSR 与抖音兜底均未取到素材" };
}

// vendor/media-parser-ts/xhs.ts
var ALLOWED_DOMAINS = [
  // 主站：国内 + 国际版
  "xiaohongshu.com",
  "rednote.com",
  // 短链：老的一组 + 新的一组，.com / .cn 都要
  "xhslink.com",
  "xhslink.cn",
  "xhsurl.com",
  "xhsurl.cn",
  "xhs.com",
  // CDN：图片 / 视频 / 头像直链与跳转目标都会落在这两个域
  "xhscdn.com",
  "xhscdn.cn"
];
var BACKUP_UA = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0";
function extractId2(url) {
  const patterns = [
    /discovery\/item\/([a-zA-Z0-9]+)/,
    /explore\/([a-zA-Z0-9]+)/,
    /item\/([a-zA-Z0-9]+)/,
    /note\/([a-zA-Z0-9]+)/
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  return null;
}
async function getRealUrl2(url) {
  try {
    const res = await fetchWithTimeout(url, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": EDGE_USER_AGENT }
    });
    const location = res.headers.get("location");
    if (location) {
      const loc = location;
      if (extractId2(loc)) return loc;
      return loc;
    }
  } catch {
  }
  return followRedirect(url, EDGE_USER_AGENT, (u) => isAllowedDomain(u, ALLOWED_DOMAINS));
}
async function requestPage2(url, userAgent = EDGE_USER_AGENT) {
  if (!isAllowedDomain(url, ALLOWED_DOMAINS)) return false;
  try {
    return await fetchText(
      url,
      {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
          "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8,en-GB;q=0.7,en-US;q=0.6"
        }
      },
      userAgent
    );
  } catch {
    return false;
  }
}
function processImageUrl(url) {
  if (!url) return "";
  const notesMatch = url.match(/\/([a-zA-Z0-9_]+)\/([a-zA-Z0-9]+)!/);
  if (notesMatch) {
    const dir = notesMatch[1];
    if (!/^[a-f0-9]{32}$/.test(dir) && !/^\d+$/.test(dir)) {
      return `https://sns-img-hw.xhscdn.com/${dir}/${notesMatch[2]}?imageView2/2/w/1080/format/jpg`;
    }
  }
  const shortMatch = url.match(/(notes_pre_post|spectrum|notes_uhdr)\/([a-zA-Z0-9]+)/);
  if (shortMatch) {
    return `https://sns-img-hw.xhscdn.com/${shortMatch[1]}/${shortMatch[2]}?imageView2/2/w/1080/format/jpg`;
  }
  const bangMatch = url.match(/\/([a-zA-Z0-9]+)!/);
  if (bangMatch) {
    return `https://ci.xiaohongshu.com/${bangMatch[1]}?imageView2/2/w/1080/format/jpg`;
  }
  return url.replace(/^http:\/\//i, "https://");
}
function formatNoteData(note) {
  let type = note.type ?? "unknown";
  if (type === "normal") type = "image";
  let coverUrl = "";
  const imageList = note.imageList;
  if (imageList?.length) {
    const firstImage = imageList[0];
    coverUrl = firstImage.urlPre || firstImage.urlDefault || firstImage.url || "";
  }
  const videoObj = note.video;
  const videoImage = videoObj?.image;
  if (!coverUrl && type === "video" && videoImage?.thumbnailFileid) {
    coverUrl = `https://sns-img-hw.xhscdn.com/${videoImage.thumbnailFileid}`;
  }
  const cover = note.cover;
  if (!coverUrl && cover?.url) {
    coverUrl = cover.url;
  }
  if (!coverUrl && cover?.fileId) {
    coverUrl = `https://sns-img-hw.xhscdn.com/${cover.fileId}?imageView2/2/w/1080/format/jpg`;
  }
  const user = note.user;
  const interact = note.interactInfo || note.interact_info || {};
  const num3 = (v) => {
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
  };
  const tags = [];
  const pushTag = (t) => {
    const s = typeof t === "string" ? t.trim() : "";
    if (s && !tags.includes(s)) tags.push(s);
  };
  const tagList = note.tagList || note.tag_list || note.hashTag || note.hash_tag;
  if (Array.isArray(tagList)) {
    for (const item of tagList) {
      if (typeof item === "string") pushTag(item);
      else pushTag(item?.name || item?.tagName);
    }
  }
  const desc = note.desc ?? "";
  for (const m of desc.matchAll(/#([^\s#【】\[\]]+)/g)) pushTag(m[1]);
  const result = {
    类型: type,
    标题: note.title ?? "",
    描述: desc,
    作者: {
      名称: user?.nickname ?? user?.nickName ?? "",
      ID: user?.userId ?? "",
      头像: user?.avatar ?? ""
    },
    封面: processImageUrl(coverUrl),
    视频链接: null,
    图片: [],
    实况图: [],
    标签: tags,
    点赞: num3(interact.likedCount ?? interact.liked_count ?? interact.likeCount),
    收藏: num3(interact.collectedCount ?? interact.collected_count ?? interact.collectCount),
    评论: num3(interact.commentCount ?? interact.comment_count),
    分享: num3(interact.shareCount ?? interact.share_count),
    浏览: num3(interact.viewCount ?? interact.view_count ?? note.viewCount)
  };
  if (result.类型 === "video" && videoObj) {
    const streams = [];
    const media = videoObj.media;
    if (media?.stream?.h265) {
      for (const stream of media.stream.h265) {
        streams.push({ ...stream, _codec: "h265" });
      }
    }
    if (media?.stream?.h264) {
      for (const stream of media.stream.h264) {
        streams.push({ ...stream, _codec: "h264" });
      }
    }
    if (streams.length) {
      streams.sort((a, b) => {
        if (a._codec !== b._codec) {
          if (a._codec === "h264") return -1;
          if (b._codec === "h264") return 1;
        }
        const bitrateA = a.avgBitrate ?? a.videoBitrate ?? 0;
        const bitrateB = b.avgBitrate ?? b.videoBitrate ?? 0;
        return bitrateB - bitrateA;
      });
      result.视频链接 = toHttps(streams[0].masterUrl ?? null);
      if (streams.length > 1) {
        result.备用视频链接 = toHttps(streams[1].masterUrl ?? null);
      }
    }
    const consumer = videoObj.consumer;
    if (!result.视频链接 && consumer?.originVideoKey) {
      result.视频链接 = `https://sns-video-bd.xhscdn.com/${consumer.originVideoKey}`;
    }
  }
  if (imageList?.length) {
    for (const img of imageList) {
      const imageUrl = img.url || img.urlDefault || img.urlPre;
      if (imageUrl) {
        result.图片.push(processImageUrl(imageUrl));
      }
      const stream = img.stream;
      let liveVideoUrl = null;
      if (stream?.h264?.[0]?.masterUrl) {
        liveVideoUrl = stream.h264[0].masterUrl;
      } else if (stream?.h265?.[0]?.masterUrl) {
        liveVideoUrl = stream.h265[0].masterUrl;
      }
      if (liveVideoUrl) {
        result.实况图.push({
          图片: processImageUrl(imageUrl ?? ""),
          视频: toHttps(liveVideoUrl) ?? ""
        });
      }
    }
    if (result.实况图.length) {
      result.类型 = "live";
    }
  }
  return result;
}
function extractJson(html, id) {
  const pattern = /<script>\s*window\.__INITIAL_STATE__\s*=\s*({[\s\S]*?})<\/script>/i;
  const match = html.match(pattern);
  if (!match) return null;
  const jsonStr = match[1].replace(/undefined/g, "null");
  let json;
  try {
    json = JSON.parse(jsonStr);
  } catch {
    return null;
  }
  const noteRoot = json.note;
  let note = noteRoot?.noteDetailMap?.[id]?.note ?? null;
  if (!note) {
    const noteData = json.noteData;
    note = noteData?.data?.noteData ?? null;
  }
  if (note) {
    return formatNoteData(note);
  }
  return null;
}
function extractXsecToken(...sources) {
  for (const src of sources) {
    const s = String(src || "");
    if (!s) continue;
    const queryMatch = s.match(/[?&]xsec_token=([^&\s"']+)/i);
    if (queryMatch?.[1]) return queryMatch[1];
    const jsonMatch = s.match(/"xsec_token"\s*:\s*"([^"]+)"/);
    if (jsonMatch?.[1]) return jsonMatch[1];
    const legacyMatch = s.match(/token=(.*?)&/);
    if (legacyMatch?.[1]) return legacyMatch[1];
  }
  return "";
}
var NOTE_HOSTS = ["xiaohongshu.com", "www.xiaohongshu.com", "rednote.com", "www.rednote.com"];
function toHttps(u) {
  if (!u) return null;
  return u.replace(/^http:\/\//i, "https://");
}
async function tryParseWithToken(url, id, response, preferHost) {
  const token = extractXsecToken(url, response);
  if (!token) return null;
  const hosts = preferHost.includes("rednote") ? ["www.rednote.com", "www.xiaohongshu.com"] : ["www.xiaohongshu.com", "www.rednote.com"];
  for (const host of hosts) {
    for (const source of ["pc_search", "pc_feed"]) {
      const webUrl = `https://${host}/explore/${id}?xsec_token=${token}&xsec_source=${source}`;
      const webResponse = await requestPage2(webUrl, EDGE_USER_AGENT);
      if (webResponse) {
        const data = extractJson(webResponse, id);
        if (data) return data;
      }
    }
  }
  const apiUrl = `https://${hosts[0]}/discovery/item/${id}?app_platform=android&ignoreEngage=true&app_version=8.69.5&share_from_user_hidden=true&xsec_source=app_share&type=video&xsec_token=${token}`;
  const apiResponse = await requestPage2(apiUrl, EDGE_USER_AGENT);
  if (!apiResponse) return null;
  return extractJson(apiResponse, id);
}
var XHS_URL_PATTERNS = [
  // 短链：xhslink.com|cn / xhsurl.com|cn / xhs.com（App 分享默认就是这种）
  /https?:\/\/(?:(?:xhslink|xhsurl)\.(?:com|cn)|xhs\.com)\/[A-Za-z0-9_\-/.?=&%#~]+/i,
  // 主站完整链接：国内 xiaohongshu.com / 国际版 rednote.com（常带 xsec_token 一长串 query）
  /https?:\/\/(?:[\w-]+\.)?(?:xiaohongshu|rednote)\.com\/[A-Za-z0-9_\-/.?=&%#~]+/i
];
function extractXhsUrl(text) {
  const s = String(text || "");
  for (const p of XHS_URL_PATTERNS) {
    const m = s.match(p);
    if (m) return m[0];
  }
  return s;
}
function hasXhsUrl(text) {
  const s = String(text || "");
  return XHS_URL_PATTERNS.some((p) => p.test(s));
}
async function parse4(urlInput) {
  try {
    let url = cleanUrlTail(stripTags2(extractXhsUrl(urlInput.trim())));
    if (!url) {
      throw new Error("请输入小红书链接");
    }
    if (!isAllowedDomain(url, ALLOWED_DOMAINS)) {
      throw new Error(
        hasXhsUrl(urlInput) ? `不支持的小红书链接：${url}` : "没找到小红书链接，请把带 xiaohongshu.com / rednote.com / xhslink / xhsurl 的链接粘贴进来"
      );
    }
    url = url.replace(/^https?:\/\/xhs\.com\//i, "https://xhslink.com/");
    const domain = new URL(url).hostname;
    let id;
    if (NOTE_HOSTS.includes(domain)) {
      id = extractId2(url);
    } else {
      url = await getRealUrl2(url);
      id = extractId2(url);
    }
    if (!id) {
      throw new Error(`链接格式错误，无法提取ID。处理后的链接: ${url}`);
    }
    let response = await requestPage2(url, EDGE_USER_AGENT);
    if (!response) {
      throw new Error("解析失败：分享页抓取失败（请求被拒或超时）");
    }
    let data = extractJson(response, id);
    if (!data) {
      response = await requestPage2(url, BACKUP_UA) || response;
      data = extractJson(response, id);
    }
    if (!data) {
      let host = domain;
      try {
        host = new URL(url).hostname || domain;
      } catch {
      }
      data = await tryParseWithToken(url, id, response, host);
    }
    if (data) {
      return { success: true, data };
    }
    throw new Error(
      "解析失败：页面里没有可用的 __INITIAL_STATE__ 笔记数据，带 xsec_token 的详情接口也没取到（通常是被风控，或页面结构已变更）"
    );
  } catch (e) {
    return {
      success: false,
      error: e instanceof Error ? e.message : "解析失败",
      code: 400
    };
  }
}
function stripTags2(text) {
  return text.replace(/<[^>]*>/g, "");
}

// vendor/media-parser-ts/ks.ts
var USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1 Edg/122.0.0.0";
var ALLOWED_DOMAINS2 = [
  "kuaishou.com",
  "kuaishouapp.com",
  "gifshow.com",
  "chenzhongtech.com",
  "kwimgs.com",
  "yximgs.com",
  "ksapisrv.com"
];
function extractKuaishouUrl(text) {
  const shortMatch = text.match(/https?:\/\/v\.kuaishou\.com\/[\w-]+/i);
  if (shortMatch) return shortMatch[0].trim();
  const anyMatch = text.match(/https?:\/\/[^\s]*kuaishou\.com[^\s]*/i);
  if (anyMatch) return anyMatch[0].trim().replace(/[^\w\-./?=&:#]+$/i, "");
  return text.trim();
}
async function getRedirectedUrl(url) {
  try {
    return await followRedirect(url, USER_AGENT, (u) => isAllowedDomain(u, ALLOWED_DOMAINS2));
  } catch {
    return null;
  }
}
async function curlRequest(url) {
  try {
    return await fetchText(
      url,
      {
        headers: {
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
          "Accept-Language": "zh-CN,zh;q=0.9",
          "Cache-Control": "no-cache",
          Pragma: "no-cache",
          "Upgrade-Insecure-Requests": "1"
        }
      },
      USER_AGENT
    );
  } catch {
    return false;
  }
}
function extractContentIdAndType(url) {
  const patterns = {
    "short-video": /short-video\/([^?]+)/,
    "long-video": /long-video\/([^?]+)/,
    photo: /photo\/([^?]+)/
  };
  for (const [type, pattern] of Object.entries(patterns)) {
    const match = url.match(pattern);
    if (match) return [type, match[1]];
  }
  return ["", ""];
}
var VIDEO_EXT = /\.(mp4|mov|m4v|webm|flv|m3u8)(?:[?#]|$)/i;
function isVideoEntry(path) {
  return VIDEO_EXT.test(path);
}
function cdnUrl(cdnList, fallbackCdn, path) {
  const list = Array.isArray(cdnList) ? cdnList : [];
  const cdn = list[0]?.cdn || fallbackCdn;
  return `https://${cdn}/${String(path || "").replace(/^\/+/, "")}`;
}
function sleep3(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function extractKsMeta(photo, title) {
  const n = (v) => {
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
  };
  const tags = [];
  for (const m of title.matchAll(/#([^\s#]+)/g)) {
    const t = m[1]?.trim();
    if (t && !tags.includes(t)) tags.push(t);
  }
  return {
    like: n(photo.likeCount ?? photo.like_count),
    view: n(photo.viewCount ?? photo.view_count ?? photo.playCount ?? photo.photoViewCount),
    comment: n(photo.commentCount ?? photo.comment_count),
    share: n(photo.shareCount ?? photo.share_count ?? photo.forwardCount),
    tags
  };
}
function filterMediaData(data) {
  const filtered = {};
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith("tusjoh")) continue;
    const item = value;
    if (item.fid !== void 0 || item.photo !== void 0) {
      filtered[key] = value;
    }
  }
  return filtered;
}
function buildMusicInfo(photo) {
  const musicSource = photo.music ?? photo.soundTrack ?? {};
  return {
    name: musicSource.name ?? "",
    artist: musicSource.artist ?? "",
    cover: musicSource.imageUrls?.[0]?.url ?? musicSource.avatarUrls?.[0]?.url ?? "",
    url: musicSource.audioUrls?.[0]?.url ?? ""
  };
}
function parseInitState(pageContent) {
  let jsonString = extractBalancedJsonFrom(pageContent, "window.INIT_STATE");
  if (!jsonString) return null;
  jsonString = jsonString.replace(/;\s*$/, "");
  let data;
  try {
    data = JSON.parse(jsonString);
  } catch {
    let cleaned = jsonString.replace(/\\"/g, '"').replace(
      /"\{"err_msg":"launchApplication:fail"\}"/g,
      '"err_msg","launchApplication:fail"'
    ).replace(
      /"\{"err_msg":"system:access_denied"\}"/g,
      '"err_msg","system:access_denied"'
    );
    try {
      data = JSON.parse(cleaned);
    } catch (e) {
      return { code: 500, msg: `JSON解析错误: ${e instanceof Error ? e.message : "unknown"}` };
    }
  }
  const filteredData = filterMediaData(data);
  if (!Object.keys(filteredData).length) return null;
  const firstItem = Object.values(filteredData)[0];
  const photo = firstItem.photo ?? {};
  const musicInfo = buildMusicInfo(photo);
  const extParams = photo.ext_params;
  const atlasInfo = extParams?.atlas;
  const imageList = atlasInfo?.list ?? [];
  if (imageList.length) {
    const title = photo.caption ?? "";
    const meta = extractKsMeta(photo, title);
    const staticPaths = imageList.filter((p) => !isVideoEntry(p));
    const videoPaths = imageList.filter((p) => isVideoEntry(p));
    const images = staticPaths.map((p) => cdnUrl(atlasInfo?.cdnList, "tx2.a.yximgs.com", p));
    const videos = videoPaths.map((p) => cdnUrl(atlasInfo?.cdnList, "tx2.a.yximgs.com", p));
    const musicPath = String(atlasInfo?.music ?? "");
    const music = {
      name: "",
      artist: "",
      cover: "",
      url: musicPath ? cdnUrl(atlasInfo?.musicCdnList, "txmov2.a.kwimgs.com", musicPath) : ""
    };
    const onlyVideo = images.length === 0 && videos.length > 0;
    return {
      code: 200,
      msg: "success",
      data: {
        type: onlyVideo ? "video" : "image",
        title,
        author: photo.userName ?? "",
        avatar: photo.headUrl ?? "",
        count: imageList.length,
        like: meta.like,
        view: meta.view,
        comment: meta.comment,
        share: meta.share,
        tags: meta.tags,
        time: Number(photo.timestamp) || 0,
        music,
        // 一律 https：面板通过 HTTPS 访问时，明文地址会被浏览器按混合内容拦掉
        images,
        ...!onlyVideo && videos.length ? { liveItems: videos.map((v) => ({ image: "", video: v })) } : {},
        cover: onlyVideo ? photo.coverUrls?.[0]?.url ?? "" : images[0] ?? "",
        url: onlyVideo ? videos[0] ?? "" : images[0] ?? "",
        api: 1
      }
    };
  }
  if (photo.photoType === "SINGLE_PICTURE" || photo.singlePicture === true) {
    const coverUrls = photo.coverUrls;
    const imageUrl = coverUrls?.[0]?.url ?? "";
    if (imageUrl) {
      const title = photo.caption ?? "";
      const meta = extractKsMeta(photo, title);
      return {
        code: 200,
        msg: "解析成功",
        data: {
          type: "image",
          author: photo.userName ?? "",
          avatar: photo.headUrl ?? "",
          like: meta.like,
          view: meta.view,
          comment: meta.comment,
          share: meta.share,
          tags: meta.tags,
          time: Number(photo.timestamp) || 0,
          title,
          cover: imageUrl,
          url: imageUrl,
          images: [imageUrl],
          music: musicInfo
        }
      };
    }
  }
  if (photo.mainMvUrls || photo.photoType === "VIDEO") {
    const mainMvUrls = photo.mainMvUrls;
    let videoUrl = mainMvUrls?.[0]?.url ?? "";
    const manifest = photo.manifest;
    if (!videoUrl) {
      videoUrl = manifest?.adaptationSet?.[0]?.representation?.[0]?.url ?? "";
    }
    if (videoUrl) {
      const coverUrls = photo.coverUrls;
      const title = photo.caption ?? "";
      const meta = extractKsMeta(photo, title);
      return {
        code: 200,
        msg: "解析成功",
        data: {
          type: "video",
          author: photo.userName ?? "",
          avatar: photo.headUrl ?? "",
          like: meta.like,
          view: meta.view,
          comment: meta.comment,
          share: meta.share,
          tags: meta.tags,
          time: Number(photo.timestamp) || 0,
          title,
          cover: coverUrls?.[0]?.url ?? "",
          url: videoUrl,
          music: musicInfo
        }
      };
    }
  }
  return null;
}
function parseApolloState(pageContent, contentId, contentType) {
  let raw = extractBalancedJsonFrom(pageContent, "window.__APOLLO_STATE__");
  if (!raw) return null;
  let cleanedData = raw.replace(/function\s*\([^)]*\)\s*{[^}]*}/g, ":").replace(/,\s*(?=}|])/g, "").replace(/;\(:?\(\)\);/g, "");
  let apolloState;
  try {
    apolloState = JSON.parse(cleanedData);
  } catch {
    return null;
  }
  const videoInfo = apolloState.defaultClient;
  if (!videoInfo) return null;
  const key = `VisionVideoDetailPhoto:${contentId}`;
  const videoData = videoInfo[key];
  if (!videoData) return null;
  let authorData = null;
  for (const k of Object.keys(videoInfo)) {
    if (k.startsWith("VisionVideoDetailAuthor:")) {
      authorData = videoInfo[k];
      break;
    }
  }
  let videoUrl = "";
  if (contentType === "long-video") {
    const manifestH265 = videoData.manifestH265;
    videoUrl = manifestH265?.json?.adaptationSet?.[0]?.representation?.[0]?.backupUrl?.[0] ?? "";
  } else {
    videoUrl = videoData.photoUrl ?? "";
  }
  if (!videoUrl) return null;
  const title = videoData.caption ?? "";
  const meta = extractKsMeta(videoData, title);
  return {
    code: 200,
    msg: "解析成功",
    data: {
      type: contentType === "photo" ? "image" : "video",
      author: authorData?.name ?? "",
      avatar: authorData?.headerUrl ?? "",
      title,
      cover: videoData.coverUrl ?? "",
      url: videoUrl,
      like: meta.like || Number(videoData.likeCount) || 0,
      view: meta.view,
      comment: meta.comment,
      share: meta.share,
      tags: meta.tags,
      time: 0
    }
  };
}
async function parse5(urlInput) {
  const url = cleanUrlTail(extractKuaishouUrl(urlInput));
  if (!url) return { code: 201, msg: "url为空" };
  try {
    const redirectUrl = await getRedirectedUrl(url);
    if (!redirectUrl) return { code: 400, msg: "解析失败：短链跳转失败（v.kuaishou.com 无响应 / 被拦截，或跳转到了非快手域名）" };
    const [contentType, contentId] = extractContentIdAndType(redirectUrl);
    if (!contentId) {
      return { code: 400, msg: `解析失败：无法识别的链接类型（跳转后 ${redirectUrl.slice(0, 80)}）` };
    }
    let fetchFailed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep3(300 + Math.floor(Math.random() * 400));
      const pageContent = await curlRequest(redirectUrl);
      if (pageContent === false) {
        fetchFailed = true;
        continue;
      }
      const result = parseInitState(pageContent) ?? parseApolloState(pageContent, contentId, contentType);
      if (result) return result;
    }
    if (fetchFailed) return { code: 500, msg: "解析失败：分享页抓取失败（请求失败或超时）" };
    return {
      code: 404,
      msg: "解析失败：分享页里没有 INIT_STATE 也没有 Apollo 数据（已重试 3 次，通常是被风控，或页面结构已变更）"
    };
  } catch (e) {
    return { code: 500, msg: e instanceof Error ? e.message : "解析失败" };
  }
}

// vendor/media-parser-ts/http-proxy.ts
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
var DEFAULT_PROXY_URL = "http://127.0.0.1:7897";
function envAnyCase(name) {
  return process.env[name] || process.env[name.toLowerCase()] || process.env[name.toUpperCase()] || void 0;
}
var cachedSystemProxy;
function readWindowsSystemProxy() {
  if (cachedSystemProxy !== void 0) return cachedSystemProxy;
  try {
    if (process.platform !== "win32") {
      cachedSystemProxy = null;
      return null;
    }
    const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings";
    const query = (name) => {
      try {
        return execFileSync("reg", ["query", key, "/v", name], {
          encoding: "utf8",
          timeout: 3e3,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"]
        });
      } catch {
        return "";
      }
    };
    const enableOut = query("ProxyEnable");
    if (!/ProxyEnable[\s\S]*?0x1\b/i.test(enableOut)) {
      cachedSystemProxy = null;
      return null;
    }
    const serverOut = query("ProxyServer");
    const match = /ProxyServer[\s\S]*?REG_SZ\s+(.+)/i.exec(serverOut);
    const raw = (match?.[1] || "").trim();
    if (!raw || /^(off|false|none|direct)$/i.test(raw)) {
      cachedSystemProxy = null;
      return null;
    }
    const picked = raw.includes(";") ? (/(?:^|;)\s*https=([^;]+)/i.exec(raw)?.[1] || /(?:^|;)\s*http=([^;]+)/i.exec(raw)?.[1] || "").trim() : raw;
    cachedSystemProxy = picked && !/^(off|false|none|direct)$/i.test(picked) ? /^[a-z]+:\/\//i.test(picked) ? picked : `http://${picked}` : null;
  } catch {
    cachedSystemProxy = null;
  }
  return cachedSystemProxy ?? null;
}
function getProxyUrl() {
  const raw = (envAnyCase("X_PROXY_URL") || envAnyCase("HTTPS_PROXY") || envAnyCase("HTTP_PROXY") || envAnyCase("ALL_PROXY") || readWindowsSystemProxy() || (process.platform === "win32" ? DEFAULT_PROXY_URL : "")).trim();
  if (!raw || /^(off|false|none|direct)$/i.test(raw)) return null;
  return raw;
}
function proxyConfigured() {
  return getProxyUrl() !== null;
}
function connectTunnel(proxy, host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: proxy.hostname,
      port: Number(proxy.port) || 80,
      method: "CONNECT",
      path: `${host}:${port}`,
      headers: {
        Host: `${host}:${port}`,
        ...proxy.username || proxy.password ? {
          "Proxy-Authorization": `Basic ${Buffer.from(
            `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`
          ).toString("base64")}`
        } : {}
      },
      timeout: timeoutMs
    });
    req.once("connect", (res, socket) => {
      if (res.statusCode === 200) resolve(socket);
      else {
        socket.destroy();
        reject(new Error(`代理 CONNECT 失败（HTTP ${res.statusCode}）`));
      }
    });
    req.once("timeout", () => req.destroy(new Error("代理连接超时")));
    req.once("error", reject);
    req.end();
  });
}
async function proxyFetch(url, init = {}) {
  const proxyRaw = getProxyUrl();
  if (!proxyRaw) throw new Error("未配置代理");
  const proxy = new URL(proxyRaw);
  let current = url;
  const maxRedirects = init.maxRedirects ?? 4;
  for (let hop = 0; ; hop++) {
    const target = new URL(current);
    if (target.protocol !== "https:") throw new Error("代理请求仅支持 https 目标");
    const port = Number(target.port) || 443;
    const timeoutMs = init.timeoutMs ?? 15e3;
    const socket = await connectTunnel(proxy, target.hostname, port, timeoutMs);
    try {
      const res = await new Promise((resolve, reject) => {
        const tlsSocket = tls.connect({
          socket,
          servername: target.hostname
        });
        tlsSocket.once("secureConnect", () => {
          const timer = setTimeout(() => reject(new Error("代理请求超时")), timeoutMs);
          const agent = new https.Agent({ keepAlive: false, maxSockets: 1 });
          agent.createConnection = () => tlsSocket;
          const req = https.request(
            target,
            {
              method: init.method ?? "GET",
              headers: init.headers ?? {},
              agent
            },
            (msg) => {
              clearTimeout(timer);
              resolve(msg);
            }
          );
          req.once("error", (e) => {
            clearTimeout(timer);
            reject(e);
          });
          req.end();
        });
        tlsSocket.once("error", reject);
      });
      const status = res.statusCode ?? 0;
      const location = res.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location && hop < maxRedirects) {
        res.destroy();
        const next = new URL(location, target).toString();
        if (init.isAllowedRedirect && !init.isAllowedRedirect(next)) {
          throw new Error(`跳转目标不在白名单：${new URL(next).hostname}`);
        }
        current = next;
        continue;
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) {
        if (v == null) continue;
        if (["transfer-encoding", "content-length", "connection", "keep-alive"].includes(k)) continue;
        headers.set(k, Array.isArray(v) ? v.join(", ") : String(v));
      }
      const body = Readable.toWeb(res);
      return new Response(status === 204 ? null : body, { status, headers });
    } catch (e) {
      socket.destroy();
      throw e;
    }
  }
}
async function proxyFollowRedirect(url, maxHops = 5) {
  let current = url;
  for (let hop = 0; hop < maxHops; hop++) {
    const res = await proxyFetch(current, { maxRedirects: 0, timeoutMs: 15e3 });
    const status = res.status;
    const location = res.headers.get("location");
    res.body?.cancel().catch(() => {
    });
    if ([301, 302, 303, 307, 308].includes(status) && location) {
      current = new URL(location, current).toString();
      continue;
    }
    return current;
  }
  return current;
}

// vendor/media-parser-ts/tg.ts
var ALLOWED_DOMAINS3 = ["t.me", "telegram.me", "telegram.dog", "telegram.org"];
var MEDIA_DOMAINS = ["telesco.pe"];
var DEADLINE_MS = 2e4;
var TITLE_MAX = 80;
function output2(code, msg, data) {
  return data ? { code, msg, data } : { code, msg };
}
function extractTelegramLink(text) {
  const m = String(text || "").match(
    /(?:https?:\/\/)?(?:www\.|m\.)?(?:t\.me|telegram\.me|telegram\.dog)\/[^\s"'<>)\]]*/i
  );
  return m ? m[0] : null;
}
function resolvePostRef(text) {
  const link = extractTelegramLink(text);
  if (!link) return { ok: false, msg: "不是 Telegram 帖子链接" };
  const parts = link.replace(/^https?:\/\//i, "").replace(/^(?:www\.|m\.)?/i, "").replace(/^(?:t\.me|telegram\.me|telegram\.dog)\//i, "").split(/[?#]/)[0].split("/").filter(Boolean);
  if (parts[0]?.toLowerCase() === "s") parts.shift();
  const head = parts[0] ?? "";
  if (head.toLowerCase() === "c") {
    return {
      ok: false,
      msg: "这是私有频道的内部链接（t.me/c/…），公开页面读不到：需要 Telegram 账号（api_id + 登录会话）才能下载"
    };
  }
  if (head.startsWith("+") || head.toLowerCase() === "joinchat") {
    return {
      ok: false,
      msg: "这是群组邀请链接（t.me/+…），不是帖子链接；请改用具体帖子地址（t.me/频道/帖号）"
    };
  }
  const channel = head;
  const id = parts[1] ?? "";
  if (!channel) return { ok: false, msg: "链接里没有频道名" };
  if (!id) {
    return {
      ok: false,
      msg: `这是频道链接（@${channel}），请给具体帖子地址，例如 https://t.me/${channel}/1`
    };
  }
  if (!/^\d{1,20}$/.test(id)) return { ok: false, msg: `帖子编号无效：${id}` };
  if (!/^[A-Za-z0-9_]{3,64}$/.test(channel)) return { ok: false, msg: `频道名无效：${channel}` };
  return { ok: true, channel, id };
}
var NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  middot: "·",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’"
};
function entityChar(code) {
  if (!Number.isFinite(code) || code <= 0 || code > 1114111) return "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return "";
  }
}
function decodeEntities(raw) {
  return String(raw || "").replace(/&#x([0-9a-f]+);/gi, (_m, hex) => entityChar(parseInt(hex, 16))).replace(/&#(\d+);/g, (_m, dec) => entityChar(Number(dec))).replace(
    /&([a-z]+);/gi,
    (whole, name) => NAMED_ENTITIES[name.toLowerCase()] ?? whole
  );
}
function decodeAttr(raw) {
  return decodeEntities(raw).trim();
}
function textOf(html) {
  return decodeEntities(
    String(html || "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")
  ).replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function extractError(html) {
  const m = html.match(/tgme_widget_message_error[^>]*>([\s\S]{0,600}?)<\/div>/i);
  if (!m) return "";
  const text = textOf(m[1]);
  if (!text) return "页面返回了错误";
  if (/not found/i.test(text)) return `${text}（帖子已删除、频道改名，或该频道未公开）`;
  return text;
}
function extractAuthor(html) {
  const m = html.match(/tgme_widget_message_owner_name[^>]*>([\s\S]{0,200}?)<\/a>/i);
  return m ? textOf(m[1]) : "";
}
function extractText(html) {
  const m = html.match(/tgme_widget_message_text[^>]*>([\s\S]{0,8000}?)<\/div>/i);
  return m ? textOf(m[1]) : "";
}
function extractPublishTime(html) {
  const m = html.match(/<time[^>]*datetime="([^"]+)"/i);
  if (!m) return void 0;
  const d = new Date(m[1]);
  if (Number.isNaN(d.getTime())) return void 0;
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function extractDuration(html) {
  const m = html.match(/<time[^>]*duration[^>]*>([\d:]+)<\/time>/i);
  if (!m) return null;
  const parts = m[1].split(":").map(Number);
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}
function extractVideos(html) {
  const out = [];
  for (const m of html.matchAll(/<video[^>]+src="([^"]+)"/gi)) {
    const url = decodeAttr(m[1]);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}
function extractPhotos(html) {
  const out = [];
  for (const m of html.matchAll(
    /tgme_widget_message_photo_wrap[^>]*background-image\s*:\s*url\(['"]?([^'")]+)['"]?\)/gi
  )) {
    const url = decodeAttr(m[1]);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}
function extractVideoThumb(html) {
  const m = html.match(
    /tgme_widget_message_video_thumb[^>]*background-image\s*:\s*url\(['"]?([^'")]+)['"]?\)/i
  );
  return m ? decodeAttr(m[1]) : "";
}
function extractBlockedLabel(html) {
  const m = html.match(/message_media_not_supported_label[^>]*>([\s\S]{0,300}?)<\/div>/i);
  if (!m) return "";
  const text = textOf(m[1]);
  return /open telegram/i.test(text) ? text : "";
}
function extractDocumentName(html) {
  const name = html.match(
    /tgme_widget_message_document_title[^>]*>([\s\S]{0,300}?)(?:<\/div>|<\/span>)/i
  );
  const extra = html.match(
    /tgme_widget_message_document_extra[^>]*>([\s\S]{0,200}?)(?:<\/div>|<\/span>)/i
  );
  const title = name ? textOf(name[1]) : "";
  const size = extra ? textOf(extra[1]) : "";
  if (!title && !size) return "";
  return size ? `${title}（${size}）` : title;
}
function describeNoMedia(html) {
  const docName = extractDocumentName(html);
  if (docName) {
    return {
      code: 415,
      msg: `这是文件帖：${docName}。Telegram 的公开网页只列文件名和大小，不给下载地址，请在 Telegram App 内查看或保存`
    };
  }
  if (/tgme_widget_message_poll\b/i.test(html)) {
    return { code: 400, msg: "该帖是投票，没有可下载的媒体" };
  }
  if (extractBlockedLabel(html)) {
    return {
      code: 415,
      msg: "这条帖子的附件不对网页公开：文件、音频、语音这类内容 Telegram 只在 App 内展示，公开页面里没有文件名也没有下载地址，请在 Telegram App 内查看或保存"
    };
  }
  return { code: 400, msg: "该帖没有视频或图片（纯文字帖）" };
}
function pageAllowed(url) {
  return isAllowedDomain(url, ALLOWED_DOMAINS3);
}
function mediaAllowed(url) {
  return isAllowedDomain(url, MEDIA_DOMAINS);
}
async function fetchEmbedPage(embedUrl, deadline) {
  const headers = {
    "User-Agent": DEFAULT_USER_AGENT,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
  };
  const failures = [];
  if (proxyConfigured() && !deadline.expired()) {
    try {
      const res = await proxyFetch(embedUrl, {
        headers,
        timeoutMs: Math.min(PAGE_TIMEOUT_MS, deadline.leftMs()),
        maxRedirects: 3,
        isAllowedRedirect: pageAllowed
      });
      if (res.ok) return { ok: true, html: await res.text() };
      failures.push(`代理返回 HTTP ${res.status}`);
    } catch (e) {
      failures.push(`代理请求失败（${e instanceof Error ? e.message : "未知原因"}）`);
    }
  }
  if (!deadline.expired()) {
    const direct = await fetchFollowingAllowedRedirects({
      url: embedUrl,
      headers,
      isAllowed: pageAllowed,
      maxRedirects: 3,
      timeoutMs: Math.min(PAGE_TIMEOUT_MS, deadline.leftMs())
    });
    if (direct.ok) return { ok: true, html: await direct.response.text() };
    failures.push(direct.message);
  }
  const hint = proxyConfigured() ? "" : "（t.me 在国内无法直连：把 X_PROXY_URL 指向本机代理后再试）";
  return { ok: false, msg: `抓取帖子页面失败${hint}；${failures.join("；")}` };
}
async function probeVideoSize(videoUrl, deadline) {
  const headers = { "User-Agent": DEFAULT_USER_AGENT, Range: "bytes=0-0" };
  const timeoutMs = Math.min(PAGE_TIMEOUT_MS, deadline.leftMs());
  let res = null;
  if (proxyConfigured()) {
    try {
      res = await proxyFetch(videoUrl, {
        headers,
        timeoutMs,
        maxRedirects: 3,
        isAllowedRedirect: mediaAllowed
      });
    } catch {
      res = null;
    }
  }
  if (!res) {
    const direct = await fetchFollowingAllowedRedirects({
      url: videoUrl,
      headers,
      isAllowed: mediaAllowed,
      maxRedirects: 3,
      timeoutMs
    });
    if (!direct.ok) return { expired: false, failure: direct.message };
    res = direct.response;
  }
  const okStatus = res.ok;
  const status = res.status;
  const contentRange = res.headers.get("content-range");
  const contentLength = res.headers.get("content-length");
  res.body?.cancel().catch(() => {
  });
  if (!okStatus) {
    return {
      expired: status === 404,
      failure: `HTTP ${status}`
    };
  }
  const total = contentRange ? Number(contentRange.split("/")[1]) : Number(contentLength);
  return { expired: false, sizeText: Number.isFinite(total) && total > 0 ? formatBytes(total) : void 0 };
}
function formatBytes(n) {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)}GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(2)}MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${n}B`;
}
function splitTitleAndDesc(text) {
  const clean = String(text || "").trim();
  if (!clean) return { title: "", description: "" };
  const lines = clean.split("\n");
  const firstLine = lines[0].trim();
  const rest = lines.slice(1).join("\n").trim();
  const truncated = firstLine.length > TITLE_MAX;
  const title = truncated ? `${firstLine.slice(0, TITLE_MAX)}…` : firstLine;
  return { title, description: rest || (truncated ? clean : "") };
}
async function parse6(urlInput) {
  const ref = resolvePostRef(urlInput);
  if (!ref.ok) return output2(400, ref.msg);
  const embedUrl = `https://t.me/${ref.channel}/${ref.id}?embed=1&single`;
  if (!pageAllowed(embedUrl)) return output2(400, "非 Telegram 域名链接");
  const deadline = createDeadline(DEADLINE_MS);
  let page;
  try {
    page = await fetchEmbedPage(embedUrl, deadline);
  } catch (e) {
    return output2(502, e instanceof Error ? e.message : "解析失败");
  }
  if (!page.ok) return output2(502, `解析失败：${page.msg}`);
  const html = page.html;
  const errText = extractError(html);
  if (errText) return output2(404, `无法解析该帖：${errText}`);
  if (!/tgme_widget_message/i.test(html)) {
    return output2(502, "解析失败：帖子页面结构已变更（没找到消息容器）");
  }
  const videos = extractVideos(html);
  const photos = extractPhotos(html);
  const videoThumb = extractVideoThumb(html);
  if (!videos.length && !photos.length) {
    const noMedia = describeNoMedia(html);
    return output2(noMedia.code, noMedia.msg);
  }
  const text = extractText(html);
  const { title, description } = splitTitleAndDesc(text);
  const type = videos.length ? "video" : "image";
  const videoUrl = videos[0] ?? "";
  let sizeText;
  let warning = "";
  if (videoUrl && !deadline.expired()) {
    const probe = await probeVideoSize(videoUrl, deadline);
    sizeText = probe.sizeText;
    if (probe.expired) {
      warning = "视频直链已失效（CDN 返回 404），下载前请重新解析。";
    }
  }
  if (videos.length > 1) {
    const extra = `该帖包含 ${videos.length} 个视频，这里只展示第 1 个。`;
    warning = warning ? `${warning} ${extra}` : extra;
  }
  return output2(200, "解析成功", {
    type,
    title,
    description,
    author: extractAuthor(html),
    // 视频帖优先用视频自己的缩略图，纯图帖用第一张图
    cover: videoThumb || photos[0] || "",
    url: videoUrl,
    images: photos,
    duration: extractDuration(html),
    publishTime: extractPublishTime(html),
    ...sizeText ? { sizeText } : {},
    videoCount: videos.length,
    ...warning ? { message: warning } : {}
  });
}

// vendor/media-parser-ts/tt.ts
var ALLOWED_DOMAINS4 = ["tiktok.com", "tiktokv.com", "tiktokcdn.com", "musical.ly"];
var UA_COBALT_LIKE = "kakake/0.4.15 (+tiktok-webapp)";
var UA_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
var UA_ANDROID = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36";
var UA_DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";
var UA_SHORT_LINK = UA_DESKTOP.split(" Chrome/")[0];
var FETCH_UA_LIST = [UA_COBALT_LIKE, UA_IPHONE, UA_ANDROID, UA_DESKTOP];
async function fetchTikTok(url, init = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  if (proxyConfigured()) {
    try {
      return await proxyFetch(url, {
        method: init.method,
        headers: init.headers || {},
        timeoutMs,
        maxRedirects: init.redirect === "manual" ? 0 : 4
      });
    } catch {
    }
  }
  return fetchWithTimeout(url, init, timeoutMs);
}
function output3(code, msg, data) {
  return data ? { code, msg, data } : { code, msg };
}
function extractTikTokUrl(text) {
  const pathShort = text.match(/https?:\/\/(?:www\.)?tiktok\.com\/t\/[\w-]+\/?(?:\?[^\s]*)?/i);
  if (pathShort) return cleanUrlTail(pathShort[0]);
  const vm = text.match(/https?:\/\/(?:vm|vt|t)\.tiktok\.com\/[\w-]+\/?(?:\?[^\s]*)?/i);
  if (vm) return cleanUrlTail(vm[0]);
  const video = text.match(
    /https?:\/\/(?:www\.|m\.)?tiktok\.com\/@[^/\s]+\/video\/\d+(?:\?[^\s]*)?/i
  );
  if (video) return cleanUrlTail(video[0]);
  const photo = text.match(
    /https?:\/\/(?:www\.|m\.)?tiktok\.com\/@[^/\s]+\/photo\/\d+(?:\?[^\s]*)?/i
  );
  if (photo) return cleanUrlTail(photo[0]);
  const any = text.match(/https?:\/\/[^\s]*tiktok\.com\/[^\s]*/i);
  if (any) return cleanUrlTail(any[0]);
  return cleanUrlTail(text.trim());
}
function mergeCookies(...parts) {
  const map = /* @__PURE__ */ new Map();
  for (const part of parts) {
    for (const piece of String(part || "").split(";")) {
      const s = piece.trim();
      if (!s || !s.includes("=")) continue;
      const eq = s.indexOf("=");
      const k = s.slice(0, eq).trim();
      const v = s.slice(eq + 1).trim();
      if (k) map.set(k, v);
    }
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}
function pickCookieHeader(res) {
  const list = typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
  if (list.length) {
    return list.map((c) => c.split(";")[0].trim()).filter(Boolean).join("; ");
  }
  const single = res.headers.get("set-cookie");
  if (!single) return "";
  return single.split(",").map((p) => p.split(";")[0].trim()).filter((s) => s.includes("=")).join("; ");
}
function extractVideoId(url) {
  const m = String(url || "").match(/\/video\/(\d+)/i) || String(url || "").match(/\/photo\/(\d+)/i) || String(url || "").match(/\/v\/(\d+)/i) || String(url || "").match(/[?&]item_id=(\d+)/i) || String(url || "").match(/[?&]aweme_id=(\d+)/i);
  return m?.[1] ?? null;
}
function extractShortLinkCode(url) {
  const m = String(url || "").match(/(?:vm|vt|t)\.tiktok\.com\/([\w-]+)/i) || String(url || "").match(/tiktok\.com\/t\/([\w-]+)/i);
  return m?.[1] ?? null;
}
async function resolveShortLinkPostId(shortCode) {
  try {
    const res = await fetchTikTok(`https://vt.tiktok.com/${shortCode}`, {
      method: "GET",
      redirect: "manual",
      headers: { "User-Agent": UA_SHORT_LINK }
    });
    const loc = res.headers.get("location") || "";
    if (loc) {
      const postId2 = extractVideoId(loc);
      if (postId2) return { postId: postId2, finalUrl: loc };
    }
    const html = await res.text();
    if (html.startsWith('<a href="https://')) {
      const href = html.split('<a href="')[1]?.split("?")[0] || "";
      const postId2 = extractVideoId(href);
      if (postId2) return { postId: postId2, finalUrl: href };
    }
    const fromHtml = html.match(/https?:\/\/(?:www\.)?tiktok\.com\/@[^/\s"']+\/(?:video|photo)\/\d+/i)?.[0] || "";
    const postId = extractVideoId(fromHtml) || extractVideoId(html);
    if (postId) return { postId, finalUrl: fromHtml || `https://www.tiktok.com/@i/video/${postId}` };
  } catch {
  }
  return null;
}
function extractBalancedObject(src, fromIdx) {
  const braceStart = src.indexOf("{", fromIdx);
  if (braceStart < 0) return null;
  let depth = 0;
  let inString = false;
  let escape = false;
  let quote = "";
  for (let i = braceStart; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === quote) inString = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = true;
      quote = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(braceStart, i + 1);
    }
  }
  return null;
}
function extractUniversalJson(html) {
  const marker = 'id="__UNIVERSAL_DATA_FOR_REHYDRATION__"';
  const alt = "id='__UNIVERSAL_DATA_FOR_REHYDRATION__'";
  let idx = html.indexOf(marker);
  if (idx < 0) idx = html.indexOf(alt);
  if (idx >= 0) {
    const gt = html.indexOf(">", idx);
    const end = html.indexOf("</script>", gt);
    if (gt >= 0 && end > gt) {
      const raw = html.slice(gt + 1, end).trim();
      try {
        return JSON.parse(raw);
      } catch {
      }
    }
  }
  const re = /<script\b[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>\s*([\s\S]*?)\s*<\/script>/i;
  const m = html.match(re);
  if (m?.[1]) {
    try {
      return JSON.parse(m[1]);
    } catch {
    }
  }
  const start = html.indexOf("__UNIVERSAL_DATA_FOR_REHYDRATION__");
  if (start >= 0) {
    const raw = extractBalancedObject(html, start);
    if (raw) {
      try {
        return JSON.parse(raw);
      } catch {
      }
    }
  }
  return null;
}
function pickItemStruct(root) {
  const scope = root.__DEFAULT_SCOPE__ || {};
  const candidates = [
    scope["webapp.video-detail"],
    scope["webapp.reflow.video.detail"]
  ];
  for (const block of candidates) {
    const item = block?.itemInfo?.itemStruct;
    if (item && typeof item === "object") return item;
  }
  return null;
}
function extractItemStructFromHtml(html) {
  const uni = extractUniversalJson(html);
  if (uni) {
    const item = pickItemStruct(uni);
    if (item) return item;
  }
  const key = '"itemStruct"';
  let from = 0;
  while (from < html.length) {
    const idx = html.indexOf(key, from);
    if (idx < 0) break;
    const colon = html.indexOf(":", idx + key.length);
    if (colon < 0) break;
    const raw = extractBalancedObject(html, colon);
    if (raw) {
      try {
        const obj = JSON.parse(raw);
        if (obj && (obj.video || obj.id || obj.desc)) return obj;
      } catch {
      }
    }
    from = idx + key.length;
  }
  return null;
}
function firstUrl(value) {
  if (typeof value === "string" && /^https?:\/\//i.test(value)) return value;
  if (Array.isArray(value)) {
    for (const x of value) {
      const u = firstUrl(x);
      if (u) return u;
    }
  }
  if (value && typeof value === "object") {
    const o = value;
    for (const k of ["urlList", "UrlList", "url", "Url"]) {
      const u = firstUrl(o[k]);
      if (u) return u;
    }
  }
  return "";
}
function pickVideoUrl(video, preferH265 = false) {
  if (!video) return "";
  if (preferH265) {
    const bitrate2 = video.bitrateInfo;
    if (Array.isArray(bitrate2)) {
      for (const b of bitrate2) {
        const codec = String(b?.CodecType ?? b?.codecType ?? "");
        if (/h265|hevc/i.test(codec)) {
          const u = firstUrl(
            b?.PlayAddr ?? b?.playAddr
          );
          if (u) return u;
        }
      }
    }
  }
  const play = firstUrl(video.playAddr);
  if (play) return play;
  const download = firstUrl(video.downloadAddr);
  if (download) return download;
  const bitrate = video.bitrateInfo;
  if (Array.isArray(bitrate)) {
    for (const b of bitrate) {
      const u = firstUrl(
        b?.PlayAddr ?? b?.playAddr
      );
      if (u) return u;
    }
  }
  return "";
}
function pickImageList(item) {
  const images = [];
  const push = (u) => {
    if (u && !images.includes(u)) images.push(u);
  };
  const imagePost = item.imagePost;
  if (Array.isArray(imagePost?.images)) {
    for (const img of imagePost.images) {
      const list = firstUrl(img?.imageURL) || firstUrl(img?.urlList) || firstUrl(img);
      if (list) {
        const jpegPrefer = (Array.isArray(img?.imageURL?.urlList) ? img.imageURL.urlList.find(
          (p) => String(p).includes(".jpeg?")
        ) : "") || list;
        push(String(jpegPrefer));
      }
    }
  }
  const slideshow = item.image_post_info || item.imagePostInfo;
  if (slideshow && typeof slideshow === "object") {
    const arr = slideshow.images;
    if (Array.isArray(arr)) {
      for (const img of arr) push(firstUrl(img));
    }
  }
  return images.filter(Boolean);
}
function pickMusic(item) {
  const music = item.music;
  if (!music) return void 0;
  const url = firstUrl(music.playUrl);
  if (!url) return void 0;
  return {
    title: music.title ? String(music.title) : void 0,
    author: String(music.authorName || music.author || "") || void 0,
    url
  };
}
async function fetchPage(url, ua, cookie = "") {
  const res = await fetchTikTok(url, {
    method: "GET",
    redirect: "follow",
    headers: {
      "User-Agent": ua,
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
      ...cookie ? { Cookie: cookie } : {}
    }
  }, PAGE_TIMEOUT_MS);
  const nextCookie = mergeCookies(cookie, pickCookieHeader(res));
  const html = await res.text();
  return {
    ok: res.ok,
    status: res.status,
    finalUrl: res.url || url,
    html,
    cookie: nextCookie
  };
}
function formatFromItem(item, cookie) {
  const video = item.video;
  const images = pickImageList(item);
  const streamUrl = pickVideoUrl(video);
  const authorObj = item.author || {};
  const author = String(authorObj.nickname || authorObj.uniqueId || "");
  const title = String(item.desc || "");
  const cover = firstUrl(video?.cover) || firstUrl(video?.originCover) || images[0] || "";
  const durationRaw = Number(video?.duration);
  const videoId = String(item.id || video?.id || "");
  const music = pickMusic(item);
  if (images.length && !streamUrl) {
    return output3(200, "解析成功", {
      type: "image",
      title,
      author,
      cover,
      url: "",
      duration: null,
      video_id: videoId,
      images,
      ...music ? { music } : {},
      ...cookie ? { cookie } : {}
    });
  }
  if (!streamUrl) return output3(404, "未找到视频直链");
  return output3(200, "解析成功", {
    type: "video",
    title,
    author,
    cover,
    url: streamUrl,
    duration: Number.isFinite(durationRaw) ? durationRaw : null,
    video_id: videoId,
    ...music ? { music } : {},
    ...cookie ? { cookie } : {}
  });
}
async function fetchTikwmPlayUrl(url) {
  try {
    const api = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
    const res = await fetchTikTok(api, {
      method: "GET",
      headers: { "User-Agent": UA_DESKTOP, Accept: "application/json" }
    }, FETCH_TIMEOUT_MS);
    if (!res.ok) return "";
    const j = await res.json();
    if (j?.code !== 0) return "";
    return String(j?.data?.hdplay || j?.data?.play || "").trim();
  } catch {
    return "";
  }
}
async function parse7(urlInput) {
  const url = extractTikTokUrl(urlInput);
  if (!url) return output3(400, "请输入 TikTok 链接");
  if (!isAllowedDomain(url, ALLOWED_DOMAINS4)) {
    return output3(400, "非 TikTok 域名链接");
  }
  const deadline = createDeadline(25 * 1e3);
  try {
    let cookie = "";
    let finalUrl = url;
    let item = null;
    let lastStatus = 0;
    let tried = 0;
    let postId = extractVideoId(url);
    const routes = [];
    if (!postId) {
      const shortCode = extractShortLinkCode(url);
      if (shortCode) {
        routes.push("短链跳转");
        const resolved = await resolveShortLinkPostId(shortCode);
        if (resolved) {
          postId = resolved.postId;
          finalUrl = resolved.finalUrl || finalUrl;
        }
      }
    }
    if (postId && !deadline.expired()) {
      routes.push("详情页");
      const detailUrls = [
        `https://www.tiktok.com/@i/video/${postId}`,
        `https://www.tiktok.com/@/video/${postId}`,
        `https://m.tiktok.com/v/${postId}`
      ];
      for (const detailUrl of detailUrls) {
        for (const ua of FETCH_UA_LIST) {
          if (deadline.expired()) break;
          tried += 1;
          const page = await fetchPage(detailUrl, ua, cookie);
          cookie = page.cookie;
          finalUrl = page.finalUrl || finalUrl;
          lastStatus = page.status;
          item = extractItemStructFromHtml(page.html);
          if (item) break;
        }
        if (item || deadline.expired()) break;
      }
    }
    if (!item && !deadline.expired()) {
      routes.push("原始链接");
      for (const ua of FETCH_UA_LIST) {
        if (deadline.expired()) break;
        tried += 1;
        const page = await fetchPage(url, ua, cookie);
        cookie = page.cookie;
        finalUrl = page.finalUrl || finalUrl;
        lastStatus = page.status;
        if (!page.ok && page.status >= 400) continue;
        item = extractItemStructFromHtml(page.html);
        if (item) break;
      }
    }
    if (!item && !deadline.expired()) {
      const id2 = extractVideoId(finalUrl) || postId;
      if (id2 && id2 !== postId) {
        routes.push("跳转后详情页");
        for (const ua of FETCH_UA_LIST) {
          if (deadline.expired()) break;
          tried += 1;
          const page = await fetchPage(`https://www.tiktok.com/@i/video/${id2}`, ua, cookie);
          cookie = page.cookie;
          lastStatus = page.status;
          item = extractItemStructFromHtml(page.html);
          if (item) break;
        }
      }
    }
    if (!item) {
      const detail = `已尝试 ${routes.length ? routes.join(" → ") : "无可用路线"}，共 ${tried} 次请求` + (lastStatus ? `，最后状态 HTTP ${lastStatus}` : "");
      if (deadline.expired()) {
        return output3(504, `解析失败：TikTok 响应太慢，已到总时限（${detail}）`);
      }
      if (!postId) {
        return output3(400, `解析失败：没能从链接里定位到作品 ID（${detail}）`);
      }
      return output3(404, `解析失败：页面里没有内嵌作品数据（${detail}，通常是被风控或页面结构已变更）`);
    }
    const result = formatFromItem(item, cookie);
    if (!deadline.expired() && result.code === 200 && result.data?.type === "video" && result.data.url) {
      const play = await fetchTikwmPlayUrl(url);
      if (play) result.data.url = play;
    }
    return result;
  } catch (e) {
    return output3(500, e instanceof Error ? e.message : "解析失败");
  }
}

// vendor/media-parser-ts/x.ts
var UA = DEFAULT_USER_AGENT;
var SYNDICATION_API = "https://cdn.syndication.twimg.com/tweet-result";
var FXTWITTER_API = "https://api.fxtwitter.com/status";
function output4(code, msg, data) {
  return { code, msg, ...data ? { data } : {} };
}
var X_HOST_RE = /https?:\/\/(?:[\w-]+\.)*(?:x\.com|twitter\.com|fxtwitter\.com|fixupx\.com|vxtwitter\.com)\/[^\s"'<>()\[\]]+/i;
var TCO_RE = /https?:\/\/t\.co\/[\w]+/i;
var STATUS_ID_RE = /\/(?:status|statuses)\/(\d{1,25})/i;
var PLAIN_ID_RE = /^(\d{10,25})$/;
function extractStatusId(url) {
  const m = url.match(STATUS_ID_RE);
  return m ? m[1] : null;
}
function extractTweetId(input) {
  const plain = input.trim().match(PLAIN_ID_RE);
  if (plain) return { url: null, id: plain[1] };
  const urlMatch = input.match(X_HOST_RE);
  if (urlMatch) {
    const url = urlMatch[0].replace(/[.,!?;：，。！？]+$/, "");
    return { url, id: extractStatusId(url) };
  }
  const tco = input.match(TCO_RE);
  if (tco) return { url: tco[0], id: null };
  return { url: null, id: null };
}
function syndicationToken(id) {
  return (Number(id) / 1e15 * Math.PI).toString(36).replace(/(0+|\.)/g, "").slice(-3);
}
async function fetchBySyndication(id) {
  if (!proxyConfigured()) return null;
  const headers = { "User-Agent": UA, Accept: "application/json" };
  for (const token of [syndicationToken(id), "a"]) {
    const url = `${SYNDICATION_API}?id=${id}&lang=zh-cn&token=${encodeURIComponent(token)}`;
    try {
      const res = await proxyFetch(url, { headers, timeoutMs: 15e3 });
      if (!res.ok) continue;
      const json = await res.json();
      if (json && typeof json === "object" && (json.text || json.mediaDetails || json.user)) return json;
    } catch {
    }
  }
  return null;
}
function fxFallbackEnabled() {
  const v = process.env.X_FXTWITTER_FALLBACK;
  return !v || !/^(off|false|0|no)$/i.test(v.trim());
}
async function fetchByFxtwitter(id) {
  if (!fxFallbackEnabled()) return null;
  try {
    const res = await fetchWithTimeout(`${FXTWITTER_API}/${id}`, {
      headers: { "User-Agent": UA, Accept: "application/json" }
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json && typeof json === "object" ? json.tweet ?? null : null;
  } catch {
    return null;
  }
}
function decodeHtmlEntities(s) {
  return String(s || "").replace(
    /&(amp|lt|gt|quot|apos|nbsp);|&#(\d+);/g,
    (m, name, num3) => {
      if (name) return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[name] ?? m;
      const code = Number(num3);
      return code > 0 && code < 1114112 ? String.fromCodePoint(code) : m;
    }
  );
}
function cleanText(text, urlEntities, dropUrls) {
  let out = text;
  const map = /* @__PURE__ */ new Map();
  for (const e of urlEntities || []) {
    if (!e.url) continue;
    const expanded = e.expanded_url && !dropUrls.has(e.url) ? e.expanded_url : "";
    map.set(e.url, expanded);
  }
  for (const [short, real] of map) {
    out = out.replaceAll(short, real);
  }
  for (const short of dropUrls) {
    out = out.replaceAll(short, "");
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function collectTags(text, hashtags) {
  const tags = [];
  const push = (t) => {
    const s = String(t || "").trim();
    if (s && !tags.includes(s)) tags.push(s);
  };
  if (Array.isArray(hashtags)) {
    for (const h of hashtags) push(h?.text);
  }
  for (const m of text.matchAll(/(?:^|[\s(（>])#([^\s#.,!?：:，。！？（）()]{1,40})/g)) push(m[1]);
  return tags.slice(0, 20);
}
function firstLineTitle(text) {
  const line = String(text || "").split("\n").map((s) => s.trim()).find(Boolean) || "";
  return line.slice(0, 80);
}
function upgradeImageUrl(url) {
  const u = String(url || "");
  if (!u) return "";
  if (/name=\w+/.test(u)) return u.replace(/name=\w+/, "name=large");
  if (/pbs\.twimg\.com\/media\//.test(u) && !u.includes("format=")) return `${u}?format=jpg&name=large`;
  return u;
}
function mapSyndicationUser(u) {
  return {
    name: String(u?.name || ""),
    screen_name: String(u?.screen_name || ""),
    id: String(u?.id ?? ""),
    avatar: String(u?.avatar_url || u?.profile_image_url_https || "").replace(/_normal/, "_400x400"),
    description: u?.description || void 0,
    location: u?.location || void 0,
    website: u?.website || void 0,
    verified: Boolean(u?.is_blue_verified ?? u?.verification?.verified ?? u?.verified),
    protected: Boolean(u?.protected),
    followers: Number(u?.followers ?? u?.followers_count) || void 0
  };
}
function rankVariant(v) {
  if (Number(v.bitrate) > 0) return Number(v.bitrate);
  const m = String(v.url || "").match(/\/(\d{2,5})x(\d{2,5})\//);
  if (m) return Number(m[1]) * Number(m[2]);
  return 0;
}
function pickMp4(variants) {
  const mp4s = (variants || []).filter((v) => v.url && /video\/mp4/i.test(String(v.content_type)));
  const sorted = [...mp4s].sort((a, b) => rankVariant(b) - rankVariant(a));
  const urls = sorted.map((v) => String(v.url)).filter(Boolean);
  return { best: urls[0] || "", backup: urls.slice(1) };
}
function mapSyndicationTweet(t, id) {
  const media = t.mediaDetails || [];
  const photos = t.photos || [];
  const videoObj = t.video ?? t.videoInfo;
  const entities = t.entities || {};
  const dropUrls = /* @__PURE__ */ new Set();
  const photoImages = [];
  const livePhoto = [];
  let videoUrl = null;
  let videoBackup = [];
  let cover = "";
  let duration = null;
  let hasVideo = false;
  let hasGif = false;
  for (const m of media) {
    const kind = String(m.type || "");
    const thumb = upgradeImageUrl(String(m.media_url_https || ""));
    if (!cover && thumb) cover = thumb;
    if (kind === "photo") {
      if (thumb && !photoImages.includes(thumb)) photoImages.push(thumb);
      continue;
    }
    const variants = m.video_info?.variants;
    const { best, backup } = pickMp4(variants);
    if (!best) continue;
    if (kind === "animated_gif") {
      hasGif = true;
      livePhoto.push({ image: thumb || best, video: best });
    } else if (kind === "video" && !videoUrl) {
      hasVideo = true;
      videoUrl = best;
      videoBackup = backup;
      duration = Number(m.video_info?.duration_millis) > 0 ? Math.round(Number(m.video_info?.duration_millis) / 1e3) : duration;
      if (!cover && thumb) cover = thumb;
    }
  }
  if (!videoUrl && videoObj && Array.isArray(videoObj.variants)) {
    const mp4s = videoObj.variants.filter((v) => v.src && /video\/mp4/i.test(String(v.type))).map((v) => String(v.src)).filter(Boolean);
    if (mp4s.length) {
      const areaOf = (u) => {
        const m = u.match(/\/(\d{2,5})x(\d{2,5})\//);
        return m ? Number(m[1]) * Number(m[2]) : 0;
      };
      mp4s.sort((a, b) => areaOf(b) - areaOf(a));
      videoUrl = mp4s[0];
      videoBackup = mp4s.slice(1);
      hasVideo = true;
      duration = Number(videoObj.durationMs) > 0 ? Math.round(Number(videoObj.durationMs) / 1e3) : duration;
    }
  }
  if (!cover && videoObj?.poster) cover = String(videoObj.poster);
  if (!photoImages.length) {
    for (const p of photos) {
      const u = upgradeImageUrl(String(p.url || ""));
      if (u && !photoImages.includes(u)) photoImages.push(u);
      if (!cover && u) cover = u;
    }
  }
  for (const m of media) {
    if (m.url) dropUrls.add(String(m.url));
  }
  const desc = decodeHtmlEntities(cleanText(String(t.text || ""), entities.urls || [], dropUrls));
  const type = hasVideo ? "video" : hasGif ? "animated" : photoImages.length ? "image" : "unknown";
  const rawQuote = t.quoted_tweet;
  let quote = null;
  if (rawQuote && rawQuote.id_str) {
    const q = mapSyndicationTweet(rawQuote, String(rawQuote.id_str));
    quote = {
      id: String(rawQuote.id_str),
      url: `https://x.com/${q.author.screen_name}/status/${String(rawQuote.id_str)}`,
      text: q.desc || q.title,
      author: q.author,
      images: q.images,
      videoUrl: q.url || q.live_photo[0]?.video || null,
      cover: q.cover || q.images[0] || "",
      duration: q.duration
    };
  }
  return {
    id: String(t.id_str || id),
    type,
    title: firstLineTitle(desc) || `X 推文 ${String(t.id_str || id)}`,
    desc,
    author: mapSyndicationUser(t.user),
    cover,
    url: videoUrl,
    duration,
    video_backup: videoBackup,
    images: photoImages,
    live_photo: livePhoto,
    quote,
    retweet_from: "",
    tags: collectTags(desc, entities.hashtags),
    stats: {
      likes: Number(t.favorite_count) || void 0,
      comments: Number(t.conversation_count) || void 0,
      views: Number(videoObj?.viewCount) > 0 ? Number(videoObj?.viewCount) : void 0
    },
    created_at: String(t.created_at || ""),
    sensitive: Boolean(t.possibly_sensitive)
  };
}
function mapFxAuthor(a) {
  const verification = a?.verification;
  return {
    name: String(a?.name || ""),
    screen_name: String(a?.screen_name || ""),
    id: String(a?.id || ""),
    avatar: String(a?.avatar_url || "").replace(/_normal/, "_400x400"),
    description: a?.description || void 0,
    location: a?.location || void 0,
    website: a?.website?.url || void 0,
    verified: Boolean(verification?.verified),
    protected: Boolean(a?.protected),
    followers: Number(a?.followers) || void 0
  };
}
function mapFxTweet(tweet) {
  const author = mapFxAuthor(tweet.author);
  const media = tweet.media;
  const all = media?.all || [];
  const images = [];
  const livePhoto = [];
  let videoUrl = null;
  let videoBackup = [];
  let cover = "";
  let duration = null;
  let hasVideo = false;
  let hasGif = false;
  for (const m of all) {
    const kind = String(m.type || "");
    if (kind === "photo") {
      const u = upgradeImageUrl(String(m.url || ""));
      if (u && !images.includes(u)) images.push(u);
      if (!cover && u) cover = u;
      continue;
    }
    const thumb = upgradeImageUrl(String(m.thumbnail_url || ""));
    if (!cover && thumb) cover = thumb;
    const mp4 = String(m.url || "");
    if (!mp4) continue;
    if (kind === "gif") {
      hasGif = true;
      livePhoto.push({ image: thumb || mp4, video: mp4 });
    } else {
      if (!hasVideo) {
        hasVideo = true;
        videoUrl = mp4;
      } else if (!videoBackup.includes(mp4) && mp4 !== videoUrl) {
        videoBackup.push(mp4);
      }
      duration = Number(m.duration) > 0 ? Math.round(Number(m.duration) / 1e3) : duration;
    }
  }
  const text = decodeHtmlEntities(String(tweet.text || ""));
  const rawQuote = tweet.quote;
  let quote = null;
  if (rawQuote && rawQuote.id) {
    const q = mapFxTweet(rawQuote);
    quote = {
      id: String(rawQuote.id),
      url: String(rawQuote.url || `https://x.com/${q.author.screen_name}/status/${String(rawQuote.id)}`),
      text: q.desc || q.title,
      author: q.author,
      images: q.images,
      videoUrl: q.url || q.live_photo[0]?.video || null,
      cover: q.cover || q.images[0] || "",
      duration: q.duration
    };
  }
  const statsRaw = tweet.stats || {};
  const count = (...vals) => {
    for (const v of vals) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) return n;
    }
    return void 0;
  };
  const type = hasVideo ? "video" : hasGif ? "animated" : images.length ? "image" : "unknown";
  return {
    id: String(tweet.id || ""),
    type,
    title: firstLineTitle(text) || `X 推文 ${String(tweet.id || "")}`,
    desc: text,
    author,
    cover,
    url: videoUrl,
    duration,
    video_backup: videoBackup,
    images,
    live_photo: livePhoto,
    quote,
    retweet_from: "",
    tags: Array.isArray(tweet.hashtags) ? tweet.hashtags.map((h) => String(h?.text || "")).filter(Boolean) : collectTags(text, []),
    stats: {
      views: count(tweet.views, statsRaw.views),
      likes: count(tweet.likes, statsRaw.likes),
      comments: count(tweet.replies, statsRaw.replies),
      shares: count(tweet.retweets, statsRaw.retweets),
      favorites: count(tweet.bookmarks, statsRaw.bookmarks)
    },
    created_at: String(tweet.created_at || tweet.created_timestamp || ""),
    sensitive: Boolean(tweet.sensitive)
  };
}
async function mergeFxExtras(data, id) {
  const fx = await fetchByFxtwitter(id);
  if (!fx) return;
  const mapped = mapFxTweet(fx);
  for (const key of ["views", "likes", "comments", "shares", "favorites"]) {
    if (data.stats[key] == null && mapped.stats[key] != null) data.stats[key] = mapped.stats[key];
  }
  if (data.author.followers == null) data.author.followers = mapped.author.followers;
  if (!data.quote && mapped.quote) data.quote = mapped.quote;
  if (!data.retweet_from && mapped.retweet_from) data.retweet_from = mapped.retweet_from;
}
function applyFxTweet(fx) {
  const data = mapFxTweet(fx);
  const inner = fx.retweet;
  if (inner) {
    const innerData = mapFxTweet(inner);
    innerData.retweet_from = data.author.screen_name ? `@${data.author.screen_name}` : "";
    return innerData;
  }
  const repostedBy = fx.reposted_by;
  if (repostedBy?.screen_name) data.retweet_from = `@${repostedBy.screen_name}`;
  return data;
}
function promoteQuoteIfBare(data) {
  if (data.type !== "unknown" || !data.quote) return;
  const q = data.quote;
  if (q.videoUrl) {
    data.url = q.videoUrl;
    data.type = "video";
    if (data.duration == null) data.duration = q.duration;
  } else if (q.images.length) {
    data.images = q.images;
    data.type = "image";
  } else {
    return;
  }
  if (!data.cover) data.cover = q.cover || q.images[0] || "";
}
function annotateQuote(data) {
  if (!data.quote) return;
  const q = data.quote;
  const label = q.author.screen_name ? `@${q.author.screen_name}` : q.author.name || "未知用户";
  const qText = String(q.text || "").slice(0, 120);
  data.desc = `${data.desc ? `${data.desc}
` : ""}↘ 引用 ${label}：${qText}`.trim();
  if (!data.title) data.title = firstLineTitle(data.desc) || `X 推文 ${data.id}`;
}
async function parse8(urlInput) {
  const raw = String(urlInput || "").trim();
  if (!raw) return output4(400, "请输入 X/Twitter 链接");
  let { url, id } = extractTweetId(raw);
  if (!id && url && TCO_RE.test(url)) {
    try {
      if (proxyConfigured()) {
        url = await proxyFollowRedirect(url);
      } else {
        const res = await fetchWithTimeout(url, { redirect: "follow", headers: { "User-Agent": UA } });
        url = res.url || url;
      }
      id = url ? extractStatusId(url) : null;
    } catch {
      return output4(400, "t.co 短链解析失败（需要本机代理可用，当前代理：" + (proxyConfigured() ? "已配置" : "未配置") + "）");
    }
  }
  if (!id) return output4(400, `无法从输入提取推文ID：${raw.slice(0, 80)}`);
  try {
    let data = null;
    const synd = await fetchBySyndication(id).catch(() => null);
    if (synd) {
      data = mapSyndicationTweet(synd, id);
      await mergeFxExtras(data, id).catch(() => {
      });
    } else {
      const fx = await fetchByFxtwitter(id);
      if (fx) data = applyFxTweet(fx);
    }
    if (!data) {
      return output4(404, "解析失败：官方嵌入接口与 FixTweet API 均未取到数据（推文可能已删除或受保护）");
    }
    promoteQuoteIfBare(data);
    annotateQuote(data);
    return output4(200, "解析成功", data);
  } catch (e) {
    return output4(500, e instanceof Error ? e.message : "解析失败");
  }
}

// vendor/media-parser-ts/parse-media.ts
function emptyResult(partial) {
  return {
    platform: null,
    type: "unknown",
    title: "",
    description: "",
    tags: [],
    stats: {},
    cover: "",
    videoUrl: null,
    images: [],
    liveItems: [],
    ...partial
  };
}
function failedResult(message, platform = null) {
  return emptyResult({ ok: false, platform, message });
}
var DY_HOST_RE = /^(?:[\w-]+\.)*(?:douyin\.com|iesdouyin\.com)$/i;
function isDouyinText(s) {
  if (/https?:\/\/v\.douyin\.com\/[\w-]+/i.test(s)) return true;
  const m = /https?:\/\/([^\s/?#]+)/i.exec(s);
  if (!m) return false;
  let host = m[1].toLowerCase();
  const at = host.lastIndexOf("@");
  if (at >= 0) host = host.slice(at + 1);
  host = host.replace(/:\d+$/, "");
  return DY_HOST_RE.test(host);
}
var TOUTIAO_HOST_RE = /^(?:[\w-]+\.)*toutiao\.com$/i;
function isToutiaoText(s) {
  const m = /https?:\/\/([^\s/?#]+)/i.exec(s);
  if (!m) return false;
  let host = m[1].toLowerCase();
  const at = host.lastIndexOf("@");
  if (at >= 0) host = host.slice(at + 1);
  host = host.replace(/:\d+$/, "");
  return TOUTIAO_HOST_RE.test(host);
}
var TOUTIAO_SHORT_RE = /https?:\/\/(?:m\.)?toutiao\.com\/is\/[\w-]+\/?/i;
var TOUTIAO_REDIRECT_HOSTS = ["toutiao.com", "douyin.com", "iesdouyin.com"];
var DOUYIN_HOSTS = ["douyin.com", "iesdouyin.com"];
var TOUTIAO_REDIRECT_UA = DEFAULT_USER_AGENT;
async function resolveToutiaoShareLink(text, fetcher = fetchWithTimeout) {
  const match = TOUTIAO_SHORT_RE.exec(text);
  if (!match) return text;
  let url = match[0];
  for (let hop = 0; hop < 5; hop++) {
    if (!isAllowedDomain(url, TOUTIAO_REDIRECT_HOSTS)) return text;
    let location = null;
    try {
      const res = await fetcher(url, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": TOUTIAO_REDIRECT_UA }
      });
      location = res.headers.get("location");
    } catch {
      return text;
    }
    if (!location) return text;
    let next;
    try {
      next = new URL(location, url).toString();
    } catch {
      return text;
    }
    if (!isAllowedDomain(next, TOUTIAO_REDIRECT_HOSTS)) return text;
    if (isAllowedDomain(next, DOUYIN_HOSTS)) {
      return text.replace(match[0], next);
    }
    url = next;
  }
  return text;
}
function detectPlatform(text) {
  const s = String(text || "");
  if (BILI_SHORT_LINK_RE.test(s) || /https?:\/\/(?:www\.)?bilibili\.com\/video\/BV[a-zA-Z0-9]{10}/i.test(s) || /\bBV[a-zA-Z0-9]{10}\b/i.test(s) || /^\s*av\d{1,12}\s*$/i.test(s) || /^\s*(?:ep|ss)\d{1,10}\s*$/i.test(s) || BILI_CONTENT_URL_RE.test(s)) {
    return "blbl";
  }
  if (isDouyinText(s)) {
    return "dy";
  }
  if (isToutiaoText(s)) {
    return "toutiao";
  }
  if (/https?:\/\/(?:(?:xhslink|xhsurl)\.(?:com|cn)|xhs\.com)\/[^\s\]]+/i.test(s) || /https?:\/\/(?:www\.)?(?:xiaohongshu|rednote)\.com\/[^\s\]]+/i.test(s) || /https?:\/\/(?:(?:xhslink|xhsurl)\.(?:com|cn)|xhs\.com)\//i.test(s)) {
    return "xhs";
  }
  if (/https?:\/\/v\.kuaishou\.com\/[\w-]+/i.test(s) || /https?:\/\/(?:www\.|m\.|v\.)?kuaishou\.com\//i.test(s) || /https?:\/\/(?:[\w-]+\.)*chenzhongtech\.com\//i.test(s) || /https?:\/\/(?:www\.)?gifshow\.com\//i.test(s)) {
    return "ks";
  }
  if (/https?:\/\/(?:www\.|m\.)?tiktok\.com\//i.test(s) || /https?:\/\/(?:vm|vt|t)\.tiktok\.com\/[\w-]+/i.test(s)) {
    return "tt";
  }
  if (/(?:https?:\/\/)?(?:www\.|m\.)?(?:t\.me|telegram\.me|telegram\.dog)\//i.test(s)) {
    return "tg";
  }
  if (/https?:\/\/(?:[\w-]+\.)*(?:x\.com|twitter\.com|fxtwitter\.com|fixupx\.com|vxtwitter\.com)\//i.test(s) || /https?:\/\/t\.co\/[\w]+/i.test(s)) {
    return "x";
  }
  return null;
}
function asStr(v) {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}
function asStrArr(v) {
  if (!Array.isArray(v)) return [];
  return v.map((x) => asStr(x)).filter(Boolean);
}
function asLiveItems(v, imageKey, videoKey) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const item of v) {
    if (!item || typeof item !== "object") continue;
    const o = item;
    const image = asStr(o[imageKey]);
    const video = asStr(o[videoKey]);
    if (image || video) out.push({ image, video });
  }
  return out;
}
function toMusic(v) {
  if (!v) return void 0;
  if (typeof v === "string") {
    return v.trim() ? { name: "", artist: "", url: toHttps2(v.trim()) } : void 0;
  }
  if (typeof v === "object") {
    const o = v;
    const url = asStr(o.url);
    if (!url) return void 0;
    return { name: asStr(o.name ?? o.title), artist: asStr(o.artist ?? o.author), url: toHttps2(url) };
  }
  return void 0;
}
function asAuthor(v) {
  if (typeof v === "string") return v.trim();
  if (v && typeof v === "object") return asStr(v.name);
  return "";
}
function asNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : void 0;
}
function distinctDesc(title, desc) {
  const t = title.trim();
  const d = desc.trim();
  if (!d || d === t || d === "无描述") return "";
  return d;
}
function formatUnixTime(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return void 0;
  const ms = n > 1e12 ? n : n * 1e3;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return void 0;
  const pad = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function toHttps2(url) {
  return url.startsWith("http://") ? `https://${url.slice("http://".length)}` : url;
}
function upgradeMediaSchemes(r) {
  if (!r.ok) return r;
  return {
    ...r,
    cover: toHttps2(r.cover),
    videoUrl: r.videoUrl ? toHttps2(r.videoUrl) : r.videoUrl,
    images: r.images.map(toHttps2),
    liveItems: r.liveItems.map((it) => ({
      image: toHttps2(it.image),
      video: toHttps2(it.video)
    }))
  };
}
async function parseMedia(text) {
  return upgradeMediaSchemes(await parseMediaInner(text));
}
async function parseMediaInner(text) {
  let input = String(text || "").trim();
  if (!input) {
    return emptyResult({ ok: false, message: "请输入链接或含链接的文本" });
  }
  input = await resolveToutiaoShareLink(input);
  const platform = detectPlatform(input);
  if (!platform) {
    return emptyResult({
      ok: false,
      message: "未能识别平台（支持 B站 / 抖音 / 今日头条 / 小红书 / 快手 / TikTok / X（推特）/ Telegram）"
    });
  }
  try {
    if (platform === "blbl") {
      const r2 = await parse(input);
      if (r2.状态码 !== 200 || !r2.数据) {
        return emptyResult({
          ok: false,
          platform,
          message: r2.消息 || "解析失败"
        });
      }
      const d2 = r2.数据;
      const title2 = asStr(d2.视频标题);
      const images = asStrArr(d2.图片);
      const isOpus = images.length > 0 && !asStr(d2.视频链接);
      return {
        ok: true,
        platform,
        type: isOpus ? "image" : "video",
        title: title2,
        author: asStr(d2.UP主信息?.UP主名称),
        duration: isOpus ? null : asNum(d2.视频时长秒) ?? null,
        publishTime: asStr(d2.发布时间) || void 0,
        sizeText: isOpus ? void 0 : asStr(d2.视频大小) || void 0,
        description: distinctDesc(title2, asStr(d2.视频描述)),
        tags: asStrArr(d2.标签),
        stats: {
          views: asNum(d2.播放次数),
          likes: asNum(d2.点赞数量),
          comments: asNum(d2.评论数量),
          shares: asNum(d2.分享数量),
          favorites: asNum(d2.收藏数量),
          coins: asNum(d2.投币数量),
          danmaku: asNum(d2.弹幕数量)
        },
        cover: asStr(d2.视频封面),
        videoUrl: isOpus ? null : asStr(d2.视频链接) || null,
        images,
        liveItems: []
      };
    }
    if (platform === "dy") {
      const r2 = await parse2(input);
      if (r2.code !== 200 || !r2.data) {
        return emptyResult({
          ok: false,
          platform,
          message: r2.msg || "解析失败"
        });
      }
      const d2 = r2.data;
      const title2 = asStr(d2.title);
      const desc = asStr(d2.desc);
      return {
        ok: true,
        platform,
        type: d2.type || "unknown",
        title: title2,
        author: asAuthor(d2.author) || void 0,
        duration: asNum(d2.duration) ?? null,
        publishTime: formatUnixTime(d2.create_time),
        description: distinctDesc(title2, desc),
        tags: asStrArr(d2.tags),
        stats: {
          views: asNum(d2.stats?.views),
          likes: asNum(d2.stats?.likes),
          comments: asNum(d2.stats?.comments),
          shares: asNum(d2.stats?.shares),
          favorites: asNum(d2.stats?.favorites)
        },
        cover: asStr(d2.cover),
        videoUrl: d2.url ? asStr(d2.url) : null,
        images: asStrArr(d2.images),
        liveItems: asLiveItems(d2.live_photo, "image", "video"),
        ...toMusic(d2.music) ? { music: toMusic(d2.music) } : {}
      };
    }
    if (platform === "toutiao") {
      const r2 = await parse3(input);
      if (r2.code !== 200 || !r2.data) {
        return emptyResult({
          ok: false,
          platform,
          message: r2.msg || "解析失败"
        });
      }
      const d2 = r2.data;
      const title2 = asStr(d2.title);
      const desc = asStr(d2.desc);
      return {
        ok: true,
        platform,
        type: d2.type || "unknown",
        title: title2,
        author: asAuthor(d2.author) || void 0,
        duration: asNum(d2.duration) ?? null,
        publishTime: formatUnixTime(d2.create_time),
        description: distinctDesc(title2, desc),
        tags: asStrArr(d2.tags),
        stats: {
          views: asNum(d2.stats?.views),
          likes: asNum(d2.stats?.likes),
          comments: asNum(d2.stats?.comments),
          shares: asNum(d2.stats?.shares),
          favorites: asNum(d2.stats?.favorites)
        },
        cover: asStr(d2.cover),
        videoUrl: d2.url ? asStr(d2.url) : null,
        images: asStrArr(d2.images),
        liveItems: asLiveItems(d2.live_photo, "image", "video")
      };
    }
    if (platform === "xhs") {
      const r2 = await parse4(input);
      if (!r2.success || !r2.data) {
        return emptyResult({
          ok: false,
          platform,
          message: ("error" in r2 ? asStr(r2.error) : "") || "解析失败"
        });
      }
      const d2 = r2.data;
      const typeRaw = asStr(d2.类型);
      const type = typeRaw === "video" || typeRaw === "image" || typeRaw === "live" ? typeRaw : "unknown";
      const title2 = asStr(d2.标题);
      return {
        ok: true,
        platform,
        type,
        title: title2,
        author: asStr(d2.作者?.名称) || void 0,
        description: distinctDesc(title2, asStr(d2.描述)),
        tags: asStrArr(d2.标签),
        stats: {
          views: asNum(d2.浏览),
          likes: asNum(d2.点赞),
          comments: asNum(d2.评论),
          shares: asNum(d2.分享),
          favorites: asNum(d2.收藏)
        },
        cover: asStr(d2.封面),
        videoUrl: d2.视频链接 ? asStr(d2.视频链接) : null,
        images: asStrArr(d2.图片),
        liveItems: asLiveItems(d2.实况图, "图片", "视频")
      };
    }
    if (platform === "tt") {
      const r2 = await parse7(input);
      if (r2.code !== 200 || !r2.data) {
        return emptyResult({
          ok: false,
          platform,
          message: r2.msg || "解析失败"
        });
      }
      const d2 = r2.data;
      return {
        ok: true,
        platform,
        type: d2.type === "image" ? "image" : "video",
        title: asStr(d2.title),
        author: asStr(d2.author),
        duration: d2.duration ?? null,
        description: "",
        tags: [],
        stats: {},
        cover: asStr(d2.cover),
        videoUrl: d2.type === "video" ? asStr(d2.url) || null : null,
        images: d2.type === "image" ? asStrArr(d2.images) : [],
        liveItems: [],
        // 服务端拿到的是 TikTok CDN 的 Cookie，浏览器不需要原文：
        // 换成一次性引用，下载时由服务端自己换回来（见 createCookieRef）
        ...d2.cookie ? { cookie: createCookieRef(String(d2.cookie)) } : {}
      };
    }
    if (platform === "tg") {
      const r2 = await parse6(input);
      if (r2.code !== 200 || !r2.data) {
        return emptyResult({
          ok: false,
          platform,
          message: r2.msg || "解析失败"
        });
      }
      const d2 = r2.data;
      const title2 = asStr(d2.title);
      return {
        ok: true,
        platform,
        type: d2.type === "image" ? "image" : "video",
        title: title2,
        author: asStr(d2.author) || void 0,
        duration: d2.duration ?? null,
        publishTime: asStr(d2.publishTime) || void 0,
        sizeText: asStr(d2.sizeText) || void 0,
        description: distinctDesc(title2, asStr(d2.description)),
        tags: [],
        stats: {},
        cover: asStr(d2.cover),
        videoUrl: d2.type === "video" ? asStr(d2.url) || null : null,
        images: asStrArr(d2.images),
        liveItems: [],
        // 视频直链失效、一帖多视频等前提由前端展示
        ...d2.message ? { message: asStr(d2.message) } : {}
      };
    }
    if (platform === "x") {
      const r2 = await parse8(input);
      if (r2.code !== 200 || !r2.data) {
        return emptyResult({
          ok: false,
          platform,
          message: r2.msg || "解析失败"
        });
      }
      const d2 = r2.data;
      const title2 = asStr(d2.title);
      const desc = d2.retweet_from ? `🔁 转推自 ${d2.retweet_from}：${asStr(d2.desc)}` : asStr(d2.desc);
      return {
        ok: true,
        platform,
        type: d2.type,
        title: title2,
        author: asAuthor(d2.author) || asStr(d2.author?.screen_name),
        duration: d2.duration ?? null,
        description: distinctDesc(title2, desc),
        tags: asStrArr(d2.tags),
        stats: {
          views: asNum(d2.stats?.views),
          likes: asNum(d2.stats?.likes),
          comments: asNum(d2.stats?.comments),
          shares: asNum(d2.stats?.shares),
          favorites: asNum(d2.stats?.favorites)
        },
        cover: asStr(d2.cover),
        videoUrl: d2.url ? asStr(d2.url) : null,
        images: asStrArr(d2.images),
        liveItems: asLiveItems(d2.live_photo, "image", "video")
      };
    }
    const r = await parse5(input);
    if (r.code !== 200 || !r.data) {
      return emptyResult({
        ok: false,
        platform,
        message: r.msg || "解析失败"
      });
    }
    const d = r.data;
    const title = asStr(d.title);
    return {
      ok: true,
      platform,
      type: d.type === "image" ? "image" : "video",
      title,
      author: asAuthor(d.author) || void 0,
      publishTime: formatUnixTime(d.time),
      description: "",
      tags: asStrArr(d.tags),
      stats: {
        views: asNum(d.view),
        likes: asNum(d.like),
        comments: asNum(d.comment),
        shares: asNum(d.share)
      },
      cover: asStr(d.cover),
      videoUrl: d.type === "video" ? asStr(d.url) || null : null,
      images: d.type === "image" ? asStrArr(d.images).length ? asStrArr(d.images) : [asStr(d.url)].filter(Boolean) : asStrArr(d.images),
      // 动静态混搭：图集里夹的视频轨
      liveItems: asLiveItems(d.liveItems, "image", "video"),
      ...toMusic(d.music) ? { music: toMusic(d.music) } : {}
    };
  } catch (e) {
    return emptyResult({
      ok: false,
      platform,
      message: e instanceof Error ? e.message : String(e)
    });
  }
}
export {
  detectPlatform,
  failedResult,
  parseMedia,
  resolveCookieRef,
  resolveToutiaoShareLink
};
