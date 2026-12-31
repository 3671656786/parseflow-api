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
    env: { ...process.env, OTP_REDIS_ENABLED: 'false', API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT), API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_PASSWORD: 'test123456' },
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
  assert.ok(Array.isArray(j.data?.items) && j.data.items.length >= 6);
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
  assert.match(css, /\.notif-panel/);
  assert.match(css, /\.rank-grid/);
});

test('PM2 配置与运维菜单/脚本接入正常（Linux + Windows）', () => {
  const eco = fs.readFileSync(path.join(ROOT, 'ecosystem.config.cjs'), 'utf8');
  assert.match(eco, /parseflow-api/);
  assert.match(eco, /src', 'main\.mjs'/);
  assert.match(eco, /PM2_LOG_DIR/);
  const control = fs.readFileSync(path.join(ROOT, 'scripts', 'control.js'), 'utf8');
  assert.match(control, /pm2AppInfo/);
  assert.match(control, /start-pm2/);
  assert.match(control, /ecosystem\.config\.cjs/);
  const menu = fs.readFileSync(path.join(ROOT, 'scripts', 'menu.js'), 'utf8');
  assert.match(menu, /PM2/);
  assert.match(menu, /start-pm2/);
  const sh = fs.readFileSync(path.join(ROOT, 'onekey.sh'), 'utf8');
  assert.match(sh, /start-pm2/);
  assert.match(sh, /pm2-status/);
  const bat = fs.readFileSync(path.join(ROOT, 'onekey.bat'), 'utf8');
  assert.match(bat, /:PM2/);
  // 安全更新：不包含强制覆盖命令
  const controlSh = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  assert.doesNotMatch(controlSh, /git reset --hard/);
  const batInstall = fs.readFileSync(path.join(ROOT, 'install.bat'), 'utf8');
  assert.doesNotMatch(batInstall, /git reset --hard/);
  const maint = fs.readFileSync(path.join(ROOT, 'src', 'maintenance.mjs'), 'utf8');
  assert.match(maint, /--ff-only/);
  assert.match(maint, /backupData/);
  // 日志目录独立于 data
  const cfg = fs.readFileSync(path.join(ROOT, 'src', 'config.mjs'), 'utf8');
  assert.match(cfg, /LOG_DIR/);
  assert.match(cfg, /'logs'/);
  const logRef = fs.readFileSync(path.join(ROOT, 'scripts', 'control.js'), 'utf8');
  assert.match(logRef, /LOG_DIR/);
});

test('kakake 插件配置钩子齐全（可直接安装到咔咔珂）', async () => {
  const mod = await import('../integrations/kakake-plugin/GF-plugin-parseflow/index.mjs');
  assert.ok(Array.isArray(mod.plugin_config_schema));
  assert.equal(typeof mod.plugin_get_config, 'function');
  assert.equal(typeof mod.plugin_set_config, 'function');
  assert.equal(typeof mod.plugin_on_config_change, 'function');
  const keys = mod.plugin_config_schema.map((x) => x.key);
  for (const k of ['baseUrl', 'apiKey', 'trigger', 'showRawLinks']) assert.ok(keys.includes(k), k);
});
