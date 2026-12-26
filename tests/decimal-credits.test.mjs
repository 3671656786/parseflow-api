import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { roundCredits } from '../src/store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = pathToFileURL(path.join(ROOT, 'src', 'store.mjs')).href;
const BILLING = pathToFileURL(path.join(ROOT, 'src', 'billing.mjs')).href;

function isolated(code, tmp, extra = {}) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp, API_PLATFORM_ADMIN_USERNAME: '', API_PLATFORM_ADMIN_PASSWORD: '', ...extra },
  });
}

test('积分精度统一为 0.0001 且消除浮点误差', () => {
  assert.equal(roundCredits(0.1 + 0.2), 0.3);
  assert.equal(roundCredits(1.005), 1.005);
  assert.equal(roundCredits(0.0001 * 3), 0.0003);
  assert.equal(roundCredits(0.00005), 0.0001);
  assert.equal(roundCredits('0.0001'), 0.0001);
  assert.equal(roundCredits(-0.001), -0.001);
  assert.equal(roundCredits(-0.00001), 0);
  assert.equal(roundCredits(-3), -3);
  assert.equal(roundCredits('abc'), 0);
});

test('设置、定价与扣费均支持 0.01 精度', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-decimal-'));
  try {
    const r = isolated(`
      import { updateSettings, getSettings, apiCost, effectiveCost, minApiCost, createUser, chargeCredits, usableCredits } from ${JSON.stringify(STORE)};
      const st = updateSettings({
        defaultCredits: 1.55, creditCostPerCall: 0.01, webhookCostPerDelivery: 0.02,
        apiCosts: { 'media.parse': 0.25, 'media.batch': 0.5 },
        platformCosts: { '抖音': 0.33 },
        checkinMin: 0.1, checkinMax: 0.99,
      });
      const u = createUser({ username: 'dec_user', password: 'pass123456' });
      const before = usableCredits(u.id);
      const c1 = chargeCredits(u.id, 0.01);
      const c2 = chargeCredits(u.id, 0.33);
      const cost = effectiveCost(getSettings(), 'media.parse', { platformName: '抖音' });
      console.log(JSON.stringify({
        st: { defaultCredits: st.defaultCredits, creditCostPerCall: st.creditCostPerCall, webhookCostPerDelivery: st.webhookCostPerDelivery, checkinMin: st.checkinMin, checkinMax: st.checkinMax },
        api: apiCost(getSettings(), 'media.parse'),
        batch: apiCost(getSettings(), 'media.batch'),
        cost, min: minApiCost(getSettings(), 'media.parse'),
        before, after: c2.balance, c1: c1.balance,
      }));
    `, tmp);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.equal(d.st.defaultCredits, 1.55);
    assert.equal(d.st.creditCostPerCall, 0.01);
    assert.equal(d.st.webhookCostPerDelivery, 0.02);
    assert.equal(d.st.checkinMin, 0.1);
    assert.equal(d.st.checkinMax, 0.99);
    assert.equal(d.api, 0.25);
    assert.equal(d.batch, 0.5);
    assert.equal(d.cost, 0.33);
    assert.equal(d.min, 0.25);
    assert.equal(d.before, 1.55);
    assert.equal(d.c1, 1.54);
    assert.equal(d.after, 1.21);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('兑换码奖励与积分流水支持 0.01 精度', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-decimal-invite-'));
  try {
    const r = isolated(`
      import { createUser, getUserByName } from ${JSON.stringify(STORE)};
      import { createInvite, redeemInvite, billing } from ${JSON.stringify(BILLING)};
      const u = createUser({ username: 'dec_inv', password: 'pass123456' });
      const inv = createInvite({ code: 'DEC-001', credits: 0.05, maxUses: 1, perUserLimit: 1 });
      const res = redeemInvite(u.id, inv.code);
      const b = billing();
      console.log(JSON.stringify({ ok: res.ok, credits: res.credits, balance: getUserByName('dec_inv').credits, ledgerDelta: b.ledger[0]?.delta }));
    `, tmp);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.equal(d.ok, true);
    assert.equal(d.credits, 0.05);
    assert.equal(d.balance, 100.05);
    assert.equal(d.ledgerDelta, 0.05);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('前端批量填充支持勾选指定项与 0.01 精度', () => {
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  assert.match(app, /function batchSelectedKeys/);
  assert.match(app, /data-batch-all="api"/);
  assert.match(app, /data-batch-all="platform"/);
  assert.match(app, /clear-selected-platform-cost/);
  assert.match(app, /step="0\.0001"/);
});
