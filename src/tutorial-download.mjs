/** 教程离线包：仅 API 调用教程 + 示例 + 示例插件，提前打包 + 每 IP 每小时 5 次下载限流 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.mjs';
import { db, saveDb } from './store.mjs';
import { zipBundle } from './zip.mjs';
import { API_TUTORIALS, API_TUTORIALS_EN, EXTRA_TUTORIALS } from './tutorial-catalog.mjs';

export const TUTORIAL_ZIP = path.join(ROOT, 'assets', 'parseflow-tutorials.zip');
export const DOWNLOAD_LIMIT_PER_HOUR = 5;
const WINDOW_MS = 3600_000;

export function buildTutorialZip() {
  const tutorialFiles = [
    ...API_TUTORIALS.map((f) => ({ file: path.join(ROOT, '使用教程', f), name: `教程/${f}` })),
    ...API_TUTORIALS_EN.map((f) => ({ file: path.join(ROOT, '使用教程', 'en', f), name: `教程/en/${f}` })),
    ...EXTRA_TUTORIALS.map((x) => ({ file: path.join(ROOT, x.rel), name: `教程/${x.name}` })),
  ];
  return zipBundle(TUTORIAL_ZIP, {
    files: [
      ...tutorialFiles,
      { file: path.join(ROOT, 'README.md'), name: 'README.md' },
      { file: path.join(ROOT, 'README.zh-TW.md'), name: 'README.zh-TW.md' },
      { file: path.join(ROOT, 'README.en-US.md'), name: 'README.en-US.md' },
    ],
    roots: [
      { dir: path.join(ROOT, 'examples'), prefix: '示例' },
      { dir: path.join(ROOT, 'integrations', 'kakake-plugin', 'GF-plugin-parseflow'), prefix: '示例插件/GF-plugin-parseflow' },
    ],
  });
}

export function ensureTutorialZip() {
  if (!fs.existsSync(TUTORIAL_ZIP) || fs.statSync(TUTORIAL_ZIP).size < 100) buildTutorialZip();
  return TUTORIAL_ZIP;
}

/** 每 IP 每小时最多 5 次；返回剩余次数与重置时间 */
export function takeTutorialDownload(ip, now = Date.now()) {
  const d = db();
  if (!Array.isArray(d.tutorialDownloads)) d.tutorialDownloads = [];
  const recent = d.tutorialDownloads.filter((r) => Number(r.at) > now - WINDOW_MS && String(r.ip) === String(ip));
  const others = d.tutorialDownloads.filter((r) => !(Number(r.at) > now - WINDOW_MS && String(r.ip) === String(ip)));
  if (recent.length >= DOWNLOAD_LIMIT_PER_HOUR) {
    const oldest = Math.min(...recent.map((r) => Number(r.at) || now));
    return { allowed: false, remaining: 0, limit: DOWNLOAD_LIMIT_PER_HOUR, resetAt: oldest + WINDOW_MS };
  }
  d.tutorialDownloads = [...others, ...recent, { ip: String(ip), at: now }];
  saveDb();
  return { allowed: true, remaining: DOWNLOAD_LIMIT_PER_HOUR - recent.length - 1, limit: DOWNLOAD_LIMIT_PER_HOUR, resetAt: now + WINDOW_MS };
}
