import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 轻量 .env 加载（不覆盖已存在的环境变量）
(() => {
  try {
    const text = fs.readFileSync(path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith('#')) continue;
      const i = s.indexOf('=');
      if (i <= 0) continue;
      const k = s.slice(0, i).trim();
      const v = s.slice(i + 1).trim();
      if (k && !(k in process.env)) process.env[k] = v;
    }
  } catch { /* .env 可选 */ }
})();

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.API_PLATFORM_DATA_DIR
  ? path.resolve(process.env.API_PLATFORM_DATA_DIR)
  : path.join(ROOT, 'data');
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
