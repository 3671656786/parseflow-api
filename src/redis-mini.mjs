/**
 * 极简 Redis 客户端（RESP2，零第三方依赖）：支持 redis:// / rediss://、AUTH、SELECT 与常用命令。
 * 仅用于验证码与发码节流等轻量键值操作（SET EX / GET / DEL / TTL / INCR / EXPIRE / PING）。
 */
import net from 'node:net';
import tls from 'node:tls';

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

export function parseRedisUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!/^rediss?:$/.test(u.protocol)) return null;
  return {
    host: u.hostname || '127.0.0.1',
    port: Number(u.port) || 6379,
    username: safeDecode(u.username || ''),
    password: safeDecode(u.password || ''),
    db: Number((u.pathname || '').replace(/^\//, '')) || 0,
    tls: u.protocol === 'rediss:',
    keyPrefix: (u.searchParams.get('prefix') || '').trim(),
  };
}

function encodeCommand(args) {
  const parts = [Buffer.from(`*${args.length}\r\n`, 'utf8')];
  for (const a of args) {
    const b = Buffer.from(String(a), 'utf8');
    parts.push(Buffer.from(`$${b.length}\r\n`, 'utf8'), b, Buffer.from('\r\n', 'utf8'));
  }
  return Buffer.concat(parts);
}

function tryParse(buf, offset) {
  if (offset >= buf.length) return null;
  const type = String.fromCharCode(buf[offset]);
  const lineEnd = buf.indexOf('\r\n', offset + 1, 'latin1');
  if (lineEnd < 0) return null;
  const head = buf.slice(offset + 1, lineEnd).toString('utf8');
  if (type === '+' || type === '-' || type === ':') {
    let value;
    if (type === ':') value = Number(head);
    else value = head;
    return { value: { type, value }, next: lineEnd + 2 };
  }
  if (type === '$') {
    const len = Number(head);
    if (len === -1) return { value: { type: 'bulk', value: null }, next: lineEnd + 2 };
    const start = lineEnd + 2;
    const end = start + len;
    if (buf.length < end + 2) return null;
    return { value: { type: 'bulk', value: buf.slice(start, end).toString('utf8') }, next: end + 2 };
  }
  if (type === '*') {
    const count = Number(head);
    if (count === -1) return { value: { type: 'array', value: null }, next: lineEnd + 2 };
    const items = [];
    let cur = lineEnd + 2;
    for (let i = 0; i < count; i++) {
      const r = tryParse(buf, cur);
      if (!r) return null;
      items.push(r.value);
      cur = r.next;
    }
    return { value: { type: 'array', value: items }, next: cur };
  }
  throw new Error(`Redis 协议响应无法识别：${head}`);
}

export class MiniRedis {
  constructor({ host, port, username = '', password = '', db = 0, tls: useTls = false, timeoutMs = 3000, name = 'redis' } = {}) {
    this.host = host;
    this.port = Number(port) || 6379;
    this.username = username;
    this.password = password;
    this.db = Number(db) || 0;
    this.useTls = Boolean(useTls);
    this.timeoutMs = timeoutMs;
    this.name = name;
    this.socket = null;
    this.connecting = null;
    this.buffer = Buffer.alloc(0);
    this.queue = [];
    this.closed = true;
    this.lastError = null;
  }

  _fail(err) {
    this.lastError = err;
    this.closed = true;
    const q = this.queue; this.queue = [];
    for (const item of q) { clearTimeout(item.timer); item.reject(err); }
    try { this.socket?.destroy(); } catch { /* ignore */ }
    this.socket = null;
    this.buffer = Buffer.alloc(0);
  }

  _attach(socket) {
    this.socket = socket;
    this.closed = false;
    this.buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      for (;;) {
        let parsed;
        try { parsed = tryParse(this.buffer, 0); } catch (e) { this._fail(e); return; }
        if (!parsed) break;
        this.buffer = this.buffer.slice(parsed.next);
        const item = this.queue.shift();
        if (item) {
          clearTimeout(item.timer);
          if (parsed.value.type === '-') item.reject(new Error(parsed.value.value || 'Redis error'));
          else item.resolve(parsed.value.type === 'array' ? parsed.value.value : parsed.value.value);
        }
      }
    });
    socket.on('error', (e) => this._fail(e));
    socket.on('close', () => { if (!this.closed) this._fail(new Error('Redis 连接已关闭')); });
    // 不使用 socket.setTimeout：它是空闲超时，会误断长空闲连接；命令级超时由 _raw 负责
  }

  async connect() {
    if (this.socket && !this.closed) return;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const sock = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Redis 连接超时')), this.timeoutMs);
        const done = (fn, val) => { clearTimeout(timer); fn(val); };
        if (this.useTls) {
          const s = tls.connect({ host: this.host, port: this.port, servername: this.host }, () => done(resolve, s));
          s.once('error', (e) => done(reject, e));
        } else {
          const s = net.connect({ host: this.host, port: this.port }, () => done(resolve, s));
          s.once('error', (e) => done(reject, e));
        }
      });
      this._attach(sock);
      if (this.password) {
        try {
          await this._raw('AUTH', this.username || 'default', this.password);
        } catch (e) {
          if (this.username) throw e;
          // 兼容仅支持单参数 AUTH <password> 的 Redis 5 / requirepass 模式
          await this._raw('AUTH', this.password);
        }
      }
      if (this.db) await this._raw('SELECT', String(this.db));
    })().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  _raw(...args) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.closed) return reject(this.lastError || new Error('Redis 未连接'));
      const timer = setTimeout(() => {
        const idx = this.queue.findIndex((q) => q.timer === timer);
        if (idx >= 0) this.queue.splice(idx, 1);
        reject(new Error('Redis 命令超时'));
      }, this.timeoutMs);
      this.queue.push({ resolve, reject, timer });
      this.socket.write(encodeCommand(args));
    });
  }

  async command(...args) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.connect();
        return await this._raw(...args);
      } catch (e) {
        this.lastError = e;
        this._fail(e);
        if (attempt === 1) throw e;
      }
    }
    throw this.lastError || new Error('Redis 命令失败');
  }

  async ping() {
    const r = await this.command('PING');
    return r === 'PONG';
  }

  close() {
    this.closed = true;
    try { this.socket?.end(); this.socket?.destroy(); } catch { /* ignore */ }
    this.socket = null;
  }
}
