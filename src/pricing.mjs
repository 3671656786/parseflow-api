/** 用户组 / 全局折扣 / 缓存价 / 价格明细（全局与用户组折扣不叠加，取更优） */
import { roundCredits, effectiveCost } from './store.mjs';
import { activeCampaignDiscounts } from './campaigns.mjs';

export const DEFAULT_GROUP_ID = 'default';
export const DEFAULT_GROUP = Object.freeze({
  id: DEFAULT_GROUP_ID, name: '默认用户组', discount: 1, rateLimit: 0, concurrency: 5,
  dailyCalls: 0, dailyCredits: 0, maxKeys: 0, cacheFactor: 0.05, proxyEnabled: true, proxyThreads: 2,
  expiresAt: 0, note: '',
});

export const PROXY_THREAD_MAX = 10;
export const PROXY_THREAD_USER_MAX = 2;
/** 多线程下载固定积分倍率：5 线程 1.05 倍，10 线程 1.1 倍 */
export const PROXY_THREAD_MULTIPLIER = Object.freeze({
  1: 1, 2: 1.02, 3: 1.03, 4: 1.04, 5: 1.05, 6: 1.06, 7: 1.07, 8: 1.08, 9: 1.09, 10: 1.1,
});

export function proxyThreadMultiplier(threads) {
  const n = Math.min(PROXY_THREAD_MAX, Math.max(1, Math.floor(Number(threads) || 1)));
  return PROXY_THREAD_MULTIPLIER[n] || 1;
}

/** 允许的最大代理线程数：普通用户最高 2；管理员可按用户组设置至 10 */
export function effectiveProxyThreads(user, settings) {
  const group = resolveUserGroup(settings, user);
  if (user?.role === 'admin') {
    if (user.groupId && group.id !== DEFAULT_GROUP_ID && group.proxyThreads > 0) return group.proxyThreads;
    return PROXY_THREAD_MAX;
  }
  const configured = Math.min(PROXY_THREAD_MAX, Math.max(0, Math.floor(Number(group.proxyThreads) || 0)));
  return Math.max(1, Math.min(PROXY_THREAD_USER_MAX, configured || PROXY_THREAD_USER_MAX));
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeGroup(g) {
  if (!g || typeof g !== 'object') return null;
  const id = String(g.id || '').trim().slice(0, 40);
  if (!id || id === DEFAULT_GROUP_ID) return null;
  const expiresAt = Math.max(0, Math.floor(num(g.expiresAt, 0)));
  const discount = Math.min(1, Math.max(0.0001, roundCredits(num(g.discount, 1))));
  return {
    id,
    name: String(g.name || id).trim().slice(0, 60),
    discount,
    rateLimit: Math.max(0, Math.floor(num(g.rateLimit, 0))),
    concurrency: Math.max(0, Math.floor(num(g.concurrency, 0))),
    dailyCalls: Math.max(0, Math.floor(num(g.dailyCalls, 0))),
    dailyCredits: roundCredits(Math.max(0, num(g.dailyCredits, 0))),
    maxKeys: Math.max(0, Math.floor(num(g.maxKeys, 0))),
    cacheFactor: Math.min(1, Math.max(0.0001, roundCredits(num(g.cacheFactor, 0.05)))),
    proxyEnabled: g.proxyEnabled !== false,
    proxyThreads: Math.min(PROXY_THREAD_MAX, Math.max(0, Math.floor(num(g.proxyThreads, 0)))),
    expiresAt,
    note: String(g.note || '').slice(0, 200),
    createdAt: num(g.createdAt, Date.now()),
  };
}

export function normalizeGroups(settings, now = Date.now()) {
  const out = [{ ...DEFAULT_GROUP }];
  const ids = new Set([DEFAULT_GROUP_ID]);
  for (const raw of Array.isArray(settings?.groups) ? settings.groups : []) {
    const g = normalizeGroup(raw);
    if (!g || ids.has(g.id)) continue;
    if (g.expiresAt && g.expiresAt <= now) continue; // 到期组自动失效，成员回退默认组
    ids.add(g.id);
    out.push(g);
  }
  return out;
}

export function resolveUserGroup(settings, user = null, now = Date.now()) {
  const groups = normalizeGroups(settings, now);
  // 用户组内到期时间优先：到期后该用户单独回退默认组，不影响同组其他成员
  if (user?.groupExpiresAt && Number(user.groupExpiresAt) <= now) return groups[0];
  const gid = String(user?.groupId || DEFAULT_GROUP_ID);
  return groups.find((g) => g.id === gid) || groups[0];
}

/** 账号级生效 QPS（次/分）：单独设置 > 用户组 > 全局新用户 QPS；管理员未单独设置时不限 */
export function effectiveUserQps(user, settings) {
  if (user?.role === 'admin' && !user.qps) return 0;
  const own = Math.max(0, Math.floor(Number(user?.qps) || 0));
  if (own) return own;
  const group = resolveUserGroup(settings, user);
  return Math.max(0, Math.floor(Number(group.rateLimit) || 0)) || Math.max(1, Math.floor(Number(settings?.defaultQps) || 30));
}

export function normalizeDiscount(d) {
  if (!d || typeof d !== 'object') return null;
  const multiplier = Math.min(1, Math.max(0.0001, roundCredits(num(d.multiplier, 1))));
  const apiIds = Array.isArray(d.apiIds)
    ? [...new Set(d.apiIds.map((x) => String(x || '').trim()).filter(Boolean))]
    : [];
  const platforms = Array.isArray(d.platforms)
    ? [...new Set(d.platforms.map((x) => String(x || '').trim()).filter(Boolean))]
    : [];
  return {
    id: String(d.id || '').slice(0, 40),
    name: String(d.name || '').trim().slice(0, 60),
    multiplier, // 0.5 = 5 折
    platforms,  // 空数组 = 全部平台（兼容 apiIds 旧配置）
    apiIds,     // 空数组 = 全部接口
    startsAt: Math.max(0, Math.floor(num(d.startsAt, 0))),
    endsAt: Math.max(0, Math.floor(num(d.endsAt, 0))),
    enabled: d.enabled !== false,
    note: String(d.note || '').slice(0, 200),
    createdAt: num(d.createdAt, Date.now()),
  };
}

export function activeDiscounts(settings, now = Date.now()) {
  return (Array.isArray(settings?.discounts) ? settings.discounts : [])
    .map(normalizeDiscount)
    .filter((d) => d && d.enabled && (!d.startsAt || d.startsAt <= now) && (!d.endsAt || d.endsAt > now));
}

/** 格式化折数（支持 0.0001 精度，如 0.8888 → 8.888 折） */
export function fmtDiscount(multiplier) {
  const v = Number(multiplier);
  return Number.isFinite(v) ? `${Number((v * 10).toFixed(4))} 折` : '—';
}

/** 全局/平台折扣与用户组折扣不叠加，取折扣力度更大（乘数更小）的一方 */
export function bestDiscount(settings, user = null, apiId = '', now = Date.now(), data = null) {
  const group = resolveUserGroup(settings, user, now);
  const list = [];
  if (group.discount < 1) {
    list.push({ multiplier: group.discount, source: 'group', groupId: group.id, label: `${group.name} ${fmtDiscount(group.discount)}` });
  }
  const pName = String(data?.platformName || '').trim();
  const pKey = String(data?.platform || '').trim();
  for (const d of activeDiscounts(settings, now)) {
    if (d.platforms.length) {
      if (!pName && !pKey) continue;
      if (!d.platforms.includes(pName) && !d.platforms.includes(pKey)) continue;
    }
    if (d.apiIds.length && apiId && !d.apiIds.includes(apiId)) continue;
    list.push({ multiplier: d.multiplier, source: 'global', discountId: d.id, label: d.name || `全局 ${fmtDiscount(d.multiplier)}` });
  }
  // 限时折扣活动（与用户组/全局折扣不叠加，统一取最优）
  for (const d of activeCampaignDiscounts(now)) {
    if (d.platforms.length) {
      if (!pName && !pKey) continue;
      if (!d.platforms.includes(pName) && !d.platforms.includes(pKey)) continue;
    }
    if (d.apiIds.length && apiId && !d.apiIds.includes(apiId)) continue;
    list.push({ multiplier: d.multiplier, source: 'campaign', discountId: d.id, campaignId: d.id, label: d.name || `限时活动 ${fmtDiscount(d.multiplier)}` });
  }
  list.sort((a, b) => a.multiplier - b.multiplier);
  return list[0] || { multiplier: 1, source: 'none', label: '' };
}

/** 代理下载按实际传输字节计费（不预扣、不多扣，精确到 0.0001） */
export function proxyCharge(sentBytes, settings, user = null, now = Date.now()) {
  const rate = Math.max(0, Number(settings?.proxyCreditPerMB) || 0);
  const discount = bestDiscount(settings, user, 'media.parse', now);
  return roundCredits((Math.max(0, Number(sentBytes) || 0) / (1024 * 1024)) * rate * discount.multiplier);
}

/** 浏览器直连下载服务费：浏览器直接请求 CDN，不经过服务器流量；按文件大小计费 */
export function directCharge(sizeBytes, settings, user = null, now = Date.now()) {
  const rate = Math.max(0, Number(settings?.directCreditPerMB) || 0);
  const discount = bestDiscount(settings, user, 'media.parse', now);
  return roundCredits((Math.max(0, Number(sizeBytes) || 0) / (1024 * 1024)) * rate * discount.multiplier);
}

/** 价格明细：原价 / 折后实时价 / 缓存价（缓存命中为实时价 5%）。管理员免费 */
export function priceBreakdown(settings, user = null, apiId = '', data = null, { cached = false, now = Date.now() } = {}) {
  if (user?.role === 'admin') {
    return {
      originalCost: 0, listedCost: 0, cost: 0, cached: Boolean(cached), cacheFactor: 1,
      discount: 1, discountSource: 'admin', discountLabel: '管理员免费',
      groupId: 'default', groupName: '管理员',
    };
  }
  const original = effectiveCost(settings, apiId, data);
  const discount = bestDiscount(settings, user, apiId, now, data);
  const group = resolveUserGroup(settings, user, now);
  const listed = roundCredits(original * discount.multiplier);
  const cacheFactor = cached && apiId === 'media.parse'
    ? Math.min(1, Math.max(0.0001, roundCredits(num(settings?.cacheCostFactor, group.cacheFactor)))) : 1;
  const cost = roundCredits(listed * cacheFactor);
  return {
    originalCost: original,
    listedCost: listed,
    cost,
    cached: Boolean(cached),
    cacheFactor,
    discount: discount.multiplier,
    discountSource: discount.source,
    discountLabel: discount.label,
    groupId: group.id,
    groupName: group.name,
  };
}
