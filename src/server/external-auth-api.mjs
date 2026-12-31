/**
 * 外部应用设备授权公开 API（/api/external-auth/*）
 * - start / poll：设备授权流（OAuth Device Flow 风格），供第三方服务/前端直连调用，带 CORS
 * - token/verify：opaque 会话 Token 校验接口（方案 B：外部项目以本站为账号源时 verifyToken 用）
 * - cloud/*：按用户隔离的云端 KV 存储（会话保存等），鉴权 = X-Client-Id + Bearer 会话 Token
 */
import { VERSION } from '../config.mjs';
import { sendJson, okEnvelope, errEnvelope, corsHeaders, readJsonBody, requestId, clientIp } from '../http.mjs';
import { extractBearer, verifySessionToken } from '../auth.mjs';
import { takeRateToken } from '../rate-limit.mjs';
import { getSettings } from '../store.mjs';
import {
  verifyExternalApp, createAuthRequest, pollAuthRequest, verifyTokenForApp, isExternalTokenRevoked,
  cloudList, cloudGet, cloudPut, cloudDelete, cloudDeleteNs,
} from '../external-auth.mjs';

export async function handleExternalAuthApi(req, res, url) {
  const rid = requestId();
  const cors = corsHeaders(req);
  const ip = clientIp(req);
  const method = (req.method || 'GET').toUpperCase();
  const p = url.pathname.replace(/\/+$/, '') || '/';

  if (method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }
  const json = (status, body, extra = {}) => sendJson(res, status, body, { ...cors, ...extra });
  const fail = (status, code, message, data = null) => json(status, errEnvelope({ code, message, rid, data }));

  if (getSettings().externalAuthEnabled === false) {
    return fail(503, 50310, '外部登录授权功能已由管理员关闭');
  }

  let body = {};
  if (method === 'POST' || method === 'PUT') {
    try {
      body = await readJsonBody(req, 768 * 1024);
    } catch (e) {
      return fail(e.status || 400, 40003, e.message || '请求体解析失败');
    }
  }

  // ── 发起授权：外部服务拿 device_code + user_code ──
  if (p === '/api/external-auth/start' && method === 'POST') {
    const rl = await takeRateToken(`extauth-start:${ip}`, 10);
    if (!rl.allowed) return fail(429, 42910, '发起过于频繁，请稍后再试');
    try {
      const app = verifyExternalApp(body.clientId, body.clientSecret);
      const data = createAuthRequest(app, { deviceName: body.deviceName, ip });
      return json(200, okEnvelope({ data, api: 'externalauth.start', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return fail(e.status || 400, e.code || 40001, e.message || '发起授权失败');
    }
  }

  // ── 轮询授权结果：pending / slow_down / denied / authorized（一次性凭据）/ expired / used ──
  if (p === '/api/external-auth/poll' && method === 'POST') {
    const rl = await takeRateToken(`extauth-poll:${ip}`, 240);
    if (!rl.allowed) return fail(429, 42910, '轮询过于频繁，请降低频率');
    try {
      const r = pollAuthRequest(body.clientId, body.deviceCode, { clientSecret: body.clientSecret, ip });
      if (r.status === 'pending' || r.status === 'slow_down' || r.status === 'denied') {
        return json(200, okEnvelope({ data: r, api: 'externalauth.poll', version: VERSION, elapsedMs: 0, rid }));
      }
      if (r.status === 'authorized') {
        return json(200, okEnvelope({ data: r, api: 'externalauth.poll', version: VERSION, elapsedMs: 0, rid }));
      }
      const code = r.status === 'expired' ? 41010
        : r.status === 'used' ? 41011
        : r.status === 'insufficient_credits' ? 40303
        : 40410;
      return json(r.httpStatus || 400, errEnvelope({ code, message: r.message || r.status, rid, data: { status: r.status, needed: r.needed || 0 } }));
    } catch (e) {
      return fail(e.status || 400, e.code || 40001, e.message || '轮询失败');
    }
  }

  // ── 会话 Token 校验（opaque token + 校验接口；外部项目 verifyToken 用） ──
  if (p === '/api/external-auth/token/verify' && method === 'POST') {
    const rl = await takeRateToken(`extauth-verify:${ip}`, 120);
    if (!rl.allowed) return fail(429, 42910, '校验过于频繁，请稍后再试');
    try {
      const r = verifyTokenForApp(body.clientId, body.clientSecret, body.token);
      if (!r.ok) return fail(401, 40110, 'Token 无效或已过期', { valid: false });
      return json(200, okEnvelope({ data: r, api: 'externalauth.verify', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return fail(e.status || 400, e.code || 40001, e.message || '校验失败');
    }
  }

  // ── 云端 KV 存储：/api/external-auth/cloud/<ns>[/<key>] ──
  const cloudMatch = /^\/api\/external-auth\/cloud\/([a-z0-9_-]{1,40})(?:\/([A-Za-z0-9_-]{1,120}))?$/.exec(p);
  if (cloudMatch) {
    const rl = await takeRateToken(`extauth-cloud:${ip}`, 240);
    if (!rl.allowed) return fail(429, 42910, '请求过于频繁，请稍后再试');
    const clientId = String(req.headers['x-client-id'] || body.clientId || '').trim();
    const clientSecret = String(req.headers['x-client-secret'] || body.clientSecret || '').trim();
    const token = extractBearer(req) || String(body.token || '').trim();
    let app;
    try {
      app = verifyExternalApp(clientId, clientSecret);
    } catch (e) {
      return fail(e.status || 400, e.code || 40001, e.message || '应用校验失败');
    }
    const user = verifySessionToken(token);
    if (!user) return fail(401, 40101, '会话 Token 无效或已过期，请重新登录');
    if (isExternalTokenRevoked(user.id, token)) return fail(401, 40111, '该授权已被吊销，对应会话 Token 已失效，请重新登录');
    const [, ns, key] = cloudMatch;
    try {
      if (method === 'GET' && !key) {
        return json(200, okEnvelope({ data: cloudList(user.id, ns), api: 'externalauth.cloud.list', version: VERSION, elapsedMs: 0, rid }));
      }
      if (method === 'GET' && key) {
        const r = cloudGet(user.id, ns, key);
        if (!r.ok) return fail(404, 40410, '数据不存在');
        return json(200, okEnvelope({ data: r, api: 'externalauth.cloud.get', version: VERSION, elapsedMs: 0, rid }));
      }
      if (method === 'PUT' && key) {
        const r = cloudPut(user.id, ns, key, body.value === undefined ? body : body.value);
        return json(200, okEnvelope({ data: r, api: 'externalauth.cloud.put', version: VERSION, elapsedMs: 0, rid }));
      }
      if (method === 'DELETE' && key) {
        const r = cloudDelete(user.id, ns, key);
        return json(200, okEnvelope({ data: r, api: 'externalauth.cloud.delete', version: VERSION, elapsedMs: 0, rid }));
      }
      if (method === 'DELETE' && !key) {
        const r = cloudDeleteNs(user.id, ns);
        return json(200, okEnvelope({ data: r, api: 'externalauth.cloud.clear', version: VERSION, elapsedMs: 0, rid }));
      }
      return fail(405, 40501, '不支持的请求方法');
    } catch (e) {
      return fail(e.status || 400, e.code || 40001, e.message || '云端存储操作失败');
    }
  }

  return fail(404, 40410, '接口不存在');
}
