import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';
import { resolveClientIp, ipMatches, normalizeIp } from '../src/http.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fakeReq(remoteAddress, headers = {}) {
  return { socket: { remoteAddress }, headers };
}

test('IP 规范化与 CIDR 匹配', () => {
  assert.equal(normalizeIp('::ffff:192.168.1.5'), '192.168.1.5');
  assert.equal(normalizeIp('::1'), '127.0.0.1');
  assert.equal(ipMatches('172.17.0.9', '172.17.0.0/16'), true);
  assert.equal(ipMatches('172.18.0.9', '172.17.0.0/16'), false);
  assert.equal(ipMatches('127.0.0.1', '127.0.0.1'), true);
});

test('未配置可信代理时忽略 X-Real-IP / X-Forwarded-For', () => {
  const req = fakeReq('203.0.113.10', { 'x-real-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8' });
  assert.equal(resolveClientIp(req, []), '203.0.113.10');
});

test('可信 Nginx 代理下读取 X-Real-IP 与 XFF 链', () => {
  const trusted = ['127.0.0.1', '172.17.0.0/16'];
  assert.equal(resolveClientIp(fakeReq('127.0.0.1', { 'x-real-ip': '203.0.113.9' }), trusted), '203.0.113.9');
  assert.equal(
    resolveClientIp(fakeReq('::ffff:127.0.0.1', { 'x-forwarded-for': '203.0.113.7, 10.0.0.2, 127.0.0.1' }), trusted),
    '10.0.0.2',
  );
  assert.equal(resolveClientIp(fakeReq('8.8.8.8', { 'x-real-ip': '1.1.1.1' }), trusted), '8.8.8.8');
});

test('集成：Nginx 代理头写入调用日志', async () => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ip-'));
  const child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env, OTP_REDIS_ENABLED: 'false',
      API_PLATFORM_HOST: '127.0.0.1',
      API_PLATFORM_PORT: String(port),
      API_PLATFORM_DATA_DIR: tmp,
      API_PLATFORM_ADMIN_PASSWORD: 'test123456',
      API_PLATFORM_TRUSTED_PROXIES: '127.0.0.1',
    },
    stdio: 'ignore',
  });
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const login = await (await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'test123456' }),
    })).json();
    const keyRes = await (await fetch(`${base}/api/user/keys`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.data.token}` },
      body: JSON.stringify({ name: 'ip-test' }),
    })).json();
    await fetch(`${base}/api/v1/media/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': keyRes.data.secret, 'X-Real-IP': '203.0.113.42' },
      body: JSON.stringify({ text: 'https://example.com/none' }),
    });
    const state = await (await fetch(`${base}/admin/api/state`, {
      headers: { Authorization: `Bearer ${login.data.token}` },
    })).json();
    assert.equal(state.data.logs[0].ip, '203.0.113.42');
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
