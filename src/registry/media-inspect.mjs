/**
 * 直链可用性诊断接口（零流量代理）：
 * 仅发 HEAD 请求检测远端 CDN 直链是否可用，并把下载所需的 Referer / UA 提示返回给调用方；
 * 服务端永不读取或转发文件本体，下载流量由客户端直连 CDN，不消耗服务器带宽。
 */
import { detectPlatform } from '../engines/media-engine.mjs';
import { detectExtPlatform } from '../engines/local-platforms.mjs';

const HINTS = {
  blbl: { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0' },
  dy: { Referer: 'https://www.douyin.com/', 'User-Agent': 'Mozilla/5.0' },
  xhs: { Referer: 'https://www.xiaohongshu.com/', 'User-Agent': 'Mozilla/5.0' },
  ks: { Referer: 'https://www.kuaishou.com/', 'User-Agent': 'Mozilla/5.0' },
  toutiao: { Referer: 'https://www.toutiao.com/', 'User-Agent': 'Mozilla/5.0' },
  tt: { Referer: 'https://www.tiktok.com/', 'User-Agent': 'Mozilla/5.0' },
  tg: { Referer: 'https://t.me/', 'User-Agent': 'Mozilla/5.0' },
  x: { Referer: 'https://x.com/', 'User-Agent': 'Mozilla/5.0' },
};

export const mediaInspectApi = {
  id: 'media.inspect',
  path: '/api/v1/media/inspect',
  methods: ['POST'],
  version: '1.0',
  category: '媒体解析',
  title: '直链可用性诊断（不代理文件流量）',
  description: '检测解析结果中 CDN 直链的可访问性与所需下载请求头。服务端仅发 HEAD 请求，不读取也不转发文件本体，下载流量不经过本服务器。',
  params: [
    { name: 'url', type: 'string', required: '是', description: '待检测的直链地址（须为 http/https）' },
    { name: 'platform', type: 'string', required: '否', description: '平台代码，用于匹配防盗链 Referer' },
  ],
  async handler({ params }) {
    const url = String(params.url || '').trim();
    if (!/^https?:\/\//i.test(url)) {
      return { status: 400, code: 40001, message: 'url 参数必须是合法的 http(s) 地址' };
    }
    const platform = String(params.platform || detectPlatform(url) || detectExtPlatform(url) || '');
    const headers = HINTS[platform] || { 'User-Agent': 'Mozilla/5.0' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(url, { method: 'HEAD', headers, signal: ctrl.signal, redirect: 'follow' });
      return {
        status: 200,
        code: 0,
        message: 'ok',
        data: {
          url, platform, reachable: res.ok, status: res.status,
          contentType: res.headers.get('content-type') || '',
          contentLength: Number(res.headers.get('content-length') || 0) || null,
          acceptRanges: res.headers.get('accept-ranges') || '',
          downloadHeaders: headers,
          finalUrl: res.url || url,
          note: '服务端仅做 HEAD 探测；请使用直链直连 CDN 下载，下载流量不经过本服务器',
        },
      };
    } catch (e) {
      return {
        status: 422,
        code: 42203,
        message: `直链探测失败：${e?.name === 'AbortError' ? '超时' : e.message}`,
        data: { url, platform, reachable: false, downloadHeaders: headers },
      };
    } finally { clearTimeout(timer); }
  },
};
