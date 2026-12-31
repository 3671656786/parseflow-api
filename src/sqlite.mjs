/**
 * SQLite 旁路归档（可选，默认开启）：
 * - 归档全站调用日志、积分流水、审计记录的完整历史（主存储 JSON 分片仍是权威，保留策略不变）
 * - Node 22.5+ 内置 node:sqlite，零第三方依赖；不可用或出错时自动禁用，不影响任何 API
 * - 全部读写使用 prepared statements 参数化，杜绝 SQL 注入
 * - 批量缓冲异步写入（2 秒或 800 条触发 flush），不阻塞解析与扣费热路径
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { dataPath } from './data-paths.mjs';

let DatabaseSync = null;
let db = null;
let enabled = null;          // null = 尚未初始化
let configFile = '';
let retentionDays = 0;
let disabledReason = '';
let queue = { calls: [], ledger: [], audit: [] };
let flushTimer = null;
let pruneTimer = null;
let lastError = '';
let lastWriteAt = 0;

const QUEUE_FLUSH_SIZE = 800;
const QUEUE_FLUSH_MS = 2000;
const PRUNE_INTERVAL_MS = 6 * 3600_000;

export function sqliteConfig() {
  if (enabled === null) initArchive();
  return {
    // enabled = 用户开关；available = 运行时真正可用（开关开 且 node:sqlite 可用 且未因故障禁用）
    enabled: process.env.SQLITE_ENABLED !== 'false',
    available: Boolean(db),
    file: configFile,
    retentionDays,
    disabledReason,
    lastError,
    lastWriteAt,
  };
}

function initArchive() {
  enabled = process.env.SQLITE_ENABLED !== 'false';
  configFile = String(process.env.SQLITE_FILE || '').trim() || dataPath('core/archive.db');
  const days = Number(process.env.SQLITE_RETENTION_DAYS);
  retentionDays = Number.isFinite(days) && days > 0 ? Math.floor(days) : 0;
  if (!enabled) { disabledReason = '已在 .env 关闭（SQLITE_ENABLED=false）'; return; }
  try {
    // 同步加载：Node 22.5+ 内置 node:sqlite；低版本 require 抛错走禁用分支，不影响服务
    DatabaseSync = createRequire(import.meta.url)('node:sqlite').DatabaseSync;
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    db = new DatabaseSync(configFile);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA busy_timeout = 3000;');
    migrate();
    flushTimer = setInterval(() => { try { flush(); } catch { /* 下次重试 */ } }, QUEUE_FLUSH_MS);
    flushTimer.unref?.();
    if (retentionDays > 0) {
      pruneTimer = setInterval(() => { try { pruneArchive(); } catch { /* ignore */ } }, PRUNE_INTERVAL_MS);
      pruneTimer.unref?.();
    }
  } catch (e) {
    db = null;
    disabledReason = `初始化失败：${e?.message || e}`;
    console.error('[SQLite 归档禁用]', disabledReason);
  }
}

const SCHEMA_VERSION = 1;

function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS calls (
      id TEXT, at INTEGER, userId TEXT, username TEXT, api TEXT, method TEXT,
      keyId TEXT, keyName TEXT, status INTEGER, ok INTEGER, code INTEGER,
      message TEXT, elapsedMs INTEGER, creditsCost REAL, platform TEXT,
      ip TEXT, rid TEXT, cached INTEGER, illegal INTEGER, ua TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_calls_at ON calls(at);
    CREATE INDEX IF NOT EXISTS idx_calls_user ON calls(userId, at);
    CREATE INDEX IF NOT EXISTS idx_calls_api ON calls(api, at);
    CREATE TABLE IF NOT EXISTS ledger (
      id TEXT, at INTEGER, userId TEXT, username TEXT, delta REAL, reason TEXT, ref TEXT, balance REAL
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger(userId, at);
    CREATE INDEX IF NOT EXISTS idx_ledger_at ON ledger(at);
    CREATE TABLE IF NOT EXISTS audit (
      id TEXT, at INTEGER, action TEXT, target TEXT, result TEXT, ip TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_audit_at ON audit(at);
  `);
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version');
  if (!row) db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION));
}

/* ───────────── 写入（缓冲队列） ───────────── */

function enqueue(table, row) {
  if (enabled === null) initArchive();
  if (!db) return false;
  queue[table].push(row);
  if (queue[table].length >= QUEUE_FLUSH_SIZE) {
    try { flush(); } catch (e) { markFailure(e); }
  }
  return true;
}

const stmtCache = new Map();
function stmt(table) {
  if (!stmtCache.has(table)) {
    const sql = table === 'calls'
      ? 'INSERT INTO calls (id, at, userId, username, api, method, keyId, keyName, status, ok, code, message, elapsedMs, creditsCost, platform, ip, rid, cached, illegal, ua) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
      : table === 'ledger'
        ? 'INSERT INTO ledger (id, at, userId, username, delta, reason, ref, balance) VALUES (?,?,?,?,?,?,?,?)'
        : 'INSERT INTO audit (id, at, action, target, result, ip) VALUES (?,?,?,?,?,?)';
    stmtCache.set(table, db.prepare(sql));
  }
  return stmtCache.get(table);
}

function flush() {
  for (const table of ['calls', 'ledger', 'audit']) {
    const rows = queue[table];
    if (!rows.length) continue;
    queue[table] = [];
    try {
      const insert = stmt(table);
      for (const r of rows) insert.run(...r);
      lastWriteAt = Date.now();
    } catch (e) {
      // 失败的行放回队首，保留数据待下次重试
      queue[table] = rows.concat(queue[table]);
      throw e;
    }
  }
}

function markFailure(e) {
  lastError = String(e?.message || e);
  console.error('[SQLite 归档写入失败]', lastError);
}

export function archiveCall(entry = {}) {
  try {
    return enqueue('calls', [
      String(entry.id || ''), Number(entry.at) || Date.now(), String(entry.userId || ''),
      String(entry.username || ''), String(entry.api || ''), String(entry.method || ''),
      String(entry.keyId || ''), String(entry.keyName || ''), Number(entry.status) || 0,
      entry.ok ? 1 : 0, Number(entry.code) || 0, String(entry.message || '').slice(0, 500),
      Number(entry.elapsedMs) || 0, Number(entry.creditsCost) || 0, String(entry.platform || ''),
      String(entry.ip || ''), String(entry.rid || ''), entry.cached ? 1 : 0,
      entry.illegal ? 1 : 0, String(entry.ua || '').slice(0, 300),
    ]);
  } catch (e) { markFailure(e); return false; }
}

export function archiveLedger(entry = {}) {
  try {
    return enqueue('ledger', [
      String(entry.id || ''), Number(entry.at) || Date.now(), String(entry.userId || ''),
      String(entry.username || ''), Number(entry.delta) || 0, String(entry.reason || '').slice(0, 300),
      String(entry.ref || '').slice(0, 200), Number(entry.balance) || 0,
    ]);
  } catch (e) { markFailure(e); return false; }
}

export function archiveAudit(entry = {}) {
  try {
    return enqueue('audit', [
      String(entry.id || ''), Number(entry.at) || Date.now(), String(entry.action || '').slice(0, 120),
      String(entry.target || '').slice(0, 200), String(entry.result || '').slice(0, 120),
      String(entry.ip || ''),
    ]);
  } catch (e) { markFailure(e); return false; }
}

/* ───────────── 查询（全参数化，字段白名单） ───────────── */

const TABLES = Object.freeze({
  calls: { cols: ['id', 'at', 'userId', 'username', 'api', 'method', 'keyId', 'keyName', 'status', 'ok', 'code', 'message', 'elapsedMs', 'creditsCost', 'platform', 'ip', 'rid', 'cached', 'illegal', 'ua'], bool: ['ok', 'cached', 'illegal'] },
  ledger: { cols: ['id', 'at', 'userId', 'username', 'delta', 'reason', 'ref', 'balance'], bool: [] },
  audit: { cols: ['id', 'at', 'action', 'target', 'result', 'ip'], bool: [] },
});

/**
 * 归档查询。全部条件以 ? 占位绑定；字段名来自白名单，排序仅允许 at 升降序。
 * opts: { table, from, to, userId, username, api, ok, illegal, limit, offset, order }
 */
export function queryArchive(opts = {}) {
  if (enabled === null) initArchive();
  if (!db) return { ok: false, disabled: true, reason: disabledReason, rows: [], total: 0 };
  const table = String(opts.table || 'calls');
  const def = TABLES[table];
  if (!def) return { ok: false, reason: `未知归档表：${table}（可选 ${Object.keys(TABLES).join('/')}）`, rows: [], total: 0 };
  const where = [];
  const params = [];
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.floor(n) : null; };
  const f = num(opts.from); if (f !== null) { where.push('at >= ?'); params.push(f); }
  const t = num(opts.to); if (t !== null) { where.push('at <= ?'); params.push(t); }
  const uid = String(opts.userId || '').trim(); if (uid) { where.push('userId = ?'); params.push(uid); }
  const uname = String(opts.username || '').trim(); if (uname) { where.push('username = ?'); params.push(uname); }
  if (table === 'calls') {
    const api = String(opts.api || '').trim(); if (api) { where.push('api = ?'); params.push(api); }
    if (opts.ok === '1' || opts.ok === 1 || opts.ok === true) { where.push('ok = 1'); }
    else if (opts.ok === '0' || opts.ok === 0 || opts.ok === false) { where.push('ok = 0'); }
    if (opts.illegal === '1' || opts.illegal === 1 || opts.illegal === true) { where.push('illegal = 1'); }
  }
  const limit = Math.min(500, Math.max(1, num(opts.limit) || 50));
  const offset = Math.max(0, num(opts.offset) || 0);
  const order = opts.order === 'asc' ? 'at ASC' : 'at DESC';
  const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const countRow = db.prepare(`SELECT COUNT(*) AS c FROM ${table}${whereSql}`).get(...params);
  const rows = db.prepare(`SELECT ${def.cols.join(', ')} FROM ${table}${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  for (const r of rows) for (const b of def.bool) r[b] = Boolean(r[b]);
  return { ok: true, table, rows, total: countRow?.c || 0, limit, offset };
}

/* ───────────── 统计 / 清理 / 退出 ───────────── */

export function archiveStats() {
  if (enabled === null) initArchive();
  const cfg = sqliteConfig();
  if (!db) return { ...cfg, sizeBytes: 0, counts: {} };
  let sizeBytes = 0;
  try { sizeBytes = fs.statSync(configFile).size; } catch { /* ignore */ }
  const counts = {};
  for (const table of Object.keys(TABLES)) {
    try { counts[table] = db.prepare(`SELECT COUNT(*) AS c, MAX(at) AS latest FROM ${table}`).get(); } catch { counts[table] = { c: 0, latest: 0 }; }
  }
  return { ...cfg, sizeBytes, counts };
}

/** 按保留天数清理过期归档（retentionDays=0 表示永久保留） */
export function pruneArchive({ retentionDays: overrideDays } = {}) {
  if (enabled === null) initArchive();
  if (!db) return { ok: false, disabled: true };
  const days = Number.isFinite(overrideDays) && overrideDays > 0 ? Math.floor(overrideDays) : retentionDays;
  if (!(days > 0)) return { ok: true, pruned: 0, retentionDays: 0 };
  const cutoff = Date.now() - days * 86400_000;
  let pruned = 0;
  try { db.checkpoint?.(); } catch { /* ignore */ }
  for (const table of ['calls', 'ledger', 'audit']) {
    const r = db.prepare(`DELETE FROM ${table} WHERE at < ?`).run(cutoff);
    pruned += Number(r.changes) || 0;
  }
  return { ok: true, pruned, retentionDays: days, cutoff };
}

/** 备份前调用：把 WAL 合并进主库文件，确保 archive.db 单文件备份完整 */
export function checkpointArchive() {
  try { db?.checkpoint?.(); } catch { /* ignore */ }
}

export function flushArchive() {
  if (!db) return;
  try { flush(); } catch (e) { markFailure(e); }
}

export function closeArchive() {
  flushArchive();
  try { db?.close(); } catch { /* ignore */ }
  db = null;
  if (flushTimer) { clearInterval(flushTimer); flushTimer = null; }
  if (pruneTimer) { clearInterval(pruneTimer); pruneTimer = null; }
}

/** reload-env 后重新读取配置并重连 */
export function reloadArchive() {
  closeArchive();
  enabled = null;
  disabledReason = '';
  lastError = '';
  stmtCache.clear();
  initArchive();
  return sqliteConfig();
}

process.on('exit', () => {
  try { flushArchive(); } catch { /* 退出阶段忽略 */ }
  try { db?.close(); } catch { /* ignore */ }
  db = null;
});
