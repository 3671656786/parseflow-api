import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'parseflow-test-'));

let child;

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/health`);
      if (r.ok) return;
    } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('服务启动超时');
}

async function req(p, { method = 'GET', token = '', key = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers['X-API-Key'] = key;
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}

test.before(async () => {
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env, OTP_REDIS_ENABLED: 'false',
      API_PLATFORM_HOST: '127.0.0.1',
      API_PLATFORM_PORT: String(PORT),
      API_PLATFORM_DATA_DIR: TMP,
      API_PLATFORM_ADMIN_PASSWORD: 'test123456',
      API_PLATFORM_RATE_LIMIT: '100',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitReady();
});

test.after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('健康检查与静态控制台', async () => {
  const h = await req('/health');
  assert.equal(h.status, 200);
  assert.equal(h.json.status, 'ok');
  assert.equal('ok' in h.json, false);
  const html = await (await fetch(`${BASE}/`)).text();
  assert.match(html, /ParseFlow/);
});

test('管理员登录、邮箱验证与用户创建', async () => {
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } });
  assert.equal(login.status, 200);
  assert.equal(login.json.data.user.role, 'admin');
  const adminToken = login.json.data.token;

  // 注册必须邮箱验证：无验证码一律 400
  const badReg = await req('/api/auth/register', { method: 'POST', body: { username: 'tester', password: 'secret123', email: 'a@b.com' } });
  assert.equal(badReg.status, 400);
  assert.equal(badReg.json.code, 40001);

  // 未配置 SMTP 时发送验证码返回 503
  const code = await req('/api/auth/email/code', { method: 'POST', body: { email: 'a@b.com' } });
  assert.equal(code.status, 503);
  assert.equal(code.json.code, 50301);

  // 管理员可直接创建用户
  const created = await req('/admin/api/users', { method: 'POST', token: adminToken, body: { username: 'tester', password: 'secret123' } });
  assert.equal(created.status, 200);
  assert.equal(created.json.data.role, 'user');
  assert.ok(created.json.data.credits > 0);
});

test('API Key 创建、鉴权、限流与 CORS', async () => {
  const reg = await req('/api/auth/login', { method: 'POST', body: { username: 'tester', password: 'secret123' } });
  assert.equal(reg.status, 200);
  const token = reg.json.data.token;

  const created = await req('/api/user/keys', { method: 'POST', token, body: { name: '测试密钥', rateLimit: 2 } });
  assert.equal(created.status, 200);
  const key = created.json.data.secret;
  assert.match(key, /^apk_[a-f0-9]+$/);

  const noKey = await req('/api/v1/media/parse', { method: 'POST', body: { text: 'https://www.bilibili.com/video/BV1xx411c7mD' } });
  assert.equal(noKey.status, 401);
  assert.equal(noKey.json.code, 40101);

  const empty = await req('/api/v1/media/parse', { method: 'POST', key });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.code, 40001);

  const unknown = await req('/api/v1/media/parse', { method: 'POST', key, body: { text: 'https://example.com/foo' } });
  assert.equal(unknown.status, 422);
  assert.equal(unknown.json.code, 42202);

  const third = await req('/api/v1/media/parse', { method: 'POST', key, body: { text: 'https://example.com/foo' } });
  assert.equal(third.status, 429);
  assert.equal(third.json.code, 42901);

  const preflight = await req('/api/v1/media/parse', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
});

test('管理后台：积分调整、全局设置与日志', async () => {
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } });
  const token = login.json.data.token;
  const state = await req('/admin/api/state', { token });
  assert.equal(state.status, 200);
  assert.ok(state.json.data.users.length >= 2);
  assert.equal(state.json.data.engines.builtin.online, true);
  assert.equal(state.json.data.engines.local.online, true);
  assert.ok(state.json.data.apis[0].platforms.length >= 50);

  const tester = state.json.data.users.find((u) => u.username === 'tester');
  const adjusted = await req(`/admin/api/users/${tester.id}`, { method: 'POST', token, body: { creditsDelta: 500, qps: 40 } });
  assert.equal(adjusted.status, 200);
  assert.equal(adjusted.json.data.credits, tester.credits + 500);

  const settings = await req('/admin/api/settings', { method: 'POST', token, body: { creditCostPerCall: 2, globalQps: 999 } });
  assert.equal(settings.status, 200);
  assert.equal(settings.json.data.creditCostPerCall, 2);
  assert.equal(settings.json.data.globalQps, 999);

  const logs = await req('/admin/api/logs', { token });
  assert.ok(logs.json.data.logs.length > 0);
});
