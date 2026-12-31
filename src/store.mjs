/**
 * SaaS 原子 JSON 存储：用户、API Key、调用日志、站点设置、会话密钥。
 * 单文件原子替换，零外部依赖；所有敏感值仅存 scrypt 哈希。
 */
import fs from 'node:fs';
import { renameWithRetry } from './fs-util.mjs';
import path from 'node:path';
import { randomBytes, randomInt, scrypt, scryptSync, timingSafeEqual, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
import { DATA_DIR, ensureDataDir, config } from './config.mjs';
import { recordMetric } from './metrics.mjs';
import { clearKeyRateLimits } from './rate-limit.mjs';
import { archiveCall } from './sqlite.mjs';
import {
  dataPath, legacyPath, resolveReadPath, resolveWritePath,
  ensureDataLayout, ensureUserHomes, userHomeDir, userHomePath, legacyUserLogFile, GROUP_SIZE,
} from './data-paths.mjs';

const FILES = {
  db: dataPath('core/meta.json'),       // 元数据（settings / signups / checkins 等小字段）
  logs: dataPath('logs/legacy.json'),
  audit: dataPath('logs/audit.json'),
  secret: dataPath('core/secret.json'),
};
const USER_BUCKETS = 16;  // 用户按 ID 哈希分 16 桶，几万用户下扣费只重写 1/16 数据
const KEY_BUCKETS = 8;    // 密钥分 8 桶
// 全站调用日志：每文件 200 条，最多保留 10 个文件（2000 条）；超出 10 个文件即删除最旧整文件
const LOG_CHUNK = 200;
const LOG_MAX_FILES = 10;
const MAX_LOGS = LOG_CHUNK * LOG_MAX_FILES;
let logVersion = 0;
/** 调用日志版本号：每次写入/清理日志自增，用于实时排行榜缓存一致性校验 */
export function getLogVersion() {
  return logVersion;
}
// 普通用户日志：每文件 200 条，最多 1 个文件（200 条）；超出 1 个文件（200）后清除旧文件
const USER_LOG_CHUNK = 200;
const USER_LOG_MAX_FILES = 1;
const MAX_USER_LOGS = USER_LOG_CHUNK * USER_LOG_MAX_FILES;
const FULL_SYNC_MS = 5 * 60_000;
const ACCOUNT_DIR = dataPath('users/accounts');
const KEY_DIR = dataPath('apikeys/groups'); // 旧版共享目录，仅用于兼容迁移
export const KEY_DIR_GROUP_SIZE = GROUP_SIZE;
export const ACCOUNT_DIR_GROUP_SIZE = GROUP_SIZE;
/** 每 100 个 API Key 一个独立目录区间：1-100 / 101-200 / …，文件名即密钥编号 */
export function keyRangeOf(no) {
  const n = Number(no);
  if (!Number.isInteger(n) || n < 1) throw new Error('无效的密钥编号');
  const start = Math.floor((n - 1) / KEY_DIR_GROUP_SIZE) * KEY_DIR_GROUP_SIZE + 1;
  return `${start}-${start + KEY_DIR_GROUP_SIZE - 1}`;
}
/** 密钥文件位于所属用户的专属数据文件夹内，不同用户互不共用 */
export function keyDirOf(no, userId = '') {
  const base = userId ? userHomePath(userId, 'apikeys') : KEY_DIR;
  return path.join(base, keyRangeOf(no));
}
export function keyFilePath(no, userId = '') {
  return path.join(keyDirOf(no, userId), `${Number(no)}.json`);
}
const keyFolderIndexFile = (no, userId = '') => path.join(keyDirOf(no, userId), 'index.json');
/** 每 100 个账号归属一个独立目录：1-100 / 101-200 / 201-300 …，文件名即账号编号 */
export function accountDirOf(no) {
  const n = Number(no);
  if (!Number.isInteger(n) || n < 1) throw new Error('无效的账号编号');
  const start = Math.floor((n - 1) / ACCOUNT_DIR_GROUP_SIZE) * ACCOUNT_DIR_GROUP_SIZE + 1;
  return path.join(ACCOUNT_DIR, `${start}-${start + ACCOUNT_DIR_GROUP_SIZE - 1}`);
}
export function accountFilePath(no) {
  return path.join(accountDirOf(no), `${Number(no)}.json`);
}
const USER_LOG_DIR = dataPath('logs/personal'); // 旧版共享目录，仅用于兼容迁移
const logShardFile = (i) => dataPath(`logs/shards/logs.${String(i).padStart(3, '0')}.json`);
const legacyLogShardFile = (i) => dataPath(`logs.${String(i).padStart(3, '0')}.json`);
const userBucketFile = (i) => dataPath(`users/shards/db.users.${i}.json`);
const legacyUserBucketFile = (i) => dataPath(`db.users.${i}.json`);
const keyBucketFile = (i) => dataPath(`apikeys/shards/db.keys.${i}.json`);
const legacyKeyBucketFile = (i) => dataPath(`db.keys.${i}.json`);

function readShardArray(file, legacyFile) {
  const part = readJson(resolveReadPath(legacyFile === file ? file : (fs.existsSync(file) ? file : legacyFile)), []);
  return Array.isArray(part) ? part : [];
}
const userLogFile = (userId) => userHomePath(userId, 'logs.json');

function bucketOf(id, total) {
  const s = String(id || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % total;
}

/** 批量迁移专用原子写（临时文件 + 原子替换；主存储为权威副本，可重复执行自愈） */
function writeAccountJsonFast(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}

/** 同步单个用户的账号文件 data/accounts/<100 个一组目录>/<编号>.json（原子替换） */
function syncAccountFile(user) {
  if (!user?.id || !Number.isInteger(user.no) || user.no < 1) return;
  try {
    fs.mkdirSync(accountDirOf(user.no), { recursive: true });
    writeAccountJsonFast(accountFilePath(user.no), user);
    fs.mkdirSync(userHomeDir(user.id), { recursive: true });
    writeAccountJsonFast(userHomePath(user.id, 'profile.json'), user);
  } catch (e) {
    console.error('[账号文件写入失败]', user.no, e?.message || e);
  }
}

function readAccountJson(file) {
  try {
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    return obj && typeof obj === 'object' && !Array.isArray(obj) && obj.id ? obj : null;
  } catch { return null; }
}

let accountReconcileTimer = null;

/**
 * 账号文件分片迁移与校准（可重复执行、无丢失、无重复）：
 * 1) 将旧版扁平目录 data/accounts/<编号>.json 原子迁移到 data/accounts/<起-止>/<编号>.json
 * 2) 按主存储（16 个哈希桶）校准每个用户的账号文件，补齐缺失或损坏文件
 * 3) 清理放错目录的账号文件与中断残留 .tmp 文件
 * 数万用户首次迁移时按每批 100 个后台分片执行，避免阻塞启动与登录（<1 秒）
 */
export function syncAccountFiles(users = [], { background = true } = {}) {
  const expected = new Map();
  for (const u of users) {
    if (!Number.isInteger(u.no) || u.no < 1) continue;
    expected.set(String(u.no), u);
  }
  try { fs.mkdirSync(ACCOUNT_DIR, { recursive: true }); } catch { return; }
  // 清理上次异常中断遗留的根目录 .tmp 文件
  try {
    for (const name of fs.readdirSync(ACCOUNT_DIR)) {
      if (name.endsWith('.tmp')) fs.rmSync(path.join(ACCOUNT_DIR, name), { force: true });
    }
  } catch { /* ignore */ }
  const repairs = [];
  // 1) 迁移扁平旧文件：仅在目标文件写入并校验成功后才删除源文件
  try {
    for (const name of fs.readdirSync(ACCOUNT_DIR)) {
      if (!/^\d+\.json$/.test(name)) continue;
      const src = path.join(ACCOUNT_DIR, name);
      if (!fs.statSync(src).isFile()) continue;
      const no = Number(name.slice(0, -5));
      const authoritative = expected.get(String(no));
      const target = accountFilePath(no);
      try {
        fs.mkdirSync(accountDirOf(no), { recursive: true });
        writeAccountJsonFast(target, authoritative || readAccountJson(src));
        if (readAccountJson(target)) fs.rmSync(src, { force: true });
      } catch {
        // 迁移失败保留源文件，下次启动继续重试，绝不丢失
      }
    }
  } catch { /* ignore */ }
  // 2) 校准分片目录：修复放错目录、损坏/过期文件与中断残留 .tmp
  try {
    for (const entry of fs.readdirSync(ACCOUNT_DIR, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!/^\d+-\d+$/.test(entry.name)) continue;
      const dir = path.join(ACCOUNT_DIR, entry.name);
      for (const name of fs.readdirSync(dir)) {
        const file = path.join(dir, name);
        if (name.endsWith('.tmp')) { fs.rmSync(file, { force: true }); continue; }
        if (!/^\d+\.json$/.test(name)) continue;
        const no = Number(name.slice(0, -5));
        const u = expected.get(String(no));
        const correctDir = `${Math.floor((no - 1) / ACCOUNT_DIR_GROUP_SIZE) * ACCOUNT_DIR_GROUP_SIZE + 1}-${Math.floor((no - 1) / ACCOUNT_DIR_GROUP_SIZE) * ACCOUNT_DIR_GROUP_SIZE + ACCOUNT_DIR_GROUP_SIZE}`;
        if (entry.name !== correctDir) {
          const old = readAccountJson(file);
          if (old && Number(old.no) === no && !fs.existsSync(accountFilePath(no))) {
            fs.mkdirSync(accountDirOf(no), { recursive: true });
            writeAccountJsonFast(accountFilePath(no), u || old);
          }
          fs.rmSync(file, { force: true });
          continue;
        }
        if (!u) continue; // 主存储无此账号时保留账号文件，避免迁移过程丢失数据
        const cur = readAccountJson(file);
        if (!cur || cur.id !== u.id || cur.credits !== u.credits || cur.updatedAt !== u.updatedAt) {
          repairs.push(u);
        }
      }
    }
  } catch { /* ignore */ }
  // 3) 兜底补齐所有用户账号文件（具体缺失/过期检查在分批执行时进行，避免阻塞启动）
  for (const u of expected.values()) repairs.push(u);
  const apply = (list) => {
    for (const u of list) {
      try {
        const file = accountFilePath(u.no);
        const cur = readAccountJson(file);
        if (!cur || cur.id !== u.id || cur.credits !== u.credits || cur.updatedAt !== u.updatedAt) {
          fs.mkdirSync(accountDirOf(u.no), { recursive: true });
          writeAccountJsonFast(file, u);
        }
        const prof = userHomePath(u.id, 'profile.json');
        const profCur = readAccountJson(prof);
        if (!profCur || profCur.id !== u.id || profCur.credits !== u.credits || profCur.updatedAt !== u.updatedAt) {
          fs.mkdirSync(userHomeDir(u.id), { recursive: true });
          writeAccountJsonFast(prof, u);
        }
      } catch (e) { console.error('[账号文件迁移失败]', u.no, e?.message || e); }
    }
  };
  if (background && repairs.length > 100) {
    apply(repairs.slice(0, 100));
    const rest = repairs.slice(100);
    let idx = 0;
    if (accountReconcileTimer) clearInterval(accountReconcileTimer);
    accountReconcileTimer = setInterval(() => {
      apply(rest.slice(idx, idx + 100));
      idx += 100;
      if (idx >= rest.length) {
        clearInterval(accountReconcileTimer);
        accountReconcileTimer = null;
      }
    }, 10);
    accountReconcileTimer.unref?.();
  } else {
    apply(repairs);
  }
}

/** 立即完成全部账号文件迁移/校准（测试或运维脚本使用） */
export function migrateAccountFilesNow(users = null) {
  return syncAccountFiles(users || (cache?.users || []), { background: false });
}

/* ───────────── API Key 按用户专属文件夹分组存储（每 100 个一组，含目录关联清单） ───────────── */
function keyFolderEntry(k) {
  return {
    no: k.no, id: k.id, index: k.index || '', userId: k.userId,
    name: k.name || '', enabled: Boolean(k.enabled), updatedAt: k.updatedAt || k.createdAt || 0,
  };
}
function readKeyFolderIndex(no, userId) {
  try {
    const arr = JSON.parse(fs.readFileSync(keyFolderIndexFile(no, userId), 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function writeKeyFolderIndex(no, userId, entries) {
  const file = keyFolderIndexFile(no, userId);
  if (!entries.length) {
    fs.rmSync(file, { force: true });
    try { fs.rmdirSync(keyDirOf(no, userId)); } catch { /* 非空则保留 */ }
    return;
  }
  fs.mkdirSync(keyDirOf(no, userId), { recursive: true });
  writeAccountJsonFast(file, [...entries].sort((a, b) => a.no - b.no));
}
/** 判断密钥是否仍存在于主存储（防止后台迁移/镜像任务复活已删除的密钥） */
function isLiveKey(k) {
  if (!cache || !k || !k.id) return false;
  const live = idxKeyByNo.size
    ? idxKeyByNo.get(k.no)
    : (cache.keys || []).find((x) => x.no === k.no && x.id === k.id);
  return Boolean(live && live.id === k.id);
}
function syncKeyFileData(k) {
  if (!isLiveKey(k)) return;
  try {
    fs.mkdirSync(keyDirOf(k.no, k.userId), { recursive: true });
    writeAccountJsonFast(keyFilePath(k.no, k.userId), k);
  } catch (e) {
    console.error('[密钥文件写入失败]', k.no, e?.message || e);
  }
}
/** 按用户+目录批量合并 index.json 写入，避免同一目录的高并发 Key 反复重写清单 */
function syncFolderIndexForKeys(keys) {
  const folders = new Map();
  for (const k of keys) {
    if (!isLiveKey(k) || !k.userId) continue;
    const foldKey = `${k.userId}|${keyRangeOf(k.no)}`;
    if (!folders.has(foldKey)) folders.set(foldKey, { no: k.no, userId: k.userId, list: [] });
    folders.get(foldKey).list.push(k);
  }
  for (const { no, userId, list } of folders.values()) {
    try {
      const entries = readKeyFolderIndex(no, userId)
        .filter((e) => isLiveKey(e) && !list.some((k) => k.no === e.no));
      for (const k of list) entries.push(keyFolderEntry(k));
      writeKeyFolderIndex(no, userId, entries);
    } catch (e) {
      console.error('[密钥目录清单写入失败]', userId, no, e?.message || e);
    }
  }
}
function syncKeyFile(k) {
  syncKeyFileData(k);
  syncFolderIndexForKeys([k]);
}
/** 删除密钥时同步清理所属用户专属文件夹内的文件与目录关联清单，清空后移除空目录 */
function removeKeyFile(k) {
  if (!k || !Number.isInteger(k.no) || k.no < 1) return;
  try {
    fs.rmSync(keyFilePath(k.no, k.userId), { force: true });
    // 兼容清理旧版共享目录中的副本
    fs.rmSync(path.join(KEY_DIR, keyRangeOf(k.no), `${k.no}.json`), { force: true });
    const entries = readKeyFolderIndex(k.no, k.userId).filter((e) => isLiveKey(e) && e.no !== k.no && e.id !== k.id);
    writeKeyFolderIndex(k.no, k.userId, entries);
  } catch (e) {
    console.error('[密钥文件删除失败]', k.no, e?.message || e);
  }
}
function readKeyJson(file) {
  try {
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
    return obj && typeof obj === 'object' && !Array.isArray(obj) && obj.id ? obj : null;
  } catch { return null; }
}

/** 迁移/校准用户专属文件夹中的密钥文件与目录清单（可重复执行、后台分片不阻塞） */
export function syncKeyFiles(keys = [], { background = true } = {}) {
  const expected = new Map();
  for (const k of keys) {
    if (!Number.isInteger(k.no) || k.no < 1) continue;
    expected.set(String(k.no), k);
  }
  const resolveOwner = (no, obj) => {
    const live = expected.get(String(no));
    if (live && isLiveKey(live)) return live;
    const fromFile = obj && obj.userId ? (cache?.users || []).find((u) => u.id === obj.userId) : null;
    return fromFile ? { ...(obj || {}), userId: fromFile.id, no } : null;
  };
  // 1) 迁移旧版共享密钥目录（apikeys/<no>.json 与 apikeys/groups/<range>/<no>.json）到用户专属目录
  const legacyCandidates = [];
  if (fs.existsSync(dataPath('apikeys'))) {
    for (const name of fs.readdirSync(dataPath('apikeys'))) {
      if (/^\d+\.json$/.test(name)) legacyCandidates.push(path.join(dataPath('apikeys'), name));
      else if (/^\d+-\d+$/.test(name)) {
        const dir = path.join(dataPath('apikeys'), name);
        if (fs.statSync(dir).isDirectory()) {
          for (const fn of fs.readdirSync(dir)) {
            if (/^\d+\.json$/.test(fn)) legacyCandidates.push(path.join(dir, fn));
          }
        }
      }
    }
  }
  for (const src of legacyCandidates) {
    const no = Number(path.basename(src, '.json'));
    const obj = readKeyJson(src);
    const k = resolveOwner(no, obj);
    if (!k || !k.userId) continue;
    try {
      fs.mkdirSync(keyDirOf(no, k.userId), { recursive: true });
      writeAccountJsonFast(keyFilePath(no, k.userId), k);
      fs.rmSync(src, { force: true });
    } catch { /* 占用则保留旧文件，下次重试 */ }
  }
  // 2) 校准用户专属目录：清理 .tmp、迁移放错区间目录的文件
  const homes = dataPath('users/homes');
  if (fs.existsSync(homes)) {
    try {
      for (const user of fs.readdirSync(homes)) {
        const apiDir = path.join(homes, user, 'apikeys');
        if (!fs.existsSync(apiDir)) continue;
        for (const range of fs.readdirSync(apiDir)) {
          const dir = path.join(apiDir, range);
          if (!fs.statSync(dir).isDirectory()) continue;
          for (const name of fs.readdirSync(dir)) {
            const file = path.join(dir, name);
            if (name.endsWith('.tmp')) { fs.rmSync(file, { force: true }); continue; }
            if (!/^\d+\.json$/.test(name)) continue;
            const no = Number(name.slice(0, -5));
            if (range !== keyRangeOf(no)) {
              const k = resolveOwner(no, readKeyJson(file));
              if (k && k.userId === user) {
                fs.mkdirSync(keyDirOf(no, user), { recursive: true });
                writeAccountJsonFast(keyFilePath(no, user), k);
              }
              fs.rmSync(file, { force: true });
            }
          }
        }
      }
    } catch { /* ignore */ }
  }
  const repairs = [...expected.values()].filter((k) => isLiveKey(k) && k.userId);
  // 3) 重建每个用户+区间目录的 index.json 关联清单
  const folders = new Map();
  for (const k of repairs) {
    const foldKey = `${k.userId}|${keyRangeOf(k.no)}`;
    if (!folders.has(foldKey)) folders.set(foldKey, { no: k.no, userId: k.userId, entries: [] });
    folders.get(foldKey).entries.push(keyFolderEntry(k));
  }
  for (const { no, userId, entries } of folders.values()) {
    try {
      const live = entries.filter((e) => isLiveKey(e));
      writeKeyFolderIndex(no, userId,
        live.length ? live : readKeyFolderIndex(no, userId).filter((e) => isLiveKey(e)));
    } catch { /* ignore */ }
  }
  const apply = (list) => {
    for (const k of list) {
      if (!isLiveKey(k) || !k.userId) continue;
      try {
        const file = keyFilePath(k.no, k.userId);
        const cur = readKeyJson(file);
        if (cur && cur.id === k.id && cur.calls === k.calls && cur.updatedAt === k.updatedAt) continue;
        fs.mkdirSync(keyDirOf(k.no, k.userId), { recursive: true });
        writeAccountJsonFast(file, k);
      } catch (e) { console.error('[密钥文件迁移失败]', k.no, e?.message || e); }
    }
  };
  if (background && repairs.length > 100) {
    apply(repairs.slice(0, 100));
    const rest = repairs.slice(100);
    let idx = 0;
    if (keyReconcileTimer) clearInterval(keyReconcileTimer);
    keyReconcileTimer = setInterval(() => {
      apply(rest.slice(idx, idx + 100));
      idx += 100;
      if (idx >= rest.length) { clearInterval(keyReconcileTimer); keyReconcileTimer = null; }
    }, 10);
    keyReconcileTimer.unref?.();
  } else {
    apply(repairs);
  }
}
let keyReconcileTimer = null;
export function migrateKeyFilesNow(keys = null) {
  return syncKeyFiles(keys || (cache?.keys || []), { background: false });
}

/** 为存量密钥分配创建顺序编号（1、2、3…），账号编号与密钥编号互不干扰 */
function ensureKeyNumbers(d) {
  if (!Array.isArray(d.keys)) d.keys = [];
  const used = new Set();
  let changed = false;
  const ordered = [...d.keys].sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)
    || String(a.id || '').localeCompare(String(b.id || '')));
  let next = 1;
  for (const k of ordered) {
    if (Number.isInteger(k.no) && k.no >= 1 && !used.has(k.no)) { used.add(k.no); continue; }
    while (used.has(next)) next += 1;
    k.no = next;
    used.add(next);
    changed = true;
    next += 1;
  }
  d.nextKeyNo = Math.max(Number(d.nextKeyNo) || 1, next);
  syncKeyFiles(d.keys, { background: true });
  return changed;
}

const dirtyShards = new Set();
const dirtyAccountNos = new Set();
const dirtyKeyNos = new Set();
/** 合并同一账号在 15ms 窗口内的多次变更，避免高并发扣费重复写账号文件 */
const MIRROR_BATCH_LIMIT = 20;
function takeBatch(set, limit) {
  const out = [];
  for (const item of set) {
    out.push(item);
    set.delete(item);
    if (limit !== Infinity && out.length >= limit) break;
  }
  return out;
}
function flushAccountFiles(limit = MIRROR_BATCH_LIMIT) {
  if (!dirtyAccountNos.size) return;
  for (const no of takeBatch(dirtyAccountNos, limit)) {
    const user = idxUserByNo.get(no);
    if (user) syncAccountFile(user);
  }
}
/** 合并同一密钥的镜像写入，按目录批量同步关联清单 */
function flushKeyFiles(limit = MIRROR_BATCH_LIMIT) {
  if (!dirtyKeyNos.size) return;
  const keys = [];
  for (const no of takeBatch(dirtyKeyNos, limit)) {
    const key = idxKeyByNo.get(no);
    if (key && isLiveKey(key)) { syncKeyFileData(key); keys.push(key); }
  }
  syncFolderIndexForKeys(keys);
}

/** 标记变更的数据分片，saveDb 仅重写脏分片，避免几万用户全量落盘 */
export function markDirty(kind, item = null) {
  if (kind === 'users') {
    if (item?.id) {
      item.updatedAt = Date.now();
      if (Number.isInteger(item.no) && item.no >= 1) dirtyAccountNos.add(item.no);
      dirtyShards.add('users:' + bucketOf(item.id, USER_BUCKETS));
    } else {
      for (let i = 0; i < USER_BUCKETS; i++) dirtyShards.add('users:' + i);
      if (cache) syncAccountFiles(cache.users || []);
    }
  } else if (kind === 'keys') {
    if (item?.id) {
      item.updatedAt = Date.now();
      if (Number.isInteger(item.no) && item.no >= 1) dirtyKeyNos.add(item.no);
      dirtyShards.add('keys:' + bucketOf(item.id, KEY_BUCKETS));
    } else {
      for (let i = 0; i < KEY_BUCKETS; i++) dirtyShards.add('keys:' + i);
      if (cache) syncKeyFiles(cache.keys || []);
    }
  } else {
    dirtyShards.add(kind);
  }
}
function markAllDirty() {
  markDirty('users'); markDirty('keys');
  dirtyShards.add('logs'); dirtyShards.add('audit'); dirtyShards.add('meta');
}

export const DEFAULT_SETTINGS = {
  apiEnabled: true,
  homepageEnabled: true,
  demoEnabled: true,
  registrationEnabled: true,
  dailyRegisterLimit: 50,
  defaultCredits: 100,
  defaultQps: 30,
  globalQps: 600,
  creditCostPerCall: 1,
  apiCosts: {
    'media.parse': 1, 'media.batch': 2, 'media.inspect': 1,
    'media.audio': 1, 'media.summarize': 1, 'media.share': 0,
  },
  // 按平台单独定价（键为平台名称，如 '抖音'、'快手'）；未配置的平台回退接口基础积分
  platformCosts: {},
  // Webhook 推送：每条成功推送消耗的积分（管理员可修改，0 = 免费）
  webhookCostPerDelivery: 1,
  // 多货币充值
  rechargeEnabled: true,
  // 分销返佣：下级消费返佣比例（0-1）与提现门槛（积分）
  affiliateEnabled: true,
  affiliateRate: 0.1,
  affiliateWithdrawMin: 100,
  // 积分转赠：手续费比例（0-0.5）、单日转出上限（0 = 不限）与单次最小额
  transferEnabled: true,
  transferFeeRate: 0.01,
  transferDailyLimit: 1000,
  transferMin: 1,
  // 直链健康巡检
  healthCheckEnabled: true,
  healthCheckIntervalMin: 30,
  healthCheckSampleSize: 3,
  healthAlertSuccessRate: 0.5,
  // AI 内容摘要（平台托管通道，用户无需自备密钥；未配置远端时走本地摘要）
  aiSummaryEnabled: true,
  // 用量报表订阅邮件定时发送
  reportSchedulerEnabled: true,
  // 外部应用设备授权登录（Device Authorization Flow）
  externalAuthEnabled: true,
  // 外部应用授权登录费用（积分/次，0 = 免费）；同一用户对同一应用首次授权免费
  externalAuthCost: 100,
  // 外部登录每日免费授权次数（每用户每天，0 = 无每日免费；应用首次授权始终免费且不占额度）
  externalAuthFreePerDay: 1,
  strictCredits: true,
  // 用户组 / 折扣 / 缓存价 / 代理下载
  groups: [],
  discounts: [],
  // 套餐唯一数据源为 data/billing.json；此处仅保存默认免费套餐每月积分，供到期回退使用
  freePlanCredits: 500,
  // 积分有效期（天，可在后台可视化调整）与套餐到期策略
  creditTtlDays: { checkin: 7, invite: 90, register: 90, plan: 30, other: 30 },
  planExpirePolicy: 'downgrade', // downgrade / extend_free / notify_only
  lowCreditAlert: 50,
  cacheCostFactor: 0.05, // 缓存命中按实时价 5% 扣费
  proxyEnabled: true,
  proxyCreditPerMB: 1,      // 原有代理下载：每 1MB 实际传输消耗 1 积分（按实际字节扣，不预扣、不多扣）
  directCreditPerMB: 0.1,   // 浏览器直连下载服务费：每 1MB 文件收 0.1 积分（不消耗服务器流量）
  proxyMaxMB: 500,
  ipBlacklist: [],
  ipBanExpires: {}, // 自动封禁 IP → 到期时间戳（默认 1 小时后自动解除）
  autoBanThreshold: 10,
  autoBanDurationMs: 3600_000,
  // 邮箱验证码安全策略（发送节流 + 校验防爆破）
  emailCooldownSeconds: 60,
  emailHourlyLimit: 5,
  ipEmailHourlyLimit: 20,
  emailCodeTtlMinutes: 10,
  emailCodeMaxAttempts: 3,
  // 邀请奖励：老用户（邀请人）与新用户（被邀请人额外奖励，叠加注册赠送 defaultCredits）
  inviteRewardInviter: 500,
  inviteRewardInvitee: 1000,
  // 每日签到：随机积分区间（含边界）
  checkinEnabled: true,
  checkinMin: 100,
  checkinMax: 300,
  // 官方 QQ 交流群（支持多个）：{ name, number, link }
  qqGroups: [],
  // 站点公告（旧字段，保留兼容）
  announcement: '',
  // 网站公告列表（最新在前；通知 / 时间线展示）
  announcements: [
    {
      id: 'welcome',
      title: '欢迎使用 ParseFlow · 析流',
      content: '多平台媒体解析 API 已上线：内置 8 平台 + 本地扩展 45 平台，全程在本机服务器完成解析。\n登录后可在用户中心创建 API Key、每日签到领取随机积分、邀请好友双方得奖励；主界面可查看实时价格。',
      createdAt: Date.parse('2026-12-25T00:00:00+08:00'),
    },
  ],
};

/** 积分统一保留 4 位小数（精确到 0.0001），消除浮点误差 */
export function roundCredits(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  const r = Math.round((v + Number.EPSILON) * 10000) / 10000;
  return Math.abs(r) < 0.0001 ? 0 : r;
}

const CREDIT_SETTINGS = new Set([
  'defaultCredits', 'creditCostPerCall', 'webhookCostPerDelivery',
  'inviteRewardInviter', 'inviteRewardInvitee', 'checkinMin', 'checkinMax',
  'cacheCostFactor', 'proxyCreditPerMB', 'directCreditPerMB', 'freePlanCredits',
  'affiliateRate', 'affiliateWithdrawMin', 'transferFeeRate', 'transferDailyLimit', 'transferMin',
  'healthAlertSuccessRate',
]);
const NUMERIC_SETTINGS = new Set([
  'dailyRegisterLimit', 'defaultCredits', 'defaultQps', 'globalQps', 'creditCostPerCall', 'webhookCostPerDelivery', 'lowCreditAlert',
  'autoBanThreshold', 'inviteRewardInviter', 'inviteRewardInvitee', 'checkinMin', 'checkinMax',
  'emailCooldownSeconds', 'emailHourlyLimit', 'ipEmailHourlyLimit', 'emailCodeTtlMinutes', 'emailCodeMaxAttempts',
  'autoBanDurationMs', 'proxyMaxMB', 'directCreditPerMB',
  'affiliateRate', 'affiliateWithdrawMin', 'transferFeeRate', 'transferDailyLimit', 'transferMin',
  'healthCheckIntervalMin', 'healthCheckSampleSize', 'healthAlertSuccessRate',
  'externalAuthCost', 'externalAuthFreePerDay',
  'externalAuthEnabled',
]);
const BOOLEAN_SETTINGS = new Set([
  'apiEnabled', 'homepageEnabled', 'demoEnabled', 'registrationEnabled', 'strictCredits', 'checkinEnabled',
  'rechargeEnabled', 'affiliateEnabled', 'transferEnabled', 'healthCheckEnabled', 'aiSummaryEnabled', 'reportSchedulerEnabled',
  'externalAuthEnabled',
]);

function emptyDb() {
  return { users: [], keys: [], logs: [], proxyTasks: [], settings: { ...DEFAULT_SETTINGS }, signups: {}, emailCodes: {}, emailSends: { email: {}, ip: {} }, checkins: {}, createdAt: Date.now() };
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(resolveReadPath(file), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  const target = resolveWritePath(file);
  const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  const text = JSON.stringify(data, null, 2) + '\n';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    renameWithRetry(tmp, target);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}

/** 读取分片日志（logs.000 最新），无分片时回退旧单文件 */
function readLogShards() {
  const out = [];
  let found = false;
  for (let i = 0; i < LOG_MAX_FILES; i++) {
    const file = resolveReadPath(logShardFile(i));
    if (!fs.existsSync(file)) continue;
    found = true;
    const part = readJson(file, []);
    if (Array.isArray(part)) out.push(...part);
  }
  if (found) return out.slice(0, MAX_LOGS);
  return readJson(FILES.logs, []);
}

/** 按每文件 200 条写入分片日志，超出 10 个文件（2000 条）删除最旧整文件 */
function writeLogShards(logs = []) {
  const list = Array.isArray(logs) ? logs.slice(0, MAX_LOGS) : [];
  const totalFiles = Math.ceil(list.length / LOG_CHUNK);
  for (let i = 0; i < LOG_MAX_FILES; i++) {
    const file = logShardFile(i);
    if (i < totalFiles) writeJson(file, list.slice(i * LOG_CHUNK, (i + 1) * LOG_CHUNK));
    else {
      for (const target of [file, legacyLogShardFile(i)]) {
        if (fs.existsSync(target)) { try { fs.rmSync(target, { force: true }); } catch { /* ignore */ } }
      }
    }
  }
  // 清理旧根目录或分片目录中超出上限的残留分片文件
  for (const dir of [dataPath('logs/shards'), DATA_DIR]) {
    try {
      for (const name of fs.readdirSync(dir)) {
        const m = /^logs\.(\d{3})\.json$/.exec(name);
        if (m && Number(m[1]) >= LOG_MAX_FILES) fs.rmSync(path.join(dir, name), { force: true });
      }
    } catch { /* ignore */ }
  }
  // 旧单文件清空，避免重复占用与双读
  if (fs.existsSync(FILES.logs) || fs.existsSync(legacyPath(FILES.logs))) writeJson(FILES.logs, []);
}

/** 读取普通用户日志（单文件 200 条，超出即清除旧文件） */
const userLogsCache = new Map();
const dirtyUserLogs = new Set();
function readUserLogs(userId) {
  const key = String(userId || '');
  if (!key) return [];
  if (userLogsCache.has(key)) return userLogsCache.get(key);
  const arr = readJson(userLogFile(key), readJson(legacyUserLogFile(key), []));
  const list = Array.isArray(arr) ? arr.slice(0, MAX_USER_LOGS) : [];
  userLogsCache.set(key, list);
  return list;
}
function writeUserLogShards(userId) {
  const key = String(userId || '');
  if (!key) return;
  const list = readUserLogs(key);
  try {
    fs.mkdirSync(userHomeDir(key), { recursive: true });
    if (list.length > 0) writeAccountJsonFast(userLogFile(key), list.slice(0, MAX_USER_LOGS));
    else fs.rmSync(userLogFile(key), { force: true });
    fs.rmSync(legacyUserLogFile(key), { force: true });
  } catch { /* ignore */ }
}
function saveDirtyUserLogs(limit = MIRROR_BATCH_LIMIT) {
  for (const key of takeBatch(dirtyUserLogs, limit)) writeUserLogShards(key);
}

let cache = null;

/** 分配唯一 8 位数字 UID（10000000–99999999），used 为已占用集合 */
function newUid(used) {
  for (let i = 0; i < 20000; i++) {
    const uid = String(randomInt(10000000, 100000000));
    if (!used.has(uid)) return uid;
  }
  throw new Error('无法分配唯一 8 位 UID');
}

/** 兼容历史数据：为每个用户补齐 / 修复重复的 8 位 UID */
function ensureUserUids(d) {
  if (!Array.isArray(d.users)) d.users = [];
  const used = new Set();
  let changed = false;
  for (const u of d.users) {
    const uid = String(u.uid || '');
    if (/^\d{8}$/.test(uid) && !used.has(uid)) { used.add(uid); continue; }
    const next = newUid(used);
    u.uid = next;
    used.add(next);
    changed = true;
  }
  return changed;
}

/**
 * 为每个用户分配注册顺序编号：
 * - 超级管理员为系统账号，固定编号 1
 * - 其余用户按注册时间（createdAt）升序依次编号 2、3、4…
 * - 账号文件 data/accounts/<编号>.json 与编号一一对应
 */
function ensureUserNumbers(d) {
  if (!Array.isArray(d.users)) d.users = [];
  const used = new Set();
  let changed = false;
  const admins = d.users.filter((u) => u.role === 'admin')
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
  for (const admin of admins) {
    const holder = admin.no === 1 ? null : d.users.find((u) => u.id !== admin.id && u.no === 1);
    if (holder) holder.no = admin.no > 1 && !used.has(admin.no) ? admin.no : undefined;
    if (admin.no !== 1) { admin.no = 1; changed = true; }
    used.add(1);
    break; // 系统超级管理员唯一
  }
  const rest = d.users.filter((u) => !used.has(u.no))
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0)
      || String(a.id || '').localeCompare(String(b.id || '')));
  let next = Math.max(2, Number(d.nextUserNo) || 2);
  for (const u of rest) {
    if (Number.isInteger(u.no) && u.no >= 2 && !used.has(u.no)) {
      used.add(u.no);
      continue;
    }
    while (used.has(next)) next += 1;
    u.no = next;
    used.add(next);
    changed = true;
    next += 1;
  }
  d.nextUserNo = Math.max(Number(d.nextUserNo) || 2, next);
  syncAccountFiles(d.users);
  return changed;
}

function loadDb() {
  if (fs.existsSync(userBucketFile(0)) || fs.existsSync(legacyUserBucketFile(0))) {
    // 分片模式：加载各分片并合并为内存视图（兼容所有现有读写代码）
    const meta = readJson(FILES.db, {});
    const users = [];
    const keys = [];
    for (let i = 0; i < USER_BUCKETS; i++) {
      const part = readJson(userBucketFile(i), []);
      if (Array.isArray(part)) users.push(...part);
    }
    for (let i = 0; i < KEY_BUCKETS; i++) {
      const part = readJson(keyBucketFile(i), []);
      if (Array.isArray(part)) keys.push(...part);
    }
    return { ...emptyDb(), ...meta, users, keys, logs: readLogShards(), audit: readJson(FILES.audit, []) };
  }
  const legacy = readJson(FILES.db, emptyDb());
  return legacy;
}

export function db() {
  if (!cache) {
    ensureDataLayout();
    cache = loadDb();
    ensureUserHomes({
      resolveUserId: (no) => (cache.users || []).find((u) => u.no === no)?.id || '',
      resolveKeyOwner: (no) => (cache.keys || []).find((k) => k.no === no)?.userId || '',
    });
    const uidChanged = ensureUserUids(cache);
    const noChanged = ensureUserNumbers(cache);
    const keyChanged = ensureKeyNumbers(cache);
    const changed = uidChanged || noChanged || keyChanged;
    if (!fs.existsSync(userBucketFile(0)) && !fs.existsSync(legacyUserBucketFile(0))) {
      // 首次启动自动从旧单文件平滑迁移到分片存储
      writeAllShards(cache);
      dirtyShards.clear();
    } else if (changed) {
      markDirty('users');
      saveDb();
    }
    cache.dataSchemaVersion = 2;
    cache.compatMigratedAt = cache.compatMigratedAt || Date.now();
    markDirty('meta');
    buildIndexes(cache);
    ensureFullSync();
  }
  return cache;
}

let idxUserById = new Map();
let idxUserByName = new Map();
let idxUserByEmail = new Map();
let idxUserByNo = new Map();
let idxKeyByIndex = new Map();
let idxKeyById = new Map();
let idxKeyByNo = new Map();

function buildIndexes(d) {
  idxUserById = new Map();
  idxUserByName = new Map();
  idxUserByEmail = new Map();
  idxUserByNo = new Map();
  idxKeyByIndex = new Map();
  idxKeyById = new Map();
  idxKeyByNo = new Map();
  for (const u of d.users || []) {
    if (u.id) idxUserById.set(u.id, u);
    if (u.username) idxUserByName.set(String(u.username).toLowerCase(), u);
    if (u.email) {
      const mail = String(u.email).trim().toLowerCase();
      if (mail && !idxUserByEmail.has(mail)) idxUserByEmail.set(mail, u);
    }
    if (Number.isInteger(u.no) && u.no >= 1) idxUserByNo.set(u.no, u);
  }
  for (const k of d.keys || []) {
    if (k.id) idxKeyById.set(k.id, k);
    if (Number.isInteger(k.no) && k.no >= 1) idxKeyByNo.set(k.no, k);
    if (k.index) {
      let arr = idxKeyByIndex.get(k.index);
      if (!arr) idxKeyByIndex.set(k.index, arr = []);
      arr.push(k);
    }
  }
}

/** 创建/删除用户或密钥后重建内存索引，保证查询 O(1) 且结果准确 */
export function rebuildIndexes() {
  buildIndexes(db());
}

function writeMeta(d) {
  const meta = { ...d };
  delete meta.users; delete meta.keys; delete meta.logs; delete meta.audit;
  writeJson(FILES.db, meta);
}

function writeAllShards(d) {
  for (let i = 0; i < USER_BUCKETS; i++) {
    writeJson(userBucketFile(i), (d.users || []).filter((u) => bucketOf(u.id, USER_BUCKETS) === i));
  }
  for (let i = 0; i < KEY_BUCKETS; i++) {
    writeJson(keyBucketFile(i), (d.keys || []).filter((k) => bucketOf(k.id, KEY_BUCKETS) === i));
  }
  writeLogShards(d.logs || []);
  saveDirtyUserLogs(Infinity);
  flushAccountFiles(Infinity);
  flushKeyFiles(Infinity);
  writeJson(FILES.audit, d.audit || []);
  writeMeta(d);
}

export function saveDb() {
  const d = db();
  d.settings = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
  if (dirtyShards.size === 0) { writeAllShards(d); return; }
  for (const shard of [...dirtyShards]) {
    if (shard.startsWith('users:')) {
      const i = Number(shard.slice(6));
      writeJson(userBucketFile(i), (d.users || []).filter((u) => bucketOf(u.id, USER_BUCKETS) === i));
    } else if (shard.startsWith('keys:')) {
      const i = Number(shard.slice(5));
      writeJson(keyBucketFile(i), (d.keys || []).filter((k) => bucketOf(k.id, KEY_BUCKETS) === i));
    } else if (shard === 'logs') {
      writeLogShards(d.logs || []);
    } else if (shard === 'audit') {
      writeJson(FILES.audit, d.audit || []);
    } else if (shard === 'meta') {
      writeMeta(d);
    }
  }
  dirtyShards.clear();
}

/** 账号镜像与个人日志镜像按 1 秒窗口合并落盘，避免高并发扣费阻塞事件循环 */
let mirrorTimer = null;
function ensureMirrorFlush() {
  if (mirrorTimer) return;
  mirrorTimer = setInterval(() => {
    try { saveDirtyUserLogs(); flushAccountFiles(); flushKeyFiles(); } catch (e) { console.error('[镜像落盘失败]', e?.message || e); }
  }, 1000);
  mirrorTimer.unref?.();
}

export function hashSecret(secret, salt = randomBytes(16).toString('hex'), algo = 'scrypt') {
  if (algo === 'sha256') {
    return { salt, hash: createHash('sha256').update(`${salt}:${secret}`).digest('hex'), algo };
  }
  return { salt, hash: scryptSync(String(secret), salt, 32).toString('hex') };
}

function verifySha256(secret, salt, hash) {
  const a = Buffer.from(createHash('sha256').update(`${salt}:${secret}`).digest('hex'), 'hex');
  const b = Buffer.from(String(hash || ''), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifySecret(secret, salt, hash, algo = 'scrypt') {
  if (!salt || !hash) return false;
  if (algo === 'sha256') return verifySha256(secret, salt, hash);
  const a = Buffer.from(scryptSync(String(secret), salt, 32).toString('hex'), 'hex');
  const b = Buffer.from(String(hash), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 异步校验（兼容旧 scrypt 密钥；新 API Key 用 sha256，不阻塞事件循环） */
export async function verifySecretAsync(secret, salt, hash, algo = 'scrypt') {
  if (!salt || !hash) return false;
  if (algo === 'sha256') return verifySha256(secret, salt, hash);
  const a = await scryptAsync(String(secret), salt, 32);
  const b = Buffer.from(String(hash), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/* ───────────── 服务签名密钥 ───────────── */

export function getServerSecret() {
  const existing = readJson(FILES.secret, null);
  if (existing?.secret) return existing.secret;
  const secret = randomBytes(32).toString('hex');
  writeJson(FILES.secret, { secret, createdAt: Date.now() });
  return secret;
}

function dataKey() {
  return createHash('sha256').update('parseflow:key-enc:' + getServerSecret()).digest();
}

/** 以服务端主密钥 AES-256-GCM 加密 API Key 副本，仅用于密码校验后的本人找回 */
export function encryptSecret(secret) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', dataKey(), iv);
  const enc = Buffer.concat([c.update(String(secret), 'utf8'), c.final()]);
  return `${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${enc.toString('hex')}`;
}

export function decryptSecret(payload) {
  if (!payload || typeof payload !== 'string') return null;
  try {
    const [ivHex, tagHex, encHex] = payload.split(':');
    const d = createDecipheriv('aes-256-gcm', dataKey(), Buffer.from(ivHex, 'hex'));
    d.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([d.update(Buffer.from(encHex, 'hex')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/* ───────────── 管理员初始化 ───────────── */

export function ensureAdmin() {
  const d = db();
  const envUser = (process.env.API_PLATFORM_ADMIN_USERNAME || '').trim();
  const envPass = (process.env.API_PLATFORM_ADMIN_PASSWORD || '').trim();
  const admin = d.users.find((u) => u.role === 'admin');
  if (admin) {
    let synced = false;
    if (envUser && envUser !== admin.username && !d.users.some((u) => u.id !== admin.id && u.username === envUser)) {
      admin.username = envUser;
      synced = true;
    }
    if (envPass && !verifySecret(envPass, admin.passwordSalt, admin.passwordHash)) {
      const { salt, hash } = hashSecret(envPass);
      admin.passwordSalt = salt;
      admin.passwordHash = hash;
      synced = true;
    }
    if (synced) { markDirty('users', admin); rebuildIndexes(); saveDb(); }
    return { admin, generated: false, username: admin.username, synced };
  }

  const password = envPass || randomBytes(9).toString('base64url');
  const { salt, hash } = hashSecret(password);
  const user = {
    id: randomBytes(8).toString('hex'),
    no: 1,
    username: envUser || config.adminUsername,
    passwordSalt: salt,
    passwordHash: hash,
    role: 'admin',
    credits: 0,
    creditLots: [],
    creditsMigrated: true,
    qps: 0,
    enabled: true,
    defaultKeyRateLimit: 0,
    createdAt: Date.now(),
    lastLoginAt: null,
  };
  d.users.unshift(user);
  d.nextUserNo = Math.max(Number(d.nextUserNo) || 2, 2);
  markDirty('users', user);
  markDirty('meta');
  rebuildIndexes();
  grantCredits(user.id, 1000000, 'other', '管理员初始积分');
  saveDb();
  return { admin: user, generated: true, password, username: user.username };
}

/* ───────────── 用户 ───────────── */

export function listUsers() {
  return db().users || [];
}

export function getUserById(id) {
  db();
  const hit = idxUserById.get(id);
  if (hit && hit.id === id) return hit;
  rebuildIndexes();
  return idxUserById.get(id) || null;
}

export function getUserByName(username) {
  db();
  const name = String(username || '').trim().toLowerCase();
  const hit = idxUserByName.get(name);
  if (hit && String(hit.username).toLowerCase() === name) return hit;
  rebuildIndexes();
  return idxUserByName.get(name) || null;
}

/** 按注册邮箱查询（邮箱全局唯一，忽略大小写与首尾空格） */
export function getUserByEmail(email) {
  db();
  const mail = String(email || '').trim().toLowerCase();
  if (!mail) return null;
  const hit = idxUserByEmail.get(mail);
  if (hit && String(hit.email || '').trim().toLowerCase() === mail) return hit;
  rebuildIndexes();
  return idxUserByEmail.get(mail) || null;
}

/* ───────────── 用户邀请码 ───────────── */

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** 生成全局唯一、便于手抄的用户邀请码（如 PFU-7K3M9Q） */
export function generateInviteCode() {
  const users = db().users || [];
  for (let attempt = 0; attempt < 50; attempt++) {
    let body = '';
    const bytes = randomBytes(6);
    for (let i = 0; i < 6; i++) body += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
    const code = 'PFU-' + body;
    if (!users.some((u) => String(u.inviteCode || '').toUpperCase() === code)) return code;
  }
  return 'PFU-' + randomBytes(4).toString('hex').toUpperCase();
}

/** 为历史用户补齐邀请码（惰性、幂等） */
export function ensureInviteCode(user) {
  if (!user) return '';
  if (user.inviteCode) return user.inviteCode;
  user.inviteCode = generateInviteCode();
  markDirty('users', user);
  saveDb();
  return user.inviteCode;
}

export function findUserByInviteCode(code) {
  const target = String(code || '').trim().toUpperCase();
  if (!target) return null;
  const hit = (db().users || []).find((u) => String(u.inviteCode || '').toUpperCase() === target);
  if (hit) return hit;
  // 兼容历史用户：懒生成后再匹配（用户名/ID 不作为邀请码）
  return null;
}

export function createUser({ username, password, role = 'user', email = '', emailVerified = false, invitedBy = '' }) {
  const d = db();
  const clean = String(username || '').trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(clean)) {
    throw Object.assign(new Error('用户名需为 3-32 位字母、数字、下划线、点或短横线'), { status: 400 });
  }
  if (String(password || '').length < 6) {
    throw Object.assign(new Error('密码至少 6 位'), { status: 400 });
  }
  if (getUserByName(clean)) {
    throw Object.assign(new Error('用户名已存在'), { status: 409 });
  }
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail && getUserByEmail(cleanEmail)) {
    throw Object.assign(new Error('该邮箱已注册，请直接登录或使用找回密码'), { status: 409 });
  }
  const { salt, hash } = hashSecret(password);
  const usedUids = new Set(d.users.map((u) => String(u.uid || '')));
  const no = Math.max(2, Number(d.nextUserNo) || 2);
  const user = {
    id: randomBytes(8).toString('hex'),
    no,
    uid: newUid(usedUids),
    username: clean,
    passwordSalt: salt,
    passwordHash: hash,
    role,
    email: cleanEmail,
    emailVerified: Boolean(emailVerified),
    totpSecret: '',
    totpEnabled: false,
    credits: 0,
    creditLots: [],
    creditsMigrated: true,
    qps: 0,
    qpsCustom: false,
    enabled: true,
    defaultKeyRateLimit: 0,
    inviteCode: generateInviteCode(),
    invitedBy: String(invitedBy || ''),
    affiliateBy: '',
    affiliateByUserId: '',
    invitedCount: 0,
    plan: {
      id: 'free', name: '免费套餐', price: 0,
      creditsPerMonth: roundCredits(Math.max(0, Number(d.settings.freePlanCredits) || 0)),
      startedAt: Date.now(), expiresAt: 0, nextResetAt: shanghaiMonthStart(Date.now(), 1),
    },
    freePlanGranted: false,
    createdAt: Date.now(),
    lastLoginAt: null,
  };
  d.users.push(user);
  d.nextUserNo = no + 1;
  markDirty('users', user);
  markDirty('meta');
  rebuildIndexes();
  const bonus = roundCredits(d.settings.defaultCredits);
  if (bonus > 0) grantCredits(user.id, bonus, 'register', '注册赠送');
  saveDb();
  return user;
}

export function updateUser(id, patch) {
  const d = db();
  const hit = d.users.find((u) => u.id === id);
  if (!hit) return null;
  let identityChanged = false;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'password' && v) {
      const { salt, hash } = hashSecret(v);
      hit.passwordSalt = salt;
      hit.passwordHash = hash;
    } else if (k === 'email') {
      const mail = String(v || '').trim().toLowerCase();
      if (mail) {
        const owner = getUserByEmail(mail);
        if (owner && owner.id !== id) {
          throw Object.assign(new Error('该邮箱已被其他账号使用'), { status: 409 });
        }
      }
      if (mail !== String(hit.email || '').toLowerCase()) identityChanged = true;
      hit.email = mail;
    } else if (k !== 'password' && k !== 'id' && k !== 'role' && k !== 'username') {
      hit[k] = v;
    }
  }
  markDirty('users', hit);
  saveDb();
  if (identityChanged) rebuildIndexes();
  return hit;
}

export function publicUserView(u) {
  return {
    id: u.id,
    no: u.no || 0,
    uid: u.uid || '',
    username: u.username,
    role: u.role,
    email: u.email || '',
    emailVerified: Boolean(u.emailVerified),
    totpEnabled: Boolean(u.totpEnabled),
    twoFactorEnabled: Boolean(u.totpEnabled),
    credits: u.credits,
    creditsExpireAt: u.creditsExpireAt || null,
    qps: u.qps || 0,
    qpsCustom: Boolean(u.qpsCustom),
    groupId: u.groupId || 'default',
    groupExpiresAt: u.groupExpiresAt || 0,
    enabled: u.enabled,
    defaultKeyRateLimit: u.defaultKeyRateLimit || 0,
    inviteCode: u.inviteCode || '',
    invitedBy: u.invitedBy || '',
    affiliateBy: u.affiliateBy || '',
    invitedCount: u.invitedCount || 0,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
  };
}

/* ───────────── 每日注册限额 ───────────── */

export function takeSignupSlot(ip) {
  const d = db();
  const day = new Date().toISOString().slice(0, 10);
  const limit = Number(d.settings.dailyRegisterLimit) || 0;
  if (limit <= 0) return false;
  const key = `${day}|${ip}`;
  if (!d.signups) d.signups = {};
  const count = d.signups[key] || 0;
  if (count >= limit) return false;
  markDirty('meta');
  d.signups[key] = count + 1;
  // 只保留最近 7 天
  for (const k of Object.keys(d.signups)) {
    if (!k.startsWith(day.slice(0, 8))) delete d.signups[k];
  }
  saveDb();
  return true;
}

/* ───────────── 积分（分批有效期，FIFO 优先扣最早到期） ───────────── */

export const CREDIT_TTL_MS = Object.freeze({
  checkin: 7 * 86400_000,
  invite: 90 * 86400_000,
  register: 90 * 86400_000,
  plan: 30 * 86400_000,
  other: 30 * 86400_000,
  legacy: 90 * 86400_000,
});

function creditTtlMs(source) {
  const key = source === 'checkin' ? 'checkin'
    : (source === 'invite' || source === 'inviteInviter' || source === 'inviteInvitee' || source === 'legacy') ? 'invite'
    : source === 'register' ? 'register' : source === 'plan' ? 'plan' : 'other';
  const days = Number(getSettings().creditTtlDays?.[key]);
  return (Number.isFinite(days) && days > 0 ? Math.min(3650, Math.floor(days)) : CREDIT_TTL_MS[key] / 86400_000) * 86400_000;
}

/** 兼容旧数据库：历史永久积分统一迁移为 90 天有效期批次，只执行一次 */
export function migrateLegacyCredits(now = Date.now()) {
  const d = db();
  let count = 0;
  for (const u of d.users || []) {
    if (u.creditsMigrated) continue;
    const bal = roundCredits(Math.max(0, Number(u.credits) || 0));
    u.creditLots = bal > 0 ? [{
      id: randomBytes(6).toString('hex'), amount: bal, remaining: bal,
      expireAt: now + CREDIT_TTL_MS.legacy, source: 'legacy', note: '历史积分迁移（90 天有效）', createdAt: now,
    }] : [];
    u.creditsMigrated = true;
    u.credits = bal;
    markDirty('users', u);
    count++;
  }
  if (count) saveDb();
  return count;
}

function pruneCreditLots(user, now = Date.now()) {
  if (!Array.isArray(user.creditLots)) return 0;
  let expired = 0;
  for (const lot of user.creditLots) {
    if (lot.expireAt <= now && lot.remaining > 0) {
      expired += lot.remaining;
      lot.remaining = 0;
    }
  }
  return roundCredits(expired);
}

export function sumCreditLots(user, now = Date.now()) {
  if (!user) return 0;
  if (!Array.isArray(user.creditLots)) return roundCredits(Math.max(0, Number(user.credits) || 0));
  let total = 0;
  for (const lot of user.creditLots) {
    if (lot.expireAt > now && lot.remaining > 0) total += lot.remaining;
  }
  return roundCredits(total);
}

/** 积分批次明细（按有效优先、最早到期排序） */
export function creditLotsView(user, now = Date.now()) {
  if (!user || !Array.isArray(user.creditLots)) return [];
  return user.creditLots.map((l) => ({
    id: l.id, amount: roundCredits(l.amount), remaining: roundCredits(l.remaining),
    expireAt: l.expireAt, source: l.source || 'other', note: l.note || '', createdAt: l.createdAt || 0,
    daysLeft: Math.max(0, Math.ceil((l.expireAt - now) / 86400_000)),
    status: l.expireAt <= now ? 'expired' : (l.remaining <= 0 ? 'used' : 'active'),
  })).sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || a.expireAt - b.expireAt);
}

/** 积分即将到期提醒：3 天 / 1 天各提醒一次（按自然日去重），返回本次新触发的提醒 */
export function checkCreditExpiryAlerts(user, now = Date.now()) {
  if (!user) return [];
  const lots = creditLotsView(user, now).filter((l) => l.status === 'active' && l.remaining > 0);
  if (!lots.length) return [];
  const soonest = Math.min(...lots.map((l) => l.expireAt));
  const daysLeft = Math.ceil((soonest - now) / 86400_000);
  if (daysLeft > 3) return [];
  const dayKey = new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
  if (!user.creditAlerts || typeof user.creditAlerts !== 'object') user.creditAlerts = {};
  const alerts = [];
  for (const [days, tag] of [[1, 'd1'], [3, 'd3']]) {
    if (daysLeft <= days && user.creditAlerts[tag] !== dayKey) {
      user.creditAlerts[tag] = dayKey;
      const expiring = lots.filter((l) => l.expireAt <= now + days * 86400_000);
      alerts.push({
        days, tag,
        amount: roundCredits(expiring.reduce((a, l) => a + l.remaining, 0)),
        expireAt: soonest,
        sources: [...new Set(expiring.map((l) => l.source))],
      });
    }
  }
  if (alerts.length) { markDirty('users', user); saveDb(); }
  return alerts;
}

/** 入账积分：按来源设置有效期（默认签到 7 天 / 邀请 90 天 / 注册 90 天 / 套餐及其他 30 天，后台可调） */
export function grantCredits(userId, amount, source = 'other', note = '', now = Date.now()) {
  db();
  const user = getUserById(userId);
  if (!user) return null;
  const v = roundCredits(amount);
  if (!(v > 0)) return sumCreditLots(user, now);
  if (!Array.isArray(user.creditLots)) user.creditLots = [];
  pruneCreditLots(user, now);
  user.creditLots.push({
    id: randomBytes(6).toString('hex'), amount: v, remaining: v,
    expireAt: now + creditTtlMs(source), source, note: String(note || '').slice(0, 120), createdAt: now,
  });
  user.credits = sumCreditLots(user, now);
  user.creditsMigrated = true;
  markDirty('users', user);
  scheduleDbSave();
  return user.credits;
}

/** 东八区每月 1 日 00:00 时间戳 */
export function shanghaiMonthStart(ts, offsetMonths = 0) {
  const d = new Date(ts + 8 * 3600_000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offsetMonths, 1) - 8 * 3600_000;
}

/** 套餐月初重置：作废上期套餐批次，发放本月套餐积分（30 天有效） */
export function ensurePlanReset(user, now = Date.now()) {
  if (!user?.plan) return false;
  let p = user.plan;
  if (now < Number(p.nextResetAt || Infinity)) return false;
  if (p.expiresAt && now >= p.expiresAt) {
    const st = getSettings();
    const policy = st.planExpirePolicy || 'downgrade';
    if (policy === 'notify_only') {
      p.expireNoticeAt = now;
      p.nextResetAt = shanghaiMonthStart(now, 1);
      markDirty('users', user);
      saveDb();
      return true;
    }
    if (policy === 'extend_free') {
      p.expiresAt = shanghaiMonthStart(now, 2);
      p.nextResetAt = now;
      markDirty('users', user);
    } else {
      const freeMonthly = roundCredits(Math.max(0, Number(st.freePlanCredits) || 0));
      user.plan = {
        id: 'free', name: '免费套餐', price: 0, creditsPerMonth: freeMonthly,
        startedAt: now, expiresAt: 0, nextResetAt: shanghaiMonthStart(now, 1),
      };
      p = user.plan;
      markDirty('users', user);
    }
  }
  if (Array.isArray(user.creditLots)) {
    for (const lot of user.creditLots) if (lot.source === 'plan') lot.remaining = 0;
  }
  const monthly = roundCredits(Math.max(0, Number(p.creditsPerMonth) || 0));
  if (monthly > 0) {
    if (!Array.isArray(user.creditLots)) user.creditLots = [];
    user.creditLots.push({
      id: randomBytes(6).toString('hex'), amount: monthly, remaining: monthly,
      expireAt: now + creditTtlMs('plan'), source: 'plan', note: `${p.name} 月度积分`, createdAt: now,
    });
  }
  user.credits = sumCreditLots(user, now);
  p.nextResetAt = shanghaiMonthStart(now, 1);
  markDirty('users', user);
  saveDb();
  return true;
}

/** 存量用户一次性补发免费套餐积分（幂等，仅普通用户且此前未发放过） */
export function migrateFreePlanForUsers(now = Date.now()) {
  const d = db();
  const monthly = roundCredits(Math.max(0, Number(d.settings.freePlanCredits) || 0));
  let count = 0;
  for (const u of d.users || []) {
    if (u.role === 'admin' || u.freePlanGranted) continue;
    const hasFreePlan = !u.plan || u.plan.id === 'free';
    if (!hasFreePlan) { u.freePlanGranted = true; markDirty('users', u); continue; }
    u.plan = {
      id: 'free', name: '免费套餐', price: 0, creditsPerMonth: monthly,
      startedAt: now, expiresAt: 0, nextResetAt: now,
    };
    u.freePlanGranted = true;
    ensurePlanReset(u, now);
    count++;
  }
  if (count) saveDb();
  return count;
}

/** 可用积分：过期批次自动清零，月初自动重置套餐积分 */
export function usableCredits(userOrId, persist = false) {
  db();
  const user = typeof userOrId === 'string' ? getUserById(userOrId) : userOrId;
  if (!user) return 0;
  ensurePlanReset(user);
  const now = Date.now();
  const expired = pruneCreditLots(user, now);
  const bal = sumCreditLots(user, now);
  if ((expired > 0 || bal !== roundCredits(user.credits)) && persist) {
    user.credits = bal;
    markDirty('users', user);
    saveDb();
  }
  return bal;
}

/** 扣费：FIFO 优先扣最早到期的批次 */
export function chargeCredits(userId, cost) {
  db();
  const user = getUserById(userId);
  if (!user) return { ok: false, reason: '用户不存在' };
  const now = Date.now();
  pruneCreditLots(user, now);
  const available = sumCreditLots(user, now);
  const amount = roundCredits(cost);
  if (amount <= 0) return { ok: true, balance: available };
  if (available < amount) return { ok: false, reason: '积分不足', balance: available };
  let left = amount;
  const lots = (user.creditLots || []).filter((l) => l.expireAt > now && l.remaining > 0).sort((a, b) => a.expireAt - b.expireAt);
  for (const lot of lots) {
    if (left <= 0) break;
    const take = Math.min(lot.remaining, left);
    lot.remaining = roundCredits(lot.remaining - take);
    left = roundCredits(left - take);
  }
  user.credits = roundCredits(available - amount);
  markDirty('users', user);
  scheduleDbSave();
  return { ok: true, balance: user.credits };
}

/** 管理员调整积分到指定值（增额按 other 30 天，减额按 FIFO） */
export function setUserCredits(userId, value) {
  db();
  const user = getUserById(userId);
  if (!user) return null;
  const target = roundCredits(Math.max(0, Number(value) || 0));
  const current = usableCredits(user, true);
  if (target > current) grantCredits(userId, roundCredits(target - current), 'other', '管理员调整');
  else if (target < current) chargeCredits(userId, roundCredits(current - target));
  user.credits = usableCredits(user, true);
  return user.credits;
}

/* ───────────── API Key ───────────── */

export const KEY_PREFIX = 'apk_';
const KEY_INDEX_LEN = 12;

export function listKeys(userId = null) {
  const keys = db().keys || [];
  return userId ? keys.filter((k) => k.userId === userId) : keys;
}

export function createKey({ userId, name, note = '', rateLimit = 0, platforms = [], ipWhitelist = [], expiresAt = null, dailyLimit = 0 }) {
  const secret = KEY_PREFIX + randomBytes(24).toString('hex');
  const index = secret.slice(0, KEY_INDEX_LEN);
  // 密钥本身是 192 位高熵随机值，加盐 SHA-256 足够安全且支持高并发鉴权；用户密码仍使用 scrypt
  const { salt, hash, algo } = hashSecret(secret, undefined, 'sha256');
  const enc = encryptSecret(secret);
  const d = db();
  const no = Math.max(1, Number(d.nextKeyNo) || 1);
  const record = {
    id: randomBytes(8).toString('hex'),
    no,
    userId,
    name: String(name || '未命名密钥').trim().slice(0, 60),
    note: String(note || '').trim().slice(0, 200),
    index,
    salt,
    hash,
    algo,
    enc,
    enabled: true,
    rateLimit: Number(rateLimit) > 0 ? Math.floor(Number(rateLimit)) : 0,
    platforms: Array.isArray(platforms) ? platforms.map(String).filter(Boolean) : [],
    ipWhitelist: Array.isArray(ipWhitelist) ? ipWhitelist.map(String).filter(Boolean) : [],
    expiresAt: expiresAt ? Number(expiresAt) : null,
    dailyLimit: Number(dailyLimit) > 0 ? Math.floor(Number(dailyLimit)) : 0,
    createdAt: Date.now(),
    lastUsedAt: null,
    calls: 0,
  };
  d.keys.unshift(record);
  d.nextKeyNo = no + 1;
  markDirty('keys', record);
  markDirty('meta');
  rebuildIndexes();
  saveDb();
  return { record, secret };
}

export function findKeyBySecret(secret) {
  const s = String(secret || '');
  if (!s.startsWith(KEY_PREFIX) || s.length < KEY_INDEX_LEN + 8) return null;
  const index = s.slice(0, KEY_INDEX_LEN);
  db();
  let list = idxKeyByIndex.get(index);
  if (!list) { rebuildIndexes(); list = idxKeyByIndex.get(index); }
  for (const k of list || []) {
    if (verifySecret(s, k.salt, k.hash, k.algo)) return k;
  }
  return null;
}

/** 异步版 Key 鉴权：开放接口高并发路径使用，不阻塞事件循环 */
export async function findKeyBySecretAsync(secret) {
  const s = String(secret || '');
  if (!s.startsWith(KEY_PREFIX) || s.length < KEY_INDEX_LEN + 8) return null;
  const index = s.slice(0, KEY_INDEX_LEN);
  db();
  let list = idxKeyByIndex.get(index);
  if (!list) { rebuildIndexes(); list = idxKeyByIndex.get(index); }
  for (const k of list || []) {
    if (await verifySecretAsync(s, k.salt, k.hash, k.algo)) return k;
  }
  return null;
}

export function getKeyById(id) {
  db();
  const hit = idxKeyById.get(id);
  if (hit && hit.id === id) return hit;
  rebuildIndexes();
  return idxKeyById.get(id) || null;
}

/** 校验本人密码后解密返回密钥明文；历史无密文副本的密钥无法找回 */
export function revealKey(id, userId, password) {
  const user = db().users.find((u) => u.id === userId);
  const key = getKeyById(id);
  if (!user || !key || key.userId !== userId) return { ok: false, message: '密钥不存在' };
  if (!verifySecret(password || '', user.passwordSalt, user.passwordHash)) return { ok: false, message: '登录密码错误' };
  if (!key.enc) return { ok: false, message: '历史密钥未保存可解密副本，无法找回，请新建密钥' };
  const secret = decryptSecret(key.enc);
  if (!secret) return { ok: false, message: '密钥解密失败，请新建密钥' };
  return { ok: true, secret, name: key.name };
}

export function updateKey(id, patch) {
  const d = db();
  const hit = d.keys.find((k) => k.id === id);
  if (!hit) return null;
  const safe = { ...patch };
  delete safe.id; delete safe.no; delete safe.userId; delete safe.index;
  Object.assign(hit, safe);
  markDirty('keys', hit);
  saveDb();
  return hit;
}

export function touchKey(id) {
  const d = db();
  const hit = d.keys.find((k) => k.id === id);
  if (!hit) return;
  hit.calls = (hit.calls || 0) + 1;
  hit.lastUsedAt = Date.now();
  markDirty('keys', hit);
  scheduleDbSave();
}

/**
 * 删除 API Key 并完整处理文件夹分组关联：
 * 1) 从主存储移除并重建 id / index / 编号索引
 * 2) 删除所在分组目录中的 <编号>.json 文件与 index.json 目录清单条目（空目录自动清理）
 * 3) 清除该 Key 的限流与每日额度计数，避免残留计数影响后续鉴权
 * 4) 调用方仍以返回值真假判断删除是否成功
 */
const deletingKeyIds = new Set();
export function deleteKey(id) {
  const keyId = String(id || '');
  if (deletingKeyIds.has(keyId)) return false;
  deletingKeyIds.add(keyId);
  try {
    const d = db();
    const target = d.keys.find((k) => k.id === keyId);
    if (!target) return false;
    const next = d.keys.filter((k) => k.id !== keyId);
    d.keys = next;
    dirtyKeyNos.delete(target.no);
    if (keyReconcileTimer) { clearInterval(keyReconcileTimer); keyReconcileTimer = null; }
    // 先重建索引再清理文件夹，确保 isLiveKey 不再认为该 Key 存在
    rebuildIndexes();
    removeKeyFile(target);
    clearKeyRateLimits(target.id);
    markDirty('keys');
    saveDb();
    return {
      id: target.id, no: target.no || 0,
      folder: Number.isInteger(target.no) && target.no >= 1 ? keyRangeOf(target.no) : '',
      userId: target.userId || '',
      remaining: Number.isInteger(target.no) && target.no >= 1
        ? next.filter((k) => k.userId === target.userId && Number.isInteger(k.no) && k.no >= 1 && keyRangeOf(k.no) === keyRangeOf(target.no)).length
        : 0,
    };
  } finally {
    deletingKeyIds.delete(keyId);
  }
}

export function publicKeyView(k) {
  return {
    id: k.id,
    no: k.no || 0,
    userId: k.userId,
    name: k.name,
    note: k.note,
    mask: `${String(k.index || '').slice(0, 8)}••••`,
    enabled: k.enabled,
    rateLimit: k.rateLimit,
    platforms: k.platforms || [],
    ipWhitelist: k.ipWhitelist || [],
    expiresAt: k.expiresAt || null,
    dailyLimit: k.dailyLimit || 0,
    createdAt: k.createdAt,
    lastUsedAt: k.lastUsedAt,
    calls: k.calls || 0,
  };
}

/* ───────────── 邮箱验证码（发送节流 + 用途绑定 + 错误次数限制） ───────────── */

function pruneHours(list, now = Date.now()) {
  const cutoff = now - 3600_000;
  return (Array.isArray(list) ? list : []).filter((t) => Number(t) > cutoff);
}

function emailCodeKey(email) {
  return String(email || '').trim().toLowerCase();
}

/**
 * 发送前节流检查（参考安全策略）：
 * - 同一邮箱冷却期内拒绝（默认 60 秒）
 * - 同一邮箱每小时上限（默认 5 次）
 * - 同一 IP 每小时上限（默认 20 次）
 */
export function checkEmailSendRules(email, ip = '') {
  const s = getSettings();
  const d = db();
  const key = emailCodeKey(email);
  const now = Date.now();
  const cooldownMs = Math.max(0, Number(s.emailCooldownSeconds) || 0) * 1000;
  const rec = d.emailCodes?.[key];
  if (rec && cooldownMs > 0) {
    const wait = cooldownMs - (now - (rec.sentAt || 0));
    if (wait > 0) {
      return { allowed: false, code: 42901, message: `验证码发送过于频繁，请 ${Math.ceil(wait / 1000)} 秒后再试` };
    }
  }
  const sends = d.emailSends || {};
  const perEmail = pruneHours((sends.email || {})[key], now);
  const emailLimit = Math.max(1, Number(s.emailHourlyLimit) || 5);
  if (perEmail.length >= emailLimit) {
    return { allowed: false, code: 42902, message: `该邮箱每小时最多发送 ${emailLimit} 次验证码，请稍后再试` };
  }
  const ipKey = String(ip || '').trim();
  if (ipKey) {
    const perIp = pruneHours((sends.ip || {})[ipKey], now);
    const ipLimit = Math.max(1, Number(s.ipEmailHourlyLimit) || 20);
    if (perIp.length >= ipLimit) {
      return { allowed: false, code: 42903, message: `当前网络每小时最多发送 ${ipLimit} 次验证码，请稍后再试` };
    }
  }
  return { allowed: true };
}

/** 发送成功后记录邮箱 / IP 的发送时间戳（用于每小时限额） */
export function recordEmailSend(email, ip = '') {
  const d = db();
  const now = Date.now();
  if (!d.emailSends || typeof d.emailSends !== 'object') d.emailSends = { email: {}, ip: {} };
  if (!d.emailSends.email) d.emailSends.email = {};
  if (!d.emailSends.ip) d.emailSends.ip = {};
  const key = emailCodeKey(email);
  d.emailSends.email[key] = [...pruneHours(d.emailSends.email[key], now), now];
  const ipKey = String(ip || '').trim();
  if (ipKey) d.emailSends.ip[ipKey] = [...pruneHours(d.emailSends.ip[ipKey], now), now];
  markDirty('meta');
  saveDb();
}

/** 保存验证码：与邮箱 + 用途（scene）绑定，记录尝试次数，默认 10 分钟有效 */
export function saveEmailCode(email, code, ttlMs = 10 * 60_000, scene = 'register') {
  const d = db();
  if (!d.emailCodes) d.emailCodes = {};
  const key = emailCodeKey(email);
  const { salt, hash } = hashSecret(code);
  d.emailCodes[key] = {
    salt, hash, scene: String(scene || 'register'),
    attempts: 0, expireAt: Date.now() + ttlMs, sentAt: Date.now(),
  };
  markDirty('meta');
  saveDb();
}

/**
 * 校验验证码：匹配邮箱 + 用途 + 未过期 + 未超错误次数。
 * 连续输错达到上限（默认 3 次）立即作废，必须重新获取。
 */
export function verifyEmailCode(email, code, scene = 'register') {
  const d = db();
  const key = emailCodeKey(email);
  const rec = d.emailCodes?.[key];
  if (!rec || rec.expireAt <= Date.now()) return false;
  if (rec.scene && rec.scene !== String(scene || 'register')) return false;
  const maxAttempts = Math.max(1, Number(d.settings?.emailCodeMaxAttempts) || 3);
  if ((rec.attempts || 0) >= maxAttempts) {
    delete d.emailCodes[key];
    markDirty('meta');
    saveDb();
    return false;
  }
  if (verifySecret(String(code || '').trim(), rec.salt, rec.hash)) return true;
  rec.attempts = (rec.attempts || 0) + 1;
  if (rec.attempts >= maxAttempts) {
    // 达到错误上限：直接作废该验证码（同时清除冷却，允许用户立即重新获取）
    delete d.emailCodes[key];
  }
  markDirty('meta');
  saveDb();
  return false;
}

/** 验证成功即销毁，确保一码一用 */
export function consumeEmailCode(email) {
  const d = db();
  if (d.emailCodes) delete d.emailCodes[emailCodeKey(email)];
  markDirty('meta');
  saveDb();
}

export function emailCodeCooldown(email) {
  const d = db();
  const rec = d.emailCodes?.[emailCodeKey(email)];
  if (!rec) return 0;
  const cooldownMs = Math.max(0, Number(d.settings?.emailCooldownSeconds ?? DEFAULT_SETTINGS.emailCooldownSeconds) || 0) * 1000;
  return Math.max(0, cooldownMs - (Date.now() - rec.sentAt));
}

/**
 * 定期清理过期验证码与发送计数（未启用 Redis 时的数据库表方案）：
 * 查询时已按 expire_at 过滤，这里再物理删除过期行，避免数据无限增长。
 */
export function cleanupExpiredEmailCodes(now = Date.now()) {
  const d = db();
  let removed = 0;
  let changed = false;
  if (d.emailCodes && typeof d.emailCodes === 'object') {
    for (const [email, rec] of Object.entries(d.emailCodes)) {
      if (!rec || rec.expireAt <= now) {
        delete d.emailCodes[email];
        removed += 1;
        changed = true;
      }
    }
  }
  if (d.emailSends && typeof d.emailSends === 'object') {
    for (const group of ['email', 'ip']) {
      const map = d.emailSends[group] || {};
      for (const key of Object.keys(map)) {
        const kept = pruneHours(map[key], now);
        if (kept.length === 0) { delete map[key]; changed = true; }
        else if (kept.length !== (map[key] || []).length) { map[key] = kept; changed = true; }
      }
    }
  }
  if (changed) { markDirty('meta'); saveDb(); }
  return removed;
}

/* ───────────── 调用日志 ───────────── */

export function listLogs({ userId = null, limit = 100 } = {}) {
  db();
  if (userId) {
    // 普通用户独立日志：1 个分片文件 200 条，超出后自动清除旧文件，仅保留最新 200 条
    return readUserLogs(userId).slice(0, Math.min(MAX_USER_LOGS, Math.max(1, Number(limit) || 100)));
  }
  return (db().logs || []).slice(0, Math.min(MAX_LOGS, Math.max(1, Number(limit) || 100)));
}

let dbSaveTimer = null;
let fullSyncTimer = null;

/** 定期全量同步兜底：防止任何未标记脏分片的数据长期滞留内存 */
function ensureFullSync() {
  if (fullSyncTimer) return;
  fullSyncTimer = setInterval(() => {
    try {
      writeAllShards(db());
      dirtyShards.clear();
    } catch (e) { console.error('[全量同步失败]', e); }
  }, FULL_SYNC_MS);
  fullSyncTimer.unref?.();
}

/** 高并发热路径合并落盘：内存状态立即生效，磁盘写入在 15ms 内合并为一次 */
export function scheduleDbSave() {
  ensureMirrorFlush();
  if (dbSaveTimer) return;
  dbSaveTimer = setTimeout(() => {
    dbSaveTimer = null;
    try { saveDb(); } catch (e) { console.error('[数据落盘失败]', e); }
  }, 15);
}

/** 立即将待落盘状态写入磁盘（退出前 / 清空日志时调用） */
export function flushDbSave() {
  if (dbSaveTimer) {
    clearTimeout(dbSaveTimer);
    dbSaveTimer = null;
  }
  writeAllShards(db());
  dirtyShards.clear();
}

export function appendLog(entry) {
  const d = db();
  if (!d.logs) d.logs = [];
  d.logs.unshift(entry);
  if (d.logs.length > MAX_LOGS) d.logs.length = MAX_LOGS;
  if (entry?.userId) {
    const key = String(entry.userId);
    const userLogs = readUserLogs(key);
    userLogs.unshift(entry);
    // 超出 1 个文件（200 条）后清除旧文件内容，仅保留最新 1 个分片
    if (userLogs.length > MAX_USER_LOGS) userLogs.length = MAX_USER_LOGS;
    userLogsCache.set(key, userLogs);
    dirtyUserLogs.add(key);
  }
  logVersion += 1;
  void archiveCall(entry); // SQLite 旁路归档完整历史（主存储保留策略不变），失败自动禁用不影响主流程
  try { recordMetric(entry); } catch { /* 指标不影响日志 */ }
  markDirty('logs');
  scheduleDbSave();
}

process.on('exit', () => {
  if (dbSaveTimer) {
    dbSaveTimer = null;
    try { saveDb(); saveDirtyUserLogs(Infinity); flushAccountFiles(Infinity); flushKeyFiles(Infinity); } catch { /* 退出阶段忽略 */ }
  }
});

export function clearLogs(userId = null) {
  const d = db();
  logVersion += 1;
  d.logs = userId ? (d.logs || []).filter((l) => l.userId !== userId) : [];
  if (userId) {
    const key = String(userId);
    userLogsCache.delete(key);
    dirtyUserLogs.delete(key);
    fs.rmSync(userLogFile(key), { force: true });
    fs.rmSync(legacyUserLogFile(key), { force: true });
  } else {
    userLogsCache.clear();
    dirtyUserLogs.clear();
    try {
      if (fs.existsSync(USER_LOG_DIR)) {
        for (const name of fs.readdirSync(USER_LOG_DIR)) {
          if (name.endsWith('.json')) fs.rmSync(path.join(USER_LOG_DIR, name), { force: true });
        }
      }
    } catch { /* ignore */ }
  }
  markDirty('logs');
  flushDbSave();
  if (!userId) writeLogShards([]);
}

/* ───────────── 代理下载任务中心 ───────────── */
export function recordProxyTask(userId, task) {
  const d = db();
  if (!Array.isArray(d.proxyTasks)) d.proxyTasks = [];
  d.proxyTasks.unshift({ id: randomBytes(6).toString('hex'), userId, at: Date.now(), ...task });
  if (d.proxyTasks.length > 1000) d.proxyTasks.length = 1000;
  markDirty('meta');
  scheduleDbSave();
}

export function listProxyTasks(userId, limit = 100) {
  const d = db();
  return (d.proxyTasks || []).filter((t) => t.userId === userId).slice(0, Math.min(200, Math.max(1, Number(limit) || 100)));
}

export function clearProxyTasks(userId) {
  const d = db();
  d.proxyTasks = (d.proxyTasks || []).filter((t) => t.userId !== userId);
  markDirty('meta');
  saveDb();
}

/* ───────────── 站点设置 ───────────── */

export function getSettings() {
  const raw = db().settings || {};
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    // 新增接口定价键（如 media.audio / media.summarize）在旧数据中不存在时自动补齐
    apiCosts: { ...DEFAULT_SETTINGS.apiCosts, ...(raw.apiCosts || {}) },
  };
}

export function updateSettings(patch) {
  const d = db();
  const next = { ...DEFAULT_SETTINGS, ...(d.settings || {}) };
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in DEFAULT_SETTINGS)) continue;
    if (k === 'apiCosts') {
      const clean = {};
      for (const [id, cost] of Object.entries(v && typeof v === 'object' ? v : {})) {
        if (cost === null || cost === '') continue;
        const n = Number(cost);
        if (id && Number.isFinite(n) && n >= 0) clean[String(id).slice(0, 80)] = roundCredits(n);
      }
      next.apiCosts = { ...(next.apiCosts || {}), ...clean };
      continue;
    }
    if (k === 'platformCosts') {
      const cur = { ...(next.platformCosts || {}) };
      for (const [name, cost] of Object.entries(v && typeof v === 'object' ? v : {})) {
        const key = String(name || '').trim().slice(0, 80);
        if (!key) continue;
        // 传 null / 空串表示清除该平台的单独定价，回退接口基础积分
        if (cost === null || cost === '') { delete cur[key]; continue; }
        const n = Number(cost);
        if (Number.isFinite(n) && n >= 0) cur[key] = roundCredits(n);
      }
      next.platformCosts = cur;
      continue;
    }
    if (k === 'groups') {
      const list = Array.isArray(v) ? v : [];
      const ids = new Set(['default']);
      next.groups = list.filter((g) => g && typeof g === 'object').map((g) => {
        const id = String(g.id || '').trim().slice(0, 40);
        if (!id || id === 'default' || ids.has(id)) return null;
        ids.add(id);
        return {
          id,
          name: String(g.name || id).trim().slice(0, 60),
          discount: Math.min(1, Math.max(0.0001, roundCredits(Number(g.discount) || 1))),
          rateLimit: Math.max(0, Math.floor(Number(g.rateLimit) || 0)),
          concurrency: Math.max(0, Math.floor(Number(g.concurrency) || 0)),
          dailyCalls: Math.max(0, Math.floor(Number(g.dailyCalls) || 0)),
          dailyCredits: roundCredits(Math.max(0, Number(g.dailyCredits) || 0)),
          maxKeys: Math.max(0, Math.floor(Number(g.maxKeys) || 0)),
          cacheFactor: Math.min(1, Math.max(0.0001, roundCredits(Number(g.cacheFactor) || 0.05))),
          proxyEnabled: g.proxyEnabled !== false,
          proxyThreads: Math.min(10, Math.max(0, Math.floor(Number(g.proxyThreads) || 0))),
          expiresAt: Math.max(0, Math.floor(Number(g.expiresAt) || 0)),
          note: String(g.note || '').slice(0, 200),
          createdAt: Number(g.createdAt) || Date.now(),
        };
      }).filter(Boolean);
      continue;
    }
    if (k === 'discounts') {
      const list = Array.isArray(v) ? v : [];
      next.discounts = list.filter((d) => d && typeof d === 'object').map((d) => ({
        id: String(d.id || randomBytes(5).toString('hex')).slice(0, 40),
        name: String(d.name || '').trim().slice(0, 60),
        multiplier: Math.min(1, Math.max(0.0001, roundCredits(Number(d.multiplier) || 1))),
        apiIds: Array.isArray(d.apiIds) ? [...new Set(d.apiIds.map((x) => String(x || '').trim()).filter(Boolean))] : [],
        platforms: Array.isArray(d.platforms) ? [...new Set(d.platforms.map((x) => String(x || '').trim()).filter(Boolean))] : [],
        startsAt: Math.max(0, Math.floor(Number(d.startsAt) || 0)),
        endsAt: Math.max(0, Math.floor(Number(d.endsAt) || 0)),
        enabled: d.enabled !== false,
        note: String(d.note || '').slice(0, 200),
        createdAt: Number(d.createdAt) || Date.now(),
      }));
      continue;
    }
    if (k === 'ipBlacklist') {
      next.ipBlacklist = Array.isArray(v)
        ? v.map((s) => String(s).trim()).filter(Boolean)
        : String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
      continue;
    }
    if (k === 'ipBanExpires') {
      const clean = {};
      for (const [ip, until] of Object.entries(v && typeof v === 'object' ? v : {})) {
        const t = Number(until);
        if (ip && Number.isFinite(t) && t > Date.now()) clean[String(ip).trim()] = t;
      }
      next.ipBanExpires = clean;
      continue;
    }
    if (k === 'announcement') {
      next.announcement = String(v ?? '').slice(0, 2000);
      continue;
    }
    if (k === 'announcements') {
      const list = Array.isArray(v) ? v : [];
      next.announcements = list
        .filter((x) => x && typeof x === 'object')
        .map((x) => ({
          id: String(x.id || randomBytes(5).toString('hex')).slice(0, 40),
          title: String(x.title || '').trim().slice(0, 120),
          content: String(x.content || '').trim().slice(0, 4000),
          createdAt: Number(x.createdAt) || Date.now(),
        }))
        .filter((x) => x.title || x.content)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50);
      continue;
    }
    if (k === 'qqGroups') {
      const list = Array.isArray(v) ? v : [];
      next.qqGroups = list
        .filter((x) => x && typeof x === 'object')
        .map((x) => ({
          name: String(x.name || '').trim().slice(0, 60),
          number: String(x.number || '').trim().replace(/[^\d]/g, '').slice(0, 20),
          link: String(x.link || '').trim().slice(0, 500),
        }))
        .filter((x) => x.number || x.link)
        .slice(0, 10);
      continue;
    }
    if (k === 'plans') {
      // 套餐已统一由 data/billing.json 管理，忽略旧 settings.plans 写入
      continue;
    }
    if (k === 'creditTtlDays') {
      const clean = { ...(next.creditTtlDays || DEFAULT_SETTINGS.creditTtlDays) };
      for (const key of ['checkin', 'invite', 'register', 'plan', 'other']) {
        const n = Math.floor(Number(v?.[key]));
        if (Number.isFinite(n) && n >= 1) clean[key] = Math.min(3650, n);
      }
      next.creditTtlDays = clean;
      continue;
    }
    if (k === 'planExpirePolicy') {
      next.planExpirePolicy = ['downgrade', 'extend_free', 'notify_only'].includes(String(v)) ? String(v) : 'downgrade';
      continue;
    }
    if (NUMERIC_SETTINGS.has(k)) {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0) next[k] = 0;
      else next[k] = CREDIT_SETTINGS.has(k) ? roundCredits(n) : Math.floor(n);
      continue;
    }
    if (BOOLEAN_SETTINGS.has(k)) {
      next[k] = Boolean(v);
      continue;
    }
    next[k] = v;
  }
  if (next.checkinMax < next.checkinMin) next.checkinMax = next.checkinMin;
  d.settings = next;
  markDirty('meta');
  saveDb();
  return next;
}

/** 自动封禁 1 小时后到期，返回是否仍被封禁（同时清理过期项） */
export function isIpBanned(ip, settings = null) {
  const key = String(ip || '').trim();
  if (!key) return false;
  const st = settings || getSettings();
  if (Array.isArray(st.ipBlacklist) && st.ipBlacklist.includes(key)) return true;
  const expires = st.ipBanExpires || {};
  const until = Number(expires[key]);
  if (!until) return false;
  if (until <= Date.now()) {
    const d = db();
    if (d.settings?.ipBanExpires?.[key]) {
      delete d.settings.ipBanExpires[key];
      markDirty('meta');
      saveDb();
    }
    return false;
  }
  return true;
}

export function addTempIpBan(ip, durationMs = 3600_000, reason = '连续登录失败') {
  const key = String(ip || '').trim();
  if (!key) return null;
  const d = db();
  if (!d.settings.ipBanExpires) d.settings.ipBanExpires = {};
  const until = Date.now() + Math.max(60_000, Number(durationMs) || 3600_000);
  d.settings.ipBanExpires[key] = until;
  markDirty('meta');
  saveDb();
  return { ip: key, until, reason };
}

export function unbanIp(ip) {
  const key = String(ip || '').trim();
  if (!key) return { ok: false, removed: 0 };
  const d = db();
  let removed = 0;
  if (Array.isArray(d.settings.ipBlacklist) && d.settings.ipBlacklist.includes(key)) {
    d.settings.ipBlacklist = d.settings.ipBlacklist.filter((x) => x !== key);
    removed += 1;
  }
  if (d.settings.ipBanExpires?.[key]) {
    delete d.settings.ipBanExpires[key];
    removed += 1;
  }
  if (removed) { markDirty('meta'); saveDb(); }
  return { ok: removed > 0, removed };
}

export function listBannedIps() {
  const st = getSettings();
  const now = Date.now();
  const manual = new Set((st.ipBlacklist || []).map(String));
  const expires = { ...(st.ipBanExpires || {}) };
  const all = new Set([...manual, ...Object.keys(expires)]);
  return [...all].map((ip) => {
    const until = Number(expires[ip]) || 0;
    return { ip, manual: manual.has(ip), until: until > now ? until : 0, remainingMs: until > now ? until - now : 0 };
  }).sort((a, b) => (b.until || 1e15) - (a.until || 1e15) || a.ip.localeCompare(b.ip));
}

/** 按 API 取单次消耗积分；未单独配置时回退全局 creditCostPerCall */
export function apiCost(settings, apiId) {
  const map = settings?.apiCosts || {};
  if (apiId && map[apiId] !== undefined && Number.isFinite(Number(map[apiId]))) {
    return roundCredits(Math.max(0, Number(map[apiId])));
  }
  return roundCredits(Math.max(0, Number(settings?.creditCostPerCall) || 0));
}

function platformCostOf(settings, platformName) {
  const map = settings?.platformCosts || {};
  const key = String(platformName || '').trim();
  if (!key) return null;
  if (map[key] !== undefined && Number.isFinite(Number(map[key]))) {
    return roundCredits(Math.max(0, Number(map[key])));
  }
  return null;
}

/**
 * 计算实际应扣积分：解析接口优先使用「平台单独定价」，否则回退接口定价。
 * data 为接口返回数据（含 platformName / platform）。
 */
export function effectiveCost(settings, apiId, data = null) {
  if (apiId === 'media.parse' && data) {
    const byName = platformCostOf(settings, data.platformName);
    if (byName !== null) return byName;
    const byKey = platformCostOf(settings, data.platform);
    if (byKey !== null) return byKey;
  }
  return apiCost(settings, apiId);
}

/** 调用前预检使用的最低可能价格：平台单独定价可能低于接口基础价时取最小值 */
export function minApiCost(settings, apiId) {
  const base = apiCost(settings, apiId);
  if (apiId !== 'media.parse') return base;
  const vals = Object.values(settings?.platformCosts || {})
    .map((v) => Number(v))
    .filter((n) => Number.isFinite(n) && n >= 0)
    .map((n) => roundCredits(n));
  return vals.length ? Math.min(base, ...vals) : base;
}

/** 迁移历史用户：旧版把注册时的 defaultQps(30) 快照写进 user.qps，改为跟随全局 */
export function migrateLegacyUserQps() {
  const d = db();
  let count = 0;
  for (const u of d.users) {
    if (u.role === 'user' && !u.qpsCustom && Number(u.qps) === 30) {
      u.qps = 0;
      count++;
    }
  }
  if (count) { markDirty('users'); saveDb(); }
  return count;
}
