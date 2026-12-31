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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'parseflow-cache-'));
let child;

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('服务启动超时');
}

async function get(p, headers = {}) {
  const pathname = p.startsWith('./') ? '/' + p.slice(2) : p;
  const res = await fetch(`${BASE}${pathname}`, { headers });
  return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
}

test.before(async () => {
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: { ...process.env, OTP_REDIS_ENABLED: 'false', API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT), API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_PASSWORD: 'test123456' },
    stdio: 'ignore',
  });
  await waitReady();
});

test.after(() => {
  child?.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('HTML 注入内容哈希，未变更回访返回 304 零响应体', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control') || '', /no-cache/);
  const html = r.body.toString('utf8');
  assert.match(html, /href="\.\/styles\.css\?v=[a-f0-9]{10}"/);
  assert.match(html, /href="\.\/design-tokens\.css\?v=[a-f0-9]{10}"/);
  assert.match(html, /src="\.\/app\.mjs\?v=[a-f0-9]{10}"/);
  const etag = r.headers.get('etag');
  assert.ok(etag);
  const r2 = await get('/', { 'If-None-Match': etag });
  assert.equal(r2.status, 304);
  assert.equal(r2.body.length, 0);
});

test('带版本 JS/CSS 永久缓存，模块内相对导入同步版本化', async () => {
  const html = (await get('/')).body.toString('utf8');
  const appUrl = html.match(/src="(\.\/app\.mjs\?v=[a-f0-9]{10})"/)[1];
  const cssUrl = html.match(/href="(\.\/styles\.css\?v=[a-f0-9]{10})"/)[1];

  const app = await get(appUrl);
  assert.equal(app.status, 200);
  assert.equal(app.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.match(app.body.toString('utf8'), /from '\.\/i18n\.js\?v=[a-f0-9]{10}'/);

  const css = await get(cssUrl);
  assert.equal(css.status, 200);
  assert.equal(css.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  const r304 = await get(cssUrl, { 'If-None-Match': css.headers.get('etag') });
  assert.equal(r304.status, 304);
  assert.equal(r304.body.length, 0);

  const unversioned = await get('/styles.css');
  assert.equal(unversioned.headers.get('cache-control'), 'no-cache, must-revalidate');
});

test('图片/附件永久缓存，回访 304 零流量', async () => {
  const img = path.join(ROOT, 'web', `__cache_probe_${process.pid}.png`);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(img, png);
  try {
    const name = path.basename(img);
    const r = await get('/' + name);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(r.headers.get('content-type'), 'image/png');
    const r2 = await get('/' + name, { 'If-None-Match': r.headers.get('etag') });
    assert.equal(r2.status, 304);
    assert.equal(r2.body.length, 0);
  } finally {
    fs.rmSync(img, { force: true });
  }
});

test('仅改动文件哈希变化，其他资源哈希保持不变', async () => {
  const target = path.join(ROOT, 'web', 'i18n.js');
  const original = fs.readFileSync(target);
  const before = (await get('/')).body.toString('utf8');
  const beforeApp = before.match(/src="(\.\/app\.mjs\?v=[a-f0-9]{10})"/)[1];
  const beforeCss = before.match(/href="(\.\/styles\.css\?v=[a-f0-9]{10})"/)[1];
  const beforeI18n = (await get(beforeApp)).body.toString('utf8').match(/from '(\.\/i18n\.js\?v=[a-f0-9]{10})'/)[1];
  try {
    fs.writeFileSync(target, original.toString('utf8') + '\n// hash probe\n');
    const after = (await get('/')).body.toString('utf8');
    const afterApp = after.match(/src="(\.\/app\.mjs\?v=[a-f0-9]{10})"/)[1];
    const afterCss = after.match(/href="(\.\/styles\.css\?v=[a-f0-9]{10})"/)[1];
    const afterI18n = (await get(afterApp)).body.toString('utf8').match(/from '(\.\/i18n\.js\?v=[a-f0-9]{10})'/)[1];
    assert.notEqual(afterI18n, beforeI18n, '改动文件版本应变化');
    assert.equal(afterCss, beforeCss, '未改动 CSS 版本应不变');
    assert.equal((await get('/' + afterI18n.replace(/^\.\//, ''))).status, 200);
  } finally {
    fs.writeFileSync(target, original);
  }
});

test('文档类 JSON 与 SDK 协商缓存生效', async () => {
  for (const p of ['/openapi.json', '/postman.json', '/status-codes.json', '/api/tutorials?lang=zh']) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    const r2 = await get(p, { 'If-None-Match': r.headers.get('etag') });
    assert.equal(r2.status, 304, p);
    assert.equal(r2.body.length, 0, p);
  }
});
