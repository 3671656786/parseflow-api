import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-uid-'));
process.env.API_PLATFORM_DATA_DIR = TMP;

test('用户唯一 8 位数字 UID：历史数据补齐、冲突修复、新建不重复', async () => {
  fs.writeFileSync(path.join(TMP, 'db.json'), JSON.stringify({
    settings: {},
    users: [
      { id: 'a1', username: 'legacy1', passwordSalt: 'x', passwordHash: 'y', credits: 0 },
      { id: 'a2', username: 'legacy2', passwordSalt: 'x', passwordHash: 'y', uid: '12345678', credits: 0 },
      { id: 'a3', username: 'legacy3', passwordSalt: 'x', passwordHash: 'y', uid: '12345678', credits: 0 },
      { id: 'a4', username: 'legacy4', passwordSalt: 'x', passwordHash: 'y', uid: '87654321', credits: 0 },
    ],
  }));
  const store = await import('../src/store.mjs');
  const d = store.db();
  const uids = d.users.map((u) => u.uid);
  assert.equal(uids.length, 4);
  assert.ok(uids.every((u) => /^\d{8}$/.test(u)), '所有 UID 均为 8 位数字');
  assert.equal(new Set(uids).size, 4, 'UID 不重复');
  assert.equal(d.users.find((u) => u.id === 'a4').uid, '87654321', '已有合法 UID 保持不变');

  const persistedUsers = [];
  for (let i = 0; i < 16; i++) {
    const f = path.join(TMP, 'users', 'shards', `db.users.${i}.json`);
    if (fs.existsSync(f)) persistedUsers.push(...JSON.parse(fs.readFileSync(f, 'utf8')));
  }
  assert.deepEqual(persistedUsers.map((u) => u.uid), uids, '补齐结果已持久化到用户分片');

  for (let i = 0; i < 20; i++) {
    const created = store.createUser({ username: `uiduser_${i}`, password: 'secret123' });
    assert.match(created.uid, /^\d{8}$/);
    assert.equal(store.publicUserView(created).uid, created.uid);
  }
  const allUids = store.db().users.map((u) => u.uid);
  assert.equal(new Set(allUids).size, allUids.length, '新建用户 UID 全局唯一');
});

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
});
