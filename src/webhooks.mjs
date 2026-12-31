/**
 * Webhook 事件订阅中心：
 * - 事件目录：parse.success / parse.failed / credits.changed / key.alert / task.changed
 * - HMAC-SHA256 签名（X-ParseFlow-Signature: sha256=...）
 * - 失败重试队列（指数退避，默认 1s / 5s / 30s，可用 WEBHOOK_RETRY_BASE_MS 缩短测试等待）
 * - 投递日志（最近 1000 条，可按用户 / 订阅过滤，支持重放）
 * - 每条成功推送按后台配置扣积分，扣费流水 silent 标记避免递归触发 credits.changed
 */
import fs from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getServerSecret, getSettings, usableCredits, chargeCredits, roundCredits } from './store.mjs';
import { recordLedgerEntry } from './billing.mjs';

const FILE = dataPath('core/webhooks.json');
const DELIVERY_FILE = dataPath('core/webhook-deliveries.json');
const MAX_DELIVERIES = 1000;
const MAX_HOOKS_PER_USER = 20;

export const WEBHOOK_EVENTS = Object.freeze([
  { id: 'parse.success', label: '解析成功', description: '媒体解析成功并返回结构化结果' },
  { id: 'parse.failed', label: '解析失败', description: '媒体解析失败（参数错误、平台不支持或上游失败）' },
  { id: 'credits.changed', label: '积分变动', description: '账户积分入账或扣费（含消费、签到、转赠、返佣提现等）' },
  { id: 'key.alert', label: 'Key 异常', description: 'API Key 日额度达到 80% 或即将过期' },
  { id: 'task.changed', label: '定时任务状态', description: '定时解析任务执行完成或失败' },
]);
const EVENT_IDS = new Set(WEBHOOK_EVENTS.map((e) => e.id));
const MAX_ATTEMPTS = 4;

export function listWebhookEvents() {
  return WEBHOOK_EVENTS.map((e) => ({ ...e }));
}

export function listWebhooks(userId = null) {
  try {
    const all = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8')).hooks || [];
    return userId ? all.filter((h) => h.userId === userId) : all;
  } catch { return []; }
}

function saveAll(hooks) {
  writeJsonAtomic(resolveWritePath(FILE), { hooks });
}

function normalizeEvents(events, fallback = ['parse.success', 'parse.failed']) {
  const src = events === undefined || events === null ? fallback : (Array.isArray(events) ? events : [events]);
  const clean = [...new Set(src.map((x) => String(x || '').trim()).filter((x) => EVENT_IDS.has(x)))];
  return clean;
}

export function addWebhook({ userId, url, events = ['parse.success', 'parse.failed'], secret = '' }) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) throw Object.assign(new Error('Webhook 地址必须以 http:// 或 https:// 开头'), { status: 400 });
  if (u.length > 1000) throw Object.assign(new Error('Webhook 地址过长（上限 1000 字符）'), { status: 400 });
  const hooks = listWebhooks();
  if (hooks.filter((h) => h.userId === userId).length >= MAX_HOOKS_PER_USER) {
    throw Object.assign(new Error(`每个账号最多添加 ${MAX_HOOKS_PER_USER} 个 Webhook`), { status: 400 });
  }
  const cleanEvents = normalizeEvents(events);
  if (!cleanEvents.length) throw Object.assign(new Error('请至少选择一个有效订阅事件'), { status: 400 });
  const rec = {
    id: randomBytes(6).toString('hex'),
    userId,
    url: u,
    events: cleanEvents,
    secret: String(secret || randomBytes(16).toString('hex')).slice(0, 128),
    enabled: true,
    createdAt: Date.now(),
    lastStatus: null,
    lastAt: null,
  };
  hooks.unshift(rec);
  saveAll(hooks);
  return rec;
}

/** 更新订阅：URL / 事件 / 启停 / 密钥（secret 为空表示保持不变） */
export function updateWebhook(id, userId, patch = {}) {
  const hooks = listWebhooks();
  const hit = hooks.find((h) => h.id === id && (!userId || h.userId === userId));
  if (!hit) return null;
  if (patch.url !== undefined) {
    const u = String(patch.url || '').trim();
    if (!/^https?:\/\//i.test(u) || u.length > 1000) throw Object.assign(new Error('Webhook 地址必须以 http:// 或 https:// 开头'), { status: 400 });
    hit.url = u;
  }
  if (patch.events !== undefined) {
    const clean = normalizeEvents(patch.events, []);
    if (!clean.length) throw Object.assign(new Error('请至少选择一个有效订阅事件'), { status: 400 });
    hit.events = clean;
  }
  if (patch.enabled !== undefined) hit.enabled = Boolean(patch.enabled);
  if (patch.rotateSecret) hit.secret = randomBytes(16).toString('hex');
  else if (typeof patch.secret === 'string' && patch.secret.trim()) hit.secret = patch.secret.trim().slice(0, 128);
  hit.updatedAt = Date.now();
  saveAll(hooks);
  return hit;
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

/* ───────────── 投递日志与重试队列 ───────────── */

function loadDeliveries() {
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(DELIVERY_FILE), 'utf8'));
    return Array.isArray(raw.deliveries) ? raw.deliveries : [];
  } catch { return []; }
}

let deliveryCache = null;
function allDeliveries() {
  if (!deliveryCache) deliveryCache = loadDeliveries();
  return deliveryCache;
}

function persistDeliveries() {
  const list = allDeliveries();
  if (list.length > MAX_DELIVERIES) list.length = MAX_DELIVERIES;
  try { writeJsonAtomic(resolveWritePath(DELIVERY_FILE), { deliveries: list }); }
  catch (e) { console.error('[Webhook 投递日志写入失败]', e?.message || e); }
}

function publicDelivery(d) {
  return {
    id: d.id, hookId: d.hookId, userId: d.userId, event: d.event, url: d.url,
    status: d.status, attempts: d.attempts || 0, maxAttempts: d.maxAttempts || MAX_ATTEMPTS,
    statusCode: d.statusCode || 0, error: d.error || '', durationMs: d.durationMs || 0,
    charge: d.charge || 0, charged: d.charged || 0,
    createdAt: d.createdAt, updatedAt: d.updatedAt, finishedAt: d.finishedAt || 0, nextRetryAt: d.nextRetryAt || 0,
    payloadPreview: d.payloadPreview || '',
  };
}

export function listDeliveries({ userId = null, hookId = '', event = '', status = '', limit = 100 } = {}) {
  const n = Math.min(500, Math.max(1, Number(limit) || 100));
  return allDeliveries()
    .filter((d) => (!userId || d.userId === userId)
      && (!hookId || d.hookId === hookId)
      && (!event || d.event === event)
      && (!status || d.status === status))
    .slice(0, n)
    .map(publicDelivery);
}

export function getDelivery(id, userId = null) {
  const hit = allDeliveries().find((d) => d.id === id);
  if (!hit) return null;
  if (userId && hit.userId !== userId) return null;
  return publicDelivery(hit);
}

function retryDelays() {
  const base = Math.max(10, Number(process.env.WEBHOOK_RETRY_BASE_MS) || 1000);
  return [base, base * 5, base * 30];
}

const processing = new Set();
const retryTimers = new Map();

async function postOnce(hook, rawBody) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  const started = Date.now();
  try {
    const res = await fetch(hook.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'ParseFlow-Webhook/1.0',
        'X-ParseFlow-Event': hook._event,
        'X-ParseFlow-Signature': signPayload(hook.secret, rawBody),
        'X-ParseFlow-Delivery': hook._delivery,
        'X-ParseFlow-Attempt': String(hook._attempt || 1),
      },
      body: rawBody,
      signal: ctrl.signal,
    });
    // 消费响应体，避免连接悬挂；仅保留状态码
    try { await res.arrayBuffer(); } catch { /* ignore */ }
    return { ok: res.ok, status: res.status, durationMs: Date.now() - started };
  } catch (e) {
    return { ok: false, status: 0, error: e?.name === 'AbortError' ? '请求超时（5s）' : (e?.message || '请求失败'), durationMs: Date.now() - started };
  } finally { clearTimeout(timer); }
}

function updateHookStatus(hookId, status) {
  const all = listWebhooks();
  const target = all.find((h) => h.id === hookId);
  if (!target) return;
  target.lastStatus = status;
  target.lastAt = Date.now();
  saveAll(all);
}

async function runDelivery(rec) {
  if (processing.has(rec.id)) return;
  processing.add(rec.id);
  try {
    const hooks = listWebhooks();
    const hook = hooks.find((h) => h.id === rec.hookId);
    if (!hook) {
      rec.status = 'failed'; rec.error = '订阅已删除'; rec.finishedAt = Date.now(); rec.updatedAt = rec.finishedAt;
      persistDeliveries();
      return;
    }
    if (hook.enabled === false) {
      rec.status = 'failed'; rec.error = '订阅已停用'; rec.finishedAt = Date.now(); rec.updatedAt = rec.finishedAt;
      persistDeliveries();
      return;
    }
    rec.attempts = (rec.attempts || 0) + 1;
    rec.nextRetryAt = 0;
    rec.updatedAt = Date.now();
    const cost = roundCredits(Math.max(0, Number(getSettings().webhookCostPerDelivery ?? 1) || 0));
    rec.charge = cost;
    if (cost > 0 && usableCredits(hook.userId, true) < cost) {
      rec.status = 'insufficient_credits';
      rec.error = '积分不足，未推送';
      rec.finishedAt = Date.now();
      rec.updatedAt = rec.finishedAt;
      updateHookStatus(hook.id, 'insufficient_credits');
      persistDeliveries();
      return;
    }
    const rawBody = rec.payload || JSON.stringify({ event: rec.event, delivery: rec.deliveryGroup || rec.id, at: rec.createdAt, data: {} });
    const result = await postOnce({ ...hook, _event: rec.event, _delivery: rec.deliveryGroup || rec.id, _attempt: rec.attempts }, rawBody);
    rec.durationMs = result.durationMs || 0;
    if (result.ok) {
      rec.status = 'success';
      rec.statusCode = result.status;
      rec.error = '';
      rec.finishedAt = Date.now();
      rec.updatedAt = rec.finishedAt;
      if (cost > 0) {
        const charged = chargeCredits(hook.userId, cost);
        if (charged.ok) {
          rec.charged = cost;
          // silent：Webhook 扣费不再触发 credits.changed，避免递归推送/扣费
          recordLedgerEntry(hook.userId, -cost, `Webhook 推送：${rec.event}`, rec.url, { silent: true });
        }
      }
      updateHookStatus(hook.id, 'ok');
      persistDeliveries();
      return;
    }
    rec.statusCode = result.status || 0;
    rec.error = result.error || `HTTP ${result.status || 0}`;
    if (rec.attempts < (rec.maxAttempts || MAX_ATTEMPTS)) {
      const delays = retryDelays();
      const delay = delays[Math.min(rec.attempts - 1, delays.length - 1)];
      rec.status = 'pending';
      rec.nextRetryAt = Date.now() + delay;
      persistDeliveries();
      scheduleRetry(rec.id, delay);
    } else {
      rec.status = 'failed';
      rec.finishedAt = Date.now();
      rec.updatedAt = rec.finishedAt;
      updateHookStatus(hook.id, 'fail');
      persistDeliveries();
    }
  } catch (e) {
    rec.status = 'failed'; rec.error = e?.message || '投递异常';
    rec.finishedAt = Date.now(); rec.updatedAt = rec.finishedAt;
    try { persistDeliveries(); } catch { /* ignore */ }
  } finally {
    processing.delete(rec.id);
  }
}

function scheduleRetry(deliveryId, delayMs) {
  if (retryTimers.has(deliveryId)) return;
  const timer = setTimeout(() => {
    retryTimers.delete(deliveryId);
    const rec = allDeliveries().find((d) => d.id === deliveryId);
    if (rec && rec.status === 'pending') void runDelivery(rec);
  }, Math.max(10, delayMs));
  timer.unref?.();
  retryTimers.set(deliveryId, timer);
}

/** 启动时恢复未完成的投递（进程重启后 pending 投递重新入队） */
export function resumeWebhookDeliveries() {
  let n = 0;
  for (const rec of allDeliveries()) {
    if (rec.status === 'pending' || rec.status === 'processing') {
      rec.status = 'pending';
      n += 1;
      scheduleRetry(rec.id, 50 + n * 20);
    }
  }
  return n;
}

function enqueueDelivery(hook, event, rawBody, sharedDelivery) {
  const rec = {
    id: randomBytes(8).toString('hex'),
    deliveryGroup: sharedDelivery,
    hookId: hook.id,
    userId: hook.userId,
    event,
    url: hook.url,
    status: 'pending',
    attempts: 0,
    maxAttempts: MAX_ATTEMPTS,
    statusCode: 0,
    error: '',
    durationMs: 0,
    charge: 0,
    charged: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    finishedAt: 0,
    nextRetryAt: 0,
    payload: rawBody.length > 12000 ? rawBody.slice(0, 12000) : rawBody,
    payloadPreview: rawBody.length > 600 ? rawBody.slice(0, 600) + '…' : rawBody,
  };
  const list = allDeliveries();
  list.unshift(rec);
  if (list.length > MAX_DELIVERIES) list.length = MAX_DELIVERIES;
  persistDeliveries();
  void runDelivery(rec);
  return rec;
}

/** 异步触发：不阻塞 API 响应；写入投递日志并进入重试队列 */
export function dispatchWebhooks({ userId, event, payload }) {
  const hooks = listWebhooks(userId).filter((h) => h.enabled && Array.isArray(h.events) && h.events.includes(event));
  if (!hooks.length) return 0;
  const delivery = randomBytes(6).toString('hex');
  const rawBody = JSON.stringify({ event, delivery, at: Date.now(), data: payload });
  let count = 0;
  for (const hook of hooks) {
    enqueueDelivery(hook, event, rawBody, delivery);
    count += 1;
  }
  return count;
}

/** 重放一条投递（仅限本人订阅；重新生成投递记录，不修改原记录） */
export function replayDelivery(deliveryId, userId = null) {
  const hit = allDeliveries().find((d) => d.id === deliveryId);
  if (!hit) return { ok: false, message: '投递记录不存在' };
  if (userId && hit.userId !== userId) return { ok: false, message: '无权操作该投递记录' };
  const hook = listWebhooks().find((h) => h.id === hit.hookId);
  if (!hook) return { ok: false, message: '对应 Webhook 订阅已删除' };
  const rec = enqueueDelivery(hook, hit.event, hit.payload || JSON.stringify({ event: hit.event, delivery: randomBytes(6).toString('hex'), at: Date.now(), data: {} }), randomBytes(6).toString('hex'));
  return { ok: true, delivery: publicDelivery(rec) };
}

/** 清理孤立/过期投递日志（保留最近 MAX_DELIVERIES 条，由调度器周期调用） */
export function pruneWebhookDeliveries(now = Date.now(), keepMs = 30 * 86400_000) {
  const list = allDeliveries();
  const before = list.length;
  const kept = list.filter((d) => d.status === 'pending' || (Number(d.createdAt) || 0) >= now - keepMs).slice(0, MAX_DELIVERIES);
  deliveryCache = kept;
  if (kept.length !== before) persistDeliveries();
  return before - kept.length;
}
