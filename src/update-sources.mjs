/**
 * 更新下载源：GitHub 直链 / GitHub API / gh-proxy.com 代理加速
 * - 自动 ping 测速，选择延迟最低的可用源
 * - 无 Release 发布包的仓库自动识别并回退 Git 源码更新
 */
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

export const UPDATE_REPO = '3671656786/parseflow-api';
export const GH_PROXY = 'https://gh-proxy.com/';

/** 在线更新白名单：仅允许官方仓库、白名单下载源与白名单主机 */
export const ALLOWED_UPDATE_REPOS = new Set(['3671656786/parseflow-api']);
export const ALLOWED_UPDATE_HOSTS = new Set(['github.com', 'api.github.com', 'gh-proxy.com']);

export const UPDATE_SOURCES = [
  { id: 'auto', label: '自动（延迟最低）', kind: 'auto', description: '自动 ping 全部下载源，优先使用延迟最低的可用源' },
  { id: 'github', label: 'GitHub 直链', kind: 'git', description: 'https://github.com/3671656786/parseflow-api' },
  { id: 'githubapi', label: 'GitHub API', kind: 'api', description: 'https://api.github.com/repos/3671656786/parseflow-api' },
  { id: 'ghproxy', label: 'gh-proxy.com 代理', kind: 'proxy', description: 'https://gh-proxy.com/ 加速访问 GitHub 与 Release 下载' },
];

export const SOURCE_IDS = new Set(UPDATE_SOURCES.map((s) => s.id));
export const CONCRETE_SOURCE_IDS = ['github', 'githubapi', 'ghproxy'];

export function assertAllowedUpdateSource(source) {
  if (!SOURCE_IDS.has(String(source || ''))) {
    throw Object.assign(new Error(`下载源不在白名单：${source}（允许：${[...SOURCE_IDS].join(' / ')}）`), { status: 400 });
  }
  return String(source);
}

export function assertAllowedUpdateRepo(repo = UPDATE_REPO) {
  const key = String(repo || '').trim().toLowerCase();
  if (!ALLOWED_UPDATE_REPOS.has(key)) {
    throw Object.assign(new Error(`更新仓库不在白名单：${repo}`), { status: 403 });
  }
  return UPDATE_REPO;
}

export function assertAllowedUpdateUrl(url) {
  let host;
  try { host = new URL(String(url || '')).hostname.toLowerCase(); } catch {
    throw Object.assign(new Error(`更新地址非法：${url}`), { status: 403 });
  }
  if (!ALLOWED_UPDATE_HOSTS.has(host)) {
    throw Object.assign(new Error(`更新主机不在白名单：${host}`), { status: 403 });
  }
  return String(url);
}

export function proxyUrl(url) {
  return GH_PROXY + assertAllowedUpdateUrl(url).replace(/^\/+/, '');
}

export function githubUrl(repo = UPDATE_REPO) {
  return `https://github.com/${assertAllowedUpdateRepo(repo)}`;
}
export function githubApiUrl(repo = UPDATE_REPO) {
  return `https://api.github.com/repos/${assertAllowedUpdateRepo(repo)}`;
}

/** 返回各下载源的测速地址与 Git 远端地址 */
export function sourceEndpoints(source, repo = UPDATE_REPO) {
  assertAllowedUpdateSource(source);
  const gh = githubUrl(repo);
  const api = githubApiUrl(repo);
  switch (source) {
    case 'ghproxy':
      return { ping: proxyUrl(gh), releaseApi: proxyUrl(`${api}/releases/latest`), gitRemote: proxyUrl(`${gh}.git`), label: 'gh-proxy.com 代理' };
    case 'githubapi':
      return { ping: api, releaseApi: `${api}/releases/latest`, gitRemote: `${gh}.git`, label: 'GitHub API' };
    case 'github':
    default:
      return { ping: gh, releaseApi: `${api}/releases/latest`, gitRemote: `${gh}.git`, label: 'GitHub 直链' };
  }
}

/** 根据下载源重写 Release 附件下载地址 */
export function assetDownloadUrl(source, asset, repo = UPDATE_REPO, tag = '') {
  assertAllowedUpdateSource(source);
  assertAllowedUpdateRepo(repo);
  const browser = String(asset?.browser_download_url || '');
  if (source === 'ghproxy') return proxyUrl(browser || `${githubUrl(repo)}/releases/download/${tag}/${asset?.name || ''}`);
  if (source === 'githubapi' && asset?.id) return `${githubApiUrl(repo)}/releases/assets/${asset.id}`;
  return browser || `${githubUrl(repo)}/releases/download/${tag}/${asset?.name || ''}`;
}

/** 并发 ping 各下载源，返回按延迟排序的结果与推荐源 */
export async function pingUpdateSources({ timeoutMs = 3000, repo = UPDATE_REPO, fetchImpl = fetch } = {}) {
  assertAllowedUpdateRepo(repo);
  const checkedAt = Date.now();
  const results = await Promise.all(CONCRETE_SOURCE_IDS.map(async (id) => {
    const ep = sourceEndpoints(id, repo);
    const meta = UPDATE_SOURCES.find((s) => s.id === id);
    const started = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(ep.ping, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'text/html,application/json', 'User-Agent': 'ParseFlow-UpdateChecker' },
        signal: ctrl.signal,
      });
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      const ok = res.status < 500;
      return { id, label: meta.label, url: ep.ping, ok, status: res.status, latencyMs: Date.now() - started, error: ok ? '' : `HTTP ${res.status}` };
    } catch (e) {
      return { id, label: meta.label, url: ep.ping, ok: false, status: 0, latencyMs: Date.now() - started, error: e?.name === 'TimeoutError' || e?.name === 'AbortError' ? '超时' : (e?.message || String(e)) };
    } finally {
      clearTimeout(timer);
    }
  }));
  results.sort((a, b) => (Number(b.ok) - Number(a.ok)) || (a.latencyMs - b.latencyMs));
  const fastest = results.find((r) => r.ok);
  return {
    checkedAt,
    sources: results,
    recommended: fastest?.id || 'github',
    reachable: Boolean(fastest),
  };
}

/** 解析下载源（auto 时自动测速选最低延迟） */
export async function resolveSource(source = 'auto', { repo = UPDATE_REPO, pingResult = null, fetchImpl = fetch } = {}) {
  assertAllowedUpdateRepo(repo);
  assertAllowedUpdateSource(source);
  if (CONCRETE_SOURCE_IDS.includes(source)) return source;
  const ping = pingResult || await pingUpdateSources({ repo, fetchImpl });
  return ping.recommended || 'github';
}

/** 获取仓库最新 Release；无发布包时明确返回 hasRelease:false，供上层回退 Git 源码更新 */
export async function fetchLatestRelease({ source = 'auto', repo = UPDATE_REPO, timeoutMs = 10000, pingResult = null, fetchImpl = fetch } = {}) {
  const resolved = await resolveSource(source, { repo, pingResult, fetchImpl });
  assertAllowedUpdateRepo(repo);
  const ep = sourceEndpoints(resolved, repo);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(ep.releaseApi, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ParseFlow-UpdateChecker' },
      signal: ctrl.signal,
    });
    if (res.status === 404) {
      return { hasRelease: false, reason: '该仓库没有发布包（Release），将使用 Git 源码更新', source: resolved };
    }
    if (!res.ok) {
      return { hasRelease: false, reason: `Release 查询失败（HTTP ${res.status}），将使用 Git 源码更新`, source: resolved };
    }
    const json = await res.json().catch(() => null);
    if (!json || !json.tag_name) {
      return { hasRelease: false, reason: '仓库暂无 Release 发布包，将使用 Git 源码更新', source: resolved };
    }
    const assets = Array.isArray(json.assets) ? json.assets : [];
    if (!assets.length) {
      return { hasRelease: false, tag: json.tag_name, reason: '最新 Release 没有可下载附件，将使用 Git 源码更新', source: resolved };
    }
    return {
      hasRelease: true,
      source: resolved,
      tag: json.tag_name,
      name: json.name || json.tag_name,
      publishedAt: json.published_at || '',
      assets: assets.map((a) => ({
        name: a.name,
        size: a.size || 0,
        url: assetDownloadUrl(resolved, a, repo, json.tag_name),
      })),
    };
  } catch (e) {
    return { hasRelease: false, reason: `Release 查询不可用（${e?.message || String(e)}），将使用 Git 源码更新`, source: resolved };
  } finally {
    clearTimeout(timer);
  }
}

/** 根据下载源生成 git fetch 参数与比较引用 */
export function gitFetchSpec(source = 'auto', branch = 'main', repo = UPDATE_REPO) {
  assertAllowedUpdateRepo(repo);
  assertAllowedUpdateSource(source);
  const ep = CONCRETE_SOURCE_IDS.includes(source) ? sourceEndpoints(source, repo) : null;
  if (ep) return { args: ['fetch', ep.gitRemote, branch], ref: 'FETCH_HEAD', source: source };
  return { args: ['fetch', 'origin', branch], ref: `origin/${branch}`, source: 'auto' };
}

/** 流式下载 Release 附件到指定文件 */
export async function downloadAsset({ url, dest, timeoutMs = 120000, fetchImpl = fetch }) {
  assertAllowedUpdateUrl(url);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: 'GET', signal: ctrl.signal, headers: { 'User-Agent': 'ParseFlow-UpdateChecker' } });
    if (!res.ok || !res.body) throw new Error(`下载失败：HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
    const stat = fs.statSync(dest);
    return { ok: true, file: dest, bytes: stat.size };
  } finally {
    clearTimeout(timer);
  }
}
