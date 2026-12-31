/**
 * 运维工具（Windows / Linux 通用）：
 * - 数据备份 / 列表 / 恢复（只动 data/ 与配置，不碰代码）
 * - Git 信息与在线更新检查
 * - 安全更新：先备份 → 快进合并；若存在本地已跟踪改动则中止，绝不覆盖用户文件
 * 同时被 scripts/control.js 与管理后台调用。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, DATA_DIR } from './config.mjs';
import { ensureDataLayout } from './data-paths.mjs';
import { checkpointArchive } from './sqlite.mjs';
import {
  UPDATE_REPO, UPDATE_SOURCES, SOURCE_IDS,
  ALLOWED_UPDATE_REPOS, ALLOWED_UPDATE_HOSTS,
  assertAllowedUpdateSource, assertAllowedUpdateRepo, assertAllowedUpdateUrl,
  pingUpdateSources, fetchLatestRelease, gitFetchSpec, downloadAsset,
} from './update-sources.mjs';

export {
  UPDATE_REPO, UPDATE_SOURCES, ALLOWED_UPDATE_REPOS, ALLOWED_UPDATE_HOSTS,
  assertAllowedUpdateSource, assertAllowedUpdateRepo, assertAllowedUpdateUrl,
  pingUpdateSources, fetchLatestRelease, downloadAsset,
};

export const BACKUP_DIR = path.join(DATA_DIR, 'backup');
export const DEFAULT_MAX_BACKUPS = 14;
/** 兼容旧引用；实际保留份数由 BACKUP_MAX_COUNT 控制（默认 14，可在后台或 .env 修改） */
export const MAX_BACKUPS = DEFAULT_MAX_BACKUPS;
export function getBackupMaxCount() {
  const n = Number(process.env.BACKUP_MAX_COUNT);
  return Number.isInteger(n) && n >= 1 && n <= 100 ? n : DEFAULT_MAX_BACKUPS;
}
const BACKUP_NAME_RE = /^\d{4}-\d{2}-\d{2}T/;
const IS_WIN = process.platform === 'win32';

function run(cmd, args, { cwd = ROOT, timeout = 60000 } = {}) {
  const useShell = IS_WIN && cmd === 'npm';
  // Windows 下 shell=true 时不传 args 数组，避免 Node DEP0190 弃用警告
  const r = spawnSync(useShell ? [cmd, ...args].join(' ') : cmd, useShell ? [] : args, {
    cwd,
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    shell: useShell,
    env: { ...process.env, npm_config_yes: 'true' },
  });
  return {
    ok: r.status === 0,
    status: r.status,
    stdout: String(r.stdout || '').trim(),
    stderr: String(r.stderr || '').trim(),
    error: r.error ? String(r.error.message || r.error) : '',
  };
}

/** 递归采集 data/ 分类目录中的有效文件，保留相对路径（跳过备份、临时与日志文件） */
function collectDataFiles(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    if (base === dir && name === 'backup') continue;
    if (name.endsWith('.tmp') || name.endsWith('.log') || name.endsWith('.db-wal') || name.endsWith('.db-shm')) continue;
    const full = path.join(dir, name);
    let st;
    try { st = fs.statSync(full); } catch { continue; }
    if (st.isDirectory()) collectDataFiles(full, base, out);
    else if (st.isFile()) out.push({ full, rel: path.relative(base, full).replace(/\\/g, '/') });
  }
  return out;
}

export function backupData({ maxBackups = getBackupMaxCount() } = {}) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const baseTs = new Date().toISOString().replace(/[:.]/g, '-');
  let ts = baseTs;
  let dest = path.join(BACKUP_DIR, ts);
  for (let i = 1; fs.existsSync(dest); i++) {
    ts = `${baseTs}-${i}`;
    dest = path.join(BACKUP_DIR, ts);
  }
  const dataDest = path.join(dest, 'data');
  fs.mkdirSync(dataDest, { recursive: true });
  checkpointArchive(); // 先把 SQLite WAL 合并进 archive.db，确保单文件备份完整
  let files = 0;
  for (const item of collectDataFiles(DATA_DIR)) {
    const target = path.join(dataDest, item.rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(item.full, target);
    files += 1;
  }
  const env = path.join(ROOT, '.env');
  if (fs.existsSync(env)) { fs.copyFileSync(env, path.join(dest, '.env')); files += 1; }
  const cfg = path.join(ROOT, 'config.json');
  if (fs.existsSync(cfg)) { fs.copyFileSync(cfg, path.join(dest, 'config.json')); files += 1; }
  // 只保留最新 N 份备份，超出自动删除（scripts-* 脚本备份不占用配额）
  try {
    const dirs = fs.readdirSync(BACKUP_DIR)
      .filter((d) => BACKUP_NAME_RE.test(d) && fs.statSync(path.join(BACKUP_DIR, d)).isDirectory())
      .sort();
    for (const old of dirs.slice(0, Math.max(0, dirs.length - maxBackups))) {
      fs.rmSync(path.join(BACKUP_DIR, old), { recursive: true, force: true });
    }
  } catch { /* ignore */ }
  return { dir: dest, name: ts, files, maxBackups };
}

export function listBackups({ maxBackups = getBackupMaxCount() } = {}) {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs.readdirSync(BACKUP_DIR)
    .filter((d) => {
      if (!BACKUP_NAME_RE.test(d)) return false;
      try { return fs.statSync(path.join(BACKUP_DIR, d)).isDirectory(); } catch { return false; }
    })
    .sort()
    .reverse()
    .slice(0, maxBackups);
}

/** 从指定备份恢复数据（兼容旧版扁平备份结构） */
export function restoreBackup(name = '') {
  const backups = listBackups();
  const target = name || backups[0];
  if (!target) return { ok: false, message: '没有可用备份' };
  const dir = path.join(BACKUP_DIR, target);
  if (!fs.existsSync(dir)) return { ok: false, message: '备份不存在' };
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  let restored = 0;
  const dataDir = path.join(dir, 'data');
  if (fs.existsSync(dataDir)) {
    // 兼容新分类结构与旧版扁平结构：按相对路径还原，随后由 ensureDataLayout 统一迁移
    for (const item of collectDataFiles(dataDir, dataDir)) {
      const target = path.join(DATA_DIR, item.rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(item.full, target);
      restored += 1;
    }
  } else {
    // 更旧结构：db.json / secret.json / parseflow.pid 直接放在备份根目录
    for (const f of ['db.json', 'secret.json', 'billing.json', 'jobs.json']) {
      const src = path.join(dir, f);
      if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(DATA_DIR, f)); restored += 1; }
    }
  }
  try { ensureDataLayout(); } catch { /* 恢复后由服务启动时再次校准 */ }
  if (fs.existsSync(path.join(dir, '.env'))) {
    fs.copyFileSync(path.join(dir, '.env'), path.join(ROOT, '.env'));
    restored += 1;
  }
  if (fs.existsSync(path.join(dir, 'config.json'))) {
    fs.copyFileSync(path.join(dir, 'config.json'), path.join(ROOT, 'config.json'));
    restored += 1;
  }
  return { ok: true, name: target, restored };
}

export function gitInfo() {
  const gitDir = path.join(ROOT, '.git');
  if (!fs.existsSync(gitDir)) return { available: false, repo: false };
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 8000 });
  const commit = run('git', ['rev-parse', '--short', 'HEAD'], { timeout: 8000 });
  const date = run('git', ['log', '-1', '--format=%cI'], { timeout: 8000 });
  const subject = run('git', ['log', '-1', '--format=%s'], { timeout: 8000 });
  const dirty = run('git', ['status', '--porcelain', '-uno'], { timeout: 8000 });
  if (!branch.ok || !commit.ok) return { available: false, repo: true };
  const dirtyFiles = dirty.ok ? dirty.stdout.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.slice(2).trim()) : [];
  return {
    available: true,
    repo: true,
    branch: branch.stdout || 'main',
    commit: commit.stdout,
    date: date.stdout,
    subject: subject.stdout,
    dirty: dirtyFiles.length > 0,
    dirtyFiles,
  };
}

export const UPDATE_SOURCE = Object.freeze({
  get: () => {
    try {
      const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
      const m = /^[ \t]*UPDATE_SOURCE[ \t]*=[ \t]*([\w-]+)/m.exec(env);
      if (m && SOURCE_IDS.has(m[1])) return m[1];
    } catch { /* .env 可选 */ }
    return 'auto';
  },
  set: (source) => {
    assertAllowedUpdateSource(source);
    const envPath = path.join(ROOT, '.env');
    let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    text = text.replace(/\r\n?/g, '\n');
    if (/^[ \t]*UPDATE_SOURCE[ \t]*=/m.test(text)) text = text.replace(/^[ \t]*UPDATE_SOURCE[ \t]*=.*$/m, `UPDATE_SOURCE=${source}`);
    else text = (text ? text.replace(/\s*$/, '\n') : '') + `UPDATE_SOURCE=${source}\n`;
    fs.writeFileSync(envPath, text, 'utf8');
    return source;
  },
});

/** 按指定下载源执行 git fetch；失败时回退默认 origin，返回实际使用的 ref */
function fetchWithSource(branch, source, timeoutMs, log) {
  const spec = gitFetchSpec(source, branch, UPDATE_REPO);
  let fetch = run('git', spec.args, { timeout: timeoutMs });
  if (!fetch.ok && spec.ref === 'FETCH_HEAD') {
    log?.push(`下载源 ${source} 拉取失败，回退默认 origin`);
    const fallback = gitFetchSpec('auto', branch, UPDATE_REPO);
    fetch = run('git', fallback.args, { timeout: timeoutMs });
    if (fetch.ok) return { ref: fallback.ref, detail: fetch };
  }
  if (!fetch.ok) return { error: fetch.stderr || fetch.error || '无法连接远程仓库（请检查网络或代理）' };
  return { ref: spec.ref, detail: fetch };
}

export async function checkUpdate({ source = UPDATE_SOURCE.get() } = {}) {
  assertAllowedUpdateRepo(UPDATE_REPO);
  assertAllowedUpdateSource(source);
  const info = gitInfo();
  if (!info.repo) return { ok: false, message: '当前目录不是 git 仓库，无法检查更新' };
  if (!info.available) return { ok: false, message: '未检测到 git 或仓库状态异常' };
  const branch = info.branch && info.branch !== 'HEAD' ? info.branch : 'main';
  const fetched = fetchWithSource(branch, source, 45000);
  if (fetched.error) return { ok: false, message: '检查更新失败：' + fetched.error, detail: fetched.error };
  const ref = fetched.ref;
  const behind = run('git', ['rev-list', '--count', `HEAD..${ref}`], { timeout: 8000 });
  const count = behind.ok ? Number(behind.stdout) || 0 : 0;
  const log = run('git', ['log', '--oneline', '-n', '10', `HEAD..${ref}`], { timeout: 8000 });
  const release = await fetchLatestRelease({ source, timeoutMs: 8000 });
  return {
    ok: true,
    branch,
    current: info.commit,
    behind: count,
    available: count > 0,
    commits: log.ok ? log.stdout.split('\n').filter(Boolean) : [],
    source,
    release,
    updateMode: release.hasRelease ? 'release-or-git' : 'git',
    message: release.hasRelease
      ? `检测到最新发布包 ${release.tag}（${release.assets.length} 个附件），同时支持 Git 源码更新`
      : '当前仓库没有发布包（Release），已自动使用 Git 源码更新模式',
  };
}

/**
 * 安全更新：
 * 1) 先备份 data / .env / config.json
 * 2) git fetch origin <branch>
 * 3) 工作区存在本地已跟踪改动 → 直接中止（不合并、不覆盖任何文件）
 * 4) 仅允许快进合并（--ff-only），失败则保持原样
 * 5) 仅当依赖声明变化时执行 npm install --omit=dev
 */
const RESET_SCRIPT_ALLOW = ['install.sh', 'onekey.sh', 'scripts/register-cli.sh'];

/** 归一化行尾/权限差异；仅运维脚本有本地改动且显式允许时先备份再还原 */
function prepareCleanWorktree({ resetScripts = false, log } = {}) {
  run('git', ['config', 'core.filemode', 'false'], { timeout: 8000 });
  let info = gitInfo();
  if (!info.dirty) return { ok: true, info };
  const real = run('git', ['diff', '--name-only', '--ignore-space-at-eol', '--ignore-cr-at-eol'], { timeout: 8000 });
  const staged = run('git', ['diff', '--cached', '--name-only', '--ignore-space-at-eol', '--ignore-cr-at-eol'], { timeout: 8000 });
  const realFiles = new Set([...(real.ok ? real.stdout.split('\n') : []), ...(staged.ok ? staged.stdout.split('\n') : [])]
    .map((s) => s.trim()).filter(Boolean));
  if (realFiles.size === 0) {
    const r = run('git', ['checkout', '--', ...info.dirtyFiles], { timeout: 8000 });
    if (r.ok) {
      log?.push('已自动归一化仅行尾/可执行位差异的本地文件');
      return { ok: true, info: gitInfo() };
    }
  }
  if (resetScripts && info.dirtyFiles.every((f) => RESET_SCRIPT_ALLOW.includes(f))) {
    const dir = path.join(BACKUP_DIR, 'scripts-' + new Date().toISOString().replace(/[:.]/g, '-'));
    fs.mkdirSync(dir, { recursive: true });
    for (const f of info.dirtyFiles) {
      const dest = path.join(dir, f);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(ROOT, f), dest);
    }
    const r = run('git', ['checkout', '--', ...info.dirtyFiles], { timeout: 8000 });
    if (r.ok) {
      log?.push(`已备份并还原本地脚本改动到 ${dir}`);
      return { ok: true, info: gitInfo() };
    }
  }
  return { ok: false, info, dirtyFiles: info.dirtyFiles };
}

export async function safeUpdate({
  install = true,
  timeoutMs = 120000,
  source = UPDATE_SOURCE.get(),
  resetScripts = process.env.API_PLATFORM_UPDATE_RESET_SCRIPTS === '1',
} = {}) {
  assertAllowedUpdateRepo(UPDATE_REPO);
  assertAllowedUpdateSource(source);
  const log = [];
  const push = (line) => { log.push(line); return line; };
  let info = gitInfo();
  if (!info.repo || !info.available) return { ok: false, message: '当前目录不是 git 仓库或状态异常', log };
  const prepared = prepareCleanWorktree({ resetScripts, log });
  info = prepared.info;
  if (!prepared.ok) {
    return {
      ok: false,
      message: `检测到本地已修改的文件（${prepared.dirtyFiles.slice(0, 6).join('、')}${prepared.dirtyFiles.length > 6 ? ' 等' : ''}），为防止覆盖已中止更新；若为服务器运维脚本差异，可先备份后执行 apikzt update --reset-scripts`,
      dirtyFiles: prepared.dirtyFiles,
      log,
    };
  }
  const trackedData = run('git', ['ls-files', 'data/'], { timeout: 8000 });
  if (trackedData.ok && trackedData.stdout) {
    return {
      ok: false,
      message: '检测到 data/ 目录被 git 跟踪，为防止覆盖数据已中止更新',
      log,
    };
  }
  const backup = backupData();
  push(`已备份 ${backup.files} 个文件到 ${backup.dir}`);
  const dataBefore = ['data/secret.json', 'data/db.json', '.env'].filter((r) => fs.existsSync(path.join(ROOT, r)));
  const branch = info.branch && info.branch !== 'HEAD' ? info.branch : 'main';
  const before = info.commit;
  const release = await fetchLatestRelease({ source, timeoutMs: 8000 });
  push(release.hasRelease ? `检测到发布包 ${release.tag}（${release.assets.length} 个附件），仍采用安全的 Git 源码快进更新` : '仓库无发布包（Release），使用 Git 源码更新模式');
  const fetched = fetchWithSource(branch, source, timeoutMs, log);
  if (fetched.error) return { ok: false, message: '拉取远程代码失败（请检查网络或切换下载源）', detail: fetched.error, log, backup: backup.dir };
  push(`已获取远程分支 ${branch}（下载源：${source}）`);
  const merge = run('git', ['merge', '--ff-only', fetched.ref], { timeout: timeoutMs });
  if (!merge.ok) {
    // 非快进（例如本地有额外提交）不做任何强制覆盖
    return { ok: false, message: '无法快进更新（本地分支与远程分叉），已保留当前文件未改动', detail: merge.stderr || merge.stdout, log, backup: backup.dir };
  }
  // Linux 适配：避免 Windows 提交带来的可执行位差异，并确保脚本可执行
  if (!IS_WIN) {
    run('git', ['config', 'core.filemode', 'false'], { timeout: 8000 });
    for (const sh of ['install.sh', 'onekey.sh', 'scripts/install-ubuntu22.sh']) {
      try { if (fs.existsSync(path.join(ROOT, sh))) fs.chmodSync(path.join(ROOT, sh), 0o755); } catch { /* ignore */ }
    }
  }
  if (!IS_WIN && typeof process.getuid === 'function' && process.getuid() === 0
      && fs.existsSync(path.join(ROOT, 'scripts', 'register-cli.sh'))) {
    const reg = run('bash', ['scripts/register-cli.sh', ROOT], { timeout: 10000 });
    push(reg.ok ? '已刷新系统命令 apikzt' : 'apikzt 刷新失败（可手动执行 sudo bash scripts/register-cli.sh）');
  }
  const missing = dataBefore.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
  if (missing.length) {
    return { ok: false, message: `更新后数据文件缺失：${missing.join('、')}，请从备份 ${backup.dir} 恢复`, log, backup: backup.dir };
  }
  push('已确认 data/ 与 .env 未被覆盖');
  const after = run('git', ['rev-parse', '--short', 'HEAD'], { timeout: 8000 });
  const newCommit = after.ok ? after.stdout : before;
  const updated = newCommit !== before;
  push(updated ? `代码已更新：${before} → ${newCommit}` : `当前已是最新版本（${before}）`);

  const changed = run('git', ['diff', '--name-only', `${before}`, 'HEAD'], { timeout: 8000 });
  const changedFiles = changed.ok ? changed.stdout.split('\n').filter(Boolean) : [];
  const depsChanged = changedFiles.some((f) => f === 'package.json' || f === 'package-lock.json');
  if (install && (depsChanged || updated)) {
    push('检查 / 安装依赖...');
    let r = run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { timeout: 180000 });
    if (!r.ok) {
      push('默认源失败，尝试 npmmirror 镜像...');
      r = run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--registry=https://registry.npmmirror.com'], { timeout: 180000 });
    }
    if (r.ok) push('依赖已就绪');
    else push('依赖安装失败（请手动执行 npm install --omit=dev）');
  }
  return { ok: true, updated, from: before, to: newCommit, changedFiles, depsChanged, source, release, log, backup: backup.dir };
}
