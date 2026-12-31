/** 安全与审计：TOTP 2FA、登录/操作审计、风险 IP 自动封禁 */
import { createHmac, randomBytes } from 'node:crypto';
import { db, saveDb, markDirty, appendLog, getSettings, updateSettings, isIpBanned, addTempIpBan } from './store.mjs';
import { archiveAudit } from './sqlite.mjs';

const AUDIT_MAX = 1000;

export function audit(entry) {
  const d = db();
  if (!d.audit) d.audit = [];
  const rec = { id: randomBytes(6).toString('hex'), at: Date.now(), ...entry };
  d.audit.unshift(rec);
  if (d.audit.length > AUDIT_MAX) d.audit.length = AUDIT_MAX;
  markDirty('audit');
  saveDb();
  void archiveAudit(rec); // SQLite 旁路归档完整审计历史
}

export function listAudit(limit = 100) {
  return (db().audit || []).slice(0, Math.min(500, Math.max(1, limit)));
}

/* ───────────── TOTP (RFC 6238, HMAC-SHA1) ───────────── */

function base32Encode(buf) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0, out = [];
  for (const c of String(str || '').toUpperCase().replace(/=+$/, '')) {
    const i = alphabet.indexOf(c);
    if (i < 0) continue;
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret() {
  return base32Encode(randomBytes(20));
}

export function totpUri(secret, username) {
  return `otpauth://totp/ParseFlow:${encodeURIComponent(username)}?secret=${secret}&issuer=ParseFlow&algorithm=SHA1&digits=6&period=30`;
}

export function verifyTotp(secret, code, window = 1) {
  const input = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(input)) return false;
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 30000);
  for (let delta = -window; delta <= window; delta++) {
    const buf = Buffer.alloc(8);
    buf.writeBigUInt64BE(BigInt(counter + delta));
    const hmac = createHmac('sha1', key).update(buf).digest();
    const off = hmac[hmac.length - 1] & 0x0f;
    const num = ((hmac[off] & 0x7f) << 24 | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3]) % 1000000;
    if (String(num).padStart(6, '0') === input) return true;
  }
  return false;
}

/* ───────────── 风险 IP 自动封禁 ───────────── */

const failures = new Map();

export function recordFailedLogin(ip) {
  const now = Date.now();
  const rec = failures.get(ip) || { count: 0, startedAt: now };
  if (now - rec.startedAt > 10 * 60_000) { rec.count = 0; rec.startedAt = now; }
  rec.count += 1;
  failures.set(ip, rec);
  const settings = getSettings();
  const threshold = Number(settings.autoBanThreshold) || 10;
  if (rec.count >= threshold && !isIpBanned(ip, settings)) {
    const durationMs = Number(settings.autoBanDurationMs) || 3600_000;
    addTempIpBan(ip, durationMs, `连续登录失败 ${rec.count} 次`);
    appendLog({
      id: randomBytes(6).toString('hex'), at: now, userId: '', username: '', api: 'security.auto-ban',
      method: 'LOGIN', status: 403, ok: false, code: 40300,
      message: `连续登录失败 ${rec.count} 次，自动封禁 IP（${Math.round(durationMs / 60000)} 分钟后自动解除）`,
      elapsedMs: 0, creditsCost: 0, ip,
    });
    audit({ action: 'security.auto-ban', target: ip, result: 'blocked' });
    return true;
  }
  return false;
}

export function clearFailedLogin(ip) {
  failures.delete(ip);
}
