import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';
import { MiniRedis } from '../src/redis-mini.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-otp-redis-'));
process.env.API_PLATFORM_DATA_DIR = TMP;

/* ───────────── 极简 Redis 模拟服务器（RESP2） ───────────── */

function parseRespCommand(buf) {
  if (buf.length === 0 || buf[0] !== 42) return null; // '*'
  let pos = 1;
  const readLine = () => {
    const idx = buf.indexOf('\r\n', pos);
    if (idx < 0) return null;
    const line = buf.slice(pos, idx).toString('utf8');
    pos = idx + 2;
    return line;
  };
  const countLine = readLine();
  if (countLine === null) return null;
  const count = Number(countLine);
  const args = [];
  for (let i = 0; i < count; i++) {
    // 只支持批量字符串 $len
    if (buf[pos] !== 36) return null;
    pos += 1;
    const lenLine = readLine();
    if (lenLine === null) return null;
    const len = Number(lenLine);
    if (buf.length < pos + len + 2) return null;
    args.push(buf.slice(pos, pos + len).toString('utf8'));
    pos += len + 2;
  }
  return { args, rest: buf.slice(pos) };
}

function createMockRedis(requirePassword = '') {
  const data = new Map();
  let authSeen = 0;
  let authed = !requirePassword;
  const now = () => Date.now();
  const live = (key) => {
    const e = data.get(key);
    if (!e) return null;
    if (e.expireAt && e.expireAt <= now()) { data.delete(key); return null; }
    return e;
  };
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const parsed = parseRespCommand(buf);
        if (!parsed) break;
        buf = parsed.rest;
        const args = parsed.args;
        const cmd = String(args[0] || '').toUpperCase();
        const bulk = (v) => (v === null || v === undefined ? '$-1\r\n' : `$${Buffer.byteLength(String(v))}\r\n${v}\r\n`);
        if (cmd === 'AUTH') {
          authSeen += 1;
          authed = !requirePassword || args[args.length - 1] === requirePassword;
          socket.write(authed ? '+OK\r\n' : '-ERR invalid password\r\n');
        } else if (!authed) {
          socket.write('-NOAUTH Authentication required\r\n');
        } else if (cmd === 'PING') socket.write('+PONG\r\n');
        else if (cmd === 'SELECT' || cmd === 'QUIT') socket.write('+OK\r\n');
        else if (cmd === 'SET') {
          const [, key, value, maybeEx, exVal] = args;
          const ex = maybeEx && String(maybeEx).toUpperCase() === 'EX' ? Number(exVal) : 0;
          data.set(key, { value, expireAt: ex > 0 ? now() + ex * 1000 : 0 });
          socket.write('+OK\r\n');
        } else if (cmd === 'GET') {
          const e = live(args[1]);
          socket.write(bulk(e ? e.value : null));
        } else if (cmd === 'DEL') {
          let n = 0;
          for (const k of args.slice(1)) if (data.delete(k)) n += 1;
          socket.write(`:${n}\r\n`);
        } else if (cmd === 'TTL') {
          const e = live(args[1]);
          if (!e) socket.write(':-2\r\n');
          else if (!e.expireAt) socket.write(':-1\r\n');
          else socket.write(`:${Math.max(0, Math.ceil((e.expireAt - now()) / 1000))}\r\n`);
        } else if (cmd === 'INCR') {
          const e = live(args[1]);
          const v = (e ? Number(e.value) : 0) + 1;
          data.set(args[1], { value: String(v), expireAt: e?.expireAt || 0 });
          socket.write(`:${v}\r\n`);
        } else if (cmd === 'EXPIRE') {
          const e = live(args[1]);
          if (!e) socket.write(':0\r\n');
          else { e.expireAt = now() + Number(args[2]) * 1000; socket.write(':1\r\n'); }
        } else socket.write('+OK\r\n');
      }
    });
    socket.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    server, port: server.address().port, data, get authSeen() { return authSeen; },
  })));
}

test('Redis 验证码后端：TTL、冷却、错误计数、一码一用与发码节流', async () => {
  const mock = await createMockRedis();
  const otp = await import('../src/otp-store.mjs');
  const store = await import('../src/store.mjs');
  try {
    process.env.OTP_REDIS_ENABLED = 'true';
    process.env.REDIS_URL = `redis://:s3cret@127.0.0.1:${mock.port}/0`;
    process.env.REDIS_KEY_PREFIX = 'parseflow:otp:';
    store.updateSettings({
      emailCooldownSeconds: 60, emailHourlyLimit: 2, ipEmailHourlyLimit: 3,
      emailCodeTtlMinutes: 10, emailCodeMaxAttempts: 3,
    });

    await otp.saveEmailCode('u@test.com', '123456', 600000, 'register');
    assert.ok(mock.data.has('parseflow:otp:code:register:u@test.com'));
    assert.ok(mock.data.has('parseflow:otp:cool:u@test.com'));
    assert.equal(mock.authSeen >= 1, true);

    // 冷却期内拒绝
    const cool = await otp.checkEmailSendRules('u@test.com', '10.0.0.1');
    assert.equal(cool.allowed, false);
    assert.equal(cool.code, 42901);

    // 关闭冷却后：错误 2 次仍可用正确码校验；校验成功后 consume 删除
    store.updateSettings({ emailCooldownSeconds: 0 });
    assert.equal(await otp.verifyEmailCode('u@test.com', '000000', 'register'), false);
    assert.equal(await otp.verifyEmailCode('u@test.com', '000001', 'register'), false);
    assert.equal(await otp.verifyEmailCode('u@test.com', '123456', 'register'), true);
    // 用途不匹配也不能通过
    assert.equal(await otp.verifyEmailCode('u@test.com', '123456', 'login'), false);
    await otp.consumeEmailCode('u@test.com', 'register');
    assert.equal(mock.data.has('parseflow:otp:code:register:u@test.com'), false);
    assert.equal(await otp.verifyEmailCode('u@test.com', '123456', 'register'), false);

    // 连续输错 3 次作废
    await otp.saveEmailCode('lock@test.com', '654321', 600000, 'register');
    for (let i = 0; i < 3; i++) assert.equal(await otp.verifyEmailCode('lock@test.com', '111111', 'register'), false);
    assert.equal(mock.data.has('parseflow:otp:code:register:lock@test.com'), false);
    assert.equal(await otp.verifyEmailCode('lock@test.com', '654321', 'register'), false);

    // 发码节流（邮箱 2 次/小时，IP 3 次/小时）
    await otp.recordEmailSend('a@test.com', '1.1.1.1');
    await otp.recordEmailSend('a@test.com', '1.1.1.1');
    const emailLimited = await otp.checkEmailSendRules('a@test.com', '1.1.1.1');
    assert.equal(emailLimited.allowed, false);
    assert.equal(emailLimited.code, 42902);
    await otp.recordEmailSend('b@test.com', '1.1.1.1'); // 第 3 次（IP 上限）
    const ipLimited = await otp.checkEmailSendRules('c@test.com', '1.1.1.1');
    assert.equal(ipLimited.allowed, false);
    assert.equal(ipLimited.code, 42903);
    // 其它 IP 不受影响
    assert.equal((await otp.checkEmailSendRules('c@test.com', '2.2.2.2')).allowed, true);

    const info = await otp.otpBackendInfo();
    assert.equal(info.redisEnabled, true);
    assert.equal(info.active, 'redis');
    assert.equal(info.reachable, true);
  } finally {
    mock.server.close();
    delete process.env.OTP_REDIS_ENABLED;
    delete process.env.REDIS_URL;
    delete process.env.REDIS_KEY_PREFIX;
  }
});

test('Redis 不可用时自动回退本地数据库表', async () => {
  const otp = await import('../src/otp-store.mjs');
  {
    const store = await import('../src/store.mjs');
    store.updateSettings({ emailCooldownSeconds: 0, emailHourlyLimit: 50, ipEmailHourlyLimit: 500 });
  }
  process.env.OTP_REDIS_ENABLED = 'true';
  process.env.REDIS_URL = 'redis://127.0.0.1:1/0';
  process.env.REDIS_TIMEOUT_MS = '400';
  try {
    const info = await otp.otpBackendInfo();
    assert.equal(info.redisEnabled, true);
    assert.equal(info.reachable, false);
    assert.equal(info.active, 'json-fallback');
    // 回退本地数据库仍可完成验证码流程
    await otp.saveEmailCode('fallback@test.com', '777888', 60000, 'register');
    assert.equal(await otp.verifyEmailCode('fallback@test.com', '777888', 'register'), true);
    await otp.consumeEmailCode('fallback@test.com', 'register');
  } finally {
    delete process.env.OTP_REDIS_ENABLED;
    delete process.env.REDIS_URL;
    delete process.env.REDIS_TIMEOUT_MS;
  }
});

test('服务端接入 Redis：验证码写入 Redis 并完成注册', async () => {
  const mockRedis = await createMockRedis();
  const smtpMails = [];
  const smtp = net.createServer((socket) => {
    socket.write('220 mock ESMTP\r\n');
    let buf = '';
    let inData = false;
    let dataBuf = '';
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
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO') || cmd.startsWith('HELO')) socket.write('250-mock\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (cmd.startsWith('AUTH')) socket.write('235 ok\r\n');
        else if (cmd.startsWith('MAIL FROM') || cmd.startsWith('RCPT TO')) socket.write('250 ok\r\n');
        else if (cmd === 'DATA') { inData = true; socket.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { socket.write('221 bye\r\n'); socket.end(); }
        else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  const smtpPort = smtp.address().port;
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-redis-e2e-'));
  const child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      API_PLATFORM_HOST: '127.0.0.1',
      API_PLATFORM_PORT: String(PORT),
      API_PLATFORM_DATA_DIR: dataDir,
      API_PLATFORM_ADMIN_PASSWORD: 'test123456',
      OTP_REDIS_ENABLED: 'true',
      REDIS_URL: `redis://:pw@127.0.0.1:${mockRedis.port}/0`,
      REDIS_KEY_PREFIX: 'pftest:otp:',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(smtpPort),
      SMTP_SECURE: 'false',
      SMTP_USER: 'u',
      SMTP_PASS: 'p',
      SMTP_FROM: 'no-reply@test.com',
    },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const send = await fetch(`${BASE}/api/auth/email/code`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'redisuser@test.com' }),
    });
    assert.equal(send.status, 200);
    assert.ok(mockRedis.data.has('pftest:otp:code:register:redisuser@test.com'), '验证码应写入 Redis');
    const raw = smtpMails[smtpMails.length - 1] || '';
    const blank = raw.indexOf('\r\n\r\n');
    const head = blank >= 0 ? raw.slice(0, blank) : '';
    const body = blank >= 0 ? raw.slice(blank + 4) : raw;
    const bm = /boundary="?([^"\r\n;]+)"?/i.exec(head);
    let text = '';
    if (bm) {
      for (const part of body.split(`--${bm[1]}`)) {
        if (!/Content-Type:\s*text\/plain/i.test(part)) continue;
        const i = part.indexOf('\r\n\r\n');
        if (i < 0) continue;
        text = Buffer.from(part.slice(i + 4).replace(/\r\n/g, '').trim(), 'base64').toString('utf8');
      }
    } else {
      text = Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8');
    }
    const code = /验证码为：(\d{6})/.exec(text)[1];
    const reg = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'redisuser', password: 'secret123', email: 'redisuser@test.com', code }),
    });
    assert.equal(reg.status, 200);
    assert.equal(mockRedis.data.has('pftest:otp:code:register:redisuser@test.com'), false, '验证成功并注册后应删除 Redis 键');

    const login = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'test123456' }),
    }).then((r) => r.json());
    const sys = await fetch(`${BASE}/admin/api/system`, { headers: { Authorization: `Bearer ${login.data.token}` } }).then((r) => r.json());
    assert.equal(sys.data.otp.redisEnabled, true);
    assert.equal(sys.data.otp.active, 'redis');
    assert.equal(sys.data.otp.reachable, true);
  } finally {
    child.kill('SIGTERM');
    smtp.close();
    mockRedis.server.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Redis 密码认证与长空闲连接：AUTH default <pwd> 且不被空闲超时误断连', async () => {
  const mock = await createMockRedis('testpass123');
  const c = new MiniRedis({ host: '127.0.0.1', port: mock.port, password: 'testpass123', timeoutMs: 500 });
  try {
    assert.equal(await c.ping(), true);
    assert.equal(mock.authSeen, 1);
    await c.command('SET', 'k', 'v');
    assert.equal(await c.command('GET', 'k'), 'v');
    // 空闲 1.2s > timeoutMs 500ms，连接不应被空闲计时器掐断
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(await c.ping(), true);
  } finally {
    c.close();
  }
  const bad = new MiniRedis({ host: '127.0.0.1', port: mock.port, password: 'wrong', timeoutMs: 500 });
  try {
    await assert.rejects(() => bad.ping(), /invalid password/);
  } finally {
    bad.close();
    mock.server.close();
  }
});
