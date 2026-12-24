/** 用户注册 / 邮箱验证码 / 登录 / 2FA / 会话：/api/auth/* */
import { sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, clientIp } from '../http.mjs';
import { signSessionToken, currentSessionUser } from '../auth.mjs';
import {
  getUserByName, createUser, verifySecret, updateUser, takeSignupSlot, getSettings, publicUserView,
  saveEmailCode, verifyEmailCode, consumeEmailCode, emailCodeCooldown,
} from '../store.mjs';
import { smtpConfig, sendMail, makeVerifyCode } from '../mailer.mjs';
import { audit, recordFailedLogin, clearFailedLogin, generateTotpSecret, totpUri, verifyTotp } from '../audit.mjs';
import { ledger } from '../billing.mjs';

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
        smtpConfigured: smtpConfig().enabled,
      },
      api: 'auth.public', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const user = currentSessionUser(req);
    return send(200, okEnvelope({ data: { user: user ? publicUserView(user) : null }, api: 'auth.me', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/email/code' && method === 'POST') {
    const s = getSettings();
    if (!s.registrationEnabled) return send(403, errEnvelope({ code: 40301, message: '当前已关闭新用户注册', rid }));
    const cfg = smtpConfig();
    if (!cfg.enabled) return send(503, errEnvelope({ code: 50301, message: '邮件服务未配置：请在 .env 填写 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM（示例见 .env.example）', rid }));
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(400, errEnvelope({ code: 40001, message: '邮箱格式不正确', rid }));
    if (getUserByName(email)) return send(409, errEnvelope({ code: 40901, message: '该邮箱已注册', rid }));
    const cd = emailCodeCooldown(email);
    if (cd > 0) return send(429, errEnvelope({ code: 42901, message: `验证码发送过于频繁，请 ${Math.ceil(cd / 1000)} 秒后再试`, rid }));
    const code = makeVerifyCode();
    saveEmailCode(email, code);
    try {
      await sendMail(email, 'ParseFlow 注册验证码', `您的 ParseFlow 注册验证码为：${code}\n\n10 分钟内有效，请勿泄露给他人。`);
      audit({ action: 'email.code.send', target: email, ip: clientIp(req) });
      return send(200, okEnvelope({ data: { email, expiresIn: 600 }, api: 'auth.email.code', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) {
      return send(502, errEnvelope({ code: 50201, message: `邮件发送失败：${e.message}`, rid }));
    }
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const s = getSettings();
    if (!s.registrationEnabled) return send(403, errEnvelope({ code: 40301, message: '当前已关闭新用户注册', rid }));
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(400, errEnvelope({ code: 40001, message: '请填写有效邮箱', rid }));
    if (!code) return send(400, errEnvelope({ code: 40001, message: '请填写邮箱验证码', rid }));
    if (!verifyEmailCode(email, code)) return send(400, errEnvelope({ code: 40004, message: '邮箱验证码错误或已过期', rid }));
    if (!takeSignupSlot(clientIp(req))) return send(429, errEnvelope({ code: 42901, message: '今日注册次数已达上限', rid }));
    try {
      const user = createUser({ username: body.username, password: body.password, email, emailVerified: true });
      consumeEmailCode(email);
      ledger(user.id, user.credits, '注册赠送');
      const token = signSessionToken(user.id);
      setSessionCookie(res, token);
      audit({ action: 'auth.register', target: user.username, ip: clientIp(req) });
      return send(200, okEnvelope({ data: { token, user: publicUserView(user) }, api: 'auth.register', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const ip = clientIp(req);
    const user = getUserByName(body.username);
    if (!user || !verifySecret(body.password || '', user.passwordSalt, user.passwordHash)) {
      const banned = recordFailedLogin(ip);
      audit({ action: 'auth.login.failed', target: body.username || '', ip, result: banned ? 'auto-banned' : 'invalid' });
      return send(401, errEnvelope({ code: 40101, message: '用户名或密码错误', rid }));
    }
    if (!user.enabled) return send(403, errEnvelope({ code: 40302, message: '账号已被禁用，请联系管理员', rid }));
    if (user.totpEnabled && !verifyTotp(user.totpSecret, body.totpCode)) {
      return send(401, errEnvelope({ code: 40103, message: '需要有效的 2FA 动态验证码', rid, data: { totpRequired: true } }));
    }
    clearFailedLogin(ip);
    updateUser(user.id, { lastLoginAt: Date.now() });
    const token = signSessionToken(user.id);
    setSessionCookie(res, token);
    audit({ action: 'auth.login', target: user.username, ip });
    return send(200, okEnvelope({ data: { token, user: publicUserView(getUserByName(user.username)) }, api: 'auth.login', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    res.setHeader('Set-Cookie', 'ap_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return send(200, okEnvelope({ data: { loggedOut: true }, api: 'auth.logout', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/2fa/setup' && method === 'POST') {
    const user = currentSessionUser(req);
    if (!user) return send(401, errEnvelope({ code: 40102, message: '请先登录', rid }));
    if (!verifySecret(body.password || '', user.passwordSalt, user.passwordHash)) {
      return send(401, errEnvelope({ code: 40101, message: '密码错误', rid }));
    }
    const secret = generateTotpSecret();
    updateUser(user.id, { totpSecret: secret });
    return send(200, okEnvelope({ data: { secret, uri: totpUri(secret, user.username) }, api: 'auth.2fa.setup', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/2fa/enable' && method === 'POST') {
    const user = currentSessionUser(req);
    if (!user || !user.totpSecret) return send(400, errEnvelope({ code: 40001, message: '请先获取 2FA 密钥', rid }));
    if (!verifyTotp(user.totpSecret, body.code)) return send(400, errEnvelope({ code: 40004, message: '动态验证码错误', rid }));
    updateUser(user.id, { totpEnabled: true });
    audit({ action: 'auth.2fa.enable', target: user.username, ip: clientIp(req) });
    return send(200, okEnvelope({ data: { totpEnabled: true }, api: 'auth.2fa.enable', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/2fa/disable' && method === 'POST') {
    const user = currentSessionUser(req);
    if (!user) return send(401, errEnvelope({ code: 40102, message: '请先登录', rid }));
    if (!verifyTotp(user.totpSecret, body.code) && !verifySecret(body.password || '', user.passwordSalt, user.passwordHash)) {
      return send(400, errEnvelope({ code: 40004, message: '动态验证码或密码错误', rid }));
    }
    updateUser(user.id, { totpEnabled: false, totpSecret: '' });
    audit({ action: 'auth.2fa.disable', target: user.username, ip: clientIp(req) });
    return send(200, okEnvelope({ data: { totpEnabled: false }, api: 'auth.2fa.disable', version: '1.0', elapsedMs: 0, rid }));
  }

  return send(404, errEnvelope({ code: 40401, message: '认证接口不存在', rid }));
}
