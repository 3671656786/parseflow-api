/** 实时流量指标：按分钟环形缓冲（60 分钟），零持久化、零额外 IO */
const WINDOW_MINUTES = 60;
const buckets = new Map();

function minuteKey(at = Date.now()) {
  return Math.floor(Number(at || Date.now()) / 60000);
}

export function recordMetric(entry = {}) {
  const key = minuteKey(entry.at);
  let b = buckets.get(key);
  if (!b) {
    b = { minute: key, calls: 0, ok: 0, err5xx: 0, err4xx: 0, credits: 0, latencies: [] };
    buckets.set(key, b);
  }
  b.calls++;
  const status = Number(entry.status) || 0;
  if (status >= 200 && status < 300) b.ok++;
  else if (status >= 500) b.err5xx++;
  else if (status >= 400) b.err4xx++;
  b.credits += Math.abs(Number(entry.creditsCost) || 0);
  const ms = Number(entry.elapsedMs);
  if (Number.isFinite(ms) && ms >= 0) b.latencies.push(ms);
  const now = minuteKey();
  for (const k of buckets.keys()) if (k < now - WINDOW_MINUTES) buckets.delete(k);
}

function p95(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]);
}

export function resetMetrics() { buckets.clear(); }

export function realtimeStats(now = Date.now()) {
  const cur = minuteKey(now);
  const minutes = [];
  for (let i = WINDOW_MINUTES - 1; i >= 0; i--) {
    const b = buckets.get(cur - i);
    minutes.push({
      at: (cur - i) * 60000,
      calls: b?.calls || 0,
      ok: b?.ok || 0,
      err5xx: b?.err5xx || 0,
      err4xx: b?.err4xx || 0,
      credits: Math.round((b?.credits || 0) * 10000) / 10000,
      p95Ms: p95(b?.latencies || []),
    });
  }
  const last5 = minutes.slice(-5);
  const total = last5.reduce((a, m) => a + m.calls, 0);
  const err5xx = last5.reduce((a, m) => a + m.err5xx, 0);
  const allLat = [...buckets.values()].flatMap((b) => b.latencies);
  return {
    windowMinutes: WINDOW_MINUTES,
    qps5m: Math.round((total / 300) * 100) / 100,
    calls5m: total,
    err5xx5m: err5xx,
    p95Ms: p95(allLat.slice(-500)),
    credits60m: Math.round(minutes.reduce((a, m) => a + m.credits, 0) * 10000) / 10000,
    minutes,
  };
}
