/**
 * 验证码存储抽象：
 * - 默认（OTP_REDIS_ENABLED=false）：写入本地数据库表（db.json 的 emailCodes / emailSends），
 *   查询时按 expireAt 过滤，并定期清理过期行（cleanupExpiredEmailCodes）。
 * - 开启 Redis（OTP_REDIS_ENABLED=true + REDIS_URL / REDIS_HOST 等）：验证码与发码节流写入 Redis，
 *   利用 key TTL 自动过期，天然支持多实例部署共享状态。
 * - Redis 暂时不可用时自动回退到本地数据库表，不阻塞注册流程。
 */
import {
  db, saveEmailCode as saveJsonCode, verifyEmailCode as verifyJsonCode, consumeEmailCode as consumeJsonCode,
  checkEmailSendRules as checkJsonRules, recordEmailSend as recordJsonSend,
  cleanupExpiredEmailCodes, getSettings, verifySecret,
} from './store.mjs';
import { createHash } from 'node:crypto';
import { MiniRedis, parseRedisUrl } from './redis-mini.mjs';

const KEY_PREFIX_DEFAULT = 'parseflow:otp:';
let redisClient = null;
let redisClientKey = '';
let redisDownUntil = 0;
let lastRedisError = '';

function envBool(name, fallback = false) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(v).trim());
}

export function otpConfig() {
  const enabled = envBool('OTP_REDIS_ENABLED', false);
  const urlRaw = (process.env.REDIS_URL || '').trim();
  const urlCfg = parseRedisUrl(urlRaw);
  // REDIS_URL 为完整连接串时优先于拆分的 REDIS_HOST/PORT 等字段（避免模板默认值干扰）
  const host = (urlCfg?.host || process.env.REDIS_HOST || '127.0.0.1').trim();
  const port = Number(urlCfg?.port || process.env.REDIS_PORT || 6379);
  const username = urlCfg?.username || process.env.REDIS_USERNAME || '';
  const password = urlCfg?.password || process.env.REDIS_PASSWORD || '';
  const db = Number(urlCfg?.db ?? process.env.REDIS_DB ?? 0);
  const useTls = Boolean(urlCfg?.tls) || envBool('REDIS_TLS', false);
  const prefix = (urlCfg?.keyPrefix || process.env.REDIS_KEY_PREFIX || KEY_PREFIX_DEFAULT).trim();
  const timeoutMs = Math.max(500, Number(process.env.REDIS_TIMEOUT_MS) || 2500);
  return {
    enabled,
    host, port, username, password, db, tls: useTls,
    keyPrefix: prefix.endsWith(':') ? prefix : prefix + ':',
    timeoutMs,
    displayUrl: `${useTls ? 'rediss' : 'redis'}://${host}:${port}/${db}`,
  };
}

function getClient() {
  const cfg = otpConfig();
  if (!cfg.enabled) return null;
  const passSig = cfg.password ? createHash('sha1').update(cfg.password).digest('hex').slice(0, 12) : '';
  const key = `${cfg.host}:${cfg.port}:${cfg.username}:${passSig}:${cfg.db}:${cfg.tls}:${cfg.timeoutMs}`;
  if (!redisClient || redisClientKey !== key) {
    if (redisClient) redisClient.close();
    redisClient = new MiniRedis({
      host: cfg.host, port: cfg.port, username: cfg.username, password: cfg.password,
      db: cfg.db, tls: cfg.tls, timeoutMs: cfg.timeoutMs,
    });
    redisClientKey = key;
  }
  return redisClient;
}

/** 配置重载后重置客户端与熔断，使新密码/新地址立即生效 */
export function resetRedisClient() {
  if (redisClient) redisClient.close();
  redisClient = null;
  redisClientKey = '';
  redisDownUntil = 0;
  lastRedisError = '';
}

function redisReady() {
  const cfg = otpConfig();
  if (!cfg.enabled) return null;
  if (Date.now() < redisDownUntil) return null;
  return { client: getClient(), cfg };
}

function redisFailed(err) {
  lastRedisError = String(err?.message || err || 'Redis error');
  // 熔断 15 秒，期间直接走本地数据库回退，避免每次请求都等待连接超时
  redisDownUntil = Date.now() + 15000;
}

async function redisTry(fn, fallback) {
  const ready = redisReady();
  if (!ready) return fallback();
  try {
    return await fn(ready.client, ready.cfg);
  } catch (e) {
    redisFailed(e);
    return fallback();
  }
}

const emailKey = (email) => String(email || '').trim().toLowerCase();
const codeKey = (prefix, scene, email) => `${prefix}code:${scene || 'register'}:${emailKey(email)}`;
const coolKey = (prefix, email) => `${prefix}cool:${emailKey(email)}`;
const hourBucket = (now = Date.now()) => Math.floor(now / 3600_000);
const sendEmailKey = (prefix, email, now) => `${prefix}send:email:${emailKey(email)}:${hourBucket(now)}`;
const sendIpKey = (prefix, ip, now) => `${prefix}send:ip:${String(ip || '').trim()}:${hourBucket(now)}`;

export async function otpBackendInfo() {
  const cfg = otpConfig();
  const info = {
    redisEnabled: cfg.enabled,
    active: cfg.enabled ? 'redis' : 'json',
    redisUrl: cfg.enabled ? cfg.displayUrl : '',
    config: {
      enabled: cfg.enabled, host: cfg.host, port: cfg.port, db: cfg.db,
      username: cfg.username, tls: cfg.tls, hasPassword: Boolean(cfg.password),
      keyPrefix: cfg.keyPrefix, timeoutMs: cfg.timeoutMs,
    },
    keyPrefix: cfg.keyPrefix,
    reachable: null,
    lastError: lastRedisError || '',
    fallback: 'json-db',
    cleanup: '查询按 expireAt 过滤 + 定时清理过期行',
  };
  if (!cfg.enabled) return info;
  try {
    const client = getClient();
    await client.ping();
    info.reachable = true;
    info.active = 'redis';
    lastRedisError = '';
    redisDownUntil = 0;
  } catch (e) {
    info.reachable = false;
    info.active = 'json-fallback';
    info.lastError = String(e?.message || e);
    redisFailed(e);
  }
  return info;
}

/* ───────────── 存储操作 ───────────── */

export async function checkEmailSendRules(email, ip = '') {
  return redisTry(async (client, cfg) => {
    const s = getSettings();
    const key = emailKey(email);
    const cooldownSec = Math.max(0, Number(s.emailCooldownSeconds) || 0);
    if (cooldownSec > 0) {
      const ttl = Number(await client.command('TTL', coolKey(cfg.keyPrefix, key)));
      if (Number.isFinite(ttl) && ttl > 0) {
        return { allowed: false, code: 42901, message: `验证码发送过于频繁，请 ${ttl} 秒后再试` };
      }
    }
    const perEmail = Number(await client.command('GET', sendEmailKey(cfg.keyPrefix, key, Date.now()))) || 0;
    const emailLimit = Math.max(1, Number(s.emailHourlyLimit) || 5);
    if (perEmail >= emailLimit) {
      return { allowed: false, code: 42902, message: `该邮箱每小时最多发送 ${emailLimit} 次验证码，请稍后再试` };
    }
    if (ip) {
      const perIp = Number(await client.command('GET', sendIpKey(cfg.keyPrefix, ip, Date.now()))) || 0;
      const ipLimit = Math.max(1, Number(s.ipEmailHourlyLimit) || 20);
      if (perIp >= ipLimit) {
        return { allowed: false, code: 42903, message: `当前网络每小时最多发送 ${ipLimit} 次验证码，请稍后再试` };
      }
    }
    return { allowed: true };
  }, () => checkJsonRules(email, ip));
}

export async function saveEmailCode(email, code, ttlMs = 10 * 60_000, scene = 'register') {
  // 同步写入本地表作为回退副本（Redis 正常时也会写入，便于降级不丢验证码）
  saveJsonCode(email, code, ttlMs, scene);
  return redisTry(async (client, cfg) => {
    const rec = db().emailCodes?.[emailKey(email)];
    if (!rec) return;
    const ttlSec = Math.max(1, Math.ceil(ttlMs / 1000));
    await client.command('SET', codeKey(cfg.keyPrefix, scene, email), JSON.stringify(rec), 'EX', String(ttlSec));
    const s = getSettings();
    const coolSec = Math.max(0, Math.floor(Number(s.emailCooldownSeconds) || 0));
    if (coolSec > 0) await client.command('SET', coolKey(cfg.keyPrefix, email), '1', 'EX', String(coolSec));
    else await client.command('DEL', coolKey(cfg.keyPrefix, email));
  }, () => {});
}

export async function verifyEmailCode(email, code, scene = 'register') {
  return redisTry(async (client, cfg) => {
    const key = codeKey(cfg.keyPrefix, scene, email);
    const raw = await client.command('GET', key);
    if (!raw) return false;
    let rec;
    try { rec = JSON.parse(raw); } catch { return false; }
    const now = Date.now();
    if (!rec || rec.expireAt <= now) { await client.command('DEL', key); return false; }
    if (rec.scene && rec.scene !== String(scene || 'register')) return false;
    const s = getSettings();
    const maxAttempts = Math.max(1, Number(s.emailCodeMaxAttempts) || 3);
    if ((rec.attempts || 0) >= maxAttempts) {
      await client.command('DEL', key);
      consumeJsonCode(email);
      return false;
    }
    const input = String(code || '').trim();
    if (verifySecret(input, rec.salt, rec.hash)) return true;
    rec.attempts = (rec.attempts || 0) + 1;
    if (rec.attempts >= maxAttempts) {
      await client.command('DEL', key);
      await client.command('DEL', coolKey(cfg.keyPrefix, email));
      consumeJsonCode(email); // 同步作废本地回退副本，并清除冷却
    } else {
      const remainSec = Math.max(1, Math.ceil((rec.expireAt - now) / 1000));
      await client.command('SET', key, JSON.stringify(rec), 'EX', String(remainSec));
    }
    return false;
  }, () => verifyJsonCode(email, code, scene));
}

export async function consumeEmailCode(email, scene = 'register') {
  // 以本地表兜底为准（若 Redis 正常也同步删除 Redis 键）
  consumeJsonCode(email);
  return redisTry(async (client, cfg) => {
    await client.command('DEL', codeKey(cfg.keyPrefix, scene, email));
  }, () => {});
}

export async function recordEmailSend(email, ip = '') {
  recordJsonSend(email, ip);
  return redisTry(async (client, cfg) => {
    const now = Date.now();
    const ek = sendEmailKey(cfg.keyPrefix, email, now);
    const n1 = Number(await client.command('INCR', ek));
    if (n1 === 1) await client.command('EXPIRE', ek, '3700');
    if (ip) {
      const ik = sendIpKey(cfg.keyPrefix, ip, now);
      const n2 = Number(await client.command('INCR', ik));
      if (n2 === 1) await client.command('EXPIRE', ik, '3700');
    }
  }, () => {});
}

/** 定时清理（本地数据库表过期行）；Redis 键由 TTL 自动过期 */
export function cleanupOtpStorage() {
  return cleanupExpiredEmailCodes();
}

let cleanupTimer = null;
export function startOtpCleanup(intervalMs = 10 * 60_000) {
  if (cleanupTimer) return cleanupTimer;
  try { cleanupOtpStorage(); } catch { /* ignore */ }
  cleanupTimer = setInterval(() => {
    try { cleanupOtpStorage(); } catch { /* ignore */ }
  }, intervalMs);
  cleanupTimer.unref?.();
  return cleanupTimer;
}
