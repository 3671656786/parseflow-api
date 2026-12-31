import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';
import { generateTotpSecret, verifyTotp, totpUri } from '../src/audit.mjs';
import { signPayload } from '../src/webhooks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-feat-'));
let child, adminToken, apiKey;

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
  return { status: res.status, json };
}

test.before(async () => {
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: { ...process.env, OTP_REDIS_ENABLED: 'false', API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT), API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_PASSWORD: 'test123456' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } });
  adminToken = login.json.data.token;
  const created = await req('/api/user/keys', { method: 'POST', token: adminToken, body: { name: 'feat-key' } });
  apiKey = created.json.data.secret;
});

test.after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('OpenAPI / Postman / SDK / 状态码 / 教程接口', async () => {
  const oa = await req('/openapi.json');
  assert.equal(oa.status, 200);
  assert.equal(oa.json.openapi, '3.0.3');
  assert.ok(oa.json.paths['/api/v1/media/parse']);
  assert.ok(oa.json.paths['/api/v1/media/batch']);
  assert.equal('ok' in oa.json.components.schemas.Envelope.properties, false);

  const pm = await req('/postman.json');
  assert.equal(pm.status, 200);
  assert.ok(pm.json.item.length >= 3);

  const codes = await req('/status-codes.json');
  assert.equal(codes.status, 200);
  assert.equal(codes.json.count, 11);
  assert.equal(codes.json.http[200].category, '成功');
  assert.equal(codes.json.http[429].category, '客户端错误');

  for (const lang of ['nodejs', 'typescript', 'php']) {
    const sdk = await fetch(`${BASE}/sdk/${lang}`);
    assert.equal(sdk.status, 200);
    assert.match(await sdk.text(), /media\/parse/);
  }
  const tut = await req('/api/tutorials?lang=zh');
  assert.equal(tut.status, 200);
  assert.ok(tut.json.data.items.length >= 7);
  const pluginDoc = tut.json.data.items.find((x) => x.name === 'GF-plugin-parseflow-插件文档.md');
  assert.ok(pluginDoc && pluginDoc.content.includes('分片上传'), '网站应直接展示完整插件文档');
  const pub = await req('/api/auth/public');
  assert.ok(Number.isFinite(pub.json.data.uptimeSeconds), '公开设置应下发累计运行时间');
  const tutEn = await req('/api/tutorials?lang=en');
  assert.ok(tutEn.json.data.items.length >= 1);
});

test('批量解析任务队列（202 + 轮询 + CSV 导出）', async () => {
  const submit = await req('/api/v1/media/batch', { method: 'POST', key: apiKey, body: { items: ['https://example.com/none', 'https://example.com/other'] } });
  assert.equal(submit.status, 202);
  assert.equal('ok' in submit.json, false);
  const jobId = submit.json.data.jobId;
  for (let i = 0; i < 40; i++) {
    const s = await req(`/api/v1/media/batch?jobId=${jobId}`, { key: apiKey });
    if (s.json.data?.status === 'done') {
      assert.equal(s.json.data.total, 2);
      assert.equal(s.json.data.done, 2);
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const exp = await req(`/api/v1/media/batch?jobId=${jobId}&format=csv`, { key: apiKey });
  assert.equal(exp.status, 200);
  assert.equal(exp.json.data.format, 'csv');
  assert.match(exp.json.data.content, /index,ok,code/);
});

test('直链诊断（不代理文件流量）', async () => {
  const bad = await req('/api/v1/media/inspect', { method: 'POST', key: apiKey, body: { url: 'not-a-url' } });
  assert.equal(bad.status, 400);
  const ok = await req('/api/v1/media/inspect', { method: 'POST', key: apiKey, body: { url: 'http://127.0.0.1:1/a.mp4', platform: 'blbl' } });
  assert.equal(ok.status, 422); // 本地不可达返回语义错误，不返回文件本体
  assert.equal(ok.json.data.downloadHeaders.Referer, 'https://www.bilibili.com/');
});

test('Webhook / 定时任务 / 计费 / 分析 / 缓存 / 审计', async () => {
  const wh = await req('/api/user/webhooks', { method: 'POST', token: adminToken, body: { url: 'https://example.com/hook', secret: 's3cr3t' } });
  assert.equal(wh.status, 200);
  assert.equal(signPayload('s3cr3t', 'abc').startsWith('sha256='), true);
  assert.equal((await req('/api/user/webhooks', { token: adminToken })).json.data.webhooks.length, 1);

  const task = await req('/api/user/tasks', { method: 'POST', token: adminToken, body: { name: 't1', text: 'https://example.com/x', intervalMinutes: 60 } });
  assert.equal(task.status, 200);
  assert.equal((await req('/api/user/tasks', { token: adminToken })).json.data.tasks.length, 1);

  const inv = await req('/admin/api/invites', { method: 'POST', token: adminToken, body: { credits: 50, maxUses: 5 } });
  assert.equal(inv.status, 200);
  assert.match(inv.json.data.invite.code, /^PF-/);

  const billing = await req('/api/user/billing', { token: adminToken });
  assert.equal(billing.status, 200);
  assert.ok(billing.json.data.plans.length >= 3);

  const analytics = await req('/admin/api/analytics', { token: adminToken });
  assert.equal(analytics.status, 200);
  assert.equal(typeof analytics.json.data.successRate, 'number');

  const audit = await req('/admin/api/audit', { token: adminToken });
  assert.equal(audit.status, 200);

  const cache = await req('/admin/api/cache', { token: adminToken });
  assert.equal(cache.status, 200);
  assert.equal((await req('/admin/api/cache', { method: 'DELETE', token: adminToken })).status, 200);
});

test('API Key 精细化权限与 TOTP', async () => {
  const limitKey = await req('/api/user/keys', {
    method: 'POST', token: adminToken,
    body: { name: 'restricted', platforms: ['blbl'], ipWhitelist: ['10.0.0.1'], dailyLimit: 2 },
  });
  assert.equal(limitKey.status, 200);
  const ipDenied = await req('/api/v1/media/parse', { method: 'POST', key: limitKey.json.data.secret, body: { text: 'https://www.bilibili.com/video/BV1xx411c7mD' } });
  assert.equal(ipDenied.status, 403);
  assert.equal(ipDenied.json.code, 40304);

  const secret = generateTotpSecret();
  assert.match(totpUri(secret, 'admin'), /^otpauth:\/\/totp\//);
  assert.equal(verifyTotp(secret, '000000'), false);
});
