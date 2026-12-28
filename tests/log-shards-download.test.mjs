import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-shards-'));
process.env.API_PLATFORM_DATA_DIR = TMP;
const store = await import('../src/store.mjs');
const { realtimeStats, recordMetric, resetMetrics } = await import('../src/metrics.mjs');
const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
const userApi = fs.readFileSync(path.join(ROOT, 'src', 'server', 'user-api.mjs'), 'utf8');
const scheduler = fs.readFileSync(path.join(ROOT, 'src', 'scheduler.mjs'), 'utf8');
test.after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });

test('全站日志分片：每文件 200 条，最多 11 文件（2200 条），超出整文件删除', () => {
  store.clearLogs();
  for (let i = 0; i < 2250; i++) {
    store.appendLog({ id: `r${i}`, at: Date.now() + i, api: '/api/v1/media/parse', status: 200, ok: true, code: 0, creditsCost: 1, elapsedMs: 10 });
  }
  store.flushDbSave();
  const files = fs.readdirSync(TMP).filter((f) => /^logs\.\d{3}\.json$/.test(f)).sort().reverse();
  assert.equal(files.length, 11, '最多保留 11 个分片文件');
  for (const f of files) {
    const arr = JSON.parse(fs.readFileSync(path.join(TMP, f), 'utf8'));
    assert.ok(arr.length <= 200, `${f} 不超过 200 条`);
  }
  const total = files.reduce((a, f) => a + JSON.parse(fs.readFileSync(path.join(TMP, f), 'utf8')).length, 0);
  assert.equal(total, 2200, '总计 2200 条');
  assert.equal(store.listLogs({ limit: 2000 }).length, 2000);
  assert.equal(store.listLogs({ limit: 2000 })[0].id, 'r2249');
});

test('非法路径记录：404 标记 illegal 且可在日志中检索', () => {
  store.appendLog({ id: 'bad1', at: Date.now(), api: '/api/v1/config.json', status: 404, ok: false, code: 40401, illegal: true, message: '非法路径访问' });
  store.appendLog({ id: 'bad2', at: Date.now(), api: '/api/v1/auto_login', status: 404, ok: false, code: 40401, illegal: true, message: '非法路径访问' });
  const items = store.listLogs({ limit: 2200 }).filter((l) => l.illegal || (l.status === 404 && l.code === 40401));
  assert.ok(items.length >= 2);
  assert.ok(items.some((l) => l.api === '/api/v1/config.json'));
});

test('存量用户免费套餐 500 积分补发且幂等', () => {
  const u = store.createUser({ username: 'legacy_free', password: 'pass123456' });
  store.updateUser(u.id, { freePlanGranted: false, credits: 0, creditLots: [] });
  const n1 = store.migrateFreePlanForUsers();
  assert.ok(n1 >= 1);
  assert.equal(store.usableCredits(u.id), 500);
  assert.equal(store.creditLotsView(store.getUserById(u.id)).some((l) => l.source === 'plan'), true);
  const n2 = store.migrateFreePlanForUsers();
  assert.equal(n2, 0, '重复执行不重复发放');
});

test('实时流量指标按分钟聚合', () => {
  resetMetrics();
  const now = Date.now();
  for (let i = 0; i < 5; i++) recordMetric({ at: now, status: 200, creditsCost: 0.5, elapsedMs: 12 + i });
  recordMetric({ at: now, status: 500, creditsCost: 0, elapsedMs: 80 });
  const rt = realtimeStats(now);
  assert.equal(rt.calls5m, 6);
  assert.equal(rt.err5xx5m, 1);
  assert.equal(rt.credits60m, 2.5);
  assert.equal(rt.qps5m, 0.02);
  assert.ok(rt.p95Ms >= 80);
});

test('多线程下载扣费显示 MB、下载任务中心、Key 告警与定时任务重试', () => {
  assert.match(userApi, /stepBytes \/ 1048576/);
  assert.match(userApi, /recordProxyTask\(user\.id/);
  assert.match(userApi, /keyAlerts/);
  assert.match(scheduler, /maxAttempts = 3/);
  assert.match(scheduler, /history\.unshift/);
  assert.match(app, /data-action="downloads"|value: 'downloads'/);
  assert.match(app, /clear-proxy-tasks/);
  assert.match(app, /state\.userState\?\.keyAlerts/);
  assert.match(app, /state\.userExtras\.realtime/);
  assert.match(app, /非法路径访问记录/);
});
