import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';
import { effectiveCost, minApiCost, apiCost } from '../src/store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-growth-'));
let child;
let adminToken;
let smtpServer;
let smtpPort;
let serverErr = '';
const smtpMails = [];

function mailParts(raw = smtpMails[smtpMails.length - 1] || '') {
  const blank = raw.indexOf('\r\n\r\n');
  const head = blank >= 0 ? raw.slice(0, blank) : '';
  const body = blank >= 0 ? raw.slice(blank + 4) : raw;
  const b = /boundary="?([^"\r\n;]+)"?/i.exec(head);
  const decode = (s) => Buffer.from(String(s).replace(/\r\n/g, '').trim(), 'base64').toString('utf8');
  if (b) {
    let text = '';
    let html = '';
    for (const p of body.split(`--${b[1]}`)) {
      const i = p.indexOf('\r\n\r\n');
      if (i < 0) continue;
      const content = decode(p.slice(i + 4));
      if (/Content-Type:\s*text\/plain/i.test(p)) text = content;
      else if (/Content-Type:\s*text\/html/i.test(p)) html = content;
    }
    return { text, html, raw };
  }
  return { text: decode(body), html: '', raw };
}

function lastMailCode() {
  const { text, html } = mailParts();
  const m = /验证码为：(\d{6})/.exec(text) || /验证码[^\d]{0,30}(\d{6})/.exec(html);
  return m ? m[1] : '';
}

async function req(p, { method = 'GET', token = '', key = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers['X-API-Key'] = key;
  const res = await fetch(`${BASE}${p}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, headers: res.headers };
}

test.before(async () => {
  smtpServer = net.createServer((socket) => {
    socket.write('220 mock ESMTP\r\n');
    let buf = '';
    let inData = false;
    let dataBuf = '';
    let loginStep = 0;
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (inData) {
          if (line === '.') { inData = false; smtpMails.push(dataBuf); dataBuf = ''; socket.write('250 queued\r\n'); }
          else dataBuf += line + '\r\n';
          continue;
        }
        if (loginStep === 1) { loginStep = 2; socket.write('334 UGFzc3dvcmQ6\r\n'); continue; }
        if (loginStep === 2) { loginStep = 0; socket.write('235 ok\r\n'); continue; }
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) socket.write('250-mock\r\n250-SIZE 1048576\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd.startsWith('STARTTLS')) socket.write('454 TLS not available\r\n');
        else if (cmd.startsWith('AUTH LOGIN')) { loginStep = 1; socket.write('334 VXNlcm5hbWU6\r\n'); }
        else if (cmd.startsWith('AUTH')) socket.write('235 ok\r\n');
        else if (cmd.startsWith('MAIL FROM') || cmd.startsWith('RCPT TO')) socket.write('250 ok\r\n');
        else if (cmd === 'DATA') { inData = true; socket.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { socket.write('221 bye\r\n'); socket.end(); }
        else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((r) => smtpServer.listen(0, '127.0.0.1', r));
  smtpPort = smtpServer.address().port;

  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env, OTP_REDIS_ENABLED: 'false',
      API_PLATFORM_HOST: '127.0.0.1',
      API_PLATFORM_PORT: String(PORT),
      API_PLATFORM_DATA_DIR: TMP,
      API_PLATFORM_ADMIN_PASSWORD: 'test123456',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtpPort),
      SMTP_SECURE: 'false',
      SMTP_USER: 'tester',
      SMTP_PASS: 'secret',
      SMTP_FROM: 'noreply@parseflow.test',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', (d) => { serverErr += d.toString(); });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } });
  adminToken = login.json.data.token;
});

test.after(() => {
  if (serverErr) console.error('[server stderr]\n' + serverErr.slice(-4000));
  child?.kill('SIGTERM');
  smtpServer?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('按平台积分计算（独立定价优先，留空回退接口价）', () => {
  const s = { creditCostPerCall: 1, apiCosts: { 'media.parse': 2 }, platformCosts: { '抖音': 5, '快手': 0 } };
  assert.equal(apiCost(s, 'media.parse'), 2);
  assert.equal(effectiveCost(s, 'media.parse', { platformName: '抖音' }), 5);
  assert.equal(effectiveCost(s, 'media.parse', { platformName: '快手' }), 0);
  assert.equal(effectiveCost(s, 'media.parse', { platformName: '哔哩哔哩' }), 2);
  assert.equal(effectiveCost(s, 'media.batch', { platformName: '抖音' }), 1); // 非解析接口不受平台价影响
  assert.equal(minApiCost(s, 'media.parse'), 0);
});

test('用户独立邀请码与注册双方奖励（可配置）', async () => {
  // 管理员调整奖励参数：邀请人 300 / 被邀请人 700 / 注册赠送 100
  const saved = await req('/admin/api/settings', {
    method: 'POST', token: adminToken,
    body: { inviteRewardInviter: 300, inviteRewardInvitee: 700, defaultCredits: 100 },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.data.inviteRewardInviter, 300);
  assert.equal(saved.json.data.inviteRewardInvitee, 700);

  // 注册 alice（不带邀请码）
  const c1 = await req('/api/auth/email/code', { method: 'POST', body: { email: 'alice@test.com' } });
  assert.equal(c1.status, 200);
  const regA = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'alice', password: 'secret123', email: 'alice@test.com', code: lastMailCode() },
  });
  assert.equal(regA.status, 200);
  assert.match(regA.json.data.user.inviteCode, /^PFU-[A-Z2-9]{6}$/);
  assert.equal(regA.json.data.user.credits, 100);
  const aliceToken = regA.json.data.token;
  const aliceCode = regA.json.data.user.inviteCode;

  // 注册 bob（填 alice 邀请码）
  const c2 = await req('/api/auth/email/code', { method: 'POST', body: { email: 'bob@test.com' } });
  assert.equal(c2.status, 200);
  const regB = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'bob', password: 'secret123', email: 'bob@test.com', code: lastMailCode(), inviteCode: aliceCode },
  });
  assert.equal(regB.status, 200);
  assert.equal(regB.json.data.rewards.base, 100);
  assert.equal(regB.json.data.rewards.inviteExtra, 700);
  assert.equal(regB.json.data.rewards.total, 800);
  assert.equal(regB.json.data.user.credits, 800);

  // 邀请人获得 300，邀请统计 +1
  const meA = await req('/api/auth/me', { token: aliceToken });
  assert.equal(meA.json.data.user.credits, 400);
  assert.equal(meA.json.data.user.invitedCount, 1);
  const billA = await req('/api/user/billing', { token: aliceToken });
  assert.equal(billA.json.data.invite.code, aliceCode);
  assert.equal(billA.json.data.invite.invitedCount, 1);
  assert.equal(billA.json.data.invite.rewardInviter, 300);
  assert.equal(billA.json.data.invite.rewardInvitee, 700);

  // 无效邀请码：拒绝且不消耗邮箱验证码
  const c3 = await req('/api/auth/email/code', { method: 'POST', body: { email: 'carl@test.com' } });
  assert.equal(c3.status, 200);
  const regC = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'carl', password: 'secret123', email: 'carl@test.com', code: lastMailCode(), inviteCode: 'PFU-NOPE99' },
  });
  assert.equal(regC.status, 400);
  assert.equal(regC.json.code, 40006);
});

test('每日签到：算术验证、随机积分区间与每日一次', async () => {
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'secret123' } });
  const token = login.json.data.token;
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { checkinEnabled: true, checkinMin: 120, checkinMax: 130 } });

  const st0 = await req('/api/user/checkin', { token });
  assert.equal(st0.status, 200);
  assert.equal(st0.json.data.checkedToday, false);
  assert.equal(st0.json.data.min, 120);
  assert.equal(st0.json.data.max, 130);

  // 未完成算术验证 / 答案错误
  const bad1 = await req('/api/user/checkin', { method: 'POST', token, body: {} });
  assert.equal(bad1.status, 400);
  const bad2 = await req('/api/user/checkin', { method: 'POST', token, body: { captcha: { a: 7, b: 5, op: '+', answer: 13 } } });
  assert.equal(bad2.status, 400);
  assert.equal(bad2.json.code, 40004);
  const bad3 = await req('/api/user/checkin', { method: 'POST', token, body: { captcha: { a: 2, b: 9, op: '-', answer: -7 } } });
  assert.equal(bad3.status, 400);

  const before = (await req('/api/auth/me', { token })).json.data.user.credits;
  const ok = await req('/api/user/checkin', { method: 'POST', token, body: { captcha: { a: 7, b: 5, op: '-', answer: 2 } } });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.data.amount >= 120 && ok.json.data.amount <= 130);
  assert.equal(ok.json.data.balance, Math.round((before + ok.json.data.amount) * 10000) / 10000);
  assert.equal(ok.json.data.checkin.checkedToday, true);
  assert.equal(ok.json.data.checkin.days, 1);

  const again = await req('/api/user/checkin', { method: 'POST', token, body: { captcha: { a: 3, b: 4, op: '+', answer: 7 } } });
  assert.equal(again.status, 409);

  const bill = await req('/api/user/billing', { token });
  assert.ok(bill.json.data.ledger.some((l) => l.reason === '每日签到' && l.delta === ok.json.data.amount));
});

test('管理后台：兑换码生成/兑换/启停/删除、套餐保存、数据导出', async () => {
  const created = await req('/admin/api/invites', { method: 'POST', token: adminToken, body: { credits: 250, maxUses: 1, count: 3, note: '活动赠送' } });
  assert.equal(created.status, 200);
  assert.equal(created.json.data.invites.length, 3);
  const code = created.json.data.invites[0].code;
  assert.match(code, /^PF-/);

  const list = await req('/admin/api/invites', { token: adminToken });
  assert.ok(list.json.data.invites.length >= 3);

  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'secret123' } });
  const token = login.json.data.token;
  const before = (await req('/api/auth/me', { token })).json.data.user.credits;
  const redeem = await req('/api/user/redeem', { method: 'POST', token, body: { code } });
  assert.equal(redeem.status, 200);
  const after = (await req('/api/auth/me', { token })).json.data.user.credits;
  assert.equal(after, Math.round((before + 250) * 10000) / 10000);

  const toggled = await req(`/admin/api/invites/${code}/toggle`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(toggled.status, 200);
  assert.equal(toggled.json.data.invite.enabled, false);
  const deleted = await req(`/admin/api/invites/${code}`, { method: 'DELETE', token: adminToken });
  assert.equal(deleted.status, 200);

  const plan = await req('/admin/api/plans', { method: 'POST', token: adminToken, body: { id: 'starter', name: '入门套餐', credits: 6000, price: 18.8, validityDays: 30, enabled: true } });
  assert.equal(plan.status, 200);
  assert.equal(plan.json.data.plans.find((p) => p.id === 'starter').credits, 6000);

  const csvRes = await fetch(`${BASE}/admin/api/export?type=users`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get('content-type'), /text\/csv/);
  const csv = await csvRes.text();
  assert.match(csv, /alice/);
  assert.match(csv, /inviteCode/);

  const logsCsv = await fetch(`${BASE}/admin/api/export?type=logs`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(logsCsv.status, 200);
});

test('网站公告与调用排行榜（公开接口）', async () => {
  const save = await req('/admin/api/settings', {
    method: 'POST', token: adminToken,
    body: {
      announcements: [
        { id: 'a1', title: '旧公告', content: '内容 A', createdAt: 1000 },
        { id: 'a2', title: '新公告', content: '内容 B\n第二行', createdAt: 2000 },
      ],
    },
  });
  assert.equal(save.status, 200);
  assert.equal(save.json.data.announcements.length, 2);
  const pub = await req('/api/auth/public');
  assert.equal(pub.json.data.announcements.length, 2);
  assert.equal(pub.json.data.announcements[0].id, 'a2');
  assert.equal(pub.json.data.announcements[0].title, '新公告');

  for (const range of ['today', 'week', 'month', 'year']) {
    const r = await req(`/api/rankings?range=${range}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.data.range, range);
    assert.equal(typeof r.json.data.totals.calls, 'number');
    assert.equal(typeof r.json.data.allTime.calls, 'number');
    assert.ok(Array.isArray(r.json.data.series) && r.json.data.series.length > 0);
    assert.ok(Array.isArray(r.json.data.platforms));
    assert.ok(Array.isArray(r.json.data.apis));
    assert.ok(Array.isArray(r.json.data.users));
  }
  // 制造一次开放接口调用（参数缺失仍会记录调用日志），确保排行榜有数据可统计
  const alice = await req('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'secret123' } });
  const keyRes = await req('/api/user/keys', { method: 'POST', token: alice.json.data.token, body: { name: 'rank-key' } });
  const badCall = await req('/api/v1/media/parse', { method: 'POST', key: keyRes.json.data.secret, body: {} });
  assert.equal(badCall.status, 400);
  const week = await req('/api/rankings?range=week');
  assert.ok(week.json.data.totals.calls >= 1);
  assert.ok(week.json.data.apis.some((a) => a.name === '媒体解析' || a.path === '/api/v1/media/parse'));
  assert.ok(week.json.data.users.some((u) => u.username === 'alice'));
  assert.ok(week.json.data.allTime.calls >= week.json.data.totals.calls);
  assert.equal(week.json.data.allTime.calls, (await req('/api/rankings?range=today')).json.data.allTime.calls);

  const bad = await req('/api/rankings?range=decade');
  assert.equal(bad.status, 400);
});

test('邮箱验证码安全：冷却、每小时限额、连续输错 3 次作废、一码一用', async () => {
  // 1) 同邮箱 60 秒冷却
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { emailCooldownSeconds: 60, emailHourlyLimit: 50, ipEmailHourlyLimit: 500, emailCodeMaxAttempts: 3 } });
  const first = await req('/api/auth/email/code', { method: 'POST', body: { email: 'cool@test.com' } });
  assert.equal(first.status, 200);
  const again = await req('/api/auth/email/code', { method: 'POST', body: { email: 'cool@test.com' } });
  assert.equal(again.status, 429);
  assert.equal(again.json.code, 42901);

  // 2) 同邮箱每小时上限（关闭冷却，上限 2 次）
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { emailCooldownSeconds: 0, emailHourlyLimit: 2, ipEmailHourlyLimit: 500 } });
  assert.equal((await req('/api/auth/email/code', { method: 'POST', body: { email: 'limit@test.com' } })).status, 200);
  assert.equal((await req('/api/auth/email/code', { method: 'POST', body: { email: 'limit@test.com' } })).status, 200);
  const third = await req('/api/auth/email/code', { method: 'POST', body: { email: 'limit@test.com' } });
  assert.equal(third.status, 429);
  assert.equal(third.json.code, 42902);

  // 3) 同 IP 每小时上限（当前 IP 已累计发码，上限 1 次应被拦截）
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { emailHourlyLimit: 50, ipEmailHourlyLimit: 1 } });
  const ipLimited = await req('/api/auth/email/code', { method: 'POST', body: { email: 'newip@test.com' } });
  assert.equal(ipLimited.status, 429);
  assert.equal(ipLimited.json.code, 42903);

  // 4) 连续输错 3 次作废（需先放开限额）
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { emailCooldownSeconds: 0, emailHourlyLimit: 100, ipEmailHourlyLimit: 1000, emailCodeMaxAttempts: 3 } });
  const otpSend = await req('/api/auth/email/code', { method: 'POST', body: { email: 'otp@test.com' } });
  assert.equal(otpSend.status, 200);
  const goodCode = lastMailCode();
  for (let i = 0; i < 3; i++) {
    const wrong = await req('/api/auth/register', { method: 'POST', body: { username: `otpuser${i}`, password: 'secret123', email: 'otp@test.com', code: '000000' === goodCode ? '111111' : '000000' } });
    assert.equal(wrong.status, 400);
  }
  // 第 3 次输错后验证码已作废，即使填正确验证码也无法注册
  const afterLocked = await req('/api/auth/register', { method: 'POST', body: { username: 'otpuser9', password: 'secret123', email: 'otp@test.com', code: goodCode } });
  assert.equal(afterLocked.status, 400);

  // 5) 一码一用：成功注册后同一验证码不可复用
  const onceSend = await req('/api/auth/email/code', { method: 'POST', body: { email: 'once@test.com' } });
  assert.equal(onceSend.status, 200);
  const onceCode = lastMailCode();
  const reg = await req('/api/auth/register', { method: 'POST', body: { username: 'dave', password: 'secret123', email: 'once@test.com', code: onceCode } });
  assert.equal(reg.status, 200);
  const replay = await req('/api/auth/register', { method: 'POST', body: { username: 'dave2', password: 'secret123', email: 'once@test.com', code: onceCode } });
  assert.equal(replay.status, 409);
  assert.equal(replay.json.code, 40901);

  // 6) SMTP 测试接口
  const testMail = await req('/admin/api/system/test-mail', { method: 'POST', token: adminToken, body: { to: 'qa@test.com' } });
  assert.equal(testMail.status, 200);
  assert.equal(testMail.json.data.sent, true);
  const sys = await req('/admin/api/system', { token: adminToken });
  assert.equal(sys.json.data.smtp.configured, true);
});

test('邮箱唯一：同一邮箱（忽略大小写与空格）只能注册一个账号', async () => {
  // alice@test.com 已在前面注册
  const dupCode = await req('/api/auth/email/code', { method: 'POST', body: { email: 'ALICE@test.com' } });
  assert.equal(dupCode.status, 409);
  assert.equal(dupCode.json.code, 40901);
  const dupReg = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'alice2', password: 'secret123', email: 'alice@test.com', code: '123456' },
  });
  assert.equal(dupReg.status, 409);
  assert.equal(dupReg.json.code, 40901);

  const okCode = await req('/api/auth/email/code', { method: 'POST', body: { email: 'unique@test.com' } });
  assert.equal(okCode.status, 200);
  const reg = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'uniqueuser', password: 'secret123', email: 'unique@test.com', code: lastMailCode() },
  });
  assert.equal(reg.status, 200);
  const again = await req('/api/auth/email/code', { method: 'POST', body: { email: ' Unique@Test.com ' } });
  assert.equal(again.status, 409);
  assert.equal(again.json.code, 40901);
  // 注册邮件已美化为 multipart/alternative（纯文本 + HTML）
  const mail = mailParts();
  assert.match(mail.raw, /Content-Type: multipart\/alternative/i);
  assert.match(mail.html, /<!DOCTYPE html>/i);
  assert.match(mail.html, /ParseFlow/);
  assert.match(mail.text, /验证码为：\d{6}/);
});

test('找回密码：邮箱验证码重置密码、旧会话失效、验证码一次有效', async () => {
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { emailCooldownSeconds: 0, emailHourlyLimit: 100, ipEmailHourlyLimit: 1000, emailCodeMaxAttempts: 3 } });
  // 准备独立账号
  const codeSend = await req('/api/auth/email/code', { method: 'POST', body: { email: 'pwreset@test.com' } });
  assert.equal(codeSend.status, 200);
  const reg = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'pwresetuser', password: 'oldpass123', email: 'pwreset@test.com', code: lastMailCode() },
  });
  assert.equal(reg.status, 200);
  const oldToken = reg.json.data.token;

  // 未注册邮箱不发送
  const missing = await req('/api/auth/password/forgot', { method: 'POST', body: { email: 'nobody@test.com' } });
  assert.equal(missing.status, 404);

  const forgot = await req('/api/auth/password/forgot', { method: 'POST', body: { email: 'pwreset@test.com' } });
  assert.equal(forgot.status, 200);
  const resetMail = mailParts();
  assert.match(resetMail.raw, /Content-Type: multipart\/alternative/i);
  assert.match(resetMail.html, /重置密码验证码/);
  assert.match(resetMail.html, /<!DOCTYPE html>/i);
  const resetCode = lastMailCode();
  assert.match(resetCode, /^\d{6}$/);

  // 错误验证码
  const bad = await req('/api/auth/password/reset', { method: 'POST', body: { email: 'pwreset@test.com', code: resetCode === '000000' ? '111111' : '000000', password: 'newpass456' } });
  assert.equal(bad.status, 400);
  // 弱密码
  const weak = await req('/api/auth/password/reset', { method: 'POST', body: { email: 'pwreset@test.com', code: resetCode, password: '123' } });
  assert.equal(weak.status, 400);
  // 正确重置
  const done = await req('/api/auth/password/reset', { method: 'POST', body: { email: 'PWReset@test.com', code: resetCode, password: 'newpass456' } });
  assert.equal(done.status, 200);
  assert.equal(done.json.data.username, 'pwresetuser');

  // 旧会话立即失效
  const meOld = await req('/api/auth/me', { token: oldToken });
  assert.equal(meOld.status, 200);
  assert.equal(meOld.json.data.user, null);
  // 旧密码不可登录，新密码可登录
  assert.equal((await req('/api/auth/login', { method: 'POST', body: { username: 'pwresetuser', password: 'oldpass123' } })).status, 401);
  assert.equal((await req('/api/auth/login', { method: 'POST', body: { username: 'pwresetuser', password: 'newpass456' } })).status, 200);
  // 验证码不可复用
  const replay = await req('/api/auth/password/reset', { method: 'POST', body: { email: 'pwreset@test.com', code: resetCode, password: 'another789' } });
  assert.equal(replay.status, 400);
});

test('高级兑换码：单次 / 总量 / 每用户 / 随机 / 套餐 / 阶梯 / 限时 / 定向 / 明细导出', async () => {
  const alice = (await req('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'secret123' } })).json.data.token;
  const bob = (await req('/api/auth/login', { method: 'POST', body: { username: 'bob', password: 'secret123' } })).json.data.token;
  const create = async (body) => {
    const r = await req('/admin/api/invites', { method: 'POST', token: adminToken, body: { credits: 10, count: 1, ...body } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data.invite.code;
  };
  const redeem = (token, code) => req('/api/user/redeem', { method: 'POST', token, body: { code } });
  const creditsOf = async (token) => (await req('/api/auth/me', { token })).json.data.user.credits;

  // 1) 单次使用
  const cSingle = await create({ credits: 111, maxUses: 1, perUserLimit: 1 });
  assert.equal((await redeem(alice, cSingle)).status, 200);
  const singleAgain = await redeem(bob, cSingle);
  assert.equal(singleAgain.status, 400);

  // 2) 总量多次（允许同一用户重复）
  const cTotal = await create({ credits: 5, maxUses: 2, perUserLimit: 0 });
  assert.equal((await redeem(alice, cTotal)).status, 200);
  assert.equal((await redeem(alice, cTotal)).status, 200);
  assert.equal((await redeem(bob, cTotal)).status, 400);

  // 3) 每用户限次
  const cPer = await create({ credits: 7, maxUses: 0, perUserLimit: 2 });
  assert.equal((await redeem(alice, cPer)).status, 200);
  assert.equal((await redeem(alice, cPer)).status, 200);
  assert.equal((await redeem(alice, cPer)).status, 400);
  assert.equal((await redeem(bob, cPer)).status, 200);

  // 4) 随机礼包
  const cRand = await create({ rewardType: 'random', creditsMin: 100, creditsMax: 120, maxUses: 5, perUserLimit: 5 });
  const beforeRand = await creditsOf(alice);
  const rand = await redeem(alice, cRand);
  assert.equal(rand.status, 200);
  assert.ok(rand.json.data.credits >= 100 && rand.json.data.credits <= 120);
  assert.equal(rand.json.data.rewardType, 'random');
  assert.equal(await creditsOf(alice), Math.round((beforeRand + rand.json.data.credits) * 10000) / 10000);

  // 5) 套餐兑换（积分 + 有效期）
  const cPack = await create({ rewardType: 'package', credits: 500, packageDays: 30, maxUses: 5, perUserLimit: 5 });
  const beforePack = await creditsOf(alice);
  const pack = await redeem(alice, cPack);
  assert.equal(pack.status, 200);
  assert.equal(pack.json.data.credits, 500);
  assert.equal(pack.json.data.packageDays, 30);
  assert.ok(pack.json.data.expireAt > Date.now());
  assert.equal(await creditsOf(alice), Math.round((beforePack + 500) * 10000) / 10000);
  const meAfter = (await req('/api/auth/me', { token: alice })).json.data.user;
  assert.ok(meAfter.creditsExpireAt >= pack.json.data.expireAt - 1000);

  // 6) 阶梯奖励（第 1/2/3 次分别 100/200/300，第 4 次拒绝）
  const cTier = await create({ rewardType: 'tiered', tiers: [{ credits: 100 }, { credits: 200 }, { credits: 300 }], maxUses: 0, perUserLimit: 3 });
  assert.equal((await redeem(bob, cTier)).json.data.credits, 100);
  assert.equal((await redeem(bob, cTier)).json.data.credits, 200);
  assert.equal((await redeem(bob, cTier)).json.data.credits, 300);
  assert.equal((await redeem(bob, cTier)).status, 400);

  // 7) 限时活动：未开始 / 已过期 / 有效期内
  const cFuture = await create({ credits: 5, startsAt: Date.now() + 3600_000, maxUses: 2, perUserLimit: 0 });
  assert.equal((await redeem(alice, cFuture)).status, 400);
  const cExpired = await create({ credits: 5, endsAt: Date.now() - 1000, maxUses: 2, perUserLimit: 0 });
  assert.equal((await redeem(alice, cExpired)).status, 400);
  const cWindow = await create({ credits: 5, startsAt: Date.now() - 10_000, endsAt: Date.now() + 60_000, maxUses: 2, perUserLimit: 0 });
  assert.equal((await redeem(alice, cWindow)).status, 200);

  // 8) 定向用户白名单
  const cUserOnly = await create({ credits: 3, audienceUsers: ['alice'], maxUses: 0, perUserLimit: 0 });
  assert.equal((await redeem(bob, cUserOnly)).status, 400);
  assert.equal((await redeem(alice, cUserOnly)).status, 200);

  // 9) 定向邮箱域名
  const cDomain = await create({ credits: 3, audienceEmails: ['@qq.com'], maxUses: 0, perUserLimit: 0 });
  assert.equal((await redeem(alice, cDomain)).status, 400);
  const cDomainOk = await create({ credits: 3, audienceEmails: ['@test.com', 'vip@example.com'], maxUses: 0, perUserLimit: 0 });
  assert.equal((await redeem(alice, cDomainOk)).status, 200);

  // 10) 兑换明细与导出
  const detail = await req(`/admin/api/redemptions?code=${encodeURIComponent(cTier)}`, { token: adminToken });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.data.redemptions.length, 3);
  assert.equal(detail.json.data.totalCredits, 600);
  assert.equal(detail.json.data.redemptions[0].username, 'bob');
  const rcsv = await fetch(`${BASE}/admin/api/export?type=redemptions&code=${encodeURIComponent(cTier)}`, { headers: { Authorization: `Bearer ${adminToken}` } });
  const rcsvText = await rcsv.text();
  assert.match(rcsvText, /bob/);
  assert.match(rcsvText, new RegExp(cTier));
  const icvv = await fetch(`${BASE}/admin/api/export?type=invites`, { headers: { Authorization: `Bearer ${adminToken}` } });
  const icvvText = await icvv.text();
  assert.match(icvvText, /rewardType/);
  assert.match(icvvText, new RegExp(cTier));
});

test('管理后台：系统维护信息、备份与平台计费保存（留空清除）', async () => {
  const sys = await req('/admin/api/system', { token: adminToken });
  assert.equal(sys.status, 200);
  assert.equal(typeof sys.json.data.version, 'string');
  assert.equal(sys.json.data.platform, process.platform);
  assert.ok(Array.isArray(sys.json.data.backups));

  const backup = await req('/admin/api/system/backup', { method: 'POST', token: adminToken, body: {} });
  assert.equal(backup.status, 200);
  assert.ok(fs.existsSync(backup.json.data.dir));
  assert.ok(fs.existsSync(path.join(backup.json.data.dir, 'data', 'core', 'meta.json')));

  const save = await req('/admin/api/settings', {
    method: 'POST', token: adminToken,
    body: { apiCosts: { 'media.parse': 2 }, platformCosts: { '抖音': 6, '快手': 9, '哔哩哔哩': null }, announcement: '测试公告' },
  });
  assert.equal(save.status, 200);
  assert.equal(save.json.data.platformCosts['抖音'], 6);
  assert.equal(save.json.data.platformCosts['快手'], 9);
  assert.equal(save.json.data.platformCosts['哔哩哔哩'], undefined);
  const pub = await req('/api/auth/public');
  assert.equal(pub.json.data.platformCosts['抖音'], 6);
  assert.equal(pub.json.data.announcement, '测试公告');

  // 平台计费端到端（在线解析成功时按平台定价扣费）
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'bob', password: 'secret123' } });
  const token = login.json.data.token;
  const k = await req('/api/user/keys', { method: 'POST', token, body: { name: 'price-key' } });
  const key = k.json.data.secret;
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { platformCosts: { '哔哩哔哩': 1 } } });
  const before = (await req('/api/auth/me', { token })).json.data.user.credits;
  const parsed = await req('/api/v1/media/parse', { method: 'POST', key, body: { text: 'https://www.bilibili.com/video/BV1xx411c7mD' } });
  if (parsed.status === 200) {
    assert.equal(parsed.json.meta.creditsCost, 1);
    const after = (await req('/api/auth/me', { token })).json.data.user.credits;
    assert.equal(after, before - 1);
  } else {
    // 网络不可用时不应误扣积分
    assert.equal(parsed.status, 422);
    const after = (await req('/api/auth/me', { token })).json.data.user.credits;
    assert.equal(after, before);
  }
});

test('好友注册赠送积分随管理员修改实时生效（公开设置 / 注册入账 / 邀请卡片）', async () => {
  const cfg = await req('/admin/api/settings', {
    method: 'POST', token: adminToken,
    body: { defaultCredits: 260, inviteRewardInviter: 330, inviteRewardInvitee: 440 },
  });
  assert.equal(cfg.status, 200);
  const pub = await req('/api/auth/public');
  assert.equal(pub.json.data.defaultCredits, 260);
  assert.equal(pub.json.data.inviteRewardInviter, 330);
  assert.equal(pub.json.data.inviteRewardInvitee, 440);

  const aliceLogin = await req('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'secret123' } });
  const aliceToken = aliceLogin.json.data.token;
  const aliceCode = aliceLogin.json.data.user.inviteCode;
  const aliceBefore = aliceLogin.json.data.user.credits;

  const codeRes = await req('/api/auth/email/code', { method: 'POST', body: { email: 'erin@test.com' } });
  assert.equal(codeRes.status, 200);
  const reg = await req('/api/auth/register', {
    method: 'POST',
    body: { username: 'erin', password: 'secret123', email: 'erin@test.com', code: lastMailCode(), inviteCode: aliceCode },
  });
  assert.equal(reg.status, 200);
  assert.equal(reg.json.data.rewards.base, 260);
  assert.equal(reg.json.data.rewards.inviteExtra, 440);
  assert.equal(reg.json.data.rewards.total, 700);
  assert.equal(reg.json.data.user.credits, 700);
  assert.equal((await req('/api/auth/me', { token: aliceToken })).json.data.user.credits, aliceBefore + 330);

  const bill = await req('/api/user/billing', { token: aliceToken });
  assert.equal(bill.json.data.invite.registerBonus, 260);
  assert.equal(bill.json.data.invite.rewardInviter, 330);
  assert.equal(bill.json.data.invite.rewardInvitee, 440);

  // 前端邀请卡片与注册弹窗文案均读取动态配置，不写死 100 积分
  const app = fs.readFileSync(path.join(ROOT, 'web/app.mjs'), 'utf8');
  assert.match(app, /好友注册赠送 <strong>\$\{fmtNum\(inv\.registerBonus/);
  assert.match(app, /即赠送 \$\{fmtNum\(pub\.data\.defaultCredits/);
});

test('官方 QQ 交流群：管理员配置多个群号与链接，公开接口实时生效', async () => {
  const saved = await req('/admin/api/settings', {
    method: 'POST', token: adminToken,
    body: { qqGroups: [
      { name: '官方一群', number: '123456789', link: 'https://qm.qq.com/q/abc' },
      { name: '官方二群', number: '987654321', link: '' },
      { name: '无效空群', number: '', link: '' },
    ] },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.json.data.qqGroups.length, 2);
  const pub = await req('/api/auth/public');
  assert.equal(pub.json.data.qqGroups.length, 2);
  assert.equal(pub.json.data.qqGroups[0].number, '123456789');
  assert.equal(pub.json.data.qqGroups[0].link, 'https://qm.qq.com/q/abc');
  assert.equal(pub.json.data.qqGroups[1].number, '987654321');
  const app = fs.readFileSync(path.join(ROOT, 'web/app.mjs'), 'utf8');
  assert.match(app, /无法正常登录？请加入官方 QQ 交流群/);
  assert.match(app, /qqGroupsSection/);
});
