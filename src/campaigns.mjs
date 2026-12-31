/** 限时活动中心：节日双倍积分（积分加成）与限时折扣，自动生效/到期 */
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { roundCredits } from './store.mjs';

const FILE = dataPath('core/campaigns.json');
const TYPES = ['bonus', 'discount'];
const BONUS_SOURCES = ['checkin', 'invite', 'register', 'plan', 'redeem', 'other'];
const MAX = 200;

function empty() { return { campaigns: [] }; }

function read() {
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    return raw && Array.isArray(raw.campaigns) ? raw : empty();
  } catch { return empty(); }
}

function write(data) {
  writeJsonAtomic(resolveWritePath(FILE), data);
}

function normalize(raw = {}, now = Date.now()) {
  const type = TYPES.includes(raw.type) ? raw.type : 'bonus';
  const startsAt = Math.max(0, Math.floor(Number(raw.startsAt) || 0));
  const endsAt = Math.max(0, Math.floor(Number(raw.endsAt) || 0));
  let multiplier;
  if (type === 'bonus') {
    const n = Number(raw.multiplier);
    multiplier = Math.min(10, Math.max(1, Number.isFinite(n) ? Math.round(n * 100) / 100 : 2));
  } else {
    const n = Number(raw.multiplier);
    multiplier = Math.min(1, Math.max(0.0001, roundCredits(Number.isFinite(n) ? n : 0.8)));
  }
  return {
    id: String(raw.id || ('cp_' + randomBytes(5).toString('hex'))).slice(0, 40),
    name: String(raw.name || '限时活动').trim().slice(0, 80) || '限时活动',
    type,
    multiplier,
    apiIds: Array.isArray(raw.apiIds) ? [...new Set(raw.apiIds.map((x) => String(x || '').trim()).filter(Boolean))] : [],
    platforms: Array.isArray(raw.platforms) ? [...new Set(raw.platforms.map((x) => String(x || '').trim()).filter(Boolean))] : [],
    // 仅加成活动生效：留空表示作用于全部正向积分来源，可选 checkin/invite/register/plan/redeem/other
    sources: Array.isArray(raw.sources)
      ? [...new Set(raw.sources.map((x) => String(x || '').trim().toLowerCase()).filter((x) => BONUS_SOURCES.includes(x)))]
      : [],
    startsAt,
    endsAt,
    enabled: raw.enabled !== false,
    note: String(raw.note || '').slice(0, 300),
    createdAt: Number(raw.createdAt) || now,
  };
}

export function campaignState(c, now = Date.now()) {
  if (!c.enabled) return 'disabled';
  if (c.startsAt && c.startsAt > now) return 'upcoming';
  if (c.endsAt && c.endsAt <= now) return 'expired';
  return 'active';
}

export function listCampaigns(now = Date.now()) {
  return (read().campaigns || [])
    .map((c) => normalize(c, now))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((c) => ({ ...c, state: campaignState(c, now) }));
}

export function activeCampaigns(now = Date.now()) {
  return listCampaigns(now).filter((c) => c.state === 'active');
}

/** 当前生效的最高积分加成（无活动时倍率 1）；source 为积分来源，限定来源的活动仅对匹配来源生效 */
export function activeCreditBonus(now = Date.now(), source = '') {
  const list = activeCampaigns(now).filter((c) => {
    if (c.type !== 'bonus' || !(c.multiplier > 1)) return false;
    if (!Array.isArray(c.sources) || !c.sources.length) return true;
    if (!source) return true;
    return c.sources.includes(String(source));
  });
  if (!list.length) return { multiplier: 1, campaign: null };
  const top = list.reduce((a, b) => (b.multiplier > a.multiplier ? b : a));
  return { multiplier: top.multiplier, campaign: { id: top.id, name: top.name, multiplier: top.multiplier, endsAt: top.endsAt, sources: top.sources } };
}

/** 当前生效的限时折扣（结构与全局折扣一致，供 pricing.bestDiscount 统一择优） */
export function activeCampaignDiscounts(now = Date.now()) {
  return activeCampaigns(now)
    .filter((c) => c.type === 'discount')
    .map((c) => ({
      id: c.id, name: c.name, multiplier: c.multiplier, platforms: c.platforms, apiIds: c.apiIds,
      startsAt: c.startsAt, endsAt: c.endsAt, enabled: true, note: c.note, createdAt: c.createdAt, campaign: true,
    }));
}

export function createCampaign(input = {}) {
  const now = Date.now();
  const c = normalize({ ...input, id: 'cp_' + randomBytes(5).toString('hex'), createdAt: now }, now);
  if (c.endsAt && c.startsAt && c.endsAt <= c.startsAt) {
    throw Object.assign(new Error('结束时间必须晚于开始时间'), { status: 400 });
  }
  if (!c.startsAt && !c.endsAt) {
    throw Object.assign(new Error('请设置活动开始或结束时间（限时活动）'), { status: 400 });
  }
  if (c.type === 'bonus' && c.multiplier <= 1) {
    throw Object.assign(new Error('双倍/加成活动倍率必须大于 1'), { status: 400 });
  }
  const data = read();
  data.campaigns = [c, ...(data.campaigns || [])].slice(0, MAX);
  write(data);
  return { ...c, state: campaignState(c, now) };
}

export function updateCampaign(id, patch = {}) {
  const data = read();
  const list = data.campaigns || [];
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return null;
  const merged = normalize({ ...normalize(list[idx]), ...patch, id, createdAt: list[idx].createdAt || Date.now() });
  if (merged.endsAt && merged.startsAt && merged.endsAt <= merged.startsAt) {
    throw Object.assign(new Error('结束时间必须晚于开始时间'), { status: 400 });
  }
  list[idx] = merged;
  write({ campaigns: list });
  return { ...merged, state: campaignState(merged) };
}

export function deleteCampaign(id) {
  const data = read();
  const before = (data.campaigns || []).length;
  data.campaigns = (data.campaigns || []).filter((x) => x.id !== id);
  if (data.campaigns.length === before) return false;
  write(data);
  return true;
}

/** 公开摘要：只暴露进行中与即将开始的活动，不泄露内部字段 */
export function publicCampaigns(now = Date.now()) {
  return listCampaigns(now)
    .filter((c) => c.state === 'active' || c.state === 'upcoming')
    .map((c) => ({
      id: c.id, name: c.name, type: c.type, multiplier: c.multiplier,
      apiIds: c.apiIds, platforms: c.platforms, sources: c.sources,
      startsAt: c.startsAt, endsAt: c.endsAt, state: c.state, note: c.note,
    }));
}
