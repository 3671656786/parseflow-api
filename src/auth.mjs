/** 会话令牌（HMAC 自包含，支持普通用户与管理员；Redis 开启时可选服务端会话白名单） */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getServerSecret, getUserById } from './store.mjs';
import { sessionCheck } from './redis-aux.mjs';
import { touchSession } from './login-security.mjs';

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function signSessionToken(userId) {
  const user = getUserById(userId);
  // iat 必须晚于最近一次会话冻结时间，确保冻结后重新登录签发的新会话立即可用
  const iat = Math.max(Date.now(), Number(user?.sessionFrozenAt || 0) + 1);
  const payload = Buffer.from(JSON.stringify({
    uid: userId, iat, exp: Date.now() + TOKEN_TTL_MS, pv: Number(user?.passwordChangedAt || 0),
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
    // 异常登录告警：一键冻结会话后，冻结时间之前签发的会话全部失效
    const frozenAt = Number(user.sessionFrozenAt || 0);
    if (frozenAt && Number(data.iat || 0) <= frozenAt) return null;
    // 在线会话单踢：命中撤销名单的 token 哈希立即失效（踢下线 / 吊销外部授权）
    const revokes = Array.isArray(user.tokenRevokes) ? user.tokenRevokes : [];
    if (revokes.length) {
      const tokenHash = createHash('sha256').update(token).digest('hex');
      if (revokes.some((r) => r && r.h === tokenHash)) return null;
    }
    touchSession(user.id, token);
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

export function sessionTokenFromReq(req) {
  const fromHeader = extractBearer(req);
  if (fromHeader) return fromHeader;
  const cookie = String(req.headers.cookie || '');
  for (const part of cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === 'ap_session') return part.slice(idx + 1).trim();
  }
  return '';
}

export async function currentSessionUser(req) {
  const token = sessionTokenFromReq(req);
  if (!token) return null;
  const user = verifySessionToken(token);
  if (!user) return null;
  // Redis 会话开启且可用时校验服务端会话是否存在（登出 / 清理后立即失效）；Redis 故障则回退 HMAC
  const alive = await sessionCheck(token, user.id);
  return alive ? user : null;
}
