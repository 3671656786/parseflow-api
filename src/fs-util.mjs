/** 原子 JSON 持久化：Windows 下杀软/索引服务可能短暂占用目标文件，重命名时退避重试 */
import fs from 'node:fs';
import path from 'node:path';

const waitBuf = new Int32Array(new SharedArrayBuffer(4));

export function renameWithRetry(from, to, attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (e) {
      if (e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') throw e;
      if (i === attempts - 1) throw e;
      Atomics.wait(waitBuf, 0, 0, Math.min(80, 10 + i * 2));
    }
  }
}

/** 镜像专用原子写（临时文件 + 重命名，无 fsync；主存储仍使用 writeJsonAtomic） */
export function writeJsonFast(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmp, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}

export function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n';
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    renameWithRetry(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw e;
  }
}
