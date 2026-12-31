/**
 * 多货币充值：支付宝 / 微信 / USDT 等渠道按汇率折算套餐价格。
 * 说明：真实网关支付需额外商户凭据；本模块提供完整订单、汇率快照、渠道说明与后台确认入账，
 * 入账幂等且仅由管理员确认（或后续接入支付回调调用 confirmOrder）。
 */
import fs from 'node:fs';
import { randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import {
  getSettings, getUserById, roundCredits, updateUser, shanghaiMonthStart, markDirty, saveDb,
} from './store.mjs';
import { billing, ledger } from './billing.mjs';
import { audit } from './audit.mjs';

const FILE = dataPath('core/payments.json');
const MAX_ORDERS = 3000;
const ORDER_TTL_MS = 24 * 3600_000;

function defaults() {
  return {
    currencies: [
      { code: 'CNY', name: '人民币', symbol: '¥', rate: 1, enabled: true },
      { code: 'USD', name: '美元', symbol: '$', rate: 0.14, enabled: true },
      { code: 'EUR', name: '欧元', symbol: '€', rate: 0.13, enabled: true },
      { code: 'USDT', name: 'USDT', symbol: '₮', rate: 0.14, enabled: true },
    ],
    channels: [
      { id: 'alipay', name: '支付宝', enabled: false, account: '', note: '请向管理员获取收款码，并在备注中填写订单号', callbackSecret: '' },
      { id: 'wechat', name: '微信支付', enabled: false, account: '', note: '请向管理员获取收款码，并在备注中填写订单号', callbackSecret: '' },
      { id: 'usdt', name: 'USDT（TRC20）', enabled: false, account: '', note: '转账后请将交易哈希提供给管理员核对', callbackSecret: '' },
      { id: 'manual', name: '人工确认', enabled: true, account: '', note: '提交订单后联系管理员确认到账，确认后自动开通套餐', callbackSecret: '' },
    ],
    orders: [],
  };
}

function sanitizeConfig(raw) {
  const def = defaults();
  const currencies = (Array.isArray(raw?.currencies) ? raw.currencies : def.currencies).map((c) => {
    const code = String(c?.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
    const rate = Number(c?.rate);
    if (!code || !Number.isFinite(rate) || rate <= 0 || rate > 100000) return null;
    return {
      code,
      name: String(c?.name || code).trim().slice(0, 30) || code,
      symbol: String(c?.symbol || '').trim().slice(0, 6),
      rate: Math.round(rate * 1e6) / 1e6,
      enabled: c?.enabled !== false,
    };
  }).filter(Boolean);
  const seenC = new Set();
  const uniqCurrencies = currencies.filter((c) => (seenC.has(c.code) ? false : (seenC.add(c.code), true)));
  const channels = (Array.isArray(raw?.channels) ? raw.channels : def.channels).map((c) => {
    const id = String(c?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20);
    if (!id) return null;
    return {
      id,
      name: String(c?.name || id).trim().slice(0, 40) || id,
      enabled: c?.enabled !== false,
      account: String(c?.account || '').trim().slice(0, 200),
      note: String(c?.note || '').trim().slice(0, 300),
      // 支付网关回调签名密钥：仅管理员配置可见，不会出现在公开充值配置中
      callbackSecret: String(c?.callbackSecret || '').trim().slice(0, 200),
    };
  }).filter(Boolean);
  const seenH = new Set();
  const uniqChannels = channels.filter((c) => (seenH.has(c.id) ? false : (seenH.add(c.id), true)));
  return {
    currencies: uniqCurrencies.length ? uniqCurrencies : def.currencies,
    channels: uniqChannels.length ? uniqChannels : def.channels,
  };
}

function read() {
  const def = defaults();
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    if (!raw || typeof raw !== 'object') return def;
    const cfg = sanitizeConfig(raw);
    return { ...cfg, orders: Array.isArray(raw.orders) ? raw.orders : [] };
  } catch { return def; }
}

function write(data) {
  if (data.orders.length > MAX_ORDERS) data.orders.length = MAX_ORDERS;
  writeJsonAtomic(resolveWritePath(FILE), data);
}

export function publicPaymentConfig() {
  const st = getSettings();
  const data = read();
  const plans = (billing().plans || []).filter((p) => p.enabled !== false && Number(p.price) > 0);
  return {
    currencies: data.currencies.filter((c) => c.enabled),
    channels: data.channels.filter((c) => c.enabled).map(({ id, name, note }) => ({ id, name, note })),
    plans: plans.map((p) => ({
      id: p.id, name: p.name, priceCny: roundCredits(Number(p.price) || 0),
      credits: roundCredits(Number(p.credits ?? p.creditsPerMonth) || 0),
      validityDays: Math.max(0, Math.floor(Number(p.validityDays) || 0)),
      prices: Object.fromEntries(data.currencies.filter((c) => c.enabled).map((c) => [c.code, roundMoney(Number(p.price) * c.rate)])),
    })),
    rechargeEnabled: st.rechargeEnabled !== false,
  };
}

export function adminPaymentConfig() {
  const data = read();
  return { currencies: data.currencies, channels: data.channels, orders: data.orders.length };
}

export function savePaymentConfig(patch = {}) {
  const data = read();
  const next = sanitizeConfig({
    currencies: patch.currencies !== undefined ? patch.currencies : data.currencies,
    channels: patch.channels !== undefined ? patch.channels : data.channels,
  });
  data.currencies = next.currencies;
  data.channels = next.channels;
  write(data);
  return { currencies: data.currencies, channels: data.channels };
}

function roundMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

function expireLazy(data, now = Date.now()) {
  let changed = false;
  for (const o of data.orders) {
    if (o.status === 'pending' && o.expiresAt && o.expiresAt <= now) {
      o.status = 'expired';
      o.updatedAt = now;
      changed = true;
    }
  }
  return changed;
}

function publicOrder(o) {
  return {
    id: o.id, userId: o.userId, username: o.username,
    planId: o.planId, planName: o.planName, credits: o.credits, validityDays: o.validityDays,
    basePrice: o.basePrice, currency: o.currency, rate: o.rate, amount: o.amount,
    channel: o.channel, channelName: o.channelName,
    status: o.status, createdAt: o.createdAt, expiresAt: o.expiresAt,
    paidAt: o.paidAt || 0, confirmedBy: o.confirmedBy || '', cancelAt: o.cancelAt || 0,
    instructions: o.instructions || '', note: o.note || '',
  };
}

export function listRechargeOrders({ userId = null, limit = 100 } = {}) {
  const data = read();
  if (expireLazy(data)) write(data);
  const list = userId ? data.orders.filter((o) => o.userId === userId) : data.orders;
  return list.slice(0, Math.min(1000, Math.max(1, Number(limit) || 100))).map(publicOrder);
}

export function createRechargeOrder(user, { planId, currency = 'CNY', channel = 'manual' } = {}) {
  const st = getSettings();
  if (st.rechargeEnabled === false) return { ok: false, message: '充值功能已关闭' };
  const data = read();
  const plan = (billing().plans || []).find((p) => p.id === String(planId || '') && p.enabled !== false);
  if (!plan) return { ok: false, message: '套餐不存在或已下架' };
  const basePrice = roundMoney(Number(plan.price) || 0);
  if (!(basePrice > 0)) return { ok: false, message: '免费套餐无需充值' };
  const cur = data.currencies.find((c) => c.code === String(currency || '').toUpperCase() && c.enabled);
  if (!cur) return { ok: false, message: '不支持或已停用的币种' };
  const ch = data.channels.find((c) => c.id === String(channel || '').toLowerCase() && c.enabled);
  if (!ch) return { ok: false, message: '不支持或已停用的支付渠道' };
  const now = Date.now();
  const pending = data.orders.filter((o) => o.userId === user.id && o.status === 'pending' && (!o.expiresAt || o.expiresAt > now));
  if (pending.length >= 10) return { ok: false, message: '待支付订单过多，请先取消或完成已有订单' };
  const amount = roundMoney(basePrice * cur.rate);
  if (!(amount > 0)) return { ok: false, message: '折算金额无效，请检查汇率配置' };
  const order = {
    id: 'RC' + now.toString(36).toUpperCase() + randomBytes(3).toString('hex').toUpperCase(),
    userId: user.id,
    username: user.username,
    planId: plan.id,
    planName: plan.name,
    credits: roundCredits(Number(plan.credits ?? plan.creditsPerMonth) || 0),
    validityDays: Math.max(1, Math.floor(Number(plan.validityDays) || 30)),
    basePrice, currency: cur.code, currencyName: cur.name, symbol: cur.symbol, rate: cur.rate, amount,
    channel: ch.id, channelName: ch.name,
    status: 'pending', createdAt: now, expiresAt: now + ORDER_TTL_MS, updatedAt: now,
    instructions: [ch.note, ch.account ? `收款账户：${ch.account}` : '', `应付金额：${cur.symbol || ''}${amount} ${cur.code}（订单号 ${orderIdPreview(now)}）`].filter(Boolean).join('；'),
  };
  // instructions 里使用真实订单号
  order.instructions = [ch.note, ch.account ? `收款账户：${ch.account}` : '', `应付金额：${cur.symbol || ''}${amount} ${cur.code}，支付备注请填写订单号 ${order.id}`].filter(Boolean).join('；');
  data.orders.unshift(order);
  write(data);
  return { ok: true, order: publicOrder(order) };
}

function orderIdPreview(now) { return 'RC' + now.toString(36).toUpperCase(); }

/** 管理员确认到账并开通套餐（幂等：已支付订单直接返回，不重复发积分） */
export function confirmRechargeOrder(orderId, adminUser = null) {
  const data = read();
  if (expireLazy(data)) write(data);
  const order = data.orders.find((o) => o.id === String(orderId || '').trim());
  if (!order) return { ok: false, message: '订单不存在' };
  if (order.status === 'paid') return { ok: false, message: '订单已确认，请勿重复操作', order: publicOrder(order) };
  if (order.status !== 'pending') return { ok: false, message: order.status === 'expired' ? '订单已过期' : '订单已取消', order: publicOrder(order) };
  const user = getUserById(order.userId);
  if (!user) return { ok: false, message: '下单用户不存在' };
  const plan = (billing().plans || []).find((p) => p.id === order.planId);
  // 套餐可能已改价或下架：按订单快照的积分与天数入账
  const now = Date.now();
  const days = Math.max(1, Number(order.validityDays) || 30);
  const credits = roundCredits(Math.max(0, Number(order.credits) || 0));
  const target = getUserById(order.userId);
  target.plan = {
    id: order.planId,
    name: order.planName || plan?.name || order.planId,
    price: Number(order.basePrice) || 0,
    creditsPerMonth: credits,
    startedAt: now,
    expiresAt: now + days * 86400_000,
    nextResetAt: shanghaiMonthStart(now, 1),
  };
  markDirty('users', target);
  saveDb();
  let entry = null;
  if (credits > 0) {
    entry = ledger(order.userId, credits, `套餐充值：${order.planName}（${order.currency} ${order.amount}）`, order.id);
  }
  order.status = 'paid';
  order.paidAt = now;
  order.updatedAt = now;
  order.confirmedBy = adminUser?.username || 'system';
  write(data);
  return {
    ok: true,
    order: publicOrder(order),
    user: getUserById(order.userId),
    credits,
    entry,
  };
}

export function cancelRechargeOrder(orderId, actor = null) {
  const data = read();
  const order = data.orders.find((o) => o.id === String(orderId || '').trim());
  if (!order) return { ok: false, message: '订单不存在' };
  if (actor && actor.role !== 'admin' && order.userId !== actor.id) return { ok: false, message: '无权操作该订单' };
  if (order.status !== 'pending') return { ok: false, message: '仅待支付订单可取消' };
  order.status = 'cancelled';
  order.updatedAt = Date.now();
  order.cancelAt = order.updatedAt;
  order.cancelledBy = actor?.username || 'system';
  write(data);
  return { ok: true, order: publicOrder(order) };
}

/** 营收统计（按币种汇总已支付订单） */
export function revenueSummary() {
  const data = read();
  const byCurrency = {};
  let paidCount = 0;
  for (const o of data.orders) {
    if (o.status !== 'paid') continue;
    paidCount += 1;
    const b = byCurrency[o.currency] || (byCurrency[o.currency] = { currency: o.currency, orders: 0, amount: 0, cny: 0 });
    b.orders += 1;
    b.amount = roundMoney(b.amount + Number(o.amount || 0));
    b.cny = roundMoney(b.cny + Number(o.basePrice || 0));
  }
  return { paidCount, pendingCount: data.orders.filter((o) => o.status === 'pending').length, byCurrency };
}

/**
 * 支付网关异步回调：校验 HMAC-SHA256 签名与金额后自动确认订单。
 * 请求体 JSON 字段：{ orderId, amount, tradeNo, status: 'paid', sign }
 * 签名原文：`${orderId}|${amount}|${tradeNo}|${status}`（或对原始请求体签名），
 * 签名结果 hex 放在 sign / signature 字段（可带 sha256= 前缀），密钥为渠道 callbackSecret。
 * 幂等：重复回调已支付订单返回 ok + alreadyPaid，不重复发放积分。
 */
export function handlePaymentCallback(channelId, { rawBody = '', payload = {}, signature = '', ip = '' } = {}) {
  const chId = String(channelId || '').trim().toLowerCase();
  const data = read();
  const ch = data.channels.find((c) => c.id === chId);
  if (!ch) return { ok: false, status: 404, message: '支付渠道不存在' };
  const secret = String(ch.callbackSecret || '').trim();
  if (!secret) return { ok: false, status: 403, message: '该渠道未配置回调密钥，请在后台支付渠道配置中设置' };

  const orderId = String(payload.orderId || payload.out_trade_no || '').trim();
  const tradeNo = String(payload.tradeNo || payload.trade_no || '').trim().slice(0, 120);
  const statusRaw = String(payload.status || payload.result || '').trim().toLowerCase();
  const amount = Number(payload.amount);
  const sign = String(payload.sign || payload.signature || signature || '').trim().replace(/^sha256=/i, '').toLowerCase();
  if (!orderId || !sign) return { ok: false, status: 400, message: '缺少 orderId 或 sign' };

  const canonical = `${orderId}|${amount}|${tradeNo}|${statusRaw}`;
  const candidates = [createHmac('sha256', secret).update(canonical).digest('hex')];
  if (rawBody) candidates.push(createHmac('sha256', secret).update(String(rawBody)).digest('hex'));
  const given = Buffer.from(sign, 'utf8');
  const matched = candidates.some((hex) => {
    const want = Buffer.from(hex, 'utf8');
    return want.length === given.length && timingSafeEqual(want, given);
  });
  if (!matched) {
    try { audit({ action: 'recharge.callback', target: orderId, result: 'invalid_signature', ip: ip || 'gateway' }); } catch { /* ignore */ }
    return { ok: false, status: 401, message: '回调签名校验失败' };
  }
  if (!['paid', 'success', 'succeeded', 'trade_success'].includes(statusRaw)) {
    return { ok: true, ignored: true, message: '非支付成功状态已忽略', orderId };
  }

  const order = data.orders.find((o) => o.id === orderId);
  if (!order) return { ok: false, status: 404, message: '订单不存在' };
  if (order.channel !== chId) return { ok: false, status: 400, message: '订单渠道与回调渠道不一致' };
  if (order.status === 'paid') {
    return { ok: true, alreadyPaid: true, message: '订单已支付，幂等返回', order: publicOrder(order), orderId };
  }
  if (order.status !== 'pending') {
    return { ok: false, status: 400, message: order.status === 'expired' ? '订单已过期' : '订单已取消' };
  }
  if (!Number.isFinite(amount) || Math.abs(amount - Number(order.amount)) > 0.011) {
    return { ok: false, status: 400, message: '回调金额与订单金额不一致' };
  }

  const result = confirmRechargeOrder(orderId, { username: `gateway:${chId}`, role: 'admin' });
  if (!result.ok) return { ok: false, status: 400, message: result.message, order: result.order || null };
  try {
    audit({ action: 'recharge.callback', target: orderId, result: `paid:${tradeNo || '-'}`, ip: ip || 'gateway' });
  } catch { /* ignore */ }
  return {
    ok: true, alreadyPaid: false, order: result.order, orderId,
    credits: result.credits, entry: result.entry, tradeNo,
  };
}
