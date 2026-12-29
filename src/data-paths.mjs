/**
 * data/ 分类目录与旧路径兼容层（v2 布局）
 *
 * 分类维度：业务域（core / users / apikeys / logs / runtime / backup）
 *          + 存储形态（单文件 meta / shards 哈希桶 / groups 百账号分组 / personal 个人日志）
 *          + 统一命名（全小写、下划线短名、分片三位序号、分组起止区间）
 *
 * 兼容策略：规范路径优先读取；新文件不存在时自动回退旧根目录路径；
 *          迁移按文件原子重命名，失败保留原文件，绝不丢失数据。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.mjs';
import { renameWithRetry } from './fs-util.mjs';

export const USER_SHARDS = 16;
export const KEY_SHARDS = 8;
export const LOG_SHARDS = 10;
export const GROUP_SIZE = 100;

/** 规范相对路径 -> 旧版根目录相对路径 */
export const LEGACY_MAP = Object.freeze({
  'core/meta.json': 'db.json',
  'core/secret.json': 'secret.json',
  'core/billing.json': 'billing.json',
  'core/jobs.json': 'jobs.json',
  'core/tasks.json': 'tasks.json',
  'core/webhooks.json': 'webhooks.json',
  'core/uptime.json': 'uptime.json',
  'core/backup-state.json': 'backup-state.json',
  'logs/legacy.json': 'db.logs.json',
  'logs/audit.json': 'db.audit.json',
  'runtime/parseflow.pid': 'parseflow.pid',
  'runtime/kakake-notify.json': 'kakake-notify.json',
  ...Object.fromEntries(Array.from({ length: USER_SHARDS }, (_, i) =>
    [`users/shards/db.users.${i}.json`, `db.users.${i}.json`])),
  ...Object.fromEntries(Array.from({ length: KEY_SHARDS }, (_, i) =>
    [`apikeys/shards/db.keys.${i}.json`, `db.keys.${i}.json`])),
  ...Object.fromEntries(Array.from({ length: LOG_SHARDS }, (_, i) =>
    [`logs/shards/logs.${String(i).padStart(3, '0')}.json`, `logs.${String(i).padStart(3, '0')}.json`])),
});

/** 旧版目录名 -> 规范目录名 */
export const LEGACY_DIRS = Object.freeze({
  accounts: 'users/accounts',
  'user-logs': 'logs/personal',
  apikeys: 'apikeys/groups',
  backup: 'backup',
});

export const DIR_CATEGORIES = Object.freeze([
  'core', 'users/shards', 'users/accounts', 'users/homes',
  'apikeys/shards', 'logs/shards', 'runtime', 'backup',
]);

/** 用户专属数据文件夹：每个用户独立隔离，不与其他用户共用 */
export function userHomeDir(userId) {
  const id = String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!id) throw new Error('无效的用户 ID');
  return dataPath(`users/homes/${id}`);
}
export function userHomePath(userId, rel = '') {
  return path.join(userHomeDir(userId), String(rel).replace(/^[\\/]+/, ''));
}
/** 旧版按用户存放的个人日志路径（兼容回退） */
export function legacyUserLogFile(userId) {
  const id = String(userId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return dataPath(`logs/personal/${id}.json`);
}

export function dataPath(rel = '') {
  return path.join(DATA_DIR, String(rel).replace(/^[\\/]+/, ''));
}
export function legacyPath(rel) {
  const key = path.isAbsolute(rel) ? path.relative(DATA_DIR, rel).replace(/\\/g, '/') : rel;
  return dataPath(LEGACY_MAP[key] || key);
}

/** 读取路径：规范文件优先，缺失时回退旧路径（兼容旧数据与旧引用，支持绝对/相对路径） */
export function resolveReadPath(rel) {
  const canonical = path.isAbsolute(rel) ? rel : dataPath(rel);
  if (fs.existsSync(canonical)) return canonical;
  const old = legacyPath(canonical);
  if (old !== canonical && fs.existsSync(old)) return old;
  return canonical;
}

/** 写入路径：始终写规范路径，自动创建父目录 */
export function resolveWritePath(rel) {
  const canonical = path.isAbsolute(rel) ? rel : dataPath(rel);
  fs.mkdirSync(path.dirname(canonical), { recursive: true });
  return canonical;
}

export function readDataJson(rel, fallback = null) {
  try { return JSON.parse(fs.readFileSync(resolveReadPath(rel), 'utf8')); }
  catch { return fallback; }
}

/** 将单个旧文件原子迁移至规范路径；已存在规范文件时删除旧文件（规范优先） */
function migrateOne(rel, moved) {
  const dst = dataPath(rel);
  const src = legacyPath(rel);
  if (src === dst) return;
  if (fs.existsSync(dst)) {
    if (fs.existsSync(src)) { try { fs.rmSync(src, { force: true }); } catch { /* 占用则保留 */ } }
    return;
  }
  if (!fs.existsSync(src)) return;
  try {
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    renameWithRetry(src, dst);
    moved.push(`${path.basename(src)} → ${rel}`);
  } catch { /* 文件被占用：保留原位，兼容层继续读取，下次启动重试 */ }
}

/** 迁移旧版扁平文件夹（accounts / user-logs / apikeys）到规范目录 */
function migrateLegacyFolders(moved) {
  const folders = [
    { from: 'accounts', to: 'users/accounts', re: /^(\d+)\.json$/ },
    { from: 'user-logs', to: 'logs/personal', re: /^([a-zA-Z0-9_-]+)\.json$/ },
    { from: 'apikeys', to: 'apikeys/groups', re: /^(\d+)\.json$/ },
  ];
  for (const f of folders) {
    const fromDir = dataPath(f.from);
    if (!fs.existsSync(fromDir)) continue;
    try {
      for (const name of fs.readdirSync(fromDir)) {
        if (name.endsWith('.tmp')) fs.rmSync(path.join(fromDir, name), { force: true });
      }
      // 兼容早期分组目录（data/accounts/1-100、data/apikeys/1-100）
      if (f.from === 'accounts' || f.from === 'apikeys') {
        for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
          if (!entry.isDirectory() || !/^\d+-\d+$/.test(entry.name)) continue;
          const srcDir = path.join(fromDir, entry.name);
          const dstDir = dataPath(`${f.to}/${entry.name}`);
          try {
            fs.mkdirSync(path.dirname(dstDir), { recursive: true });
            if (!fs.existsSync(dstDir)) renameWithRetry(srcDir, dstDir);
            else {
              for (const fn of fs.readdirSync(srcDir)) {
                const s = path.join(srcDir, fn), d = path.join(dstDir, fn);
                if (fs.existsSync(d)) fs.rmSync(s, { force: true });
                else renameWithRetry(s, d);
              }
              if (!fs.readdirSync(srcDir).length) fs.rmdirSync(srcDir);
            }
          } catch { /* 占用则保留 */ }
        }
      }
      for (const name of fs.readdirSync(fromDir)) {
        const m = f.re.exec(name);
        if (!m) continue;
        const no = Number(m[1]);
        const targetRel = f.from === 'accounts'
          ? `users/accounts/${Math.floor((no - 1) / GROUP_SIZE) * GROUP_SIZE + 1}-${Math.floor((no - 1) / GROUP_SIZE) * GROUP_SIZE + GROUP_SIZE}/${name}`
          : f.from === 'apikeys'
            ? `apikeys/groups/${Math.floor((no - 1) / GROUP_SIZE) * GROUP_SIZE + 1}-${Math.floor((no - 1) / GROUP_SIZE) * GROUP_SIZE + GROUP_SIZE}/${name}`
            : `logs/personal/${name}`;
        const src = path.join(fromDir, name);
        const dst = dataPath(targetRel);
        if (fs.existsSync(dst)) {
          fs.rmSync(src, { force: true });
          continue;
        }
        try {
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          renameWithRetry(src, dst);
          moved.push(`${f.from}/${name} → ${targetRel}`);
        } catch { /* 文件被占用则保留原位 */ }
      }
      if (fs.readdirSync(fromDir).length === 0) {
        try { fs.rmdirSync(fromDir); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }
}

/** 启动/运维时执行一次分类迁移；幂等、原子、保留兼容 */
export function ensureDataLayout() {
  const moved = [];
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch { return { moved, ok: false }; }
  // 清理历史异常中断遗留的临时文件（不会触碰正在写入的原子文件，因迁移仅在启动时执行）
  try {
    for (const name of fs.readdirSync(DATA_DIR)) {
      if (name.endsWith('.tmp')) fs.rmSync(dataPath(name), { force: true });
    }
  } catch { /* ignore */ }
  for (const rel of Object.keys(LEGACY_MAP)) migrateOne(rel, moved);
  migrateLegacyFolders(moved);
  for (const cat of DIR_CATEGORIES) {
    try { fs.mkdirSync(dataPath(cat), { recursive: true }); } catch { /* ignore */ }
  }
  return { ok: true, moved, layoutVersion: 2 };
}

/**
 * 将旧版共享目录中的用户私有文件迁入各自专属文件夹：
 * - logs/personal/<userId>.json → users/homes/<userId>/logs.json
 * - apikeys/groups/<range>/<no>.json → users/homes/<userId>/apikeys/<range>/<no>.json
 * resolveUserId 从主存储解析编号归属，保证迁移不丢失关联关系。
 */
export function ensureUserHomes({ resolveUserId = () => '', resolveKeyOwner = () => '' } = {}) {
  const moved = [];
  // 1) 个人调用日志
  const logsDir = dataPath('logs/personal');
  if (fs.existsSync(logsDir)) {
    try {
      for (const name of fs.readdirSync(logsDir)) {
        if (!/^([a-zA-Z0-9_-]+)\.json$/.test(name)) continue;
        const userId = name.slice(0, -5);
        const src = path.join(logsDir, name);
        const dst = userHomePath(userId, 'logs.json');
        try {
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          if (!fs.existsSync(dst)) renameWithRetry(src, dst);
          else fs.rmSync(src, { force: true });
          moved.push(`logs/personal/${name} → users/homes/${userId}/logs.json`);
        } catch { /* 占用则保留旧文件，兼容层继续读取 */ }
      }
      if (!fs.readdirSync(logsDir).length) { try { fs.rmdirSync(logsDir); } catch { /* ignore */ } }
    } catch { /* ignore */ }
  }
  // 2) 共享密钥分组目录 -> 各用户专属目录
  const sharedKeys = dataPath('apikeys/groups');
  if (fs.existsSync(sharedKeys)) {
    try {
      for (const range of fs.readdirSync(sharedKeys)) {
        if (!/^\d+-\d+$/.test(range)) continue;
        const dir = path.join(sharedKeys, range);
        if (!fs.statSync(dir).isDirectory()) continue;
        for (const name of fs.readdirSync(dir)) {
          if (name === 'index.json' || name.endsWith('.tmp')) {
            fs.rmSync(path.join(dir, name), { force: true }); // 旧共享目录清单由各用户专属目录清单替代
            continue;
          }
          const m = /^(\d+)\.json$/.exec(name);
          if (!m) continue;
          const no = Number(m[1]);
          let obj = null;
          try { obj = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { /* ignore */ }
          const userId = (obj && obj.userId) || resolveKeyOwner(no) || resolveUserId(no);
          if (!userId) continue; // 归属未知时保留原文件，等待下次校准
          const dst = userHomePath(userId, `apikeys/${range}/${name}`);
          try {
            fs.mkdirSync(path.dirname(dst), { recursive: true });
            if (!fs.existsSync(dst)) renameWithRetry(path.join(dir, name), dst);
            else fs.rmSync(path.join(dir, name), { force: true });
            moved.push(`apikeys/groups/${range}/${name} → users/homes/${userId}/apikeys/${range}/${name}`);
          } catch { /* 占用则保留 */ }
        }
        if (!fs.readdirSync(dir).length) { try { fs.rmdirSync(dir); } catch { /* ignore */ } }
      }
      if (!fs.readdirSync(sharedKeys).length) { try { fs.rmdirSync(sharedKeys); } catch { /* ignore */ } }
    } catch { /* ignore */ }
  }
  return moved;
}

/** 当前布局体检（供后台/CLI 查看是否仍有旧路径文件） */
export function dataLayoutStatus() {
  const legacy = Object.values(LEGACY_MAP).filter((name) => fs.existsSync(dataPath(name)));
  for (const dir of ['accounts', 'user-logs', 'logs/personal', 'apikeys/groups']) {
    const d = dataPath(dir);
    if (fs.existsSync(d) && fs.readdirSync(d).length) legacy.push(dir + '/');
  }
  const apiDir = dataPath('apikeys');
  if (fs.existsSync(apiDir)) {
    for (const name of fs.readdirSync(apiDir)) {
      if (/^\d+\.json$/.test(name)) legacy.push('apikeys/' + name);
    }
  }
  return { layoutVersion: 2, legacyRemaining: legacy, clean: legacy.length === 0 };
}
