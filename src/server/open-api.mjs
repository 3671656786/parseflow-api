/** 开放接口分发：/api/v1/* —— 总开关 → 鉴权 → 三级限流 → 积分 → 注册表路由 → 统一信封 → 日志 */
import { config } from '../config.mjs';
import { extractBearer } from '../auth.mjs';
import { findKeyBySecretAsync, getUserById, touchKey, appendLog, chargeCredits, getSettings, usableCredits, isIpBanned } from '../store.mjs';
import { resolveUserGroup, effectiveUserQps, priceBreakdown } from '../pricing.mjs';
import { withUserSlot } from '../cache.mjs';
import { recordLedgerEntry } from '../billing.mjs';
import { commissionOnConsumption } from '../affiliate.mjs';
import { dispatchWebhooks } from '../webhooks.mjs';
import { takeRateToken } from '../rate-limit.mjs';
import { corsHeaders, sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, clientIp } from '../http.mjs';
import { getApiByPath } from '../registry/index.mjs';

function truthy(v) {
  return v === true || v === 1 || ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
}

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
      sandbox: Boolean(finish._sandbox),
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
  const keyAlert = (type, extra = {}) => {
    try {
      dispatchWebhooks({
        userId: user.id,
        event: 'key.alert',
        payload: { type, keyId: key.id, keyName: key.name, ip, at: Date.now(), ...extra },
      });
    } catch { /* 告警通知失败不影响主流程 */ }
  };
  if (!key.enabled) {
    keyAlert('key_disabled');
    return finish(403, errEnvelope({ code: 40301, message: 'API Key 已禁用', rid }));
  }
  if (key.expiresAt && key.expiresAt <= Date.now()) {
    keyAlert('key_expired', { expiresAt: key.expiresAt });
    return finish(403, errEnvelope({ code: 40301, message: 'API Key 已过期', rid }));
  }
  if (key.ipWhitelist?.length && !key.ipWhitelist.includes(ip)) {
    keyAlert('ip_not_allowed', { ip });
    return finish(403, errEnvelope({ code: 40304, message: '来源 IP 不在该密钥白名单内', rid }));
  }

  const group = resolveUserGroup(settings, user);

  // 2) 注册表路由（先定位接口，再决定限流策略与积分计费）
  const api = getApiByPath(url.pathname);
  if (!api) {
    return finish(404, errEnvelope({ code: 40401, message: `接口不存在：${url.pathname}`, rid }));
  }
  if (!api.methods.includes(method)) {
    return finish(405, errEnvelope({ code: 40501, message: `方法不允许：${api.path} 仅支持 ${api.methods.join(' / ')}`, rid }));
  }

  // 3) 参数收集（提前读取，便于识别 body.sandbox 沙箱标记）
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
    return finish(e.status || 400, errEnvelope({ code: 40003, message: e.message || '参数解析失败', rid }));
  }

  // 沙箱模式：X-Sandbox: true 请求头、?sandbox=true 或 body.sandbox=true；
  // 沙箱仅做结构演示：真实鉴权与参数校验，但不扣积分、不消耗 QPS 与单 Key 单日额度
  const sandbox = truthy(req.headers['x-sandbox']) || truthy(url.searchParams.get('sandbox')) || truthy(params.sandbox);
  const keyQps = key.rateLimit || user.defaultKeyRateLimit || config.defaultRateLimit;

  // 4) 三级限流（全局 QPS → 用户/用户组 QPS → Key QPS）与单 Key 单日额度；沙箱跳过
  let keyLimit = { limit: keyQps, remaining: keyQps, allowed: true };
  let rateHeaders = { 'X-RateLimit-Limit': String(keyQps), 'X-RateLimit-Remaining': String(keyQps) };
  if (sandbox) {
    rateHeaders['X-RateLimit-Sandbox'] = 'skipped';
  } else {
    const globalLimit = await takeRateToken('global', settings.globalQps);
    const userQps = effectiveUserQps(user, settings);
    const userLimit = await takeRateToken(`user:${user.id}`, userQps);
    keyLimit = await takeRateToken(`key:${key.id}`, keyQps);
    rateHeaders = {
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
      keyAlert('rate_limited', { limit: keyLimit.limit, scope: 'key' });
      return finish(429, errEnvelope({ code: 42901, message: `密钥请求过于频繁：每分钟最多 ${keyLimit.limit} 次`, rid }), rateHeaders);
    }
    if (key.dailyLimit > 0) {
      const dayKey = `daily:${key.id}:${new Date().toISOString().slice(0, 10)}`;
      const dayLimit = await takeRateToken(dayKey, key.dailyLimit);
      if (!dayLimit.allowed) {
        keyAlert('daily_limit_reached', { limit: key.dailyLimit });
        return finish(429, errEnvelope({ code: 42904, message: `密钥单日额度已用尽（${key.dailyLimit} 次/天）`, rid }), rateHeaders);
      }
    }
  }

  // 5) 积分预检（按最低可能价格：缓存命中 5% + 最优折扣）；沙箱模式跳过
  if (!sandbox) {
    const minCost = user.role === 'admin' ? 0 : priceBreakdown(settings, user, api.id, null, { cached: true }).cost;
    const availableCredits = usableCredits(user);
    if (minCost > 0 && settings.strictCredits && availableCredits < minCost) {
      return finish(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid, data: { credits: availableCredits, cost: minCost }, meta: { creditsCost: 0, creditsRemaining: availableCredits } }), rateHeaders);
    }
  }

  if (sandbox) {
    finish._sandbox = true;
    const sandboxHeaders = { ...rateHeaders, 'X-ParseFlow-Sandbox': 'true' };
    const remainingCredits = usableCredits(getUserById(user.id) || user);
    let result;
    try {
      if (api.sandbox) {
        // 支持沙箱的接口：返回与真实调用结构一致的模拟数据
        result = await api.handler({ params: { ...params, sandbox: true }, req, key, user, method, sandbox: true });
      } else {
        result = {
          status: 200, code: 0, message: 'ok（沙箱模拟数据，未扣积分）',
          data: { sandbox: true, api: api.id, note: '该接口暂未提供专用模拟数据，以下为文档示例结构', example: api.responseExample?.data ?? null },
        };
      }
    } catch (e) {
      return finish(500, errEnvelope({ code: 50000, message: '沙箱模拟执行异常，请稍后重试', rid, meta: { api: api.id, sandbox: true } }), sandboxHeaders);
    }
    const status = result.status || 200;
    const elapsedMs = Date.now() - started;
    finish._platform = result.data?.platform || '';
    if (status >= 200 && status < 300) {
      const env = okEnvelope({
        data: { ...(result.data || {}), sandbox: true },
        api: api.id,
        version: api.version,
        elapsedMs,
        rateLimit: keyLimit,
        rid,
        message: result.message || 'ok（沙箱模拟数据，未扣积分）',
        creditsCost: 0,
        creditsRemaining: remainingCredits,
      });
      env.meta.sandbox = true;
      touchKey(key.id);
      return finish(status, env, sandboxHeaders);
    }
    return finish(status, errEnvelope({
      code: result.code || 42200, message: result.message || '处理失败', rid,
      data: result.data ?? null, meta: { api: api.id, elapsedMs, rateLimit: keyLimit, creditsCost: 0, creditsRemaining: remainingCredits, sandbox: true },
    }), sandboxHeaders);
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
      // 分销返佣：下级真实消费按比例记入上级分销账户
      try { commissionOnConsumption(user.id, cost, api.id); } catch { /* 返佣失败不影响调用 */ }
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
