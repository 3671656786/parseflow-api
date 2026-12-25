/**
 * Webhook 回调验签示例（Node.js 18+，零依赖）
 *
 * 推送头：
 *   X-ParseFlow-Event    事件名（parse.success / parse.failed / task.changed）
 *   X-ParseFlow-Delivery 推送 ID
 *   X-ParseFlow-Signature sha256=HMAC_SHA256(WEBHOOK_SECRET, 原始请求体)
 *
 * 用法：WEBHOOK_SECRET=你的密钥 node examples/nodejs/webhook-verify.mjs
 * 默认监听 127.0.0.1:8789，正式部署请放在 HTTPS 反代之后。
 */
import http from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';

const SECRET = (process.env.WEBHOOK_SECRET || '').trim();
const PORT = Number(process.env.WEBHOOK_PORT || 8789);
if (!SECRET) {
  console.error('请先设置 WEBHOOK_SECRET（用户中心 → Webhook 配置的密钥）');
  process.exit(1);
}

function verify(rawBody, signature) {
  const expected = 'sha256=' + createHmac('sha256', SECRET).update(rawBody).digest('hex');
  const a = Buffer.from(String(signature || ''));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    const sig = req.headers['x-parseflow-signature'];
    if (!verify(raw, sig)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, message: 'invalid signature' }));
    }
    let event = req.headers['x-parseflow-event'] || '';
    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { payload = {}; }
    console.log(`[Webhook] ${event || payload.event || 'unknown'} / delivery=${req.headers['x-parseflow-delivery'] || '-'}`);
    console.log(JSON.stringify(payload, null, 2));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Webhook 验签接收端已启动：http://127.0.0.1:${PORT}/`);
});
