/** 零依赖 ZIP 打包器（STORE 模式，UTF-8 文件名，适用于教程/示例/插件离线包） */
import fs from 'node:fs';
import path from 'node:path';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(date = new Date()) {
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((Math.floor(date.getSeconds() / 2)) & 31);
  const day = (((Math.max(1980, date.getFullYear()) - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  return { time, day };
}

/** 将 { name, data } 数组打包为 ZIP Buffer */
export function createZip(entries, date = new Date()) {
  const { time, day } = dosDateTime(date);
  const local = [];
  const central = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(String(e.name).replace(/\\/g, '/').replace(/^\/+/, ''), 'utf8');
    const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data ?? ''), 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 文件名
    lh.writeUInt16LE(0, 8);      // STORE
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(day, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    local.push(lh, nameBuf, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(day, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...local, cd, eocd]);
}

/** 按指定文件与目录打包到 dest，返回条目数与字节数 */
export function zipBundle(dest, { files = [], roots = [] } = {}) {
  const entries = [];
  for (const { file, name } of files) {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      entries.push({ name: name || path.basename(file), data: fs.readFileSync(file) });
    }
  }
  for (const { dir, prefix } of roots) {
    if (!fs.existsSync(dir)) continue;
    const SKIP_DIRS = new Set(['target', 'node_modules', '__pycache__', '.git']);
    const walk = (cur, rel) => {
      for (const name of fs.readdirSync(cur).sort()) {
        if (SKIP_DIRS.has(name)) continue;
        const full = path.join(cur, name);
        const st = fs.statSync(full);
        const entryName = [rel, name].filter(Boolean).join('/');
        if (st.isDirectory()) walk(full, entryName);
        else if (st.isFile() && !name.endsWith('.tmp') && name !== 'Cargo.lock' && !/\.(exe|o|obj|dll|pdb)$/i.test(name)) {
          entries.push({ name: entryName, data: fs.readFileSync(full) });
        }
      }
    };
    walk(dir, prefix || '');
  }
  const zip = createZip(entries);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, zip);
  return { count: entries.length, bytes: zip.length, file: dest };
}

/** 递归收集目录文件并打包到 dest，返回条目数与字节数 */
export function zipDirectories(dest, roots, extraFiles = []) {
  return zipBundle(dest, { files: extraFiles, roots });
}
