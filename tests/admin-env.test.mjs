import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = pathToFileURL(path.join(ROOT, 'src', 'store.mjs')).href;

function isolated(code, tmp, extra = {}) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp, ...extra },
  });
}

test('管理员用户名与密码可通过 .env 配置', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-admin-env-'));
  try {
    const r = isolated(`
      import { ensureAdmin, getUserByName, verifySecret } from ${JSON.stringify(STORE)};
      const res = ensureAdmin();
      const u = getUserByName('boss_admin');
      console.log(JSON.stringify({
        username: res.username,
        found: Boolean(u),
        role: u?.role,
        passOk: verifySecret('my-secret-pass', u?.passwordSalt, u?.passwordHash),
      }));
    `, tmp, { API_PLATFORM_ADMIN_USERNAME: 'boss_admin', API_PLATFORM_ADMIN_PASSWORD: 'my-secret-pass' });
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.equal(d.username, 'boss_admin');
    assert.equal(d.found, true);
    assert.equal(d.role, 'admin');
    assert.equal(d.passOk, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('已有管理员账号时，.env 显式配置会同步用户名与密码', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-admin-sync-'));
  try {
    const first = isolated(`
      import { ensureAdmin } from ${JSON.stringify(STORE)};
      console.log(ensureAdmin().username);
    `, tmp, { API_PLATFORM_ADMIN_USERNAME: 'old_admin', API_PLATFORM_ADMIN_PASSWORD: 'old-pass' });
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stdout.trim().split('\n').pop(), 'old_admin');

    const second = isolated(`
      import { ensureAdmin, getUserByName, verifySecret } from ${JSON.stringify(STORE)};
      const r = ensureAdmin();
      const u = getUserByName('fengqirui');
      console.log(JSON.stringify({ synced: r.synced, username: r.username, ok: verifySecret('@Fqr20120612', u?.passwordSalt, u?.passwordHash) }));
    `, tmp, { API_PLATFORM_ADMIN_USERNAME: 'fengqirui', API_PLATFORM_ADMIN_PASSWORD: '@Fqr20120612' });
    assert.equal(second.status, 0, second.stderr);
    const d = JSON.parse(second.stdout.trim().split('\n').pop());
    assert.equal(d.synced, true);
    assert.equal(d.username, 'fengqirui');
    assert.equal(d.ok, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('服务端加密密钥首次部署随机生成并持久化，重启不变化', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-secret-'));
  try {
    const code = `import { getServerSecret } from ${JSON.stringify(STORE)}; console.log(getServerSecret());`;
    const a = isolated(code, tmp);
    assert.equal(a.status, 0, a.stderr);
    const secret = a.stdout.trim().split('\n').pop();
    assert.match(secret, /^[0-9a-f]{64}$/, '应为 32 字节随机十六进制密钥');
    const b = isolated(code, tmp);
    assert.equal(b.stdout.trim().split('\n').pop(), secret, '重启后密钥必须保持不变');
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'core', 'secret.json'), 'utf8'));
    assert.equal(saved.secret, secret);
    assert.ok(saved.createdAt > 0);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('已有 .env 自动补齐 Redis 等可选配置且不覆盖已有值', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-env-merge-'));
  const r = isolated(`
    import fs from 'node:fs';
    import { ensureEnvKeys } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href)};
    fs.writeFileSync(${JSON.stringify(path.join(tmp, '.env'))}, 'API_PLATFORM_PORT=8790\\nOTP_REDIS_ENABLED=true\\nREDIS_URL=redis://:secret@127.0.0.1:6379/0\\n');
    const added = ensureEnvKeys(${JSON.stringify(path.join(tmp, '.env'))}, ${JSON.stringify(path.join(ROOT, '.env.example'))});
    const text = fs.readFileSync(${JSON.stringify(path.join(tmp, '.env'))}, 'utf8');
    console.log(JSON.stringify({ added: added.length, hasRedisHost: /^REDIS_HOST=/m.test(text), keepEnabled: /^OTP_REDIS_ENABLED=true$/m.test(text), keepUrl: /REDIS_URL=redis:\\/\\/:secret/m.test(text) }));
  `, tmp);
  assert.equal(r.status, 0, r.stderr);
  const d = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(d.added > 0);
  assert.equal(d.hasRedisHost, true);
  assert.equal(d.keepEnabled, true);
  assert.equal(d.keepUrl, true);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('重新加载 .env 可即时生效且不改端口/数据目录', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-env-reload-'));
  try {
    const r = isolated(`
      import fs from 'node:fs';
      import { reloadEnvFile } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'config.mjs')).href)};
      fs.writeFileSync(${JSON.stringify(path.join(tmp, '.env'))}, 'API_PLATFORM_PORT=8790\\nOTP_REDIS_ENABLED=true\\nREDIS_URL=redis://:pw@127.0.0.1:6379/0\\n');
      const before = process.env.API_PLATFORM_PORT;
      const res = reloadEnvFile(${JSON.stringify(path.join(tmp, '.env'))});
      console.log(JSON.stringify({ ...res, enabled: process.env.OTP_REDIS_ENABLED, url: process.env.REDIS_URL, portSame: process.env.API_PLATFORM_PORT === before }));
    `, tmp);
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.equal(d.ok, true);
    assert.equal(d.enabled, 'true');
    assert.equal(d.url, 'redis://:pw@127.0.0.1:6379/0');
    assert.equal(d.portSame, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('data/ 与 .env 不入库，自动更新不会覆盖数据目录', () => {
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(gitignore, /^data\/$/m);
  assert.match(gitignore, /^\.env$/m);
  const tracked = spawnSync('git', ['ls-files', 'data/'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(tracked.status, 0);
  assert.equal(tracked.stdout.trim(), '', 'data/ 下不应有被 git 跟踪的文件');
  const maint = fs.readFileSync(path.join(ROOT, 'src', 'maintenance.mjs'), 'utf8');
  assert.match(maint, /ls-files.*data\//);
  assert.match(maint, /merge.*--ff-only/);
});
