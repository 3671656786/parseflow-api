/** 生成 PWA / Apple Touch 图标（纯 Node PNG 编码，无第三方依赖） */
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'web');
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function png(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const px = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const off = y * (size * 4 + 1) + 1 + x * 4;
    raw[off] = r; raw[off + 1] = g; raw[off + 2] = b; raw[off + 3] = a;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 森林青绿背景 + 圆角安全区
      const inCorner = (x < size * 0.12 && y < size * 0.12 && Math.hypot(x - size * 0.12, y - size * 0.12) > size * 0.12)
        || (x > size * 0.88 && y < size * 0.12 && Math.hypot(x - size * 0.88, y - size * 0.12) > size * 0.12)
        || (x < size * 0.12 && y > size * 0.88 && Math.hypot(x - size * 0.12, y - size * 0.88) > size * 0.12)
        || (x > size * 0.88 && y > size * 0.88 && Math.hypot(x - size * 0.88, y - size * 0.88) > size * 0.12);
      if (inCorner) px(x, y, 230, 247, 245, 0);
      else px(x, y, 26, 122, 110, 255);
    }
  }
  // 品牌图形：三条横线 + 右侧圆点
  const bar = (x1, x2, y1, y2) => {
    for (let y = Math.round(y1); y < Math.round(y2); y++)
      for (let x = Math.round(x1); x < Math.round(x2); x++) px(x, y, 255, 255, 255, 255);
  };
  const dot = (dcx, dcy, dr) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++)
      if (Math.hypot(x - dcx, y - dcy) <= dr) px(x, y, 255, 255, 255, 255);
  };
  const t = size * 0.055;
  bar(size * 0.24, size * 0.72, size * 0.24, size * 0.24 + t);
  bar(size * 0.24, size * 0.60, size * 0.47, size * 0.47 + t);
  bar(size * 0.24, size * 0.72, size * 0.70, size * 0.70 + t);
  dot(size * 0.74, size * 0.50, size * 0.075);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [180, 192, 512]) {
  const name = size === 180 ? 'apple-touch-icon.png' : `icon-${size}.png`;
  fs.writeFileSync(path.join(WEB, name), png(size));
}
fs.writeFileSync(path.join(WEB, 'favicon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1a7a6e"/><path d="M8 6h16M8 16h12M8 26h16" stroke="#fff" stroke-width="3" stroke-linecap="round"/><circle cx="23" cy="16" r="3" fill="#fff"/></svg>\n`);
console.log('[图标生成] apple-touch-icon.png / icon-192.png / icon-512.png / favicon.svg');
