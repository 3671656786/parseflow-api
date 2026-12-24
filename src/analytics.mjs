/** 调用统计：按平台 / Key / 日期聚合成功率、平均耗时与积分消耗 */
import { listLogs } from './store.mjs';

export function buildAnalytics({ userId = null, limit = 2000 } = {}) {
  const logs = listLogs({ userId, limit });
  const byPlatform = new Map();
  const byKey = new Map();
  const byDay = new Map();
  let success = 0, failed = 0, elapsed = 0, credits = 0;

  for (const l of logs) {
    if (l.status === 200) success++; else failed++;
    elapsed += l.elapsedMs || 0;
    credits += l.creditsCost || 0;
    const platform = l.platform || (l.data?.platform) || 'unknown';
    const p = byPlatform.get(platform) || { platform, total: 0, success: 0, failed: 0, elapsedMs: 0 };
    p.total++; if (l.ok) p.success++; else p.failed++; p.elapsedMs += l.elapsedMs || 0;
    byPlatform.set(platform, p);

    const kName = l.keyName || 'unknown';
    const k = byKey.get(kName) || { keyName: kName, total: 0, success: 0, credits: 0 };
    k.total++; if (l.ok) k.success++; k.credits += l.creditsCost || 0;
    byKey.set(kName, k);

    const day = new Date(l.at || Date.now()).toISOString().slice(0, 10);
    const d = byDay.get(day) || { date: day, total: 0, success: 0, failed: 0, credits: 0 };
    d.total++; if (l.ok) d.success++; else d.failed++; d.credits += l.creditsCost || 0;
    byDay.set(day, d);
  }
  const total = success + failed;
  return {
    total, success, failed,
    successRate: total ? Number((success / total * 100).toFixed(1)) : 0,
    avgElapsedMs: total ? Math.round(elapsed / total) : 0,
    creditsUsed: credits,
    platforms: [...byPlatform.values()].sort((a, b) => b.total - a.total),
    keys: [...byKey.values()].sort((a, b) => b.total - a.total).slice(0, 20),
    daily: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-14),
  };
}
