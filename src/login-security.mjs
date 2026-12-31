/**
 * 异常登录告警：新 IP / 新设备登录检测、告警邮件、一键冻结全部会话。
 * - 首次登录只建立可信基线，不发告警；
 * - 后续出现新 IP 或新设备时生成告警记录，并在配置 SMTP 时发送含一次性冻结链接的邮件；
 * - 冻结令牌仅以 SHA-256 摘要落盘，链接一次性使用（成功冻结后失效）。
 */
import fs from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getUserById, updateUser } from './store.mjs';
import { smtpConfig, sendMail } from './mailer.mjs';
import { newLoginAlertMail, siteBaseUrl } from './email-templates.mjs';
import { audit } from './audit.mjs';

const FILE = dataPath('core/login-alerts.json');
const MAX_ALERTS = 500;
const MAX_KNOWN = 30;

function empty() { return { known: {}, alerts: [] }; }

let state = null;
function ensure() {
  if (state) return state;
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    state = raw && typeof raw === 'object' ? { known: raw.known || {}, alerts: Array.isArray(raw.alerts) ? raw.alerts : [] } : empty();
  } catch { state = empty(); }
  return state;
}

function save() {
  const st = ensure();
  if (st.alerts.length > MAX_ALERTS) st.alerts.length = MAX_ALERTS;
  writeJsonAtomic(resolveWritePath(FILE), st);
}

export function deviceLabel(ua = '') {
  const s = String(ua || '');
  if (!s) return '未知设备';
  const os = /Windows NT/i.test(s) ? 'Windows'
    : /iPhone|iPad|iPod/i.test(s) ? 'iOS'
      : /Android/i.test(s) ? 'Android'
        : /Mac OS X|Macintosh/i.test(s) ? 'macOS'
          : /Linux/i.test(s) ? 'Linux' : '未知系统';
  const browser = /Edg\//i.test(s) ? 'Edge'
    : /OPR\/|Opera/i.test(s) ? 'Opera'
      : /Chrome\//i.test(s) ? 'Chrome'
        : /Firefox\//i.test(s) ? 'Firefox'
          : /Safari\//i.test(s) ? 'Safari'
            : /curl\//i.test(s) ? 'curl'
              : /python|httpx|requests/i.test(s) ? 'Python'
                : /node|undici|axios|fetch/i.test(s) ? 'Node.js' : '其他客户端';
  return `${os} · ${browser}`;
}

function deviceIdOf(ua) {
  return createHash('sha256').update(String(ua || 'unknown')).digest('hex').slice(0, 16);
}

function publicAlert(a) {
  return {
    id: a.id, userId: a.userId, username: a.username, at: a.at, ip: a.ip,
    device: a.device, newIp: Boolean(a.newIp), newDevice: Boolean(a.newDevice),
    status: a.status, frozenAt: a.frozenAt || 0, emailSent: Boolean(a.emailSent), emailSentAt: a.emailSentAt || 0,
  };
}

/**
 * 登录成功后调用：检测并记录新 IP / 新设备，必要时创建告警并异步发送邮件。
 * 返回 { first, newIp, newDevice, alert, freezeToken }（freezeToken 仅用于发信，不通过 API 返回）
 */
export async function inspectLogin(user, { ip = '', userAgent = '', now = Date.now() } = {}) {
  const st = ensure();
  const uid = user.id;
  const rec = st.known[uid] || (st.known[uid] = { ips: [], devices: [], lastAt: 0 });
  if (!Array.isArray(rec.ips)) rec.ips = [];
  if (!Array.isArray(rec.devices)) rec.devices = [];
  const first = rec.ips.length === 0 && rec.devices.length === 0;
  const cleanIp = String(ip || '').trim().slice(0, 64) || 'unknown';
  const ua = String(userAgent || '').slice(0, 300);
  const devId = deviceIdOf(ua);
  const newIp = !first && cleanIp !== 'unknown' && !rec.ips.includes(cleanIp);
  const newDevice = !first && !rec.devices.includes(devId);

  if (!rec.ips.includes(cleanIp)) rec.ips.unshift(cleanIp);
  if (!rec.devices.includes(devId)) rec.devices.unshift(devId);
  if (rec.ips.length > MAX_KNOWN) rec.ips.length = MAX_KNOWN;
  if (rec.devices.length > MAX_KNOWN) rec.devices.length = MAX_KNOWN;
  rec.lastAt = now;

  if (first || (!newIp && !newDevice)) {
    save();
    return { first, newIp: false, newDevice: false, alert: null };
  }

  const token = randomBytes(24).toString('hex');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const alert = {
    id: randomBytes(6).toString('hex'),
    userId: uid,
    username: user.username,
    at: now,
    ip: cleanIp,
    device: deviceLabel(ua),
    deviceId: devId,
    newIp,
    newDevice,
    status: 'active',
    tokenHash,
    emailSent: false,
    emailSentAt: 0,
    frozenAt: 0,
  };
  st.alerts.unshift(alert);
  save();
  try { audit({ action: 'auth.login.alert', target: user.username, result: newIp && newDevice ? 'new-ip+device' : newIp ? 'new-ip' : 'new-device', ip: cleanIp }); } catch { /* ignore */ }

  if (smtpConfig().enabled && user.email) {
    const freezeUrl = `${siteBaseUrl()}/api/auth/login-alert/freeze?token=${encodeURIComponent(token)}&id=${encodeURIComponent(alert.id)}`;
    const mail = newLoginAlertMail({
      username: user.username, ip: cleanIp, device: alert.device,
      timeText: new Date(now).toLocaleString('zh-CN', { hour12: false }),
      freezeUrl, newIp, newDevice,
    });
    // 异步发信，不阻塞登录响应；成功后标记 emailSent
    void sendMail(user.email, mail.subject, mail.text, { html: mail.html }).then(() => {
      const cur = ensure().alerts.find((a) => a.id === alert.id);
      if (cur) { cur.emailSent = true; cur.emailSentAt = Date.now(); save(); }
    }).catch(() => { /* 邮件失败不影响登录 */ });
  }
  return { first: false, newIp, newDevice, alert: publicAlert(alert), freezeToken: token };
}

export function listLoginAlerts(userId, limit = 30) {
  const st = ensure();
  return st.alerts
    .filter((a) => a.userId === userId)
    .slice(0, Math.min(100, Math.max(1, Number(limit) || 30)))
    .map(publicAlert);
}

/** 管理员视图：全部登录告警（可按用户名过滤） */
export function listAllLoginAlerts(limit = 100, username = '') {
  const st = ensure();
  const q = String(username || '').trim().toLowerCase();
  return st.alerts
    .filter((a) => !q || String(a.username || '').toLowerCase().includes(q))
    .slice(0, Math.min(500, Math.max(1, Number(limit) || 100)))
    .map(publicAlert);
}

/** 邮箱一键冻结：校验告警 ID 与令牌摘要；冻结后该用户此前签发的全部会话立即失效 */
export function freezeSessionByToken(token, alertId) {
  const st = ensure();
  const alert = st.alerts.find((a) => a.id === String(alertId || '').trim());
  const fail = { ok: false, message: '冻结链接无效或已失效' };
  if (!alert || !token) return fail;
  if (alert.status === 'frozen') {
    return { ok: true, already: true, frozenAt: alert.frozenAt || 0, alert: publicAlert(alert) };
  }
  if (alert.status !== 'active') return fail;
  const provided = Buffer.from(createHash('sha256').update(String(token)).digest('hex'), 'hex');
  const expected = Buffer.from(String(alert.tokenHash || ''), 'hex');
  if (!expected.length || provided.length !== expected.length || !timingSafeEqual(provided, expected)) return fail;
  const now = Date.now();
  alert.status = 'frozen';
  alert.frozenAt = now;
  // 使告警对应的令牌一次性失效
  alert.tokenHash = 'used:' + alert.tokenHash.slice(0, 12);
  const updated = updateUser(alert.userId, { sessionFrozenAt: now });
  if (!updated) return { ok: false, message: '账号不存在' };
  save();
  try { audit({ action: 'auth.session.freeze', target: alert.username, result: 'email-link', ip: alert.ip }); } catch { /* ignore */ }
  return { ok: true, already: false, frozenAt: now, alert: publicAlert(alert), username: alert.username };
}

/** 用户中心手动冻结全部会话 / 管理员协助冻结 */
export function freezeAllSessions(userId, actor = null) {
  const user = getUserById(userId);
  if (!user) return { ok: false, message: '用户不存在' };
  const now = Date.now();
  updateUser(userId, { sessionFrozenAt: now });
  const st = ensure();
  let count = 0;
  for (const a of st.alerts) {
    if (a.userId === userId && a.status === 'active') {
      a.status = 'frozen'; a.frozenAt = now; a.tokenHash = 'used:' + String(a.tokenHash || '').slice(0, 12); count += 1;
    }
  }
  save();
  try { audit({ action: 'auth.session.freeze', target: user.username, result: actor ? `by:${actor}` : 'self', ip: 'console' }); } catch { /* ignore */ }
  return { ok: true, frozenAt: now, frozenAlerts: count };
}
