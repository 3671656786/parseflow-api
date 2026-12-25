import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
export const VERSION = '1.0.0';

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
