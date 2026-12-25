/** 官方迁移解析器的 HTTP 会话工具（基于 Node fetch，零额外依赖） */

export const UA_PC = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
];
export const UA_M = [
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
];
export const pickUA = (list) => list[Math.floor(Math.random() * list.length)];

const COOKIE_ALIASES = {
  doubao: ['DOUBAO_COOKIE'],
  jimeng: ['JIMENG_COOKIE'],
  weibo: ['WEIBO_COOKIE'],
  kuaishou: ['KUAISHOU_COOKIE', 'KS_COOKIE'],
  xhs: ['XIAOHONGSHU_COOKIE', 'XHS_COOKIE'],
  xiaohongshu: ['XIAOHONGSHU_COOKIE', 'XHS_COOKIE'],
  pinduoduo: ['PINDUODUO_COOKIE', 'PDD_COOKIE'],
  yuanbao: ['YUANBAO_COOKIE', 'WECHAT_CHANNELS_COOKIE'],
  wechat_channels: ['YUANBAO_COOKIE', 'WECHAT_CHANNELS_COOKIE'],
  zhihu: ['ZHIHU_COOKIE'],
  douyin: ['DOUYIN_COOKIE', 'DY_COOKIE'],
};

/** 读取平台 Cookie（从 .env / 环境变量，格式兼容官方命名） */
export function getPlatformCookie(platformKey) {
  const key = String(platformKey || '').toLowerCase().replace(/-/g, '_');
  const names = COOKIE_ALIASES[key] || [`${key.toUpperCase()}_COOKIE`];
  for (const name of names) {
    const v = String(process.env[name] || '').trim();
    if (v) return v.replace(/^["']|["']$/g, '');
  }
  return '';
}

export class Session {
  constructor() {
    this.cookies = new Map();
  }
  cookieHeader() {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  absorbCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of list) {
      const pair = String(raw).split(';')[0];
      const i = pair.indexOf('=');
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
  /**
   * 发起请求；返回 { status, ok, url, text, headers, json() }
   * options: { method, headers, body, json, timeout, redirect, cookie }
   */
  async request(url, options = {}) {
    const { method = 'GET', headers = {}, body, json, timeout = 15000, redirect = true, cookie = '' } = options;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const h = { ...headers };
      const ck = [cookie, this.cookieHeader()].filter(Boolean).join('; ');
      if (ck && !h.Cookie && !h.cookie) h.Cookie = ck;
      let payload = body;
      if (json !== undefined) {
        payload = JSON.stringify(json);
        if (!h['Content-Type'] && !h['content-type']) h['Content-Type'] = 'application/json';
      }
      const res = await fetch(url, { method, headers: h, body: payload, redirect: redirect ? 'follow' : 'manual', signal: ctrl.signal });
      this.absorbCookies(res);
      const text = await res.text();
      return {
        status: res.status,
        ok: res.ok,
        url: res.url || url,
        headers: res.headers,
        text,
        json() { return JSON.parse(text); },
        jsonSafe() { try { return JSON.parse(text); } catch { return null; } },
      };
    } finally {
      clearTimeout(timer);
    }
  }
  get(url, options = {}) { return this.request(url, { ...options, method: 'GET' }); }
  post(url, options = {}) { return this.request(url, { ...options, method: 'POST' }); }
}

export const createSession = () => new Session();
