import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-credits-'));
process.env.API_PLATFORM_DATA_DIR = TMP;
const store = await import('../src/store.mjs');
const { ledger } = await import('../src/billing.mjs');

test('积分分批有效期：签到7天 / 邀请90天 / 注册90天 / 套餐及其他30天', () => {
  const u = store.createUser({ username: 'expiry_user', password: 'pass123456' });
  const reg = store.getUserById(u.id);
  assert.equal(store.creditLotsView(reg).length, 1);
  assert.equal(store.creditLotsView(reg)[0].source, 'register');
  assert.equal(Math.round((store.creditLotsView(reg)[0].expireAt - Date.now()) / 86400_000), 90);

  ledger(u.id, 10, '每日签到');
  ledger(u.id, 20, '邀请注册奖励');
  ledger(u.id, 30, '兑换码');
  ledger(u.id, 40, '套餐开通赠送');
  const lots = store.creditLotsView(store.getUserById(u.id));
  const bySource = Object.fromEntries(lots.map((l) => [l.source, l]));
  assert.equal(Math.round((bySource.checkin.expireAt - Date.now()) / 86400_000), 7);
  assert.equal(Math.round((bySource.invite.expireAt - Date.now()) / 86400_000), 90);
  assert.equal(Math.round((bySource.other.expireAt - Date.now()) / 86400_000), 30);
  assert.equal(Math.round((bySource.plan.expireAt - Date.now()) / 86400_000), 30);
});

test('FIFO 优先扣最早到期批次，过期批次不可使用', () => {
  const u = store.createUser({ username: 'fifo_user', password: 'pass123456' });
  store.updateUser(u.id, { credits: 0, creditLots: [] });
  const now = Date.now();
  store.updateUser(u.id, {
    creditLots: [
      { id: 'a', amount: 10, remaining: 10, expireAt: now - 1000, source: 'checkin', createdAt: now },
      { id: 'b', amount: 20, remaining: 20, expireAt: now + 3600_000, source: 'checkin', createdAt: now },
      { id: 'c', amount: 30, remaining: 30, expireAt: now + 86400_000, source: 'invite', createdAt: now },
    ],
  });
  assert.equal(store.usableCredits(u.id), 50);
  const r = store.chargeCredits(u.id, 25);
  assert.equal(r.ok, true);
  assert.equal(r.balance, 25);
  const lots = Object.fromEntries(store.creditLotsView(store.getUserById(u.id)).map((l) => [l.id, l]));
  assert.equal(lots.a.status, 'expired');
  assert.equal(lots.b.remaining, 0);
  assert.equal(lots.c.remaining, 25);
  assert.equal(store.chargeCredits(u.id, 26).ok, false);
});

test('兼容旧数据库：历史永久积分统一迁移为 90 天有效期', () => {
  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-legacy-'));
  fs.writeFileSync(path.join(oldDir, 'db.json'), JSON.stringify({
    settings: {},
    users: [{ id: 'old1', username: 'legacy', passwordSalt: 's', passwordHash: 'h', credits: 888.8888 }],
  }));
  const prev = process.env.API_PLATFORM_DATA_DIR;
  process.env.API_PLATFORM_DATA_DIR = oldDir;
  try {
    const script = `
      const s = await import(${JSON.stringify(new URL('../src/store.mjs', import.meta.url).href)});
      const n = s.migrateLegacyCredits();
      const u = s.getUserById('old1');
      const l = s.creditLotsView(u)[0];
      console.log(JSON.stringify({ n, credits: u.credits, source: l.source, days: Math.round((l.expireAt - Date.now()) / 86400_000) }));
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
      env: { ...process.env, API_PLATFORM_DATA_DIR: oldDir }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim());
    assert.equal(out.n, 1);
    assert.equal(out.credits, 888.8888);
    assert.equal(out.source, 'legacy');
    assert.equal(out.days, 90);
  } finally {
    process.env.API_PLATFORM_DATA_DIR = prev;
    fs.rmSync(oldDir, { recursive: true, force: true });
  }
});

test('套餐开通与每月月初重置积分', () => {
  const u = store.createUser({ username: 'plan_user', password: 'pass123456' });
  const now = Date.now();
  const d = new Date(now + 8 * 3600_000);
  const nextMonth = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - 8 * 3600_000;
  store.updateUser(u.id, {
    credits: 0, creditLots: [],
    plan: { id: 'pro', name: '专业套餐', price: 0, creditsPerMonth: 100, startedAt: now, expiresAt: nextMonth + 86400_000 * 40, nextResetAt: now },
  });
  assert.equal(store.ensurePlanReset(store.getUserById(u.id), now), true);
  assert.equal(store.usableCredits(u.id), 100);
  // 模拟次月月初，重置前先把上期余额用掉 30
  store.chargeCredits(u.id, 30);
  assert.equal(store.usableCredits(u.id), 70);
  assert.equal(store.ensurePlanReset(store.getUserById(u.id), nextMonth + 1000), true);
  assert.equal(store.usableCredits(u.id), 100);
  const lots = store.creditLotsView(store.getUserById(u.id)).filter((l) => l.source === 'plan');
  assert.equal(lots.filter((l) => l.status === 'active').length, 1);
});

test.after(async () => {
  try { (await import('../src/sqlite.mjs')).closeArchive(); } catch { /* ignore */ }
  fs.rmSync(TMP, { recursive: true, force: true });
});
