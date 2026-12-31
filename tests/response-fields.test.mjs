import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';
import { parseSizeToMb, sizeFromResult, withVideoSizeMb, bytesToMb } from '../src/video-size.mjs';
import { mediaParseApi } from '../src/registry/media-parse.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-fields-'));
let child, adminToken, localServer, localPort;

async function req(p, { method = 'GET', token = '', key = '', body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (key) headers['X-API-Key'] = key;
  const res = await fetch(`${BASE}${p}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
}

test.before(async () => {
  localServer = http.createServer((reqIn, res) => {
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(12 * 1024 * 1024 + 512 * 1024),
      'Accept-Ranges': 'bytes',
    });
    if (reqIn.method === 'HEAD') res.end();
    else res.end('ok');
  });
  localPort = await new Promise((resolve) => localServer.listen(0, '127.0.0.1', () => resolve(localServer.address().port)));
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: { ...process.env, OTP_REDIS_ENABLED: 'false', API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT), API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_PASSWORD: 'test123456' },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  adminToken = (await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } })).json.data.token;
});

test.after(() => {
  child?.kill('SIGTERM');
  localServer?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('视频大小（MB）解析与补齐：支持大小文本、字节数与空值', async () => {
  assert.equal(parseSizeToMb('12.34MB'), 12.34);
  assert.equal(parseSizeToMb('1.20GB'), 1228.8);
  assert.equal(parseSizeToMb('512KB'), 0.5);
  assert.equal(parseSizeToMb(''), null);
  assert.equal(bytesToMb(2 * 1024 * 1024), 2);
  assert.equal(sizeFromResult({ sizeText: '12.34MB' }), 12.34);
  assert.equal(sizeFromResult({ videoSizeMb: 8.25 }), 8.25);

  const filled = await withVideoSizeMb({ title: 'demo', sizeText: '12.34MB', videoUrl: null });
  assert.equal(filled.videoSizeMb, 12.34);
  assert.equal(filled.sizeText, '12.34MB');

  const unknown = await withVideoSizeMb({ title: 'demo', videoUrl: null });
  assert.equal(unknown.videoSizeMb, null);
  assert.equal(unknown.sizeText, '');
});

test('开放接口响应返回本次消耗积分与账号剩余积分，且无 ok/status 字段', async () => {
  const created = await req('/admin/api/users', { method: 'POST', token: adminToken, body: { username: 'fielduser', password: 'secret123' } });
  assert.equal(created.status, 200);
  const userId = created.json.data.id;
  await req('/admin/api/users/' + userId, { method: 'POST', token: adminToken, body: { credits: 30 } });
  const userToken = (await req('/api/auth/login', { method: 'POST', body: { username: 'fielduser', password: 'secret123' } })).json.data.token;
  const key = (await req('/api/user/keys', { method: 'POST', token: userToken, body: { name: 'fields-key' } })).json.data.secret;

  // 成功调用（media.inspect 探测本地 HEAD 服务）
  const ok = await req('/api/v1/media/inspect', {
    method: 'POST', key,
    body: { url: `http://127.0.0.1:${localPort}/video.mp4`, platform: 'blbl' },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.code, 0);
  assert.equal(ok.json.ok, undefined, '真实响应不含 ok 字段');
  assert.equal(ok.json.status, undefined, '真实响应不含 status 字段');
  assert.equal(ok.json.meta.creditsCost, 1);
  assert.equal(ok.json.meta.creditsRemaining, 29);
  assert.equal(ok.json.data.contentLength, 12 * 1024 * 1024 + 512 * 1024);

  // 失败调用不扣费，仍返回剩余积分
  const fail = await req('/api/v1/media/parse', { method: 'POST', key, body: { text: 'https://unknown.invalid/xyz' } });
  assert.equal(fail.status, 422);
  assert.equal(fail.json.meta.creditsCost, 0);
  assert.equal(fail.json.meta.creditsRemaining, 29);
  assert.equal(fail.json.ok, undefined);
  assert.equal(fail.json.status, undefined);
});

test('响应示例与文档字段一致：包含 videoSizeMb / sizeText / creditsRemaining，不含 ok', () => {
  const ex = mediaParseApi.responseExample;
  assert.equal(ex.ok, undefined);
  assert.equal(ex.status, undefined);
  for (const k of ['source', 'platform', 'platformName', 'type', 'title', 'description', 'author', 'authorId',
    'avatar', 'duration', 'publishTime', 'sizeText', 'videoSizeMb', 'cover', 'videoUrl', 'videoList',
    'audioUrl', 'images', 'liveItems', 'music', 'stats', 'tags', 'subtitles', 'message', 'downloadHeaders', 'cached']) {
    assert.ok(k in ex.data, `示例 data 应包含 ${k}`);
  }
  assert.equal(typeof ex.data.videoSizeMb, 'number');
  assert.equal(typeof ex.meta.creditsCost, 'number');
  assert.equal(typeof ex.meta.creditsRemaining, 'number');
});
