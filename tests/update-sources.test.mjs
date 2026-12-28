import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  UPDATE_SOURCES, GH_PROXY, ALLOWED_UPDATE_REPOS, ALLOWED_UPDATE_HOSTS,
  assertAllowedUpdateSource, assertAllowedUpdateRepo, assertAllowedUpdateUrl,
  proxyUrl, assetDownloadUrl, sourceEndpoints,
  pingUpdateSources, fetchLatestRelease, gitFetchSpec, resolveSource,
} from '../src/update-sources.mjs';

const REPO = '3671656786/parseflow-api';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('下载源清单包含 GitHub 直链 / GitHub API / gh-proxy.com', () => {
  const ids = UPDATE_SOURCES.map((s) => s.id);
  assert.deepEqual(ids, ['auto', 'github', 'githubapi', 'ghproxy']);
  assert.equal(GH_PROXY, 'https://gh-proxy.com/');
  assert.equal(proxyUrl('https://github.com/a/b'), 'https://gh-proxy.com/https://github.com/a/b');
  assert.equal(sourceEndpoints('ghproxy', REPO).gitRemote, 'https://gh-proxy.com/https://github.com/3671656786/parseflow-api.git');
  assert.equal(assetDownloadUrl('ghproxy', { browser_download_url: 'https://github.com/a/b/releases/download/v1/x.zip' }, REPO, 'v1'),
    'https://gh-proxy.com/https://github.com/a/b/releases/download/v1/x.zip');
  assert.equal(assetDownloadUrl('githubapi', { id: 42, browser_download_url: 'https://github.com/a/b/releases/download/v1/x.zip' }, REPO),
    'https://api.github.com/repos/3671656786/parseflow-api/releases/assets/42');
  assert.deepEqual(gitFetchSpec('ghproxy', 'main', REPO).args, ['fetch', 'https://gh-proxy.com/https://github.com/3671656786/parseflow-api.git', 'main']);
  assert.equal(gitFetchSpec('auto', 'main', REPO).ref, 'origin/main');
});

test('自动 ping 延迟并按最快可用源排序', async () => {
  const delays = { 'https://github.com/3671656786/parseflow-api': 400, 'https://api.github.com/repos/3671656786/parseflow-api': 120, 'https://gh-proxy.com/https://github.com/3671656786/parseflow-api': 40 };
  const mockFetch = async (url) => {
    await new Promise((r) => setTimeout(r, delays[url] ?? 10));
    return { status: 200, ok: true, body: { cancel() {} } };
  };
  const res = await pingUpdateSources({ fetchImpl: mockFetch });
  assert.equal(res.reachable, true);
  assert.equal(res.recommended, 'ghproxy');
  assert.equal(res.sources[0].id, 'ghproxy');
  assert.equal(await resolveSource('auto', { pingResult: res, fetchImpl: mockFetch }), 'ghproxy');
  assert.equal(await resolveSource('github', { fetchImpl: mockFetch }), 'github');
});

test('无 Release 发布包的仓库返回 hasRelease:false 并回退 Git 源码更新', async () => {
  const mockFetch = async (url) => {
    if (url.includes('/releases/latest')) return { status: 404, ok: false, json: async () => ({}) };
    return { status: 200, ok: true, body: { cancel() {} } };
  };
  const r = await fetchLatestRelease({ source: 'auto', fetchImpl: mockFetch, pingResult: { reachable: true, recommended: 'github', sources: [] } });
  assert.equal(r.hasRelease, false);
  assert.match(r.reason, /没有发布包|暂无 Release/);
  assert.equal(r.source, 'github');

  const okFetch = async (url) => {
    if (url.includes('/releases/latest')) return {
      status: 200, ok: true,
      json: async () => ({ tag_name: 'v1.2.3', name: 'v1.2.3', assets: [{ name: 'app.zip', size: 10, browser_download_url: 'https://github.com/a/b/releases/download/v1.2.3/app.zip' }] }),
    };
    return { status: 200, ok: true, body: { cancel() {} } };
  };
  const has = await fetchLatestRelease({ source: 'ghproxy', fetchImpl: okFetch });
  assert.equal(has.hasRelease, true);
  assert.equal(has.tag, 'v1.2.3');
  assert.equal(has.assets[0].url, 'https://gh-proxy.com/https://github.com/a/b/releases/download/v1.2.3/app.zip');
});

test('在线更新白名单：仅允许官方仓库 / 白名单下载源 / 白名单主机', () => {
  assert.ok(ALLOWED_UPDATE_REPOS.has(REPO));
  assert.deepEqual([...ALLOWED_UPDATE_HOSTS].sort(), ['api.github.com', 'gh-proxy.com', 'github.com']);
  for (const id of ['auto', 'github', 'githubapi', 'ghproxy']) assert.equal(assertAllowedUpdateSource(id), id);
  assert.throws(() => assertAllowedUpdateSource('evil'), /下载源不在白名单/);
  assert.throws(() => assertAllowedUpdateRepo('attacker/evil'), /更新仓库不在白名单/);
  assert.throws(() => assertAllowedUpdateUrl('https://evil.example.com/x.zip'), /更新主机不在白名单/);
  assert.throws(() => proxyUrl('https://evil.example.com/x.zip'), /更新主机不在白名单/);
  assert.throws(() => assetDownloadUrl('ghproxy', { browser_download_url: 'https://evil.example.com/x.zip' }, REPO), /更新主机不在白名单/);
  assert.throws(() => gitFetchSpec('auto', 'main', 'attacker/evil'), /更新仓库不在白名单/);
});

test('备份默认保留最新 14 份，超出自动删除且份数可修改（独立数据目录）', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-backups-'));
  try {
    const maint = pathToFileURL(path.join(ROOT, 'src', 'maintenance.mjs')).href;
    const code = `import { backupData, listBackups, DEFAULT_MAX_BACKUPS } from ${JSON.stringify(maint)};
      for (let i = 0; i < 17; i++) backupData();
      const def = { max: DEFAULT_MAX_BACKUPS, listed: listBackups().length };
      for (let i = 0; i < 4; i++) backupData({ maxBackups: 3 });
      console.log(JSON.stringify({ def, custom: listBackups().length }));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: ROOT, encoding: 'utf8',
      env: { ...process.env, API_PLATFORM_DATA_DIR: tmp },
    });
    assert.equal(r.status, 0, r.stderr);
    const d = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.equal(d.def.max, 14);
    assert.equal(d.def.listed, 14);
    assert.equal(d.custom, 3);
    const dirs = fs.readdirSync(path.join(tmp, 'backup')).filter((x) => /^\d{4}-\d{2}-\d{2}T/.test(x));
    assert.equal(dirs.length, 3);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('在线更新支持归一化行尾差异与 --reset-scripts 安全回退', () => {
  const maint = fs.readFileSync(new URL('../src/maintenance.mjs', import.meta.url), 'utf8');
  const ctrl = fs.readFileSync(new URL('../scripts/control.js', import.meta.url), 'utf8');
  assert.match(maint, /--ignore-space-at-eol/);
  assert.match(maint, /--reset-scripts/);
  assert.match(maint, /core\.filemode/);
  assert.match(ctrl, /--reset-scripts/);
});
