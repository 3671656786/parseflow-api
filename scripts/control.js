/**
 * ParseFlow 运维控制中心（Windows / Linux / macOS 通用，零依赖）
 * 用法：node scripts/control.js <start|start-pm2|stop|restart|status|pm2-status|version|deps|backup|backup-status|backup-test|restore|logs|env|update [--reset-scripts]|sources [auto|github|githubapi|ghproxy]>
 * - 若应用已由 PM2 托管（pm2 start ecosystem.config.cjs），start/stop/restart/update 自动走 PM2
 * - 未使用 PM2 时使用 detached 后台进程 + data/parseflow.pid（双系统一致）
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  restoreBackup, safeUpdate, listBackups, UPDATE_SOURCE, UPDATE_SOURCES,
  pingUpdateSources, assertAllowedUpdateSource, assertAllowedUpdateRepo, UPDATE_REPO,
} from '../src/maintenance.mjs';
import { LOG_DIR } from '../src/config.mjs';
import { dataPath, ensureDataLayout } from '../src/data-paths.mjs';
import { runAutoBackup, publicBackupConfig, testRemoteBackup } from '../src/remote-backup.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const PID_FILE = dataPath('runtime/parseflow.pid');
ensureDataLayout();
const LOG_FILE = path.join(LOG_DIR, 'parseflow.log');
const ECOSYSTEM = 'ecosystem.config.cjs';
const PM2_APP = 'parseflow-api';
const IS_WIN = process.platform === 'win32';
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

const ok = (m) => console.log(`  \x1b[32m[OK]\x1b[0m ${m}`);
const warn = (m) => console.log(`  \x1b[33m[WARN]\x1b[0m ${m}`);
const fail = (m) => { console.error(`  \x1b[31m[FAIL]\x1b[0m ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`  \x1b[36m[INFO]\x1b[0m ${m}`);

// 引入 src/config.mjs 时已自动确保 .env 存在（无则按 .env.example 生成）

function readPort() {
  if (process.env.API_PLATFORM_PORT) return Number(process.env.API_PLATFORM_PORT) || 8790;
  // 优先从 .env 读取；无 .env 时默认 8790
  try {
    const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    const m = /^\s*API_PLATFORM_PORT\s*=\s*(\d+)/m.exec(env);
    if (m) return Number(m[1]) || 8790;
  } catch { /* .env 可选 */ }
  return 8790;
}
const PORT = readPort();
const BASE = `http://127.0.0.1:${PORT}`;

/** Windows 下 shell=true 时合并命令字符串，避免 Node DEP0190 弃用警告 */
function spawnCmd(cmd, args = [], opts = {}) {
  const useShell = Boolean(opts.shell);
  return useShell && args.length
    ? spawnSync([cmd, ...args].join(' '), [], { ...opts, windowsHide: true })
    : spawnSync(cmd, args, { ...opts, windowsHide: true });
}

function runCapture(cmd, args, { timeout = 8000 } = {}) {
  const r = spawnCmd(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout,
    env: process.env,
    shell: IS_WIN && (cmd === 'pm2' || cmd === 'npm'),
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
}

function readPid() {
  try {
    const n = Number(fs.readFileSync(PID_FILE, 'utf8').trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  } catch { return null; }
}
function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
async function health() {
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 1500);
    const r = await fetch(`${BASE}/health`, { signal: c.signal });
    clearTimeout(t);
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

/* ───────────── PM2 集成（可选，服务器部署推荐） ───────────── */

function pm2Available() {
  return runCapture('pm2', ['--version'], { timeout: 5000 }).status === 0;
}

function parsePm2List(stdout) {
  const s = String(stdout || '');
  const a = s.indexOf('[');
  const b = s.lastIndexOf(']');
  if (a < 0 || b <= a) return [];
  try {
    const v = JSON.parse(s.slice(a, b + 1));
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

let pm2Cache = { at: 0, info: null };
function clearPm2Cache() { pm2Cache = { at: 0, info: null }; }

/** 读取 PM2 中本应用状态；未托管返回 null（短时缓存，状态变更后清除） */
function pm2AppInfo() {
  if (Date.now() - pm2Cache.at < 1500) return pm2Cache.info;
  let info = null;
  if (pm2Available()) {
    const r = runCapture('pm2', ['jlist'], { timeout: 6000 });
    if (r.status === 0) {
      const app = parsePm2List(r.stdout).find((a) => a && (a.name === PM2_APP || a.pm2_env?.name === PM2_APP));
      if (app?.pm2_env) {
        const startedAt = Number(app.pm2_env.pm_uptime) || 0;
        info = {
          status: app.pm2_env.status || 'unknown',
          pid: app.pid || 0,
          restarts: Number(app.pm2_env.restart_time) || 0,
          uptimeMs: startedAt && app.pm2_env.status === 'online' ? Math.max(0, Date.now() - startedAt) : 0,
          cwd: app.pm2_env.pm_cwd || '',
          script: app.pm2_env.pm_exec_path || '',
        };
      }
    }
  }
  pm2Cache = { at: Date.now(), info };
  return info;
}

function pm2Summary() {
  const app = pm2AppInfo();
  if (!app) return '';
  const parts = [app.status];
  if (app.pid) parts.push(`PID ${app.pid}`);
  parts.push(`重启 ${app.restarts} 次`);
  return parts.join(' · ');
}

function pm2StartApp() {
  if (!pm2Available()) {
    warn(`未检测到 PM2，请先安装：npm install -g pm2`);
    return false;
  }
  const app = pm2AppInfo();
  const r = app
    ? runCapture('pm2', ['restart', PM2_APP, '--update-env'], { timeout: 20000 })
    : runCapture('pm2', ['start', ECOSYSTEM], { timeout: 30000 });
  if (r.status !== 0) {
    const msg = (r.stderr || r.stdout || r.error?.message || '').trim().split('\n').slice(-3).join(' | ');
    warn(`PM2 启动失败${msg ? '：' + msg : ''}`);
    return false;
  }
  runCapture('pm2', ['save'], { timeout: 8000 });
  clearPm2Cache();
  return true;
}

function checkNode() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    fail(`Node.js 版本过低（当前 ${process.version}，需要 >= 20）`);
    return false;
  }
  ok(`Node.js ${process.version}`);
  return true;
}

function installDeps() {
  if (!checkNode()) return false;
  const r = spawnCmd('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit', shell: IS_WIN });
  if (r.status !== 0) {
    warn('默认源安装失败，尝试 npmmirror 镜像...');
    const r2 = spawnCmd('npm', ['install', '--omit=dev', '--registry=https://registry.npmmirror.com'], {
      cwd: ROOT, stdio: 'inherit', shell: IS_WIN,
    });
    if (r2.status !== 0) { fail('依赖安装失败，请检查网络'); return false; }
  }
  ok('依赖安装/检查完成');
  return true;
}

async function waitHealth(times = 30) {
  for (let i = 0; i < times; i++) {
    const r = await health();
    if (r) return r;
    await new Promise((res) => setTimeout(res, 200));
  }
  return null;
}

async function startPm2() {
  if (!installDeps()) return;
  const app = pm2AppInfo();
  if (killPortConflict({ keepPid: app?.pid || 0 })) info('已清理占用端口的残留进程');
  if (!pm2StartApp()) return;
  const r = await waitHealth(40);
  if (r) {
    const app = pm2AppInfo();
    ok(`ParseFlow v${r.version} 已由 PM2 托管运行${app?.pid ? `（PID ${app.pid}）` : ''}`);
    console.log(`  控制台：${BASE}`);
    console.log(`  接口：${BASE}/api/v1/media/parse`);
    info('执行 pm2 save 已保存进程列表；服务器重启后自动恢复请执行 pm2 startup');
  } else {
    fail('PM2 已启动但健康检查未通过，请查看：pm2 logs parseflow-api');
  }
}

async function start(usePm2 = false) {
  const h = await health();
  if (h) { ok(`服务已在运行（v${h.version}，端口 ${PORT}）`); return; }
  const stale = readPid();
  if (stale && pidAlive(stale)) { warn(`进程 ${stale} 存在但健康检查未通过，请先 stop`); }
  // 已被 PM2 托管（含 stopped）或显式要求时，统一走 PM2，避免双开抢端口
  const pm2App = pm2AppInfo();
  if (usePm2 || pm2App) return startPm2();
  if (killPortConflict()) info('已清理占用端口的残留进程');
  if (!installDeps()) return;
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const out = fs.openSync(LOG_FILE, 'a');
  const child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', out, out],
    env: process.env,
    windowsHide: true,
  });
  child.unref();
  fs.closeSync(out);
  fs.writeFileSync(PID_FILE, String(child.pid));
  const r = await waitHealth(30);
  if (r) {
    ok(`ParseFlow v${r.version} 已启动（PID ${child.pid}）`);
    console.log(`  控制台：${BASE}`);
    console.log(`  接口：${BASE}/api/v1/media/parse`);
    return;
  }
  fail(`启动超时，请查看日志：${LOG_FILE}`);
}

/** PID 文件缺失时，按监听端口反查进程（systemd / nohup / 外部托管场景） */
function findPidByPort(port) {
  if (IS_WIN) {
    const r = spawnCmd('netstat', ['-ano'], { encoding: 'utf8', timeout: 5000 });
    if (r.status !== 0) return null;
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      const m = /^\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)/i.exec(line);
      if (m && Number(m[1]) === Number(port)) return Number(m[2]) || null;
    }
    return null;
  }
  const ss = spawnCmd('ss', ['-ltnp'], { encoding: 'utf8', timeout: 5000 });
  if (ss.status === 0) {
    for (const line of String(ss.stdout || '').split(/\r?\n/)) {
      if (!line.includes(':' + port + ' ')) continue;
      const m = /pid=(\d+)/.exec(line);
      if (m) return Number(m[1]);
    }
  }
  const fuser = spawnCmd('fuser', ['-n', 'tcp', String(port)], { encoding: 'utf8', timeout: 5000 });
  if (fuser.status === 0) {
    const m = /(\d+)/.exec(String(fuser.stdout || fuser.stderr || ''));
    if (m) return Number(m[1]);
  }
  const lsof = spawnCmd('lsof', ['-nP', '-ti', `TCP:${port}`], { encoding: 'utf8', timeout: 5000 });
  if (lsof.status === 0) {
    const m = /(\d+)/.exec(String(lsof.stdout || ''));
    if (m) return Number(m[1]);
  }
  return null;
}

/** 清理占用 PORT 的残留进程（systemd / detached / 非 PM2 旧实例），避免启动新进程 EADDRINUSE */
function killPortConflict({ keepPid = 0 } = {}) {
  if (!IS_WIN && spawnCmd('systemctl', ['is-active', '--quiet', 'parseflow'], { timeout: 3000 }).status === 0) {
    spawnCmd('systemctl', ['stop', 'parseflow'], { timeout: 10000 });
  }
  const portPid = findPidByPort(PORT);
  if (!portPid || portPid === keepPid) return false;
  const r = IS_WIN
    ? spawnCmd('taskkill', ['/PID', String(portPid), '/T', '/F'], { timeout: 10000 })
    : spawnCmd('kill', [String(portPid)], { timeout: 8000 });
  if (r.status !== 0 && !IS_WIN && pidAlive(portPid)) {
    spawnCmd('kill', ['-9', String(portPid)], { timeout: 8000 });
  }
  fs.rmSync(PID_FILE, { force: true });
  return true;
}

async function stop() {
  if (pm2AppInfo()) {
    const r = runCapture('pm2', ['stop', PM2_APP], { timeout: 15000 });
    clearPm2Cache();
    if (r.status === 0) {
      ok('已通过 PM2 停止服务');
      if (killPortConflict()) info('已清理占用端口的残留进程');
      fs.rmSync(PID_FILE, { force: true });
      return;
    }
    warn('PM2 停止失败，尝试按 PID 停止...');
  }
  if (!IS_WIN && spawnCmd('systemctl', ['is-active', '--quiet', 'parseflow'], { timeout: 3000 }).status === 0) {
    const r = spawnCmd('systemctl', ['stop', 'parseflow'], { timeout: 10000 });
    if (r.status === 0) {
      ok('已通过 systemd 停止服务');
      if (killPortConflict()) info('已清理占用端口的残留进程');
      fs.rmSync(PID_FILE, { force: true });
      return;
    }
    warn('systemd 停止失败，尝试按端口/PID 停止...');
  }
  let pid = readPid();
  if (!pid || !pidAlive(pid)) {
    const portPid = findPidByPort(PORT);
    if (portPid) {
      info(`PID 文件缺失或失效，已通过端口 ${PORT} 反查到进程 ${portPid}`);
      pid = portPid;
    }
  }
  if (!pid) { warn('未找到 PID 文件，且端口未检测到监听进程'); return; }
  if (!pidAlive(pid)) { warn(`进程 ${pid} 已不存在`); fs.rmSync(PID_FILE, { force: true }); return; }
  const r = IS_WIN
    ? spawnCmd('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 10000 })
    : spawnCmd('kill', [String(pid)], { timeout: 10000 });
  if (r.status === 0) ok(`已停止进程 ${pid}`);
  else fail(`停止进程 ${pid} 失败`);
  fs.rmSync(PID_FILE, { force: true });
}

async function restart() {
  if (pm2AppInfo()) {
    if (!installDeps()) return;
    // 先停 PM2 自动重启循环，再清理非 PM2 旧进程，避免 pm2 restart 触发 EADDRINUSE 无限重启
    runCapture('pm2', ['stop', PM2_APP], { timeout: 15000 });
    clearPm2Cache();
    if (killPortConflict()) info('已清理占用端口的残留进程');
    const r = runCapture('pm2', ['restart', PM2_APP, '--update-env'], { timeout: 20000 });
    clearPm2Cache();
    if (r.status === 0) {
      runCapture('pm2', ['save'], { timeout: 8000 });
      const h = await waitHealth(40);
      if (h) ok(`已通过 PM2 重启服务（v${h.version}）`);
      else warn('PM2 已重启但健康检查未通过，请查看 pm2 logs parseflow-api');
      return;
    }
    warn('PM2 重启失败，回退为按 PID 重启');
  }
  await stop();
  if (killPortConflict()) info('已清理占用端口的残留进程');
  await new Promise((r) => setTimeout(r, 400));
  await start(false);
}

async function status() {
  const h = await health();
  const pid = readPid();
  const app = pm2AppInfo();
  const pm2Ok = pm2Available();
  console.log('');
  console.log(`  ParseFlow · 析流 v${pkg.version}`);
  console.log(`  ${h ? '\x1b[32m● 运行中\x1b[0m' : '\x1b[31m● 已停止\x1b[0m'}`);
  console.log(`  监听端口：${PORT}`);
  if (app) console.log(`  PM2：${PM2_APP} [${app.status}]${app.pid ? ` PID ${app.pid}` : ''} · 重启 ${app.restarts} 次`);
  else console.log(`  PM2：${pm2Ok ? '未托管（可使用 start-pm2 接入）' : '未安装（可选，npm install -g pm2）'}`);
  console.log(`  PID：${pid && pidAlive(pid) ? pid : (app?.pid || '—')}`);
  if (h) console.log(`  运行时长：${h.uptime}s`);
  console.log(`  控制台：${BASE}`);
  console.log(`  日志：${app ? 'pm2 logs parseflow-api' : LOG_FILE}`);
  console.log('');
}

async function backup() {
  try {
    const r = await runAutoBackup({ manual: true });
    if (!r.ok) { fail(r.message || '备份失败'); return; }
    ok(`已备份 ${r.files} 个文件到 ${r.dir}${r.remote?.uploaded ? `，并同步远端（${r.archive}）` : ''}`);
    if (r.remote?.error) warn(`远端同步失败：${r.remote.error}`);
  } catch (e) {
    fail(`备份失败：${e.message}`);
  }
}

function backupStatus() {
  const b = publicBackupConfig();
  const s = b.state || {};
  console.log(`  自动备份：${b.enabled ? '开启' : '关闭'} · 每天 ${b.time} · 保留 ${b.maxCount} 份 · 远端 ${b.remoteType}`);
  console.log(`  下次执行：${b.nextRunAt}`);
  console.log(`  上次执行：${s.lastRunAt ? new Date(s.lastRunAt).toLocaleString('zh-CN', { hour12: false }) : '—'} · 状态 ${s.lastStatus || '尚未执行'}${s.lastError ? ` · ${s.lastError}` : ''}`);
  console.log(`  本地备份：${listBackups().length} 份${s.lastArchive ? ` · 最近归档 ${s.lastArchive}` : ''}`);
}

async function backupTest() {
  const r = await testRemoteBackup();
  if (r.ok) ok(r.message);
  else fail(r.message);
}

function restore() {
  try {
    const r = restoreBackup(process.argv[3] || '');
    if (!r.ok) { fail(r.message); return; }
    ok(`已从 ${r.name} 恢复 ${r.restored} 个文件（data / .env / config.json），建议执行 restart`);
  } catch (e) {
    fail(`恢复失败：${e.message}`);
  }
}

async function update() {
  if (!fs.existsSync(path.join(ROOT, '.git'))) { fail('当前目录不是 git 仓库'); return; }
  const source = UPDATE_SOURCE.get();
  assertAllowedUpdateSource(source);
  assertAllowedUpdateRepo(UPDATE_REPO);
  info(`安全更新（下载源：${source}，白名单仓库：${UPDATE_REPO}）：先备份数据，再检查本地改动...`);
  const resetScripts = process.argv.includes('--reset-scripts') || process.env.API_PLATFORM_UPDATE_RESET_SCRIPTS === '1';
  const r = await safeUpdate({ install: true, source, resetScripts });
  for (const line of r.log || []) info(line);
  if (!r.ok) {
    fail(r.message);
    if (r.backup) info(`更新前备份位置：${r.backup}`);
    return;
  }
  ok(r.updated ? `代码已更新（${r.from} → ${r.to}）` : '当前已是最新版本');
  if (!r.updated) { ok('无需重启服务'); return; }
  await restart();
}

function logs() {
  const app = pm2AppInfo();
  if (app) {
    const r = spawnCmd('pm2', ['logs', PM2_APP, '--lines', '80', '--nostream'], {
      cwd: ROOT, stdio: 'inherit', shell: IS_WIN,
    });
    if (r.status === 0) return;
  }
  if (!fs.existsSync(LOG_FILE)) { warn('暂无日志文件'); return; }
  const text = fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-120).join('\n');
  console.log(text);
}

async function sources() {
  const arg = (process.argv[3] || '').trim();
  if (arg) {
    try {
      assertAllowedUpdateSource(arg);
      UPDATE_SOURCE.set(arg);
      ok(`已保存下载源：${arg}（仅允许白名单：${UPDATE_SOURCES.map((s) => s.id).join(' / ')}）`);
    } catch (e) {
      fail(e.message);
      return;
    }
  }
  const selected = UPDATE_SOURCE.get();
  info(`当前下载源：${selected}（白名单：${UPDATE_SOURCES.map((s) => s.id).join(' / ')}；仓库白名单：${UPDATE_REPO}）`);
  info('正在自动 ping 各下载源延迟...');
  const r = await pingUpdateSources();
  for (const s of r.sources) {
    const line = `${s.ok ? `${s.latencyMs}ms` : `不可用（${s.error || '超时'}）`} · ${s.label} · ${s.url}`;
    if (s.ok) ok(line); else warn(line);
  }
  if (r.reachable) ok(`推荐下载源：${r.recommended}（自动模式将优先使用）`);
  else fail('所有下载源暂不可达，请检查网络或代理');
}

const cmd = (process.argv[2] || 'status').toLowerCase();
switch (cmd) {
  case 'start': await start(false); break;
  case 'start-pm2': await startPm2(); break;
  case 'pm2': await startPm2(); break;
  case 'pm2-status': {
    const app = pm2AppInfo();
    if (app) console.log(`${app.status}${app.pid ? ` · PID ${app.pid}` : ''} · 重启 ${app.restarts} 次`);
    break;
  }
  case 'stop': await stop(); break;
  case 'restart': await restart(); break;
  case 'status': await status(); break;
  case 'version': console.log(pkg.version); break;
  case 'deps': installDeps(); break;
  case 'backup': await backup(); break;
  case 'backup-status': backupStatus(); break;
  case 'backup-test': await backupTest(); break;
  case 'restore': restore(); break;
  case 'logs': logs(); break;
  case 'env': ok(fs.existsSync(path.join(ROOT, '.env')) ? '.env 已存在，保留原配置' : '已生成 .env'); break;
  case 'update': await update(); break;
  case 'sources': await sources(); break;
  default: fail(`未知命令：${cmd}（start|start-pm2|stop|restart|status|pm2-status|version|deps|backup|backup-status|backup-test|restore|logs|env|update|sources [auto|github|githubapi|ghproxy]）`);
}
