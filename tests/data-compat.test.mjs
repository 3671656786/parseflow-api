import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'scripts', 'compat-check.mjs');
const COMPAT = pathToFileURL(path.join(ROOT, 'src', 'data-compat.mjs')).href;
const PATHS = pathToFileURL(path.join(ROOT, 'src', 'data-paths.mjs')).href;
const MAINT = pathToFileURL(path.join(ROOT, 'src', 'maintenance.mjs')).href;

function runCli(args, tmp) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp },
  });
}

function runCode(code, tmp) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { compatReport, detectSchemaVersion, runCompatMigration, verifyCompatibility } from ${JSON.stringify(COMPAT)};
    import { resolveReadPath, dataPath } from ${JSON.stringify(PATHS)};
    import { restoreBackup, backupData } from ${JSON.stringify(MAINT)};
    ${code}
  `], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, API_PLATFORM_DATA_DIR: tmp },
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

function seedV0(tmp) {
  fs.writeFileSync(path.join(tmp, 'db.json'), JSON.stringify({
    settings: { defaultCredits: 1000, globalQps: 123 },
    users: [
      { id: 'uA', username: 'admin', role: 'admin', passwordSalt: 's', passwordHash: 'h', credits: 50000, creditLots: [], createdAt: 1000, enabled: true },
      { id: 'uB', username: 'legacy_user', role: 'user', passwordSalt: 's', passwordHash: 'h', credits: 88, createdAt: 2000, enabled: true },
    ],
    keys: [
      { id: 'k1', userId: 'uB', name: '旧密钥', index: 'apk_11111111', enabled: true, createdAt: 2100, calls: 5 },
    ],
    logs: [{ id: 'l1', at: 2200, userId: 'uB', api: '/api/v1/media/parse', status: 200, ok: true }],
    checkins: { uB: { totalDays: 3 } },
    billing: undefined,
  }));
  fs.writeFileSync(path.join(tmp, 'billing.json'), JSON.stringify({
    freePlanMigrated: true, plans: [{ id: 'free', name: '免费套餐', credits: 500, price: 0, validityDays: 0, enabled: true }],
    ledger: [{ id: 'led1', at: 2200, userId: 'uB', delta: -1, balance: 87, reason: 'API 调用' }],
    invites: [], redemptions: [],
  }));
  fs.writeFileSync(path.join(tmp, 'secret.json'), JSON.stringify({ secret: 'b'.repeat(64), createdAt: 1 }));
  fs.writeFileSync(path.join(tmp, 'uptime.json'), JSON.stringify({ totalMs: 777 }));
}

test('v0 单文件历史数据自动适配到 v2：不丢失、编号补齐、专属目录生成、幂等', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-compat-v0-'));
  try {
    seedV0(tmp);
    const out = runCode(`
      const first = await runCompatMigration();
      const second = await runCompatMigration();
      console.log(JSON.stringify({ first, second, settings: JSON.parse(fs.readFileSync(dataPath('core/meta.json'),'utf8')).settings }));
    `, tmp);
    assert.equal(out.first.ok, true, JSON.stringify(out.first.verification.errors));
    assert.equal(out.first.fromVersion, 0);
    assert.equal(out.first.toVersion, 2);
    assert.ok(out.first.legacyBefore > 0);
    assert.equal(out.first.legacyAfter, 0);
    assert.equal(out.second.ok, true);
    assert.equal(out.second.legacyBefore, 0, '重复迁移幂等');
    assert.equal(out.settings.defaultCredits, 1000);
    assert.equal(out.settings.globalQps, 123);
    assert.ok(fs.existsSync(path.join(tmp, 'users', 'homes', 'uB', 'apikeys', '1-100', '1.json')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'users', 'homes', 'uB', 'billing.json'), 'utf8')).ledger.length, 1);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('v1 根分片 + 11 个日志分片 + 旧扁平目录迁移到 v2，日志裁剪至 2000 条', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-compat-v1-'));
  try {
    fs.writeFileSync(path.join(tmp, 'db.json'), JSON.stringify({ settings: {}, nextUserNo: 3, nextKeyNo: 2 }));
    fs.writeFileSync(path.join(tmp, 'db.users.0.json'), JSON.stringify([
      { id: 'uA', username: 'admin', role: 'admin', passwordSalt: 's', passwordHash: 'h', credits: 100, creditLots: [], createdAt: 100 },
      { id: 'uB', username: 'u1', role: 'user', uid: '12345678', passwordSalt: 's', passwordHash: 'h', credits: 0, createdAt: 200 },
    ]));
    fs.writeFileSync(path.join(tmp, 'db.keys.0.json'), JSON.stringify([
      { id: 'k1', userId: 'uB', name: '老 Key', index: 'apk_22222222', enabled: true, createdAt: 300, calls: 2 },
    ]));
    for (let i = 0; i < 11; i++) {
      const arr = Array.from({ length: 200 }, (_, j) => ({ id: `log${i}_${j}`, at: 1000 + i * 200 + j, userId: 'uB', status: 200, ok: true }));
      fs.writeFileSync(path.join(tmp, `logs.${String(i).padStart(3, '0')}.json`), JSON.stringify(arr));
    }
    fs.writeFileSync(path.join(tmp, 'db.logs.json'), JSON.stringify([]));
    fs.writeFileSync(path.join(tmp, 'db.audit.json'), JSON.stringify([{ action: 'login' }]));
    fs.mkdirSync(path.join(tmp, 'accounts', '1-100'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'accounts', '1-100', '1.json'), JSON.stringify({ id: 'uA', no: 1 }));
    fs.mkdirSync(path.join(tmp, 'apikeys', '1-100'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'apikeys', '1-100', '1.json'), JSON.stringify({ id: 'k1', no: 1, userId: 'uB', name: '老 Key' }));
    fs.mkdirSync(path.join(tmp, 'user-logs'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'user-logs', 'uB.json'), JSON.stringify([{ id: 'personal1' }]));
    fs.writeFileSync(path.join(tmp, 'billing.json'), JSON.stringify({ freePlanMigrated: true, plans: [], ledger: [], invites: [], redemptions: [] }));

    const out = runCode(`console.log(JSON.stringify(await runCompatMigration()));`, tmp);
    assert.equal(out.ok, true, JSON.stringify(out.verification.errors));
    assert.equal(out.fromVersion, 1);
    assert.equal(out.legacyAfter, 0);
    const logFiles = fs.readdirSync(path.join(tmp, 'logs', 'shards')).filter((f) => /^logs\.\d{3}\.json$/.test(f));
    assert.equal(logFiles.length, 10, '最多保留 10 个日志分片');
    assert.equal(fs.existsSync(path.join(tmp, 'logs.010.json')), false, '第 11 个分片已清理');
    assert.equal(fs.existsSync(path.join(tmp, 'users', 'homes', 'uB', 'logs.json')), true, '个人日志迁入专属目录');
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, 'users', 'homes', 'uB', 'apikeys', '1-100', '1.json'), 'utf8')).id, 'k1');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('旧版备份恢复自动适配到 v2 且管理员视图完整', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-compat-bak-'));
  try {
    seedV0(tmp);
    const snapshot = runCode(`backupData(); console.log(JSON.stringify({ ok: true }));`, tmp);
    assert.equal(snapshot.ok, true);
    const backupName = fs.readdirSync(path.join(tmp, 'backup')).find((x) => /^\d{4}-/.test(x));
    fs.rmSync(path.join(tmp, 'db.json'));
    fs.rmSync(path.join(tmp, 'billing.json'));
    fs.rmSync(path.join(tmp, 'secret.json'));
    fs.rmSync(path.join(tmp, 'uptime.json'));
    const out = runCode(`console.log(JSON.stringify({ restore: restoreBackup(${JSON.stringify(backupName)}), compat: await runCompatMigration() }));`, tmp);
    assert.equal(out.restore.ok, true);
    assert.equal(out.compat.ok, true, JSON.stringify(out.compat.verification.errors));
    assert.equal(out.compat.verification.checks.find((c) => c.name === 'admin_no_1').ok, true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('损坏 JSON 与残留旧路径回退读取能被准确识别', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-compat-bad-'));
  try {
    fs.mkdirSync(path.join(tmp, 'core'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'core', 'meta.json'), '{"broken":');
    fs.writeFileSync(path.join(tmp, 'uptime.json'), JSON.stringify({ totalMs: 4321 }));
    const out = runCode(`
      const r = compatReport();
      console.log(JSON.stringify({ invalid: r.invalidJson, fallback: JSON.parse(fs.readFileSync(resolveReadPath(dataPath('core/uptime.json')), 'utf8')).totalMs }));
    `, tmp);
    assert.deepEqual(out.invalid, ['core/meta.json']);
    assert.equal(out.fallback, 4321, '规范文件缺失时回退读取旧根目录文件');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('CLI 检查与 --migrate --json 可用且退出码正确', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-compat-cli-'));
  try {
    seedV0(tmp);
    const before = runCli(['--json'], tmp);
    assert.equal(before.status, 1, 'v0 未迁移时检查应报未通过');
    assert.equal(JSON.parse(before.stdout).report.version, 0);
    const mig = runCli(['--migrate', '--json'], tmp);
    assert.equal(mig.status, 0, mig.stderr || mig.stdout);
    const res = JSON.parse(mig.stdout);
    assert.equal(res.ok, true);
    assert.equal(res.toVersion, 2);
    const after = runCli([], tmp);
    assert.equal(after.status, 0);
    assert.match(after.stdout, /数据兼容校验通过/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
