/** 批量解析任务队列：异步并发处理 + JSON/CSV 导出 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DATA_DIR } from './config.mjs';
import { getApiByPath } from './registry/index.mjs';
import { chargeCredits } from './store.mjs';

const FILE = path.join(DATA_DIR, 'jobs.json');
const MAX_JOBS = 50;
const jobs = new Map();

function load() {
  try {
    for (const j of JSON.parse(fs.readFileSync(FILE, 'utf8')).jobs || []) {
      if (j.status === 'running') j.status = 'interrupted';
      jobs.set(j.id, j);
    }
  } catch { /* ignore */ }
}
function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const list = [...jobs.values()].slice(0, MAX_JOBS);
  const tmp = `${FILE}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ jobs: list }, null, 2) + '\n');
  for (let i = 0; i < 12; i++) {
    try { fs.renameSync(tmp, FILE); return; }
    catch (e) {
      if (e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') break;
      const until = Date.now() + 25 + i * 10;
      while (Date.now() < until) { /* wait */ }
    }
  }
  try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
}
load();

export function getJob(id) {
  return jobs.get(String(id || '')) || null;
}

export function createBatchJob({ items, userId, keyId, cost = 1 }) {
  const id = randomBytes(8).toString('hex');
  const job = {
    id, userId, keyId, status: 'queued', createdAt: Date.now(), startedAt: 0, finishedAt: 0,
    total: items.length, done: 0, success: 0, failed: 0, results: [],
  };
  jobs.set(id, job);
  if (jobs.size > MAX_JOBS) {
    const oldest = [...jobs.keys()].slice(MAX_JOBS);
    oldest.forEach((k) => jobs.delete(k));
  }
  persist();
  void runJob(job, items, cost).catch((e) => {
    console.error('[批量任务异常]', job.id, e);
    job.status = 'failed';
    job.finishedAt = Date.now();
    persist();
  });
  return job;
}

async function runJob(job, items, cost) {
  const api = getApiByPath('/api/v1/media/parse');
  const concurrency = 3;
  job.status = 'running';
  job.startedAt = Date.now();
  persist();
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const item = items[idx];
      const text = typeof item === 'string' ? item : String(item?.text || item?.url || item?.link || '');
      const started = Date.now();
      try {
        const r = await api.handler({ params: { text } });
        if (r.status === 200 && cost > 0) chargeCredits(job.userId, cost);
        job.results[idx] = {
          index: idx, input: text, ok: r.status === 200, code: r.code,
          message: r.message, data: r.data || null, elapsedMs: Date.now() - started,
        };
      } catch (e) {
        job.results[idx] = { index: idx, input: text, ok: false, code: 50000, message: e.message, data: null, elapsedMs: Date.now() - started };
      }
      job.done += 1;
      if (job.results[idx].ok) job.success += 1; else job.failed += 1;
      persist();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  job.status = 'done';
  job.finishedAt = Date.now();
  persist();
}

function csvCell(v) {
  const s = v == null ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
  return `"${s.replace(/"/g, '""')}"`;
}

export function exportJob(job, format = 'json') {
  const results = job.results.filter(Boolean);
  if (format === 'csv') {
    const cols = ['index', 'ok', 'code', 'message', 'platformName', 'title', 'author', 'videoUrl', 'cover', 'images', 'elapsedMs'];
    const head = cols.join(',');
    const rows = results.map((r) => cols.map((c) => csvCell(c in r ? r[c] : (r.data && r.data[c]) ?? '')).join(','));
    return { mime: 'text/csv; charset=utf-8', ext: 'csv', body: '\ufeff' + [head, ...rows].join('\r\n') };
  }
  return { mime: 'application/json; charset=utf-8', ext: 'json', body: JSON.stringify({ jobId: job.id, status: job.status, total: job.total, results }, null, 2) };
}
