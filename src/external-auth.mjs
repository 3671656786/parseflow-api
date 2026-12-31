/**
 * 外部应用设备授权登录（Device Authorization Flow，类 2FA 确认）
 * - 管理后台注册外部应用：client_id；机密客户端另有 client_secret（仅创建时显示一次，服务端只存哈希）；
 *   纯前端应用可用公共客户端模式（publicClient: true）只带 client_id 发起。
 * - 流程：外部服务 POST /api/external-auth/start 拿 device_code + user_code
 *   → 用户在本站「外部登录授权」页输入验证码确认（或拒绝）
 *   → 外部服务轮询 POST /api/external-auth/poll，授权通过后一次性换取：
 *     ① 绑定该应用的专用受限 API Key（走开放接口计费体系，可随时禁用/删除）
 *     ② 用户中心会话 Token（HMAC，24 小时，随会话冻结/密码修改自动失效）
 * - 数据文件：data/core/external-auth.json（device_code / client_secret 只存 SHA-256）
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath, userHomePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getSettings, getUserById, createKey, getKeyById, updateKey, chargeCredits } from './store.mjs';
import { signSessionToken, verifySessionToken } from './auth.mjs';
import { recordLedgerEntry } from './billing.mjs';
import { audit } from './audit.mjs';
import { registerSession, registerExternalRevokeHook } from './login-security.mjs';

const FILE = dataPath('core/external-auth.json');
const MAX_APPS = 100;
const MAX_REQUESTS = 500;
const MAX_PENDING_PER_APP = 20;
const REQUEST_TTL_MS = 5 * 60_000;        // user_code 有效期 5 分钟
const EXCHANGE_TTL_MS = 2 * 60_000;       // 授权确认后，外部服务需在 2 分钟内轮询换取凭据
const POLL_INTERVAL_MS = 3000;            // 建议轮询间隔
const PRUNE_AFTER_MS = 24 * 3600_000;     // 已结束请求保留 24 小时供查询/审计
const USER_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function empty() { return { apps: [], requests: [], grants: [] }; }

function read() {
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    if (!raw || typeof raw !== 'object') return empty();
    return {
      apps: Array.isArray(raw.apps) ? raw.apps : [],
      requests: Array.isArray(raw.requests) ? raw.requests : [],
      grants: Array.isArray(raw.grants) ? raw.grants : [],
    };
  } catch { return empty(); }
}

function write(data) {
  prune(data);
  writeJsonAtomic(resolveWritePath(FILE), data);
}

function prune(data, now = Date.now()) {
  const cutoff = now - PRUNE_AFTER_MS;
  const before = data.requests.length;
  data.requests = data.requests.filter((r) => {
    const end = r.endedAt || r.expiresAt || 0;
    return !end || end > cutoff;
  });
  if (data.requests.length > MAX_REQUESTS) data.requests.length = MAX_REQUESTS;
  return data.requests.length - before;
}

function sha256(v) {
  return createHash('sha256').update(String(v)).digest('hex');
}

function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

function normalizeUserCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function newUserCode() {
  const raw = randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) code += USER_CODE_ALPHABET[raw[i] % USER_CODE_ALPHABET.length];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function maskSecret(v) {
  const s = String(v || '');
  return s ? `${s.slice(0, 10)}••••` : '';
}

/** 东八区当日 0 点时间戳（每日免费额度按此边界重置） */
function shanghaiDayStart(now = Date.now()) {
  const d = new Date(now + 8 * 3600_000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 8 * 3600_000;
}

/**
 * 计算一次授权的费用。返回 { cost, freeReason, appFirstTime, dailyFreeLeft }
 * freeReason：'first'=应用首次授权（不占每日额度）；'daily'=当日免费额度；null=正常计费
 */
function computeAuthCost(data, userId, appId, now = Date.now()) {
  const st = getSettings();
  const cost = Math.max(0, Math.round(Number(st.externalAuthCost) || 0));
  const freePerDay = Math.max(0, Math.round(Number(st.externalAuthFreePerDay) || 0));
  const appFirstTime = !data.grants.some((g) => g.appId === appId && g.userId === userId);
  if (appFirstTime) return { cost: 0, freeReason: 'first', appFirstTime, dailyFreeLeft: freePerDay };
  const dayStart = shanghaiDayStart(now);
  const dailyFreeUsed = data.grants.filter((g) => g.userId === userId && g.dailyFree && Number(g.createdAt || 0) >= dayStart).length;
  const dailyFreeLeft = Math.max(0, freePerDay - dailyFreeUsed);
  if (dailyFreeLeft > 0) return { cost: 0, freeReason: 'daily', appFirstTime, dailyFreeLeft };
  return { cost, freeReason: null, appFirstTime, dailyFreeLeft: 0 };
}

/* ───────────── 外部应用管理（管理后台） ───────────── */

export function listExternalApps() {
  const data = read();
  const now = Date.now();
  return data.apps.map((a) => ({
    ...publicAppView(a),
    pending: data.requests.filter((r) => r.appId === a.id && r.status === 'pending' && r.expiresAt > now).length,
    grants: data.grants.filter((g) => g.appId === a.id && !g.revokedAt).length,
  }));
}

export function publicAppView(a) {
  return {
    id: a.id,
    name: a.name,
    clientId: a.clientId,
    publicClient: Boolean(a.publicClient),
    clientSecretMask: a.publicClient ? '' : (a.clientSecretMask || ''),
    enabled: a.enabled !== false,
    note: a.note || '',
    createdAt: a.createdAt || 0,
  };
}

export function createExternalApp({ name, note = '', publicClient = true } = {}) {
  const cleanName = String(name || '').trim().slice(0, 60);
  if (!cleanName) throw Object.assign(new Error('请填写应用名称'), { status: 400 });
  const data = read();
  if (data.apps.length >= MAX_APPS) throw Object.assign(new Error(`最多创建 ${MAX_APPS} 个外部应用`), { status: 400 });
  const now = Date.now();
  const app = {
    id: 'ea_' + randomBytes(6).toString('hex'),
    name: cleanName,
    clientId: 'cli_' + randomBytes(9).toString('base64url'),
    publicClient: publicClient !== false,
    clientSecretHash: '',
    clientSecretMask: '',
    enabled: true,
    note: String(note || '').trim().slice(0, 200),
    createdAt: now,
  };
  let clientSecret = '';
  if (!app.publicClient) {
    clientSecret = 'eas_' + randomBytes(24).toString('base64url');
    app.clientSecretHash = sha256(clientSecret);
    app.clientSecretMask = maskSecret(clientSecret);
  }
  data.apps.unshift(app);
  write(data);
  return { app: publicAppView(app), clientSecret };
}

export function updateExternalApp(id, patch = {}) {
  const data = read();
  const app = data.apps.find((a) => a.id === String(id || ''));
  if (!app) return null;
  if (patch.enabled !== undefined) app.enabled = patch.enabled !== false;
  if (patch.note !== undefined) app.note = String(patch.note || '').trim().slice(0, 200);
  write(data);
  return publicAppView(app);
}

export function deleteExternalApp(id) {
  const data = read();
  const app = data.apps.find((a) => a.id === String(id || ''));
  if (!app) return { ok: false };
  // 删除应用同时吊销其全部授权：禁用对应 API Key，避免悬空凭据
  for (const g of data.grants) {
    if (g.appId === app.id && !g.revokedAt) {
      g.revokedAt = Date.now();
      const key = getKeyById(g.keyId);
      if (key) updateKey(g.keyId, { enabled: false });
    }
  }
  data.apps = data.apps.filter((a) => a.id !== app.id);
  write(data);
  audit({ action: 'externalauth.app.delete', target: app.clientId, result: app.name, ip: 'console' });
  return { ok: true, revoked: true };
}

/** 校验 client_id / client_secret（机密客户端），返回应用或抛错 */
export function verifyExternalApp(clientId, clientSecret = '') {
  const st = getSettings();
  if (st.externalAuthEnabled === false) {
    throw Object.assign(new Error('外部登录授权功能已关闭'), { status: 503, code: 50310 });
  }
  const data = read();
  const app = data.apps.find((a) => a.clientId === String(clientId || '').trim());
  if (!app || app.enabled === false) {
    throw Object.assign(new Error('外部应用不存在或已禁用'), { status: 404, code: 40410 });
  }
  if (!app.publicClient) {
    const given = String(clientSecret || '').trim();
    if (!given || !safeEqualHex(sha256(given), app.clientSecretHash)) {
      throw Object.assign(new Error('client_secret 校验失败'), { status: 401, code: 40110 });
    }
  }
  return app;
}

/* ───────────── 授权请求（start / 确认 / 轮询） ───────────── */

export function createAuthRequest(app, { deviceName = '', ip = '' } = {}) {
  const data = read();
  const now = Date.now();
  const pending = data.requests.filter((r) => r.appId === app.id && r.status === 'pending' && r.expiresAt > now);
  if (pending.length >= MAX_PENDING_PER_APP) {
    throw Object.assign(new Error('该应用待确认请求过多，请稍后再试'), { status: 429, code: 42910 });
  }
  let userCode = '';
  for (let attempt = 0; attempt < 20; attempt++) {
    const candidate = newUserCode();
    if (!data.requests.some((r) => r.userCodeNorm === normalizeUserCode(candidate) && r.status === 'pending' && r.expiresAt > now)) {
      userCode = candidate;
      break;
    }
  }
  if (!userCode) throw Object.assign(new Error('验证码生成繁忙，请重试'), { status: 500, code: 50000 });
  const deviceCode = randomBytes(32).toString('base64url'); // 43 字符，仅返回给外部服务，服务端只存哈希
  const request = {
    id: 'rq_' + randomBytes(8).toString('hex'),
    appId: app.id,
    clientId: app.clientId,
    deviceCodeHash: sha256(deviceCode),
    userCode,
    userCodeNorm: normalizeUserCode(userCode),
    deviceName: String(deviceName || '').trim().slice(0, 80),
    ip: String(ip || '').slice(0, 60),
    status: 'pending',
    createdAt: now,
    expiresAt: now + REQUEST_TTL_MS,
    lastPollAt: 0,
    pollCount: 0,
    intervalSec: Math.round(POLL_INTERVAL_MS / 1000),
  };
  data.requests.unshift(request);
  write(data);
  const cost = Math.max(0, Math.round(Number(getSettings().externalAuthCost) || 0));
  return {
    device_code: deviceCode,
    user_code: request.userCode,
    expires_in: Math.round(REQUEST_TTL_MS / 1000),
    interval: request.intervalSec,
    verification_path: '/user?tab=extauth',
    auth_cost: cost,
    first_free: true,
    free_per_day: Math.max(0, Math.round(Number(getSettings().externalAuthFreePerDay) || 0)),
  };
}

export function getRequestByUserCode(code) {
  const norm = normalizeUserCode(code);
  if (norm.length !== 8) return null;
  const data = read();
  const now = Date.now();
  const hit = data.requests.find((r) => r.userCodeNorm === norm && r.status === 'pending' && r.expiresAt > now);
  return hit || null;
}

export function pendingRequestView(r, userId = '') {
  const data = read();
  const app = data.apps.find((a) => a.id === r.appId);
  const freePerDay = Math.max(0, Math.round(Number(getSettings().externalAuthFreePerDay) || 0));
  const p = userId
    ? computeAuthCost(data, userId, r.appId, Date.now())
    : { cost: Math.max(0, Math.round(Number(getSettings().externalAuthCost) || 0)), freeReason: null, appFirstTime: false, dailyFreeLeft: freePerDay };
  return {
    code: r.userCode,
    appName: app?.name || '未知应用',
    appClientId: r.clientId,
    publicClient: app ? Boolean(app.publicClient) : true,
    deviceName: r.deviceName || '',
    ip: r.ip || '',
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    intervalSec: r.intervalSec,
    authCost: p.cost,
    firstFree: p.freeReason === 'first',
    freeReason: p.freeReason,
    freePerDay,
    dailyFreeLeft: p.dailyFreeLeft,
  };
}

/** 用户在本站确认 / 拒绝 */
export function confirmAuthRequest(userId, code, approve, { ip = '' } = {}) {
  const data = read();
  const norm = normalizeUserCode(code);
  const now = Date.now();
  // 在同一份 data 内定位请求，避免二次 read 导致修改丢失
  const r = data.requests.find((x) => x.userCodeNorm === norm && x.status === 'pending' && x.expiresAt > now) || null;
  if (!r) return { ok: false, expired: true, message: '验证码不存在或已过期，请让外部应用重新发起' };
  const user = getUserById(userId);
  if (!user) return { ok: false, message: '用户不存在' };
  if (approve) {
    r.status = 'authorized';
    r.authorizedUserId = userId;
    r.authorizedUsername = user.username;
    r.authorizedAt = now;
    r.exchangeDeadline = now + EXCHANGE_TTL_MS;
    r.lastPollAt = 0; // 允许外部服务立即轮询换取凭据
    audit({ action: 'externalauth.authorize', target: r.userCode, result: r.clientId, username: user.username, ip: ip || 'console' });
  } else {
    r.status = 'denied';
    r.endedAt = now;
    r.deniedAt = now;
    r.authorizedUserId = userId;
    r.authorizedUsername = user.username;
    audit({ action: 'externalauth.deny', target: r.userCode, result: r.clientId, username: user.username, ip: ip || 'console' });
  }
  write(data);
  return { ok: true, status: approve ? 'authorized' : 'denied' };
}

/**
 * 外部服务轮询。返回 { ok, status }：
 * pending / slow_down / denied / authorized（含一次性凭据）/ expired / used / not_found
 */
export function pollAuthRequest(clientId, deviceCode, { clientSecret = '', ip = '' } = {}) {
  const app = verifyExternalApp(clientId, clientSecret);
  const data = read();
  const want = sha256(String(deviceCode || '').trim());
  const r = data.requests.find((x) => safeEqualHex(x.deviceCodeHash, want));
  const now = Date.now();
  if (!r) return { ok: false, status: 'not_found', httpStatus: 404, message: 'device_code 不存在' };
  if (r.clientId !== app.clientId) return { ok: false, status: 'not_found', httpStatus: 404, message: 'device_code 与应用不匹配' };
  if ((r.status === 'pending' || r.status === 'authorized') && r.expiresAt <= now) {
    r.status = 'expired';
    r.endedAt = now;
    write(data);
  }
  if (r.status === 'pending') {
    if (r.lastPollAt && now - r.lastPollAt < r.intervalSec * 1000 * 0.75) {
      return { ok: true, status: 'slow_down', interval: r.intervalSec + 2 };
    }
    r.lastPollAt = now;
    r.pollCount = (r.pollCount || 0) + 1;
    write(data);
    return { ok: true, status: 'pending', expires_in: Math.max(0, Math.round((r.expiresAt - now) / 1000)) };
  }
  if (r.status === 'denied') return { ok: true, status: 'denied', httpStatus: 200 };
  if (r.status === 'expired') return { ok: true, status: 'expired', httpStatus: 410, message: '验证码已过期' };
  if (r.status === 'consumed') return { ok: true, status: 'used', httpStatus: 410, message: '授权码已被使用' };
  if (r.status === 'authorized') {
    if (r.exchangeDeadline && now > r.exchangeDeadline) {
      r.status = 'expired';
      r.endedAt = now;
      write(data);
      return { ok: true, status: 'expired', httpStatus: 410, message: '授权确认已超时未换取，请重新发起' };
    }
    // 一次性颁发：专用受限 API Key + 用户中心会话 Token；授权费同次收取（应用首次免费，另有每日免费额度）
    const user = getUserById(r.authorizedUserId);
    if (!user) return { ok: false, status: 'expired', httpStatus: 410, message: '授权用户不存在' };
    const appName = data.apps.find((a) => a.id === r.appId)?.name || '外部应用';
    const pricing = computeAuthCost(data, user.id, r.appId, now);
    const chargeCost = pricing.cost;
    let charged = 0;
    if (chargeCost > 0) {
      const charge = chargeCredits(user.id, chargeCost);
      if (!charge.ok) {
        // 余额不足：保持 authorized 状态，用户充值后外部服务在时限内重新轮询即可
        return {
          ok: false, status: 'insufficient_credits', httpStatus: 403,
          message: `本次外部登录授权需要 ${chargeCost} 积分，当前余额不足，请充值后重试`,
          needed: chargeCost, status_label: 'insufficient_credits',
        };
      }
      recordLedgerEntry(user.id, -chargeCost, `外部应用授权费：${appName}`, r.id, { bonus: false });
      charged = chargeCost;
    }
    const { record, secret } = createKey({
      userId: user.id,
      name: `外部应用:${appName}`.slice(0, 60),
      note: `device-auth app=${r.clientId} rq=${r.id.slice(0, 10)}`,
    });
    const sessionToken = signSessionToken(user.id);
    const sessionTokenHash = sha256(sessionToken); // 吊销授权时据此让该 Token 立即失效
    const grant = {
      id: 'gr_' + randomBytes(8).toString('hex'),
      appId: r.appId,
      clientId: r.clientId,
      appName,
      userId: user.id,
      username: user.username,
      keyId: record.id,
      keyName: record.name,
      deviceName: r.deviceName || '',
      requestId: r.id,
      createdAt: now,
      lastUsedAt: now,
      revokedAt: 0,
      tokenHash: sessionTokenHash,
      creditsCost: charged,
      freeCharge: chargeCost === 0,
      dailyFree: chargeCost === 0 && pricing.freeReason === 'daily',
    };
    data.grants.unshift(grant);
    // 登记「外部应用」会话，纳入用户中心在线会话列表（支持单踢，踢下线联动吊销授权）
    registerSession(user.id, sessionToken, {
      ip: ip || '', kind: 'external',
      appName: r.deviceName ? `${appName} · ${r.deviceName}` : appName,
      grantId: grant.id,
    });
    r.status = 'consumed';
    r.endedAt = now;
    r.consumedAt = now;
    r.keyId = record.id;
    r.grantId = grant.id;
    r.creditsCost = charged;
    r.freeCharge = chargeCost === 0;
    r.freeReason = pricing.freeReason;
    write(data);
    audit({ action: 'externalauth.token', target: r.userCode, result: `${user.username} key=${record.id} cost=${charged}${pricing.freeReason ? ` (${pricing.freeReason})` : ''}`, ip: ip || 'gateway' });
    return {
      ok: true,
      status: 'authorized',
      apiKey: { id: record.id, name: record.name, secret },
      sessionToken,
      tokenType: 'Bearer',
      expiresIn: 24 * 3600,
      user: { id: user.id, uid: user.uid || '', username: user.username },
      appName,
      creditsCost: charged,
      free: chargeCost === 0,
      freeReason: pricing.freeReason,
    };
  }
  return { ok: false, status: 'not_found', httpStatus: 404, message: '授权请求不存在' };
}

/* ───────────── 授权记录（用户 / 管理后台） ───────────── */

export function grantView(g) {
  const key = getKeyById(g.keyId);
  return {
    id: g.id,
    appId: g.appId,
    clientId: g.clientId,
    appName: g.appName,
    userId: g.userId,
    username: g.username,
    keyId: g.keyId,
    keyName: g.keyName,
    keyEnabled: key ? key.enabled !== false : false,
    keyMask: key?.mask || '',
    deviceName: g.deviceName || '',
    createdAt: g.createdAt,
    lastUsedAt: g.lastUsedAt || g.createdAt,
    revokedAt: g.revokedAt || 0,
    creditsCost: Number(g.creditsCost) || 0,
    freeReason: Number(g.creditsCost) > 0 ? null : (g.dailyFree ? 'daily' : 'first'),
    dailyFree: Boolean(g.dailyFree),
  };
}

export function listUserGrants(userId) {
  return read().grants.filter((g) => g.userId === userId).map(grantView);
}

export function listAllGrants(limit = 200) {
  return read().grants.slice(0, Math.max(1, Math.min(1000, Number(limit) || 200))).map(grantView);
}

export function listRecentRequests(limit = 100) {
  const now = Date.now();
  const data = read();
  const appNameOf = (r) => data.apps.find((a) => a.id === r.appId)?.name || '未知应用';
  return data.requests.slice(0, Math.max(1, Math.min(500, Number(limit) || 100))).map((r) => ({
    id: r.id,
    userCode: r.userCode,
    appName: appNameOf(r),
    clientId: r.clientId,
    deviceName: r.deviceName || '',
    ip: r.ip || '',
    status: r.status,
    createdAt: r.createdAt,
    expiresAt: r.expiresAt,
    authorizedUsername: r.authorizedUsername || '',
    authorizedAt: r.authorizedAt || 0,
    pending: r.status === 'pending' && r.expiresAt > now,
  }));
}

export function revokeGrant(id, { userId = null, actor = 'user', ip = '' } = {}) {
  const data = read();
  const g = data.grants.find((x) => x.id === String(id || ''));
  if (!g) return { ok: false, message: '授权记录不存在' };
  if (userId && g.userId !== userId) return { ok: false, message: '无权操作该授权' };
  if (g.revokedAt) return { ok: true, alreadyRevoked: true };
  g.revokedAt = Date.now();
  const key = getKeyById(g.keyId);
  if (key) updateKey(g.keyId, { enabled: false });
  write(data);
  audit({ action: 'externalauth.revoke', target: g.clientId, result: g.username, ip: ip || actor });
  return { ok: true };
}

export function externalAuthStats() {
  const data = read();
  const now = Date.now();
  return {
    apps: data.apps.length,
    appsEnabled: data.apps.filter((a) => a.enabled !== false).length,
    pending: data.requests.filter((r) => r.status === 'pending' && r.expiresAt > now).length,
    grants: data.grants.filter((g) => !g.revokedAt).length,
    grantsRevoked: data.grants.filter((g) => g.revokedAt).length,
  };
}

/* ───────────── Token 校验（方案 B：外部项目以本站为账号源） ───────────── */

/** 外部应用校验其用户持有的会话 Token；返回 { ok, valid, userId, uid, username } */
export function verifyTokenForApp(clientId, clientSecret, token) {
  verifyExternalApp(clientId, clientSecret);
  const user = verifySessionToken(String(token || '').trim());
  if (!user) return { ok: false, valid: false };
  // 吊销的授权：其签发的会话 Token 立即失效（即使 HMAC 本身未过期）
  if (isExternalTokenRevoked(user.id, token)) return { ok: false, valid: false, revoked: true };
  return { ok: true, valid: true, userId: user.id, uid: user.uid || '', username: user.username };
}

/** 该会话 Token 是否属于已吊销/已删除应用的外部授权（供 verify 与云端存储鉴权调用） */
export function isExternalTokenRevoked(userId, token) {
  if (!userId || !token) return false;
  const want = sha256(String(token));
  const data = read();
  return data.grants.some((g) => g.userId === userId && g.tokenHash === want && g.revokedAt);
}

/* ───────────── 云端 KV 存储（按用户隔离的命名空间文档，供 /api/cloud/* 适配器转发） ─────────────
 * 路径：users/homes/<userId>/cloud/<ns>.json
 * 约束：ns 1-40 位 [a-z0-9_-]；key 1-120 位 [A-Za-z0-9_-]；单条 ≤512KB；
 *       每命名空间 ≤200 条；每用户 ≤50 个命名空间、总量 ≤5MB。
 */
const CLOUD_NS_RE = /^[a-z0-9_-]{1,40}$/;
const CLOUD_KEY_RE = /^[A-Za-z0-9_-]{1,120}$/;
const CLOUD_VALUE_MAX = 512 * 1024;
const CLOUD_KEYS_PER_NS = 200;
const CLOUD_NS_PER_USER = 50;
const CLOUD_USER_TOTAL = 5 * 1024 * 1024;

function cloudErr(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function cloudNsFile(userId, ns) {
  if (!CLOUD_NS_RE.test(String(ns || ''))) throw cloudErr('命名空间不合法（1-40 位小写字母/数字/下划线/中划线）');
  return userHomePath(userId, 'cloud/' + ns + '.json');
}

function readCloudNs(userId, ns) {
  try {
    const raw = JSON.parse(fs.readFileSync(cloudNsFile(userId, ns), 'utf8'));
    if (raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object') return raw;
  } catch { /* 不存在按空处理 */ }
  return { ns, updatedAt: 0, entries: {} };
}

function cloudNsStats(userId) {
  const dir = userHomePath(userId, 'cloud');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { files = []; }
  let total = 0;
  for (const f of files) {
    try { total += fs.statSync(path.join(dir, f)).size; } catch { /* ignore */ }
  }
  return { count: files.length, total };
}

export function cloudList(userId, ns) {
  const d = readCloudNs(userId, ns);
  const keys = Object.entries(d.entries).map(([k, v]) => ({ key: k, size: Number(v.size) || 0, updatedAt: Number(v.updatedAt) || 0 }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return { ns, updatedAt: Number(d.updatedAt) || 0, count: keys.length, keys };
}

export function cloudGet(userId, ns, key) {
  if (!CLOUD_KEY_RE.test(String(key || ''))) throw cloudErr('数据键不合法');
  const d = readCloudNs(userId, ns);
  const e = d.entries[key];
  if (!e) return { ok: false, notFound: true, message: '数据不存在' };
  return { ok: true, ns, key, value: e.value, updatedAt: Number(e.updatedAt) || 0 };
}

export function cloudPut(userId, ns, key, value) {
  if (!CLOUD_KEY_RE.test(String(key || ''))) throw cloudErr('数据键不合法（1-120 位字母/数字/下划线/中划线）');
  const text = JSON.stringify(value === undefined ? null : value);
  if (Buffer.byteLength(text) > CLOUD_VALUE_MAX) throw cloudErr('单条数据超过 512KB 上限', 413);
  const stats = cloudNsStats(userId);
  const d = readCloudNs(userId, ns);
  const isNew = !(key in d.entries);
  if (isNew && Object.keys(d.entries).length >= CLOUD_KEYS_PER_NS) {
    throw cloudErr(`每个命名空间最多保存 ${CLOUD_KEYS_PER_NS} 条数据`, 400);
  }
  if (isNew && stats.count >= CLOUD_NS_PER_USER && !fs.existsSync(cloudNsFile(userId, ns))) {
    throw cloudErr(`每个账号最多 ${CLOUD_NS_PER_USER} 个命名空间`, 400);
  }
  if (isNew && stats.total + Buffer.byteLength(text) > CLOUD_USER_TOTAL) {
    throw cloudErr('云端存储总容量已满（每账号 5MB），请先清理旧数据', 413);
  }
  const now = Date.now();
  d.entries[key] = { value, size: Buffer.byteLength(text), updatedAt: now };
  d.updatedAt = now;
  fs.mkdirSync(userHomePath(userId, 'cloud'), { recursive: true });
  writeJsonAtomic(cloudNsFile(userId, ns), d);
  return { ok: true, ns, key, size: d.entries[key].size, updatedAt: now };
}

export function cloudDelete(userId, ns, key) {
  if (!CLOUD_KEY_RE.test(String(key || ''))) throw cloudErr('数据键不合法');
  const d = readCloudNs(userId, ns);
  if (!(key in d.entries)) return { ok: true, deleted: false };
  delete d.entries[key];
  d.updatedAt = Date.now();
  writeJsonAtomic(cloudNsFile(userId, ns), d);
  return { ok: true, deleted: true, key };
}

export function cloudDeleteNs(userId, ns) {
  const file = cloudNsFile(userId, ns);
  let removed = 0;
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    removed = d?.entries ? Object.keys(d.entries).length : 0;
  } catch { /* 不存在 */ }
  try { fs.rmSync(file, { force: true }); } catch { /* ignore */ }
  return { ok: true, ns, removed };
}

// 注入外部授权吊销钩子：在线会话单踢外部会话时，联动吊销授权（禁用专用 Key 并令 Token 失效）
registerExternalRevokeHook((userId, grantId, ip) => {
  revokeGrant(grantId, { userId, actor: 'session-kick', ip: ip || 'session-kick' });
});
