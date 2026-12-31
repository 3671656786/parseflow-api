/** 套餐、积分流水与兑换码（原子持久化到 data/billing.json） */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomInt } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath, userHomeDir, userHomePath } from './data-paths.mjs';
import { writeJsonAtomic, writeJsonFast } from './fs-util.mjs';
import { db, saveDb, markDirty, getSettings, updateSettings, getUserById, updateUser, roundCredits, grantCredits, chargeCredits, usableCredits } from './store.mjs';
import { archiveLedger } from './sqlite.mjs';
import { activeCreditBonus } from './campaigns.mjs';

const FILE = dataPath('core/billing.json');
const MAX_REDEMPTIONS = 5000;

function empty() {
  return {
    plans: [
      { id: 'free', name: '免费套餐', credits: 500, price: 0, validityDays: 0, enabled: true },
      { id: 'starter', name: '入门套餐', credits: 5000, price: 19, validityDays: 30, enabled: true },
      { id: 'pro', name: '专业套餐', credits: 50000, price: 99, validityDays: 365, enabled: true },
    ],
    freePlanMigrated: true,
    ledger: [],
    invites: [],
    redemptions: [],
  };
}

function normalizeBilling(b) {
  if (!b || typeof b !== 'object') return empty();
  if (!Array.isArray(b.plans)) b.plans = empty().plans;
  // 旧库免费套餐（0 或 100 积分）：一次性升级为 500（用户后续可自由修改，不再覆盖）
  if (!b.freePlanMigrated) {
    const free = b.plans.find((p) => p.id === 'free');
    if (free) {
      free.credits = 500;
      free.name = '免费套餐';
      free.price = 0;
      free.validityDays = 0;
      free.enabled = true;
    }
    b.freePlanMigrated = true;
  }
  if (!Array.isArray(b.ledger)) b.ledger = [];
  if (!Array.isArray(b.invites)) b.invites = [];
  if (!Array.isArray(b.redemptions)) b.redemptions = [];
  return b;
}

let cachedBilling = null;
let cachedMtime = 0;

export function billing() {
  const readFile = resolveReadPath(FILE);
  let mtime = 0;
  try { mtime = fs.statSync(readFile).mtimeMs; } catch { /* 文件不存在 */ }
  if (!mtime) {
    const init = empty();
    const target = resolveWritePath(FILE);
    fs.writeFileSync(target, JSON.stringify(init, null, 2) + '\n');
    cachedBilling = init;
    cachedMtime = fs.statSync(target).mtimeMs;
    return cachedBilling;
  }
  if (cachedBilling && cachedMtime === mtime) return cachedBilling;
  try {
    const raw = JSON.parse(fs.readFileSync(readFile, 'utf8'));
    const migrated = !raw.freePlanMigrated;
    cachedBilling = normalizeBilling(raw);
    cachedMtime = mtime;
    migrateLedgerToHomes(cachedBilling);
    if (migrated) {
      const free = cachedBilling.plans.find((p) => p.id === 'free');
      if (free) updateSettings({ freePlanCredits: free.credits });
      writeJsonAtomic(resolveWritePath(FILE), cachedBilling);
      cachedMtime = fs.statSync(resolveWritePath(FILE)).mtimeMs;
    }
    return cachedBilling;
  } catch { return empty(); }
}

export function saveBilling(b) {
  const data = normalizeBilling(b);
  const target = resolveWritePath(FILE);
  writeJsonAtomic(target, data);
  cachedBilling = data;
  cachedMtime = fs.statSync(target).mtimeMs;
}

let billingSaveTimer = null;

/** 高并发积分流水合并落盘，内存数据立即生效 */
export function scheduleBillingSave() {
  if (billingSaveTimer) return;
  billingSaveTimer = setTimeout(() => {
    billingSaveTimer = null;
    try { saveBilling(cachedBilling || billing()); } catch (e) { console.error('[流水落盘失败]', e); }
  }, 15);
}

process.on('exit', () => {
  if (billingSaveTimer) {
    billingSaveTimer = null;
    try { saveBilling(cachedBilling || billing()); } catch { /* 退出阶段忽略 */ }
  }
});

function creditSourceOf(reason) {
  const s = String(reason || '');
  if (s.includes('签到')) return 'checkin';
  if (s.includes('邀请')) return 'invite';
  if (s.includes('注册赠送')) return 'register';
  if (s.includes('套餐')) return 'plan';
  if (s.includes('历史积分迁移')) return 'legacy';
  if (s.includes('分销返佣')) return 'affiliate';
  if (s.includes('转赠')) return 'transfer';
  return 'other';
}

/** 活动加成来源：在积分批次来源基础上把兑换码单独归类为 redeem */
function bonusSourceOf(reason) {
  const s = String(reason || '');
  if (s.includes('兑换码')) return 'redeem';
  return creditSourceOf(s);
}

/* ───────────── 用户专属积分流水（按用户文件夹隔离，全局聚合供管理员查看） ───────────── */
const dirtyLedgerUsers = new Set();
let ledgerMirrorTimer = null;

function ensureLedgerMirror() {
  if (ledgerMirrorTimer) return;
  ledgerMirrorTimer = setInterval(() => {
    try { flushUserLedgers(10); } catch (e) { console.error('[用户流水落盘失败]', e?.message || e); }
  }, 1000);
  ledgerMirrorTimer.unref?.();
  process.on('exit', () => { try { flushUserLedgers(Infinity); } catch { /* ignore */ } });
}

export function flushUserLedgers(limit = Infinity) {
  if (!dirtyLedgerUsers.size) return;
  const b = billing();
  let count = 0;
  for (const uid of [...dirtyLedgerUsers]) {
    dirtyLedgerUsers.delete(uid);
    count += 1;
    if (limit !== Infinity && count > limit) { dirtyLedgerUsers.add(uid); break; }
    try {
      const entries = (b.ledger || []).filter((l) => l.userId === uid).slice(0, 200);
      writeJsonFast(userHomePath(uid, 'billing.json'), { ledger: entries });
    } catch (e) { console.error('[用户流水写入失败]', uid, e?.message || e); }
  }
}

/** 存量全局流水一次性拆分到各用户专属目录（幂等，保留全局聚合视图） */
function migrateLedgerToHomes(b) {
  if (b.ledgerMigratedToHomes) return;
  const byUser = new Map();
  for (const l of b.ledger || []) {
    if (!l.userId) continue;
    if (!byUser.has(l.userId)) byUser.set(l.userId, []);
    byUser.get(l.userId).push(l);
  }
  for (const [uid, entries] of byUser) {
    try {
      fs.mkdirSync(userHomeDir(uid), { recursive: true });
      writeJsonAtomic(userHomePath(uid, 'billing.json'), { ledger: entries.slice(0, 200) });
    } catch (e) { console.error('[存量流水迁移失败]', uid, e?.message || e); }
  }
  b.ledgerMigratedToHomes = true;
  scheduleBillingSave();
}

/** 积分变动事件（异步通知 Webhook 订阅者；投递扣费流水使用 silent 避免递归触发） */
function notifyCreditsChanged(entry, opts = {}) {
  if (opts.silent || !entry?.userId) return;
  setImmediate(async () => {
    try {
      const { dispatchWebhooks } = await import('./webhooks.mjs');
      await dispatchWebhooks({
        userId: entry.userId,
        event: 'credits.changed',
        payload: {
          delta: entry.delta, balance: entry.balance, reason: entry.reason,
          ref: entry.ref || '', ledgerId: entry.id, at: entry.at,
        },
      });
    } catch { /* 事件通知失败不影响主流程 */ }
  });
}

function appendLedger(userId, entry, opts = {}) {
  const b = billing();
  b.ledger.unshift(entry);
  if (b.ledger.length > 2000) b.ledger.length = 2000;
  dirtyLedgerUsers.add(String(userId));
  ensureLedgerMirror();
  scheduleBillingSave();
  void archiveLedger(entry); // SQLite 旁路归档完整流水历史
  notifyCreditsChanged(entry, opts);
  return entry;
}

export function ledger(userId, delta, reason, ref = '', opts = {}) {
  const user = getUserById(userId);
  if (!user) return null;
  // 限时双倍/加成活动：仅对正向奖励入账生效；转赠、返佣提现等 opts.bonus=false 不参与
  const source = opts.source || bonusSourceOf(reason);
  const bonus = opts.bonus === false ? { multiplier: 1, campaign: null } : activeCreditBonus(Date.now(), source);
  let d = roundCredits(delta);
  let bonusExtra = 0;
  if (d > 0 && bonus.multiplier > 1) {
    const total = roundCredits(d * bonus.multiplier);
    bonusExtra = roundCredits(total - d);
    d = total;
  }
  const reasonText = bonusExtra > 0
    ? `${reason}（活动加成 ×${bonus.multiplier}）`
    : reason;
  let balance;
  if (d > 0) balance = grantCredits(userId, d, creditSourceOf(reason), reasonText);
  else if (d < 0) balance = chargeCredits(userId, -d).balance;
  else balance = usableCredits(user);
  migrateLedgerToHomes(billing());
  const entry = {
    id: randomBytes(6).toString('hex'),
    at: Date.now(), userId, username: user.username, delta: d, reason: reasonText, ref,
    balance,
  };
  if (bonusExtra > 0) {
    entry.bonusExtra = bonusExtra;
    entry.campaignId = bonus.campaign?.id || '';
    entry.campaignName = bonus.campaign?.name || '';
  }
  return appendLedger(userId, entry, opts);
}

export function recordLedgerEntry(userId, delta, reason, ref = '', opts = {}) {
  const user = getUserById(userId);
  if (!user) return null;
  const d = roundCredits(delta);
  migrateLedgerToHomes(billing());
  return appendLedger(userId, {
    id: randomBytes(6).toString('hex'), at: Date.now(), userId, username: user.username,
    delta: d, reason, ref, balance: roundCredits(user.credits || 0),
  }, opts);
}

/* ───────────── 兑换码规则 ───────────── */

export const INVITE_REWARD_TYPES = ['fixed', 'random', 'package', 'tiered'];
const MAX_NUM = 1_000_000_000;

function toNonNegInt(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_NUM, Math.max(0, Math.floor(n)));
}

function toCredits(v, fallback = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(MAX_NUM, roundCredits(Math.max(0, n)));
}

/** 兼容旧数据并补全规则字段（旧码视为：总量 maxUses、每用户 1 次、固定积分） */
export function normalizeInvite(rec = {}) {
  const rewardType = INVITE_REWARD_TYPES.includes(rec.rewardType) ? rec.rewardType : 'fixed';
  const out = {
    code: rec.code,
    enabled: rec.enabled !== false,
    used: toNonNegInt(rec.used, 0),
    note: String(rec.note || '').slice(0, 200),
    createdAt: Number(rec.createdAt) || Date.now(),
    // 使用规则：maxUses=0 表示全站不限总次数；perUserLimit=0 表示每用户不限次数
    maxUses: rec.maxUses === 0 || rec.maxUses === '0' ? 0 : Math.max(1, toNonNegInt(rec.maxUses, 1)),
    perUserLimit: rec.perUserLimit === undefined || rec.perUserLimit === null
      ? 1
      : toNonNegInt(rec.perUserLimit, 0),
    rewardType,
    credits: Math.max(0.01, toCredits(rec.credits, 100)),
    // 时间窗（毫秒时间戳；0 / null 表示不限）
    startsAt: rec.startsAt ? Number(rec.startsAt) || null : null,
    endsAt: rec.endsAt ? Number(rec.endsAt) || null : null,
    // 定向人群（为空表示不限制；两个名单同时存在时任一匹配即可）
    audienceUsers: Array.isArray(rec.audienceUsers)
      ? rec.audienceUsers.map((s) => String(s).trim()).filter(Boolean).slice(0, 200)
      : [],
    audienceEmails: Array.isArray(rec.audienceEmails)
      ? rec.audienceEmails.map((s) => String(s).trim().toLowerCase()).filter(Boolean).slice(0, 200)
      : [],
  };
  if (rewardType === 'random') {
    const min = Math.max(0.01, toCredits(rec.creditsMin, out.credits));
    const max = Math.max(min, toCredits(rec.creditsMax, min));
    out.creditsMin = min;
    out.creditsMax = max;
  }
  if (rewardType === 'package' || rewardType === 'tiered') {
    out.packageDays = toNonNegInt(rec.packageDays, 0);
  }
  if (rewardType === 'tiered') {
    const tiers = Array.isArray(rec.tiers)
      ? rec.tiers
        .map((t) => ({
          credits: Math.max(0.01, toCredits(t?.credits, 0)),
          packageDays: toNonNegInt(t?.packageDays, 0),
        }))
        .filter((t) => t.credits > 0)
        .slice(0, 50)
      : [];
    out.tiers = tiers;
    if (!tiers.length) out.rewardType = 'fixed';
  } else {
    delete out.tiers;
  }
  return out;
}

export function createInvite(opts = {}) {
  const b = billing();
  const code = 'PF-' + randomBytes(6).toString('hex').toUpperCase();
  const rec = normalizeInvite({
    ...opts,
    code,
    used: 0,
    enabled: true,
    createdAt: Date.now(),
  });
  if (rec.endsAt && rec.startsAt && rec.endsAt <= rec.startsAt) {
    throw Object.assign(new Error('失效时间必须晚于生效时间'), { status: 400 });
  }
  if (rec.rewardType === 'tiered' && (!rec.tiers || !rec.tiers.length)) {
    throw Object.assign(new Error('阶梯奖励码至少需要配置 1 档奖励积分（如 100,200,300）'), { status: 400 });
  }
  b.invites.unshift(rec);
  saveBilling(b);
  return rec;
}

export function toggleInvite(code, enabled) {
  const b = billing();
  const hit = b.invites.find((x) => x.code === String(code || '').trim().toUpperCase());
  if (!hit) return null;
  hit.enabled = Boolean(enabled);
  saveBilling(b);
  return normalizeInvite(hit);
}

export function deleteInvite(code) {
  const b = billing();
  const target = String(code || '').trim().toUpperCase();
  const next = b.invites.filter((x) => x.code !== target);
  if (next.length === b.invites.length) return false;
  b.invites = next;
  saveBilling(b);
  return true;
}

function redemptionCounts(b, code) {
  const list = (b.redemptions || []).filter((r) => r.code === code);
  const byUser = new Map();
  for (const r of list) byUser.set(r.userId, (byUser.get(r.userId) || 0) + 1);
  return { list, byUser };
}

export function listInvites() {
  const b = billing();
  return (b.invites || []).map((raw) => {
    const inv = normalizeInvite(raw);
    const { list, byUser } = redemptionCounts(b, inv.code);
    return { ...inv, used: Math.max(inv.used || 0, list.length), redeemedUsers: byUser.size };
  });
}

export function listRedemptions({ code = '', limit = 500 } = {}) {
  const b = billing();
  const target = String(code || '').trim().toUpperCase();
  return (b.redemptions || [])
    .filter((r) => !target || r.code === target)
    .slice(-Math.min(2000, Math.max(1, Number(limit) || 500)))
    .reverse();
}

export function publicInviteSummary(inv) {
  const n = normalizeInvite(inv);
  return { ...n, used: n.used || 0 };
}

function audienceAllowed(inv, user) {
  const users = inv.audienceUsers || [];
  const emails = inv.audienceEmails || [];
  if (!users.length && !emails.length) return true;
  const uname = String(user.username || '').toLowerCase();
  const uid = String(user.id || '').toLowerCase();
  const email = String(user.email || '').toLowerCase();
  if (users.some((u) => {
    const x = String(u).toLowerCase().replace(/^@/, '');
    return x === uname || x === uid;
  })) return true;
  if (email && emails.some((e) => {
    if (e.startsWith('@')) return email.endsWith(e);
    if (e.includes('@')) return email === e;
    return email.split('@')[1] === e;
  })) return true;
  return false;
}

function computeReward(inv, userUses) {
  if (inv.rewardType === 'random') {
    const min = Math.round(inv.creditsMin * 100);
    const max = Math.round(inv.creditsMax * 100);
    return { credits: randomInt(min, max + 1) / 100, packageDays: 0, rewardType: 'random' };
  }
  if (inv.rewardType === 'package') {
    return { credits: inv.credits, packageDays: inv.packageDays || 0, rewardType: 'package' };
  }
  if (inv.rewardType === 'tiered') {
    const idx = Math.min(userUses, inv.tiers.length - 1);
    const tier = inv.tiers[idx];
    return {
      credits: tier.credits,
      packageDays: tier.packageDays || inv.packageDays || 0,
      rewardType: 'tiered',
      tierIndex: idx,
    };
  }
  return { credits: inv.credits, packageDays: 0, rewardType: 'fixed' };
}

/**
 * 兑换：支持单次 / 总量多次 / 每用户限次 / 随机礼包 / 套餐有效期 / 阶梯奖励 /
 * 限时窗口 / 指定用户或邮箱域名白名单，并记录兑换明细。
 */
export function redeemInvite(userId, code, meta = {}) {
  const b = billing();
  const target = String(code || '').trim().toUpperCase();
  const raw = (b.invites || []).find((x) => x.code === target);
  if (!raw) return { ok: false, message: '兑换码不存在' };
  const inv = normalizeInvite(raw);
  const user = getUserById(userId);
  if (!user) return { ok: false, message: '用户不存在' };
  if (!inv.enabled) return { ok: false, message: '兑换码已禁用' };

  const now = Date.now();
  if (inv.startsAt && now < inv.startsAt) return { ok: false, message: '兑换码尚未到生效时间' };
  if (inv.endsAt && now > inv.endsAt) return { ok: false, message: '兑换码已过期' };

  const { list, byUser } = redemptionCounts(b, inv.code);
  const totalUsed = Math.max(inv.used || 0, list.length);
  if (inv.maxUses > 0 && totalUsed >= inv.maxUses) {
    return { ok: false, message: inv.maxUses === 1 ? '该兑换码为单次使用，已被兑换' : '兑换码已达使用次数上限' };
  }
  let userUses = byUser.get(userId) || 0;
  // 兼容历史兑换记录（旧版仅写流水，没有 redemptions 明细）
  if (userUses === 0 && (b.ledger || []).some((l) => l.userId === userId && l.ref === inv.code)) userUses = 1;
  if (inv.perUserLimit > 0 && userUses >= inv.perUserLimit) {
    return { ok: false, message: `每个用户最多兑换 ${inv.perUserLimit} 次，你已达到上限` };
  }

  if (!audienceAllowed(inv, user)) {
    return { ok: false, message: '该兑换码仅限指定用户 / 邮箱兑换' };
  }

  const reward = computeReward(inv, userUses);
  const credits = Math.max(0.01, roundCredits(reward.credits));

  // 若此前套餐积分已过期，先清零再入账，避免过期积分“复活”
  const current = getUserById(userId);
  if (current.creditsExpireAt && Number(current.creditsExpireAt) <= now) {
    updateUser(userId, { credits: 0, creditsExpireAt: 0 });
  }

  const labelMap = { fixed: '固定积分', random: '随机礼包', package: '套餐', tiered: '阶梯奖励' };
  const reason = `兑换码（${labelMap[reward.rewardType] || '积分'}）`;
  const entry = ledger(userId, credits, reason, inv.code);

  let expireAt = null;
  const fresh = getUserById(userId);
  const existingExpire = Number(fresh.creditsExpireAt) || 0;
  if (reward.packageDays > 0) {
    expireAt = Math.max(existingExpire || 0, now + reward.packageDays * 86400000);
    updateUser(userId, { creditsExpireAt: expireAt });
  }

  // 记录兑换明细
  const record = {
    id: randomBytes(6).toString('hex'),
    code: inv.code,
    userId,
    username: user.username,
    at: now,
    ip: String(meta.ip || '').slice(0, 64),
    credits,
    rewardType: reward.rewardType,
    packageDays: reward.packageDays || 0,
    expireAt,
    tierIndex: reward.tierIndex ?? null,
    userUseIndex: userUses + 1,
  };
  b.redemptions = b.redemptions || [];
  b.redemptions.push(record);
  if (b.redemptions.length > MAX_REDEMPTIONS) b.redemptions.splice(0, b.redemptions.length - MAX_REDEMPTIONS);
  // 同步规则字段与累计使用次数
  raw.used = totalUsed + 1;
  raw.perUserLimit = inv.perUserLimit;
  raw.maxUses = inv.maxUses;
  raw.rewardType = inv.rewardType;
  saveBilling(b);

  const latest = getUserById(userId);
  return {
    ok: true,
    credits,
    rewardType: reward.rewardType,
    packageDays: reward.packageDays || 0,
    expireAt,
    balance: latest?.credits ?? credits,
    creditsExpireAt: latest?.creditsExpireAt || 0,
    entry,
    redemption: record,
  };
}

export function savePlan(plan) {
  const b = billing();
  const id = String(plan?.id || '').trim().slice(0, 40) || ('plan_' + randomBytes(4).toString('hex'));
  const clean = {
    id,
    name: String(plan?.name || '套餐').trim().slice(0, 60) || '套餐',
    credits: roundCredits(Math.max(0, Number(plan?.credits ?? plan?.creditsPerMonth) || 0)),
    price: roundCredits(Math.max(0, Number(plan?.price) || 0)),
    validityDays: Math.max(0, Math.floor(Number(plan?.validityDays) || 0)),
    enabled: plan?.enabled !== false,
  };
  if (id === 'free') {
    clean.price = 0;
    clean.name = '免费套餐';
    updateSettings({ freePlanCredits: clean.credits });
  }
  const idx = b.plans.findIndex((p) => p.id === id);
  if (idx >= 0) b.plans[idx] = { ...b.plans[idx], ...clean };
  else b.plans.push(clean);
  saveBilling(b);
  return b.plans;
}

/** 删除自定义套餐，并清除用户身上该套餐的权限引用（回退免费套餐） */
export function deletePlan(id) {
  const b = billing();
  if (String(id) === 'free') return { ok: false, message: '免费套餐不可删除', plans: b.plans };
  const before = b.plans.length;
  b.plans = b.plans.filter((p) => p.id !== id);
  if (b.plans.length === before) return { ok: false, message: '套餐不存在', plans: b.plans };
  saveBilling(b);
  const free = b.plans.find((p) => p.id === 'free') || { name: '免费套餐', credits: getSettings().freePlanCredits || 500, price: 0 };
  let cleared = 0;
  for (const u of db().users || []) {
    if (u.plan?.id === id) {
      u.plan = {
        id: 'free', name: free.name || '免费套餐', price: 0,
        creditsPerMonth: roundCredits(Number(free.credits) || 0),
        startedAt: Date.now(), expiresAt: 0, nextResetAt: Date.now(),
      };
      markDirty('users', u);
      cleared++;
    }
  }
  if (cleared) saveDb();
  return { ok: true, cleared, plans: b.plans };
}

export function publicBilling(userId = null, isAdmin = false) {
  const b = billing();
  return {
    plans: b.plans.filter((p) => p.enabled),
    allPlans: isAdmin ? b.plans : undefined,
    invites: isAdmin ? (b.invites || []).map((x) => normalizeInvite(x)) : [],
    ledger: userId ? b.ledger.filter((l) => l.userId === userId).slice(0, 100) : b.ledger.slice(0, 200),
  };
}

/** 近 7 天用量预测与低余额告警 */
export function usageForecast(userId, now = Date.now()) {
  const b = billing();
  const start = now - 7 * 86400_000;
  let spent = 0;
  const byDay = new Map();
  for (const l of b.ledger || []) {
    if (l.userId !== userId || Number(l.delta) >= 0 || Number(l.at || 0) < start) continue;
    const v = Math.abs(Number(l.delta) || 0);
    spent += v;
    const day = new Date(l.at).toISOString().slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + v);
  }
  const avgDaily = roundCredits(spent / 7);
  const user = getUserById(userId);
  const balance = user ? usableCredits(user) : 0;
  const threshold = Math.max(0, Number(getSettings().lowCreditAlert) || 0);
  return {
    spent7d: roundCredits(spent),
    avgDaily,
    days: [...byDay.entries()].sort((a, c) => a[0].localeCompare(c[0])).map(([day, cost]) => ({ day, cost: roundCredits(cost) })),
    balance,
    estimatedDaysLeft: avgDaily > 0 ? Math.round((balance / avgDaily) * 10) / 10 : null,
    lowCredit: balance <= threshold,
    threshold,
  };
}
