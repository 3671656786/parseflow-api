/** 会话令牌（HMAC 自包含，支持普通用户与管理员） */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { getServerSecret, getUserById } from './store.mjs';

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function signSessionToken(userId) {
  const user = getUserById(userId);
  const payload = Buffer.from(JSON.stringify({
    uid: userId, exp: Date.now() + TOKEN_TTL_MS, pv: Number(user?.passwordChangedAt || 0),
  })).toString('base64url');
  const sig = createHmac('sha256', getServerSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = createHmac('sha256', getServerSecret()).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Number.isFinite(data.exp) || data.exp <= Date.now()) return null;
    const user = getUserById(data.uid);
    if (!user?.enabled) return null;
    // 密码重置后旧会话立即失效，必须用新密码重新登录
    if (Number(user.passwordChangedAt || 0) && Number(data.pv || 0) !== Number(user.passwordChangedAt)) return null;
    return user;
  } catch {
    return null;
  }
}

export function extractBearer(req) {
  const auth = req.headers.authorization;
  if (typeof auth !== 'string') return '';
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return auth.trim();
}

export function currentSessionUser(req) {
  const fromHeader = extractBearer(req);
  const user = verifySessionToken(fromHeader);
  if (user) return user;
  const cookie = String(req.headers.cookie || '');
  for (const part of cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === 'ap_session') {
      return verifySessionToken(part.slice(idx + 1).trim());
    }
  }
  return null;
}
