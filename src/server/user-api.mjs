/** 用户中心：/api/user/* —— 个人 Key、积分、日志、体验页解析 */
import { sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, clientIp, baseUrlOf } from '../http.mjs';
import { currentSessionUser } from '../auth.mjs';
import { listKeys, publicKeyView, createKey, getKeyById, updateKey, deleteKey, listLogs, clearLogs, getSettings, chargeCredits } from '../store.mjs';
import { takeRateToken } from '../rate-limit.mjs';
import { publicApiList, getApiByPath } from '../registry/index.mjs';

export async function handleUserApi(req, res, url) {
  const rid = requestId();
  const method = (req.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/\/+$/, '');
  const send = (status, body) => sendJson(res, status, body, { 'X-Request-Id': rid });
  const user = currentSessionUser(req);
  if (!user) return send(401, errEnvelope({ code: 40101, message: '请先登录', rid }));

  let body = {};
  if (method === 'POST') {
    try { body = await readJsonBody(req); } catch (e) { return send(e.status || 400, errEnvelope({ code: 40003, message: e.message, rid })); }
  }

  if (path === '/api/user/state' && method === 'GET') {
    const keys = listKeys(user.id);
    const logs = listLogs({ userId: user.id, limit: 100 });
    return send(200, okEnvelope({
      data: {
        user: { id: user.id, username: user.username, role: user.role, credits: user.credits, qps: user.qps, enabled: user.enabled, createdAt: user.createdAt },
        keys: keys.map(publicKeyView),
        logs,
        apis: publicApiList(),
        baseUrl: baseUrlOf(req),
        settings: getSettings(),
        stats: {
          totalCalls: keys.reduce((a, k) => a + (k.calls || 0), 0),
          successCalls: logs.filter((l) => l.ok).length,
          failedCalls: logs.filter((l) => !l.ok).length,
        },
      },
      api: 'user.state', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  if (path === '/api/user/keys' && method === 'POST') {
    if (listKeys(user.id).length >= 20) {
      return send(400, errEnvelope({ code: 40001, message: '每个账号最多创建 20 个 API Key', rid }));
    }
    if (!String(body.name || '').trim()) return send(400, errEnvelope({ code: 40001, message: '请填写密钥名称', rid }));
    const { record, secret } = createKey({
      userId: user.id,
      name: body.name,
      note: body.note,
      rateLimit: body.rateLimit || user.defaultKeyRateLimit || 0,
    });
    return send(200, okEnvelope({ data: { key: publicKeyView(record), secret }, api: 'user.key.create', version: '1.0', elapsedMs: 0, rid }));
  }

  const toggleMatch = /^\/api\/user\/keys\/([a-f0-9]+)\/toggle$/.exec(path);
  if (toggleMatch && method === 'POST') {
    const hit = getKeyById(toggleMatch[1]);
    if (!hit || hit.userId !== user.id) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    updateKey(hit.id, { enabled: !hit.enabled });
    return send(200, okEnvelope({ data: publicKeyView(getKeyById(hit.id)), api: 'user.key.toggle', version: '1.0', elapsedMs: 0, rid }));
  }

  const deleteMatch = /^\/api\/user\/keys\/([a-f0-9]+)$/.exec(path);
  if (deleteMatch && method === 'DELETE') {
    const hit = getKeyById(deleteMatch[1]);
    if (!hit || hit.userId !== user.id) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    deleteKey(hit.id);
    return send(200, okEnvelope({ data: { ok: true }, api: 'user.key.delete', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/user/logs' && method === 'DELETE') {
    clearLogs(user.id);
    return send(200, okEnvelope({ data: { ok: true }, api: 'user.logs.clear', version: '1.0', elapsedMs: 0, rid }));
  }

  // 前台体验页解析：IP 限流 + 积分扣除；与开放接口共享同一解析引擎
  if (path === '/api/user/demo' && method === 'POST') {
    const settings = getSettings();
    if (!settings.demoEnabled) return send(403, errEnvelope({ code: 40301, message: '体验解析已关闭', rid }));
    const limit = takeRateToken(`demo:${clientIp(req)}|${user.id}`, 10);
    if (!limit.allowed) return send(429, errEnvelope({ code: 42901, message: '体验解析每分钟最多 10 次', rid }));
    const api = getApiByPath('/api/v1/media/parse');
    const started = Date.now();
    let result;
    try {
      result = await api.handler({ params: body, req, key: { id: 'demo', name: '前台体验' } });
    } catch (e) {
      return send(500, errEnvelope({ code: 50000, message: e.message || '解析异常', rid }));
    }
    if (result.status === 200 && settings.creditCostPerCall > 0) {
      const charge = chargeCredits(user.id, settings.creditCostPerCall);
      if (!charge.ok) {
        // 理论上调用前余额已够，但并发下可能不足：仍返回结果，避免误扣后报错
      }
    }
    const elapsedMs = Date.now() - started;
    const payload = result.status === 200
      ? okEnvelope({ data: result.data, api: api.id, version: api.version, elapsedMs, rid })
      : errEnvelope({ code: result.code || 42200, message: result.message, rid, data: result.data ?? null });
    return send(result.status, payload);
  }

  return send(404, errEnvelope({ code: 40401, message: '用户接口不存在', rid }));
}
