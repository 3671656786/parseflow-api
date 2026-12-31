import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';
import { signPayload } from '../src/webhooks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-whbill-'));
let child, adminToken, receiver, receiverPort, deliveries = [];

async function req(p, { method = 'GET', token = '', key = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers['X-API-Key'] = key;
  const res = await fetch(`${BASE}${p}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await wait(80);
  }
  return null;
}

test.before(async () => {
  receiver = http.createServer((reqIn, res) => {
    let raw = '';
    reqIn.on('data', (c) => { raw += c; });
    reqIn.on('end', () => {
      deliveries.push({ headers: reqIn.headers, raw });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  receiverPort = await new Promise((resolve) => receiver.listen(0, '127.0.0.1', () => resolve(receiver.address().port)));
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: { ...process.env, OTP_REDIS_ENABLED: 'false', API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT), API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_PASSWORD: 'test123456' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
    await wait(100);
  }
  adminToken = (await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } })).json.data.token;
});

test.after(() => {
  child?.kill('SIGTERM');
  receiver?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('Webhook 推送按条消耗积分（默认 1，管理员可改，失败/积分不足不推送不扣费）', async () => {
  const created = await req('/admin/api/users', { method: 'POST', token: adminToken, body: { username: 'whuser', password: 'secret123' } });
  assert.equal(created.status, 200);
  const userId = created.json.data.id;
  await req('/admin/api/users/' + userId, { method: 'POST', token: adminToken, body: { credits: 20 } });
  const userToken = (await req('/api/auth/login', { method: 'POST', body: { username: 'whuser', password: 'secret123' } })).json.data.token;
  const key = (await req('/api/user/keys', { method: 'POST', token: userToken, body: { name: 'wh-key' } })).json.data.secret;
  const hook = (await req('/api/user/webhooks', {
    method: 'POST', token: userToken,
    body: { url: `http://127.0.0.1:${receiverPort}/hook`, events: ['parse.failed'], secret: 'verify-secret' },
  })).json.data.webhook;

  // 默认 1 积分/条
  const pub = await req('/api/auth/public');
  assert.equal(pub.json.data.webhookCostPerDelivery, 1);

  // 管理员改为 3 积分/条
  const saved = await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { webhookCostPerDelivery: 3 } });
  assert.equal(saved.json.data.webhookCostPerDelivery, 3);
  assert.equal((await req('/api/auth/public')).json.data.webhookCostPerDelivery, 3);

  const trigger = () => req('/api/v1/media/parse', { method: 'POST', key, body: { text: 'https://unknown.invalid/xyz' } });

  // 第一次推送：成功并扣 3 积分
  const first = await trigger();
  assert.equal(first.status, 422);
  assert.equal(first.json.meta.creditsCost, 0); // 解析失败不扣解析费
  const got = await waitFor(() => deliveries.length >= 1);
  assert.ok(got, '应收到 Webhook 推送');
  assert.equal(deliveries[0].headers['x-parseflow-event'], 'parse.failed');
  assert.equal(deliveries[0].headers['x-parseflow-signature'], signPayload('verify-secret', deliveries[0].raw));
  const afterFirst = await waitFor(async () => (await req('/api/auth/me', { token: userToken })).json.data.user.credits === 17);
  assert.ok(afterFirst, '应扣除 3 积分');
  const hooks = (await req('/api/user/webhooks', { token: userToken })).json.data.webhooks;
  assert.equal(hooks.find((h) => h.id === hook.id).lastStatus, 'ok');
  const ledger = (await req('/api/user/billing', { token: userToken })).json.data.ledger;
  assert.ok(ledger.some((l) => l.delta === -3 && /Webhook 推送/.test(l.reason)));

  // 积分不足（剩余 17 → 改为 1）：不推送、不扣费
  await req('/admin/api/users/' + userId, { method: 'POST', token: adminToken, body: { credits: 1 } });
  const before = deliveries.length;
  await trigger();
  await wait(700);
  assert.equal(deliveries.length, before, '积分不足时不应推送');
  assert.equal((await req('/api/auth/me', { token: userToken })).json.data.user.credits, 1);
  const hooks2 = (await req('/api/user/webhooks', { token: userToken })).json.data.webhooks;
  assert.equal(hooks2.find((h) => h.id === hook.id).lastStatus, 'insufficient_credits');

  // 管理员改为 0（免费）后恢复推送且不扣费
  await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { webhookCostPerDelivery: 0 } });
  await trigger();
  const gotFree = await waitFor(() => deliveries.length > before);
  assert.ok(gotFree, '免费模式应恢复推送');
  assert.equal((await req('/api/auth/me', { token: userToken })).json.data.user.credits, 1);
});
