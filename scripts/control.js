/**
 * ParseFlow 运维控制中心（Windows / Linux 通用，零依赖）
 * 用法：node scripts/control.js <start|stop|restart|status|version|deps|backup|restore|logs|update>
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const PID_FILE = path.join(DATA, 'parseflow.pid');
const LOG_FILE = path.join(DATA, 'parseflow.log');
const BACKUP_DIR = path.join(DATA, 'backup');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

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

const ok = (m) => console.log(`  \x1b[32m[OK]\x1b[0m ${m}`);
const warn = (m) => console.log(`  \x1b[33m[WARN]\x1b[0m ${m}`);
const fail = (m) => { console.error(`  \x1b[31m[FAIL]\x1b[0m ${m}`); process.exitCode = 1; };
const info = (m) => console.log(`  \x1b[36m[INFO]\x1b[0m ${m}`);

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
  const r = spawnSync('npm', ['install', '--omit=dev'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    warn('默认源安装失败，尝试 npmmirror 镜像...');
    const r2 = spawnSync('npm', ['install', '--omit=dev', '--registry=https://registry.npmmirror.com'], {
      cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32',
    });
    if (r2.status !== 0) { fail('依赖安装失败，请检查网络'); return false; }
  }
  ok('依赖安装/检查完成');
  return true;
}

async function start() {
  const h = await health();
  if (h) { ok(`服务已在运行（v${h.version}，端口 ${PORT}）`); return; }
  const stale = readPid();
  if (stale && pidAlive(stale)) { warn(`进程 ${stale} 存在但健康检查未通过，请先 stop`); }
  if (!installDeps()) return;
  fs.mkdirSync(DATA, { recursive: true });
  const out = fs.openSync(LOG_FILE, 'a');
  const child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', out, out],
    env: process.env,
  });
  child.unref();
  fs.closeSync(out);
  fs.writeFileSync(PID_FILE, String(child.pid));
  for (let i = 0; i < 30; i++) {
    const r = await health();
    if (r) {
      ok(`ParseFlow v${r.version} 已启动（PID ${child.pid}）`);
      console.log(`  控制台：${BASE}`);
      console.log(`  接口：${BASE}/api/v1/media/parse`);
      return;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  fail(`启动超时，请查看日志：${LOG_FILE}`);
}

async function stop() {
  const pid = readPid();
  if (!pid) { warn('未找到 PID 文件'); return; }
  if (!pidAlive(pid)) { warn(`进程 ${pid} 已不存在`); fs.rmSync(PID_FILE, { force: true }); return; }
  const r = process.platform === 'win32'
    ? spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
    : spawnSync('kill', [String(pid)], { stdio: 'ignore' });
  if (r.status === 0) ok(`已停止进程 ${pid}`);
  else fail(`停止进程 ${pid} 失败`);
  fs.rmSync(PID_FILE, { force: true });
}

async function status() {
  const h = await health();
  const pid = readPid();
  console.log('');
  console.log(`  ParseFlow · 析流 v${pkg.version}`);
  console.log(`  ${h ? '\x1b[32m● 运行中\x1b[0m' : '\x1b[31m● 已停止\x1b[0m'}`);
  console.log(`  监听端口：${PORT}`);
  console.log(`  PID：${pid && pidAlive(pid) ? pid : '—'}`);
  if (h) console.log(`  运行时长：${h.uptime}s`);
  console.log(`  控制台：${BASE}`);
  console.log(`  日志：${LOG_FILE}`);
  console.log('');
}

function backup() {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(BACKUP_DIR, ts);
  fs.mkdirSync(dest, { recursive: true });
  let count = 0;
  for (const name of ['db.json', 'secret.json', 'parseflow.pid']) {
    const src = path.join(DATA, name);
    if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(dest, name)); count++; }
  }
  const env = path.join(ROOT, '.env');
  if (fs.existsSync(env)) { fs.copyFileSync(env, path.join(dest, '.env')); count++; }
  ok(`已备份 ${count} 个文件到 ${dest}`);
}

function restore() {
  if (!fs.existsSync(BACKUP_DIR)) { fail('没有找到备份目录'); return; }
  const dirs = fs.readdirSync(BACKUP_DIR).filter((d) => fs.statSync(path.join(BACKUP_DIR, d)).isDirectory()).sort().reverse();
  const target = process.argv[3] ? path.join(BACKUP_DIR, process.argv[3]) : path.join(BACKUP_DIR, dirs[0] || '');
  if (!fs.existsSync(target)) { fail('备份目录不存在'); return; }
  for (const name of ['db.json', 'secret.json', '.env']) {
    const src = path.join(target, name);
    if (fs.existsSync(src)) fs.copyFileSync(src, name === '.env' ? path.join(ROOT, name) : path.join(DATA, name));
  }
  ok(`已从 ${target} 恢复数据，建议执行 restart`);
}

async function update() {
  if (!fs.existsSync(path.join(ROOT, '.git'))) { fail('当前目录不是 git 仓库'); return; }
  backup();
  info('拉取最新代码（data/ 与 .env 保留）...');
  const r = spawnSync('git', ['pull', '--ff-only'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) { fail('git pull 失败'); return; }
  ok('代码已更新');
  installDeps();
  await stop();
  await start();
}

function logs() {
  if (!fs.existsSync(LOG_FILE)) { warn('暂无日志文件'); return; }
  const text = fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-120).join('\n');
  console.log(text);
}

const cmd = (process.argv[2] || 'status').toLowerCase();
switch (cmd) {
  case 'start': await start(); break;
  case 'stop': await stop(); break;
  case 'restart': await stop(); await start(); break;
  case 'status': await status(); break;
  case 'version': console.log(pkg.version); break;
  case 'deps': installDeps(); break;
  case 'backup': backup(); break;
  case 'restore': restore(); break;
  case 'logs': logs(); break;
  case 'update': await update(); break;
  default: fail(`未知命令：${cmd}（start|stop|restart|status|version|deps|backup|restore|logs|update）`);
}
