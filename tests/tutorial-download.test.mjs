import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort } from './free-port.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-zip-'));
let child;

test.before(async () => {
  child = spawn(process.execPath, ['src/main.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env, OTP_REDIS_ENABLED: 'false',
      API_PLATFORM_HOST: '127.0.0.1', API_PLATFORM_PORT: String(PORT),
      API_PLATFORM_DATA_DIR: TMP, API_PLATFORM_ADMIN_PASSWORD: 'test123456',
      API_PLATFORM_TRUSTED_PROXIES: '127.0.0.1',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 100));
  }
});

test.after(() => {
  child?.kill('SIGTERM');
  fs.rmSync(TMP, { recursive: true, force: true });
});

function zipEntryNames(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  assert.ok(eocd >= 0, '应找到 ZIP 中央目录结束记录');
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(off), 0x02014b50, '中央目录项签名应正确');
    const len = buf.readUInt16LE(off + 28);
    const extra = buf.readUInt16LE(off + 30);
    const comment = buf.readUInt16LE(off + 32);
    names.push(buf.subarray(off + 46, off + 46 + len).toString('utf8'));
    off += 46 + len + extra + comment;
  }
  return names;
}

test('一键下载教程 ZIP：含教程/示例/示例插件，每 IP 每小时限 5 次', async () => {
  const get = (ip) => fetch(`${BASE}/api/downloads/tutorials`, { headers: { 'X-Real-IP': ip } });
  const first = await get('203.0.113.11');
  assert.equal(first.status, 200);
  assert.match(first.headers.get('content-disposition') || '', /parseflow-tutorials\.zip/);
  assert.equal(first.headers.get('x-ratelimit-limit'), '5');
  assert.equal(first.headers.get('x-ratelimit-remaining'), '4');
  const buf = Buffer.from(await first.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString('ascii'), 'PK');
  assert.ok(buf.length > 20_000, 'ZIP 应包含实际教程内容');
  const names = zipEntryNames(buf);
  assert.ok(names.length >= 15, 'ZIP 应包含全部 API 教程、示例与插件文件');
  assert.ok(names.some((n) => n.includes('00-新人快速上手.md')), '应包含新人上手教程（UTF-8 文件名）');
  assert.ok(names.some((n) => n.includes('full-example.mjs')), '应包含完整 Node.js 示例');
  assert.ok(names.some((n) => n.includes('GF-plugin-parseflow/index.mjs')), '应包含完整示例插件');
  assert.ok(names.some((n) => n.includes('GF-plugin-parseflow-插件文档.md')), '应包含插件完整文档');
  assert.ok(!names.some((n) => /部署|Ubuntu|Nginx|SMTP/.test(n)), 'ZIP 不应包含部署/运维教程');
  assert.ok(!names.includes('.env.example'), 'ZIP 不应包含服务端环境配置');

  for (let i = 0; i < 4; i++) {
    const r = await get('203.0.113.11');
    assert.equal(r.status, 200);
    await r.arrayBuffer();
  }
  const sixth = await get('203.0.113.11');
  assert.equal(sixth.status, 429);
  const j = await sixth.json();
  assert.equal(j.code, 42905);
  assert.equal(sixth.headers.get('x-ratelimit-remaining'), '0');

  // 不同 IP 不受影响
  const other = await get('203.0.113.22');
  assert.equal(other.status, 200);
  await other.arrayBuffer();
});

test('网站使用教程仅包含 API 调用教程，不含部署与运营文档', async () => {
  const res = await fetch(`${BASE}/api/tutorials?lang=zh-CN`);
  assert.equal(res.status, 200);
  const j = await res.json();
  const names = (j.data?.items || []).map((x) => x.name);
  assert.ok(names.length > 0);
  assert.ok(!names.some((n) => /部署|快速开始|SMTP|运营/.test(n)), '教程列表不应包含部署/运营文档');
  assert.ok(names.includes('00-新人快速上手.md'));
  assert.ok(names.includes('02-API对接与多语言示例.md'));
});
