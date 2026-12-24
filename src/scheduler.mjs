/** 定时任务与监控：周期解析订阅链接，结果变化时触发 Webhook / 咔咔珂队列 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { DATA_DIR } from './config.mjs';
import { getApiByPath } from './registry/index.mjs';
import { dispatchWebhooks } from './webhooks.mjs';

const FILE = path.join(DATA_DIR, 'tasks.json');
const tasks = new Map();
const timers = new Map();

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ tasks: [...tasks.values()].slice(0, 100) }, null, 2) + '\n');
  fs.renameSync(tmp, FILE);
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
    for (const task of JSON.parse(fs.readFileSync(FILE, 'utf8')).tasks || []) {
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
  try {
    const r = await api.handler({ params: { text: task.text } });
    const hash = createHash('sha256').update(JSON.stringify(r.data || r.message)).digest('hex');
    const changed = hash !== task.lastHash && Boolean(task.lastHash);
    task.lastRunAt = Date.now();
    const summary = { at: Date.now(), ok: r.status === 200, message: r.message || 'ok', changed, title: r.data?.title || '' };
    task.history.unshift(summary);
    if (task.history.length > 20) task.history.length = 20;
    if (changed && task.notify === 'webhook') {
      dispatchWebhooks({ userId: task.userId, event: 'task.changed', payload: { taskId: task.id, name: task.name, data: r.data } });
    }
    if (changed && task.notify === 'kakake') {
      // 供咔咔珂插件轮询拉取的通知队列
      const notifyFile = path.join(DATA_DIR, 'kakake-notify.json');
      let queue = [];
      try { queue = JSON.parse(fs.readFileSync(notifyFile, 'utf8')).items || []; } catch { /* ignore */ }
      queue.unshift({ at: Date.now(), taskId: task.id, name: task.name, data: r.data });
      fs.writeFileSync(notifyFile, JSON.stringify({ items: queue.slice(0, 50) }, null, 2));
    }
    task.lastHash = hash;
    task.lastResult = summary;
    persist();
  } catch (e) {
    task.lastResult = { at: Date.now(), ok: false, message: e.message, changed: false };
    persist();
  }
}

export function runTaskNow(id, userId = null) {
  const t = tasks.get(id);
  if (!t || (userId && t.userId !== userId)) return null;
  return void runTask(id);
}
