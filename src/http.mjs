/** HTTP 公共工具：统一信封、CORS、请求体解析 */
import { randomUUID } from 'node:crypto';
import { config } from './config.mjs';

export function requestId() {
  return randomUUID();
}

export function corsHeaders(req) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const allow = config.corsOrigins.includes('*') ? '*' : (config.corsOrigins.includes(origin) ? origin : '');
  return {
    'Access-Control-Allow-Origin': allow || 'none',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-Request-Id',
    'Access-Control-Expose-Headers': 'X-Request-Id, X-RateLimit-Limit, X-RateLimit-Remaining',
    'Vary': 'Origin',
  };
}

export function sendJson(res, status, data, extra = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  });
  res.end(body);
}

export function okEnvelope({ data, api, version = '1.0', elapsedMs, rateLimit, rid, message = 'ok', creditsCost, creditsRemaining, pricing }) {
  return {
    code: 0,
    message,
    requestId: rid,
    data,
    meta: {
      api,
      version,
      elapsedMs,
      ...(rateLimit ? { rateLimit: { limit: rateLimit.limit, remaining: rateLimit.remaining } } : {}),
      ...(creditsCost !== undefined ? { creditsCost } : {}),
      ...(creditsRemaining !== undefined ? { creditsRemaining } : {}),
      ...(pricing ? {
        cached: pricing.cached,
        originalCost: pricing.originalCost,
        listedCost: pricing.listedCost,
        discount: pricing.discount,
        discountSource: pricing.discountSource,
        groupId: pricing.groupId,
        groupName: pricing.groupName,
        pricing,
      } : {}),
    },
  };
}

export function errEnvelope({ code, message, rid, data = null, meta = {} }) {
  return { code, message, requestId: rid, data, meta };
}

export function readTextBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(Object.assign(new Error('请求体必须是 JSON 对象'), { status: 400 }));
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

export function normalizeIp(raw) {
  let ip = String(raw || '').trim().replace(/^"|"$/g, '');
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') return '127.0.0.1';
  return ip;
}

function ipv4ToInt(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

/** 支持精确 IP 与 IPv4 CIDR（如 127.0.0.1,10.0.0.0/8,172.17.0.0/16） */
export function ipMatches(ip, cidr) {
  const target = normalizeIp(ip);
  const rule = normalizeIp(cidr);
  if (!target || !rule) return false;
  if (!rule.includes('/')) return target === rule;
  const [base, bitsRaw] = rule.split('/');
  const bits = Number(bitsRaw);
  const a = ipv4ToInt(target);
  const b = ipv4ToInt(base);
  if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return target === base;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

/**
 * 识别 Nginx 反代后的真实客户端 IP。
 * 只有 TCP 直连对端命中可信代理列表时才读取 X-Real-IP / X-Forwarded-For，
 * 防止外部伪造请求头绕过限流与 IP 黑名单；未配置可信代理时一律忽略代理头。
 */
export function resolveClientIp(req, trustedProxies = []) {
  const peer = normalizeIp(req.socket?.remoteAddress) || 'unknown';
  const trusted = (Array.isArray(trustedProxies) ? trustedProxies : []).map(normalizeIp).filter(Boolean);
  if (!trusted.length || !trusted.some((rule) => ipMatches(peer, rule))) return peer;

  const realIp = normalizeIp(req.headers['x-real-ip']);
  if (realIp) return realIp;

  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    // 从右往左跳过所有可信代理，取第一个不可信地址作为客户端 IP
    const chain = xff.split(',').map(normalizeIp).filter(Boolean);
    for (let i = chain.length - 1; i >= 0; i--) {
      if (!trusted.some((rule) => ipMatches(chain[i], rule))) return chain[i];
    }
    return chain[0] || peer;
  }
  return peer;
}

export function clientIp(req) {
  return resolveClientIp(req, config.trustedProxies);
}

export function baseUrlOf(req) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const host = req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${config.port}`;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  return `${proto}://${host}`;
}
