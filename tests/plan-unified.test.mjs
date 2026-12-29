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
});
