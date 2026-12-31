/** 直链健康巡检：记录真实解析结果直链样本，定时抽样验证可用性，后台展示平台健康度并自动告警 */
import fs from 'node:fs';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getSettings, listUsers } from './store.mjs';
import { smtpConfig, sendMail } from './mailer.mjs';
import { healthAlertMail } from './email-templates.mjs';
import { audit } from './audit.mjs';

const FILE = dataPath('runtime/health.json');
const MAX_SAMPLES_PER_PLATFORM = 6;
const ALERT_COOLDOWN_MS = 6 * 3600_000;
// 直链样本有效期：超过 7 天的旧样本自动淘汰，避免过期直链把平台误判为不可用
const SAMPLE_TTL_MS = 7 * 24 * 3600_000;

function empty() {
  return { samples: {}, platforms: {}, lastRunAt: 0, runs: 0 };
}

let state = null;
let saveTimer = null;

function ensureLoaded() {
  if (state) return state;
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    state = raw && typeof raw === 'object' ? { ...empty(), ...raw } : empty();
    if (!state.samples || typeof state.samples !== 'object') state.samples = {};
    if (!state.platforms || typeof state.platforms !== 'object') state.platforms = {};
  } catch { state = empty(); }
  return state;
}

function flushNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { writeJsonAtomic(resolveWritePath(FILE), state || empty()); } catch { /* ignore */ }
}

function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; try { writeJsonAtomic(resolveWritePath(FILE), state || empty()); } catch { /* ignore */ } }, 400);
  saveTimer.unref?.();
}

/** 记录一次成功解析得到的直链样本（每平台保留最近若干个不同 URL；读写均在内存中合并落盘） */
export function recordHealthSample({ platform, platformName = '', url, headers = {}, title = '' } = {}) {
  const p = String(platform || '').trim();
  const u = String(url || '').trim();
  if (!p || !/^https?:\/\//i.test(u)) return false;
  const st = ensureLoaded();
  const now = Date.now();
  // 淘汰超过有效期的旧样本，避免过期直链长期影响健康判定
  let list = Array.isArray(st.samples[p]) ? st.samples[p] : [];
  list = list.filter((x) => x && x.url && (!x.at || now - Number(x.at) <= SAMPLE_TTL_MS));
  st.samples[p] = list;
  const cleanHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (k === 'Referer' || k === 'User-Agent' || k === 'Origin') cleanHeaders[k] = String(v || '').slice(0, 300);
  }
  const existing = list.find((x) => x.url === u);
  if (existing) {
    existing.at = now;
    if (!existing.platformName && platformName) existing.platformName = String(platformName).slice(0, 60);
    if (title) existing.title = String(title).slice(0, 120);
  } else {
    list.unshift({ url: u, platformName: String(platformName || p).slice(0, 60), title: String(title || '').slice(0, 120), headers: cleanHeaders, at: now });
    if (list.length > MAX_SAMPLES_PER_PLATFORM) list.length = MAX_SAMPLES_PER_PLATFORM;
  }
  saveSoon();
  return true;
}

/** 单条直链探测：优先 HEAD，不可用时用 GET Range 0-0 兜底（不传输文件本体） */
export async function probeDirectUrl({ url, headers = {}, fetcher = fetch, timeoutMs = 6000 } = {}) {
  const hdrs = { ...headers };
  if (!hdrs['User-Agent']) hdrs['User-Agent'] = 'Mozilla/5.0';
  const attempt = async (method, extra = {}) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const started = Date.now();
    try {
      const res = await fetcher(url, { method, headers: { ...hdrs, ...extra }, redirect: 'follow', signal: ctrl.signal });
      try { if (res.body) await res.body.cancel(); } catch { /* ignore */ }
      return { ok: res.status >= 200 && res.status < 300, status: res.status, ms: Date.now() - started, contentType: res.headers?.get?.('content-type') || '' };
    } catch (e) {
      return { ok: false, status: 0, ms: Date.now() - started, error: e?.name === 'AbortError' ? '超时' : (e?.message || '连接失败') };
    } finally { clearTimeout(timer); }
  };
  let r = await attempt('HEAD');
  if (r.ok) return r;
  // HEAD 不被支持或返回 403/405/501 时，用 1 字节 Range GET 复核
  if ([0, 403, 405, 501].includes(r.status)) {
    const g = await attempt('GET', { Range: 'bytes=0-0' });
    if (g.ok) return g;
    return { ...g, error: g.error || `HTTP ${g.status}` };
  }
  return { ...r, error: r.error || `HTTP ${r.status}` };
}

function rateOf(reachable, checked) {
  return checked > 0 ? Math.round((reachable / checked) * 1000) / 10 : 0;
}

/**
 * 执行一次全平台抽样巡检。
 * options: { now, fetcher, sampleSize, sendAlert(platform, summary, mail), skipEmail }
 */
export async function runHealthCheck({ now = Date.now(), fetcher = fetch, sampleSize = null, sendAlert = null, skipEmail = false } = {}) {
  const settings = getSettings();
  if (settings.healthCheckEnabled === false) return { ok: false, skipped: true, reason: 'disabled', at: now };
  const st = ensureLoaded();
  const limit = Math.min(MAX_SAMPLES_PER_PLATFORM, Math.max(1, Math.floor(Number(sampleSize ?? settings.healthCheckSampleSize) || 3)));
  const threshold = Math.min(1, Math.max(0, Number(settings.healthAlertSuccessRate ?? 0.5)));
  const platforms = Object.keys(st.samples || {}).filter((p) => (st.samples[p] || []).some((s) => s && s.url && (!s.at || now - Number(s.at) <= SAMPLE_TTL_MS)));
  const alerts = [];
  for (const p of platforms) {
    const samples = (st.samples[p] || [])
      .filter((s) => s && s.url && (!s.at || now - Number(s.at) <= SAMPLE_TTL_MS))
      .slice(0, limit);
    const prev = st.platforms[p] || {};
    const items = [];
    for (const s of samples) {
      const r = await probeDirectUrl({ url: s.url, headers: s.headers || {}, fetcher });
      items.push({
        url: s.url, ok: Boolean(r.ok), status: r.status || 0, ms: r.ms || 0,
        contentType: r.contentType || '', error: r.ok ? '' : (r.error || `HTTP ${r.status || 0}`), checkedAt: now,
      });
    }
    const reachable = items.filter((x) => x.ok).length;
    const checked = items.length;
    const successRate = rateOf(reachable, checked);
    const status = reachable === 0 ? 'down' : (reachable / checked < threshold ? 'degraded' : 'healthy');
    const rec = {
      platform: p,
      platformName: prev.platformName || samples[0]?.platformName || p,
      checked, reachable, successRate, status,
      lastCheckAt: now,
      lastOkAt: reachable > 0 ? now : (prev.lastOkAt || 0),
      lastError: items.find((x) => !x.ok)?.error || '',
      consecutiveFailures: reachable === 0 ? (Number(prev.consecutiveFailures) || 0) + 1 : 0,
      alertedAt: Number(prev.alertedAt) || 0,
      items,
    };
    const shouldAlert = status !== 'healthy' && (
      prev.status !== status || !prev.alertedAt || now - Number(prev.alertedAt) > ALERT_COOLDOWN_MS
    );
    if (shouldAlert) {
      rec.alertedAt = now;
      const mail = healthAlertMail({
        platformName: rec.platformName, successRate, reachable, checked, lastError: rec.lastError,
        timeText: new Date(now).toLocaleString('zh-CN', { hour12: false }),
      });
      const alert = { platform: p, platformName: rec.platformName, status, successRate, reachable, checked, lastError: rec.lastError, at: now, emailed: false };
      if (typeof sendAlert === 'function') {
        try { await sendAlert(p, rec, mail); alert.emailed = true; } catch { /* ignore */ }
      } else if (!skipEmail && smtpConfig().enabled) {
        const admin = (listUsers() || []).find((u) => u.role === 'admin' && u.email);
        if (admin?.email) {
          try { await sendMail(admin.email, mail.subject, mail.text, { html: mail.html }); alert.emailed = true; } catch { /* ignore */ }
        }
      }
      try { audit({ action: 'health.alert', target: rec.platformName, result: status, ip: 'scheduler' }); } catch { /* ignore */ }
      alerts.push(alert);
    }
    st.platforms[p] = rec;
  }
  st.lastRunAt = now;
  st.runs = (Number(st.runs) || 0) + 1;
  try { writeJsonAtomic(resolveWritePath(FILE), st); } catch { /* ignore */ }
  const list = Object.values(st.platforms).filter((x) => platforms.includes(x.platform));
  return {
    ok: true, at: now, checkedPlatforms: platforms.length,
    healthy: list.filter((x) => x.status === 'healthy').length,
    degraded: list.filter((x) => x.status === 'degraded').length,
    down: list.filter((x) => x.status === 'down').length,
    alerts,
    platforms: list.map((x) => ({ ...x, items: x.items })),
  };
}

export function healthStatus() {
  const st = ensureLoaded();
  const settings = getSettings();
  const platforms = Object.values(st.platforms || {}).sort((a, b) => {
    const rank = { down: 0, degraded: 1, healthy: 2, unknown: 3 };
    return (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || (b.lastCheckAt || 0) - (a.lastCheckAt || 0);
  });
  const now = Date.now();
  const samples = Object.fromEntries(Object.entries(st.samples || {}).map(([p, arr]) => [
    p,
    Array.isArray(arr) ? arr.filter((s) => s && s.url && (!s.at || now - Number(s.at) <= SAMPLE_TTL_MS)).length : 0,
  ]));
  return {
    enabled: settings.healthCheckEnabled !== false,
    intervalMin: Math.max(1, Math.floor(Number(settings.healthCheckIntervalMin) || 30)),
    sampleSize: Math.max(1, Math.floor(Number(settings.healthCheckSampleSize) || 3)),
    alertSuccessRate: Number(settings.healthAlertSuccessRate ?? 0.5),
    lastRunAt: st.lastRunAt || 0,
    runs: st.runs || 0,
    sampleCounts: samples,
    totals: {
      platforms: platforms.length,
      healthy: platforms.filter((x) => x.status === 'healthy').length,
      degraded: platforms.filter((x) => x.status === 'degraded').length,
      down: platforms.filter((x) => x.status === 'down').length,
    },
    platforms,
  };
}

export function resetHealthStateForTest() {
  state = empty();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
}

let schedulerStarted = false;
export function startHealthScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;
  const tick = async () => {
    try {
      const settings = getSettings();
      if (settings.healthCheckEnabled !== false) {
        const st = ensureLoaded();
        const interval = Math.max(1, Math.floor(Number(settings.healthCheckIntervalMin) || 30)) * 60_000;
        const hasSamples = Object.values(st.samples || {}).some((arr) => Array.isArray(arr) && arr.length);
        if (hasSamples && (!st.lastRunAt || Date.now() - st.lastRunAt >= interval)) {
          await runHealthCheck({ now: Date.now() });
        }
      }
    } catch { /* 巡检失败不影响服务 */ }
    const timer = setTimeout(tick, 60_000);
    timer.unref?.();
  };
  const initial = setTimeout(tick, 60_000);
  initial.unref?.();
}

process.on('exit', () => {
  if (saveTimer) { try { flushNow(); } catch { /* ignore */ } }
});
