/**
 * Redis 辅助能力（可选，OTP_REDIS_ENABLED 总开关）：
 * 热点缓存、QPS/限流计数、会话、任务队列、实时排行榜共用同一 Redis 连接。
 * 任何命令失败自动开启 15 秒熔断并回退本地实现，不影响主流程。
 */
import { createHash } from 'node:crypto';
import { MiniRedis } from './redis-mini.mjs';
import { redisConfig } from './redis-config.mjs';
export { redisConfig };

let client = null;
let clientKey = '';
let downUntil = 0;
let lastError = '';

export function auxPrefix(cfg = redisConfig()) {
  return cfg.keyPrefix + 'aux:';
}

function getClient(cfg) {
  const passSig = cfg.password ? createHash('sha1').update(cfg.password).digest('hex').slice(0, 12) : '';
  const key = `${cfg.host}:${cfg.port}:${cfg.username}:${passSig}:${cfg.db}:${cfg.tls}:${cfg.timeoutMs}`;
  if (!client || clientKey !== key) {
    if (client) client.close();
    client = new MiniRedis({
      host: cfg.host, port: cfg.port, username: cfg.username, password: cfg.password,
      db: cfg.db, tls: cfg.tls, timeoutMs: cfg.timeoutMs, name: 'redis-aux',
    });
    clientKey = key;
  }
  return client;
}

export function resetAuxRedisClient() {
  if (client) client.close();
  client = null;
  clientKey = '';
  downUntil = 0;
  lastError = '';
}

export function redisAuxEnabled() {
  return redisConfig().enabled;
}

export function auxLastError() {
  return lastError;
}

/** 执行 Redis 辅助命令；未开启 / 熔断 / 出错时返回 { ok:false }，由调用方回退本地 */
export async function auxExec(fn) {
  const cfg = redisConfig();
  if (!cfg.enabled) return { ok: false, reason: 'disabled' };
  if (Date.now() < downUntil) return { ok: false, reason: lastError || 'circuit-open' };
  try {
    const c = getClient(cfg);
    const value = await fn(c, auxPrefix(cfg), cfg);
    lastError = '';
    downUntil = 0;
    return { ok: true, value };
  } catch (e) {
    lastError = String(e?.message || e || 'Redis error');
    downUntil = Date.now() + 15000;
    return { ok: false, reason: lastError };
  }
}

/** MiniRedis 的数组响应元素为 {type,value} 包装，统一解包 */
export function unwrapRedis(v) {
  if (v && typeof v === 'object' && 'type' in v && 'value' in v) return unwrapRedis(v.value);
  if (Array.isArray(v)) return v.map(unwrapRedis);
  return v;
}

export async function redisAuxInfo() {
  const cfg = redisConfig();
  const info = {
    enabled: cfg.enabled,
    active: cfg.enabled ? 'redis' : 'local',
    reachable: null,
    lastError: lastError || '',
    keyPrefix: auxPrefix(cfg),
    features: {
      cache: cfg.enabled,
      rateLimit: cfg.enabled,
      session: cfg.enabled,
      queue: cfg.enabled,
      ranking: cfg.enabled,
    },
  };
  if (!cfg.enabled) return info;
  try {
    const c = getClient(cfg);
    await c.ping();
    info.reachable = true;
    lastError = '';
    downUntil = 0;
  } catch (e) {
    info.reachable = false;
    info.active = 'local-fallback';
    info.lastError = String(e?.message || e);
    lastError = info.lastError;
    downUntil = Date.now() + 15000;
  }
  return info;
}

/* ───────────── 会话（可选 Redis 存储，HMAC 校验仍保留） ───────────── */

function tokenHash(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
}

export async function sessionCreate(token, userId, ttlSec = 86400) {
  if (!redisConfig().enabled) return false;
  const r = await auxExec((c, p) => c.command('SET', `${p}sess:${tokenHash(token)}`, String(userId), 'EX', String(ttlSec)));
  return r.ok;
}

/** 返回 true 表示会话有效或 Redis 不可用（回退 HMAC）；false 表示会话不存在/已注销 */
export async function sessionCheck(token, userId) {
  if (!redisConfig().enabled) return true;
  const r = await auxExec((c, p) => c.command('GET', `${p}sess:${tokenHash(token)}`));
  if (!r.ok) return true;
  return String(r.value || '') === String(userId);
}

export async function sessionRevoke(token) {
  if (!redisConfig().enabled) return false;
  const r = await auxExec((c, p) => c.command('DEL', `${p}sess:${tokenHash(token)}`));
  return r.ok;
}

/* ───────────── 排行榜缓存失效 ───────────── */

export async function clearRankingCache() {
  if (!redisConfig().enabled) return false;
  const r = await auxExec((c, p) => c.command(
    'DEL', `${p}rank:data:today`, `${p}rank:data:week`, `${p}rank:data:month`, `${p}rank:data:year`,
  ));
  return r.ok;
}

/** 按 MATCH 扫描并删除键（用于清空缓存 / Key 删除后的限流清理） */
export async function scanDelete(pattern) {
  return auxExec(async (c, p) => {
    let cursor = '0';
    let deleted = 0;
    do {
      const raw = unwrapRedis(await c.command('SCAN', cursor, 'MATCH', pattern, 'COUNT', '200'));
      if (!Array.isArray(raw)) break;
      cursor = String(raw[0] ?? '0');
      const keys = (Array.isArray(raw[1]) ? raw[1] : []).map(String).filter(Boolean);
      if (keys.length) deleted += Number(await c.command('DEL', ...keys)) || 0;
    } while (cursor !== '0');
    return deleted;
  });
}
