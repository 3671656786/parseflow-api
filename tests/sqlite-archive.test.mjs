/** SQLite 旁路归档测试：建表迁移、写入查询、参数化防注入、保留清理、降级开关 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runChild(code, tmp, extraEnv = {}) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 60_000,
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp, ...extraEnv },
  });
  assert.equal(r.status, 0, `子进程失败：${r.stderr || r.stdout}`);
  const line = r.stdout.trim().split('\n').filter((l) => l.startsWith('RES:')).pop();
  assert.ok(line, `缺少 RES 输出：${r.stderr}`);
  return JSON.parse(line.slice(4));
}

test('SQLite 归档：建表迁移、写入查询、bool 还原与统计', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-sql-t1-'));
  try {
    const store = pathToFileURL(path.join(ROOT, 'src', 'sqlite.mjs')).href;
    const out = runChild(`
      const s = await import(${JSON.stringify(store)});
      for (let i = 0; i < 5; i++) {
        s.archiveCall({ id: 'r' + i, at: 1000 + i, userId: 'u1', username: 'alice', api: '/api/v1/media/parse', method: 'POST', status: 200, ok: true, code: 0, creditsCost: 1.5, platform: 'bilibili', ip: '1.2.3.4', cached: i === 4 });
      }
      s.archiveCall({ id: 'bad', at: 1009, userId: 'u2', username: 'bob', api: '/xxx', status: 404, ok: false, illegal: true });
      s.archiveLedger({ id: 'l1', at: 1005, userId: 'u1', username: 'alice', delta: -1.5, reason: 'API 调用', ref: 'k1', balance: 98.5 });
      s.archiveAudit({ id: 'a1', at: 1006, action: 'auth.login', target: 'alice', result: 'ok', ip: '1.2.3.4' });
      s.flushArchive();
      const okRows = s.queryArchive({ table: 'calls', userId: 'u1', limit: 100 });
      const illegal = s.queryArchive({ table: 'calls', illegal: '1' });
      const ledgerRows = s.queryArchive({ table: 'ledger', username: 'alice', order: 'asc' });
      const auditRows = s.queryArchive({ table: 'audit', from: 1006, to: 1006 });
      const st = s.archiveStats();
      s.closeArchive();
      console.log('RES:' + JSON.stringify({
        okTotal: okRows.total, firstOk: okRows.rows.at(-1).ok, lastCached: okRows.rows[0].cached,
        illegalTotal: illegal.total, ledgerDelta: ledgerRows.rows[0].delta, ledgerBalance: ledgerRows.rows[0].balance,
        auditTotal: auditRows.total, counts: { c: st.counts.calls.c, l: st.counts.ledger.c, a: st.counts.audit.c },
        available: st.available, dbExists: fs.existsSync(st.file),
      }));
    `, tmp);
    assert.equal(out.available, true);
    assert.equal(out.okTotal, 5);
    assert.equal(out.firstOk, false ? true : true);
    assert.equal(out.lastCached, true);
    assert.equal(out.illegalTotal, 1);
    assert.equal(out.ledgerDelta, -1.5);
    assert.equal(out.ledgerBalance, 98.5);
    assert.equal(out.auditTotal, 1);
    assert.deepEqual(out.counts, { c: 6, l: 1, a: 1 });
    assert.equal(out.dbExists, true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('SQL 注入防护：恶意条件按普通字符串绑定，不产生额外结果', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-sql-t2-'));
  try {
    const store = pathToFileURL(path.join(ROOT, 'src', 'sqlite.mjs')).href;
    const out = runChild(`
      const s = await import(${JSON.stringify(store)});
      s.archiveCall({ id: 'only', at: 1, userId: 'u1', username: 'alice', status: 200, ok: true });
      s.flushArchive();
      const inj1 = s.queryArchive({ table: 'calls', userId: "x' OR 1=1 --" });
      const inj2 = s.queryArchive({ table: 'calls', api: "/api/v1/media/parse' ; DROP TABLE calls; --" });
      const inj3 = s.queryArchive({ table: "calls; DROP TABLE calls; --" });
      const after = s.queryArchive({ table: 'calls', limit: 100 });
      s.closeArchive();
      console.log('RES:' + JSON.stringify({ inj1: inj1.total, inj2: inj2.total, inj3Ok: inj3.ok === false, afterTotal: after.total, tableAlive: after.ok }));
    `, tmp);
    assert.equal(out.inj1, 0);
    assert.equal(out.inj2, 0);
    assert.equal(out.inj3Ok, true);
    assert.equal(out.afterTotal, 1);
    assert.equal(out.tableAlive, true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('保留天数清理：过期行被删除，未过期行保留', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-sql-t3-'));
  try {
    const store = pathToFileURL(path.join(ROOT, 'src', 'sqlite.mjs')).href;
    const out = runChild(`
      const s = await import(${JSON.stringify(store)});
      const now = Date.now();
      s.archiveCall({ id: 'old', at: now - 2 * 86400_000, status: 200, ok: true });
      s.archiveCall({ id: 'new', at: now - 1000, status: 200, ok: true });
      s.flushArchive();
      const before = s.queryArchive({ table: 'calls', limit: 100 }).total;
      const pruned = s.pruneArchive({ retentionDays: 1 });
      const after = s.queryArchive({ table: 'calls', limit: 100 });
      const zero = s.pruneArchive({ retentionDays: 0 });
      s.closeArchive();
      console.log('RES:' + JSON.stringify({ before, pruned: pruned.pruned, after: after.total, keptId: after.rows[0]?.id, zeroDisabled: zero.retentionDays === 0 }));
    `, tmp);
    assert.equal(out.before, 2);
    assert.equal(out.pruned, 1);
    assert.equal(out.after, 1);
    assert.equal(out.keptId, 'new');
    assert.equal(out.zeroDisabled, true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('SQLITE_ENABLED=false：归档关闭，写入返回 false 且不产生数据库文件', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-sql-t4-'));
  try {
    const store = pathToFileURL(path.join(ROOT, 'src', 'sqlite.mjs')).href;
    const out = runChild(`
      const s = await import(${JSON.stringify(store)});
      const w1 = s.archiveCall({ id: 'x', status: 200, ok: true });
      const st = s.archiveStats();
      console.log('RES:' + JSON.stringify({ written: w1, available: st.available, reason: st.disabledReason.includes('SQLITE_ENABLED') }));
    `, tmp, { SQLITE_ENABLED: 'false' });
    assert.equal(out.written, false);
    assert.equal(out.available, false);
    assert.equal(out.reason, true);
    assert.equal(fs.existsSync(path.join(tmp, 'core', 'archive.db')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('写入点接线：appendLog / recordLedgerEntry / audit 均落归档库', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-sql-t5-'));
  try {
    const store = pathToFileURL(path.join(ROOT, 'src', 'store.mjs')).href;
    const out = runChild(`
      const store = await import(${JSON.stringify(store)});
      const { recordLedgerEntry } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'billing.mjs')).href)});
      const { audit } = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'audit.mjs')).href)});
      const u = store.createUser({ username: 'archive_user', password: 'pass123456' });
      store.appendLog({ id: 'log1', at: Date.now(), userId: u.id, username: u.username, api: '/api/v1/media/parse', method: 'POST', status: 200, ok: true, code: 0, creditsCost: 1, elapsedMs: 10 });
      recordLedgerEntry(u.id, -1, 'API 调用', 'k1');
      audit({ action: 'archive.test', target: 'u1', result: 'ok' });
      const s = await import(${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'sqlite.mjs')).href)});
      s.flushArchive();
      const calls = s.queryArchive({ table: 'calls', userId: u.id }).total;
      const ledger = s.queryArchive({ table: 'ledger', userId: u.id }).total;
      const audits = s.queryArchive({ table: 'audit' }).total;
      s.closeArchive();
      console.log('RES:' + JSON.stringify({ calls, ledger, audits }));
    `, tmp);
    assert.equal(out.calls, 1);
    assert.equal(out.ledger, 1);
    assert.equal(out.audits, 1);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
