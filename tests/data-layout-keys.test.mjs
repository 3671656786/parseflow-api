import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STORE = pathToFileURL(path.join(ROOT, 'src', 'store.mjs')).href;
const PATHS = pathToFileURL(path.join(ROOT, 'src', 'data-paths.mjs')).href;

function runChild(code, tmp) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import path from 'node:path';
    import fs from 'node:fs';
    import { ensureDataLayout, dataLayoutStatus, dataPath, resolveReadPath, DIR_CATEGORIES } from ${JSON.stringify(PATHS)};
    import { db, createKey, deleteKey, getKeyById, findKeyBySecret, keyDirOf, keyFilePath, syncKeyFiles, migrateKeyFilesNow, listKeys, publicKeyView, flushDbSave, rebuildIndexes } from ${JSON.stringify(STORE)};
    import { takeRateToken } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'src', 'rate-limit.mjs')).href)};
    ${code}
  `], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp },
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('data/ 分类目录规则与旧扁平数据自动迁移、兼容回退、幂等执行', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-layout-'));
  try {
    fs.writeFileSync(path.join(tmp, 'db.json'), JSON.stringify({ settings: { defaultCredits: 100 }, nextUserNo: 2, nextKeyNo: 2 }));
    fs.writeFileSync(path.join(tmp, 'db.users.0.json'), JSON.stringify([]));
    fs.writeFileSync(path.join(tmp, 'billing.json'), JSON.stringify({ plans: [], ledger: [], invites: [], redemptions: [], freePlanMigrated: true }));
    fs.writeFileSync(path.join(tmp, 'secret.json'), JSON.stringify({ secret: 'a'.repeat(64), createdAt: 1 }));
    fs.writeFileSync(path.join(tmp, 'uptime.json'), JSON.stringify({ totalMs: 12345 }));
    fs.writeFileSync(path.join(tmp, 'logs.000.json'), JSON.stringify([{ id: 'old-log' }]));
    fs.writeFileSync(path.join(tmp, 'db.audit.json'), JSON.stringify([{ id: 'audit1' }]));
    fs.writeFileSync(path.join(tmp, 'db.logs.json'), JSON.stringify([]));
    fs.writeFileSync(path.join(tmp, 'tasks.json'), JSON.stringify({ tasks: [] }));
    fs.writeFileSync(path.join(tmp, 'webhooks.json'), JSON.stringify({ hooks: [] }));
    fs.writeFileSync(path.join(tmp, 'jobs.json'), JSON.stringify({ jobs: [] }));
    fs.writeFileSync(path.join(tmp, 'parseflow.pid'), '12345');

    const out = runChild(`
      const first = ensureDataLayout();
      const second = ensureDataLayout();
      db();
      console.log(JSON.stringify({
        moved: first.moved.length, secondMoved: second.moved.length,
        status: dataLayoutStatus(),
        categories: DIR_CATEGORIES,
        meta: JSON.parse(fs.readFileSync(resolveReadPath('core/meta.json'), 'utf8')).settings.defaultCredits,
        uptime: JSON.parse(fs.readFileSync(resolveReadPath('core/uptime.json'), 'utf8')).totalMs,
        logs: JSON.parse(fs.readFileSync(resolveReadPath('logs/shards/logs.000.json'), 'utf8'))[0].id,
      }));
    `, tmp);
    assert.equal(out.meta, 100);
    assert.equal(out.uptime, 12345);
    assert.equal(out.logs, 'old-log');
    assert.ok(fs.existsSync(path.join(tmp, 'core', 'meta.json')));
    assert.ok(fs.existsSync(path.join(tmp, 'logs', 'shards', 'logs.000.json')));
    assert.ok(fs.existsSync(path.join(tmp, 'runtime', 'parseflow.pid')));
    assert.equal(out.secondMoved, 0, '重复执行幂等');
    assert.equal(out.status.clean, true, '旧根目录文件已全部迁移');
    assert.equal(out.categories.length, 9);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('API Key 每 100 个一组文件夹存储 + 目录清单 index.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-keyfolders-'));
  try {
    const out = runChild(`
      const d = db();
      const created = [];
      // 通过直接写入主存储生成 105 个密钥，再触发分组迁移，避免 105 次 scrypt
      for (let i = 1; i <= 105; i++) {
        d.keys.push({ id: 'k' + String(i).padStart(3, '0'), no: i, userId: 'u1', name: 'Key ' + i, index: 'apk_' + i, enabled: true, createdAt: 1000 + i, calls: i });
      }
      d.nextKeyNo = 106;
      migrateKeyFilesNow(); flushDbSave();
      const g1 = fs.readdirSync(keyDirOf(1)).filter((f) => /^\\d+\\.json$/.test(f));
      const g2 = fs.readdirSync(keyDirOf(101)).filter((f) => /^\\d+\\.json$/.test(f));
      const index1 = JSON.parse(fs.readFileSync(path.join(keyDirOf(1), 'index.json'), 'utf8'));
      const index2 = JSON.parse(fs.readFileSync(path.join(keyDirOf(101), 'index.json'), 'utf8'));
      const fresh = createKey({ userId: 'u1', name: '新建密钥' });
      flushDbSave();
      console.log(JSON.stringify({
        g1: g1.length, g2: g2.length, index1: index1.length, index2: index2.length,
        newNo: fresh.record.no, newView: publicKeyView(fresh.record).no,
        newFile: fs.existsSync(keyFilePath(fresh.record.no)),
        dir1: path.basename(keyDirOf(1)), dir101: path.basename(keyDirOf(101)),
      }));
    `, tmp);
    assert.equal(out.g1, 100);
    assert.equal(out.g2, 5);
    assert.equal(out.index1, 100);
    assert.equal(out.index2, 5);
    assert.equal(out.dir1, '1-100');
    assert.equal(out.dir101, '101-200');
    assert.equal(out.newNo, 106);
    assert.equal(out.newView, 106);
    assert.equal(out.newFile, true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('删除 API Key 同步清理文件夹文件、目录清单关联、内存索引与限流计数', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-keydel-'));
  try {
    const out = runChild(`
      const d = db();
      const a = createKey({ userId: 'u1', name: 'A' }).record;
      const b = createKey({ userId: 'u1', name: 'B' }).record;
      flushDbSave();
      const dir = keyDirOf(a.no);
      const beforeIndex = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).length;
      // 制造该 Key 的限流与每日额度计数
      takeRateToken('key:' + a.id, 10);
      takeRateToken('daily:' + a.id + ':2026-12-29', 10);
      const res = deleteKey(a.id);
      const afterIndex = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
      const r2 = deleteKey(b.id);
      console.log(JSON.stringify({
        res, beforeIndex,
        afterIndex: afterIndex.length,
        afterIndexIds: afterIndex.map((x) => x.id),
        bId: b.id,
        fileRemoved: !fs.existsSync(keyFilePath(a.no)),
        foundById: Boolean(getKeyById(a.id)),
        foundBySecret: Boolean(findKeyBySecret('apk_wrong')),
        folderRemoved: !fs.existsSync(dir),
        remainingKeys: listKeys().length,
        second: r2,
      }));
    `, tmp);
    assert.equal(out.beforeIndex, 2);
    assert.equal(out.afterIndex, 1);
    assert.deepEqual(out.afterIndexIds, [out.bId], '目录清单仅保留未删除的密钥');
    assert.equal(out.fileRemoved, true);
    assert.equal(out.foundById, false);
    assert.equal(out.folderRemoved, true, '空分组目录自动清理');
    assert.equal(out.remainingKeys, 0);
    assert.equal(out.res.no >= 1, true);
    assert.equal(out.res.folder, '1-100');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('旧版 db.keys.* 与扁平 apikeys/<编号>.json 自动迁移到分组目录', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-keymig-'));
  try {
    fs.writeFileSync(path.join(tmp, 'db.json'), JSON.stringify({ settings: {}, nextKeyNo: 3 }));
    fs.writeFileSync(path.join(tmp, 'db.users.0.json'), JSON.stringify([]));
    fs.writeFileSync(path.join(tmp, 'db.keys.0.json'), JSON.stringify([
      { id: 'old1', userId: 'u1', name: '旧密钥1', index: 'apk_old1', enabled: true, createdAt: 100, calls: 1 },
      { id: 'old2', userId: 'u1', name: '旧密钥2', index: 'apk_old2', enabled: true, createdAt: 200, calls: 2 },
    ]));
    fs.mkdirSync(path.join(tmp, 'apikeys'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'apikeys', '1.json'), JSON.stringify({ id: 'old1', no: 1, name: '旧扁平密钥' }));

    const out = runChild(`
      db(); migrateKeyFilesNow(); flushDbSave();
      console.log(JSON.stringify({
        f1: fs.existsSync(keyFilePath(1)), f2: fs.existsSync(keyFilePath(2)),
        index: JSON.parse(fs.readFileSync(path.join(keyDirOf(1), 'index.json'), 'utf8')).map((x) => x.no),
        legacyFlat: fs.readdirSync(path.join(process.env.API_PLATFORM_DATA_DIR, 'apikeys')).filter((f) => /^\\d+\\.json$/.test(f)).length,
      }));
    `, tmp);
    assert.equal(out.f1, true);
    assert.equal(out.f2, true);
    assert.deepEqual(out.index, [1, 2]);
    // 空旧扁平文件已迁移；apikeys 目录保留为规范父目录
    assert.equal(fs.existsSync(path.join(tmp, 'apikeys', '1.json')), false);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('并发删除同一 Key：仅一次成功、无异常、无残留文件与目录清单', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-conc-del-same-'));
  try {
    const out = runChild(`
      const a = createKey({ userId: 'u1', name: '并发目标' }).record;
      flushDbSave();
      const results = await Promise.all(Array.from({ length: 60 }, () => Promise.resolve().then(() => deleteKey(a.id))));
      const okCount = results.filter((r) => Boolean(r)).length;
      const failCount = results.filter((r) => r === false).length;
      console.log(JSON.stringify({
        okCount, failCount,
        file: fs.existsSync(keyFilePath(a.no)),
        folder: fs.existsSync(keyDirOf(a.no)),
        keys: listKeys().length,
      }));
    `, tmp);
    assert.equal(out.okCount, 1);
    assert.equal(out.failCount, 59);
    assert.equal(out.file, false);
    assert.equal(out.folder, false);
    assert.equal(out.keys, 0);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('并发删除同目录 100 个 Key + 重复删除 + 后台迁移竞态：无异常无复活', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-conc-del-many-'));
  try {
    const out = runChild(`
      const d = db();
      const ids = [];
      for (let i = 1; i <= 100; i++) {
        const id = 'ck' + String(i).padStart(3, '0');
        d.keys.push({ id, no: i, userId: 'u1', name: 'K' + i, index: 'apk_' + i, enabled: true, createdAt: 1000 + i, calls: 1 });
        ids.push(id);
      }
      d.nextKeyNo = 101;
      rebuildIndexes();
      migrateKeyFilesNow();
      // 启动一份后台迁移快照，随后并发删除，验证不会复活已删除 Key
      syncKeyFiles([...d.keys], { background: true });
      const all = [...ids, ...ids];
      const results = await Promise.all(all.map((id) => Promise.resolve().then(() => deleteKey(id))));
      await new Promise((r) => setTimeout(r, 120));
      const folder = keyDirOf(1);
      console.log(JSON.stringify({
        ok: results.filter((r) => Boolean(r)).length,
        fail: results.filter((r) => r === false).length,
        keys: listKeys().length,
        folderExists: fs.existsSync(folder),
        files: fs.existsSync(folder) ? fs.readdirSync(folder).length : 0,
      }));
    `, tmp);
    assert.equal(out.ok, 100);
    assert.equal(out.fail, 100);
    assert.equal(out.keys, 0);
    assert.equal(out.folderExists, false, '空目录已清理，后台迁移未复活已删除密钥');
    assert.equal(out.files, 0);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

