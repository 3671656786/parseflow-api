import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = path.join(ROOT, 'integrations', 'kakake-plugin', 'GF-plugin-parseflow');

function git(args) {
  return spawnSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: ROOT, encoding: 'utf8' });
}

test('插件与离线 ZIP 纳入版本管理，更新会同步替换；data/ 与 .env 不入库', () => {
  const tracked = git(['ls-files', 'integrations/kakake-plugin/GF-plugin-parseflow']).stdout.trim().split('\n').filter(Boolean);
  assert.ok(tracked.length >= 4, '完整插件文件应被 git 跟踪');
  assert.ok(tracked.includes('integrations/kakake-plugin/GF-plugin-parseflow/index.mjs'));
  assert.ok(tracked.includes('integrations/kakake-plugin/GF-plugin-parseflow/插件文档.md'));
  const zipTracked = git(['ls-files', 'assets/parseflow-tutorials.zip']).stdout.trim();
  assert.equal(zipTracked, 'assets/parseflow-tutorials.zip', '提前打包的 ZIP 应随代码更新');
  assert.equal(git(['ls-files', 'data/']).stdout.trim(), '', 'data/ 不应被 git 跟踪');
  assert.equal(git(['ls-files', '.env']).stdout.trim(), '', '.env 不应被 git 跟踪');
});

test('自动更新仅快进合并代码，不删除或覆盖数据目录', () => {
  const maint = fs.readFileSync(path.join(ROOT, 'src', 'maintenance.mjs'), 'utf8');
  assert.match(maint, /merge.*--ff-only/);
  assert.match(maint, /ls-files.*data\//);
  assert.match(maint, /dataBefore/);
  assert.doesNotMatch(maint, /rmSync\(.*DATA_DIR/);
  const install = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  assert.match(install, /保留 data\/ 与 \.env/);
  assert.doesNotMatch(install, /rm -rf ["']?\$TARGET\/data/);
});

test('插件版本与 ZIP 内源码/文档一致（1.4.1）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'plugin.json'), 'utf8'));
  assert.equal(pkg.version, '1.4.1');
  const zip = fs.readFileSync(path.join(ROOT, 'assets', 'parseflow-tutorials.zip'));
  assert.equal(zip.subarray(0, 2).toString('ascii'), 'PK');
  const names = spawnSync('python', ['-c',
    'import zipfile,sys,json;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip() or "OK");print(json.loads(z.read("示例插件/GF-plugin-parseflow/plugin.json"))["version"]);print("教程/GF-plugin-parseflow-插件文档.md" in z.namelist())',
    path.join(ROOT, 'assets', 'parseflow-tutorials.zip')], { encoding: 'utf8' });
  assert.equal(names.status, 0, names.stderr);
  const [crc, version, hasDoc] = names.stdout.trim().split(/\r?\n/).map((s) => s.trim());
  assert.equal(crc, 'OK');
  assert.equal(version, pkg.version);
  assert.equal(hasDoc, 'True');
});
