import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-gexp-'));
process.env.API_PLATFORM_DATA_DIR = TMP;
const { DEFAULT_GROUP, resolveUserGroup } = await import('../src/pricing.mjs');
const store = await import('../src/store.mjs');
test.after(() => { fs.rmSync(TMP, { recursive: true, force: true }); });
const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');

test('用户组内到期：到期后仅该用户回退默认组，同组其他成员不受影响', () => {
  const settings = {
    defaultQps: 30,
    groups: [{ id: 'vip', name: 'VIP', discount: 0.5, rateLimit: 100, concurrency: 5, expiresAt: 0 }],
  };
  const now = Date.now();
  const expired = { groupId: 'vip', groupExpiresAt: now - 1000 };
  const active = { groupId: 'vip', groupExpiresAt: now + 86400_000 };
  assert.equal(resolveUserGroup(settings, expired, now).id, DEFAULT_GROUP.id);
  assert.equal(resolveUserGroup(settings, active, now).id, 'vip');
  assert.equal(resolveUserGroup(settings, { groupId: 'vip', groupExpiresAt: 0 }, now).id, 'vip');
});

test('用户视图输出 groupId / groupExpiresAt，后台下拉与到期时间可持久化', () => {
  const u = store.createUser({ username: 'gexp_user', password: 'pass123456' });
  store.updateUser(u.id, { groupId: 'vip', groupExpiresAt: 1893456000000 });
  const view = store.publicUserView(store.getUserById(u.id));
  assert.equal(view.groupId, 'vip');
  assert.equal(view.groupExpiresAt, 1893456000000);
});

test('前端提供一键到期下拉与用户级到期时间输入框', () => {
  assert.match(app, /id="groupPreset-\$\{esc\(u\.id\)\}"/);
  assert.match(app, /id="groupExp-\$\{esc\(u\.id\)\}"/);
  assert.match(app, /GROUP_EXP_PRESETS/);
  assert.match(app, /groupExpiresAt/);
  assert.match(app, /data-action="sys-test-redis"/);
});
