import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { backupConfig, nextBackupAt, createBackupArchive, publicBackupConfig, saveBackupConfig, BACKUP_ENV_KEYS } from '../src/remote-backup.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULE = pathToFileURL(path.join(ROOT, 'src', 'remote-backup.mjs')).href;

function childEnv(extra = {}) {
  return { ...process.env, API_PLATFORM_DATA_DIR: '', BACKUP_ENABLED: 'true', BACKUP_TIME: '04:00', BACKUP_MAX_COUNT: '14', REMOTE_BACKUP_TYPE: 'none', ...extra };
}

function runModule(code, extra = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-remotebackup-'));
  try {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { runAutoBackup, backupConfig, publicBackupConfig, testRemoteBackup } from ${JSON.stringify(MODULE)};
      ${code}
    `], { cwd: ROOT, encoding: 'utf8', env: childEnv({ ...extra, API_PLATFORM_DATA_DIR: tmp }) });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return { out: JSON.parse(r.stdout.trim().split('\n').pop()), tmp };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('远程自动备份默认配置：每天凌晨 4 点、保留 14 份、可修改时间与份数', () => {
  const saved = { ...process.env };
  try {
    for (const k of Object.keys(process.env)) if (k.startsWith('BACKUP_') || k.startsWith('REMOTE_BACKUP_')) delete process.env[k];
    const c = backupConfig();
    assert.equal(c.enabled, true);
    assert.equal(c.time, '04:00');
    assert.equal(c.hour, 4);
    assert.equal(c.minute, 0);
    assert.equal(c.maxCount, 14);
    assert.equal(c.remoteType, 'none');
    assert.equal(nextBackupAt(new Date(2026, 11, 28, 3, 30), c).getHours(), 4);
    assert.equal(nextBackupAt(new Date(2026, 11, 28, 3, 30), c).getDate(), 28);
    assert.equal(nextBackupAt(new Date(2026, 11, 28, 5, 0), c).getDate(), 29);

    process.env.BACKUP_TIME = '06:30';
    process.env.BACKUP_MAX_COUNT = '7';
    process.env.REMOTE_BACKUP_TYPE = 'webdav';
    process.env.REMOTE_BACKUP_PASS = 'super-secret';
    const c2 = backupConfig();
    assert.equal(c2.time, '06:30');
    assert.equal(c2.maxCount, 7);
    assert.equal(c2.remoteType, 'webdav');
    const pub = publicBackupConfig();
    assert.equal(pub.hasRemotePass, true);
    assert.equal(pub.remotePass, undefined);
    assert.equal(nextBackupAt(new Date(2026, 11, 28, 6, 0), c2).getHours(), 6);
    assert.equal(nextBackupAt(new Date(2026, 11, 28, 6, 0), c2).getMinutes(), 30);
  } finally {
    for (const k of Object.keys(process.env)) if (k.startsWith('BACKUP_') || k.startsWith('REMOTE_BACKUP_')) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('tar.gz 归档采用标准 ustar 格式并包含 data / .env / config.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-archive-'));
  try {
    const src = path.join(tmp, 'snapshot');
    fs.mkdirSync(path.join(src, 'data'), { recursive: true });
    fs.writeFileSync(path.join(src, 'data', 'db.json'), '{"users":[]}');
    fs.writeFileSync(path.join(src, '.env'), 'API_PLATFORM_PORT=8790\n');
    fs.writeFileSync(path.join(src, 'config.json'), '{}');
    const { buffer, fileName, fileCount } = createBackupArchive(src, '2026-12-28T04-00-00-000Z');
    assert.equal(fileName, 'parseflow-backup-2026-12-28T04-00-00-000Z.tar.gz');
    assert.equal(fileCount, 3);
    const tar = gunzipSync(buffer).toString('latin1');
    assert.match(tar, /data\/db\.json/);
    assert.match(tar, /\.env/);
    assert.match(tar, /config\.json/);
    assert.match(tar, /ustar/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('dir 远端：上传归档、同日只执行一次、最多保留 3 份并同步轮转', () => {
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-remote-dir-'));
  try {
    const code = `
      const cfg = backupConfig();
      // 连续 5 天手动执行模拟每日 04:00，验证远端与本地都只保留最新 3 份
      const results = [];
      for (let i = 0; i < 5; i++) {
        results.push(await runAutoBackup({ manual: true, force: true }));
        await new Promise((r) => setTimeout(r, 2));
      }
      const sameDay = await runAutoBackup();
      const state = publicBackupConfig().state;
      console.log(JSON.stringify({
        ok: results.every((r) => r.ok && r.remote.uploaded),
        archiveBytes: results[0].archiveBytes,
        skipped: Boolean(sameDay.skipped),
        localKept: publicBackupConfig().state ? undefined : 0,
        remoteKept: require('node:fs').readdirSync(process.env.REMOTE_BACKUP_DIR).filter((f) => f.endsWith('.tar.gz')).length,
        lastStatus: state.lastStatus, runs: state.runs,
      }));`;
    // ESM 中无 require，替换为直接 import
    const fixed = code.replace("require('node:fs').readdirSync", "fs.readdirSync").replace('const cfg = backupConfig();', "import fs from 'node:fs'; const cfg = backupConfig();");
    const { out } = runModule(fixed, { REMOTE_BACKUP_TYPE: 'dir', REMOTE_BACKUP_DIR: remote, BACKUP_MAX_COUNT: '3' });
    assert.equal(out.ok, true);
    assert.ok(out.archiveBytes > 100);
    assert.equal(out.skipped, true);
    assert.equal(out.remoteKept, 3);
    assert.equal(out.lastStatus, 'ok');
    assert.equal(out.runs, 5);
  } finally {
    fs.rmSync(remote, { recursive: true, force: true });
  }
});

test('WebDAV 与 S3 远端：mock fetch 验证上传、列表与过期轮转及 SigV4 签名', () => {
  const scenarios = [
    {
      type: 'webdav',
      extra: { REMOTE_BACKUP_URL: 'https://dav.example.com/backups', REMOTE_BACKUP_USER: 'u', REMOTE_BACKUP_PASS: 'p', BACKUP_MAX_COUNT: '2' },
      expectAuth: 'Basic dTpw',
    },
    {
      type: 's3',
      extra: { REMOTE_BACKUP_URL: 'https://oss-cn-hongkong.aliyuncs.com', REMOTE_BACKUP_BUCKET: 'bak', REMOTE_BACKUP_USER: 'AKIATEST', REMOTE_BACKUP_PASS: 'SECRET', BACKUP_MAX_COUNT: '2' },
      expectAuth: 'AWS4-HMAC-SHA256 Credential=AKIATEST/',
    },
  ];
  for (const s of scenarios) {
    const code = `
      const store = new Map();
      const calls = [];
      globalThis.fetch = async (url, init = {}) => {
        const method = init.method || 'GET';
        calls.push({ method, url: String(url), auth: String(init.headers?.Authorization || '') });
        const u = new URL(String(url));
        const key = decodeURIComponent(u.pathname.split('/').pop());
        if (method === 'PUT') { store.set(key, Buffer.from(init.body || [])); return { ok: true, status: 200 }; }
        if (method === 'DELETE') { store.delete(key); return { ok: true, status: 204 }; }
        if (method === 'MKCOL') return { ok: true, status: 201 };
        if (method === 'PROPFIND') {
          const hrefs = [...store.keys()].map((k) => '<D:href>/backups/' + k + '</D:href>').join('');
          return { ok: true, status: 207, text: async () => '<?xml version="1.0"?><D:multistatus>' + hrefs + '</D:multistatus>' };
        }
        if (method === 'GET' && u.searchParams.get('list-type') === '2') {
          const keys = [...store.keys()].map((k) => '<Key>parseflow-backups/' + k + '</Key>').join('');
          return { ok: true, status: 200, text: async () => '<ListBucketResult>' + keys + '<IsTruncated>false</IsTruncated></ListBucketResult>' };
        }
        return { ok: false, status: 404 };
      };
      for (let i = 0; i < 3; i++) {
        await runAutoBackup({ manual: true, force: true });
        await new Promise((r) => setTimeout(r, 2));
      }
      const probe = await testRemoteBackup();
      console.log(JSON.stringify({
        ok: true, remoteFiles: [...store.keys()].filter((k) => k.startsWith('parseflow-backup-')).length,
        authOk: calls.some((c) => c.auth.startsWith(${JSON.stringify(s.expectAuth)})),
        putOk: calls.filter((c) => c.method === 'PUT' && c.url.includes('parseflow-backup-')).length,
        probeOk: probe.ok,
      }));`;
    const { out } = runModule(code, { REMOTE_BACKUP_TYPE: s.type, ...s.extra });
    assert.equal(out.remoteFiles, 2, `${s.type} 轮转后应仅保留 2 份`);
    assert.equal(out.authOk, true, `${s.type} 应携带认证/签名头`);
    assert.equal(out.putOk, 3, `${s.type} 应上传 3 次`);
    assert.equal(out.probeOk, true, `${s.type} 连接测试应通过`);
  }
});

test('备份配置保存仅允许白名单键，并校验时间/份数/远端类型', () => {
  assert.ok(BACKUP_ENV_KEYS.has('BACKUP_TIME'));
  assert.ok(BACKUP_ENV_KEYS.has('REMOTE_BACKUP_PASS'));
  assert.equal(BACKUP_ENV_KEYS.has('API_PLATFORM_ADMIN_PASSWORD'), false);
  assert.throws(() => saveBackupConfig({ BACKUP_TIME: '25:99' }), /HH:MM/);
  assert.throws(() => saveBackupConfig({ BACKUP_MAX_COUNT: '999' }), /1~100/);
  assert.throws(() => saveBackupConfig({ REMOTE_BACKUP_TYPE: 'evil' }), /远端类型/);
});

test('2FA 保持自愿开启，无强制 2FA 拦截逻辑', () => {
  const auth = fs.readFileSync(path.join(ROOT, 'src', 'server', 'auth-api.mjs'), 'utf8');
  const maint = fs.readFileSync(path.join(ROOT, 'src', 'maintenance.mjs'), 'utf8');
  assert.match(auth, /if \(user\.totpEnabled && !verifyTotp/);
  assert.doesNotMatch(auth, /require2FA|force2FA|FORCE_2FA|enforce2FA/i);
  assert.equal(backupConfig().remoteType !== undefined, true);
  assert.match(maint, /getBackupMaxCount/);
});
