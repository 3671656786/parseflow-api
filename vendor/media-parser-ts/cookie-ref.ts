/** TikTok CDN Cookie 的进程内一次性引用（脱离 kakake 的独立实现） */
import { randomUUID } from 'node:crypto';

const COOKIE_TTL_MS = 10 * 60 * 1000;
const COOKIE_MAX_ENTRIES = 200;
const cookieRefs = new Map<string, { cookie: string; expire: number }>();

export function createCookieRef(cookie: string): string {
  const value = String(cookie || '').trim();
  if (!value) return '';
  const now = Date.now();
  for (const [k, v] of cookieRefs) {
    if (v.expire <= now) cookieRefs.delete(k);
  }
  while (cookieRefs.size >= COOKIE_MAX_ENTRIES) {
    const oldest = cookieRefs.keys().next().value;
    if (oldest == null) break;
    cookieRefs.delete(oldest);
  }
  const ref = randomUUID();
  cookieRefs.set(ref, { cookie: value, expire: now + COOKIE_TTL_MS });
  return ref;
}

export function resolveCookieRef(ref: string | null | undefined): string {
  const key = String(ref || '').trim();
  const hit = cookieRefs.get(key);
  if (!hit) return '';
  if (hit.expire <= Date.now()) {
    cookieRefs.delete(key);
    return '';
  }
  return hit.cookie;
}
