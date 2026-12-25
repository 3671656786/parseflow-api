/**
 * SaaS 原子 JSON 存储：用户、API Key、调用日志、站点设置、会话密钥。
 * 单文件原子替换，零外部依赖；所有敏感值仅存 scrypt 哈希。
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { DATA_DIR, ensureDataDir } from './config.mjs';

const FILES = {
  db: path.join(DATA_DIR, 'db.json'),
  secret: path.join(DATA_DIR, 'secret.json'),
};
const MAX_LOGS = 2000;

export const DEFAULT_SETTINGS = {
  apiEnabled: true,
  homepageEnabled: true,
  demoEnabled: true,
  registrationEnabled: true,
  dailyRegisterLimit: 50,
  defaultCredits: 100,
  defaultQps: 30,
  globalQps: 600,
  creditCostPerCall: 1,
  apiCosts: { 'media.parse': 1, 'media.batch': 2, 'media.inspect': 1 },
  strictCredits: true,
  ipBlacklist: [],
  autoBanThreshold: 10,
};

function emptyDb() {
  return { users: [], keys: [], logs: [], settings: { ...DEFAULT_SETTINGS }, signups: {}, emailCodes: {}, createdAt: Date.now() };
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function renameWithRetry(from, to, attempts = 12) {
  for (let i = 0; i < attempts; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') throw e;
      // Windows 上杀软/其它进程可能短暂持有目标文件句柄，退避重试
      const spinUntil = Date.now() + 25 + i * 10;
      while (Date.now() < spinUntil) { /* 同步等待 */ }
      if (i === attempts - 1) throw e;
    }
  }
}

function writeJson(file, data) {
  ensureDataDir();
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  const text = JSON.stringify(data, null, 2) + '\n';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}

let cache = null;

export function db() {
  if (!cache) cache = readJson(FILES.db, emptyDb());
  return cache;
}

export function saveDb() {
  const d = db();
  d.settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
  writeJson(FILES.db, d);
}

export function hashSecret(secret, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(String(secret), salt, 32).toString('hex') };
}

export function verifySecret(secret, salt, hash) {
  if (!salt || !hash) return false;
  const a = Buffer.from(scryptSync(String(secret), salt, 32).toString('hex'), 'hex');
  const b = Buffer.from(String(hash), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ───────────── 服务签名密钥 ───────────── */

export function getServerSecret() {
  const existing = readJson(FILES.secret, null);
  if (existing?.secret) return existing.secret;
  const secret = randomBytes(32).toString('hex');
  writeJson(FILES.secret, { secret, createdAt: Date.now() });
  return secret;
}

function dataKey() {
  return createHash('sha256').update('parseflow:key-enc:' + getServerSecret()).digest();
}

/** 以服务端主密钥 AES-256-GCM 加密 API Key 副本，仅用于密码校验后的本人找回 */
export function encryptSecret(secret) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', dataKey(), iv);
  const enc = Buffer.concat([c.update(String(secret), 'utf8'), c.final()]);
  return `${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${enc.toString('hex')}`;
}

export function decryptSecret(payload) {
  if (!payload || typeof payload !== 'string') return null;
  try {
    const [ivHex, tagHex, encHex] = payload.split(':');
    const d = createDecipheriv('aes-256-gcm', dataKey(), Buffer.from(ivHex, 'hex'));
    d.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([d.update(Buffer.from(encHex, 'hex')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/* ───────────── 管理员初始化 ───────────── */

export function ensureAdmin() {
  const d = db();
  const admin = d.users.find((u) => u.role === 'admin');
  if (admin) return { admin, generated: false };

  const password = (process.env.API_PLATFORM_ADMIN_PASSWORD || '').trim() || randomBytes(9).toString('base64url');
  const { salt, hash } = hashSecret(password);
  const user = {
    id: randomBytes(8).toString('hex'),
    username: 'admin',
    passwordSalt: salt,
    passwordHash: hash,
    role: 'admin',
    credits: 1000000,
    qps: 0,
    enabled: true,
    defaultKeyRateLimit: 0,
    createdAt: Date.now(),
    lastLoginAt: null,
  };
  d.users.unshift(user);
  saveDb();
  return { admin: user, generated: true, password };
}

/* ───────────── 用户 ───────────── */

export function listUsers() {
  return db().users || [];
}

export function getUserById(id) {
  return db().users.find((u) => u.id === id) || null;
}

export function getUserByName(username) {
  const name = String(username || '').trim().toLowerCase();
  return db().users.find((u) => u.username.toLowerCase() === name) || null;
}

export function createUser({ username, password, role = 'user', email = '', emailVerified = false }) {
  const d = db();
  const clean = String(username || '').trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(clean)) {
    throw Object.assign(new Error('用户名需为 3-32 位字母、数字、下划线、点或短横线'), { status: 400 });
  }
  if (String(password || '').length < 6) {
    throw Object.assign(new Error('密码至少 6 位'), { status: 400 });
  }
  if (getUserByName(clean)) {
    throw Object.assign(new Error('用户名已存在'), { status: 409 });
  }
  const { salt, hash } = hashSecret(password);
  const user = {
    id: randomBytes(8).toString('hex'),
    username: clean,
    passwordSalt: salt,
    passwordHash: hash,
    role,
    email: String(email || '').trim().toLowerCase(),
    emailVerified: Boolean(emailVerified),
    totpSecret: '',
    totpEnabled: false,
    credits: Number(d.settings.defaultCredits) || 0,
    qps: Number(d.settings.defaultQps) || 30,
    enabled: true,
    defaultKeyRateLimit: 0,
    createdAt: Date.now(),
    lastLoginAt: null,
  };
  d.users.push(user);
  saveDb();
  return user;
}

export function updateUser(id, patch) {
  const d = db();
  const hit = d.users.find((u) => u.id === id);
  if (!hit) return null;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'password' && v) {
      const { salt, hash } = hashSecret(v);
      hit.passwordSalt = salt;
      hit.passwordHash = hash;
    } else if (k !== 'password' && k !== 'id' && k !== 'role' && k !== 'username') {
      hit[k] = v;
    }
  }
  saveDb();
  return hit;
}

export function publicUserView(u) {
  return {
    id: u.id,
    username: u.username,
    role: u.role,
    email: u.email || '',
    emailVerified: Boolean(u.emailVerified),
    totpEnabled: Boolean(u.totpEnabled),
    credits: u.credits,
    qps: u.qps,
    enabled: u.enabled,
    defaultKeyRateLimit: u.defaultKeyRateLimit || 0,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
  };
}

/* ───────────── 每日注册限额 ───────────── */

export function takeSignupSlot(ip) {
  const d = db();
  const day = new Date().toISOString().slice(0, 10);
  const limit = Number(d.settings.dailyRegisterLimit) || 0;
  if (limit <= 0) return false;
  const key = `${day}|${ip}`;
  if (!d.signups) d.signups = {};
  const count = d.signups[key] || 0;
  if (count >= limit) return false;
  d.signups[key] = count + 1;
  // 只保留最近 7 天
  for (const k of Object.keys(d.signups)) {
    if (!k.startsWith(day.slice(0, 8))) delete d.signups[k];
  }
  saveDb();
  return true;
}

/* ───────────── 积分 ───────────── */

export function chargeCredits(userId, cost) {
  const d = db();
  const user = d.users.find((u) => u.id === userId);
  if (!user) return { ok: false, reason: '用户不存在' };
  if (cost <= 0) return { ok: true, balance: user.credits };
  if (user.credits < cost) return { ok: false, reason: '积分不足', balance: user.credits };
  user.credits -= cost;
  saveDb();
  return { ok: true, balance: user.credits };
}

/* ───────────── API Key ───────────── */

export const KEY_PREFIX = 'apk_';
const KEY_INDEX_LEN = 12;

export function listKeys(userId = null) {
  const keys = db().keys || [];
  return userId ? keys.filter((k) => k.userId === userId) : keys;
}

export function createKey({ userId, name, note = '', rateLimit = 0, platforms = [], ipWhitelist = [], expiresAt = null, dailyLimit = 0 }) {
  const secret = KEY_PREFIX + randomBytes(24).toString('hex');
  const index = secret.slice(0, KEY_INDEX_LEN);
  const { salt, hash } = hashSecret(secret);
  const enc = encryptSecret(secret);
  const d = db();
  const record = {
    id: randomBytes(8).toString('hex'),
    userId,
    name: String(name || '未命名密钥').trim().slice(0, 60),
    note: String(note || '').trim().slice(0, 200),
    index,
    salt,
    hash,
    enc,
    enabled: true,
    rateLimit: Number(rateLimit) > 0 ? Math.floor(Number(rateLimit)) : 0,
    platforms: Array.isArray(platforms) ? platforms.map(String).filter(Boolean) : [],
    ipWhitelist: Array.isArray(ipWhitelist) ? ipWhitelist.map(String).filter(Boolean) : [],
    expiresAt: expiresAt ? Number(expiresAt) : null,
    dailyLimit: Number(dailyLimit) > 0 ? Math.floor(Number(dailyLimit)) : 0,
    createdAt: Date.now(),
    lastUsedAt: null,
    calls: 0,
  };
  d.keys.unshift(record);
  saveDb();
  return { record, secret };
}

export function findKeyBySecret(secret) {
  const s = String(secret || '');
  if (!s.startsWith(KEY_PREFIX) || s.length < KEY_INDEX_LEN + 8) return null;
  const index = s.slice(0, KEY_INDEX_LEN);
  const hit = (db().keys || []).find((k) => k.index === index && verifySecret(s, k.salt, k.hash));
  return hit || null;
}

export function getKeyById(id) {
  return (db().keys || []).find((k) => k.id === id) || null;
}

/** 校验本人密码后解密返回密钥明文；历史无密文副本的密钥无法找回 */
export function revealKey(id, userId, password) {
  const user = db().users.find((u) => u.id === userId);
  const key = getKeyById(id);
  if (!user || !key || key.userId !== userId) return { ok: false, message: '密钥不存在' };
  if (!verifySecret(password || '', user.passwordSalt, user.passwordHash)) return { ok: false, message: '登录密码错误' };
  if (!key.enc) return { ok: false, message: '历史密钥未保存可解密副本，无法找回，请新建密钥' };
  const secret = decryptSecret(key.enc);
  if (!secret) return { ok: false, message: '密钥解密失败，请新建密钥' };
  return { ok: true, secret, name: key.name };
}

export function updateKey(id, patch) {
  const d = db();
  const hit = d.keys.find((k) => k.id === id);
  if (!hit) return null;
  Object.assign(hit, patch);
  saveDb();
  return hit;
}

export function touchKey(id) {
  const d = db();
  const hit = d.keys.find((k) => k.id === id);
  if (!hit) return;
  hit.calls = (hit.calls || 0) + 1;
  hit.lastUsedAt = Date.now();
  saveDb();
}

export function deleteKey(id) {
  const d = db();
  const next = d.keys.filter((k) => k.id !== id);
  if (next.length === d.keys.length) return false;
  d.keys = next;
  saveDb();
  return true;
}

export function publicKeyView(k) {
  return {
    id: k.id,
    userId: k.userId,
    name: k.name,
    note: k.note,
    mask: `${String(k.index || '').slice(0, 8)}••••`,
    enabled: k.enabled,
    rateLimit: k.rateLimit,
    platforms: k.platforms || [],
    ipWhitelist: k.ipWhitelist || [],
    expiresAt: k.expiresAt || null,
    dailyLimit: k.dailyLimit || 0,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    calls: k.calls || 0,
  };
}

/* ───────────── 邮箱验证码 ───────────── */

export function saveEmailCode(email, code, ttlMs = 10 * 60_000) {
  const d = db();
  if (!d.emailCodes) d.emailCodes = {};
  const { salt, hash } = hashSecret(code);
  d.emailCodes[String(email).toLowerCase()] = { salt, hash, expireAt: Date.now() + ttlMs, sentAt: Date.now() };
  saveDb();
}

export function verifyEmailCode(email, code) {
  const d = db();
  const rec = d.emailCodes?.[String(email || '').toLowerCase()];
  if (!rec || rec.expireAt <= Date.now()) return false;
  return verifySecret(code, rec.salt, rec.hash);
}

export function consumeEmailCode(email) {
  const d = db();
  if (d.emailCodes) delete d.emailCodes[String(email || '').toLowerCase()];
  saveDb();
}

export function emailCodeCooldown(email) {
  const d = db();
  const rec = d.emailCodes?.[String(email || '').toLowerCase()];
  if (!rec) return 0;
  return Math.max(0, 60_000 - (Date.now() - rec.sentAt));
}

/* ───────────── 调用日志 ───────────── */

export function listLogs({ userId = null, limit = 100 } = {}) {
  let logs = db().logs || [];
  if (userId) logs = logs.filter((l) => l.userId === userId);
  return logs.slice(0, Math.min(500, Math.max(1, Number(limit) || 100)));
}

export function appendLog(entry) {
  const d = db();
  if (!d.logs) d.logs = [];
  d.logs.unshift(entry);
  if (d.logs.length > MAX_LOGS) d.logs.length = MAX_LOGS;
  saveDb();
}

export function clearLogs(userId = null) {
  const d = db();
  d.logs = userId ? (d.logs || []).filter((l) => l.userId !== userId) : [];
  saveDb();
}

/* ───────────── 站点设置 ───────────── */

export function getSettings() {
  return { ...DEFAULT_SETTINGS, ...(db().settings || {}) };
}

export function updateSettings(patch) {
  const d = db();
  const next = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in DEFAULT_SETTINGS)) continue;
    if (k === 'apiCosts') {
      const clean = {};
      for (const [id, cost] of Object.entries(v && typeof v === 'object' ? v : {})) {
        const n = Number(cost);
        if (id && Number.isFinite(n) && n >= 0) clean[String(id).slice(0, 80)] = Math.floor(n);
      }
      next.apiCosts = { ...(next.apiCosts || {}), ...clean };
      continue;
    }
    next[k] = v;
  }
  d.settings = next;
  saveDb();
  return next;
}

/** 按 API 取单次消耗积分；未单独配置时回退全局 creditCostPerCall */
export function apiCost(settings, apiId) {
  const map = settings?.apiCosts || {};
  if (apiId && map[apiId] !== undefined && Number.isFinite(Number(map[apiId]))) {
    return Math.max(0, Math.floor(Number(map[apiId])));
  }
  return Math.max(0, Math.floor(Number(settings?.creditCostPerCall) || 0));
}
