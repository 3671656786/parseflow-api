import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ───────────── 支持缓存/限流/会话/队列/排行榜命令的 Redis 模拟服务器 ───────────── */

function parseRespCommand(buf) {
  if (buf.length === 0 || buf[0] !== 42) return null;
  let pos = 1;
  const readLine = () => {
    const idx = buf.indexOf('\r\n', pos);
    if (idx < 0) return null;
    const line = buf.slice(pos, idx).toString('utf8');
    pos = idx + 2;
    return line;
  };
  const countLine = readLine();
  if (countLine === null) return null;
  const count = Number(countLine);
  const args = [];
  for (let i = 0; i < count; i++) {
    if (buf[pos] !== 36) return null;
    pos += 1;
    const lenLine = readLine();
    if (lenLine === null) return null;
    const len = Number(lenLine);
    if (buf.length < pos + len + 2) return null;
    args.push(buf.slice(pos, pos + len).toString('utf8'));
    pos += len + 2;
  }
  return { args, rest: buf.slice(pos) };
}

function globToRegExp(pattern) {
  const body = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${body}$`);
}

function createMockRedis() {
  const data = new Map();
  const sockets = new Set();
  const now = () => Date.now();
  const live = (key) => {
    const e = data.get(key);
    if (!e) return null;
    if (e.expireAt && e.expireAt <= now()) { data.delete(key); return null; }
    return e;
  };
  const bulk = (v) => (v === null || v === undefined ? '$-1\r\n' : `$${Buffer.byteLength(String(v))}\r\n${v}\r\n`);
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        const parsed = parseRespCommand(buf);
        if (!parsed) break;
        buf = parsed.rest;
        const args = parsed.args;
        const cmd = String(args[0] || '').toUpperCase();
        if (cmd === 'AUTH' || cmd === 'SELECT') socket.write('+OK\r\n');
        else if (cmd === 'PING') socket.write('+PONG\r\n');
        else if (cmd === 'QUIT') { socket.write('+OK\r\n'); socket.end(); }
        else if (cmd === 'SET') {
          const [, key, value, maybeEx, exVal] = args;
          const ex = maybeEx && String(maybeEx).toUpperCase() === 'EX' ? Number(exVal) : 0;
          data.set(key, { value, expireAt: ex > 0 ? now() + ex * 1000 : 0 });
          socket.write('+OK\r\n');
        } else if (cmd === 'GET') {
          const e = live(args[1]);
          socket.write(bulk(e && typeof e.value === 'string' ? e.value : null));
        } else if (cmd === 'DEL') {
          let n = 0;
          for (const k of args.slice(1)) if (data.delete(k)) n += 1;
          socket.write(`:${n}\r\n`);
        } else if (cmd === 'TTL') {
          const e = live(args[1]);
          if (!e) socket.write(':-2\r\n');
          else if (!e.expireAt) socket.write(':-1\r\n');
          else socket.write(`:${Math.max(0, Math.ceil((e.expireAt - now()) / 1000))}\r\n`);
        } else if (cmd === 'INCR') {
          const e = live(args[1]);
          const v = (e && typeof e.value === 'string' ? Number(e.value) : 0) + 1;
          data.set(args[1], { value: String(v), expireAt: e?.expireAt || 0 });
          socket.write(`:${v}\r\n`);
        } else if (cmd === 'EXPIRE') {
          const e = live(args[1]);
          if (!e) socket.write(':0\r\n');
          else { e.expireAt = now() + Number(args[2]) * 1000; socket.write(':1\r\n'); }
        } else if (cmd === 'RPUSH') {
          const e = live(args[1]);
          const list = e ? e.list : [];
          for (const v of args.slice(2)) list.push(String(v));
          data.set(args[1], { list, expireAt: e?.expireAt || 0 });
          socket.write(`:${list.length}\r\n`);
        } else if (cmd === 'RPOP') {
          const e = live(args[1]);
          const list = e?.list || [];
          const v = list.length ? list.pop() : null;
          if (e && !list.length) data.delete(args[1]);
          socket.write(bulk(v));
        } else if (cmd === 'SCAN') {
          let pattern = '*';
          for (let i = 2; i < args.length; i++) {
            const k = String(args[i]).toUpperCase();
            if (k === 'MATCH') pattern = String(args[i + 1] || '*');
            if (k === 'COUNT') i++;
          }
          const re = globToRegExp(pattern);
          const keys = [...data.keys()].filter((k) => data.has(k) && re.test(k));
          const body = keys.map((k) => `$${Buffer.byteLength(k)}\r\n${k}\r\n`).join('');
          socket.write(`*2\r\n$1\r\n0\r\n*${keys.length}\r\n${body}`);
        } else if (cmd === 'KEYS') {
          const re = globToRegExp(args[1] || '*');
          const keys = [...data.keys()].filter((k) => data.has(k) && re.test(k));
          const body = keys.map((k) => `$${Buffer.byteLength(k)}\r\n${k}\r\n`).join('');
          socket.write(`*${keys.length}\r\n${body}`);
        } else socket.write('+OK\r\n');
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    server, port: server.address().port, data,
    close() {
      for (const s of sockets) { try { s.destroy(); } catch { /* ignore */ } }
      return new Promise((r) => server.close(r));
    },
  })));
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

test('Redis 辅助模块：缓存/限流/会话共用 OTP_REDIS_ENABLED 开关，故障自动回退本地', async () => {
  const mock = await createMockRedis();
  const old = { ...process.env };
  const cache = await import('../src/cache.mjs');
  const rl = await import('../src/rate-limit.mjs');
  const aux = await import('../src/redis-aux.mjs');
  try {
    process.env.OTP_REDIS_ENABLED = 'true';
    process.env.REDIS_URL = `redis://127.0.0.1:${mock.port}/0`;
    process.env.REDIS_KEY_PREFIX = 'pftest:';
    process.env.REDIS_TIMEOUT_MS = '800';
    aux.resetAuxRedisClient();

    const info = await aux.redisAuxInfo();
    assert.equal(info.enabled, true);
    assert.equal(info.reachable, true);
    assert.deepEqual(info.features, { cache: true, rateLimit: true, session: true, queue: true, ranking: true });

    // 缓存：写入 Redis，且能直接读取仅存在于 Redis 的键（证明非本地缓存）
    await cache.cacheClear();
    await cache.cacheSet('unit-key', { title: 'hello', n: 1 });
    assert.ok([...mock.data.keys()].some((k) => k.startsWith('pftest:aux:cache:')), '缓存写入 Redis');
    assert.deepEqual(await cache.cacheGet('unit-key'), { title: 'hello', n: 1 });
    const redisOnly = 'redis-only-key';
    const rk = `pftest:aux:cache:${createHash('sha1').update(redisOnly).digest('hex')}`;
    mock.data.set(rk, { value: JSON.stringify({ from: 'redis' }), expireAt: Date.now() + 60000 });
    assert.deepEqual(await cache.cacheGet(redisOnly), { from: 'redis' });
    const st = await cache.cacheStats();
    assert.equal(st.backend, 'redis');
    await cache.cacheClear();
    assert.equal([...mock.data.keys()].filter((k) => k.startsWith('pftest:aux:cache:')).length, 0, '清空缓存同步清理 Redis');

    // 限流：Redis 共享计数 + 删除 Key 后异步清理
    const r1 = await rl.takeRateToken('key:unitkey', 2);
    const r2 = await rl.takeRateToken('key:unitkey', 2);
    const r3 = await rl.takeRateToken('key:unitkey', 2);
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);
    assert.equal(r1.backend, 'redis');
    assert.equal(r2.allowed, true);
    assert.equal(r3.allowed, false);
    assert.ok(mock.data.has('pftest:aux:rl:key:unitkey'), '限流计数写入 Redis');
    await rl.takeRateToken('daily:unitkey:2026-12-31', 5);
    rl.clearKeyRateLimits('unitkey');
    for (let i = 0; i < 20; i++) {
      if (![...mock.data.keys()].some((k) => k.includes('unitkey'))) break;
      await sleep(30);
    }
    assert.equal([...mock.data.keys()].some((k) => k.includes('unitkey')), false, '删除 Key 后 Redis 限流计数已清理');

    // 会话：Redis 白名单会话创建 / 校验 / 注销
    const token = 'unit-session-token';
    await aux.sessionCreate(token, 'user-1', 120);
    assert.ok(mock.data.has(`pftest:aux:sess:${createHash('sha256').update(token).digest('hex')}`));
    assert.equal(await aux.sessionCheck(token, 'user-1'), true);
    assert.equal(await aux.sessionCheck(token, 'user-2'), false);
    await aux.sessionRevoke(token);
    assert.equal(await aux.sessionCheck(token, 'user-1'), false);

    // Redis 不可用：熔断并回退本地
    await mock.close();
    aux.resetAuxRedisClient();
    const fb = await rl.takeRateToken('key:fallback', 2);
    assert.equal(fb.allowed, true);
    assert.equal(fb.backend, 'local');
    await cache.cacheSet('local-only', { ok: true });
    assert.deepEqual(await cache.cacheGet('local-only'), { ok: true });
    assert.equal(await aux.sessionCheck(token, 'user-1'), true, 'Redis 故障时会话回退 HMAC 校验');
  } finally {
    await mock.close().catch(() => {});
    aux.resetAuxRedisClient();
    for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k];
    Object.assign(process.env, old);
  }
});

test('Redis 端到端：总开关启用会话/队列/排行榜/限流，登出即失效', async () => {
  const mock = await createMockRedis();
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-redis-aux-'));
  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  const child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      API_PLATFORM_HOST: '127.0.0.1',
      API_PLATFORM_PORT: String(PORT),
      API_PLATFORM_DATA_DIR: TMP,
      API_PLATFORM_ADMIN_USERNAME: 'admin',
      API_PLATFORM_ADMIN_PASSWORD: 'test123456',
      OTP_REDIS_ENABLED: 'true',
      REDIS_URL: `redis://127.0.0.1:${mock.port}/0`,
      REDIS_KEY_PREFIX: 'pftest:',
      REDIS_TIMEOUT_MS: '1500',
      SMTP_HOST: '',
    },
    stdio: 'ignore',
  });
  const req = async (p, { method = 'GET', token = '', key = '', body } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (key) headers.Authorization = `Bearer ${key}`;
    const res = await fetch(`${BASE}${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json };
  };
  try {
    for (let i = 0; i < 80; i++) {
      try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
      await sleep(100);
    }
    const login = await req('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'test123456' } });
    assert.equal(login.status, 200);
    const token = login.json.data.token;
    assert.ok([...mock.data.keys()].some((k) => k.startsWith('pftest:aux:sess:')), '登录会话写入 Redis');
    assert.equal((await req('/api/auth/me', { token })).json.data.user.username, 'admin');

    const sys = await req('/admin/api/system', { token });
    assert.equal(sys.json.data.otp.redisEnabled, true);
    assert.equal(sys.json.data.redisAux.enabled, true);
    assert.equal(sys.json.data.redisAux.reachable, true);

    // 排行榜：首次计算，随后命中 Redis 缓存
    const rk1 = await req('/api/rankings?range=today');
    assert.equal(rk1.status, 200);
    const rk2 = await req('/api/rankings?range=today');
    assert.equal(rk2.status, 200);
    assert.equal(rk2.json.data.fromCache, true);
    assert.ok(mock.data.has('pftest:aux:rank:data:today'), '排行榜结果缓存写入 Redis');

    // 任务队列 + 限流计数：批量任务经 Redis 队列由 worker 处理
    const keyRes = await req('/api/user/keys', { method: 'POST', token, body: { name: 'redis-queue' } });
    assert.equal(keyRes.status, 200);
    const apiKey = keyRes.json.data.secret;
    const sub = await req('/api/v1/media/batch', { method: 'POST', key: apiKey, body: { items: ['https://example.com/redis-aux'] } });
    assert.equal(sub.status, 202);
    const jobId = sub.json.data.jobId;
    let job = null;
    for (let i = 0; i < 50; i++) {
      const s = await req(`/api/v1/media/batch?jobId=${jobId}`, { key: apiKey });
      if (s.json.data?.status === 'done') { job = s.json.data; break; }
      await sleep(120);
    }
    assert.ok(job && job.status === 'done', '队列任务应由 Redis worker 执行完成');
    assert.equal(job.total, 1);
    assert.ok([...mock.data.keys()].some((k) => k.startsWith('pftest:aux:rl:')), '开放接口限流计数写入 Redis');

    // 登出后服务端会话立即失效
    const out = await req('/api/auth/logout', { method: 'POST', token });
    assert.equal(out.status, 200);
    const meAfter = await req('/api/auth/me', { token });
    assert.equal(meAfter.status, 200);
    assert.equal(meAfter.json.data.user, null);
  } finally {
    child.kill('SIGTERM');
    await mock.close().catch(() => {});
    await sleep(300);
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});
