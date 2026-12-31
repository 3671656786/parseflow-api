import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-alerts-'));
process.env.API_PLATFORM_DATA_DIR = TMP;
const store = await import('../src/store.mjs');
const billing = await import('../src/billing.mjs');
const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
test.after(async () => { try { (await import('../src/sqlite.mjs')).closeArchive(); } catch { /* ignore */ } fs.rmSync(TMP, { recursive: true, force: true }); });

test('后台可视化有效期配置生效：修改后按新天数入账', () => {
  const u = store.createUser({ username: 'ttl_user', password: 'pass123456' });
  store.updateSettings({ creditTtlDays: { checkin: 15, invite: 180, register: 45, plan: 20, other: 10 } });
  store.grantCredits(u.id, 10, 'checkin', '每日签到');
  const lot = store.creditLotsView(store.getUserById(u.id)).find((l) => l.source === 'checkin');
  assert.equal(lot.daysLeft, 15);
  assert.equal(store.getSettings().creditTtlDays.checkin, 15);
});

test('积分到期提醒：3 天 / 1 天各提醒一次，同日重复不触发', () => {
  const u = store.createUser({ username: 'alert_user', password: 'pass123456' });
  const soon = Date.now() + 2 * 86400_000;
  store.updateUser(u.id, {
    creditLots: [{ id: 'lot_soon', amount: 88, remaining: 88, expireAt: soon, source: 'checkin', note: '', createdAt: Date.now() }],
    credits: 88,
  });
  const fresh = store.getUserById(u.id);
  const a1 = store.checkCreditExpiryAlerts(fresh, Date.now());
  assert.equal(a1.length, 1);
  assert.equal(a1[0].days, 3);
  assert.equal(a1[0].amount, 88);
  const a2 = store.checkCreditExpiryAlerts(store.getUserById(u.id), Date.now());
  assert.equal(a2.length, 0, '同日不重复提醒');
  store.updateUser(u.id, { creditAlerts: {} });
  store.updateUser(u.id, { creditLots: [{ id: 'lot_soon', amount: 88, remaining: 88, expireAt: Date.now() + 12 * 3600_000, source: 'checkin', note: '', createdAt: Date.now() }] });
  const a3 = store.checkCreditExpiryAlerts(store.getUserById(u.id), Date.now());
  assert.equal(a3.length, 2, '1 天内到期同时触发 1 天与 3 天提醒');
});

test('套餐到期策略：降级 / 免费续期 / 仅提醒', () => {
  const past = Date.now() - 1000;
  const makeUser = (name) => {
    const u = store.createUser({ username: name, password: 'pass123456' });
    store.updateUser(u.id, {
      plan: { id: 'pro', name: '专业套餐', price: 99, creditsPerMonth: 500, startedAt: past, expiresAt: past, nextResetAt: past },
      creditLots: [],
      credits: 0,
    });
    return store.getUserById(u.id);
  };

  store.updateSettings({ planExpirePolicy: 'downgrade', freePlanCredits: 500 });
  const u1 = makeUser('policy_down');
  assert.equal(store.ensurePlanReset(u1), true);
  assert.equal(u1.plan.id, 'free');
  assert.equal(u1.plan.creditsPerMonth, 500);

  store.updateSettings({ planExpirePolicy: 'extend_free' });
  const u2 = makeUser('policy_ext');
  assert.equal(store.ensurePlanReset(u2), true);
  assert.equal(u2.plan.id, 'pro');
  assert.ok(u2.plan.expiresAt > Date.now());

  store.updateSettings({ planExpirePolicy: 'notify_only' });
  const u3 = makeUser('policy_notify');
  assert.equal(store.ensurePlanReset(u3), true);
  assert.equal(u3.plan.id, 'pro');
  assert.ok(u3.plan.expireNoticeAt > 0);
  store.updateSettings({ planExpirePolicy: 'downgrade' });
});

test('用量预测与低余额告警', () => {
  const u = store.createUser({ username: 'forecast_user', password: 'pass123456' });
  store.grantCredits(u.id, 100, 'other', '测试入账');
  const now = Date.now();
  store.chargeCredits(u.id, 70);
  billing.recordLedgerEntry(u.id, -70, 'API 调用：media.parse', 'ref');
  store.updateSettings({ lowCreditAlert: 200 });
  const f = billing.usageForecast(u.id, now);
  assert.equal(f.spent7d, 70);
  assert.equal(f.avgDaily, 10);
  assert.equal(f.estimatedDaysLeft, Math.round((f.balance / f.avgDaily) * 10) / 10);
  assert.equal(f.lowCredit, true);
  assert.equal(f.threshold, 200);
});

test('前端提供流水筛选/CSV 导出与有效期可视化配置', () => {
  assert.match(app, /data-action="export-ledger"/);
  assert.match(app, /id="ledgerFilter"/);
  assert.match(app, /id="ledgerType"/);
  assert.match(app, /data-ttl="\$\{k\}"/);
  assert.match(app, /id="planExpirePolicy"/);
  assert.match(app, /id="lowCreditAlert"/);
  assert.match(app, /cr\.alerts/);
  assert.match(app, /fc\.estimatedDaysLeft/);
});
