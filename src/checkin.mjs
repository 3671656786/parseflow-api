/** 每日签到：随机积分 + 20 以内加减法验证（跨平台、原子持久化到 db.json） */
import { randomInt } from 'node:crypto';
import { db, saveDb, getUserById, getSettings, roundCredits } from './store.mjs';
import { ledger } from './billing.mjs';

const MAX_HISTORY = 60;

function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function prevDayKey(ts = Date.now()) {
  return dayKey(ts - 86400000);
}

function recordOf(userId) {
  const d = db();
  if (!d.checkins || typeof d.checkins !== 'object') d.checkins = {};
  const rec = d.checkins[userId] || { history: [], totalDays: 0, totalCredits: 0, lastDate: '' };
  if (!Array.isArray(rec.history)) rec.history = [];
  return rec;
}

function summarize(rec, settings) {
  const today = dayKey();
  const history = rec.history || [];
  const checkedToday = history.some((h) => h.date === today) || rec.lastDate === today;
  // 连续签到天数：从今天（或昨天）向前回溯
  const dates = new Set(history.map((h) => h.date));
  if (rec.lastDate) dates.add(rec.lastDate);
  let streak = 0;
  let cursor = dates.has(today) ? Date.now() : (dates.has(prevDayKey()) ? Date.now() - 86400000 : 0);
  while (cursor && dates.has(dayKey(cursor))) {
    streak += 1;
    cursor -= 86400000;
  }
  return {
    enabled: Boolean(settings.checkinEnabled),
    min: roundCredits(Math.max(0, Number(settings.checkinMin) || 0)),
    max: roundCredits(Math.max(0, Number(settings.checkinMax) || 0)),
    checkedToday,
    today: dayKey(),
    days: Number(rec.totalDays) || history.length || 0,
    totalCredits: Number(rec.totalCredits) || history.reduce((a, h) => a + (Number(h.amount) || 0), 0),
    streak,
    lastDate: rec.lastDate || '',
    history: history.slice(0, 30),
  };
}

export function checkinStatus(userId) {
  const settings = getSettings();
  const rec = recordOf(userId);
  return summarize(rec, settings);
}

/**
 * 执行签到。captcha 由前端出题（20 以内加减法，结果非负），服务端校验算式与答案一致，
 * 保证「答对算术题才能签到」，同时每日仅一次、随机积分区间由管理员配置。
 */
export function performCheckin(userId, captcha) {
  const settings = getSettings();
  if (!settings.checkinEnabled) {
    return { ok: false, status: 403, code: 40301, message: '每日签到活动已关闭' };
  }
  const user = getUserById(userId);
  if (!user) return { ok: false, status: 404, code: 40401, message: '用户不存在' };

  const { a, b, op, answer } = captcha && typeof captcha === 'object' ? captcha : {};
  const na = Number(a);
  const nb = Number(b);
  const nAns = Number(answer);
  const validNumbers = Number.isInteger(na) && Number.isInteger(nb) && Number.isInteger(nAns)
    && na >= 0 && na <= 20 && nb >= 0 && nb <= 20;
  const validOp = op === '+' || op === '-' || op === '＋' || op === '－';
  if (!validNumbers || !validOp) {
    return { ok: false, status: 400, code: 40004, message: '请先完成算术验证' };
  }
  const plus = op === '+' || op === '＋';
  const expected = plus ? na + nb : na - nb;
  if (expected < 0 || expected > 20) {
    return { ok: false, status: 400, code: 40004, message: '算术题超出范围，请刷新后重试' };
  }
  if (nAns !== expected) {
    return { ok: false, status: 400, code: 40004, message: '算术验证答案不正确，请重新计算' };
  }

  const rec = recordOf(userId);
  const today = dayKey();
  if ((rec.history || []).some((h) => h.date === today) || rec.lastDate === today) {
    return { ok: false, status: 409, code: 40901, message: '今日已签到，明天再来吧', data: summarize(rec, settings) };
  }

  const min = roundCredits(Math.max(0, Number(settings.checkinMin) || 0));
  const max = roundCredits(Math.max(min, Number(settings.checkinMax) || 0));
  const minCents = Math.round(min * 100);
  const maxCents = Math.round(max * 100);
  const amount = maxCents > minCents ? randomInt(minCents, maxCents + 1) / 100 : min;

  const entry = ledger(userId, amount, '每日签到');
  const fresh = getUserById(userId);
  rec.history.unshift({ date: today, amount, at: Date.now() });
  if (rec.history.length > MAX_HISTORY) rec.history.length = MAX_HISTORY;
  rec.totalDays = (Number(rec.totalDays) || 0) + 1;
  rec.totalCredits = roundCredits((Number(rec.totalCredits) || 0) + amount);
  rec.lastDate = today;
  const d = db();
  if (!d.checkins) d.checkins = {};
  d.checkins[userId] = rec;
  saveDb();

  return {
    ok: true,
    amount,
    balance: fresh ? fresh.credits : entry?.balance,
    entry,
    status: summarize(rec, settings),
  };
}
