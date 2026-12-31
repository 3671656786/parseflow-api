import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { updateSettings, createUser, addTempIpBan, unbanIp, isIpBanned, listBannedIps, roundCredits, DEFAULT_SETTINGS } from '../src/store.mjs';
import { DEFAULT_GROUP, normalizeGroups, resolveUserGroup, effectiveUserQps, effectiveProxyThreads, proxyThreadMultiplier, bestDiscount, priceBreakdown, proxyCharge, directCharge, fmtDiscount } from '../src/pricing.mjs';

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
  assert.match(app, /cache: 'no-store'/);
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

test('账号 QPS 跟随全局：修改 defaultQps 后普通用户生效，历史 30 快照自动迁移', async () => {
  const settings = { defaultQps: 60, groups: [{ id: 'vip', name: 'VIP', rateLimit: 200, expiresAt: 0 }] };
  assert.equal(effectiveUserQps({ role: 'user', qps: 0 }, settings), 60);
  assert.equal(effectiveUserQps({ role: 'user', qps: 0, groupId: 'vip' }, settings), 200);
  assert.equal(effectiveUserQps({ role: 'user', qps: 120, qpsCustom: true }, settings), 120);
  assert.equal(effectiveUserQps({ role: 'admin', qps: 0 }, settings), 0);
  // 历史 qps=30 快照迁移为跟随全局（子进程隔离数据目录）
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-qps-'));
  try {
    const script = `
      import { createUser, updateUser, getUserById, migrateLegacyUserQps } from ${JSON.stringify(STORE)};
      const u1 = createUser({ username: 'olduser', password: 'pass123456' });
      updateUser(u1.id, { qps: 30 });
      const u2 = createUser({ username: 'customuser', password: 'pass123456' });
      updateUser(u2.id, { qps: 30, qpsCustom: true });
      const n = migrateLegacyUserQps();
      if (n !== 1 || getUserById(u1.id).qps !== 0 || getUserById(u2.id).qps !== 30) process.exit(2);
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: ROOT, env: { ...process.env, API_PLATFORM_DATA_DIR: tmp }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr || r.stdout);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('折扣支持按平台选择，与全局/用户组折扣取更优且不叠加', () => {
  const settings = {
    defaultQps: 30,
    discounts: [
      { id: 'd1', name: '抖音5折', multiplier: 0.5, platforms: ['抖音'], startsAt: 0, endsAt: 0 },
      { id: 'd2', name: '全局8折', multiplier: 0.8, platforms: [], startsAt: 0, endsAt: 0 },
    ],
  };
  const dy = { platformName: '抖音', platform: 'dy' };
  const ks = { platformName: '快手', platform: 'ks' };
  assert.equal(bestDiscount(settings, null, 'media.parse', Date.now(), dy).discountId, 'd1');
  assert.equal(bestDiscount(settings, null, 'media.parse', Date.now(), dy).multiplier, 0.5);
  assert.equal(bestDiscount(settings, null, 'media.parse', Date.now(), ks).discountId, 'd2');
  assert.equal(bestDiscount(settings, null, 'media.parse', Date.now()).discountId, 'd2');
  const p1 = priceBreakdown({ ...settings, apiCosts: { 'media.parse': 10 }, platformCosts: {} }, null, 'media.parse', dy);
  assert.equal(p1.originalCost, 10);
  assert.equal(p1.listedCost, 5);
  assert.equal(p1.discount, 0.5);
  // 用户组更优时覆盖平台折扣，不叠加
  const vip = { groupId: 'vip' };
  const p2 = priceBreakdown({ ...settings, apiCosts: { 'media.parse': 10 }, platformCosts: {}, groups: [{ id: 'vip', name: 'VIP', discount: 0.3, expiresAt: 0 }] }, vip, 'media.parse', dy);
  assert.equal(p2.discount, 0.3);
  assert.equal(p2.listedCost, 3);
});

test('代理下载两步式：先返回大小确认，再实时下载并显示进度与已消耗积分', () => {
  const api = fs.readFileSync(path.join(ROOT, 'src/server/user-api.mjs'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web/app.mjs'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'web/styles.css'), 'utf8');
  assert.match(api, /\/api\/user\/proxy-download\/info/);
  assert.match(api, /proxyFileName\(/);
  assert.match(api, /Content-Disposition.*filename="\$\{filename\}"/);
  assert.match(api, /filename\*=UTF-8/);
  assert.match(api, /Cache-Control.*no-store/);
  assert.match(app, /data-action="proxy-info"/);
  assert.match(app, /renderProxyProgress/);
  assert.match(app, /已消耗积分/);
  assert.match(css, /\.proxy-bar/);
});

test('折扣支持 0.0001 精度（0.8888 = 8.888 折）', () => {
  assert.equal(fmtDiscount(0.8888), '8.888 折');
  assert.equal(fmtDiscount(0.5), '5 折');
  const settings = { apiCosts: { 'media.parse': 10 }, discounts: [{ id: 'd', name: '精准折扣', multiplier: 0.8888, platforms: [], startsAt: 0, endsAt: 0 }] };
  const p = priceBreakdown(settings, null, 'media.parse', { platformName: '抖音' });
  assert.equal(p.discount, 0.8888);
  assert.equal(p.listedCost, 8.888);
});

test('代理下载支持 Range 分片重试与增量实时扣费', () => {
  const api = fs.readFileSync(path.join(ROOT, 'src', 'server', 'user-api.mjs'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  assert.match(api, /Accept-Ranges.*bytes/);
  assert.match(api, /rangeMatch/);
  assert.match(api, /proxyReadWithIdle/);
  assert.match(api, /PROXY_CHARGE_STEP/);
  assert.match(api, /chargeFor\(sent\)/);
  assert.match(app, /PROXY_CHUNK/);
  assert.match(app, /Range: `bytes=\$\{start\}-\$\{end\}`/);
  assert.match(app, /chargedBytes/);
  assert.match(app, /PROXY_THREAD_MULTIPLIER/);
  assert.match(app, /workerCount/);
});

test('多线程代理下载：普通用户上限 2、管理员组可设至 10、固定积分倍率', () => {
  assert.equal(effectiveProxyThreads({ role: 'user' }, { defaultQps: 30 }), 2);
  assert.equal(effectiveProxyThreads({ role: 'admin' }, { defaultQps: 30 }), 10);
  assert.equal(effectiveProxyThreads({ role: 'user', groupId: 'vip' }, { groups: [{ id: 'vip', name: 'VIP', proxyThreads: 8, expiresAt: 0 }] }), 2);
  assert.equal(effectiveProxyThreads({ role: 'admin', groupId: 'vip' }, { groups: [{ id: 'vip', name: 'VIP', proxyThreads: 5, expiresAt: 0 }] }), 5);
  assert.equal(proxyThreadMultiplier(1), 1);
  assert.equal(proxyThreadMultiplier(2), 1.02);
  assert.equal(proxyThreadMultiplier(3), 1.03);
  assert.equal(proxyThreadMultiplier(4), 1.04);
  assert.equal(proxyThreadMultiplier(5), 1.05);
  assert.equal(proxyThreadMultiplier(10), 1.1);
});

test('浏览器直连下载：0.1 积分/MB 服务费，原有代理保持 1 积分/MB', () => {
  assert.equal(DEFAULT_SETTINGS.proxyCreditPerMB, 1);
  assert.equal(DEFAULT_SETTINGS.directCreditPerMB, 0.1);
  assert.equal(directCharge(0, { directCreditPerMB: 0.1 }, null), 0);
  assert.equal(directCharge(1024 * 1024, { directCreditPerMB: 0.1 }, null), 0.1);
  assert.equal(directCharge(10 * 1024 * 1024, { directCreditPerMB: 0.1 }, null), 1);
  assert.equal(directCharge(1024 * 1024, { proxyCreditPerMB: 1, directCreditPerMB: 0.1 }, null), 0.1, '直连不串用代理费率');
  assert.equal(proxyCharge(1024 * 1024, { proxyCreditPerMB: 1, directCreditPerMB: 0.1 }, null), 1, '原有代理费率不变');
  assert.equal(directCharge(1024 * 1024, { directCreditPerMB: 0.1, groups: [{ id: 'vip', name: 'VIP', discount: 0.5, expiresAt: 0 }] }, { groupId: 'vip' }), 0.05);
});

test('浏览器直连下载：服务端只校验直链并按文件大小收服务费，不中转文件；原有代理保留', () => {
  const api = fs.readFileSync(path.join(ROOT, 'src', 'server', 'user-api.mjs'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const storeSrc = fs.readFileSync(path.join(ROOT, 'src', 'store.mjs'), 'utf8');
  const auth = fs.readFileSync(path.join(ROOT, 'src', 'server', 'auth-api.mjs'), 'utf8');
  assert.match(api, /\/api\/user\/proxy-download\/direct/);
  assert.match(api, /proxyFetchUpstream\(rawUrl, '', 'GET'/);
  assert.match(api, /directCharge\(contentLen, st, user\)/);
  assert.match(api, /浏览器直连下载服务费/);
  assert.match(api, /mode: 'direct'/);
  assert.match(api, /\/api\/user\/proxy-download\?/);
  assert.match(api, /directSupported/);
  assert.match(api, /directBlockedReason/);
  assert.match(app, /data-action="direct-start"/);
  assert.match(app, /startDirectDownload/);
  assert.match(app, /mode: 'cors'/);
  assert.match(app, /data-action="proxy-start"/);
  assert.match(app, /info\.directSupported === false/);
  assert.match(app, /r\.code === 42204/);
  assert.match(app, /switchProxy/);
  assert.match(app, /代理下载（推荐）/);
  assert.match(storeSrc, /directCreditPerMB: 0\.1/);
  assert.match(storeSrc, /proxyCreditPerMB: 1/);
  assert.match(auth, /directCreditPerMB: s\.directCreditPerMB \?\? 0\.1/);
});

test('网页不提供在线重启入口（避免脱离 PM2 拉起进程）', () => {
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'src', 'main.mjs'), 'utf8');
  const adminApi = fs.readFileSync(path.join(ROOT, 'src', 'server', 'admin-api.mjs'), 'utf8');
  assert.doesNotMatch(app, /sys-restart|system\/restart/);
  assert.doesNotMatch(main, /__parseflowRestart/);
  assert.doesNotMatch(adminApi, /system\/restart/);
});
