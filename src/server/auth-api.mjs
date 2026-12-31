/** 用户注册 / 邮箱验证码 / 登录 / 2FA / 会话：/api/auth/* */
import { sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, clientIp } from '../http.mjs';
import { signSessionToken, currentSessionUser, sessionTokenFromReq } from '../auth.mjs';
import { sessionCreate, sessionRevoke } from '../redis-aux.mjs';
import {
  getUserByName, getUserByEmail, getUserById, createUser, verifySecret, updateUser, takeSignupSlot, getSettings, publicUserView,
  ensureInviteCode, findUserByInviteCode, roundCredits, isIpBanned, ensurePlanReset, shanghaiMonthStart,
} from '../store.mjs';
import { checkEmailSendRules, saveEmailCode, verifyEmailCode, consumeEmailCode, recordEmailSend } from '../otp-store.mjs';
import { smtpConfig, sendMail, makeVerifyCode } from '../mailer.mjs';
import { registerCodeMail, resetPasswordMail } from '../email-templates.mjs';
import { audit, recordFailedLogin, clearFailedLogin, generateTotpSecret, totpUri, verifyTotp } from '../audit.mjs';
import { ledger } from '../billing.mjs';
import { publicApiList } from '../registry/index.mjs';
import { getUptimeMs } from '../uptime.mjs';
import { activeDiscounts, bestDiscount, priceBreakdown } from '../pricing.mjs';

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
        apiCosts: s.apiCosts || {},
        platformCosts: s.platformCosts || {},
        webhookCostPerDelivery: s.webhookCostPerDelivery,
        qqGroups: Array.isArray(s.qqGroups) ? s.qqGroups : [],
        checkinEnabled: Boolean(s.checkinEnabled),
        checkinMin: s.checkinMin,
        checkinMax: s.checkinMax,
        inviteRewardInviter: s.inviteRewardInviter,
        inviteRewardInvitee: s.inviteRewardInvitee,
        announcement: s.announcement || '',
        announcements: Array.isArray(s.announcements) && s.announcements.length
          ? s.announcements
          : (s.announcement ? [{ id: 'legacy', title: '站点公告', content: s.announcement, createdAt: 0 }] : []),
        smtpConfigured: smtpConfig().enabled,
        apis: publicApiList(),
        uptimeSeconds: Math.floor(getUptimeMs() / 1000),
        pricing: {
          cacheCostFactor: s.cacheCostFactor ?? 0.05,
          proxyEnabled: s.proxyEnabled !== false,
          proxyCreditPerMB: s.proxyCreditPerMB ?? 1,
          directCreditPerMB: s.directCreditPerMB ?? 0.1,
          proxyMaxMB: s.proxyMaxMB ?? 500,
          discounts: activeDiscounts(s),
          apiPrices: Object.fromEntries(publicApiList().map((a) => [a.id, priceBreakdown(s, null, a.id)])),
        },
      },
      api: 'auth.public', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const user = await currentSessionUser(req);
    if (user) ensureInviteCode(user);
    return send(200, okEnvelope({ data: { user: user ? publicUserView(user) : null }, api: 'auth.me', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/email/code' && method === 'POST') {
    const s = getSettings();
    if (!s.registrationEnabled) return send(403, errEnvelope({ code: 40301, message: '当前已关闭新用户注册', rid }));
    const cfg = smtpConfig();
    if (!cfg.enabled) return send(503, errEnvelope({ code: 50301, message: '邮件服务未配置：请在 .env 填写 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM（示例见 .env.example）', rid }));
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(400, errEnvelope({ code: 40001, message: '邮箱格式不正确', rid }));
    if (getUserByEmail(email)) return send(409, errEnvelope({ code: 40901, message: '该邮箱已注册，请直接登录或使用找回密码', rid }));
    // 发送节流：同邮箱冷却 60s / 同邮箱每小时上限 / 同 IP 每小时上限（Redis 或本地数据库表）
    const rule = await checkEmailSendRules(email, clientIp(req));
    if (!rule.allowed) return send(429, errEnvelope({ code: rule.code, message: rule.message, rid }));
    const ttlMinutes = Math.max(1, Math.floor(Number(s.emailCodeTtlMinutes) || 10));
    const maxAttempts = Math.max(1, Number(s.emailCodeMaxAttempts) || 3);
    const code = makeVerifyCode();
    await saveEmailCode(email, code, ttlMinutes * 60_000, 'register');
    try {
      const mail = registerCodeMail({ code, ttlMinutes, maxAttempts });
      await sendMail(email, mail.subject, mail.text, { html: mail.html });
      await recordEmailSend(email, clientIp(req));
      audit({ action: 'email.code.send', target: email, ip: clientIp(req) });
      return send(200, okEnvelope({ data: { email, expiresIn: ttlMinutes * 60 }, api: 'auth.email.code', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) {
      return send(502, errEnvelope({ code: 50201, message: `邮件发送失败：${e.message}`, rid }));
    }
  }

  if (path === '/api/auth/password/forgot' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(400, errEnvelope({ code: 40001, message: '邮箱格式不正确', rid }));
    const target = getUserByEmail(email);
    if (!target) return send(404, errEnvelope({ code: 40401, message: '该邮箱未注册，请核对邮箱或先注册', rid }));
    if (!target.enabled) return send(403, errEnvelope({ code: 40302, message: '账号已被禁用，请联系管理员', rid }));
    const cfg = smtpConfig();
    if (!cfg.enabled) return send(503, errEnvelope({ code: 50301, message: '邮件服务未配置，暂时无法找回密码，请联系管理员', rid }));
    const rule = await checkEmailSendRules(email, clientIp(req));
    if (!rule.allowed) return send(429, errEnvelope({ code: rule.code, message: rule.message, rid }));
    const s = getSettings();
    const ttlMinutes = Math.max(1, Math.floor(Number(s.emailCodeTtlMinutes) || 10));
    const maxAttempts = Math.max(1, Number(s.emailCodeMaxAttempts) || 3);
    const code = makeVerifyCode();
    await saveEmailCode(email, code, ttlMinutes * 60_000, 'reset');
    try {
      const mail = resetPasswordMail({ code, ttlMinutes, maxAttempts });
      await sendMail(email, mail.subject, mail.text, { html: mail.html });
      await recordEmailSend(email, clientIp(req));
      audit({ action: 'email.code.reset', target: email, ip: clientIp(req) });
      return send(200, okEnvelope({ data: { email, expiresIn: ttlMinutes * 60 }, api: 'auth.password.forgot', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) {
      return send(502, errEnvelope({ code: 50201, message: `邮件发送失败：${e.message}`, rid }));
    }
  }

  if (path === '/api/auth/password/reset' && method === 'POST') {
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(400, errEnvelope({ code: 40001, message: '请填写有效邮箱', rid }));
    if (!code) return send(400, errEnvelope({ code: 40001, message: '请填写邮箱验证码', rid }));
    if (password.length < 6) return send(400, errEnvelope({ code: 40001, message: '密码至少 6 位', rid }));
    if (password.length > 128) return send(400, errEnvelope({ code: 40001, message: '密码长度不能超过 128 位', rid }));
    const target = getUserByEmail(email);
    if (!target) return send(404, errEnvelope({ code: 40401, message: '该邮箱未注册，请核对邮箱', rid }));
    if (!target.enabled) return send(403, errEnvelope({ code: 40302, message: '账号已被禁用，请联系管理员', rid }));
    if (!(await verifyEmailCode(email, code, 'reset'))) {
      audit({ action: 'auth.password.reset.failed', target: email, ip: clientIp(req), result: 'bad-code' });
      return send(400, errEnvelope({ code: 40004, message: '邮箱验证码错误或已过期（连续输错将失效，请重新获取）', rid }));
    }
    try {
      // 更新密码并写入 passwordChangedAt：旧会话立即失效，必须用新密码重新登录
      updateUser(target.id, { password, passwordChangedAt: Date.now() });
      await consumeEmailCode(email, 'reset');
      clearFailedLogin(clientIp(req));
      audit({ action: 'auth.password.reset', target: target.username, ip: clientIp(req) });
      return send(200, okEnvelope({
        data: { ok: true, username: target.username },
        api: 'auth.password.reset', version: '1.0', elapsedMs: 0, rid,
      }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }

  if (path === '/api/auth/register' && method === 'POST') {
    const s = getSettings();
    if (!s.registrationEnabled) return send(403, errEnvelope({ code: 40301, message: '当前已关闭新用户注册', rid }));
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(400, errEnvelope({ code: 40001, message: '请填写有效邮箱', rid }));
    if (getUserByEmail(email)) return send(409, errEnvelope({ code: 40901, message: '该邮箱已注册，请直接登录或使用找回密码', rid }));
    if (!code) return send(400, errEnvelope({ code: 40001, message: '请填写邮箱验证码', rid }));
    if (!(await verifyEmailCode(email, code, 'register'))) return send(400, errEnvelope({ code: 40004, message: '邮箱验证码错误或已过期（连续输错将失效，请重新获取）', rid }));
    if (!takeSignupSlot(clientIp(req))) return send(429, errEnvelope({ code: 42901, message: '今日注册次数已达上限', rid }));

    // 邀请码：可选；填写后邀请人获得奖励，新用户额外获得奖励（均可由管理员配置）
    const inviteInput = String(body.inviteCode || body.invite || '').trim();
    let inviter = null;
    if (inviteInput) {
      inviter = findUserByInviteCode(inviteInput);
      if (!inviter) return send(400, errEnvelope({ code: 40006, message: '邀请码无效，请核对后重试', rid }));
    }

    try {
      const user = createUser({
        username: body.username, password: body.password, email, emailVerified: true,
        invitedBy: inviter ? inviter.id : '',
      });
      await consumeEmailCode(email, 'register');
      // 新用户初始积分重置为 0 后按「注册赠送」入账，避免与 createUser 默认值重复叠加
      const baseCredits = roundCredits(Math.max(0, Number(s.defaultCredits) || 0));
      updateUser(user.id, { credits: 0, creditLots: [], freePlanGranted: true });
      // 首月注册赠送已覆盖时，免费套餐从次月 1 日重置；赠送为 0 时立即发放免费套餐积分
      if (baseCredits <= 0) ensurePlanReset(getUserById(user.id));
      else updateUser(user.id, { plan: { ...(getUserById(user.id).plan || {}), nextResetAt: shanghaiMonthStart(Date.now(), 1) } });
      ledger(user.id, baseCredits, '注册赠送');
      let inviteExtra = 0;
      if (inviter) {
        const rewardInviter = roundCredits(Math.max(0, Number(s.inviteRewardInviter) || 0));
        const rewardInvitee = roundCredits(Math.max(0, Number(s.inviteRewardInvitee) || 0));
        inviteExtra = rewardInvitee;
        if (rewardInvitee > 0) ledger(user.id, rewardInvitee, '邀请注册奖励', inviter.username);
        if (rewardInviter > 0) ledger(inviter.id, rewardInviter, `邀请好友注册：${user.username}`, user.username);
        updateUser(inviter.id, { invitedCount: (Number(inviter.invitedCount) || 0) + 1 });
      }
      const token = signSessionToken(user.id);
      setSessionCookie(res, token);
      await sessionCreate(token, user.id);
      audit({ action: 'auth.register', target: user.username, ip: clientIp(req), ref: inviter ? inviter.username : '' });
      const fresh = getUserById(user.id);
      return send(200, okEnvelope({
        data: {
          token,
          user: publicUserView(fresh),
          rewards: { base: baseCredits, inviteExtra, total: fresh.credits, invitedBy: inviter ? inviter.username : '' },
        },
        api: 'auth.register', version: '1.0', elapsedMs: 0, rid,
      }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const ip = clientIp(req);
    if (isIpBanned(ip)) return send(403, errEnvelope({ code: 40300, message: '来源 IP 已被临时封禁，请稍后再试或联系管理员解除', rid }));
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
    ensureInviteCode(user);
    updateUser(user.id, { lastLoginAt: Date.now() });
    const token = signSessionToken(user.id);
    setSessionCookie(res, token);
    await sessionCreate(token, user.id);
    audit({ action: 'auth.login', target: user.username, ip });
    return send(200, okEnvelope({ data: { token, user: publicUserView(getUserByName(user.username)) }, api: 'auth.login', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    await sessionRevoke(sessionTokenFromReq(req));
    res.setHeader('Set-Cookie', 'ap_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
    return send(200, okEnvelope({ data: { loggedOut: true }, api: 'auth.logout', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/2fa/setup' && method === 'POST') {
    const user = await currentSessionUser(req);
    if (!user) return send(401, errEnvelope({ code: 40102, message: '请先登录', rid }));
    if (!verifySecret(body.password || '', user.passwordSalt, user.passwordHash)) {
      return send(401, errEnvelope({ code: 40101, message: '密码错误', rid }));
    }
    const secret = generateTotpSecret();
    updateUser(user.id, { totpSecret: secret });
    return send(200, okEnvelope({ data: { secret, uri: totpUri(secret, user.username) }, api: 'auth.2fa.setup', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/2fa/enable' && method === 'POST') {
    const user = await currentSessionUser(req);
    if (!user || !user.totpSecret) return send(400, errEnvelope({ code: 40001, message: '请先获取 2FA 密钥', rid }));
    if (!verifyTotp(user.totpSecret, body.code)) return send(400, errEnvelope({ code: 40004, message: '动态验证码错误', rid }));
    updateUser(user.id, { totpEnabled: true });
    audit({ action: 'auth.2fa.enable', target: user.username, ip: clientIp(req) });
    return send(200, okEnvelope({ data: { totpEnabled: true }, api: 'auth.2fa.enable', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/auth/2fa/disable' && method === 'POST') {
    const user = await currentSessionUser(req);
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
