import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { updateSettings, createUser, addTempIpBan, unbanIp, isIpBanned, listBannedIps, roundCredits } from '../src/store.mjs';
import { DEFAULT_GROUP, normalizeGroups, resolveUserGroup, bestDiscount, priceBreakdown, proxyCharge } from '../src/pricing.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = pathToFileURL(path.join(ROOT, 'src', 'store.mjs')).href;
const PRICING = pathToFileURL(path.join(ROOT, 'src', 'pricing.mjs')).href;

function isolated(code, tmp, extra = {}) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp, API_PLATFORM_ADMIN_USERNAME: '', API_PLATFORM_ADMIN_PASSWORD: '', ...extra },
  });
}

test('自动封禁 1 小时后到期，管理员可手动提前解除', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ipban-'));
  try {
    const r = isolated(`
      import { addTempIpBan, isIpBanned, unbanIp, updateSettings, listBannedIps } from ${JSON.stringify(STORE)};
      addTempIpBan('1.2.3.4', 3600_000);
      const before = isIpBanned('1.2.3.4');
      const item = listBannedIps().find((x) => x.ip === '1.2.3.4');
      const manual = unbanIp('1.2.3.4');
      const after = isIpBanned('1.2.3.4');
      updateSettings({ ipBanExpires: { '5.6.7.8': Date.now() - 1000 } });
      const expired = isIpBanned('5.6.7.8');
      console.log(JSON.stringify({ before, remainingMin: Math.round(item.remainingMs / 60000), manual, after, expired }));
    `, tmp);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.equal(d.before, true);
    assert.equal(d.remainingMin, 60);
    assert.equal(d.manual.ok, true);
    assert.equal(d.after, false);
    assert.equal(d.expired, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('用户组：专属折扣/限流/并发/到期时间，到期自动回退默认组', () => {
  const settings = {
    groups: [
      { id: 'vip', name: 'VIP', discount: 0.7, rateLimit: 600, concurrency: 5, dailyCalls: 1000, dailyCredits: 500, maxKeys: 10, expiresAt: Date.now() + 3600_000 },
      { id: 'expired', name: '过期组', discount: 0.2, expiresAt: Date.now() - 1000 },
    ],
  };
  const vip = { id: 'u1', groupId: 'vip', role: 'user' };
  assert.equal(resolveUserGroup(settings, vip).discount, 0.7);
  assert.equal(resolveUserGroup(settings, vip).concurrency, 5);
  assert.equal(resolveUserGroup(settings, { id: 'u2', groupId: 'expired' }).id, 'default');
  assert.equal(resolveUserGroup(settings, { id: 'u3' }).id, 'default');
  assert.equal(resolveUserGroup(settings, { id: 'u3' }).concurrency, 5);
  assert.equal(DEFAULT_GROUP.concurrency, 5);
  assert.ok(normalizeGroups(settings).length === 2);
});

test('全局折扣与用户组折扣不叠加，取折扣更高者；缓存为实时价 5%', () => {
  const settings = {
    creditCostPerCall: 1,
    apiCosts: { 'media.parse': 1 },
    cacheCostFactor: 0.05,
    groups: [{ id: 'vip', name: 'VIP', discount: 0.8, expiresAt: 0 }],
    discounts: [
      { id: 'd1', name: '全局5折', multiplier: 0.5, apiIds: [], startsAt: 0, endsAt: Date.now() + 3600_000 },
    ],
  };
  const user = { id: 'u1', groupId: 'vip', role: 'user' };
  // 全局 5 折优于用户组 8 折 → 取 0.5，不叠加成 0.4
  assert.equal(bestDiscount(settings, user, 'media.parse').multiplier, 0.5);
  assert.equal(bestDiscount(settings, user, 'media.parse').source, 'global');
  // 指定接口折扣
  const settings2 = { ...settings, discounts: [{ id: 'd2', name: '批量8折', multiplier: 0.8, apiIds: ['media.batch'], startsAt: 0, endsAt: 0 }] };
  assert.equal(bestDiscount(settings2, user, 'media.parse').multiplier, 0.8);
  assert.equal(bestDiscount(settings2, user, 'media.parse').source, 'group');
  assert.equal(bestDiscount(settings2, user, 'media.batch').multiplier, 0.8);
  // 价格明细：原价 1 → 现价 0.5 → 缓存 0.025
  const normal = priceBreakdown(settings, user, 'media.parse');
  const cached = priceBreakdown(settings, user, 'media.parse', null, { cached: true });
  assert.equal(normal.originalCost, 1);
  assert.equal(normal.listedCost, 0.5);
  assert.equal(normal.cost, 0.5);
  assert.equal(cached.cost, 0.025);
  assert.equal(cached.cached, true);
  assert.equal(cached.discountSource, 'global');
});

test('代理下载按实际字节精确扣费到 0.0001，不预扣、不多扣', () => {
  assert.equal(proxyCharge(0, { proxyCreditPerMB: 1 }, null), 0);
  assert.equal(proxyCharge(1024 * 1024, { proxyCreditPerMB: 1 }, null), 1);
  assert.equal(proxyCharge(1049, { proxyCreditPerMB: 1 }, null), roundCredits(1049 / 1048576));
  assert.ok(proxyCharge(1049, { proxyCreditPerMB: 1 }, null) <= 0.001);
  // 用户组折扣生效
  assert.equal(proxyCharge(1024 * 1024, { proxyCreditPerMB: 1, groups: [{ id: 'vip', name: 'VIP', discount: 0.5, expiresAt: 0 }] }, { groupId: 'vip' }), 0.5);
});

test('缓存系数自动更新展示，视频代理下载全程禁用缓存', () => {
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const userApi = fs.readFileSync(path.join(ROOT, 'src', 'server', 'user-api.mjs'), 'utf8');
  assert.match(app, /function tickAutoCacheFactor/);
  assert.match(app, /id="autoCacheFactor"/);
  assert.match(app, /_t=\$\{Date\.now\(\)\}/);
  assert.match(userApi, /Cache-Control.*no-store, no-cache/);
  assert.match(userApi, /X-Accel-Buffering.*no/);
  assert.match(userApi, /Pragma.*no-cache/);
});

test('积分精度达到 0.0001 且压测默认 10000', () => {
  assert.equal(roundCredits(0.0001), 0.0001);
  assert.equal(roundCredits(0.00015), 0.0002);
  const stress = fs.readFileSync(path.join(ROOT, 'scripts', 'stress-test.mjs'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(stress, /process\.argv\[2\] \|\| 10000/);
  assert.match(pkg.scripts.stress, /10000/);
});
