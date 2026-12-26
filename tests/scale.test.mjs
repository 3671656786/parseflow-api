import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-scale-'));
process.env.API_PLATFORM_DATA_DIR = TMP;
const USERS = 50000;
const KEYS = 5000;
const BUCKETS = 16;
const KEY_BUCKETS = 8;

function bucketOf(id, total) {
  const s = String(id || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % total;
}

const users = Array.from({ length: USERS }, (_, i) => ({
  id: `u${i}`, uid: String(10000000 + i), username: `user_${i}`,
  passwordSalt: 's', passwordHash: 'h', credits: 100, createdAt: Date.now(),
}));
for (let b = 0; b < BUCKETS; b++) {
  fs.writeFileSync(path.join(TMP, `db.users.${b}.json`), JSON.stringify(users.filter((u) => bucketOf(u.id, BUCKETS) === b)));
}
const keys = Array.from({ length: KEYS }, (_, i) => ({
  id: `k${i}`, userId: `u${i}`, name: 'k', index: `apk_i${String(i).padStart(6, '0')}`,
  salt: 's', hash: 'h', algo: 'sha256', enabled: true, createdAt: Date.now(),
}));
for (let b = 0; b < KEY_BUCKETS; b++) {
  fs.writeFileSync(path.join(TMP, `db.keys.${b}.json`), JSON.stringify(keys.filter((k) => bucketOf(k.id, KEY_BUCKETS) === b)));
}
fs.writeFileSync(path.join(TMP, 'db.json'), JSON.stringify({ settings: {}, signups: {}, createdAt: Date.now() }));

const store = await import('../src/store.mjs');

test('5 万用户 + 5000 密钥：内存索引查询与分片扣费保持毫秒级', async () => {
  assert.equal(store.db().users.length, USERS);
  assert.equal(store.db().keys.length, KEYS);

  let t = Date.now();
  for (let i = 0; i < 2000; i++) assert.equal(store.getUserById(`u${i * 20}`).id, `u${i * 20}`);
  const byIdMs = Date.now() - t;
  t = Date.now();
  for (let i = 0; i < 2000; i++) assert.equal(store.getUserByName(`user_${i * 20}`).id, `u${i * 20}`);
  const byNameMs = Date.now() - t;
  assert.ok(byIdMs < 300, `getUserById 2000 次耗时 ${byIdMs}ms 应 < 300ms`);
  assert.ok(byNameMs < 300, `getUserByName 2000 次耗时 ${byNameMs}ms 应 < 300ms`);

  t = Date.now();
  for (let i = 0; i < 1000; i++) {
    const r = store.chargeCredits(`u${i}`, 0.5);
    assert.equal(r.ok, true);
  }
  const chargeMs = Date.now() - t;
  assert.equal(store.getUserById('u0').credits, 99.5);
  assert.ok(chargeMs < 3000, `1000 次扣费含落盘耗时 ${chargeMs}ms 应 < 3000ms`);
  store.flushDbSave();

  // 重启（新进程加载分片）后余额与用户数保持一致
  const { spawnSync } = await import('node:child_process');
  const script = `
    const s = await import(${JSON.stringify(new URL('../src/store.mjs', import.meta.url).href)});
    console.log(JSON.stringify({ users: s.db().users.length, keys: s.db().keys.length, u0: s.getUserById('u0').credits, u999: s.getUserById('u999').credits }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
    env: { ...process.env, API_PLATFORM_DATA_DIR: TMP }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const after = JSON.parse(r.stdout.trim());
  assert.equal(after.users, USERS);
  assert.equal(after.keys, KEYS);
  assert.equal(after.u0, 99.5);
  assert.equal(after.u999, 99.5);
  console.log(`[规模基准] 5万用户/5000密钥：查ID 2000次 ${byIdMs}ms · 查用户名 2000次 ${byNameMs}ms · 扣费1000次含落盘 ${chargeMs}ms`);
});

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});
