import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scryptSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = pathToFileURL(path.join(ROOT, 'src', 'store.mjs')).href;
const IMPORTS = `import path from 'node:path';
import fs from 'node:fs';
import { ACCOUNT_DIR_GROUP_SIZE, accountDirOf, accountFilePath, syncAccountFiles, migrateAccountFilesNow, db, getUserByName, getUserById, saveDb, flushDbSave, markDirty, verifySecret, publicUserView } from ${JSON.stringify(STORE)};`;

function runChild(code, tmp, extra = {}) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `${IMPORTS}\n${code}`], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp, ...extra },
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

function seedUsers(tmp, count) {
  fs.mkdirSync(tmp, { recursive: true });
  const buckets = Array.from({ length: 16 }, () => []);
  const salt = 'fixedsalt';
  const hash = scryptSync('pass123456', salt, 32).toString('hex');
  const users = [];
  for (let no = 1; no <= count; no++) {
    const u = {
      id: 'u' + String(no).padStart(6, '0'),
      no,
      uid: String(10000000 + no),
      username: no === 1 ? 'admin' : `user_${no}`,
      role: no === 1 ? 'admin' : 'user',
      passwordSalt: salt, passwordHash: hash,
      credits: 100, creditLots: [], creditsMigrated: true,
      qps: 0, enabled: true, createdAt: 1700000000000 + no,
      updatedAt: 1700000000000 + no,
    };
    users.push(u);
    let h = 0;
    for (const ch of u.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    buckets[h % 16].push(u);
  }
  fs.writeFileSync(path.join(tmp, 'db.json'), JSON.stringify({ settings: {}, nextUserNo: count + 1 }));
  for (let i = 0; i < 16; i++) fs.writeFileSync(path.join(tmp, `db.users.${i}.json`), JSON.stringify(buckets[i]));
  return users;
}

test('目录划分规则：每 100 个账号一个独立目录，文件名即账号编号', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-acct-rule-'));
  try {
    const out = runChild(`console.log(JSON.stringify({
      size: ACCOUNT_DIR_GROUP_SIZE,
      d1: path.basename(accountDirOf(1)), d100: path.basename(accountDirOf(100)),
      d101: path.basename(accountDirOf(101)), d200: path.basename(accountDirOf(200)),
      d201: path.basename(accountDirOf(201)), d20000: path.basename(accountDirOf(20000)),
      f1: path.basename(accountFilePath(1)), f100: path.basename(accountFilePath(100)),
    }));`, tmp);
    assert.equal(out.size, 100);
    assert.equal(out.d1, '1-100');
    assert.equal(out.d100, '1-100');
    assert.equal(out.d101, '101-200');
    assert.equal(out.d200, '101-200');
    assert.equal(out.d201, '201-300');
    assert.equal(out.d20000, '19901-20000');
    assert.equal(out.f1, '1.json');
    assert.equal(out.f100, '100.json');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('旧扁平账号文件自动迁移至每 100 个一组目录：不丢失、不重复、可重复执行', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-acct-mig-'));
  try {
    const users = seedUsers(tmp, 205);
    // 模拟旧版扁平目录：data/accounts/<编号>.json
    fs.mkdirSync(path.join(tmp, 'accounts', '1-100'), { recursive: true });
    for (const u of users) fs.writeFileSync(path.join(tmp, 'accounts', `${u.no}.json`), JSON.stringify(u));
    // 模拟中断残留 .tmp 与放错目录的文件
    fs.writeFileSync(path.join(tmp, 'accounts', '1.json.tmp'), 'partial');
    fs.writeFileSync(path.join(tmp, 'accounts', '1-100', '150.json'), JSON.stringify(users[149]));

    runChild(`db(); migrateAccountFilesNow(); flushDbSave(); console.log(JSON.stringify({ ok: true }));`, tmp);
    const canonical = path.join(tmp, 'users', 'accounts');
    for (const u of users) {
      const start = Math.floor((u.no - 1) / 100) * 100 + 1;
      const file = path.join(canonical, `${start}-${start + 99}`, `${u.no}.json`);
      assert.ok(fs.existsSync(file), `缺少迁移后的账号文件 ${file}`);
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).id, u.id);
    }
    const flat = fs.existsSync(path.join(tmp, 'accounts'))
      ? fs.readdirSync(path.join(tmp, 'accounts')).filter((f) => /^\d+\.json$/.test(f)) : [];
    assert.equal(flat.length, 0, '旧扁平文件已全部迁移');
    const dirs = fs.readdirSync(canonical).filter((f) => /^\d+-\d+$/.test(f)).sort();
    assert.deepEqual(dirs, ['1-100', '101-200', '201-300']);
    assert.equal(fs.existsSync(path.join(tmp, 'accounts', '1.json.tmp')), false, '残留 .tmp 已清理');

    runChild(`db(); migrateAccountFilesNow(); migrateAccountFilesNow(); flushDbSave(); console.log(JSON.stringify({ ok: true }));`, tmp);
    const totalFiles = dirs.reduce((a, d) => a + fs.readdirSync(path.join(canonical, d)).length, 0);
    assert.equal(totalFiles, 205, '重复执行不产生重复文件');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('并发写入与异常中断：账号文件始终为合法 JSON，主存储与镜像一致', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-acct-conc-'));
  try {
    seedUsers(tmp, 3);
    const out = runChild(`
      for (let i = 0; i < 200; i++) {
        const u = getUserById('u000002');
        u.credits = 100 + i;
        markDirty('users', u);
        if (i % 3 === 0) saveDb();
      }
      flushDbSave();
      fs.writeFileSync(accountDirOf(2) + '/2.json.99999.tmp', '{"credits":');
      console.log(JSON.stringify({ credits: getUserById('u000002').credits }));
    `, tmp);
    assert.equal(out.credits, 299);
    runChild(`db(); migrateAccountFilesNow(); console.log(JSON.stringify({ ok: true }));`, tmp);
    const file = path.join(tmp, 'users', 'accounts', '1-100', '2.json');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).credits, 299);
    assert.equal(fs.readdirSync(path.join(tmp, 'users', 'accounts', '1-100')).filter((f) => f.endsWith('.tmp')).length, 0);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('数万级用户规模：登录核对 < 1 秒，分片后台迁移不阻塞', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-acct-scale-'));
  try {
    seedUsers(tmp, 20000);
    const out = runChild(`
      db();
      const t0 = performance.now();
      const u = getUserByName('user_18999');
      const ok = u && verifySecret('pass123456', u.passwordSalt, u.passwordHash);
      const ms = performance.now() - t0;
      const root = path.join(process.env.API_PLATFORM_DATA_DIR, 'users', 'accounts');
      const started = fs.readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^\\d+-\\d+$/.test(d.name))
        .reduce((a, d) => a + fs.readdirSync(path.join(root, d.name)).length, 0);
      console.log(JSON.stringify({ ok, ms, no: u?.no, view: publicUserView(u).no, started, lastDir: path.basename(accountDirOf(20000)) }));
    `, tmp);
    assert.equal(out.ok, true);
    assert.equal(out.no, 18999);
    assert.equal(out.view, 18999);
    assert.ok(out.ms < 1000, `登录核对耗时 ${out.ms.toFixed(1)}ms 应小于 1000ms`);
    assert.equal(out.lastDir, '19901-20000');
    assert.ok(out.started >= 100, `首批 100 个账号文件应已生成，实际 ${out.started}`);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
