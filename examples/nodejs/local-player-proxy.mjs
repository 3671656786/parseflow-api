#!/usr/bin/env node
/**
 * 本地播放代理（客户端自己运行，流量只经过你自己的电脑，不经过 ParseFlow 服务器）
 *
 * 用途：部分平台 CDN 校验 Referer（如 B 站要求 https://www.bilibili.com/），浏览器 <video> 无法自定义 Referer。
 * 本脚本在本机起一个 127.0.0.1 小代理，补齐 Referer / UA 并支持 Range 分段，供浏览器直接在线观看。
 *
 * 用法：
 *   node examples/nodejs/local-player-proxy.mjs
 *   然后打开控制台打印的地址，或：
 *   http://127.0.0.1:8788/?url=<URL_ENCODED_CDN_LINK>&platform=blbl
 * 可选环境变量：PLAYER_PROXY_PORT（默认 8788）
 */
import http from 'node:http';

const PORT = Number(process.env.PLAYER_PROXY_PORT || 8788);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REFERERS = {
  blbl: 'https://www.bilibili.com/',
  dy: 'https://www.douyin.com/',
  xhs: 'https://www.xiaohongshu.com/',
  ks: 'https://www.kuaishou.com/',
  toutiao: 'https://www.toutiao.com/',
  tt: 'https://www.tiktok.com/',
  x: 'https://x.com/',
  tg: 'https://t.me/',
  豆包: 'https://www.doubao.com/',
  微博: 'https://weibo.com/',
  微信公众号: 'https://mp.weixin.qq.com/',
  视频号: 'https://channels.weixin.qq.com/',
};

function refererFor(platform, custom) {
  if (custom) return custom;
  return REFERERS[platform] || 'https://www.bilibili.com/';
}

function playerPage(url, platform) {
  const q = `url=${encodeURIComponent(url)}&platform=${encodeURIComponent(platform || '')}`;
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>本地播放代理 · ParseFlow</title>
  <style>body{margin:0;background:#141414;color:#eee;font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:12px;padding:16px;box-sizing:border-box}
  video{max-width:min(1100px,100%);width:100%;border-radius:12px;background:#000}
  code{font-size:12px;color:#9bb3b0;word-break:break-all;max-width:min(1100px,100%);text-align:center}</style></head>
  <body><video controls autoplay playsinline src="/stream?${q}"></video>
  <code>本地直连 CDN 播放（Referer 由本机代理补齐，流量不经过 ParseFlow 服务器）</code></body></html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const target = u.searchParams.get('url') || '';
    if (u.pathname === '/') {
      if (!target) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<h3 style="font-family:system-ui;padding:24px">用法：/?url=&lt;URL编码的视频直链&gt;&amp;platform=blbl</h3>');
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(playerPage(target, u.searchParams.get('platform') || ''));
    }
    if (u.pathname !== '/stream') { res.writeHead(404).end('Not Found'); return; }
    if (!/^https?:\/\//i.test(target)) { res.writeHead(400).end('invalid url'); return; }
    const headers = { 'User-Agent': UA, Referer: refererFor(u.searchParams.get('platform'), u.searchParams.get('referer')) };
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(target, { headers, redirect: 'follow' });
    const out = { 'Content-Type': upstream.headers.get('content-type') || 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    for (const h of ['content-length', 'content-range']) if (upstream.headers.get(h)) out[h] = upstream.headers.get(h);
    res.writeHead(upstream.status, out);
    if (!upstream.body) return res.end();
    const reader = upstream.body.getReader();
    req.on('close', () => { try { reader.cancel(); } catch { /* ignore */ } });
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (e) {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('本地代理请求失败：' + (e?.message || e));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`本地播放代理已启动：http://127.0.0.1:${PORT}/?url=<URL编码直链>&platform=blbl`);
  console.log('流量仅经过本机 → CDN，不经过 ParseFlow 服务器；按 Ctrl+C 停止');
});
