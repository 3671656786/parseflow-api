/** 开放接口分发：/api/v1/* —— 总开关 → 鉴权 → 三级限流 → 积分 → 注册表路由 → 统一信封 → 日志 */
import { config } from '../config.mjs';
import { extractBearer } from '../auth.mjs';
import { findKeyBySecretAsync, getUserById, touchKey, appendLog, chargeCredits, getSettings, usableCredits, isIpBanned } from '../store.mjs';
import { resolveUserGroup, effectiveUserQps, priceBreakdown } from '../pricing.mjs';
import { withUserSlot } from '../cache.mjs';
import { recordLedgerEntry } from '../billing.mjs';
import { takeRateToken } from '../rate-limit.mjs';
import { corsHeaders, sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, clientIp } from '../http.mjs';
import { getApiByPath } from '../registry/index.mjs';

export async function handleOpenApi(req, res, url) {
  const rid = requestId();
  const cors = corsHeaders(req);
  const started = Date.now();
  const method = (req.method || 'GET').toUpperCase();
  const ip = clientIp(req);
  const settings = getSettings();

  if (method === 'OPTIONS') {
    res.writeHead(204, cors);
    res.end();
    return;
  }

  const finish = (status, body, extra = {}) => {
    sendJson(res, status, body, {
      ...cors,
      'X-Request-Id': rid,
      ...extra,
    });
    appendLog({
      id: rid,
      at: Date.now(),
      userId: finish._userId || '',
      username: finish._username || '',
      api: url.pathname,
      method,
      keyId: finish._keyId || '',
      keyName: finish._keyName || '',
      status,
      ok: status >= 200 && status < 300,
      code: body.code ?? 0,
      message: body.message || '',
      elapsedMs: Date.now() - started,
      creditsCost: finish._creditsCost || 0,
      platform: finish._platform || '',
      illegal: status === 404 && body.code === 40401,
      ip,
    });
  };

  // 0) 全局开关 & IP 黑名单
  if (!settings.apiEnabled) {
    return finish(503, errEnvelope({ code: 50300, message: 'API 服务已由管理员暂停', rid }));
  }
  if (isIpBanned(ip, settings)) {
    return finish(403, errEnvelope({ code: 40300, message: '来源 IP 已被拉黑', rid }));
  }

  // 1) 鉴权：Bearer / X-API-Key / ?key=
  const presented = extractBearer(req)
    || String(req.headers['x-api-key'] || '').trim()
    || url.searchParams.get('key') || '';
  if (!presented) {
    return finish(401, errEnvelope({ code: 40101, message: '缺少 API Key：请在 Authorization: Bearer <KEY> 或 X-API-Key 请求头中提供', rid }));
  }
  const key = await findKeyBySecretAsync(presented);
  if (!key) {
    return finish(401, errEnvelope({ code: 40101, message: 'API Key 无效', rid }));
  }
  const user = getUserById(key.userId);
  if (!user || !user.enabled) {
    return finish(403, errEnvelope({ code: 40302, message: '账号已被禁用，请联系管理员', rid }));
  }
  finish._userId = user.id;
  finish._username = user.username;
  finish._keyId = key.id;
  finish._keyName = key.name;
  if (!key.enabled) {
    return finish(403, errEnvelope({ code: 40301, message: 'API Key 已禁用', rid }));
  }
  if (key.expiresAt && key.expiresAt <= Date.now()) {
    return finish(403, errEnvelope({ code: 40301, message: 'API Key 已过期', rid }));
  }
  if (key.ipWhitelist?.length && !key.ipWhitelist.includes(ip)) {
    return finish(403, errEnvelope({ code: 40304, message: '来源 IP 不在该密钥白名单内', rid }));
  }

  // 2) 三级限流：全局 QPS → 用户/用户组 QPS → Key QPS
  const group = resolveUserGroup(settings, user);
  const globalLimit = await takeRateToken('global', settings.globalQps);
  const userQps = effectiveUserQps(user, settings);
  const userLimit = await takeRateToken(`user:${user.id}`, userQps);
  const keyLimit = await takeRateToken(`key:${key.id}`, key.rateLimit || user.defaultKeyRateLimit || config.defaultRateLimit);
  const rateHeaders = {
    'X-RateLimit-Limit': String(keyLimit.limit),
    'X-RateLimit-Remaining': String(keyLimit.remaining),
  };
  if (!globalLimit.allowed) {
    return finish(429, errEnvelope({ code: 42903, message: `平台请求过于频繁：每分钟最多 ${globalLimit.limit} 次`, rid }), rateHeaders);
  }
  if (!userLimit.allowed) {
    return finish(429, errEnvelope({ code: 42902, message: `账号请求过于频繁：每分钟最多 ${userLimit.limit} 次`, rid }), rateHeaders);
  }
  if (!keyLimit.allowed) {
    return finish(429, errEnvelope({ code: 42901, message: `密钥请求过于频繁：每分钟最多 ${keyLimit.limit} 次`, rid }), rateHeaders);
  }
  // 单 Key 单日额度
  if (key.dailyLimit > 0) {
    const dayKey = `daily:${key.id}:${new Date().toISOString().slice(0, 10)}`;
    const dayLimit = await takeRateToken(dayKey, key.dailyLimit);
    if (!dayLimit.allowed) {
      return finish(429, errEnvelope({ code: 42904, message: `密钥单日额度已用尽（${key.dailyLimit} 次/天）`, rid }), rateHeaders);
    }
  }

  // 3) 注册表路由（先定位接口，再按其单次积分计费）
  const api = getApiByPath(url.pathname);
  if (!api) {
    return finish(404, errEnvelope({ code: 40401, message: `接口不存在：${url.pathname}`, rid }), rateHeaders);
  }
  if (!api.methods.includes(method)) {
    return finish(405, errEnvelope({ code: 40501, message: `方法不允许：${api.path} 仅支持 ${api.methods.join(' / ')}`, rid }), rateHeaders);
  }

  // 4) 积分预检（按最低可能价格：缓存命中 5% + 最优折扣）
  const minCost = user.role === 'admin' ? 0 : priceBreakdown(settings, user, api.id, null, { cached: true }).cost;
  const availableCredits = usableCredits(user);
  if (minCost > 0 && settings.strictCredits && availableCredits < minCost) {
    return finish(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid, data: { credits: availableCredits, cost: minCost }, meta: { creditsCost: 0, creditsRemaining: availableCredits } }), rateHeaders);
  }

  // 5) 参数收集
  let params = {};
  try {
    if (method === 'GET') {
      for (const [k, v] of url.searchParams) params[k] = v;
    } else {
      const body = await readJsonBody(req);
      params = { ...body };
      for (const [k, v] of url.searchParams) {
        if (!(k in params)) params[k] = v;
      }
    }
  } catch (e) {
    return finish(e.status || 400, errEnvelope({ code: 40003, message: e.message || '参数解析失败', rid }), rateHeaders);
  }

  // 6) 执行（受用户组并发上限约束）& 成功后按实时价/缓存价扣费
  try {
    const result = await withUserSlot(user.id, group.concurrency, () => api.handler({ params, req, key, user, method }));
    const status = result.status || 200;
    const elapsedMs = Date.now() - started;
    const success = status >= 200 && status < 300;
    const cached = api.id === 'media.parse' && result.data?.cached === true;
    const pricing = priceBreakdown(settings, user, api.id, result.data || null, { cached });
    const cost = pricing.cost;
    let charged = 0;
    if (success && cost > 0) {
      const charge = chargeCredits(user.id, cost);
      if (!charge.ok) {
        return finish(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid, data: { credits: user.credits, cost }, meta: { creditsCost: 0, creditsRemaining: usableCredits(getUserById(user.id) || user) } }), rateHeaders);
      }
      recordLedgerEntry(user.id, -cost, `API 调用：${api.id}${cached ? '（缓存）' : ''}`, key.name);
      charged = cost;
      finish._creditsCost = cost;
    }
    finish._platform = result.data?.platform || '';
    const remainingCredits = usableCredits(getUserById(user.id) || user);
    let body;
    if (success) {
      body = okEnvelope({
        data: result.data,
        api: api.id,
        version: api.version,
        elapsedMs,
        rateLimit: keyLimit,
        rid,
        message: result.message,
        creditsCost: charged,
        creditsRemaining: remainingCredits,
        pricing,
      });
    } else {
      body = errEnvelope({
        code: result.code || 42200,
        message: result.message || '处理失败',
        rid,
        data: result.data ?? null,
        meta: { api: api.id, elapsedMs, rateLimit: keyLimit, creditsCost: 0, creditsRemaining: remainingCredits },
      });
    }
    touchKey(key.id);
    return finish(status, body, rateHeaders);
  } catch (e) {
    console.error('[开放接口异常]', api.id, e);
    return finish(500, errEnvelope({ code: 50000, message: '服务内部错误，请稍后重试', rid, meta: { api: api.id } }), rateHeaders);
  }
}
