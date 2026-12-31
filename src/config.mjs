import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 无 .env 时自动从 .env.example 生成（不覆盖已有），并写入随机初始管理员密码 */
export function ensureEnvFile() {
  const envPath = path.join(ROOT, '.env');
  if (fs.existsSync(envPath)) return false;
  const example = path.join(ROOT, '.env.example');
  const password = randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 16) || 'ParseFlow2026';
  let text = fs.existsSync(example) ? fs.readFileSync(example, 'utf8') : 'API_PLATFORM_PORT=8790\nAPI_PLATFORM_ADMIN_USERNAME=admin\nAPI_PLATFORM_ADMIN_PASSWORD=\n';
  text = text.replace(/\r\n?/g, '\n');
  if (/^[ \t]*API_PLATFORM_ADMIN_PASSWORD[ \t]*=/m.test(text)) {
    text = text.replace(/^[ \t]*API_PLATFORM_ADMIN_PASSWORD[ \t]*=.*$/m, `API_PLATFORM_ADMIN_PASSWORD=${password}`);
  } else {
    text = text.replace(/\s*$/, '\n') + `API_PLATFORM_ADMIN_PASSWORD=${password}\n`;
  }
  fs.writeFileSync(envPath, text, 'utf8');
  const username = (process.env.API_PLATFORM_ADMIN_USERNAME || '').trim() || 'admin';
  console.log(`[INFO] 未检测到 .env，已自动生成（初始管理员：${username} / ${password}）`);
  return true;
}
ensureEnvFile();

/** 新增可选配置项自动补齐到已有 .env（只追加缺失键，绝不覆盖已有值） */
const AUTO_MERGE_KEYS = new Set([
  'OTP_REDIS_ENABLED', 'REDIS_URL', 'REDIS_HOST', 'REDIS_PORT', 'REDIS_USERNAME',
  'REDIS_PASSWORD', 'REDIS_DB', 'REDIS_TLS', 'REDIS_KEY_PREFIX', 'REDIS_TIMEOUT_MS',
  'UPDATE_SOURCE',
  'BACKUP_ENABLED', 'BACKUP_TIME', 'BACKUP_MAX_COUNT',
  'REMOTE_BACKUP_TYPE', 'REMOTE_BACKUP_DIR', 'REMOTE_BACKUP_URL', 'REMOTE_BACKUP_USER',
  'REMOTE_BACKUP_PASS', 'REMOTE_BACKUP_BUCKET', 'REMOTE_BACKUP_REGION', 'REMOTE_BACKUP_KEY',
  'REMOTE_BACKUP_PORT', 'REMOTE_BACKUP_PREFIX', 'REMOTE_BACKUP_TIMEOUT_MS',
  'SQLITE_ENABLED', 'SQLITE_FILE', 'SQLITE_RETENTION_DAYS',
  'WEBHOOK_RETRY_BASE_MS',
  'AI_SUMMARY_API_URL', 'AI_SUMMARY_API_KEY', 'AI_SUMMARY_MODEL', 'AI_SUMMARY_TIMEOUT_MS',
]);
export function ensureEnvKeys(envPath = path.join(ROOT, '.env'), example = path.join(ROOT, '.env.example')) {
  if (!fs.existsSync(envPath) || !fs.existsSync(example)) return [];
  const current = fs.readFileSync(envPath, 'utf8').replace(/\r\n?/g, '\n');
  const lines = fs.readFileSync(example, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  const missing = [];
  for (const line of lines) {
    const m = /^([A-Z][A-Z0-9_]*)\s*=/.exec(line);
    if (!m || !AUTO_MERGE_KEYS.has(m[1])) continue;
    if (new RegExp(`^[ \\t]*${m[1]}[ \\t]*=`, 'm').test(current)) continue;
    missing.push(line);
  }
  if (missing.length) {
    const addition = `\n# ───────────── 自动补齐的可选配置（默认关闭，按需要修改）─────────────\n${missing.join('\n')}\n`;
    fs.writeFileSync(envPath, current.replace(/\s*$/, '\n') + addition, 'utf8');
    console.log(`[INFO] 已向 .env 补齐 ${missing.length} 项可选配置（默认值，未覆盖原有配置）`);
  }
  return missing;
}
ensureEnvKeys();

/** 运行时重新读取 .env（管理后台修改 SMTP / Redis 后无需重启即可生效） */
const IMMUTABLE_ON_RELOAD = new Set(['API_PLATFORM_PORT', 'API_PLATFORM_HOST', 'API_PLATFORM_DATA_DIR', 'API_PLATFORM_LOG_DIR']);
export function reloadEnvFile(envPath = path.join(ROOT, '.env')) {
  if (!fs.existsSync(envPath)) return { ok: false, message: '.env 不存在', count: 0 };
  ensureEnvKeys();
  const text = fs.readFileSync(envPath, 'utf8').replace(/\r\n?/g, '\n');
  let count = 0;
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s || s.startsWith('#')) continue;
    const eq = s.indexOf('=');
    if (eq <= 0) continue;
    const k = s.slice(0, eq).trim().replace(/^export\s+/, '');
    if (!k || IMMUTABLE_ON_RELOAD.has(k)) continue;
    let v = s.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    process.env[k] = v;
    count += 1;
  }
  return { ok: true, count };
}

// 优先使用 dotenv 解析 .env（支持引号/注释/export），未安装依赖时降级到内置轻量解析
try {
  const dotenv = await import('dotenv');
  dotenv.config({ path: path.join(ROOT, '.env'), override: false });
} catch {
  try {
    const text = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      const i = s.indexOf('=');
      if (i <= 0) continue;
      const k = s.slice(0, i).trim().replace(/^export\s+/, '');
      const v = s.slice(i + 1).trim().replace(/^["']|["']$/g, '');
      if (k && !(k in process.env)) process.env[k] = v;
    }
  } catch { /* .env 可选 */ }
}
export const DATA_DIR = process.env.API_PLATFORM_DATA_DIR
  ? path.resolve(process.env.API_PLATFORM_DATA_DIR)
  : path.join(ROOT, 'data');
// 日志统一放在项目专属 logs/ 目录（可用 API_PLATFORM_LOG_DIR / PM2_LOG_DIR 覆盖）
export const LOG_DIR = (process.env.API_PLATFORM_LOG_DIR || process.env.PM2_LOG_DIR)
  ? path.resolve(process.env.API_PLATFORM_LOG_DIR || process.env.PM2_LOG_DIR)
  : path.join(ROOT, 'logs');
export const VERSION = '1.5.0';

const FILE_CONFIG = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  } catch {
    return {};
  }
})();

function intEnv(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
}

const corsRaw = process.env.API_PLATFORM_CORS_ORIGINS || FILE_CONFIG.corsOrigins || '*';
const corsOrigins = (Array.isArray(corsRaw) ? corsRaw : String(corsRaw).split(','))
  .map((s) => String(s).trim()).filter(Boolean);

const proxyRaw = process.env.API_PLATFORM_TRUSTED_PROXIES ?? FILE_CONFIG.trustedProxies ?? '';
const trustedProxies = (Array.isArray(proxyRaw) ? proxyRaw : String(proxyRaw).split(','))
  .map((s) => String(s).trim()).filter(Boolean);

export const config = {
  host: process.env.API_PLATFORM_HOST || FILE_CONFIG.host || '0.0.0.0',
  // 端口以 .env / 环境变量为准；无 .env 时固定默认 8790（网站与 API 共用同一端口）
  port: intEnv('API_PLATFORM_PORT', 8790),
  adminUsername: (process.env.API_PLATFORM_ADMIN_USERNAME || '').trim() || FILE_CONFIG.adminUsername || 'admin',
  adminPassword: (process.env.API_PLATFORM_ADMIN_PASSWORD || '').trim() || FILE_CONFIG.adminPassword || '',
  defaultRateLimit: intEnv('API_PLATFORM_RATE_LIMIT', FILE_CONFIG.defaultRateLimit || 60),
  corsOrigins,
  trustedProxies,
  publicBaseUrl: (process.env.API_PLATFORM_PUBLIC_URL || '').trim().replace(/\/+$/, ''),
};

export function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function ensureLogDir() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}
