/** Redis 统一配置（OTP_REDIS_ENABLED 为总开关：验证码、缓存、限流、会话、任务队列、排行榜共用） */
import { parseRedisUrl } from './redis-mini.mjs';

export function envBool(name, fallback = false) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(v).trim());
}

export function redisConfig() {
  const enabled = envBool('OTP_REDIS_ENABLED', false);
  const urlRaw = (process.env.REDIS_URL || '').trim();
  const urlCfg = parseRedisUrl(urlRaw);
  // REDIS_URL 为完整连接串时优先于拆分的 REDIS_HOST/PORT 等字段（避免模板默认值干扰）
  const host = (urlCfg?.host || process.env.REDIS_HOST || '127.0.0.1').trim();
  const port = Number(urlCfg?.port || process.env.REDIS_PORT || 6379);
  const username = urlCfg?.username || process.env.REDIS_USERNAME || '';
  const password = urlCfg?.password || process.env.REDIS_PASSWORD || '';
  const db = Number(urlCfg?.db ?? process.env.REDIS_DB ?? 0);
  const useTls = Boolean(urlCfg?.tls) || envBool('REDIS_TLS', false);
  const prefix = (urlCfg?.keyPrefix || process.env.REDIS_KEY_PREFIX || 'parseflow:otp:').trim();
  const timeoutMs = Math.max(500, Number(process.env.REDIS_TIMEOUT_MS) || 2500);
  return {
    enabled,
    host, port, username, password, db, tls: useTls,
    keyPrefix: prefix.endsWith(':') ? prefix : prefix + ':',
    timeoutMs,
    displayUrl: `${useTls ? 'rediss' : 'redis'}://${host}:${port}/${db}`,
  };
}
