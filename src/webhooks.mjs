/** Webhook 回调：解析完成/失败事件推送，HMAC-SHA256 签名验签 */
import fs from 'node:fs';
import path from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getServerSecret, getSettings, usableCredits, chargeCredits, roundCredits } from './store.mjs';
import { recordLedgerEntry } from './billing.mjs';

const FILE = dataPath('core/webhooks.json');

export function listWebhooks(userId = null) {
  try {
    const all = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8')).hooks || [];
    return userId ? all.filter((h) => h.userId === userId) : all;
  } catch { return []; }
}

function saveAll(hooks) {
  writeJsonAtomic(resolveWritePath(FILE), { hooks });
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

/** 异步触发，不阻塞 API 响应；失败重试一次；每条成功推送按管理员配置扣积分 */
export function dispatchWebhooks({ userId, event, payload }) {
  const hooks = listWebhooks(userId).filter((h) => h.enabled && h.events.includes(event));
  if (!hooks.length) return;
  const cost = roundCredits(Math.max(0, Number(getSettings().webhookCostPerDelivery ?? 1) || 0));
  const delivery = randomBytes(6).toString('hex');
  const rawBody = JSON.stringify({ event, delivery, at: Date.now(), data: payload });
  for (const hook of hooks) {
    const item = { ...hook, _event: event, _delivery: delivery };
    void (async () => {
      let ok = false;
      let insufficient = false;
      if (cost > 0 && usableCredits(hook.userId, true) < cost) {
        insufficient = true;
      } else {
        ok = await postOnce(item, rawBody).catch(() => false);
        if (!ok) {
          if (cost > 0 && usableCredits(hook.userId, true) < cost) insufficient = true;
          else ok = await postOnce(item, rawBody).catch(() => false);
        }
        if (ok && cost > 0) {
          const charged = chargeCredits(hook.userId, cost);
          if (charged.ok) recordLedgerEntry(hook.userId, -cost, `Webhook 推送：${event}`, item.url);
          else console.error('[Webhook 扣费失败]', hook.id, charged.reason);
        }
      }
      const all = listWebhooks();
      const target = all.find((h) => h.id === hook.id);
      if (target) {
        target.lastStatus = insufficient ? 'insufficient_credits' : (ok ? 'ok' : 'fail');
        target.lastAt = Date.now();
        saveAll(all);
      }
    })();
  }
}
