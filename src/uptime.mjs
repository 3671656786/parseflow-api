/** 累计运行时间：持久化到 data/uptime.json，重启不清零、永久累加 */
import fs from 'node:fs';
import path from 'node:path';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';

const FILE = dataPath('core/uptime.json');
const FLUSH_MS = 5000;
let totalMs = 0;
let sessionStart = 0;
let timer = null;

function readTotal() {
  try {
    const d = JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8'));
    const n = Number(d?.totalMs);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch { return 0; }
}

/** 立即把本次运行已累计的时长落盘，避免重启丢失 */
export function flushUptime() {
  if (!sessionStart) return totalMs;
  const now = Date.now();
  totalMs += Math.max(0, now - sessionStart);
  sessionStart = now;
  try {
    writeJsonAtomic(resolveWritePath(FILE), { totalMs, updatedAt: now });
  } catch (e) {
    console.error('[累计运行时间落盘失败]', e?.message || e);
  }
  return totalMs;
}

export function startUptimeTracker() {
  if (sessionStart) return;
  totalMs = readTotal();
  sessionStart = Date.now();
  timer = setInterval(flushUptime, FLUSH_MS);
  timer.unref?.();
  for (const sig of ['exit', 'SIGINT', 'SIGTERM']) {
    process.on(sig, () => { flushUptime(); });
  }
  return getUptimeMs();
}

/** 当前累计运行毫秒数（已落盘部分 + 本次运行尚未落盘部分） */
export function getUptimeMs() {
  const now = Date.now();
  return totalMs + (sessionStart ? Math.max(0, now - sessionStart) : 0);
}

/** 拆分为 年 / 月 / 日 / 时 / 分 / 秒（1 年 = 12 月 = 360 天，1 月 = 30 天） */
export function uptimeParts(ms) {
  const totalSec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
  const years = Math.floor(totalSec / 31104000);
  const months = Math.floor((totalSec % 31104000) / 2592000);
  const days = Math.floor((totalSec % 2592000) / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  return { totalSec, years, months, days, hours, minutes, seconds };
}
