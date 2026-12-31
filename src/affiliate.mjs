/** 分销返佣体系：推广码绑定、下级消费按比例返佣、满门槛提现进积分账户 */
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getSettings, getUserById, roundCredits, usableCredits, updateUser } from './store.mjs';
import { ledger } from './billing.mjs';

const FILE = dataPath('core/affiliate.json');
const MAX_RECORDS = 4000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function empty() { return { accounts: {}, records: [] }; }

function read() {
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    if (!raw || typeof raw !== 'object') return empty();
    if (!raw.accounts || typeof raw.accounts !== 'object') raw.accounts = {};
    if (!Array.isArray(raw.records)) raw.records = [];
    return raw;
  } catch { return empty(); }
}

function write(data) {
  if (data.records && data.records.length > MAX_RECORDS) data.records.length = MAX_RECORDS;
  writeJsonAtomic(resolveWritePath(FILE), data);
}

function newCode(accounts) {
  const used = new Set(Object.values(accounts).map((a) => String(a.code || '').toUpperCase()));
  for (let attempt = 0; attempt < 60; attempt++) {
    const bytes = randomBytes(6);
    let body = '';
    for (let i = 0; i < 6; i++) body += ALPHABET[bytes[i] % ALPHABET.length];
    const code = 'AF-' + body;
    if (!used.has(code)) return code;
  }
  return 'AF-' + randomBytes(5).toString('hex').toUpperCase();
}

/** 获取/创建用户的分销账户（惰性创建） */
export function ensureAffiliateAccount(userId) {
  const data = read();
  let acc = data.accounts[userId];
  if (!acc) {
    acc = {
      userId,
      code: newCode(data.accounts),
      createdAt: Date.now(),
      invited: [],
      totalCommission: 0,
      available: 0,
      withdrawn: 0,
      updatedAt: Date.now(),
    };
    data.accounts[userId] = acc;
    write(data);
  }
  return acc;
}

export function findAffiliateByCode(code) {
  const target = String(code || '').trim().toUpperCase();
  if (!target) return null;
  const data = read();
  for (const acc of Object.values(data.accounts)) {
    if (String(acc.code || '').toUpperCase() === target) return acc;
  }
  return null;
}

/**
 * 绑定推广关系：仅首次绑定生效；不可绑定自己；无效码返回 false。
 * 绑定信息写入用户 affiliateBy（用于消费时 O(1) 找到上级）。
 */
export function bindAffiliate(userId, code) {
  const target = String(code || '').trim().toUpperCase();
  if (!target) return { ok: false, message: '未填写推广码' };
  const user = getUserById(userId);
  if (!user) return { ok: false, message: '用户不存在' };
  if (user.affiliateBy) return { ok: false, message: '已绑定推广关系', code: user.affiliateBy };
  const acc = findAffiliateByCode(target);
  if (!acc) return { ok: false, message: '推广码无效' };
  if (acc.userId === userId) return { ok: false, message: '不能绑定自己的推广码' };
  const upper = getUserById(acc.userId);
  if (!upper || !upper.enabled) return { ok: false, message: '推广账户不可用' };
  const data = read();
  const account = data.accounts[acc.userId] || ensureAffiliateAccount(acc.userId);
  if (!Array.isArray(account.invited)) account.invited = [];
  if (!account.invited.some((x) => x.userId === userId)) {
    account.invited.unshift({ userId, username: user.username, at: Date.now() });
    if (account.invited.length > 2000) account.invited.length = 2000;
  }
  account.updatedAt = Date.now();
  write(data);
  updateUser(userId, { affiliateBy: account.code, affiliateByUserId: acc.userId });
  return { ok: true, code: account.code, inviter: upper.username };
}

/**
 * 消费返佣：下级每次真实消费积分时，按比例记入上级分销账户可用余额。
 * amount 为实际扣除的消费积分（不含转赠、提现等内部转移）。
 * 返回本次返佣记录或 null。
 */
export function commissionOnConsumption(userId, amount, source = '') {
  const st = getSettings();
  if (st.affiliateEnabled === false) return null;
  const rate = Math.max(0, Math.min(1, Number(st.affiliateRate) || 0));
  if (!(rate > 0)) return null;
  const base = roundCredits(Math.max(0, Number(amount) || 0));
  if (!(base > 0)) return null;
  const user = getUserById(userId);
  if (!user?.affiliateBy) return null;
  const data = read();
  const acc = Object.values(data.accounts).find((a) => String(a.code || '').toUpperCase() === String(user.affiliateBy).toUpperCase());
  if (!acc || acc.userId === userId) return null;
  const upper = getUserById(acc.userId);
  if (!upper || !upper.enabled) return null;
  const commission = roundCredits(base * rate);
  if (!(commission > 0)) return null;
  acc.available = roundCredits(Math.max(0, Number(acc.available) || 0) + commission);
  acc.totalCommission = roundCredits(Math.max(0, Number(acc.totalCommission) || 0) + commission);
  acc.updatedAt = Date.now();
  const rec = {
    id: randomBytes(6).toString('hex'),
    type: 'commission',
    affiliateUserId: acc.userId,
    fromUserId: userId,
    fromUsername: user.username,
    amount: base,
    rate,
    commission,
    source: String(source || '').slice(0, 80),
    at: Date.now(),
  };
  data.records.unshift(rec);
  write(data);
  return rec;
}

/** 提现：可用佣金达到门槛后一次性转入用户积分账户（30 天有效） */
export function withdrawAffiliate(userId) {
  const st = getSettings();
  if (st.affiliateEnabled === false) return { ok: false, message: '分销返佣功能已关闭' };
  const min = roundCredits(Math.max(0, Number(st.affiliateWithdrawMin) || 0));
  const data = read();
  const acc = data.accounts[userId];
  if (!acc) return { ok: false, message: '暂无返佣账户' };
  const available = roundCredits(Math.max(0, Number(acc.available) || 0));
  if (!(available > 0)) return { ok: false, message: '暂无可提现返佣' };
  if (available < min) return { ok: false, message: `可提现返佣需达到 ${min} 积分`, available, min };
  acc.available = 0;
  acc.withdrawn = roundCredits(Math.max(0, Number(acc.withdrawn) || 0) + available);
  acc.updatedAt = Date.now();
  const rec = {
    id: randomBytes(6).toString('hex'),
    type: 'withdraw',
    affiliateUserId: userId,
    amount: available,
    at: Date.now(),
  };
  data.records.unshift(rec);
  write(data);
  const entry = ledger(userId, available, '分销返佣提现', 'affiliate', { bonus: false });
  const fresh = getUserById(userId);
  return {
    ok: true, amount: available, balance: usableCredits(fresh),
    entry, available: 0, withdrawn: acc.withdrawn,
  };
}

export function affiliateStats(user) {
  const st = getSettings();
  const data = read();
  const acc = data.accounts[user.id] || ensureAffiliateAccount(user.id);
  const invited = Array.isArray(acc.invited) ? acc.invited : [];
  const records = data.records
    .filter((r) => r.affiliateUserId === user.id)
    .slice(0, 50);
  return {
    enabled: st.affiliateEnabled !== false,
    code: acc.code,
    linkPath: `/?ref=${encodeURIComponent(acc.code)}`,
    rate: Math.max(0, Math.min(1, Number(st.affiliateRate) || 0)),
    withdrawMin: roundCredits(Math.max(0, Number(st.affiliateWithdrawMin) || 0)),
    invitedCount: invited.length,
    invitedUsers: invited.slice(0, 50).map((x) => ({
      username: x.username || '', at: x.at || 0,
    })),
    totalCommission: roundCredits(acc.totalCommission || 0),
    available: roundCredits(acc.available || 0),
    withdrawn: roundCredits(acc.withdrawn || 0),
    canWithdraw: roundCredits(acc.available || 0) >= Math.max(0, Number(st.affiliateWithdrawMin) || 0)
      && roundCredits(acc.available || 0) > 0,
    records,
  };
}

/** 后台汇总：全部账户、总返佣、待提现、已提现与最近记录 */
export function affiliateOverview() {
  const data = read();
  const accounts = Object.values(data.accounts).map((acc) => {
    const u = getUserById(acc.userId);
    return {
      userId: acc.userId,
      username: u?.username || '',
      code: acc.code,
      invitedCount: Array.isArray(acc.invited) ? acc.invited.length : 0,
      totalCommission: roundCredits(acc.totalCommission || 0),
      available: roundCredits(acc.available || 0),
      withdrawn: roundCredits(acc.withdrawn || 0),
      createdAt: acc.createdAt || 0,
    };
  }).sort((a, b) => b.totalCommission - a.totalCommission);
  return {
    accounts,
    totals: {
      affiliates: accounts.length,
      invited: accounts.reduce((a, x) => a + x.invitedCount, 0),
      totalCommission: roundCredits(accounts.reduce((a, x) => a + x.totalCommission, 0)),
      available: roundCredits(accounts.reduce((a, x) => a + x.available, 0)),
      withdrawn: roundCredits(accounts.reduce((a, x) => a + x.withdrawn, 0)),
    },
    records: data.records.slice(0, 200),
  };
}
