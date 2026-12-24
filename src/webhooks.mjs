/** Webhook 回调：解析完成/失败事件推送，HMAC-SHA256 签名验签 */
import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { DATA_DIR } from './config.mjs';
import { getServerSecret } from './store.mjs';

const FILE = path.join(DATA_DIR, 'webhooks.json');

export function listWebhooks(userId = null) {
  try {
    const all = JSON.parse(fs.readFileSync(FILE, 'utf8')).hooks || [];
    return userId ? all.filter((h) => h.userId === userId) : all;
  } catch { return []; }
}

function saveAll(hooks) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ hooks }, null, 2) + '\n');
  fs.renameSync(tmp, FILE);
}

export function addWebhook({ userId, url, events = ['parse.success', 'parse.failed'], secret = '' }) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) throw Object.assign(new Error('Webhook 地址必须以 http:// 或 https:// 开头'), { status: 400 });
  const hooks = listWebhooks();
  const rec = {
    id: randomBytes(6).toString('hex'),
    userId,
    url: u,
    events: Array.isArray(events) ? events : ['parse.success', 'parse.failed'],
    secret: String(secret || randomBytes(16).toString('hex')),
    enabled: true,
    createdAt: Date.now(),
    lastStatus: null,
    lastAt: null,
  };
  hooks.unshift(rec);
  saveAll(hooks);
  return rec;
}

export function deleteWebhook(id, userId = null) {
  const hooks = listWebhooks();
  const next = hooks.filter((h) => !(h.id === id && (!userId || h.userId === userId)));
  if (next.length === hooks.length) return false;
  saveAll(next);
  return true;
}

export function signPayload(secret, rawBody) {
  return 'sha256=' + createHmac('sha256', String(secret || getServerSecret())).update(rawBody).digest('hex');
}

async function postOnce(hook, rawBody) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(hook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ParseFlow-Event': hook._event,
        'X-ParseFlow-Signature': signPayload(hook.secret, rawBody),
        'X-ParseFlow-Delivery': hook._delivery,
      },
      body: rawBody,
      signal: ctrl.signal,
    });
    return res.ok;
  } finally { clearTimeout(timer); }
}

/** 异步触发，不阻塞 API 响应；失败重试一次 */
export function dispatchWebhooks({ userId, event, payload }) {
  const hooks = listWebhooks(userId).filter((h) => h.enabled && h.events.includes(event));
  if (!hooks.length) return;
  const delivery = randomBytes(6).toString('hex');
  const rawBody = JSON.stringify({ event, delivery, at: Date.now(), data: payload });
  for (const hook of hooks) {
    const item = { ...hook, _event: event, _delivery: delivery };
    void (async () => {
      let ok = await postOnce(item, rawBody).catch(() => false);
      if (!ok) ok = await postOnce(item, rawBody).catch(() => false);
      const all = listWebhooks();
      const target = all.find((h) => h.id === hook.id);
      if (target) { target.lastStatus = ok ? 'ok' : 'fail'; target.lastAt = Date.now(); saveAll(all); }
    })();
  }
}
