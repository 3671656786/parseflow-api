/** 热点结果缓存（本地 LRU + 可选 Redis 共享缓存，TTL 5 分钟）与单平台并发信号量 */
import { createHash } from 'node:crypto';
import { auxExec, redisConfig, scanDelete, auxPrefix } from './redis-aux.mjs';

const MAX_ENTRIES = 300;
const TTL_MS = 5 * 60 * 1000;
const TTL_SEC = Math.round(TTL_MS / 1000);
const cache = new Map();
let hits = 0;
let misses = 0;

export function cacheKey(text) {
  return String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function redisKeyPart(key) {
  return createHash('sha1').update(String(key || '')).digest('hex');
}

function touchLocal(key, data) {
  cache.delete(key);
  cache.set(key, { at: Date.now(), data });
  while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);
}

export async function cacheGet(key) {
  if (redisConfig().enabled) {
    const r = await auxExec((c, p) => c.command('GET', `${p}cache:${redisKeyPart(key)}`));
    if (r.ok && r.value != null) {
      try {
        const data = JSON.parse(String(r.value));
        hits += 1;
        touchLocal(key, data);
        return data;
      } catch { /* 损坏的缓存值忽略，回退本地/重新解析 */ }
    }
  }
  const hit = cache.get(key);
  if (!hit) { misses += 1; return null; }
  if (Date.now() - hit.at > TTL_MS) { cache.delete(key); misses += 1; return null; }
  hits += 1;
  touchLocal(key, hit.data);
  return hit.data;
}

export async function cacheSet(key, data) {
  touchLocal(key, data);
  if (redisConfig().enabled) {
    await auxExec((c, p) => c.command('SET', `${p}cache:${redisKeyPart(key)}`, JSON.stringify(data), 'EX', String(TTL_SEC)));
  }
}

export async function cacheStats() {
  const total = hits + misses;
  const cfg = redisConfig();
  return {
    size: cache.size, entries: cache.size, max: MAX_ENTRIES, ttlMs: TTL_MS,
    hits, misses, hitRate: total ? Math.round((hits / total) * 1000) / 10 : 0,
    backend: cfg.enabled ? 'redis' : 'local',
    redisEnabled: cfg.enabled,
    redisPrefix: cfg.enabled ? auxPrefix(cfg) : '',
  };
}

export async function cacheClear() {
  cache.clear();
  if (redisConfig().enabled) {
    const prefix = auxPrefix();
    await scanDelete(`${prefix}cache:*`);
  }
}

const MAX_CONCURRENCY = 3;
const active = new Map();
const waiters = new Map();

export async function withPlatformSlot(platform, fn) {
  const key = String(platform || 'default');
  const cur = active.get(key) || 0;
  if (cur >= MAX_CONCURRENCY) {
    await new Promise((resolve) => {
      const q = waiters.get(key) || [];
      q.push(resolve);
      waiters.set(key, q);
    });
  }
  active.set(key, (active.get(key) || 0) + 1);
  try {
    return await fn();
  } finally {
    active.set(key, Math.max(0, (active.get(key) || 0) - 1));
    const q = waiters.get(key);
    if (q?.length) q.shift()();
  }
}

/** 用户组并发上限（limit<=0 表示不限） */
const userActive = new Map();
const userWaiters = new Map();

export async function withUserSlot(userId, limit, fn) {
  const max = Number(limit) || 0;
  if (max <= 0) return fn();
  const key = String(userId || 'anonymous');
  const cur = userActive.get(key) || 0;
  if (cur >= max) {
    await new Promise((resolve) => {
      const q = userWaiters.get(key) || [];
      q.push(resolve);
      userWaiters.set(key, q);
    });
  }
  userActive.set(key, (userActive.get(key) || 0) + 1);
  try {
    return await fn();
  } finally {
    userActive.set(key, Math.max(0, (userActive.get(key) || 0) - 1));
    const q = userWaiters.get(key);
    if (q?.length) q.shift()();
  }
}

export function concurrencyStats() {
  return { maxPerPlatform: MAX_CONCURRENCY, active: Object.fromEntries(active), users: Object.fromEntries(userActive) };
}
