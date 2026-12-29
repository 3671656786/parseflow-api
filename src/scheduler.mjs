/** 定时任务与监控：周期解析订阅链接，结果变化时触发 Webhook / 咔咔珂队列 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { writeJsonAtomic } from './fs-util.mjs';
import { getApiByPath } from './registry/index.mjs';
import { dispatchWebhooks } from './webhooks.mjs';

const FILE = dataPath('core/tasks.json');
const tasks = new Map();
const timers = new Map();

function persist() {
  writeJsonAtomic(resolveWritePath(FILE), { tasks: [...tasks.values()].slice(0, 100) });
}

function arm(task) {
  clearTimeout(timers.get(task.id));
  if (!task.enabled) return;
  const ms = Math.max(1, Number(task.intervalMinutes) || 30) * 60_000;
  const t = setTimeout(() => { void runTask(task.id); arm(task); }, ms);
  t.unref?.();
  timers.set(task.id, t);
}

export function loadTasks() {
  try {
    for (const task of JSON.parse(fs.readFileSync(resolveReadPath(FILE), 'utf8')).tasks || []) {
      tasks.set(task.id, task);
      arm(task);
    }
  } catch { /* ignore */ }
}

export function listTasks(userId = null) {
  const all = [...tasks.values()];
  return userId ? all.filter((t) => t.userId === userId) : all;
}

export function addTask({ userId, name, text, intervalMinutes = 30, notify = 'webhook' }) {
  const task = {
    id: randomBytes(6).toString('hex'), userId,
    name: String(name || '未命名任务').slice(0, 60),
    text: String(text || '').trim().slice(0, 4096),
    intervalMinutes: Math.max(1, Number(intervalMinutes) || 30),
    notify: ['webhook', 'kakake', 'none'].includes(notify) ? notify : 'webhook',
    enabled: true, lastRunAt: null, lastHash: '', lastResult: null, history: [], createdAt: Date.now(),
  };
  tasks.set(task.id, task);
  persist();
  arm(task);
  return task;
}

export function deleteTask(id, userId = null) {
  const t = tasks.get(id);
  if (!t || (userId && t.userId !== userId)) return false;
  clearTimeout(timers.get(id));
  timers.delete(id);
  tasks.delete(id);
  persist();
  return true;
}

async function runTask(id) {
  const task = tasks.get(id);
  if (!task || !task.enabled) return;
  const api = getApiByPath('/api/v1/media/parse');
  if (!Array.isArray(task.history)) task.history = [];
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const r = await api.handler({ params: { text: task.text } });
      const ok = r.status === 200;
      if (!ok && attempt < maxAttempts) {
        task.history.unshift({ at: Date.now(), ok: false, message: `HTTP ${r.status} ${r.message || ''}（将重试 ${attempt}/${maxAttempts - 1}）`, changed: false, attempt });
        await new Promise((t) => setTimeout(t, 500 * attempt));
        continue;
      }
      const hash = createHash('sha256').update(JSON.stringify(r.data || r.message)).digest('hex');
      const changed = hash !== task.lastHash && Boolean(task.lastHash);
      task.lastRunAt = Date.now();
      const summary = { at: Date.now(), ok, message: r.message || 'ok', changed, title: r.data?.title || '', attempt };
      task.history.unshift(summary);
      if (task.history.length > 50) task.history.length = 50;
      if (changed && task.notify === 'webhook') {
        dispatchWebhooks({ userId: task.userId, event: 'task.changed', payload: { taskId: task.id, name: task.name, data: r.data } });
      }
      if (changed && task.notify === 'kakake') {
        const notifyFile = resolveWritePath('runtime/kakake-notify.json');
        let queue = [];
        try { queue = JSON.parse(fs.readFileSync(resolveReadPath('runtime/kakake-notify.json'), 'utf8')).items || []; } catch { /* ignore */ }
        queue.unshift({ at: Date.now(), taskId: task.id, name: task.name, data: r.data });
        fs.writeFileSync(notifyFile, JSON.stringify({ items: queue.slice(0, 50) }, null, 2));
      }
      if (ok) { task.lastHash = hash; task.lastResult = summary; }
      persist();
      return;
    } catch (e) {
      const msg = e?.message || '执行异常';
      if (attempt < maxAttempts) {
        task.history.unshift({ at: Date.now(), ok: false, message: `${msg}（将重试 ${attempt}/${maxAttempts - 1}）`, changed: false, attempt });
        await new Promise((t) => setTimeout(t, 500 * attempt));
        continue;
      }
      task.lastRunAt = Date.now();
      const summary = { at: Date.now(), ok: false, message: msg, changed: false, attempt };
      task.history.unshift(summary);
      if (task.history.length > 50) task.history.length = 50;
      task.lastResult = summary;
      persist();
    }
  }
}

export function runTaskNow(id, userId = null) {
  const t = tasks.get(id);
  if (!t || (userId && t.userId !== userId)) return null;
  return void runTask(id);
}
