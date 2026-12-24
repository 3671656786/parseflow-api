/** 管理后台：/admin/api/* —— 用户/积分/限流/全局设置/全站日志/引擎状态 */
import { VERSION } from '../config.mjs';
import { sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, baseUrlOf } from '../http.mjs';
import { currentSessionUser } from '../auth.mjs';
import {
  listUsers, publicUserView, createUser, updateUser, getUserById,
  listKeys, publicKeyView, getKeyById, updateKey, deleteKey,
  listLogs, clearLogs, getSettings, updateSettings, appendLog,
} from '../store.mjs';
import { publicApiList, getApiByPath } from '../registry/index.mjs';
import { LOCAL_EXT_PLATFORMS } from '../engines/local-platforms.mjs';

export async function handleAdminApi(req, res, url) {
  const rid = requestId();
  const method = (req.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/\/+$/, '');
  const send = (status, body) => sendJson(res, status, body, { 'X-Request-Id': rid });

  const user = currentSessionUser(req);
  if (!user) return send(401, errEnvelope({ code: 40101, message: '请先登录', rid }));
  if (user.role !== 'admin') return send(403, errEnvelope({ code: 40301, message: '仅管理员可访问', rid }));

  let body = {};
  if (method === 'POST') {
    try { body = await readJsonBody(req); } catch (e) { return send(e.status || 400, errEnvelope({ code: 40003, message: e.message, rid })); }
  }

  if (path === '/admin/api/state' && method === 'GET') {
    const users = listUsers();
    const keys = listKeys();
    const logs = listLogs({ limit: 200 });
    return send(200, okEnvelope({
      data: {
        version: VERSION,
        baseUrl: baseUrlOf(req),
        apis: publicApiList(),
        users: users.map(publicUserView),
        keys: keys.map(publicKeyView),
        logs,
        settings: getSettings(),
        engines: {
          builtin: { name: '内置解析引擎（B站/抖音/头条/小红书/快手/TikTok/X/Telegram）', platforms: 8, online: true },
          local: {
            name: '本地扩展解析器（参考 ucmao/media-parser 协议，TS/JS 本地实现）',
            platforms: LOCAL_EXT_PLATFORMS.filter((p) => p.handler).length,
            online: true,
          },
        },
        stats: {
          userCount: users.length,
          keyCount: keys.length,
          totalCalls: logs.reduce((a, l) => a + (l.status === 200 ? 1 : 0), 0),
          successCalls: logs.filter((l) => l.ok).length,
          failedCalls: logs.filter((l) => !l.ok).length,
          creditsGranted: users.reduce((a, u) => a + (u.credits || 0), 0),
        },
      },
      api: 'admin.state', version: VERSION, elapsedMs: 0, rid,
    }));
  }

  if (path === '/admin/api/users' && method === 'POST') {
    try {
      const created = createUser({ username: body.username, password: body.password, role: body.role === 'admin' ? 'admin' : 'user' });
      return send(200, okEnvelope({ data: publicUserView(created), api: 'admin.user.create', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }

  const userMatch = /^\/admin\/api\/users\/([a-f0-9]+)$/.exec(path);
  if (userMatch && method === 'POST') {
    const target = getUserById(userMatch[1]);
    if (!target) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    const patch = {};
    if (body.credits !== undefined || body.creditsDelta !== undefined) {
      const delta = body.creditsDelta !== undefined ? Number(body.creditsDelta) : NaN;
      const val = Number(body.credits);
      if (Number.isFinite(delta) && delta !== 0) patch.credits = Math.max(0, (target.credits || 0) + Math.floor(delta));
      else if (Number.isFinite(val)) patch.credits = Math.max(0, Math.floor(val));
    }
    if (body.qps !== undefined) patch.qps = Math.max(0, Math.floor(Number(body.qps) || 0));
    if (body.defaultKeyRateLimit !== undefined) patch.defaultKeyRateLimit = Math.max(0, Math.floor(Number(body.defaultKeyRateLimit) || 0));
    if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
    if (body.password) patch.password = String(body.password);
    updateUser(target.id, patch);
    return send(200, okEnvelope({ data: publicUserView(getUserById(target.id)), api: 'admin.user.update', version: VERSION, elapsedMs: 0, rid }));
  }

  if (path === '/admin/api/settings' && method === 'POST') {
    const next = { ...body };
    if (Array.isArray(next.ipBlacklist)) {
      next.ipBlacklist = next.ipBlacklist.map((s) => String(s).trim()).filter(Boolean);
    } else {
      delete next.ipBlacklist;
    }
    return send(200, okEnvelope({ data: updateSettings(next), api: 'admin.settings', version: VERSION, elapsedMs: 0, rid }));
  }

  const toggleMatch = /^\/admin\/api\/keys\/([a-f0-9]+)\/toggle$/.exec(path);
  if (toggleMatch && method === 'POST') {
    const hit = getKeyById(toggleMatch[1]);
    if (!hit) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    updateKey(hit.id, { enabled: !hit.enabled });
    return send(200, okEnvelope({ data: publicKeyView(getKeyById(hit.id)), api: 'admin.key.toggle', version: VERSION, elapsedMs: 0, rid }));
  }

  const deleteMatch = /^\/admin\/api\/keys\/([a-f0-9]+)$/.exec(path);
  if (deleteMatch && method === 'DELETE') {
    if (!deleteKey(deleteMatch[1])) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    return send(200, okEnvelope({ data: { ok: true }, api: 'admin.key.delete', version: VERSION, elapsedMs: 0, rid }));
  }

  if (path === '/admin/api/logs' && method === 'GET') {
    return send(200, okEnvelope({ data: { logs: listLogs({ limit: Number(url.searchParams.get('limit')) || 200 }) }, api: 'admin.logs', version: VERSION, elapsedMs: 0, rid }));
  }

  if (path === '/admin/api/logs' && method === 'DELETE') {
    clearLogs();
    return send(200, okEnvelope({ data: { ok: true }, api: 'admin.logs.clear', version: VERSION, elapsedMs: 0, rid }));
  }

  if (path === '/admin/api/playground' && method === 'POST') {
    const api = getApiByPath(String(body.path || ''));
    if (!api) return send(404, errEnvelope({ code: 40401, message: '接口不存在', rid }));
    const started = Date.now();
    try {
      const result = await api.handler({ params: body.params || {}, req, key: { id: 'admin', name: '管理后台调试' } });
      const elapsedMs = Date.now() - started;
      const payload = result.status === 200
        ? okEnvelope({ data: result.data, api: api.id, version: api.version, elapsedMs, rid })
        : errEnvelope({ code: result.code || 42200, message: result.message, rid, data: result.data ?? null });
      appendLog({
        id: rid, at: Date.now(), userId: user.id, api: api.path, method: 'POST', keyId: 'admin', keyName: '管理后台调试',
        status: result.status, ok: result.status === 200, code: payload.code, message: payload.message,
        elapsedMs, ip: 'console', creditsCost: 0,
      });
      return send(result.status, payload);
    } catch (e) {
      return send(500, errEnvelope({ code: 50000, message: e.message || '调试执行异常', rid }));
    }
  }

  return send(404, errEnvelope({ code: 40401, message: '管理接口不存在', rid }));
}
