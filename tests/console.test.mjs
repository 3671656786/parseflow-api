import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 19400 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'parseflow-console-'));
let child;

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* not ready */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('服务启动超时');
}

test.before(async () => {
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: { ...process.env, API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT), API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_PASSWORD: 'test123456' },
    stdio: 'ignore',
  });
  await waitReady();
});

test.after(() => {
  child?.kill();
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('前台、用户中心、管理后台为独立页面', async () => {
  const pages = [['/', 'home'], ['/user', 'user'], ['/admin', 'admin']];
  for (const [url, page] of pages) {
    const r = await fetch(`${BASE}${url}`);
    assert.equal(r.status, 200, url);
    const html = await r.text();
    assert.match(html, new RegExp(`data-page="${page}"`), url);
    assert.match(html, /id="sidebarNav"/);
    assert.match(html, /id="menuToggle"/);
    assert.doesNotMatch(html, /\bok: true/);
  }
});

test('教程接口遵循统一信封并支持 304', async () => {
  const r = await fetch(`${BASE}/api/tutorials?lang=zh`);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(Array.isArray(j.data?.items) && j.data.items.length >= 8);
  assert.equal('ok' in j, false);
  const r2 = await fetch(`${BASE}/api/tutorials?lang=zh`, { headers: { 'If-None-Match': r.headers.get('etag') } });
  assert.equal(r2.status, 304);
});

test('后端依赖声明与自动安装脚本就位', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.dependencies && pkg.dependencies.dotenv);
  assert.ok(pkg.scripts.deps.includes('npm install'));
  assert.ok(pkg.scripts['deps:update'].includes('npm update'));
  const control = fs.readFileSync(path.join(ROOT, 'scripts', 'control.js'), 'utf8');
  assert.match(control, /installDeps\(\)/);
  assert.match(control, /npm.*install/);
  const installSh = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  assert.match(installSh, /npm install --omit=dev/);
});

test('密钥掩码精简且支持密码校验后找回', async () => {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test123456' }),
  }).then((r) => r.json());
  const token = login.data.token;
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const created = await fetch(`${BASE}/api/user/keys`, {
    method: 'POST', headers: auth, body: JSON.stringify({ name: 'security-probe' }),
  }).then((r) => r.json());
  const { secret, key } = created.data;
  assert.match(key.mask, /^apk_[a-f0-9]{4}••••$/, '掩码不应出现大量星号');
  assert.ok(key.mask.length <= 12);

  const bad = await fetch(`${BASE}/api/user/keys/${key.id}/reveal`, {
    method: 'POST', headers: auth, body: JSON.stringify({ password: 'wrong' }),
  });
  assert.equal(bad.status, 403);
  const good = await fetch(`${BASE}/api/user/keys/${key.id}/reveal`, {
    method: 'POST', headers: auth, body: JSON.stringify({ password: 'test123456' }),
  });
  assert.equal(good.status, 200);
  assert.equal((await good.json()).data.secret, secret);
});

test('管理员可按接口设置积分并批量生效', async () => {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'test123456' }),
  }).then((r) => r.json());
  const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.data.token}` };
  const save = await fetch(`${BASE}/admin/api/settings`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ apiCosts: { 'media.parse': 3, 'media.batch': 6, 'media.inspect': 2 } }),
  });
  assert.equal(save.status, 200);
  const state = await fetch(`${BASE}/admin/api/state`, { headers: auth }).then((r) => r.json());
  assert.equal(state.data.settings.apiCosts['media.parse'], 3);
  assert.equal(state.data.settings.apiCosts['media.batch'], 6);
  assert.equal(state.data.settings.apiCosts['media.inspect'], 2);
});

test('控制台响应式断点齐全', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'styles.css'), 'utf8');
  for (const bp of ['860px', '600px', '1180px', '960px']) {
    assert.match(css, new RegExp(`max-width: ${bp}`));
  }
  assert.match(css, /\.sidebar\.open/);
});
