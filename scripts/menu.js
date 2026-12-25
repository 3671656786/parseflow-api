/** ParseFlow 一键运维菜单（Windows / Linux 通用，Node.js 20+ 彩色终端 UI） */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const C = useColor
  ? {
      cyan: '\x1b[36m', green: '\x1b[32m', yellow: '\x1b[33m', red: '\x1b[31m',
      dim: '\x1b[2m', bold: '\x1b[1m', gray: '\x1b[90m', rst: '\x1b[0m',
    }
  : Object.fromEntries(['cyan', 'green', 'yellow', 'red', 'dim', 'bold', 'gray', 'rst'].map((k) => [k, '']));

function readPort() {
  if (process.env.API_PLATFORM_PORT) return Number(process.env.API_PLATFORM_PORT) || 8790;
  try {
    const env = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    const m = /^\s*API_PLATFORM_PORT\s*=\s*(\d+)/m.exec(env);
    if (m) return Number(m[1]) || 8790;
  } catch { /* .env 可选 */ }
  return 8790;
}

async function serviceState() {
  const port = readPort();
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1200);
    const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: ctrl.signal });
    clearTimeout(t);
    return r.ok ? 'up' : 'down';
  } catch { return 'down'; }
}

function pm2State() {
  try {
    const isWin = process.platform === 'win32';
    const r = spawnSync(isWin ? 'pm2 jlist' : 'pm2', isWin ? [] : ['jlist'], {
      cwd: ROOT, encoding: 'utf8', timeout: 4000, windowsHide: true,
      shell: isWin,
    });
    if (r.status !== 0) return '';
    const out = String(r.stdout || '');
    const a = out.indexOf('[');
    const b = out.lastIndexOf(']');
    if (a < 0 || b <= a) return '';
    const list = JSON.parse(out.slice(a, b + 1));
    const app = (Array.isArray(list) ? list : []).find((x) => x && (x.name === 'parseflow-api' || x.pm2_env?.name === 'parseflow-api'));
    if (!app?.pm2_env) return '';
    return `${app.pm2_env.status}${app.pid ? ` · PID ${app.pid}` : ''} · 重启 ${Number(app.pm2_env.restart_time) || 0} 次`;
  } catch { return ''; }
}

function header(state, pm2) {
  const dot = state === 'up' ? `${C.green}● 运行中${C.rst}` : `${C.red}● 已停止${C.rst}`;
  console.log('');
  console.log(`  ${C.cyan}┌────────────────────────────────────────────────┐${C.rst}`);
  console.log(`    ${C.bold}ParseFlow · 析流${C.rst} ${C.dim}·${C.rst} ${C.bold}一键运维${C.rst}`);
  console.log(`    ${C.gray}v${pkg.version}${C.rst}    ${dot}`);
  console.log(`    ${C.gray}PM2：${pm2 ? `${C.green}${pm2}${C.rst}${C.gray}` : '未托管（可选，安装 pm2 后可用第 10 项接入）'}${C.rst}`);
  console.log(`  ${C.cyan}└────────────────────────────────────────────────┘${C.rst}`);
}
function group(t) { console.log(`  ${C.dim}── ${t} ${'─'.repeat(Math.max(2, 34 - t.length))}${C.rst}`); }
function item(n, text, desc = '') {
  console.log(desc
    ? `   ${C.yellow}${String(n).padStart(2)}${C.rst})  ${text}  ${C.dim}— ${desc}${C.rst}`
    : `   ${C.yellow}${String(n).padStart(2)}${C.rst})  ${text}`);
}

const state = await serviceState();
const pm2 = pm2State();
const port = readPort();
console.clear?.();
header(state, pm2);
console.log('');
group('服务控制');
item(1, '启动服务', '自动检查 / 安装依赖');
item(2, '停止服务');
item(3, '重启服务');
item(4, '查看状态', '含版本与健康检查');
item(10, 'PM2 启动 / 重启', '服务器部署推荐 · 需已安装 pm2');
console.log('');
group('依赖与数据');
item(5, '检查 / 安装依赖');
item(6, '备份数据', '密钥与数据库快照');
item(7, '恢复数据', '从最近备份');
console.log('');
group('代码运维');
item(8, '在线更新', '仅允许白名单源，不动数据');
item(9, '查看日志');
item(11, '下载源测速 / 选择', '白名单：auto / github / githubapi / ghproxy');
console.log('');
group('退出');
item(0, '退出');
console.log('');
console.log(`  ${C.dim}控制台 http://127.0.0.1:${port} ｜ /api/v1/media/parse ｜ Linux 可用 apikzt 命令${C.rst}`);
console.log(`  ${C.dim}PM2：pm2 start ecosystem.config.cjs ｜ node scripts/control.js start-pm2${C.rst}`);
console.log('');
process.stdout.write(`  ${C.cyan}➜${C.rst} ${C.bold}请选择${C.rst} ${C.dim}[0-11]${C.rst}: `);
