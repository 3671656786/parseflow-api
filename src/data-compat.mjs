/**
 * 数据兼容适配层（v0 / v1 / v2 → 统一 v2 布局）
 *
 * 适配范围：
 * - v0：早期单文件 data/db.json（users/keys/logs/settings 全在一个文件）
 * - v1：根目录哈希桶 db.users.* / db.keys.*、logs.NNN.*、db.logs.json、db.audit.json、
 *       accounts/<编号>.json、accounts/<区间>/、user-logs/、apikeys/<编号>.json、
 *       apikeys/groups/<区间>/、根目录 billing/jobs/tasks/webhooks/uptime/secret/pid 等
 * - v2：core / users(shards, accounts, homes) / apikeys(shards) / logs / runtime / backup
 * - 旧备份：data/backup/<ts>/ 下的 v0/v1/v2 快照，恢复时按相对路径落位后自动校准
 *
 * 兼容性约束：
 * 1) 规范路径优先读取，旧路径缺失时回退读取（src/data-paths.mjs）
 * 2) 原子重命名迁移，目标写入并校验成功后才删源文件；失败保留源文件待下次重试
 * 3) 全程幂等、不丢失、不重复；用户编号与密钥编号保持单调递增不复用
 * 4) 对外 API 契约、管理员全局视图、旧备份恢复能力保持不变
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDataDir } from './config.mjs';
import { resolveReadPath, LEGACY_MAP, ensureDataLayout, ensureUserHomes } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';

export const DATA_SCHEMA_VERSION = 2;
const DATA_FILE_RE = /\.json$/i;

function listDir(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

function isJsonValid(file) {
  try {
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    return obj !== null && typeof obj === 'object';
  } catch { return false; }
}

/** 检测当前数据目录所处版本：0=单文件，1=根分片，2=分类目录，-1=空白目录 */
export function detectSchemaVersion(dir = DATA_DIR) {
  if (fs.existsSync(path.join(dir, 'core', 'meta.json')) || fs.existsSync(path.join(dir, 'users', 'homes'))) {
    return DATA_SCHEMA_VERSION;
  }
  try {
    const names = fs.readdirSync(dir);
    if (names.some((n) => /^db\.users\.\d+\.json$/.test(n) || /^db\.keys\.\d+\.json$/.test(n) || /^logs\.\d{3}\.json$/.test(n))) return 1;
    if (names.includes('db.json')) return 0;
  } catch { /* ignore */ }
  return -1;
}

/** 扫描残留旧格式文件与损坏 JSON（不改动任何数据） */
export function compatReport(dir = DATA_DIR, { deep = true } = {}) {
  ensureDataDir();
  const legacyItems = [];
  const tmpFiles = [];
  const invalidJson = [];
  for (const rel of Object.values(LEGACY_MAP)) {
    const file = path.join(dir, rel);
    if (fs.existsSync(file)) legacyItems.push(rel);
  }
  for (const dirName of ['accounts', 'user-logs', 'logs/personal', 'apikeys/groups']) {
    const d = path.join(dir, dirName);
    if (fs.existsSync(d) && fs.readdirSync(d).length) legacyItems.push(dirName + '/');
  }
  try {
    for (const name of fs.readdirSync(path.join(dir, 'apikeys'))) {
      if (/^\d+\.json$/.test(name)) legacyItems.push('apikeys/' + name);
    }
  } catch { /* ignore */ }
  // 全量 JSON 完整性检查（不含 backup/ 冻结快照；deep=false 时仅检查根目录 .tmp）
  if (deep) {
    const walk = (cur, rel = '') => {
      for (const ent of listDir(cur)) {
        const full = path.join(cur, ent.name);
        const sub = rel ? `${rel}/${ent.name}` : ent.name;
        if (sub === 'backup' || sub.startsWith('backup/')) continue;
        if (ent.name.endsWith('.tmp')) { tmpFiles.push(sub); continue; }
        if (ent.isDirectory()) walk(full, sub);
        else if (DATA_FILE_RE.test(ent.name) && !isJsonValid(full)) invalidJson.push(sub);
      }
    };
    walk(dir);
  } else {
    for (const ent of listDir(dir)) if (ent.name.endsWith('.tmp')) tmpFiles.push(ent.name);
  }
  const meta = (() => {
    try { return JSON.parse(fs.readFileSync(resolveReadPath(path.join(dir, 'core', 'meta.json')), 'utf8')); }
    catch { return {}; }
  })();
  const readShards = (sub, count, prefix) => {
    const out = [];
    for (let i = 0; i < count; i++) {
      const f = path.join(dir, sub, `${prefix}${i}.json`);
      if (fs.existsSync(f)) {
        try { const arr = JSON.parse(fs.readFileSync(f, 'utf8')); if (Array.isArray(arr)) out.push(...arr); } catch { /* ignore */ }
      }
    }
    return out;
  };
  const users = meta.users ? meta.users : readShards('users/shards', 16, 'db.users.');
  const keys = meta.keys ? meta.keys : readShards('apikeys/shards', 8, 'db.keys.');
  const homes = fs.existsSync(path.join(dir, 'users', 'homes')) ? listDir(path.join(dir, 'users', 'homes')).filter((e) => e.isDirectory()).length : 0;
  return {
    version: detectSchemaVersion(dir),
    dataSchemaVersion: meta.dataSchemaVersion || 0,
    legacyItems, legacyCount: legacyItems.length,
    tmpFiles, invalidJson,
    stats: { users: users.length, keys: keys.length, userHomes: homes, backups: listDir(path.join(dir, 'backup')).length },
    ok: legacyItems.length === 0 && tmpFiles.length === 0 && invalidJson.length === 0,
  };
}

/** 执行全部兼容适配（幂等、可重复执行） */
export async function runCompatMigration({ dir = DATA_DIR, verify = true, deep = true } = {}) {
  const before = compatReport(dir, { deep });
  ensureDataLayout();
  const store = await import('./store.mjs');
  const billing = await import('./billing.mjs');
  const d = store.db();
  store.ensureAdmin();
  const migrated = {};
  // 历史字段与套餐迁移（均为幂等）
  migrated.creditsLegacy = store.migrateLegacyCredits();
  migrated.userQpsLegacy = store.migrateLegacyUserQps();
  migrated.freePlan = store.migrateFreePlanForUsers();
  billing.billing(); // 触发存量全局流水向用户专属目录拆分
  store.flushDbSave();
  billing.flushUserLedgers(Infinity);
  if (verify || before.legacyCount > 0) {
    store.syncAccountFiles(store.listUsers());
    store.syncKeyFiles(store.listKeys(), { background: false });
  }
  // 显式写入 schema 版本标记
  d.dataSchemaVersion = DATA_SCHEMA_VERSION;
  d.compatMigratedAt = d.compatMigratedAt || Date.now();
  store.markDirty('meta');
  store.saveDb();
  ensureUserHomes({
    resolveUserId: (no) => (store.listUsers() || []).find((u) => u.no === no)?.id || '',
    resolveKeyOwner: (no) => (store.listKeys() || []).find((k) => k.no === no)?.userId || '',
  });
  const after = compatReport(dir, { deep: false });
  const verification = verify ? verifyCompatibility(dir) : null;
  return {
    ok: verification ? (verification.ok && after.invalidJson.length === 0) : (after.legacyCount === 0 && after.tmpFiles.length === 0),
    fromVersion: before.version,
    toVersion: DATA_SCHEMA_VERSION,
    legacyBefore: before.legacyCount,
    legacyAfter: after.legacyCount,
    migrated,
    verification,
  };
}

/** 校验迁移结果：结构、编号、归属、镜像一致性、管理员全局聚合 */
export function verifyCompatibility(dir = DATA_DIR, { deep = true } = {}) {
  const checks = [];
  const add = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });
  const report = compatReport(dir, { deep });
  add('schema_version', report.dataSchemaVersion === DATA_SCHEMA_VERSION, `meta.dataSchemaVersion=${report.dataSchemaVersion}`);
  add('no_legacy_files', report.legacyItems.length === 0, report.legacyItems.join(', '));
  add('no_tmp_files', report.tmpFiles.length === 0, report.tmpFiles.join(', '));
  add('json_valid', report.invalidJson.length === 0, report.invalidJson.join(', '));
  // 读取主存储（规范路径优先，旧路径回退），避免依赖运行中缓存
  const readJsonOr = (file, fallback) => {
    try { return JSON.parse(fs.readFileSync(resolveReadPath(file), 'utf8')); } catch { return fallback; }
  };
  const meta = readJsonOr(path.join(dir, 'core', 'meta.json'), {});
  const users = Array.isArray(meta.users) ? meta.users : [];
  const keys = Array.isArray(meta.keys) ? meta.keys : [];
  for (let i = 0; i < 16; i++) {
    const part = readJsonOr(path.join(dir, 'users', 'shards', `db.users.${i}.json`), []);
    if (Array.isArray(part)) users.push(...part);
  }
  for (let i = 0; i < 8; i++) {
    const part = readJsonOr(path.join(dir, 'apikeys', 'shards', `db.keys.${i}.json`), []);
    if (Array.isArray(part)) keys.push(...part);
  }
  const uids = users.map((u) => u.uid);
  const nos = users.map((u) => u.no);
  add('uid_unique_8digit', uids.every((u) => /^\d{8}$/.test(u)) && new Set(uids).size === uids.length);
  add('user_no_unique', nos.every((n) => Number.isInteger(n) && n >= 1) && new Set(nos).size === nos.length);
  add('admin_no_1', users.some((u) => u.role === 'admin' && u.no === 1));
  const keyNos = keys.map((k) => k.no);
  const userIds = new Set(users.map((u) => u.id));
  add('key_no_unique', keyNos.every((n) => Number.isInteger(n) && n >= 1) && new Set(keyNos).size === keyNos.length);
  add('key_owner_valid', keys.every((k) => userIds.has(k.userId)));
  const keyFilesOk = keys.every((k) => {
    const range = `${Math.floor((k.no - 1) / 100) * 100 + 1}-${Math.floor((k.no - 1) / 100) * 100 + 100}`;
    return fs.existsSync(path.join(dir, 'users', 'homes', k.userId, 'apikeys', range, `${k.no}.json`));
  });
  add('key_files_in_user_home', keyFilesOk, `${keys.length} 个密钥`);
  const profileOk = users.every((u) => fs.existsSync(path.join(dir, 'users', 'homes', u.id, 'profile.json')));
  add('profile_files_in_user_home', profileOk, `${users.length} 个用户`);
  const logShards = fs.existsSync(path.join(dir, 'logs', 'shards'))
    ? fs.readdirSync(path.join(dir, 'logs', 'shards')).filter((f) => /^logs\.\d{3}\.json$/.test(f)) : [];
  add('log_shards_bounded', logShards.length <= 10, `${logShards.length}/10 个分片`);
  let ledgerGlobal = 0;
  try {
    const bf = resolveReadPath(path.join(dir, 'core', 'billing.json'));
    if (fs.existsSync(bf)) {
      const bj = JSON.parse(fs.readFileSync(bf, 'utf8'));
      ledgerGlobal = Array.isArray(bj.ledger) ? bj.ledger.length : 0;
    }
  } catch { /* ignore */ }
  const ledgerHome = users.reduce((a, u) => {
    const f = path.join(dir, 'users', 'homes', u.id, 'billing.json');
    if (!fs.existsSync(f)) return a;
    try { return a + (JSON.parse(fs.readFileSync(f, 'utf8')).ledger || []).length; } catch { return a; }
  }, 0);
  add('ledger_admin_aggregate', ledgerGlobal === 0 || ledgerGlobal >= Math.min(ledgerHome, 2000), `global=${ledgerGlobal}, homes=${ledgerHome}`);
  const errors = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
  return { ok: errors.length === 0, checks, errors };
}

export { DATA_DIR };
