/** 15 个新模块端到端集成测试：返佣 / 转赠 / 活动 / 多货币充值 / 多语言 SDK / 沙箱 / Webhook 中心 / 报表 / OpenAPI 3.1 / 巡检 / 登录告警 / 音频字幕 / 批量队列 / 短链分享 / AI 摘要 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ecosystem-'));
let child;
let serverErr = '';
let receiver;
let RECV_PORT;
const received = [];
let adminToken;
const users = {};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(p, { method = 'GET', token = '', key = '', body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (key) h['X-API-Key'] = key;
  const res = await fetch(`${BASE}${p}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json, text, headers: res.headers, res };
}

async function raw(p, { token = '' } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(`${BASE}${p}`, { headers });
}

async function waitFor(fn, timeout = 8000, step = 120) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return false;
}

async function createUser(username, credits = 200) {
  const created = await req('/admin/api/users', { method: 'POST', token: adminToken, body: { username, password: 'secret123' } });
  assert.equal(created.status, 200, `创建用户 ${username} 失败：${created.text.slice(0, 200)}`);
  const id = created.json.data.id;
  await req(`/admin/api/users/${id}`, { method: 'POST', token: adminToken, body: { credits } });
  const login = await req('/api/auth/login', { method: 'POST', body: { username, password: 'secret123' }, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0) ParseFlowTest/1.0 Chrome/120' } });
  assert.equal(login.status, 200);
  const token = login.json.data.token;
  const keyRes = await req('/api/user/keys', { method: 'POST', token, body: { name: `${username}-key` } });
  assert.equal(keyRes.status, 200);
  const u = { id, username, token, key: keyRes.json.data.secret };
  users[username] = u;
  return u;
}

test.before(async () => {
  // 本地接收端：同时充当 Webhook 接收器与直链 HEAD 探测目标
  receiver = http.createServer((req, res) => {
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': '1024' });
      res.end();
      return;
    }
    let rawBody = '';
    req.on('data', (c) => { rawBody += c.toString('utf8'); });
    req.on('end', () => {
      received.push({ url: req.url, method: req.method, headers: req.headers, raw: rawBody });
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
    });
  });
  await new Promise((r) => receiver.listen(0, '127.0.0.1', r));
  RECV_PORT = receiver.address().port;

  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env, OTP_REDIS_ENABLED: 'false',
      API_PLATFORM_HOST: '127.0.0.1',
      API_PLATFORM_PORT: String(PORT),
      API_PLATFORM_DATA_DIR: TMP,
      API_PLATFORM_ADMIN_PASSWORD: 'test123456',
      WEBHOOK_RETRY_BASE_MS: '50',
      AI_SUMMARY_API_URL: '',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.on('data', (d) => { serverErr += d.toString(); });
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
    await sleep(100);
  }
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } });
  assert.equal(login.status, 200, `管理员登录失败：${login.text.slice(0, 200)}`);
  adminToken = login.json.data.token;

  await createUser('promoter', 100);
  await createUser('buyer', 300);
  await createUser('bob', 100);

  // 基础计费配置：inspect 2 积分/次；其他新接口 1 积分/次；返佣 50%，门槛 1 积分
  const saved = await req('/admin/api/settings', {
    method: 'POST', token: adminToken,
    body: {
      affiliateEnabled: true, affiliateRate: 0.5, affiliateWithdrawMin: 1,
      apiCosts: { 'media.parse': 1, 'media.audio': 1, 'media.summarize': 1, 'media.share': 0, 'media.batch': 1, 'media.inspect': 2 },
    },
  });
  assert.equal(saved.status, 200, saved.text.slice(0, 200));
});

test.after(() => {
  if (serverErr) console.error('[server stderr]\n' + serverErr.slice(-3000));
  child?.kill('SIGTERM');
  receiver?.close();
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {
    // 进程内导入 health-check 会打开 SQLite 归档库，Windows 下句柄未释放会导致临时目录删除失败，属预期情况
  }
});

test('多语言 SDK：Go / C# / Kotlin 与原有语言均可下载', async () => {
  for (const lang of ['nodejs', 'typescript', 'php', 'java', 'rust', 'cpp', 'go', 'csharp', 'kotlin']) {
    const r = await req(`/sdk/${lang}`);
    assert.equal(r.status, 200, `/sdk/${lang} 应可下载`);
    assert.ok(r.text.length > 300, `/sdk/${lang} 内容过短`);
    assert.ok(r.text.includes('/api/v1/media/parse'), `/sdk/${lang} 应包含解析接口路径`);
  }
  assert.ok((await req('/sdk/go')).text.includes('package main'));
  assert.ok((await req('/sdk/csharp')).text.includes('class'));
  assert.ok((await req('/sdk/kotlin')).text.length > 300);
});

test('OpenAPI 3.1 规范：webhooks、X-Sandbox 参数与新接口路径', async () => {
  const oa = await req('/openapi.json');
  assert.equal(oa.status, 200);
  const spec = oa.json;
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(String(spec.jsonSchemaDialect || '').includes('2020-12'));
  assert.ok(spec.webhooks && Object.keys(spec.webhooks).length >= 4, '应声明 Webhook 事件');
  for (const p of ['/api/v1/media/audio', '/api/v1/media/summarize', '/api/v1/media/share', '/api/v1/media/batch']) {
    assert.ok(spec.paths[p], `OpenAPI 应包含 ${p}`);
  }
  const parsePost = spec.paths['/api/v1/media/parse'].post;
  assert.ok((parsePost.parameters || []).some((x) => x.name === 'X-Sandbox' && x.in === 'header'));
  assert.ok(parsePost.responses['200'].content['application/json'].example, '应包含响应示例');
  assert.ok(spec.components.securitySchemes.ApiKeyAuth, '应声明鉴权方案');
});

test('沙箱模式：不扣积分并返回模拟数据，真实参数错误仍校验', async () => {
  const buyer = users.buyer;
  const before = (await req('/api/auth/me', { token: buyer.token })).json.data.user.credits;
  const text = 'https://www.bilibili.com/video/BV1xx411c7mD';

  const parse = await req('/api/v1/media/parse', { method: 'POST', key: buyer.key, headers: { 'X-Sandbox': 'true' }, body: { text } });
  assert.equal(parse.status, 200, parse.text.slice(0, 200));
  assert.equal(parse.json.data.sandbox, true);
  assert.equal(parse.json.meta.creditsCost, 0);
  assert.equal(parse.headers.get('x-parseflow-sandbox'), 'true');

  const audio = await req('/api/v1/media/audio', { method: 'POST', key: buyer.key, body: { text, sandbox: true } });
  assert.equal(audio.status, 200);
  assert.equal(audio.json.data.sandbox, true);
  assert.ok(audio.json.data.audioUrl);
  assert.ok(audio.json.data.hasAudio);
  assert.ok(Array.isArray(audio.json.data.subtitles) && audio.json.data.subtitles.length >= 1);

  const sum = await req('/api/v1/media/summarize', { method: 'POST', key: buyer.key, body: { title: '沙箱摘要', sandbox: true } });
  assert.equal(sum.status, 200);
  assert.equal(sum.json.data.source, 'sandbox');
  assert.ok(sum.json.data.summary);

  const share = await req('/api/v1/media/share', { method: 'POST', key: buyer.key, body: { text, sandbox: true } });
  assert.equal(share.status, 200);
  assert.equal(share.json.data.code, 'SANDBOX');
  assert.ok(share.json.data.qrUrl.includes('/api/share/SANDBOX/qr.svg'));

  const batch = await req('/api/v1/media/batch', { method: 'POST', key: buyer.key, body: { items: ['a', 'b'], sandbox: true } });
  assert.equal(batch.status, 202);
  assert.equal(batch.json.data.jobId, 'sandbox-batch-job');

  const badAudio = await req('/api/v1/media/audio', { method: 'POST', key: buyer.key, body: {} });
  assert.equal(badAudio.status, 400);
  assert.equal(badAudio.json.code, 40001);

  const after = (await req('/api/auth/me', { token: buyer.token })).json.data.user.credits;
  assert.equal(after, before, '沙箱调用不应扣除积分');

  // 沙箱不消耗单 Key 单日额度与 QPS：dailyLimit=2 的 Key 可无限次沙箱调用，之后仍可真实调用 2 次
  const qk = await req('/api/user/keys', { method: 'POST', token: buyer.token, body: { name: 'sandbox-quota', dailyLimit: 2 } });
  assert.equal(qk.status, 200, qk.text.slice(0, 200));
  const qsecret = qk.json.data.secret;
  for (let i = 0; i < 3; i++) {
    const r = await req('/api/v1/media/audio', { method: 'POST', key: qsecret, body: { text, sandbox: true } });
    assert.equal(r.status, 200, '沙箱调用不应受日额度限制');
    assert.equal(r.headers.get('x-ratelimit-sandbox'), 'skipped');
  }
  for (let i = 0; i < 2; i++) {
    const r = await req('/api/v1/media/audio', { method: 'POST', key: qsecret, body: {} });
    assert.equal(r.status, 400);
  }
  const exhausted = await req('/api/v1/media/audio', { method: 'POST', key: qsecret, body: {} });
  assert.equal(exhausted.status, 429);
  assert.equal(exhausted.json.code, 42904, '真实调用应正常消耗日额度');
});

test('分销返佣：注册/绑定推广码、真实消费返佣、满门槛提现', async () => {
  const { promoter, buyer, bob } = users;
  const af0 = await req('/api/user/affiliate', { token: promoter.token });
  assert.equal(af0.status, 200);
  assert.match(af0.json.data.code, /^AF-[A-Z0-9]{6}$/);
  assert.equal(af0.json.data.rate, 0.5);
  assert.equal(af0.json.data.withdrawMin, 1);

  const bad = await req('/api/user/affiliate/bind', { method: 'POST', token: bob.token, body: { code: 'AF-NOPE00' } });
  assert.equal(bad.status, 400, '无效推广码应被拒绝');

  const bind = await req('/api/user/affiliate/bind', { method: 'POST', token: buyer.token, body: { code: af0.json.data.code } });
  assert.equal(bind.status, 200, bind.text.slice(0, 200));
  assert.equal(bind.json.data.inviter, 'promoter');
  const me = await req('/api/auth/me', { token: buyer.token });
  assert.equal(me.json.data.user.affiliateBy, af0.json.data.code);

  const again = await req('/api/user/affiliate/bind', { method: 'POST', token: buyer.token, body: { code: af0.json.data.code } });
  assert.equal(again.status, 400, '已绑定后不可修改');

  // 真实消费：media.inspect 探测本地接收端，2 积分/次 → 返佣 50% = 1
  const inspect = await req('/api/v1/media/inspect', { method: 'POST', key: buyer.key, body: { url: `http://127.0.0.1:${RECV_PORT}/asset.mp4` } });
  assert.equal(inspect.status, 200, inspect.text.slice(0, 200));
  assert.equal(inspect.json.meta.creditsCost, 2);

  const af1 = await req('/api/user/affiliate', { token: promoter.token });
  assert.equal(af1.json.data.available, 1);
  assert.equal(af1.json.data.totalCommission, 1);
  assert.equal(af1.json.data.invitedCount, 1);
  assert.ok(af1.json.data.records.some((r) => r.type === 'commission' && r.fromUsername === 'buyer' && r.commission === 1 && r.amount === 2));

  const before = (await req('/api/auth/me', { token: promoter.token })).json.data.user.credits;
  const wd = await req('/api/user/affiliate/withdraw', { method: 'POST', token: promoter.token, body: {} });
  assert.equal(wd.status, 200, wd.text.slice(0, 200));
  assert.equal(wd.json.data.amount, 1);
  const after = (await req('/api/auth/me', { token: promoter.token })).json.data.user.credits;
  assert.equal(after - before, 1, '提现应转入积分账户');
  const af2 = await req('/api/user/affiliate', { token: promoter.token });
  assert.equal(af2.json.data.available, 0);

  // 后台总览
  const ov = await req('/admin/api/affiliate', { token: adminToken });
  assert.equal(ov.status, 200);
  assert.ok(ov.json.data.totals.affiliates >= 1);
  assert.ok(ov.json.data.records.some((r) => r.type === 'withdraw'));
});

test('积分转赠：手续费、日限额、自转拒绝与后台记录', async () => {
  const { buyer, bob } = users;
  const cfg = await req('/api/user/transfers', { token: buyer.token });
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.data.config.enabled, true);
  assert.equal(cfg.json.data.config.feeRate, 0.01);

  const b0 = (await req('/api/auth/me', { token: buyer.token })).json.data.user.credits;
  const t0 = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;

  const self = await req('/api/user/transfer', { method: 'POST', token: buyer.token, body: { to: 'buyer', amount: 5 } });
  assert.equal(self.status, 400);

  const ok = await req('/api/user/transfer', { method: 'POST', token: buyer.token, body: { to: 'bob', amount: 10, note: 'e2e' } });
  assert.equal(ok.status, 200, ok.text.slice(0, 200));
  assert.equal(ok.json.data.transfer.amount, 10);
  assert.equal(ok.json.data.transfer.fee, 0.1);
  assert.equal(ok.json.data.transfer.debit, 10.1);

  const b1 = (await req('/api/auth/me', { token: buyer.token })).json.data.user.credits;
  const t1 = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  assert.equal(Math.round((b0 - b1) * 10000) / 10000, 10.1);
  assert.equal(t1 - t0, 10);

  const list = await req('/api/user/transfers', { token: bob.token });
  assert.ok(list.json.data.received.some((r) => r.fromUsername === 'buyer' && r.amount === 10));
  const all = await req('/admin/api/transfers', { token: adminToken });
  assert.equal(all.status, 200);
  assert.ok(all.json.data.records.some((r) => r.note === 'e2e'));
});

test('多货币充值：套餐订单、取消、管理员确认幂等与营收统计', async () => {
  const bob = users.bob;
  const info = await req('/api/user/recharges', { token: bob.token });
  assert.equal(info.status, 200);
  const cfg = info.json.data.config;
  assert.equal(cfg.rechargeEnabled, true);
  assert.ok(cfg.currencies.length >= 1);
  assert.ok(cfg.channels.length >= 1);
  assert.ok(cfg.plans.length >= 1, '应至少有一个可充值套餐');
  const plan = cfg.plans[0];
  const currency = cfg.currencies[0].code;
  const channel = cfg.channels[0].id;

  const created = await req('/api/user/recharge', { method: 'POST', token: bob.token, body: { planId: plan.id, currency, channel } });
  assert.equal(created.status, 200, created.text.slice(0, 200));
  const order = created.json.data.order;
  assert.equal(order.status, 'pending');
  assert.equal(order.currency, currency);
  assert.equal(order.amount, plan.prices[currency]);
  assert.equal(order.credits, plan.credits);

  const cancel = await req('/api/user/recharge', { method: 'POST', token: bob.token, body: { planId: plan.id, currency, channel } });
  const canceled = await req(`/api/user/recharge/${cancel.json.data.order.id}/cancel`, { method: 'POST', token: bob.token, body: {} });
  assert.equal(canceled.status, 200);
  assert.equal(canceled.json.data.order.status, 'cancelled');

  const before = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  const confirm = await req(`/admin/api/orders/${order.id}/confirm`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(confirm.status, 200, confirm.text.slice(0, 200));
  assert.equal(confirm.json.data.order.status, 'paid');
  const after = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  assert.equal(after - before, plan.credits, '确认到账后应发放套餐积分');

  const twice = await req(`/admin/api/orders/${order.id}/confirm`, { method: 'POST', token: adminToken, body: {} });
  assert.equal(twice.status, 400, '已支付订单不可重复确认');
  const afterTwice = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  assert.equal(afterTwice, after, '重复确认不得重复加积分');

  const orders = await req('/admin/api/orders', { token: adminToken });
  assert.equal(orders.status, 200);
  assert.ok(orders.json.data.orders.some((o) => o.id === order.id));
  assert.ok(orders.json.data.revenue.paidCount >= 1);
  assert.ok(orders.json.data.revenue.byCurrency[currency]?.orders >= 1);

  const pc = await req('/admin/api/payments/config', { token: adminToken });
  assert.equal(pc.status, 200);
  assert.ok(pc.json.data.currencies.length >= 1);
  const saved = await req('/admin/api/payments/config', { method: 'POST', token: adminToken, body: { currencies: pc.json.data.currencies, channels: pc.json.data.channels } });
  assert.equal(saved.status, 200);
});

test('支付网关回调：HMAC 验签、金额校验、自动到账与重复回调幂等', async () => {
  const bob = users.bob;
  const pc0 = await req('/admin/api/payments/config', { token: adminToken });
  assert.equal(pc0.status, 200);
  const channels = [
    ...pc0.json.data.channels.filter((c) => c.id !== 'testpay'),
    { id: 'testpay', name: '测试网关', enabled: true, account: '', note: '自动回调', callbackSecret: 'cb-secret-123' },
  ];
  const saved = await req('/admin/api/payments/config', { method: 'POST', token: adminToken, body: { currencies: pc0.json.data.currencies, channels } });
  assert.equal(saved.status, 200, saved.text.slice(0, 200));

  const info = await req('/api/user/recharges', { token: bob.token });
  const cfg = info.json.data.config;
  assert.ok(cfg.channels.some((c) => c.id === 'testpay'), '启用的回调渠道应对用户可见');
  assert.ok(!cfg.channels.some((c) => 'callbackSecret' in c), '公开配置不得泄露回调密钥');
  const plan = cfg.plans[0];
  const created = await req('/api/user/recharge', { method: 'POST', token: bob.token, body: { planId: plan.id, currency: 'CNY', channel: 'testpay' } });
  assert.equal(created.status, 200, created.text.slice(0, 200));
  const order = created.json.data.order;
  assert.equal(order.amount, plan.prices.CNY);

  const signOf = (p) => createHmac('sha256', 'cb-secret-123').update(`${p.orderId}|${p.amount}|${p.tradeNo}|${p.status}`).digest('hex');
  const cb = (body) => req('/api/payments/callback/testpay', { method: 'POST', body });
  const base = { orderId: order.id, amount: order.amount, tradeNo: 'T-CB-1', status: 'paid' };

  const wrong = await cb({ ...base, sign: 'deadbeef' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.code, 40110);

  const badAmount = { ...base, amount: order.amount + 100 };
  const badAmt = await cb({ ...badAmount, sign: signOf(badAmount) });
  assert.equal(badAmt.status, 400, '金额不一致应拒绝');

  const before = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  const paid = await cb({ ...base, sign: signOf(base) });
  assert.equal(paid.status, 200, paid.text.slice(0, 200));
  assert.equal(paid.json.data.alreadyPaid, false);
  assert.equal(paid.json.data.order.status, 'paid');
  assert.equal(paid.json.data.order.confirmedBy, 'gateway:testpay');
  const after = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  assert.equal(after - before, plan.credits, '回调确认应发放套餐积分');

  const again = await cb({ ...base, sign: signOf(base) });
  assert.equal(again.status, 200);
  assert.equal(again.json.data.alreadyPaid, true, '重复回调应幂等返回');
  const afterAgain = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  assert.equal(afterAgain, after, '重复回调不得重复发放积分');

  // 支持对原始请求体签名（签名放在 X-Pay-Signature 请求头）
  const created2 = await req('/api/user/recharge', { method: 'POST', token: bob.token, body: { planId: plan.id, currency: 'CNY', channel: 'testpay' } });
  const order2 = created2.json.data.order;
  const rawBody = JSON.stringify({ orderId: order2.id, amount: order2.amount, tradeNo: 'T-CB-2', status: 'paid' });
  const rawSign = createHmac('sha256', 'cb-secret-123').update(rawBody).digest('hex');
  const rawRes = await fetch(`${BASE}/api/payments/callback/testpay`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Pay-Signature': `sha256=${rawSign}` }, body: rawBody,
  });
  assert.equal(rawRes.status, 200, '原始请求体签名应通过');
  const rawJson = await rawRes.json();
  assert.equal(rawJson.data.order.status, 'paid');

  const badChannel = await req('/api/payments/callback/nope', { method: 'POST', body: { ...base, sign: signOf(base) } });
  assert.equal(badChannel.status, 404);
});

test('Webhook 事件中心：事件目录、订阅编辑、投递日志与重放', async () => {
  const buyer = users.buyer;
  const ev = await req('/api/user/webhook-events', { token: buyer.token });
  assert.equal(ev.status, 200);
  const ids = ev.json.data.events.map((x) => x.id);
  for (const id of ['parse.success', 'parse.failed', 'credits.changed', 'key.alert', 'task.changed']) assert.ok(ids.includes(id), `缺少事件 ${id}`);

  const created = await req('/api/user/webhooks', {
    method: 'POST', token: buyer.token,
    body: { url: `http://127.0.0.1:${RECV_PORT}/hook`, events: ['parse.failed'], secret: 'e2e-secret' },
  });
  assert.equal(created.status, 200, created.text.slice(0, 200));
  const hook = created.json.data.webhook;
  assert.deepEqual(hook.events, ['parse.failed']);

  const patched = await req(`/api/user/webhooks/${hook.id}`, {
    method: 'PATCH', token: buyer.token,
    body: { events: ['parse.failed', 'credits.changed'], enabled: true, url: `http://127.0.0.1:${RECV_PORT}/hook` },
  });
  assert.equal(patched.status, 200, patched.text.slice(0, 200));
  assert.deepEqual(patched.json.data.webhook.events.sort(), ['credits.changed', 'parse.failed']);

  const beforeHits = received.length;
  const trigger = await req('/api/v1/media/parse', { method: 'POST', key: buyer.key, body: { text: 'https://unknown.invalid/xyz' } });
  assert.equal(trigger.status, 422);
  const got = await waitFor(() => received.length > beforeHits);
  assert.ok(got, '应收到 Webhook 推送');
  assert.equal(received[received.length - 1].headers['x-parseflow-event'], 'parse.failed');
  assert.ok(received[received.length - 1].headers['x-parseflow-signature']);

  const delivery = await waitFor(async () => {
    const list = await req('/api/user/webhook-deliveries', { token: buyer.token });
    return (list.json.data.deliveries || []).find((d) => d.event === 'parse.failed' && d.status === 'success');
  }, 8000);
  assert.ok(delivery, '投递日志应记录成功状态');
  assert.ok(delivery.attempts >= 1);

  const hits2 = received.length;
  const replay = await req(`/api/user/webhook-deliveries/${delivery.id}/replay`, { method: 'POST', token: buyer.token, body: {} });
  assert.equal(replay.status, 200, replay.text.slice(0, 200));
  assert.equal(replay.json.data.ok, true);
  assert.ok(await waitFor(() => received.length > hits2), '重放应重新发送');

  const adminList = await req('/admin/api/webhook-deliveries', { token: adminToken });
  assert.equal(adminList.status, 200);
  assert.ok(adminList.json.data.deliveries.some((d) => d.id === delivery.id));
  const pruned = await req('/admin/api/webhook-deliveries/prune', { method: 'POST', token: adminToken, body: {} });
  assert.equal(pruned.status, 200);
  assert.equal(typeof pruned.json.data.removed, 'number');
});

test('用量报表：JSON / CSV / PDF 导出与订阅设置校验', async () => {
  const bob = users.bob;
  const json = await req('/api/user/reports?period=monthly', { token: bob.token });
  assert.equal(json.status, 200, json.text.slice(0, 200));
  const rep = json.json.data.report;
  assert.ok(rep.totals && typeof rep.totals.calls === 'number');
  assert.ok(Array.isArray(rep.platforms));
  assert.ok(Array.isArray(rep.apis));
  assert.ok(Array.isArray(rep.daily));
  assert.equal(json.json.data.smtpConfigured, false);

  const csvRes = await raw('/api/user/reports?period=monthly&format=csv', { token: bob.token });
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get('content-type') || '', /text\/csv/);
  const csv = await csvRes.text();
  assert.ok(csv.includes('调用') || csv.includes('calls'), 'CSV 应包含表头');
  assert.match(csvRes.headers.get('content-disposition') || '', /parseflow-report-.*\.csv/);

  const pdfRes = await raw('/api/user/reports?period=monthly&format=pdf', { token: bob.token });
  assert.equal(pdfRes.status, 200);
  assert.match(pdfRes.headers.get('content-type') || '', /application\/pdf/);
  const pdf = Buffer.from(await pdfRes.arrayBuffer());
  assert.equal(pdf.subarray(0, 4).toString('latin1'), '%PDF');

  const prefNoEmail = await req('/api/user/reports/pref', { method: 'POST', token: bob.token, body: { enabled: true, frequency: 'weekly', format: 'pdf' } });
  assert.equal(prefNoEmail.status, 400, '未绑定邮箱不应允许开启订阅');
  const prefOff = await req('/api/user/reports/pref', { method: 'POST', token: bob.token, body: { enabled: false, frequency: 'weekly', format: 'csv' } });
  assert.equal(prefOff.status, 200);
  assert.equal(prefOff.json.data.pref.enabled, false);
  assert.equal(prefOff.json.data.pref.format, 'csv');

  const adminView = await req('/admin/api/reports', { token: adminToken });
  assert.equal(adminView.status, 200);
  assert.equal(typeof adminView.json.data.subscriberCount, 'number');
  const run = await req('/admin/api/reports/run', { method: 'POST', token: adminToken, body: {} });
  assert.equal(run.status, 200);
  assert.equal(typeof run.json.data.sent, 'number');
});

test('异常登录告警：新设备告警、告警列表、冻结全部会话', async () => {
  const created = await req('/admin/api/users', { method: 'POST', token: adminToken, body: { username: 'secuser', password: 'secret123' } });
  assert.equal(created.status, 200);
  const uid = created.json.data.id;

  const l1 = await req('/api/auth/login', {
    method: 'POST', body: { username: 'secuser', password: 'secret123' },
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36' },
  });
  assert.equal(l1.status, 200);
  assert.equal(l1.json.data.security.newDevice, false);

  const l2 = await req('/api/auth/login', {
    method: 'POST', body: { username: 'secuser', password: 'secret123' },
    headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1' },
  });
  assert.equal(l2.status, 200);
  assert.equal(l2.json.data.security.newDevice, true, '不同设备应触发告警');
  assert.ok(l2.json.data.security.alertId);
  const token2 = l2.json.data.token;
  const l1Token = l1.json.data.token;

  const alerts = await req('/api/user/security/login-alerts', { token: token2 });
  assert.equal(alerts.status, 200);
  assert.ok(alerts.json.data.alerts.length >= 1);
  assert.ok(alerts.json.data.alerts.some((a) => a.id === l2.json.data.security.alertId && a.newDevice));

  // 在线会话列表：两次网页登录均登记；单踢旧会话后其 token 立即失效，当前会话不受影响
  const sess = await req('/api/user/sessions', { token: token2 });
  assert.equal(sess.status, 200);
  const webSessions = sess.json.data.sessions.filter((x) => x.kind === 'web');
  assert.ok(webSessions.length >= 2, '应登记两次网页登录会话');
  const firstSession = webSessions.find((x) => !x.current);
  assert.ok(firstSession, '应存在非当前会话');
  const kick = await req(`/api/user/sessions/${firstSession.id}/revoke`, { method: 'POST', token: token2, body: {} });
  assert.equal(kick.status, 200, kick.text.slice(0, 200));
  const l1me = await req('/api/auth/me', { token: l1Token });
  assert.equal(l1me.json.data.user, null, '被单踢的旧会话应立即失效');
  const curMe = await req('/api/auth/me', { token: token2 });
  assert.equal(curMe.json.data.user?.username, 'secuser', '当前会话不受影响');

  const adminAlerts = await req('/admin/api/ops/login-alerts?username=secuser', { token: adminToken });
  assert.equal(adminAlerts.status, 200);
  assert.ok(adminAlerts.json.data.total >= 1);

  const freeze = await req('/api/user/security/freeze-sessions', { method: 'POST', token: token2, body: {} });
  assert.equal(freeze.status, 200);
  const afterFreeze = await req('/api/auth/me', { token: token2 });
  assert.equal(afterFreeze.json.data.user, null, '冻结后旧会话应立即失效');

  const l3 = await req('/api/auth/login', {
    method: 'POST', body: { username: 'secuser', password: 'secret123' },
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36' },
  });
  assert.equal(l3.status, 200);
  const adminFreeze = await req('/admin/api/ops/login-alerts/freeze', { method: 'POST', token: adminToken, body: { userId: uid } });
  assert.equal(adminFreeze.status, 200);
  assert.equal((await req('/api/auth/me', { token: l3.json.data.token })).json.data.user, null);
});

test('直链健康巡检：状态接口、手动巡检与 fetcher 注入判定', async () => {
  const st = await req('/admin/api/ops/health', { token: adminToken });
  assert.equal(st.status, 200, st.text.slice(0, 200));
  assert.equal(st.json.data.enabled, true);
  assert.ok(st.json.data.totals && Array.isArray(st.json.data.platforms));

  const run = await req('/admin/api/ops/health/check', { method: 'POST', token: adminToken, body: {} });
  assert.equal(run.status, 200, run.text.slice(0, 200));
  assert.equal(run.json.data.ok, true);
  assert.equal(typeof run.json.data.checkedPlatforms, 'number');

  // 进程内单测：注入 fetcher 验证健康 / 不可用判定
  process.env.API_PLATFORM_DATA_DIR = path.join(TMP, 'unit-health');
  const hc = await import('../src/health-check.mjs');
  assert.equal(hc.recordHealthSample({ platform: 'unitp', platformName: '单测平台', url: 'https://example.com/v.mp4' }), true);
  const fetcherOk = async () => ({ status: 200, headers: { get: () => 'video/mp4' }, body: null });
  const r1 = await hc.runHealthCheck({ fetcher: fetcherOk, skipEmail: true });
  assert.equal(r1.ok, true);
  assert.ok(r1.healthy >= 1);
  const fetcherBad = async () => ({ status: 403, headers: { get: () => '' }, body: null });
  const r2 = await hc.runHealthCheck({ fetcher: fetcherBad, skipEmail: true });
  assert.ok(r2.down >= 1);
  assert.equal(r2.platforms.find((x) => x.platform === 'unitp').status, 'down');
});

test('批量任务中心：txt / csv 清单提交、进度持久化与 ZIP 导出', async () => {
  const content = 'url,title\nhttps://unknown.invalid/a,第一条\nhttps://unknown.invalid/b,第二条';
  const created = await req('/api/user/batch/jobs', { method: 'POST', token: adminToken, body: { content } });
  assert.equal(created.status, 200, created.text.slice(0, 200));
  const job = created.json.data.job;
  assert.equal(job.total, 2);

  const done = await waitFor(async () => {
    const r = await req(`/api/user/batch/jobs/${job.id}`, { token: adminToken });
    return r.json?.data?.status === 'done' ? r.json.data : null;
  }, 15000);
  assert.ok(done, '批量任务应在限定时间内完成');
  assert.equal(done.total, 2);
  assert.equal(done.results.length, 2);

  const list = await req('/api/user/batch/jobs', { token: adminToken });
  assert.equal(list.status, 200);
  assert.ok(list.json.data.jobs.some((j) => j.id === job.id));

  const zipRes = await raw(`/api/user/batch/jobs/${job.id}/export?format=zip`, { token: adminToken });
  assert.equal(zipRes.status, 200);
  const zip = Buffer.from(await zipRes.arrayBuffer());
  assert.equal(zip.subarray(0, 2).toString('latin1'), 'PK', 'ZIP 应以 PK 头开始');
  const csvRes = await raw(`/api/user/batch/jobs/${job.id}/export?format=csv`, { token: adminToken });
  assert.equal(csvRes.status, 200);
  assert.ok((await csvRes.text()).includes('videoUrl'));
  const jsonRes = await raw(`/api/user/batch/jobs/${job.id}/export?format=json`, { token: adminToken });
  assert.equal(JSON.parse(await jsonRes.text()).jobId, job.id);

  const adminJobs = await req('/admin/api/batch/jobs', { token: adminToken });
  assert.equal(adminJobs.status, 200);
  assert.ok(adminJobs.json.data.jobs.some((j) => j.id === job.id));

  const bad = await req('/api/user/batch/jobs', { method: 'POST', token: adminToken, body: { content: Array.from({ length: 101 }, (_, i) => `https://unknown.invalid/${i}`).join('\n') } });
  assert.equal(bad.status, 400);

  const tooMany = await req('/api/v1/media/batch', { method: 'POST', key: users.buyer.key, body: { items: [] } });
  assert.equal(tooMany.status, 400);
});

test('解析结果短链分享：创建、公开分享页、二维码 SVG 与删除', async () => {
  const buyer = users.buyer;
  const created = await req('/api/user/shares', {
    method: 'POST', token: buyer.token,
    body: { data: { title: 'E2E Share', videoUrl: 'https://example.com/v.mp4', cover: 'https://example.com/c.jpg', description: 'desc' }, expiresInHours: 24, note: 'e2e note' },
  });
  assert.equal(created.status, 200, created.text.slice(0, 200));
  const share = created.json.data.share;
  assert.equal(share.title, 'E2E Share');
  assert.equal(share.path, `/s/${share.code}`);
  assert.ok(share.url.includes(`/s/${share.code}`));
  assert.ok(share.qrUrl.includes(`/api/share/${share.code}/qr.svg`));

  const page = await req(`/s/${share.code}`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') || '', /text\/html/);
  assert.ok(page.text.includes('E2E Share'));
  assert.ok(page.text.includes('<svg'), '分享页应内嵌二维码 SVG');

  const qr = await req(`/api/share/${share.code}/qr.svg?size=160`);
  assert.equal(qr.status, 200);
  assert.match(qr.headers.get('content-type') || '', /image\/svg\+xml/);
  assert.ok(qr.text.includes('<svg') && qr.text.includes('rect'));

  const api = await req(`/api/share/${share.code}`);
  assert.equal(api.status, 200);
  assert.equal(api.json.data.code, share.code);

  const list = await req('/api/user/shares', { token: buyer.token });
  assert.equal(list.status, 200);
  assert.ok(list.json.data.shares.some((s) => s.code === share.code));

  // media.share 接口（真实数据字段，不触发解析）
  const apiShare = await req('/api/v1/media/share', { method: 'POST', key: buyer.key, body: { title: 'API Share', videoUrl: 'https://example.com/api.mp4', expiresInHours: 1 } });
  assert.equal(apiShare.status, 200, apiShare.text.slice(0, 200));
  assert.notEqual(apiShare.json.data.code, 'SANDBOX');
  assert.ok(apiShare.json.data.shareUrl.includes('/s/'));

  const del = await req(`/api/user/shares/${share.code}`, { method: 'DELETE', token: buyer.token });
  assert.equal(del.status, 200);
  const gone = await req(`/api/share/${share.code}`);
  assert.equal(gone.status, 404);
  await req(`/api/user/shares/${apiShare.json.data.code}`, { method: 'DELETE', token: buyer.token });
});

test('超长直链分享：页面与二维码不因二维码容量溢出而 500', async () => {
  const buyer = users.buyer;
  const longUrl = `https://www.douyin.com/video/${'7'.repeat(30)}?utm_source=${'x'.repeat(200)}&from=share`;
  assert.ok(Buffer.byteLength(longUrl) > 230, '测试直链应超过二维码容量');
  const created = await req('/api/user/shares', {
    method: 'POST', token: buyer.token,
    body: { data: { title: 'Long URL Share', videoUrl: longUrl, description: 'long url' }, expiresInHours: 24 },
  });
  assert.equal(created.status, 200, created.text.slice(0, 200));
  const code = created.json.data.share.code;

  const page = await fetch(`${BASE}/s/${code}`);
  assert.equal(page.status, 200, '超长直链分享页应正常渲染而非 500');
  const html = await page.text();
  assert.ok(html.includes('Long URL Share'), '分享页应包含标题');
  assert.ok(!html.includes('"code": 50000'), '不应返回内部错误 JSON');

  const qr = await fetch(`${BASE}/api/share/${code}/qr.svg?size=160`);
  assert.equal(qr.status, 200, '二维码应回退编码短链而非报错');
  assert.ok((await qr.text()).includes('<svg'));

  const api = await req(`/api/share/${code}`);
  assert.equal(api.status, 200);
  assert.equal(api.json.data.code, code);

  await req(`/api/user/shares/${code}`, { method: 'DELETE', token: buyer.token });
});

test('短链分享保护：访问密码、浏览上限与二维码不计浏览', async () => {
  const buyer = users.buyer;
  const created = await req('/api/user/shares', {
    method: 'POST', token: buyer.token,
    body: {
      data: { title: 'Secret Share', videoUrl: 'https://example.com/secret.mp4', cover: 'https://example.com/c.jpg', description: 'pw protected' },
      expiresInHours: 24, password: 'pw-1234', maxViews: 2,
    },
  });
  assert.equal(created.status, 200, created.text.slice(0, 200));
  const share = created.json.data.share;
  assert.equal(share.hasPassword, true);
  assert.equal(share.maxViews, 2);
  assert.ok(!('passwordHash' in share), '分享对象不得泄露密码哈希');

  const badMax = await req('/api/user/shares', { method: 'POST', token: buyer.token, body: { data: { title: 'bad', videoUrl: 'https://example.com/x.mp4' }, maxViews: -1 } });
  assert.equal(badMax.status, 400, '非法浏览上限应被拒绝');

  const gate = await fetch(`${BASE}/s/${share.code}`);
  assert.equal(gate.status, 401);
  const gateHtml = await gate.text();
  assert.ok(gateHtml.includes('访问密码'));
  assert.ok(!gateHtml.includes('Secret Share') && !gateHtml.includes('secret.mp4'), '门禁页不应泄露分享内容');

  const apiNoPw = await req(`/api/share/${share.code}`);
  assert.equal(apiNoPw.status, 403);
  assert.equal(apiNoPw.json.code, 40305);
  assert.equal(apiNoPw.json.data.needPassword, true);
  const apiWrong = await req(`/api/share/${share.code}?password=bad`);
  assert.equal(apiWrong.status, 403);
  const apiOk = await req(`/api/share/${share.code}?password=pw-1234`);
  assert.equal(apiOk.status, 200);
  assert.equal(apiOk.json.data.code, share.code);

  // 二维码不校验密码且不计入浏览次数
  const qr = await fetch(`${BASE}/api/share/${share.code}/qr.svg?size=160`);
  assert.equal(qr.status, 200);
  const list0 = await req('/api/user/shares', { token: buyer.token });
  assert.equal(list0.json.data.shares.find((s) => s.code === share.code).views, 0);

  const postForm = (body) => fetch(`${BASE}/s/${share.code}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, redirect: 'manual',
  });
  const wrongPost = await postForm('password=bad');
  assert.equal(wrongPost.status, 401);
  assert.ok((await wrongPost.text()).includes('访问密码'));

  const okPost = await postForm('password=pw-1234');
  assert.equal(okPost.status, 303, '正确密码应设置解锁 Cookie 并跳转');
  const setCookie = okPost.headers.get('set-cookie') || '';
  assert.match(setCookie, new RegExp(`pf_share_${share.code}=`));
  assert.match(setCookie, /HttpOnly/i);
  assert.equal(okPost.headers.get('location'), `/s/${share.code}`);
  const cookie = setCookie.split(';')[0];

  const p1 = await fetch(`${BASE}/s/${share.code}`, { headers: { Cookie: cookie } });
  assert.equal(p1.status, 200);
  const h1 = await p1.text();
  assert.ok(h1.includes('Secret Share') && h1.includes('<svg'), '解锁后应显示完整分享内容');
  const p2 = await fetch(`${BASE}/s/${share.code}`, { headers: { Cookie: cookie } });
  assert.equal(p2.status, 200);
  const p3 = await fetch(`${BASE}/s/${share.code}`, { headers: { Cookie: cookie } });
  assert.equal(p3.status, 410, '超过最大浏览次数应返回 410');
  assert.ok((await p3.text()).includes('浏览次数已达上限'));

  const apiLimited = await req(`/api/share/${share.code}?password=pw-1234`);
  assert.equal(apiLimited.status, 410);
  assert.equal(apiLimited.json.code, 41002);
  const gate2 = await fetch(`${BASE}/s/${share.code}`);
  assert.equal(gate2.status, 401, '未解锁访问仍应先返回密码门禁');

  await req(`/api/user/shares/${share.code}`, { method: 'DELETE', token: buyer.token });
});

test('AI 内容摘要：真实本地摘要（无外部模型时回退）与字段校验', async () => {
  const buyer = users.buyer;
  const r = await req('/api/v1/media/summarize', {
    method: 'POST', key: buyer.key,
    body: { title: '城市美食探店', description: '今天带大家打卡一家藏在巷子里的老字号面馆。汤底熬制八小时，牛肉软烂入味。人均消费三十元，性价比很高。', tags: ['美食', '探店'] },
  });
  assert.equal(r.status, 200, r.text.slice(0, 200));
  const d = r.json.data;
  assert.ok(d.summary && d.summary.length >= 8, '应生成非空摘要');
  assert.ok(d.summary.length <= 170, '摘要应做长度压缩');
  assert.ok(Array.isArray(d.tags) && d.tags.length >= 1);
  assert.ok(d.tags.length <= 8 && d.tags.every((t) => t.length >= 1 && t.length <= 16), '标签应为短词且数量受限');
  assert.equal(d.basedOn, 'input');
  assert.ok(['ai', 'local', 'local-fallback'].includes(d.source), `source=${d.source}`);
  assert.equal(r.json.meta.creditsCost, 1);

  const empty = await req('/api/v1/media/summarize', { method: 'POST', key: buyer.key, body: {} });
  assert.equal(empty.status, 400);
  assert.equal(empty.json.code, 40001);
});

test('限时活动：双倍积分入账、限时折扣与公开活动摘要', async () => {
  const bonus = await req('/admin/api/campaigns', {
    method: 'POST', token: adminToken,
    body: { name: 'E2E 双倍积分', type: 'bonus', multiplier: 2, enabled: true, startsAt: 0, endsAt: Date.now() + 3600_000 },
  });
  assert.equal(bonus.status, 200, bonus.text.slice(0, 200));
  const bonusId = bonus.json.data.campaign.id;
  assert.equal(bonus.json.data.campaign.state, 'active');

  const pub = await req('/api/auth/public');
  assert.ok(pub.json.data.campaigns.some((c) => c.id === bonusId && c.type === 'bonus'));

  // 生成兑换码并由 bob 兑换 10 积分 → 双倍活动下实际到账 20
  const inv = await req('/admin/api/invites', { method: 'POST', token: adminToken, body: { credits: 10, count: 1, maxUses: 1, perUserLimit: 1 } });
  assert.equal(inv.status, 200, inv.text.slice(0, 200));
  const code = inv.json.data.invites[0].code;
  const bob = users.bob;
  const before = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  const redeem = await req('/api/user/redeem', { method: 'POST', token: bob.token, body: { code } });
  assert.equal(redeem.status, 200, redeem.text.slice(0, 200));
  assert.equal(redeem.json.data.entry.bonusExtra, 10, '双倍活动应额外加成 10 积分');
  const after = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  assert.equal(after - before, 20);

  const off = await req('/admin/api/campaigns', { method: 'POST', token: adminToken, body: { id: bonusId, enabled: false } });
  assert.equal(off.status, 200);

  // 限定来源的加成活动：sources=['checkin'] 不应对兑换码入账生效
  const scoped = await req('/admin/api/campaigns', {
    method: 'POST', token: adminToken,
    body: { name: '仅签到三倍', type: 'bonus', multiplier: 3, sources: ['checkin'], enabled: true, startsAt: 0, endsAt: Date.now() + 3600_000 },
  });
  assert.equal(scoped.status, 200, scoped.text.slice(0, 200));
  assert.deepEqual(scoped.json.data.campaign.sources, ['checkin']);
  const inv2 = await req('/admin/api/invites', { method: 'POST', token: adminToken, body: { credits: 10, count: 1, maxUses: 1, perUserLimit: 1 } });
  assert.equal(inv2.status, 200, inv2.text.slice(0, 200));
  const code2 = inv2.json.data.invites[0].code;
  const bobBefore = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  const redeem2 = await req('/api/user/redeem', { method: 'POST', token: bob.token, body: { code: code2 } });
  assert.equal(redeem2.status, 200, redeem2.text.slice(0, 200));
  assert.equal(redeem2.json.data.entry.bonusExtra || 0, 0, '限定来源活动不应作用于兑换码入账');
  const bobAfter = (await req('/api/auth/me', { token: bob.token })).json.data.user.credits;
  assert.equal(bobAfter - bobBefore, 10, '未命中来源限制应按原额入账');
  const delScoped = await req(`/admin/api/campaigns/${scoped.json.data.campaign.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delScoped.status, 200);

  // 限时折扣：media.parse 5 折，公开价格明细实时反映
  const disc = await req('/admin/api/campaigns', {
    method: 'POST', token: adminToken,
    body: { name: 'E2E 解析 5 折', type: 'discount', multiplier: 0.5, apiIds: ['media.parse'], enabled: true, startsAt: 0, endsAt: Date.now() + 3600_000 },
  });
  assert.equal(disc.status, 200, disc.text.slice(0, 200));
  const discId = disc.json.data.campaign.id;
  const pub2 = await req('/api/auth/public');
  const pb = pub2.json.data.pricing.apiPrices['media.parse'];
  assert.equal(pb.discount, 0.5, '公开价格明细应包含限时活动折扣');
  assert.equal(pb.discountSource, 'campaign');
  assert.equal(pb.listedCost, 0.5);

  const delBonus = await req(`/admin/api/campaigns/${bonusId}`, { method: 'DELETE', token: adminToken });
  assert.equal(delBonus.status, 200);
  const delDisc = await req(`/admin/api/campaigns/${discId}`, { method: 'DELETE', token: adminToken });
  assert.equal(delDisc.status, 200);
  const list = await req('/admin/api/campaigns', { token: adminToken });
  assert.ok(!list.json.data.campaigns.some((c) => c.id === bonusId || c.id === discId));
});

test('外部应用设备授权与云端 KV 存储', async () => {
  const conf = await req('/admin/api/external-auth/apps', { method: 'POST', token: adminToken, body: { name: '机密网关', publicClient: false, note: 'confidential' } });
  assert.equal(conf.status, 200, conf.text.slice(0, 200));
  const confApp = conf.json.data.app;
  const confSecret = conf.json.data.clientSecret;
  assert.ok(String(confSecret).startsWith('eas_'), '机密客户端应签发 client_secret');

  const pub = await req('/admin/api/external-auth/apps', { method: 'POST', token: adminToken, body: { name: '前端演示', publicClient: true } });
  assert.equal(pub.status, 200);
  const pubApp = pub.json.data.app;
  assert.equal(pub.json.data.clientSecret, '');

  const badSecret = await req('/api/external-auth/start', { method: 'POST', body: { clientId: confApp.clientId, clientSecret: 'wrong' } });
  assert.equal(badSecret.status, 401, '机密客户端 secret 错误应 401');

  const start = await req('/api/external-auth/start', { method: 'POST', body: { clientId: pubApp.clientId, deviceName: 'e2e-browser' } });
  assert.equal(start.status, 200, start.text.slice(0, 200));
  const sd = start.json.data;
  assert.match(sd.user_code, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.ok(String(sd.device_code).length >= 30);

  const buyer = users.buyer;
  const pend = await req(`/api/user/external-auth/pending?code=${encodeURIComponent(sd.user_code)}`, { token: buyer.token });
  assert.equal(pend.status, 200);
  assert.equal(pend.json.data.appName, '前端演示');
  assert.equal(pend.json.data.deviceName, 'e2e-browser');

  const poll1 = await req('/api/external-auth/poll', { method: 'POST', body: { clientId: pubApp.clientId, deviceCode: sd.device_code } });
  assert.equal(poll1.status, 200);
  assert.equal(poll1.json.data.status, 'pending');

  const confirm = await req('/api/user/external-auth/confirm', { method: 'POST', token: buyer.token, body: { code: sd.user_code, approve: true } });
  assert.equal(confirm.status, 200, confirm.text.slice(0, 200));
  assert.equal(confirm.json.data.status, 'authorized');

  const poll2 = await req('/api/external-auth/poll', { method: 'POST', body: { clientId: pubApp.clientId, deviceCode: sd.device_code } });
  assert.equal(poll2.status, 200);
  const pd = poll2.json.data;
  assert.equal(pd.status, 'authorized');
  assert.ok(String(pd.apiKey.secret).startsWith('apk_'), '应签发专用 API Key');
  assert.ok(String(pd.sessionToken).length > 40, '应签发会话 Token');
  assert.equal(pd.user.username, 'buyer');
  const buyerSess = await req('/api/user/sessions', { token: buyer.token });
  assert.equal(buyerSess.status, 200);
  const extEntry = buyerSess.json.data.sessions.find((x) => x.kind === 'external' && x.appName.includes('前端演示'));
  assert.ok(extEntry, '外部授权会话应出现在在线会话列表');
  assert.ok(extEntry.grantId, '外部会话应关联授权记录');

  assert.equal(pd.free, true, '同一应用首次授权应免费');
  assert.equal(pd.creditsCost, 0);

  const poll3 = await req('/api/external-auth/poll', { method: 'POST', body: { clientId: pubApp.clientId, deviceCode: sd.device_code } });
  assert.equal(poll3.status, 410, 'device_code 只能换取一次');
  assert.equal(poll3.json.data.status, 'used');

  const keyCall = await req('/api/v1/media/audio', { method: 'POST', key: pd.apiKey.secret, body: { text: 'https://www.bilibili.com/video/BV1xx411c7mD', sandbox: true } });
  assert.equal(keyCall.status, 200, '新签发的 Key 应立即可用');

  const me = await req('/api/auth/me', { token: pd.sessionToken });
  assert.equal(me.status, 200);
  assert.equal(me.json.data.user.username, 'buyer');

  const verify = await req('/api/external-auth/token/verify', { method: 'POST', body: { clientId: pubApp.clientId, token: pd.sessionToken } });
  assert.equal(verify.status, 200, `verify 应成功：${verify.text.slice(0, 200)}`);
  assert.equal(verify.json.data.valid, true);
  assert.equal(verify.json.data.userId, buyer.id);
  const verifyBad = await req('/api/external-auth/token/verify', { method: 'POST', body: { clientId: pubApp.clientId, token: 'broken' } });
  assert.equal(verifyBad.status, 401);

  const start2 = await req('/api/external-auth/start', { method: 'POST', body: { clientId: confApp.clientId, clientSecret: confSecret, deviceName: 'gateway' } });
  assert.equal(start2.status, 200);
  const sd2 = start2.json.data;
  await req('/api/user/external-auth/confirm', { method: 'POST', token: buyer.token, body: { code: sd2.user_code, approve: true } });
  const poll4 = await req('/api/external-auth/poll', { method: 'POST', body: { clientId: confApp.clientId, clientSecret: confSecret, deviceCode: sd2.device_code } });
  assert.equal(poll4.status, 200);
  assert.equal(poll4.json.data.status, 'authorized');
  const token2 = poll4.json.data.sessionToken;
  const apiKey2 = poll4.json.data.apiKey.secret;

  const noAuth = await req('/api/external-auth/cloud/sessions', { headers: { 'X-Client-Id': pubApp.clientId } });
  assert.equal(noAuth.status, 401, '云端接口缺会话 Token 应 401');
  const put = await req('/api/external-auth/cloud/sessions/sess_1', {
    method: 'PUT', token: token2,
    headers: { 'X-Client-Id': confApp.clientId, 'X-Client-Secret': confSecret },
    body: { value: { schemaVersion: 1, id: 'sess_1', title: 'hi' } },
  });
  assert.equal(put.status, 200, put.text.slice(0, 200));
  const get = await req('/api/external-auth/cloud/sessions/sess_1', { token: token2, headers: { 'X-Client-Id': confApp.clientId, 'X-Client-Secret': confSecret } });
  assert.equal(get.status, 200, `get 应成功：${get.text.slice(0, 300)}`);
  assert.equal(get.json.data.value.id, 'sess_1', `get value：${get.text.slice(0, 300)}`);
  const list = await req('/api/external-auth/cloud/sessions', { token: token2, headers: { 'X-Client-Id': confApp.clientId, 'X-Client-Secret': confSecret } });
  assert.equal(list.status, 200);
  assert.equal(list.json.data.count, 1);
  const cloudNoSecret = await req('/api/external-auth/cloud/sessions', { token: token2, headers: { 'X-Client-Id': confApp.clientId } });
  assert.equal(cloudNoSecret.status, 401, '机密客户端云端接口缺 secret 应拒绝');

  const grants = await req('/api/user/external-auth/grants', { token: buyer.token });
  assert.equal(grants.status, 200);
  const g = grants.json.data.grants.find((x) => x.appId === pubApp.id);
  assert.ok(g, '应存在公共客户端授权记录');
  assert.equal(g.keyEnabled, true);
  const revoke = await req(`/api/user/external-auth/grants/${g.id}`, { method: 'DELETE', token: buyer.token });
  assert.equal(revoke.status, 200);
  const keyAfter = await req('/api/v1/media/audio', { method: 'POST', key: pd.apiKey.secret, body: { text: 'https://www.bilibili.com/video/BV1xx411c7mD', sandbox: true } });
  assert.equal(keyAfter.status, 403, '吊销后专用 Key 应失效');
  const verifyAfter = await req('/api/external-auth/token/verify', { method: 'POST', body: { clientId: pubApp.clientId, token: pd.sessionToken } });
  assert.equal(verifyAfter.status, 401, '吊销后其签发的会话 Token 校验应失败');
  const cloudAfter = await req('/api/external-auth/cloud/sessions', { token: pd.sessionToken, headers: { 'X-Client-Id': pubApp.clientId } });
  assert.equal(cloudAfter.status, 401, '吊销后会话 Token 访问云端存储应 401');

  // 吊销后再次授权：关闭每日免费后按 externalAuthCost（默认 100）扣费
  const setFree0 = await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { externalAuthFreePerDay: 0 } });
  assert.equal(setFree0.status, 200);
  const bal0 = (await req('/api/auth/me', { token: buyer.token })).json.data.user.credits;
  const start3 = await req('/api/external-auth/start', { method: 'POST', body: { clientId: pubApp.clientId, deviceName: 'second' } });
  assert.equal(start3.status, 200);
  assert.equal(start3.json.data.auth_cost, 100, 'start 响应应告知授权费用');
  const sd3 = start3.json.data;
  const pend3 = await req(`/api/user/external-auth/pending?code=${encodeURIComponent(sd3.user_code)}`, { token: buyer.token });
  assert.equal(pend3.json.data.firstFree, false, '非首次授权不再免费');
  assert.equal(pend3.json.data.authCost, 100);
  const confirm3 = await req('/api/user/external-auth/confirm', { method: 'POST', token: buyer.token, body: { code: sd3.user_code, approve: true } });
  assert.equal(confirm3.status, 200, `confirm3 应成功：${confirm3.text.slice(0, 200)}`);
  const poll5 = await req('/api/external-auth/poll', { method: 'POST', body: { clientId: pubApp.clientId, deviceCode: sd3.device_code } });
  assert.equal(poll5.status, 200, poll5.text.slice(0, 200));
  assert.equal(poll5.json.data.status, 'authorized', `poll5: ${poll5.text.slice(0, 200)}`);
  assert.equal(poll5.json.data.free, false);
  assert.equal(poll5.json.data.creditsCost, 100);
  const bal1 = (await req('/api/auth/me', { token: buyer.token })).json.data.user.credits;
  assert.equal(Math.round((bal0 - bal1) * 10000) / 10000, 100, '应扣除 100 积分授权费');

  // 恢复每日免费额度（默认 1 次）：第三次授权走每日免费，第四次再次计费
  const setFree1 = await req('/admin/api/settings', { method: 'POST', token: adminToken, body: { externalAuthFreePerDay: 1 } });
  assert.equal(setFree1.status, 200);
  const start4 = await req('/api/external-auth/start', { method: 'POST', body: { clientId: pubApp.clientId, deviceName: 'daily-free' } });
  assert.equal(start4.status, 200);
  const sd4 = start4.json.data;
  assert.equal(sd4.free_per_day, 1);
  const pend4 = await req(`/api/user/external-auth/pending?code=${encodeURIComponent(sd4.user_code)}`, { token: buyer.token });
  assert.equal(pend4.json.data.freeReason, 'daily', '应命中每日免费额度');
  assert.equal(pend4.json.data.authCost, 0);
  await req('/api/user/external-auth/confirm', { method: 'POST', token: buyer.token, body: { code: sd4.user_code, approve: true } });
  const poll6 = await req('/api/external-auth/poll', { method: 'POST', body: { clientId: pubApp.clientId, deviceCode: sd4.device_code } });
  assert.equal(poll6.json.data.status, 'authorized');
  assert.equal(poll6.json.data.free, true);
  assert.equal(poll6.json.data.freeReason, 'daily');
  assert.equal(poll6.json.data.creditsCost, 0);

  const start5 = await req('/api/external-auth/start', { method: 'POST', body: { clientId: pubApp.clientId, deviceName: 'over-quota' } });
  assert.equal(start5.status, 200);
  const sd5 = start5.json.data;
  const pend5 = await req(`/api/user/external-auth/pending?code=${encodeURIComponent(sd5.user_code)}`, { token: buyer.token });
  assert.equal(pend5.json.data.freeReason, null, '当日免费额度已用完应计费');
  assert.equal(pend5.json.data.authCost, 100);
  await req('/api/user/external-auth/confirm', { method: 'POST', token: buyer.token, body: { code: sd5.user_code, approve: true } });
  const poll7 = await req('/api/external-auth/poll', { method: 'POST', body: { clientId: pubApp.clientId, deviceCode: sd5.device_code } });
  assert.equal(poll7.json.data.status, 'authorized');
  assert.equal(poll7.json.data.free, false);
  assert.equal(poll7.json.data.creditsCost, 100, '超出每日免费额度应扣 100 积分');

  const ov = await req('/admin/api/external-auth', { token: adminToken });
  assert.equal(ov.status, 200);
  assert.ok(ov.json.data.stats.apps >= 2);
  const delApp = await req(`/admin/api/external-auth/apps/${confApp.id}`, { method: 'DELETE', token: adminToken });
  assert.equal(delApp.status, 200);
  const key2After = await req('/api/v1/media/audio', { method: 'POST', key: apiKey2, body: { text: 'https://www.bilibili.com/video/BV1xx411c7mD', sandbox: true } });
  assert.equal(key2After.status, 403, '删除应用应吊销其全部授权');
  const cloudToken2 = await req('/api/external-auth/cloud/sessions', { token: token2, headers: { 'X-Client-Id': confApp.clientId, 'X-Client-Secret': confSecret } });
  assert.ok([401, 404].includes(cloudToken2.status), `删除应用后其签发的会话 Token 应立即失效（应用已删返回 404）：${cloudToken2.status}`);
});
