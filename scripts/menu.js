/** ParseFlow 一键运维菜单（Windows / Linux 通用，Node.js 20+ 彩色终端 UI） */
import fs from 'node:fs';
import path from 'node:path';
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

function header(state) {
  const dot = state === 'up' ? `${C.green}● 运行中${C.rst}` : `${C.red}● 已停止${C.rst}`;
  console.log('');
  console.log(`  ${C.cyan}┌────────────────────────────────────────────────┐${C.rst}`);
  console.log(`    ${C.bold}ParseFlow · 析流${C.rst} ${C.dim}·${C.rst} ${C.bold}一键运维${C.rst}`);
  console.log(`    ${C.gray}v${pkg.version}${C.rst}    ${dot}`);
  console.log(`  ${C.cyan}└────────────────────────────────────────────────┘${C.rst}`);
}
function group(t) { console.log(`  ${C.dim}── ${t} ${'─'.repeat(Math.max(2, 34 - t.length))}${C.rst}`); }
function item(n, text, desc = '') {
  console.log(desc
    ? `   ${C.yellow}${String(n).padStart(2)}${C.rst})  ${text}  ${C.dim}— ${desc}${C.rst}`
    : `   ${C.yellow}${String(n).padStart(2)}${C.rst})  ${text}`);
}

const state = await serviceState();
const port = readPort();
console.clear?.();
header(state);
console.log('');
group('服务控制');
item(1, '启动服务', '自动检查 / 安装依赖');
item(2, '停止服务');
item(3, '重启服务');
item(4, '查看状态', '含版本与健康检查');
console.log('');
group('依赖与数据');
item(5, '检查 / 安装依赖');
item(6, '备份数据', '密钥与数据库快照');
item(7, '恢复数据', '从最近备份');
console.log('');
group('代码运维');
item(8, '在线更新', '从 GitHub 拉取，保留数据');
item(9, '查看日志');
console.log('');
group('退出');
item(0, '退出');
console.log('');
console.log(`  ${C.dim}控制台 http://127.0.0.1:${port} ｜ /api/v1/media/parse ｜ Linux 可用 apikzt 命令${C.rst}`);
console.log('');
process.stdout.write(`  ${C.cyan}➜${C.rst} ${C.bold}请选择${C.rst} ${C.dim}[0-9]${C.rst}: `);
