/** 滑动窗口限流：按 Key（或来源 IP）独立计数 */
const WINDOW_MS = 60_000;
const MAX_BUCKETS = 4096;
const buckets = new Map();

export function takeRateToken(bucketId, limit) {
  const max = Number(limit) > 0 ? Math.floor(Number(limit)) : 0;
  if (max <= 0) return { allowed: true, remaining: 0, limit: 0, resetAt: 0 };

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
  };
}

export function clearRateLimit() {
  buckets.clear();
}

/** 删除 API Key 时清理其限流与每日额度计数，避免旧 Key 的计数残留 */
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
  return removed;
}
