/** 套餐、积分流水与邀请码（原子持久化到 data/billing.json） */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR } from './config.mjs';
import { db, saveDb, getUserById, updateUser } from './store.mjs';

const FILE = path.join(DATA_DIR, 'billing.json');

function empty() {
  return {
    plans: [
      { id: 'free', name: '基础体验', credits: 100, price: 0, validityDays: 0, enabled: true },
      { id: 'starter', name: '入门套餐', credits: 5000, price: 19, validityDays: 30, enabled: true },
      { id: 'pro', name: '专业套餐', credits: 50000, price: 99, validityDays: 365, enabled: true },
    ],
    ledger: [],
    invites: [],
  };
}

export function billing() {
  if (!fs.existsSync(FILE)) {
    const init = empty();
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify(init, null, 2) + '\n');
    return init;
  }
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return empty(); }
}

export function saveBilling(b) {
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(b, null, 2) + '\n');
  fs.renameSync(tmp, FILE);
}

export function ledger(userId, delta, reason, ref = '') {
  const user = getUserById(userId);
  if (!user) return null;
  updateUser(userId, { credits: Math.max(0, (user.credits || 0) + delta) });
  const b = billing();
  b.ledger.unshift({
    id: randomBytes(6).toString('hex'),
    at: Date.now(), userId, username: user.username, delta, reason, ref,
    balance: Math.max(0, (user.credits || 0) + delta),
  });
  if (b.ledger.length > 2000) b.ledger.length = 2000;
  saveBilling(b);
  return b.ledger[0];
}

export function recordLedgerEntry(userId, delta, reason, ref = '') {
  const user = getUserById(userId);
  if (!user) return null;
  const b = billing();
  b.ledger.unshift({
    id: randomBytes(6).toString('hex'), at: Date.now(), userId, username: user.username,
    delta, reason, ref, balance: user.credits || 0,
  });
  if (b.ledger.length > 2000) b.ledger.length = 2000;
  saveBilling(b);
  return b.ledger[0];
}

export function createInvite({ credits = 100, maxUses = 100, note = '' } = {}) {
  const b = billing();
  const code = 'PF-' + randomBytes(6).toString('hex').toUpperCase();
  const rec = { code, credits: Math.max(1, Number(credits) || 100), maxUses: Math.max(1, Number(maxUses) || 100), used: 0, note, enabled: true, createdAt: Date.now() };
  b.invites.unshift(rec);
  saveBilling(b);
  return rec;
}

export function redeemInvite(userId, code) {
  const b = billing();
  const hit = b.invites.find((x) => x.code === String(code || '').trim().toUpperCase());
  if (!hit) return { ok: false, message: '邀请码不存在' };
  if (!hit.enabled) return { ok: false, message: '邀请码已禁用' };
  if (hit.used >= hit.maxUses) return { ok: false, message: '邀请码已用完' };
  // 同一用户不可重复兑换同一邀请码
  const already = b.ledger.some((l) => l.userId === userId && l.ref === hit.code);
  if (already) return { ok: false, message: '该邀请码已兑换过' };
  hit.used += 1;
  saveBilling(b);
  const entry = ledger(userId, hit.credits, '邀请码兑换', hit.code);
  return { ok: true, credits: hit.credits, entry };
}

export function savePlan(plan) {
  const b = billing();
  const idx = b.plans.findIndex((p) => p.id === plan.id);
  if (idx >= 0) b.plans[idx] = { ...b.plans[idx], ...plan };
  else b.plans.push({ id: randomBytes(5).toString('hex'), ...plan });
  saveBilling(b);
  return b.plans;
}

export function publicBilling(userId = null, isAdmin = false) {
  const b = billing();
  return {
    plans: b.plans.filter((p) => p.enabled),
    invites: isAdmin ? b.invites : [],
    ledger: userId ? b.ledger.filter((l) => l.userId === userId).slice(0, 100) : b.ledger.slice(0, 200),
  };
}
