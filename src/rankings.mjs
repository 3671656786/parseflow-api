/** 调用排行榜：按今天 / 本周 / 本月 / 今年聚合调用日志（公开只读，不暴露敏感信息）；Redis 开启时短缓存加速 */
import { db, roundCredits, getLogVersion } from './store.mjs';
import { auxExec, redisConfig } from './redis-aux.mjs';

const PLATFORM_NAMES = {
  blbl: '哔哩哔哩',
  dy: '抖音',
  xhs: '小红书',
  ks: '快手',
  toutiao: '今日头条',
  tt: 'TikTok',
  x: 'X（推特）',
  tg: 'Telegram',
};

const API_TITLES = {
  '/api/v1/media/parse': '媒体解析',
  '/api/v1/media/batch': '批量解析',
  '/api/v1/media/inspect': '直链诊断',
};

export const RANK_RANGES = ['today', 'week', 'month', 'year'];

function startOfDay(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function rangeStart(range, now = Date.now()) {
  const d = new Date(now);
  if (range === 'today') return startOfDay(now);
  if (range === 'week') {
    const mondayOffset = (d.getDay() + 6) % 7;
    return startOfDay(now) - mondayOffset * 86400000;
  }
  if (range === 'month') {
    return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  }
  if (range === 'year') {
    return new Date(d.getFullYear(), 0, 1).getTime();
  }
  return startOfDay(now);
}

function bucketPlan(range, now = Date.now()) {
  const d = new Date(now);
  if (range === 'today') {
    const labels = Array.from({ length: 12 }, (_, i) => `${String(i * 2).padStart(2, '0')}:00`);
    return { labels, indexOf: (ts) => Math.floor(new Date(ts).getHours() / 2) };
  }
  if (range === 'week') {
    const labels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    return { labels, indexOf: (ts) => (new Date(ts).getDay() + 6) % 7 };
  }
  if (range === 'month') {
    const lastDay = Math.min(d.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate());
    const labels = Array.from({ length: lastDay }, (_, i) => String(i + 1));
    return { labels, indexOf: (ts) => new Date(ts).getDate() - 1 };
  }
  // year
  const lastMonth = d.getMonth() + 1;
  const labels = Array.from({ length: lastMonth }, (_, i) => `${i + 1}月`);
  return { labels, indexOf: (ts) => new Date(ts).getMonth() };
}

function topList(map, limit = 10) {
  return [...map.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name, 'zh-CN')).slice(0, limit);
}

export async function buildRankings({ range = 'week', now = Date.now(), skipCache = false } = {}) {
  const r = RANK_RANGES.includes(range) ? range : 'week';
  if (!skipCache && redisConfig().enabled) {
    const cached = await auxExec((c, p) => c.command('GET', `${p}rank:data:${r}`));
    if (cached.ok && cached.value) {
      try {
        const data = JSON.parse(String(cached.value));
        if (data && data.range === r && data._v === getLogVersion()) {
          const { _v, ...payload } = data;
          return { ...payload, fromCache: true };
        }
      } catch { /* ignore broken cache */ }
    }
  }
  const start = rangeStart(r, now);
  const allLogs = (db().logs || []).filter((l) => !String(l.api || '').startsWith('security.'));
  const logs = allLogs.filter((l) => Number(l.at) >= start);
  const plan = bucketPlan(r, now);
  const series = plan.labels.map((label) => ({ label, total: 0, success: 0 }));
  const platforms = new Map();
  const apis = new Map();
  const users = new Map();
  let success = 0;
  let credits = 0;

  for (const l of logs) {
    const ok = Boolean(l.ok);
    if (ok) success += 1;
    credits += Number(l.creditsCost) || 0;

    const idx = plan.indexOf(Number(l.at));
    if (idx >= 0 && idx < series.length) {
      series[idx].total += 1;
      if (ok) series[idx].success += 1;
    }

    const rawPlatform = String(l.platform || '').trim();
    const pName = rawPlatform ? (PLATFORM_NAMES[rawPlatform] || rawPlatform) : '其他';
    if (!platforms.has(pName)) platforms.set(pName, { name: pName, calls: 0, success: 0, credits: 0 });
    const p = platforms.get(pName);
    p.calls += 1;
    if (ok) p.success += 1;
    p.credits += Number(l.creditsCost) || 0;

    const apiPath = String(l.api || '').trim();
    if (apiPath) {
      const apiName = API_TITLES[apiPath] || apiPath;
      if (!apis.has(apiPath)) apis.set(apiPath, { name: apiName, path: apiPath, calls: 0, success: 0 });
      const a = apis.get(apiPath);
      a.calls += 1;
      if (ok) a.success += 1;
    }

    const uname = String(l.username || '').trim();
    if (uname) {
      if (!users.has(uname)) users.set(uname, { name: uname, username: uname, calls: 0, credits: 0 });
      const u = users.get(uname);
      u.calls += 1;
      u.credits += Number(l.creditsCost) || 0;
    }
  }

  const total = logs.length;
  const allTime = {
    calls: allLogs.length,
    success: allLogs.filter((l) => Boolean(l.ok)).length,
    failed: allLogs.filter((l) => !l.ok).length,
    credits: roundCredits(allLogs.reduce((a, l) => a + (Number(l.creditsCost) || 0), 0)),
  };
  const result = {
    range: r,
    updatedAt: now,
    allTime,
    totals: {
      calls: total,
      success,
      failed: total - success,
      successRate: total ? Math.round((success / total) * 1000) / 10 : 0,
      credits: roundCredits(credits),
    },
    series,
    platforms: topList(platforms).map((p) => ({ ...p, credits: roundCredits(p.credits) })),
    apis: topList(apis).map((a) => ({ ...a, credits: roundCredits(a.credits) })),
    users: topList(users).map((u) => ({ username: u.username, calls: u.calls, credits: roundCredits(u.credits) })),
  };
  if (redisConfig().enabled) {
    await auxExec((c, p) => c.command('SET', `${p}rank:data:${r}`, JSON.stringify({ ...result, _v: getLogVersion() }), 'EX', '3'));
  }
  return result;
}
