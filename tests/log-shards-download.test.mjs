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
test.after(async () => { try { (await import('../src/sqlite.mjs')).closeArchive(); } catch { /* ignore */ } fs.rmSync(TMP, { recursive: true, force: true }); });

test('全站日志分片：每文件 200 条，最多 10 文件（2000 条），超出整文件删除', () => {
  store.clearLogs();
  for (let i = 0; i < 2250; i++) {
    store.appendLog({ id: `r${i}`, at: Date.now() + i, api: '/api/v1/media/parse', status: 200, ok: true, code: 0, creditsCost: 1, elapsedMs: 10 });
  }
  store.flushDbSave();
  const files = fs.readdirSync(path.join(TMP, 'logs', 'shards')).filter((f) => /^logs\.\d{3}\.json$/.test(f)).sort().reverse();
  const readShard = (f) => JSON.parse(fs.readFileSync(path.join(TMP, 'logs', 'shards', f), 'utf8'));
  assert.equal(files.length, 10, '最多保留 10 个分片文件');
  for (const f of files) {
    const arr = readShard(f);
    assert.ok(arr.length <= 200, `${f} 不超过 200 条`);
  }
  const total = files.reduce((a, f) => a + readShard(f).length, 0);
  assert.equal(total, 2000, '总计 2000 条');
  assert.equal(store.listLogs({ limit: 2000 }).length, 2000);
  assert.equal(store.listLogs({ limit: 2000 })[0].id, 'r2249');
});

test('普通用户日志 1 个文件 200 条，超出 200 后自动清除旧记录', () => {
  const u = store.createUser({ username: 'log_limit_user', password: 'pass123456' });
  store.clearLogs(u.id);
  for (let i = 0; i < 260; i++) {
    store.appendLog({ id: `u${i}`, at: Date.now() + i, userId: u.id, api: '/api/v1/media/parse', status: 200, ok: true, code: 0, creditsCost: 1, elapsedMs: 5 });
  }
  store.flushDbSave();
  const file = path.join(TMP, 'users', 'homes', u.id, 'logs.json');
  assert.ok(fs.existsSync(file));
  const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(arr.length, 200, '单用户仅保留 1 个文件（200 条）');
  assert.equal(arr[0].id, 'u259');
  assert.equal(store.listLogs({ userId: u.id, limit: 200 }).length, 200);
  assert.equal(store.listLogs({ userId: u.id, limit: 200 })[0].id, 'u259');
  store.clearLogs(u.id);
  assert.equal(fs.existsSync(file), false, '清空个人日志后文件删除');
});

test('用户注册编号与账号文件：管理员固定 1，其余按注册顺序递增', () => {
  store.ensureAdmin();
  store.flushDbSave();
  const admin = store.listUsers().find((u) => u.role === 'admin');
  assert.equal(admin.no, 1, '超级管理员为系统账号编号 1');
  assert.ok(fs.existsSync(path.join(TMP, 'users', 'accounts', '1-100', '1.json')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(TMP, 'users', 'accounts', '1-100', '1.json'), 'utf8')).id, admin.id);
  const before = store.listUsers().length;
  const u1 = store.createUser({ username: 'seq_user_a', password: 'pass123456' });
  const u2 = store.createUser({ username: 'seq_user_b', password: 'pass123456' });
  store.flushDbSave();
  assert.equal(u1.no, before + 1);
  assert.equal(u2.no, before + 2);
  assert.equal(store.accountDirOf(1), path.join(TMP, 'users', 'accounts', '1-100'));
  assert.equal(store.accountDirOf(100), path.join(TMP, 'users', 'accounts', '1-100'));
  assert.equal(store.accountDirOf(101), path.join(TMP, 'users', 'accounts', '101-200'));
  assert.ok(fs.existsSync(store.accountFilePath(u1.no)));
  assert.ok(fs.existsSync(store.accountFilePath(u2.no)));
  assert.equal(store.publicUserView(u1).no, u1.no);
});

test('非法路径记录：404 标记 illegal 且可在日志中检索', () => {
  store.appendLog({ id: 'bad1', at: Date.now(), api: '/api/v1/config.json', status: 404, ok: false, code: 40401, illegal: true, message: '非法路径访问' });
  store.appendLog({ id: 'bad2', at: Date.now(), api: '/api/v1/auto_login', status: 404, ok: false, code: 40401, illegal: true, message: '非法路径访问' });
  const items = store.listLogs({ limit: 2000 }).filter((l) => l.illegal || (l.status === 404 && l.code === 40401));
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
