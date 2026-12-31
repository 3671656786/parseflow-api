/**
 * 解析结果短链分享：生成短码、有效期控制、公开分享页与直链二维码（离线生成 SVG，不依赖外部服务）。
 * 数据文件：data/core/shares.json
 */
import fs from 'node:fs';
import { randomBytes, scryptSync, timingSafeEqual, createHmac } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getServerSecret } from './store.mjs';

const FILE = dataPath('core/shares.json');
const MAX_SHARES = 4000;
const MAX_PER_USER = 200;
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz';

function empty() { return { shares: {} }; }

function read() {
  try {
    const raw = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    if (!raw || typeof raw !== 'object' || !raw.shares || typeof raw.shares !== 'object') return empty();
    return raw;
  } catch { return empty(); }
}

function write(data) {
  const keys = Object.keys(data.shares);
  if (keys.length > MAX_SHARES) {
    const sorted = keys.map((k) => data.shares[k]).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const drop = sorted.slice(0, sorted.length - MAX_SHARES);
    for (const s of drop) delete data.shares[s.code];
  }
  writeJsonAtomic(resolveWritePath(FILE), data);
}

function newCode(shares) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const bytes = randomBytes(7);
    let code = '';
    for (let i = 0; i < 7; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!shares[code]) return code;
  }
  return 's' + randomBytes(6).toString('hex');
}

function clampText(v, max) {
  return String(v ?? '').trim().slice(0, max);
}

function cleanUrl(v) {
  const s = String(v ?? '').trim();
  return /^https?:\/\//i.test(s) ? s.slice(0, 2000) : '';
}

export function publicShare(s) {
  if (!s) return null;
  const maxViews = Number(s.maxViews) || 0;
  const views = Number(s.views) || 0;
  return {
    code: s.code,
    title: s.title || '',
    platform: s.platform || '',
    platformName: s.platformName || '',
    type: s.type || 'video',
    cover: s.cover || '',
    url: s.url || '',
    audioUrl: s.audioUrl || '',
    images: Array.isArray(s.images) ? s.images : [],
    description: s.description || '',
    note: s.note || '',
    author: s.author || '',
    createdAt: s.createdAt || 0,
    expiresAt: s.expiresAt || 0,
    expired: Boolean(s.expiresAt && s.expiresAt <= Date.now()),
    views,
    maxViews,
    hasPassword: Boolean(s.passwordHash),
    limitReached: Boolean(maxViews > 0 && views >= maxViews),
    path: `/s/${s.code}`,
  };
}

function hashSharePassword(password, salt) {
  return scryptSync(String(password), String(salt), 32).toString('hex');
}

function verifySharePassword(share, password) {
  if (!share?.passwordHash) return true;
  if (!password) return false;
  try {
    const got = Buffer.from(hashSharePassword(password, share.pwSalt || ''), 'hex');
    const want = Buffer.from(String(share.passwordHash), 'hex');
    return got.length === want.length && timingSafeEqual(got, want);
  } catch { return false; }
}

function shareUnlockSig(share) {
  return createHmac('sha256', getServerSecret()).update(`share:${share.code}:${share.passwordHash}`).digest('base64url');
}

/** 分享解锁 Cookie 名称（按分享码隔离） */
export function shareCookieName(code) {
  return `pf_share_${String(code || '').trim()}`;
}

/** 校验解锁 Cookie 是否与当前分享密码匹配（密码修改/删除后自动失效） */
export function verifyShareUnlock(code, token) {
  const key = String(code || '').trim();
  if (!key || !token) return false;
  const hit = read().shares[key];
  if (!hit || !hit.passwordHash) return false;
  const expected = Buffer.from(shareUnlockSig(hit));
  const got = Buffer.from(String(token));
  return got.length === expected.length && timingSafeEqual(got, expected);
}

/** 输入访问密码换取解锁令牌；用于表单提交设置 HttpOnly Cookie */
export function unlockShare(code, password) {
  const key = String(code || '').trim();
  const hit = read().shares[key];
  if (!hit) return { ok: false, message: '分享不存在', notFound: true };
  if (hit.expiresAt && hit.expiresAt <= Date.now()) return { ok: false, message: '分享已过期', expired: true };
  if (hit.passwordHash && !verifySharePassword(hit, password)) {
    return { ok: false, message: '访问密码错误', wrongPassword: true };
  }
  const maxViews = Number(hit.maxViews) || 0;
  if (maxViews > 0 && (Number(hit.views) || 0) >= maxViews) return { ok: false, message: '分享浏览次数已达上限', limitReached: true };
  return { ok: true, token: hit.passwordHash ? shareUnlockSig(hit) : '', code: hit.code };
}

/**
 * 创建分享。data 为解析结果 data 对象；expiresInHours 默认 168（7 天），范围 1..720，0 表示永久。
 * 可选 password 访问密码（最长 64 字，加盐 scrypt 存储）与 maxViews 最大浏览次数（0 表示不限）。
 */
export function createShare({ userId, username = '', data = {}, expiresInHours = 168, note = '', password = '', maxViews = 0 } = {}) {
  if (!userId) return { ok: false, message: '缺少用户信息' };
  const hours = expiresInHours === undefined || expiresInHours === null || expiresInHours === ''
    ? 168 : Number(expiresInHours);
  if (!Number.isFinite(hours) || hours < 0 || hours > 720) {
    return { ok: false, message: '有效期需在 0-720 小时之间（0 表示永久）' };
  }
  const pwd = String(password ?? '');
  if (pwd.length > 64) return { ok: false, message: '访问密码最长 64 个字符' };
  const mv = Number(maxViews ?? 0);
  if (!Number.isFinite(mv) || mv < 0 || mv > 100000) {
    return { ok: false, message: '最大浏览次数需在 0-100000 之间（0 表示不限）' };
  }
  const now = Date.now();
  const d = data && typeof data === 'object' ? data : {};
  const url = cleanUrl(d.videoUrl || (Array.isArray(d.videoList) ? d.videoList[0] : '') || d.audioUrl || (Array.isArray(d.images) ? d.images[0] : ''));
  const data_ = read();
  const mine = Object.values(data_.shares).filter((s) => s.userId === userId);
  if (mine.length >= MAX_PER_USER) {
    // 清理本人已过期分享
    for (const s of mine) if (s.expiresAt && s.expiresAt <= now) delete data_.shares[s.code];
    if (Object.values(data_.shares).filter((s) => s.userId === userId).length >= MAX_PER_USER) {
      return { ok: false, message: `每个账号最多保留 ${MAX_PER_USER} 条分享，请先删除旧分享` };
    }
  }
  const code = newCode(data_.shares);
  const pwSalt = pwd ? randomBytes(8).toString('hex') : '';
  const rec = {
    code,
    userId,
    username: clampText(username, 60),
    title: clampText(d.title || '解析结果分享', 160) || '解析结果分享',
    platform: clampText(d.platform || '', 40),
    platformName: clampText(d.platformName || '', 60),
    type: clampText(d.type || 'video', 20),
    cover: cleanUrl(d.cover || (Array.isArray(d.images) ? d.images[0] : '')),
    url,
    audioUrl: cleanUrl(d.audioUrl || ''),
    images: (Array.isArray(d.images) ? d.images : []).map(cleanUrl).filter(Boolean).slice(0, 9),
    description: clampText(d.description || '', 600),
    author: clampText(d.author || '', 80),
    note: clampText(note, 160),
    createdAt: now,
    expiresAt: hours > 0 ? now + hours * 3600_000 : 0,
    views: 0,
    maxViews: Math.floor(mv),
    pwSalt,
    passwordHash: pwd ? hashSharePassword(pwd, pwSalt) : '',
  };
  data_.shares[code] = rec;
  write(data_);
  return { ok: true, share: publicShare(rec) };
}

/**
 * 读取分享；支持 options.countView 控制是否计一次浏览（默认 true）、options.unlocked 已验证密码、
 * options.password 直接校验访问密码（公开 API 用）。
 */
export function getShare(code, { countView = true, unlocked = false, password = '' } = {}) {
  const key = String(code || '').trim();
  if (!key) return { ok: false, message: '分享不存在', notFound: true };
  const data = read();
  const hit = data.shares[key];
  if (!hit) return { ok: false, message: '分享不存在或已删除', notFound: true };
  if (hit.expiresAt && hit.expiresAt <= Date.now()) return { ok: false, message: '分享已过期', expired: true, code: key };
  if (hit.passwordHash && !unlocked && !verifySharePassword(hit, password)) {
    return { ok: false, message: '该分享需要访问密码', needPassword: true, code: key };
  }
  const maxViews = Number(hit.maxViews) || 0;
  if (maxViews > 0 && (Number(hit.views) || 0) >= maxViews) {
    return { ok: false, message: '分享浏览次数已达上限', limitReached: true, code: key };
  }
  if (countView) {
    hit.views = (Number(hit.views) || 0) + 1;
    data.shares[key] = hit;
    write(data);
  }
  return { ok: true, share: publicShare(hit) };
}

export function listShares(userId, limit = 100) {
  const now = Date.now();
  const list = Object.values(read().shares)
    .filter((s) => s.userId === userId)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, Math.min(200, Math.max(1, Number(limit) || 100)));
  return list.map((s) => ({ ...publicShare(s), expired: Boolean(s.expiresAt && s.expiresAt <= now) }));
}

export function deleteShare(code, userId = null) {
  const data = read();
  const hit = data.shares[String(code || '').trim()];
  if (!hit) return false;
  if (userId && hit.userId !== userId) return false;
  delete data.shares[hit.code];
  write(data);
  return true;
}

export function pruneShares(now = Date.now()) {
  const data = read();
  let n = 0;
  for (const [code, s] of Object.entries(data.shares)) {
    if (s.expiresAt && s.expiresAt <= now) { delete data.shares[code]; n += 1; }
  }
  if (n) write(data);
  return n;
}

/* ───────────── 离线二维码（QR Code Model 2 / 字节模式 / 纠错等级 L / 版本 1-9）───────────── */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11D;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (!a || !b) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsDivisor(degree) {
  const result = new Array(Math.max(0, degree - 1)).fill(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data, divisor) {
  const result = divisor.map(() => 0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMul(coef, factor); });
  }
  return result;
}

// 版本 1-9，纠错等级 L：总码字 / 每块纠错码字 / 分块数（数据码字 = 总码字 - 纠错码字 * 分块数）
const QR_VERSIONS = [
  { total: 26, ecPerBlock: 7, blocks: 1 },
  { total: 44, ecPerBlock: 10, blocks: 1 },
  { total: 70, ecPerBlock: 15, blocks: 1 },
  { total: 100, ecPerBlock: 20, blocks: 1 },
  { total: 134, ecPerBlock: 26, blocks: 1 },
  { total: 172, ecPerBlock: 18, blocks: 2 },
  { total: 196, ecPerBlock: 20, blocks: 2 },
  { total: 242, ecPerBlock: 24, blocks: 2 },
  { total: 292, ecPerBlock: 30, blocks: 2 },
];
const QR_ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];

function qrBuildCodewords(bytes) {
  let version = 0;
  for (let v = 1; v <= 9; v++) {
    const meta = QR_VERSIONS[v - 1];
    const dataCw = meta.total - meta.ecPerBlock * meta.blocks;
    if (4 + 8 + bytes.length * 8 <= dataCw * 8) { version = v; break; }
  }
  if (!version) throw Object.assign(new Error('分享链接过长，无法生成二维码'), { status: 400 });
  const meta = QR_VERSIONS[version - 1];
  const dataCw = meta.total - meta.ecPerBlock * meta.blocks;
  const bits = [];
  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  for (let i = 0; i < 4 && bits.length < dataCw * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const cw = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    cw.push(b);
  }
  for (let pad = 0xEC; cw.length < dataCw; pad ^= 0xEC ^ 0x11) cw.push(pad);

  const blocks = [];
  const blockLen = dataCw / meta.blocks;
  const divisor = rsDivisor(meta.ecPerBlock);
  for (let i = 0; i < meta.blocks; i++) {
    const chunk = cw.slice(i * blockLen, (i + 1) * blockLen);
    blocks.push({ data: chunk, ec: rsRemainder(chunk, divisor) });
  }
  const out = [];
  for (let i = 0; i < blockLen; i++) for (const b of blocks) out.push(b.data[i]);
  for (let i = 0; i < meta.ecPerBlock; i++) for (const b of blocks) out.push(b.ec[i]);
  return { version, codewords: out };
}

function qrMatrix(text) {
  const bytes = Buffer.from(String(text || ''), 'utf8');
  const { version, codewords } = qrBuildCodewords(bytes);
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (row, col, dark, fn = true) => {
    if (row < 0 || col < 0 || row >= size || col >= size) return;
    modules[row][col] = dark ? 1 : 0;
    if (fn) isFunc[row][col] = 1;
  };

  // 定位图形 + 分隔带
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(cy + dy, cx + dx, dist !== 2 && dist !== 4);
      }
    }
  };
  // 定时图形
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);

  // 校正图形
  const align = QR_ALIGN[version - 1];
  const drawAlign = (cx, cy) => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        set(cy + dy, cx + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  };
  for (let i = 0; i < align.length; i++) {
    for (let j = 0; j < align.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      drawAlign(align[i], align[j]);
    }
  }

  // 格式信息占位（先标记功能模块），随后写入真实值
  const drawFormat = (mask) => {
    const data = (0b01 << 3) | mask; // 纠错等级 L = 01
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i) => (bits >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(i));
    set(7, 8, bit(6));
    set(8, 8, bit(7));
    set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, size - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(size - 15 + i, 8, bit(i));
    set(size - 8, 8, 1); // 固定黑块
  };
  drawFormat(0);

  // 版本信息（版本 7 及以上）
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = (bits >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(b, a, dark);
      set(a, b, dark);
    }
  }

  // 数据位放置（右下起 Z 字形）
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const col = right - j;
        const upward = ((right + 1) & 2) === 0;
        const row = upward ? size - 1 - vert : vert;
        if (isFunc[row][col]) continue;
        let dark = 0;
        if (bitIndex < totalBits) {
          dark = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        modules[row][col] = dark;
      }
    }
  }

  // 掩码 0：(row + col) % 2 === 0 时翻转
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!isFunc[r][c] && ((r + c) & 1) === 0) modules[r][c] ^= 1;
    }
  }
  drawFormat(0);
  return { size, modules };
}

/** 将文本编码为二维码 SVG（含 4 模块静区） */
export function qrSvg(text, { pixelSize = 220, margin = 4, dark = '#0f2e24', light = '#ffffff' } = {}) {
  const { size, modules } = qrMatrix(text);
  const total = size + margin * 2;
  const rects = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!modules[r][c]) { c += 1; continue; }
      let start = c;
      while (c < size && modules[r][c]) c += 1;
      rects.push(`M${start + margin} ${r + margin}h${c - start}v1h-${c - start}z`);
    }
  }
  const px = Math.max(80, Math.min(1024, Math.floor(Number(pixelSize) || 220)));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="二维码"><rect width="${total}" height="${total}" fill="${light}"/><path d="${rects.join('')}" fill="${dark}"/></svg>`;
}

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 公开分享页 HTML（服务端渲染，含标题、封面、直链、二维码与有效期提示） */
export function renderSharePage(share, { baseUrl = '', qrSvgText = '', qrTip = '扫码打开直链', notice = '', noticeDesc = '' } = {}) {
  const url = share.url || '';
  const expired = Boolean(share.expiresAt && share.expiresAt <= Date.now());
  const expireText = share.expiresAt ? new Date(share.expiresAt).toLocaleString('zh-CN', { hour12: false }) : '永久有效';
  const coverHtml = share.cover
    ? `<img class="cover" src="${esc(share.cover)}" alt="${esc(share.title)}" loading="lazy" referrerpolicy="no-referrer" />`
    : '';
  const linkHtml = url
    ? `<div class="link-row"><input class="link" readonly value="${esc(url)}" id="directLink" /><button class="btn" type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText(document.getElementById('directLink').value)">复制直链</button><a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener noreferrer">打开直链</a></div>`
    : `<div class="note">该分享未包含可用直链</div>`;
  const imgHtml = share.images?.length
    ? `<div class="imgs">${share.images.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer"><img src="${esc(u)}" alt="图集" loading="lazy" referrerpolicy="no-referrer" /></a>`).join('')}</div>`
    : '';
  const descHtml = share.description ? `<p class="desc">${esc(share.description.slice(0, 300))}</p>` : '';
  const qrHtml = qrSvgText ? `<div class="qr">${qrSvgText}<div class="qr-tip">${esc(qrTip)}</div></div>` : '';
  const viewsText = share.maxViews ? `${Number(share.views) || 1} / ${share.maxViews} 次` : `${Number(share.views) || 1} 次`;
  const body = notice
    ? `<div class="card"><h1>${esc(notice)}</h1><p class="desc">${esc(noticeDesc || '')}</p></div>`
    : expired
    ? `<div class="card"><h1>分享已过期</h1><p class="desc">该分享链接已超过有效期，请向分享者获取新的链接。</p></div>`
    : `<div class="card">
        <div class="badge">${esc(share.platformName || share.platform || 'ParseFlow 分享')}</div>
        <h1>${esc(share.title || '解析结果分享')}</h1>
        ${share.author ? `<div class="meta">作者：${esc(share.author)}</div>` : ''}
        <div class="meta">分享于 ${esc(new Date(share.createdAt || Date.now()).toLocaleString('zh-CN', { hour12: false }))} · 有效期至 ${esc(expireText)} · 浏览 ${esc(viewsText)}</div>
        ${share.note ? `<p class="note">${esc(share.note)}</p>` : ''}
        ${descHtml}
        <div class="main">
          <div class="media">${coverHtml}${imgHtml}${linkHtml}</div>
          ${qrHtml}
        </div>
      </div>`;
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(share.title || '解析结果分享')} · ParseFlow</title>
<meta property="og:title" content="${esc(share.title || '解析结果分享')}" />
<meta property="og:description" content="${esc(share.description || 'ParseFlow 解析结果分享')}" />
${share.cover ? `<meta property="og:image" content="${esc(share.cover)}" />` : ''}
<style>
:root{--bg:#f6f3ec;--card:#fffdf8;--ink:#1d2b25;--muted:#6b7a73;--line:#e8dfd0;--brand:#1f4d3d;--brand2:#2f6f57}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% 0%,#e7f2ec 0,transparent 45%),var(--bg);color:var(--ink);font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:28px 16px 48px}
.card{max-width:880px;margin:0 auto;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:28px;box-shadow:0 18px 50px rgba(31,77,61,.08)}
.badge{display:inline-block;background:#e9f4ee;color:var(--brand);border-radius:999px;padding:4px 12px;font-size:12px;font-weight:600;margin-bottom:10px}
h1{margin:6px 0 10px;font-size:24px;line-height:1.35}.meta{color:var(--muted);font-size:12.5px;margin-bottom:6px}.desc{color:#43524b;white-space:pre-wrap;margin:12px 0;word-break:break-word}.note{background:#fbf4e6;border:1px solid #efdfc0;color:#7a5c2e;border-radius:10px;padding:10px 12px;font-size:13px;margin:12px 0}
.main{display:flex;gap:24px;align-items:flex-start;margin-top:18px;flex-wrap:wrap}.media{flex:1;min-width:260px}.cover{width:100%;max-height:460px;object-fit:contain;background:#f3efe6;border-radius:14px;border:1px solid var(--line);margin-bottom:14px}
.link-row{display:flex;gap:8px;flex-wrap:wrap}.link{flex:1;min-width:180px;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:#faf7f1;font:12px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;color:#33443d}
.btn{display:inline-flex;align-items:center;justify-content:center;padding:10px 16px;border-radius:10px;border:1px solid var(--line);background:#fff;color:var(--ink);text-decoration:none;font-size:13px;cursor:pointer}
.btn.primary{background:var(--brand);border-color:var(--brand);color:#fff}.qr{width:220px;flex:0 0 auto;text-align:center}.qr svg{width:100%;height:auto;border:1px solid var(--line);border-radius:14px;background:#fff;padding:6px}.qr-tip{font-size:12px;color:var(--muted);margin-top:8px}
.imgs{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px;margin-bottom:14px}.imgs img{width:100%;height:120px;object-fit:cover;border-radius:10px;border:1px solid var(--line);background:#f3efe6}
@media(max-width:640px){.card{padding:20px}.main{gap:16px}.qr{width:100%}}
</style></head><body>${body}<div style="max-width:880px;margin:16px auto 0;text-align:center;color:#8a9791;font-size:12px">ParseFlow · 析流 API · 分享内容由用户生成，仅供预览</div></body></html>`;
}

/** 访问密码输入页（不泄露分享标题、封面与直链等任何内容） */
export function renderShareGate(code, { error = '' } = {}) {
  const action = `/s/${encodeURIComponent(String(code || ''))}`;
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>受保护的分享 · ParseFlow</title>
<meta name="robots" content="noindex" />
<style>
:root{--bg:#f6f3ec;--card:#fffdf8;--ink:#1d2b25;--muted:#6b7a73;--line:#e8dfd0;--brand:#1f4d3d}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(circle at 15% 0%,#e7f2ec 0,transparent 45%),var(--bg);color:var(--ink);font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;padding:28px 16px 48px}
.card{max-width:460px;margin:8vh auto 0;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:28px;box-shadow:0 18px 50px rgba(31,77,61,.08)}
h1{margin:0 0 8px;font-size:22px}.desc{color:var(--muted);font-size:13px;margin:0 0 18px}
label{display:block;font-size:12.5px;color:var(--muted);margin-bottom:6px}
input{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:10px;background:#faf7f1;font-size:14px;color:var(--ink)}
button{width:100%;margin-top:14px;padding:11px 16px;border-radius:10px;border:0;background:var(--brand);color:#fff;font-size:14px;font-weight:600;cursor:pointer}
.err{background:#fdeceb;border:1px solid #f3c2be;color:#a53a32;border-radius:10px;padding:9px 12px;font-size:13px;margin-bottom:14px}
</style></head><body>
<div class="card">
  <h1>该分享受访问密码保护</h1>
  <p class="desc">请输入分享者提供的访问密码后查看内容。</p>
  ${error ? `<div class="err">${esc(error)}</div>` : ''}
  <form method="post" action="${esc(action)}" autocomplete="off">
    <label for="sharePwd">访问密码</label>
    <input id="sharePwd" name="password" type="password" maxlength="64" placeholder="请输入访问密码" autofocus required />
    <button type="submit">解锁查看</button>
  </form>
</div>
</body></html>`;
}
