/** 用户注册 / 登录 / 会话：/api/auth/* */
import { sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, clientIp } from '../http.mjs';
import { signSessionToken, currentSessionUser } from '../auth.mjs';
import { getUserByName, createUser, verifySecret, updateUser, takeSignupSlot, getSettings, publicUserView } from '../store.mjs';

function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', `ap_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`);
}

export async function handleAuthApi(req, res, url) {
  const rid = requestId();
  const method = (req.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/\/+$/, '');
  const send = (status, body) => sendJson(res, status, body, { 'X-Request-Id': rid });
  let body = {};
  if (method === 'POST') {
    try { body = await readJsonBody(req); } catch (e) { return send(e.status || 400, errEnvelope({ code: 40003, message: e.message, rid })); }
  }

  if (path === '/api/auth/public' && method === 'GET') {
    const s = getSettings();
    return send(200, okEnvelope({
      data: {
        registrationEnabled: s.registrationEnabled,
        homepageEnabled: s.homepageEnabled,
        demoEnabled: s.demoEnabled,
        defaultCredits: s.defaultCredits,
        defaultQps: s.defaultQps,
        creditCostPerCall: s.creditCostPerCall,
      },
      api: 'auth.public', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const user = currentSessionUser(req);
    return send(200, okEnvelope({ data: { user: user ? publicUserView(user) : null }, api: 'auth.me', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const s = getSettings();
    if (!s.registrationEnabled) return send(403, errEnvelope({ code: 40301, message: '当前已关闭新用户注册', rid }));
    if (!takeSignupSlot(clientIp(req))) return send(429, errEnvelope({ code: 42901, message: '今日注册次数已达上限', rid }));
    try {
      const user = createUser({ username: body.username, password: body.password });
      const token = signSessionToken(user.id);
      setSessionCookie(res, token);
      return send(200, okEnvelope({ data: { token, user: publicUserView(user) }, api: 'auth.register', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const user = getUserByName(body.username);
    if (!user || !verifySecret(body.password || '', user.passwordSalt, user.passwordHash)) {
      return send(401, errEnvelope({ code: 40101, message: '用户名或密码错误', rid }));
    }
    if (!user.enabled) return send(403, errEnvelope({ code: 40302, message: '账号已被禁用，请联系管理员', rid }));
    updateUser(user.id, { lastLoginAt: Date.now() });
    const token = signSessionToken(user.id);
    setSessionCookie(res, token);
    return send(200, okEnvelope({ data: { token, user: publicUserView(getUserByName(user.username)) }, api: 'auth.login', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    res.setHeader('Set-Cookie', 'ap_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return send(200, okEnvelope({ data: { ok: true }, api: 'auth.logout', version: '1.0', elapsedMs: 0, rid }));
  }

  return send(404, errEnvelope({ code: 40401, message: '认证接口不存在', rid }));
}
