/** 滑动窗口限流：按 Key（或来源 IP）独立计数；Redis 开启时使用共享固定窗口计数，不可用自动回退内存 */
import { auxExec, redisConfig, scanDelete, auxPrefix } from './redis-aux.mjs';

const WINDOW_MS = 60_000;
const WINDOW_SEC = Math.ceil(WINDOW_MS / 1000);
const MAX_BUCKETS = 4096;
const buckets = new Map();

function localTake(bucketId, max) {
  const now = Date.now();
  for (const [k, v] of buckets) {
    if (now - v.startedAt >= WINDOW_MS) buckets.delete(k);
  }
  if (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest != null) buckets.delete(oldest);
  }

  let rec = buckets.get(bucketId);
  if (!rec || now - rec.startedAt >= WINDOW_MS) {
    rec = { count: 0, startedAt: now };
    buckets.set(bucketId, rec);
  }
  rec.count += 1;
  const remaining = Math.max(0, max - rec.count);
  return {
    allowed: rec.count <= max,
    remaining,
    limit: max,
    resetAt: rec.startedAt + WINDOW_MS,
    backend: 'local',
  };
}

export async function takeRateToken(bucketId, limit) {
  const max = Number(limit) > 0 ? Math.floor(Number(limit)) : 0;
  if (max <= 0) return { allowed: true, remaining: 0, limit: 0, resetAt: 0, backend: 'local' };

  if (redisConfig().enabled) {
    const r = await auxExec(async (c, p) => {
      const key = `${p}rl:${bucketId}`;
      const n = Number(await c.command('INCR', key));
      if (n === 1) await c.command('EXPIRE', key, String(WINDOW_SEC));
      let ttl = Number(await c.command('TTL', key));
      if (!Number.isFinite(ttl) || ttl < 0) {
        await c.command('EXPIRE', key, String(WINDOW_SEC));
        ttl = WINDOW_SEC;
      }
      return { n, ttl };
    });
    if (r.ok) {
      const { n, ttl } = r.value;
      return {
        allowed: n <= max,
        remaining: Math.max(0, max - n),
        limit: max,
        resetAt: Date.now() + Math.max(1, ttl) * 1000,
        backend: 'redis',
      };
    }
  }
  return localTake(bucketId, max);
}

export function clearRateLimit() {
  buckets.clear();
  if (redisConfig().enabled) void scanDelete(`${auxPrefix()}rl:*`);
}

/** 删除 API Key 时清理其限流与每日额度计数（本地同步清理 + Redis 异步清理） */
export function clearKeyRateLimits(keyId) {
  if (!keyId) return 0;
  const id = String(keyId);
  let removed = 0;
  for (const k of buckets.keys()) {
    if (k === `key:${id}` || k.startsWith(`daily:${id}:`)) {
      buckets.delete(k);
      removed += 1;
    }
  }
  if (redisConfig().enabled) {
    const prefix = auxPrefix();
    void scanDelete(`${prefix}rl:key:${id}`);
    void scanDelete(`${prefix}rl:daily:${id}:*`);
  }
  return removed;
}
