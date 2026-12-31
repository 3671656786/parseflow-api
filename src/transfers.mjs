/** 积分转赠：用户间转赠（可设手续费率、日限额与最小额），双向流水与每日额度 */
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import {
  getSettings, getUserById, getUserByName, getUserByEmail, roundCredits, usableCredits,
  chargeCredits, grantCredits, markDirty, saveDb, listUsers,
} from './store.mjs';
import { ledger, recordLedgerEntry } from './billing.mjs';

const FILE = dataPath('core/transfers.json');
const MAX = 5000;

function read() {
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    return raw && Array.isArray(raw.records) ? raw : { records: [] };
  } catch { return { records: [] }; }
}

function write(data) {
  if (data.records.length > MAX) data.records.length = MAX;
  writeJsonAtomic(resolveWritePath(FILE), data);
}

function dayKey(now = Date.now()) {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
}

function resolveRecipient(input) {
  const key = String(input || '').trim();
  if (!key) return null;
  if (key.includes('@')) return getUserByEmail(key);
  const byName = getUserByName(key);
  if (byName) return byName;
  const byId = getUserById(key);
  if (byId) return byId;
  const byUid = (listUsers() || []).find((u) => String(u.uid || '') === key || String(u.no || '') === key);
  return byUid || null;
}

export function transferConfig() {
  const st = getSettings();
  return {
    enabled: st.transferEnabled !== false,
    feeRate: Math.max(0, Math.min(0.5, Number(st.transferFeeRate) || 0)),
    dailyLimit: roundCredits(Math.max(0, Number(st.transferDailyLimit) || 0)),
    min: roundCredits(Math.max(0.01, Number(st.transferMin) || 1)),
  };
}

export function dailyTransferred(userId, now = Date.now()) {
  const day = dayKey(now);
  return roundCredits(read().records
    .filter((r) => r.fromUserId === userId && dayKey(r.at) === day)
    .reduce((a, r) => a + (Number(r.amount) || 0), 0));
}

/** 转赠积分：发送方扣除 amount + fee，接收方到账 amount；手续费不返还、不计返佣 */
export function transferCredits(fromUser, { to, amount, note = '' }) {
  const cfg = transferConfig();
  if (!cfg.enabled) return { ok: false, message: '积分转赠功能已关闭' };
  const target = resolveRecipient(to);
  if (!target) return { ok: false, message: '接收用户不存在（支持用户名 / UID / 编号 / 邮箱）' };
  if (target.id === fromUser.id) return { ok: false, message: '不能转赠给自己' };
  if (!target.enabled) return { ok: false, message: '接收账号已被禁用' };
  const amt = roundCredits(amount);
  if (!(amt > 0)) return { ok: false, message: '转赠积分必须大于 0' };
  if (amt < cfg.min) return { ok: false, message: `单次转赠至少 ${cfg.min} 积分` };
  const fee = roundCredits(amt * cfg.feeRate);
  const debit = roundCredits(amt + fee);
  const sender = getUserById(fromUser.id) || fromUser;
  if (cfg.dailyLimit > 0) {
    const used = dailyTransferred(sender.id);
    if (used + amt > cfg.dailyLimit + 1e-9) {
      return { ok: false, message: `超出单日转赠限额 ${cfg.dailyLimit} 积分（今日已转 ${used}）`, dailyUsed: used, dailyLimit: cfg.dailyLimit };
    }
  }
  const available = usableCredits(sender, true);
  if (available + 1e-9 < debit) {
    return { ok: false, message: `积分不足：需 ${debit}（转赠 ${amt}${fee > 0 ? ` + 手续费 ${fee}` : ''}），可用 ${available}` };
  }
  const charged = chargeCredits(sender.id, debit);
  if (!charged.ok) return { ok: false, message: '积分不足' };
  const cleanNote = String(note || '').trim().slice(0, 120);
  // 接收方入账（不参与双倍活动，也不触发返佣）
  const entryIn = ledger(target.id, amt, `积分转赠来自 ${sender.username}${cleanNote ? `（${cleanNote}）` : ''}`, sender.username, { bonus: false });
  if (!entryIn) {
    // 极端情况回滚发送方
    grantCredits(sender.id, debit, 'other', '转赠失败回滚');
    markDirty('users', sender); saveDb();
    return { ok: false, message: '接收方入账失败，已退回' };
  }
  const rec = {
    id: randomBytes(6).toString('hex'),
    fromUserId: sender.id,
    fromUsername: sender.username,
    toUserId: target.id,
    toUsername: target.username,
    amount: amt,
    fee,
    debit,
    note: cleanNote,
    at: Date.now(),
  };
  const data = read();
  data.records.unshift(rec);
  write(data);
  recordLedgerEntry(sender.id, -debit, `转赠给 ${target.username}${fee > 0 ? `（手续费 ${fee}）` : ''}`, target.username);
  const freshFrom = getUserById(sender.id);
  const freshTo = getUserById(target.id);
  return {
    ok: true,
    transfer: rec,
    balance: usableCredits(freshFrom),
    recipientBalance: usableCredits(freshTo),
    dailyUsed: roundCredits(dailyTransferred(sender.id)),
  };
}

export function listTransfers(userId, limit = 100) {
  const all = read().records;
  const n = Math.min(300, Math.max(1, Number(limit) || 100));
  return {
    sent: all.filter((r) => r.fromUserId === userId).slice(0, n),
    received: all.filter((r) => r.toUserId === userId).slice(0, n),
    dailyUsed: dailyTransferred(userId),
    config: transferConfig(),
  };
}

export function allTransfers(limit = 300) {
  return read().records.slice(0, Math.min(1000, Math.max(1, Number(limit) || 300)));
}
