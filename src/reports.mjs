/** API 用量报表：按日/周/月聚合调用量、积分消耗与平台分布，导出 CSV / PDF，支持订阅邮件 */
import { listLogs, listUsers, getUserById, updateUser, getSettings, roundCredits } from './store.mjs';
import { billing } from './billing.mjs';
import { queryArchive } from './sqlite.mjs';
import { buildPdf } from './pdf.mjs';
import { smtpConfig, sendMail } from './mailer.mjs';
import { usageReportMail } from './email-templates.mjs';

const TZ_SHIFT = 8 * 3600_000;
const DAY = 86400_000;

export function dayKeyOf(ts) {
  return new Date(Number(ts) + TZ_SHIFT).toISOString().slice(0, 10);
}

export function dayStartOf(ts) {
  const n = Number(ts) || Date.now();
  return Math.floor((n + TZ_SHIFT) / DAY) * DAY - TZ_SHIFT;
}

export function periodRange(period = 'monthly', now = Date.now()) {
  const key = ['daily', 'weekly', 'monthly'].includes(period) ? period : 'monthly';
  const today = dayStartOf(now);
  const from = key === 'daily' ? today : key === 'weekly' ? today - 6 * DAY : today - 29 * DAY;
  return { period: key, from, to: now, days: key === 'daily' ? 1 : key === 'weekly' ? 7 : 30 };
}

function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 合并 SQLite 归档（完整历史）与内存日志（最近 200 条），按 id 去重 */
function fetchCalls(userId, from, to) {
  const map = new Map();
  try {
    for (let offset = 0; offset < 5000; offset += 500) {
      const q = queryArchive({ table: 'calls', userId, from, to, limit: 500, offset, order: 'desc' });
      if (!q.ok || !q.rows?.length) break;
      for (const r of q.rows) {
        map.set(String(r.id || `${r.at}:${r.api}:${r.status}:${r.creditsCost}`), {
          id: String(r.id || ''), at: Number(r.at) || 0, api: r.api || '', status: Number(r.status) || 0,
          ok: Boolean(r.ok), creditsCost: Number(r.creditsCost) || 0, platform: r.platform || '',
          elapsedMs: Number(r.elapsedMs) || 0, keyName: r.keyName || '', method: r.method || '',
        });
      }
      if (q.rows.length < 500 || offset + 500 >= Number(q.total || 0)) break;
    }
  } catch { /* SQLite 未启用时回退内存日志 */ }
  for (const l of listLogs({ userId, limit: 200 })) {
    const at = Number(l.at) || 0;
    if (at < from || at > to) continue;
    const id = String(l.id || `${at}:${l.api}:${l.status}:${l.creditsCost}`);
    if (map.has(id)) continue;
    map.set(id, {
      id, at, api: l.api || '', status: Number(l.status) || 0, ok: Boolean(l.ok),
      creditsCost: Number(l.creditsCost) || 0, platform: l.platform || '',
      elapsedMs: Number(l.elapsedMs) || 0, keyName: l.keyName || '', method: l.method || '',
    });
  }
  return [...map.values()].sort((a, b) => b.at - a.at);
}

/**
 * 生成用户用量报表。
 * period: daily | weekly | monthly；也可传 from/to 自定义时间范围（毫秒）。
 */
export function buildUsageReport(userId, { period = 'monthly', from = 0, to = 0, now = Date.now() } = {}) {
  const user = getUserById(userId);
  if (!user) return null;
  const range = (Number.isFinite(Number(from)) && Number(from) > 0 && Number.isFinite(Number(to)) && Number(to) > 0)
    ? { period: 'custom', from: Number(from), to: Number(to), days: Math.max(1, Math.ceil((Number(to) - Number(from)) / DAY)) }
    : periodRange(period, now);
  const calls = fetchCalls(userId, range.from, range.to);
  const success = calls.filter((c) => c.ok || (c.status >= 200 && c.status < 300));
  const failed = calls.length - success.length;
  const creditsSpent = roundCredits(calls.reduce((a, c) => a + Math.max(0, c.creditsCost || 0), 0));
  const elapsed = calls.reduce((a, c) => a + Math.max(0, c.elapsedMs || 0), 0);

  const byPlatform = new Map();
  const byApi = new Map();
  const byDay = new Map();
  const byKey = new Map();
  const bump = (map, key, label, c) => {
    const cur = map.get(key) || { label, calls: 0, success: 0, credits: 0 };
    cur.calls += 1;
    if (c.ok || (c.status >= 200 && c.status < 300)) cur.success += 1;
    cur.credits = roundCredits(cur.credits + Math.max(0, c.creditsCost || 0));
    map.set(key, cur);
  };
  for (let d = range.from; d <= range.to; d += DAY) {
    const key = dayKeyOf(d);
    if (!byDay.has(key)) byDay.set(key, { day: key, calls: 0, success: 0, failed: 0, credits: 0 });
  }
  for (const c of calls) {
    const pKey = c.platform || '其他';
    bump(byPlatform, pKey, pKey, c);
    bump(byApi, c.api || 'unknown', c.api || 'unknown', c);
    if (c.keyName) bump(byKey, c.keyName, c.keyName, c);
    const dk = dayKeyOf(c.at);
    const cur = byDay.get(dk) || { day: dk, calls: 0, success: 0, failed: 0, credits: 0 };
    cur.calls += 1;
    if (c.ok || (c.status >= 200 && c.status < 300)) cur.success += 1; else cur.failed += 1;
    cur.credits = roundCredits(cur.credits + Math.max(0, c.creditsCost || 0));
    byDay.set(dk, cur);
  }
  const sortMap = (map) => [...map.values()].sort((a, b) => b.calls - a.calls || b.credits - a.credits);
  const platforms = sortMap(byPlatform).map((x) => ({
    platform: x.label, calls: x.calls, success: x.success, credits: x.credits,
    successRate: x.calls ? Math.round((x.success / x.calls) * 1000) / 10 : 0,
  }));
  const apis = sortMap(byApi).map((x) => ({
    api: x.label, calls: x.calls, success: x.success, credits: x.credits,
    successRate: x.calls ? Math.round((x.success / x.calls) * 1000) / 10 : 0,
  }));
  const keys = sortMap(byKey).slice(0, 20).map((x) => ({ keyName: x.label, calls: x.calls, credits: x.credits }));
  const daily = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({
    ...d, credits: roundCredits(d.credits),
    successRate: d.calls ? Math.round((d.success / d.calls) * 1000) / 10 : 0,
  }));

  return {
    user: { id: user.id, no: user.no || 0, username: user.username },
    period: range.period,
    from: range.from,
    to: range.to,
    days: range.days,
    generatedAt: now,
    totals: {
      calls: calls.length,
      success: success.length,
      failed,
      successRate: calls.length ? Math.round((success.length / calls.length) * 1000) / 10 : 0,
      creditsSpent,
      avgElapsedMs: calls.length ? Math.round(elapsed / calls.length) : 0,
    },
    platforms,
    apis,
    keys,
    daily,
    // 最近 500 条明细（CSV 中输出）
    calls: calls.slice(0, 500).map((c) => ({
      at: c.at, api: c.api, method: c.method, status: c.status, ok: c.ok || (c.status >= 200 && c.status < 300),
      platform: c.platform, creditsCost: c.creditsCost, elapsedMs: c.elapsedMs, keyName: c.keyName,
    })),
  };
}

export function reportCsv(report) {
  if (!report) return '';
  const rows = [];
  rows.push(['section', 'key', 'value']);
  rows.push(['meta', 'username', report.user.username]);
  rows.push(['meta', 'period', report.period]);
  rows.push(['meta', 'from', dayKeyOf(report.from)]);
  rows.push(['meta', 'to', dayKeyOf(report.to)]);
  rows.push(['meta', 'generatedAt', new Date(report.generatedAt).toISOString()]);
  rows.push(['summary', 'calls', report.totals.calls]);
  rows.push(['summary', 'success', report.totals.success]);
  rows.push(['summary', 'failed', report.totals.failed]);
  rows.push(['summary', 'successRate', `${report.totals.successRate}%`]);
  rows.push(['summary', 'creditsSpent', report.totals.creditsSpent]);
  rows.push(['summary', 'avgElapsedMs', report.totals.avgElapsedMs]);
  rows.push([]);
  rows.push(['daily', 'day', 'calls', 'success', 'failed', 'successRate', 'credits']);
  for (const d of report.daily) rows.push(['daily', d.day, d.calls, d.success, d.failed, `${d.successRate}%`, d.credits]);
  rows.push([]);
  rows.push(['platforms', 'platform', 'calls', 'successRate', 'credits']);
  for (const p of report.platforms) rows.push(['platforms', p.platform, p.calls, `${p.successRate}%`, p.credits]);
  rows.push([]);
  rows.push(['apis', 'api', 'calls', 'successRate', 'credits']);
  for (const a of report.apis) rows.push(['apis', a.api, a.calls, `${a.successRate}%`, a.credits]);
  rows.push([]);
  rows.push(['calls', 'time', 'api', 'method', 'status', 'ok', 'platform', 'creditsCost', 'elapsedMs', 'keyName']);
  for (const c of report.calls) {
    rows.push(['calls', new Date(c.at).toISOString(), c.api, c.method, c.status, c.ok ? 1 : 0, c.platform, c.creditsCost, c.elapsedMs, c.keyName]);
  }
  return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function reportPdf(report) {
  if (!report) return Buffer.alloc(0);
  const lines = [];
  lines.push({ text: `用户：${report.user.username}（编号 ${report.user.no || '—'}）`, bold: true, size: 11 });
  lines.push(`统计周期：${dayKeyOf(report.from)} ~ ${dayKeyOf(report.to)}（${report.period}，共 ${report.days} 天）`);
  lines.push(`生成时间：${new Date(report.generatedAt).toLocaleString('zh-CN', { hour12: false })}`);
  lines.push({ rule: true });
  lines.push({ text: '一、用量汇总', bold: true, size: 12 });
  lines.push(`调用总数：${report.totals.calls} 次    成功：${report.totals.success}    失败：${report.totals.failed}    成功率：${report.totals.successRate}%`);
  lines.push(`积分消耗：${report.totals.creditsSpent}    平均耗时：${report.totals.avgElapsedMs} ms`);
  lines.push({ rule: true });
  lines.push({ text: '二、每日趋势', bold: true, size: 12 });
  lines.push({ text: '日期            调用    成功    失败    成功率    积分', muted: true, size: 9.5 });
  for (const d of report.daily) {
    lines.push(`${d.day}    ${String(d.calls).padStart(5)}  ${String(d.success).padStart(5)}  ${String(d.failed).padStart(5)}  ${String(d.successRate + '%').padStart(7)}  ${String(d.credits).padStart(8)}`);
  }
  lines.push({ rule: true });
  lines.push({ text: '三、平台分布', bold: true, size: 12 });
  if (!report.platforms.length) lines.push({ text: '（暂无调用数据）', muted: true });
  for (const p of report.platforms) {
    lines.push(`${p.platform}：调用 ${p.calls} 次，成功 ${p.success} 次（${p.successRate}%），消耗 ${p.credits} 积分`);
  }
  lines.push({ rule: true });
  lines.push({ text: '四、接口分布', bold: true, size: 12 });
  if (!report.apis.length) lines.push({ text: '（暂无调用数据）', muted: true });
  for (const a of report.apis) {
    lines.push(`${a.api}：调用 ${a.calls} 次，成功率 ${a.successRate}%，消耗 ${a.credits} 积分`);
  }
  if (report.keys.length) {
    lines.push({ rule: true });
    lines.push({ text: '五、密钥用量 Top', bold: true, size: 12 });
    for (const k of report.keys) lines.push(`${k.keyName}：调用 ${k.calls} 次，消耗 ${k.credits} 积分`);
  }
  return buildPdf({
    title: 'ParseFlow API 用量账单',
    subtitle: '本报表由 ParseFlow · 析流 API 自动生成，数据来源为调用日志与 SQLite 归档（如已启用）',
    lines,
    headerRight: 'ParseFlow Usage Report',
    footer: `ParseFlow · ${dayKeyOf(report.from)} ~ ${dayKeyOf(report.to)}`,
  });
}

export function getReportPref(user) {
  const p = user?.reportPref && typeof user.reportPref === 'object' ? user.reportPref : {};
  return {
    enabled: Boolean(p.enabled),
    frequency: ['daily', 'weekly', 'monthly'].includes(p.frequency) ? p.frequency : 'weekly',
    format: p.format === 'csv' ? 'csv' : 'pdf',
    lastSentAt: Number(p.lastSentAt) || 0,
  };
}

export function setReportPref(userId, patch = {}) {
  const user = getUserById(userId);
  if (!user) return null;
  const cur = getReportPref(user);
  const next = {
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : cur.enabled,
    frequency: ['daily', 'weekly', 'monthly'].includes(patch.frequency) ? patch.frequency : cur.frequency,
    format: patch.format === 'csv' ? 'csv' : (patch.format === 'pdf' ? 'pdf' : cur.format),
    lastSentAt: cur.lastSentAt,
  };
  updateUser(userId, { reportPref: next });
  return next;
}

export function reportAttachment(report, format = 'pdf') {
  const stamp = `${dayKeyOf(report.from)}_${dayKeyOf(report.to)}`;
  if (format === 'csv') {
    return { filename: `parseflow-report-${stamp}.csv`, contentType: 'text/csv; charset=utf-8', content: Buffer.from(reportCsv(report), 'utf8') };
  }
  return { filename: `parseflow-report-${stamp}.pdf`, contentType: 'application/pdf', content: reportPdf(report) };
}

function dueByFrequency(pref, now) {
  if (pref.frequency === 'daily') return now - pref.lastSentAt >= DAY;
  if (pref.frequency === 'weekly') return now - pref.lastSentAt >= 7 * DAY;
  return now - pref.lastSentAt >= 30 * DAY;
}

/**
 * 发送到期的订阅报表邮件（可由定时器或测试注入 send 实现调用）。
 * deps: { send, now, smtpEnabled }
 */
export async function runDueReportEmails({ now = Date.now(), send = null, smtpEnabled = null } = {}) {
  const canSend = smtpEnabled !== null ? Boolean(smtpEnabled) : smtpConfig().enabled;
  if (!canSend) return { checked: 0, sent: 0, skipped: 'smtp-disabled', items: [] };
  const items = [];
  let checked = 0;
  const sender = send || (async (to, subject, text, opts) => sendMail(to, subject, text, opts));
  for (const u of listUsers()) {
    if (!u.enabled || !u.email) continue;
    const pref = getReportPref(u);
    if (!pref.enabled || !dueByFrequency(pref, now)) continue;
    checked += 1;
    const report = buildUsageReport(u.id, { period: pref.frequency === 'daily' ? 'daily' : pref.frequency === 'weekly' ? 'weekly' : 'monthly', now });
    const att = reportAttachment(report, pref.format);
    const mail = usageReportMail({
      username: u.username, period: report.period, totals: report.totals,
      fromDay: dayKeyOf(report.from), toDay: dayKeyOf(report.to), filename: att.filename, format: pref.format,
    });
    try {
      await sender(u.email, mail.subject, mail.text, {
        html: mail.html,
        attachments: [{ filename: att.filename, contentType: att.contentType, content: att.content }],
      });
      updateUser(u.id, { reportPref: { ...pref, lastSentAt: now } });
      items.push({ userId: u.id, username: u.username, email: u.email, ok: true, filename: att.filename, period: report.period });
    } catch (e) {
      items.push({ userId: u.id, username: u.username, email: u.email, ok: false, error: e?.message || '发送失败' });
    }
  }
  return { checked, sent: items.filter((x) => x.ok).length, items };
}

/** 立即向用户发送一份用量报表邮件（用户中心「发送测试邮件」/ 管理员手动触发使用） */
export async function sendReportEmailNow(user, { period = 'weekly', format = null, now = Date.now(), send = null } = {}) {
  if (!user?.email) return { ok: false, message: '账号未绑定邮箱，无法发送报表邮件' };
  const pref = getReportPref(user);
  const fmt = format === 'csv' || format === 'pdf' ? format : pref.format;
  const report = buildUsageReport(user.id, { period: ['daily', 'weekly', 'monthly'].includes(period) ? period : 'weekly', now });
  const att = reportAttachment(report, fmt);
  const mail = usageReportMail({
    username: user.username, period: report.period, totals: report.totals,
    fromDay: dayKeyOf(report.from), toDay: dayKeyOf(report.to), filename: att.filename, format: fmt,
  });
  const sender = send || (async (to, subject, text, opts) => sendMail(to, subject, text, opts));
  await sender(user.email, mail.subject, mail.text, {
    html: mail.html,
    attachments: [{ filename: att.filename, contentType: att.contentType, content: att.content }],
  });
  return { ok: true, filename: att.filename, format: fmt, period: report.period, subject: mail.subject, sentTo: user.email };
}

let reportTimer = null;
export function startReportScheduler() {
  if (reportTimer) return;
  reportTimer = setInterval(() => {
    if (getSettings().reportSchedulerEnabled === false) return;
    runDueReportEmails().catch((e) => console.error('[用量报表订阅发送失败]', e?.message || e));
  }, 3600_000);
  reportTimer.unref?.();
}
