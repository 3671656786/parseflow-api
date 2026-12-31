/** 批量解析任务队列：异步并发处理 + JSON/CSV 导出；Redis 开启时可选共享队列（RPUSH / RPOP worker） */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath, ensureDataLayout } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getApiByPath } from './registry/index.mjs';
import { chargeCredits } from './store.mjs';
import { auxExec, redisConfig } from './redis-aux.mjs';
import { createZip } from './zip.mjs';
import { recordLedgerEntry } from './billing.mjs';

const FILE = dataPath('core/jobs.json');
const MAX_JOBS = 50;
const jobs = new Map();

function load() {
  ensureDataLayout();
  try {
    for (const j of JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8')).jobs || []) {
      if (j.status === 'running') j.status = 'interrupted';
      jobs.set(j.id, j);
    }
  } catch { /* ignore */ }
}
function mirrorJob(job) {
  if (!job?.id || !redisConfig().enabled) return;
  const snapshot = JSON.stringify(job);
  void auxExec((c, p) => c.command('SET', `${p}job:${job.id}`, snapshot, 'EX', '86400'));
}
function persist(job = null) {
  writeJsonAtomic(resolveWritePath(FILE), { jobs: [...jobs.values()].slice(0, MAX_JOBS) });
  if (job) mirrorJob(job);
}
load();

async function fetchJobFromRedis(id) {
  const r = await auxExec((c, p) => c.command('GET', `${p}job:${id}`));
  if (!r.ok || !r.value) return null;
  try {
    const j = JSON.parse(String(r.value));
    return j && j.id ? j : null;
  } catch { return null; }
}

export async function getJob(id) {
  const key = String(id || '');
  const local = jobs.get(key);
  if (local) return local;
  if (redisConfig().enabled) {
    const j = await fetchJobFromRedis(key);
    if (j) { jobs.set(j.id, j); return j; }
  }
  return null;
}

export async function createBatchJob({ items, userId, keyId, cost = 1 }) {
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
  persist(job);
  if (redisConfig().enabled) {
    const queued = await auxExec((c, p) => c.command('RPUSH', `${p}queue:batch`, JSON.stringify({ jobId: id, items, cost })));
    if (queued.ok) return job;
  }
  void runJob(job, items, cost).catch((e) => {
    console.error('[批量任务异常]', job.id, e);
    job.status = 'failed';
    job.finishedAt = Date.now();
    persist(job);
  });
  return job;
}

async function runJob(job, items, cost) {
  const api = getApiByPath('/api/v1/media/parse');
  const concurrency = 3;
  job.status = 'running';
  job.startedAt = Date.now();
  persist(job);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      const item = items[idx];
      const text = typeof item === 'string' ? item : String(item?.text || item?.url || item?.link || '');
      const started = Date.now();
      try {
        const r = await api.handler({ params: { text } });
        if (r.status === 200 && cost > 0) {
          const charged = chargeCredits(job.userId, cost);
          if (charged.ok) recordLedgerEntry(job.userId, -cost, '批量解析：media.parse', job.id, { silent: true });
        }
        job.results[idx] = {
          index: idx, input: text, ok: r.status === 200, code: r.code,
          message: r.message, data: r.data || null, elapsedMs: Date.now() - started,
        };
      } catch (e) {
        job.results[idx] = { index: idx, input: text, ok: false, code: 50000, message: e.message, data: null, elapsedMs: Date.now() - started };
      }
      job.done += 1;
      if (job.results[idx].ok) job.success += 1; else job.failed += 1;
      persist(job);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  job.status = 'done';
  job.finishedAt = Date.now();
  persist(job);
}

let queueWorkerStarted = false;
/** 启动 Redis 批量任务 worker（Redis 未开启时自动空转，不会影响本地队列） */
export function startQueueWorker() {
  if (queueWorkerStarted) return;
  queueWorkerStarted = true;
  let running = false;
  const tick = async () => {
    if (!running && redisConfig().enabled) {
      running = true;
      try {
        const r = await auxExec((c, p) => c.command('RPOP', `${p}queue:batch`));
        if (r.ok && typeof r.value === 'string' && r.value.startsWith('{')) {
          let payload = null;
          try { payload = JSON.parse(r.value); } catch { payload = null; }
          if (payload?.jobId) {
            const job = jobs.get(payload.jobId) || await fetchJobFromRedis(payload.jobId);
            if (job && job.status === 'queued') {
              jobs.set(job.id, job);
              await runJob(job, Array.isArray(payload.items) ? payload.items : [], Number(payload.cost) || 0);
            }
          }
        }
      } catch { /* ignore worker errors */ }
      running = false;
    }
    const timer = setTimeout(tick, 300);
    timer.unref?.();
  };
  tick();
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

/** 列出批量任务（用户中心 / 后台）：默认按创建时间倒序 */
export function listJobs(userId = null, limit = 50) {
  const n = Math.min(200, Math.max(1, Number(limit) || 50));
  return [...jobs.values()]
    .filter((j) => (!userId || j.userId === userId))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, n)
    .map((j) => ({
      id: j.id, userId: j.userId, status: j.status, total: j.total, done: j.done,
      success: j.success, failed: j.failed, createdAt: j.createdAt, startedAt: j.startedAt || 0,
      finishedAt: j.finishedAt || 0,
      results: (j.results || []).filter(Boolean).map((r) => ({
        index: r.index, input: r.input, ok: r.ok, code: r.code, message: r.message, elapsedMs: r.elapsedMs,
        title: r.data?.title || '', platformName: r.data?.platformName || '', videoUrl: r.data?.videoUrl || null,
      })),
    }));
}

/** 把批量任务结果打包为 ZIP：summary.csv + results.json + items/*.json */
export function exportJobZip(job) {
  const results = (job.results || []).filter(Boolean);
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = ['index,ok,code,platformName,title,author,videoUrl,audioUrl,cover,elapsedMs,message'];
  for (const r of results) {
    const d = r.data || {};
    lines.push([r.index, r.ok ? 1 : 0, r.code ?? '', d.platformName || '', d.title || '', d.author || '',
      d.videoUrl || '', d.audioUrl || '', d.cover || '', r.elapsedMs || 0, r.message || ''].map(cell).join(','));
  }
  const entries = [
    { name: 'summary.csv', data: '\uFEFF' + lines.join('\r\n') + '\r\n' },
    { name: 'results.json', data: JSON.stringify({ jobId: job.id, status: job.status, total: job.total, success: job.success, failed: job.failed, createdAt: job.createdAt, finishedAt: job.finishedAt, results }, null, 2) },
  ];
  for (const r of results) {
    const idx = String(Number(r.index) + 1).padStart(4, '0');
    entries.push({ name: `items/item-${idx}.json`, data: JSON.stringify(r, null, 2) });
  }
  return {
    filename: `parseflow-batch-${job.id}.zip`,
    mime: 'application/zip',
    buffer: createZip(entries),
    count: results.length,
    okCount: results.filter((r) => r.ok).length,
  };
}
