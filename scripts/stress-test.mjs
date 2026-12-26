/**
 * 高并发压力测试（零依赖）：
 * 多用户注册/登录、并发 Key 创建、高并发开放 API 调用、并发积分扣减一致性、
 * 并发兑换码防超发、教程 ZIP 限流与恢复能力。
 * 运行：node scripts/stress-test.mjs [并发数=10000]
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOTAL = Math.max(100, Number(process.argv[2] || 10000));
const BATCH = Math.max(50, Number(process.env.STRESS_BATCH || 500));
async function runBatched(total, batch, fn) {
  const out = [];
  for (let i = 0; i < total; i += batch) {
    const part = await Promise.all(Array.from({ length: Math.min(batch, total - i) }, (_, j) => fn(i + j)));
    out.push(...part);
  }
  return out;
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-stress-'));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sleep = wait;

function stats(list) {
  const s = [...list].sort((a, b) => a - b);
  const at = (q) => s.length ? s[Math.min(s.length - 1, Math.floor(s.length * q))] : 0;
  return {
    count: s.length,
    min: s[0] || 0,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    max: s[s.length - 1] || 0,
    avg: s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : 0,
  };
}

const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
let child, cdn, cdnPort, adminToken, cdnHeadCount = 0;

async function req(p, { method = 'GET', token = '', key = '', body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (key) h['X-API-Key'] = key;
  const t0 = Date.now();
  const res = await fetch(`${BASE}${p}`, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, ms: Date.now() - t0, headers: res.headers };
}

const report = [];
function log(title, data) {
  report.push({ title, ...data });
  console.log(`[${title}]`, JSON.stringify(data));
}

try {
  cdn = http.createServer((reqIn, res) => {
    if (reqIn.method === 'HEAD') cdnHeadCount++;
    if (reqIn.method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': String(5 * 1024 * 1024) });
      res.end();
    } else {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    }
  });
  cdnPort = await new Promise((resolve) => cdn.listen(0, '127.0.0.1', () => resolve(cdn.address().port)));

  const t0 = Date.now();
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT),
      API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_USERNAME: 'admin', API_PLATFORM_ADMIN_PASSWORD: 'stress123456',
      API_PLATFORM_TRUSTED_PROXIES: '127.0.0.1',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
    await wait(100);
  }
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'stress123456' } });
  assert.equal(login.status, 200, '管理员应可登录');
  adminToken = login.json.data.token;
  const startupMs = Date.now() - t0;

  // 放开限流阈值，让压测聚焦并发一致性而非业务 QPS 上限
  const cfg = await req('/admin/api/settings', {
    method: 'POST', token: adminToken,
    body: { globalQps: 100000, defaultQps: 100000, defaultCredits: 100000, dailyRegisterLimit: 5000, strictCredits: true },
  });
  assert.equal(cfg.status, 200);
  log('启动与配置', { startupMs, port: PORT, targetConcurrency: TOTAL });

  // 1) 多用户并发创建（模拟批量注册用户）
  const USER_COUNT = Math.min(80, Math.max(20, Math.floor(TOTAL / 4)));
  const tUsers = Date.now();
  const created = await Promise.all(Array.from({ length: USER_COUNT }, (_, i) =>
    req('/admin/api/users', { method: 'POST', token: adminToken, body: { username: `stress_u_${i}`, password: 'secret123' } })));
  const userOk = created.filter((r) => r.status === 200);
  assert.equal(userOk.length, USER_COUNT, '并发创建用户应全部成功');
  const ids = userOk.map((r) => r.json.data.id);
  const uidSet = new Set(userOk.map((r) => r.json.data.uid));
  assert.equal(uidSet.size, USER_COUNT, '并发创建用户 UID 应全部唯一');
  log('并发创建用户', { count: USER_COUNT, ok: userOk.length, ms: Date.now() - tUsers, uidUnique: uidSet.size });

  // 2) 并发登录 + 并发创建 API Key
  const tLogin = Date.now();
  const logins = await Promise.all(Array.from({ length: USER_COUNT }, (_, i) =>
    req('/api/auth/login', { method: 'POST', body: { username: `stress_u_${i}`, password: 'secret123' } })));
  const tokens = logins.filter((r) => r.status === 200).map((r) => r.json.data.token);
  assert.equal(tokens.length, USER_COUNT, '并发登录应全部成功');
  const keys = await Promise.all(tokens.map((token, i) =>
    req('/api/user/keys', { method: 'POST', token, body: { name: `stress-key-${i}`, rateLimit: 100000 } })));
  const secrets = keys.filter((r) => r.status === 200).map((r) => r.json.data.secret);
  assert.equal(secrets.length, USER_COUNT, '并发创建 API Key 应全部成功');
  log('并发登录与创建密钥', { users: tokens.length, keys: secrets.length, ms: Date.now() - tLogin });

  // 3) 高并发开放 API 调用（成功扣费路径 + 失败不扣费路径混合）
  const inspectUrl = `http://127.0.0.1:${cdnPort}/demo.mp4`;
  const tApi = Date.now();
  const apiCalls = await runBatched(TOTAL, BATCH, (i) =>
    req('/api/v1/media/inspect', {
      method: 'POST', key: secrets[i % secrets.length],
      body: { url: inspectUrl, platform: 'blbl' },
    }));
  const apiMs = Date.now() - tApi;
  const okCalls = apiCalls.filter((r) => r.status === 200);
  const serverErrors = apiCalls.filter((r) => r.status >= 500);
  const statusDist = apiCalls.reduce((m, r) => (m[r.status] = (m[r.status] || 0) + 1, m), {});
  assert.equal(okCalls.length, TOTAL, `高并发开放 API 应全部成功，实际 ${okCalls.length}/${TOTAL}；状态分布 ${JSON.stringify(statusDist)}；CDN 收到 HEAD ${cdnHeadCount}；示例 ${JSON.stringify(apiCalls.find((r) => r.status !== 200)?.json)}`);
  assert.equal(serverErrors.length, 0, '不应出现 5xx');
  assert.ok(okCalls.every((r) => r.json.meta.creditsCost === 1 && typeof r.json.meta.creditsRemaining === 'number'),
    '每次成功调用应返回本次消耗积分与账号剩余积分');
  assert.equal('ok' in okCalls[0].json, false, '真实响应不应包含 ok 字段');
  log('高并发开放 API 调用', {
    total: TOTAL, ok: okCalls.length, errors5xx: serverErrors.length,
    wallMs: apiMs, qps: Math.round(TOTAL / Math.max(0.001, apiMs / 1000)),
    latency: stats(apiCalls.map((r) => r.ms)),
  });

  // 4) 并发积分扣减一致性：单用户 100 积分，并发 60 次成功调用（每次 1 积分）
  const target = created[0].json.data;
  await req(`/admin/api/users/${target.id}`, { method: 'POST', token: adminToken, body: { credits: 100 } });
  const tCredit = Date.now();
  const N = 60;
  const charges = await Promise.all(Array.from({ length: N }, () =>
    req('/api/v1/media/inspect', { method: 'POST', key: secrets[0], body: { url: inspectUrl, platform: 'blbl' } })));
  const chargedOk = charges.filter((r) => r.status === 200 && r.json.meta.creditsCost === 1);
  const me = await req('/api/auth/me', { token: tokens[0] });
  assert.equal(me.status, 200);
  assert.equal(me.json.data.user.credits, 100 - chargedOk.length, '并发扣费后余额应与成功次数完全一致');
  assert.ok(me.json.data.user.credits >= 0, '余额不应为负');
  assert.equal(chargedOk.length, N, '并发扣费应全部成功');
  log('并发积分扣减一致性', { initial: 100, calls: N, charged: chargedOk.length, remaining: me.json.data.user.credits, ms: Date.now() - tCredit });

  // 5) 并发兑换码防超发（单次使用码，50 并发只允许 1 次成功）
  const invite = await req('/admin/api/invites', {
    method: 'POST', token: adminToken,
    body: { code: 'STRESS-ONCE', credits: 10, maxUses: 1, perUserLimit: 1, rewardType: 'fixed' },
  });
  assert.equal(invite.status, 200, '应生成单次使用兑换码');
  const inviteCode = invite.json.data.invite.code;
  const tRedeem = Date.now();
  const redeems = await Promise.all(Array.from({ length: 50 }, () =>
    req('/api/user/redeem', { method: 'POST', token: tokens[1], body: { code: inviteCode } })));
  const redeemOk = redeems.filter((r) => r.status === 200);
  assert.equal(redeemOk.length, 1, `单次兑换码在并发下只能成功 1 次，实际 ${redeemOk.length}；示例 ${JSON.stringify(redeems.find((r) => r.status !== 200)?.json)}`);
  log('并发兑换码防超发', { concurrency: 50, success: redeemOk.length, rejected: 50 - redeemOk.length, ms: Date.now() - tRedeem });

  // 6) 教程 ZIP 并发下载限流（同一 IP 每小时最多 5 次）
  const tZip = Date.now();
  const zips = await Promise.all(Array.from({ length: 20 }, () =>
    fetch(`${BASE}/api/downloads/tutorials`, { headers: { 'X-Real-IP': '198.51.100.77' } })
      .then(async (r) => ({ status: r.status, bytes: (await r.arrayBuffer()).byteLength }))));
  const zipOk = zips.filter((r) => r.status === 200);
  const zip429 = zips.filter((r) => r.status === 429);
  assert.equal(zipOk.length, 5, `同 IP 每小时应只允许 5 次下载，实际 ${zipOk.length}`);
  assert.equal(zip429.length, 15, '其余请求应返回 429');
  assert.ok(zipOk.every((r) => r.bytes > 20_000), '下载包应包含实际内容');
  log('教程 ZIP 并发限流', { concurrency: 20, ok: zipOk.length, limited: zip429.length, ms: Date.now() - tZip });

  // 7) 混合压力：随机用户并发调用 + 读取用户中心 + 公开接口
  const tMix = Date.now();
  const mix = await runBatched(TOTAL, BATCH, (i) => {
    const kind = i % 4;
    if (kind === 0) return req('/api/v1/media/inspect', { method: 'POST', key: secrets[i % secrets.length], body: { url: inspectUrl, platform: 'dy' } });
    if (kind === 1) return req('/api/auth/public');
    if (kind === 2) return req('/api/user/state', { token: tokens[i % tokens.length] });
    return req('/api/v1/media/parse', { method: 'POST', key: secrets[i % secrets.length], body: { text: 'https://unknown.invalid/stress' } });
  });
  const mix5xx = mix.filter((r) => r.status >= 500);
  assert.equal(mix5xx.length, 0, '混合压力下不应出现 5xx');
  const health = await fetch(`${BASE}/health`);
  assert.equal(health.status, 200, '压力后健康检查应正常');
  log('混合读写压力', {
    total: mix.length, errors5xx: mix5xx.length, ms: Date.now() - tMix,
    qps: Math.round(mix.length / Math.max(0.001, (Date.now() - tMix) / 1000)),
    latency: stats(mix.map((r) => r.ms)),
    health: health.status,
  });

  console.log('\n压力测试全部通过 ✅');
} catch (e) {
  console.error('\n压力测试失败 ❌', e);
  process.exitCode = 1;
} finally {
  child?.kill('SIGTERM');
  cdn?.close();
  await sleep(150);
  fs.rmSync(TMP, { recursive: true, force: true });
}
