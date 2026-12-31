import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-plan-'));
process.env.API_PLATFORM_DATA_DIR = TMP;

const store = await import('../src/store.mjs');
const billing = await import('../src/billing.mjs');
const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');

test.after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });

test('套餐唯一数据源：默认免费套餐 500 积分且可自由修改', () => {
  const st = store.getSettings();
  assert.equal('plans' in st, false, '设置不再保留重复套餐列表');
  assert.equal(st.freePlanCredits, 500);
  const free = billing.billing().plans.find((p) => p.id === 'free');
  assert.equal(free.credits, 500);
  assert.equal(free.name, '免费套餐');

  billing.savePlan({ id: 'free', name: '免费套餐', credits: 888, price: 0, validityDays: 0, enabled: true });
  assert.equal(billing.billing().plans.find((p) => p.id === 'free').credits, 888);
  assert.equal(store.getSettings().freePlanCredits, 888);
});

test('新增 / 修改 / 删除套餐并清除用户套餐权限', () => {
  billing.savePlan({ id: 'plan_vip', name: 'VIP 套餐', credits: 12345, price: 9.9, validityDays: 90, enabled: true });
  const plans = billing.billing().plans;
  assert.equal(plans.find((p) => p.id === 'plan_vip').name, 'VIP 套餐');
  assert.equal(plans.find((p) => p.id === 'plan_vip').credits, 12345);

  const u = store.createUser({ username: 'plan_user', password: 'pass123456' });
  store.updateUser(u.id, {
    plan: { id: 'plan_vip', name: 'VIP 套餐', price: 9.9, creditsPerMonth: 12345, startedAt: Date.now(), expiresAt: 0, nextResetAt: Date.now() },
  });
  assert.equal(store.getUserById(u.id).plan.id, 'plan_vip');

  const r = billing.deletePlan('plan_vip');
  assert.equal(r.ok, true);
  assert.equal(r.cleared, 1);
  assert.equal(store.getUserById(u.id).plan.id, 'free');
  assert.equal(store.getUserById(u.id).plan.creditsPerMonth, 888);
  assert.equal(billing.deletePlan('free').ok, false, '免费套餐不可删除');
});

test('旧库免费套餐（0 / 100 积分）一次性迁移到 500', () => {
  const f = path.join(TMP, 'core', 'billing.json');
  const b = JSON.parse(fs.readFileSync(f, 'utf8'));
  b.plans = b.plans.map((p) => p.id === 'free' ? { ...p, credits: 100, name: '基础体验' } : p);
  delete b.freePlanMigrated;
  fs.writeFileSync(f, JSON.stringify(b));
  const old = billing.billing();
  assert.equal(old.plans.find((p) => p.id === 'free').credits, 500);
  assert.equal(old.plans.find((p) => p.id === 'free').name, '免费套餐');
  const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.equal(raw.freePlanMigrated, true, '迁移结果已落盘，不会重复覆盖后续修改');
});

test('前端统一套餐源、权限清除与天气在线体验', () => {
  assert.match(app, /bill\.allPlans \|\| bill\.plans \|\| state\.publicSettings\?\.plans/);
  assert.doesNotMatch(app, /state\.adminState\?\.settings\?\.plans/);
  assert.match(app, /data-action="clear-user-perms"/);
  assert.match(app, /data-action="add-plan"/);
  assert.match(app, /data-action="delete-plan"/);
  assert.match(app, /tryApi === 'weather'/);
  assert.match(app, /\/api\/weather\?\$\{qs\}/);
  assert.match(app, /registerDays \?\? 90/);
  assert.match(app, /plan\?\.creditsPerMonth \?\? plan\?\.credits \?\? freePlan\?\.credits/);
});

test('积分状态卡片：无显式套餐时按默认免费套餐展示每月套餐积分（不为 0）', async () => {
  const { spawn } = await import('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-credits-plan-'));
  const port = 8897;
  const child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env, OTP_REDIS_ENABLED: 'false',
      API_PLATFORM_DATA_DIR: tmp,
      API_PLATFORM_PORT: String(port),
      API_PLATFORM_ADMIN_USERNAME: 'admin',
      API_PLATFORM_ADMIN_PASSWORD: 'planPass123',
    },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(base + '/health')).ok) { ready = true; break; } } catch { /* wait */ }
      await new Promise((r) => setTimeout(r, 120));
    }
    assert.equal(ready, true, '隔离服务启动成功');
    const login = await (await fetch(base + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'planPass123' }),
    })).json();
    const token = login.data?.token;
    assert.ok(token, '管理员登录成功');
    const res = await (await fetch(base + '/api/user/credits', {
      headers: { Cookie: `ap_session=${token}` },
    })).json();
    const free = res.data.plans.find((p) => p.id === 'free');
    assert.equal(free.credits, 500);
    assert.equal(res.data.plan.isDefault, true);
    assert.equal(res.data.plan.creditsPerMonth, free.credits, '无显式套餐时每月套餐积分与免费套餐配置一致');
    assert.notEqual(res.data.plan.creditsPerMonth, 0);
  } finally {
    child.kill('SIGTERM');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
