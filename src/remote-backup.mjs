/**
 * 远程自动备份：
 * - 每天凌晨 04:00（可修改）自动备份一次 data/ + .env + config.json
 * - 本地与远端均保留最新 14 份（可修改），超出自动轮转删除
 * - 远端支持：none（仅本地）/ dir（远端挂载目录）/ webdav / s3（S3 兼容对象存储）/ ssh（scp/ssh 密钥）
 * - 状态写入 data/backup-state.json，不包含任何密钥或密码明文
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { ROOT, reloadEnvFile } from './config.mjs';
import { dataPath, resolveReadPath, resolveWritePath } from './data-paths.mjs';
import { backupData } from './maintenance.mjs';
import { writeJsonAtomic } from './fs-util.mjs';

const STATE_FILE = dataPath('core/backup-state.json');
const ARCHIVE_RE = /^parseflow-backup-(\d{4}-\d{2}-\d{2}T[\d-]+Z(?:-\d+)?)\.tar\.gz$/;
const PROBE_RE = /^parseflow-probe-\d+\.txt$/;
const SAFE_REMOTE_FILE_RE = (name) => ARCHIVE_RE.test(name) || PROBE_RE.test(name);
const REMOTE_TYPES = ['none', 'dir', 'webdav', 's3', 'ssh'];
const DEFAULT_HOUR = 4;
const DEFAULT_MINUTE = 0;
const DEFAULT_MAX = 14;

let timer = null;
let running = false;

function clampInt(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) && n >= min ? Math.min(max, Math.floor(n)) : fallback;
}

function cleanStr(v, max = 512) {
  return String(v ?? '').replace(/[\r\n\0]/g, '').trim().slice(0, max);
}

function parseTime(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(cleanStr(str, 16));
  if (!m) return { hour: DEFAULT_HOUR, minute: DEFAULT_MINUTE, time: '04:00' };
  const hour = Number(m[1]), minute = Number(m[2]);
  if (hour > 23 || minute > 59) return { hour: DEFAULT_HOUR, minute: DEFAULT_MINUTE, time: '04:00' };
  return { hour, minute, time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` };
}

/** 每次调用都实时读取 process.env，后台修改 .env 后无需重启即可生效 */
export function backupConfig() {
  const e = process.env;
  const t = parseTime(e.BACKUP_TIME || '04:00');
  const type = REMOTE_TYPES.includes(e.REMOTE_BACKUP_TYPE) ? e.REMOTE_BACKUP_TYPE : 'none';
  const port = clampInt(e.REMOTE_BACKUP_PORT, 22, 1, 65535);
  const timeoutMs = clampInt(e.REMOTE_BACKUP_TIMEOUT_MS, 60000, 3000, 300000);
  return {
    enabled: String(e.BACKUP_ENABLED ?? 'true').toLowerCase() !== 'false' && e.BACKUP_ENABLED !== '0',
    time: t.time, hour: t.hour, minute: t.minute,
    maxCount: clampInt(e.BACKUP_MAX_COUNT, DEFAULT_MAX, 1, 100),
    remoteType: type,
    remoteDir: cleanStr(e.REMOTE_BACKUP_DIR, 512),
    remoteUrl: cleanStr(e.REMOTE_BACKUP_URL, 1024),
    remoteUser: cleanStr(e.REMOTE_BACKUP_USER, 256),
    remotePass: cleanStr(e.REMOTE_BACKUP_PASS, 512),
    remoteBucket: cleanStr(e.REMOTE_BACKUP_BUCKET, 256),
    remoteRegion: cleanStr(e.REMOTE_BACKUP_REGION, 64) || 'us-east-1',
    remoteKey: cleanStr(e.REMOTE_BACKUP_KEY, 512),
    remotePort: port,
    remotePrefix: cleanStr(e.REMOTE_BACKUP_PREFIX, 128).replace(/^\/+|\/+$/g, '') || 'parseflow-backups',
    timeoutMs,
  };
}

/** 对外展示配置（密码/密钥只显示是否已配置） */
export function publicBackupConfig() {
  const c = backupConfig();
  return {
    enabled: c.enabled, time: c.time, maxCount: c.maxCount, remoteType: c.remoteType,
    remoteDir: c.remoteDir, remoteUrl: c.remoteUrl, remoteUser: c.remoteUser,
    hasRemotePass: Boolean(c.remotePass), remoteBucket: c.remoteBucket,
    remoteRegion: c.remoteRegion, hasRemoteKey: Boolean(c.remoteKey),
    remotePort: c.remotePort, remotePrefix: c.remotePrefix, timeoutMs: c.timeoutMs,
    nextRunAt: nextBackupAt(new Date(), c).toISOString(),
    state: readBackupState(),
  };
}

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function scheduledToday(now = new Date(), cfg = backupConfig()) {
  const d = new Date(now);
  d.setHours(cfg.hour, cfg.minute, 0, 0);
  return d;
}

export function nextBackupAt(now = new Date(), cfg = backupConfig()) {
  const d = scheduledToday(now, cfg);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

export function readBackupState() {
  try { return JSON.parse(fs.readFileSync(resolveReadPath(STATE_FILE), 'utf8')); } catch { return {}; }
}

function writeBackupState(patch) {
  const s = { ...readBackupState(), ...patch, updatedAt: Date.now() };
  try { writeJsonAtomic(resolveWritePath(STATE_FILE), s); } catch { /* ignore */ }
  return s;
}

/* ───────────────────────── tar.gz 打包（纯 Node，无外部依赖） ───────────────────────── */
function tarHeader(name, size, mtimeSec) {
  const buf = Buffer.alloc(512, 0);
  buf.write(name.slice(0, 100), 0, 100, 'utf8');
  buf.write('0000644\0', 100, 8, 'ascii');
  buf.write('0000000\0', 108, 8, 'ascii');
  buf.write('0000000\0', 116, 8, 'ascii');
  buf.write(size.toString(8).padStart(11, '0') + '\0', 124, 12, 'ascii');
  buf.write(Math.floor(mtimeSec).toString(8).padStart(11, '0') + '\0', 136, 12, 'ascii');
  buf.write('        ', 148, 8, 'ascii');
  buf.write('0', 156, 1, 'ascii');
  buf.write('ustar\0', 257, 6, 'ascii');
  buf.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const byte of buf) sum += byte;
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return buf;
}

export function createBackupArchive(backupDir, ts) {
  const files = [];
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full, `${rel}${name}/`);
      else if (st.isFile()) files.push({ full, name: `${rel}${name}`, size: st.size, mtime: st.mtimeMs });
    }
  };
  walk(backupDir, '');
  const chunks = [];
  for (const f of files) {
    chunks.push(tarHeader(f.name, f.size, f.mtime / 1000), fs.readFileSync(f.full));
    const pad = (512 - (f.size % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return {
    buffer: gzipSync(Buffer.concat(chunks), { level: 6 }),
    fileName: `parseflow-backup-${ts}.tar.gz`,
    fileCount: files.length,
  };
}

function archiveNames(names) {
  return names.map((n) => String(n).split('/').pop()).filter((n) => ARCHIVE_RE.test(n)).sort().reverse();
}

function retainedNames(names, maxCount) {
  return archiveNames(names).slice(0, maxCount);
}

/* ───────────────────────── 远端传输 ───────────────────────── */
function fetchWithTimeout(url, init, timeoutMs) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
}

function basicAuth(user, pass) {
  return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
}

async function dirTransport(op, cfg) {
  const dir = path.resolve(cfg.remoteDir);
  if (!cfg.remoteDir) throw new Error('未填写 REMOTE_BACKUP_DIR（远端挂载目录）');
  const list = () => fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((f) => ARCHIVE_RE.test(f) && fs.statSync(path.join(dir, f)).isFile()).sort().reverse()
    : [];
  if (op.list) return list();
  if (op.remove) {
    const f = path.basename(String(op.fileName || ''));
    if (!SAFE_REMOTE_FILE_RE(f)) throw new Error('非法的备份文件名');
    fs.rmSync(path.join(dir, f), { force: true });
    return true;
  }
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.upload-${process.pid}-${Date.now()}.tmp`);
  fs.writeFileSync(tmp, op.buffer);
  fs.renameSync(tmp, path.join(dir, op.fileName));
  return true;
}

async function webdavRequest(method, url, cfg, extra = {}, body) {
  const headers = { ...extra.headers };
  if (cfg.remoteUser) headers.Authorization = basicAuth(cfg.remoteUser, cfg.remotePass);
  return fetchWithTimeout(url, { method, headers, body }, cfg.timeoutMs);
}

async function webdavTransport(op, cfg) {
  if (!/^https?:\/\//i.test(cfg.remoteUrl)) throw new Error('WebDAV 地址需以 http:// 或 https:// 开头');
  const base = cfg.remoteUrl.replace(/\/+$/, '');
  const sub = cfg.remotePrefix.split('/').filter(Boolean);
  const dirUrl = sub.length ? `${base}/${sub.map(encodeURIComponent).join('/')}/` : `${base}/`;
  // 逐级创建目录（MKCOL）
  let cur = base;
  for (const seg of sub) {
    cur += '/' + encodeURIComponent(seg);
    const r = await webdavRequest('MKCOL', cur + '/', cfg);
    if (![200, 201, 204, 301, 405, 409].includes(r.status)) throw new Error(`MKCOL HTTP ${r.status}`);
  }
  const list = async () => {
    const r = await webdavRequest('PROPFIND', dirUrl, cfg, {
      Depth: '1', 'Content-Type': 'application/xml; charset=utf-8',
    }, '<?xml version="1.0"?><D:propfind xmlns:D="DAV:"><D:prop><D:displayname/></D:prop></D:propfind>');
    if (!r.ok && r.status !== 207) throw new Error(`PROPFIND HTTP ${r.status}`);
    const xml = await r.text();
    const hrefs = [...xml.matchAll(/<[Dd]?:?href>([^<]+)<\/[Dd]?:?href>/g)].map((m) => decodeURIComponent(m[1]));
    return archiveNames(hrefs);
  };
  if (op.list) return list();
  if (op.remove) {
    const f = path.basename(String(op.fileName || ''));
    if (!SAFE_REMOTE_FILE_RE(f)) throw new Error('非法的备份文件名');
    const r = await webdavRequest('DELETE', dirUrl + encodeURIComponent(f), cfg);
    if (!r.ok && r.status !== 404) throw new Error(`DELETE HTTP ${r.status}`);
    return true;
  }
  const r = await webdavRequest('PUT', dirUrl + encodeURIComponent(op.fileName), cfg,
    { 'Content-Type': 'application/gzip' }, op.buffer);
  if (!r.ok && r.status !== 201 && r.status !== 204) throw new Error(`PUT HTTP ${r.status}`);
  return true;
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function s3Signature({ method, urlObj, region, accessKey, secretKey, payloadHash, amzDate }) {
  const dateStamp = amzDate.slice(0, 8);
  const host = urlObj.host;
  const canonicalUri = urlObj.pathname.split('/').map((s) => encodeURIComponent(decodeURIComponent(s))).join('/') || '/';
  const canonicalQuery = [...urlObj.searchParams.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const headers = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  const signedHeaders = Object.keys(headers).sort().join(';');
  const canonicalHeaders = Object.keys(headers).sort().map((k) => `${k}:${String(headers[k]).trim()}\n`).join('');
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
  const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + secretKey, dateStamp), region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');
  return {
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
}

async function s3Request(method, cfg, { key = '', query = {}, body = Buffer.alloc(0) } = {}) {
  if (!/^https?:\/\//i.test(cfg.remoteUrl)) throw new Error('S3 Endpoint 需以 http:// 或 https:// 开头');
  if (!cfg.remoteBucket) throw new Error('未填写 REMOTE_BACKUP_BUCKET（存储桶）');
  if (!cfg.remoteUser || !cfg.remotePass) throw new Error('未填写 S3 AccessKey / SecretKey');
  const endpoint = cfg.remoteUrl.replace(/\/+$/, '');
  const prefix = cfg.remotePrefix.replace(/^\/+|\/+$/g, '');
  const fullKey = key ? `${prefix}/${key}` : prefix;
  const urlObj = new URL(`${endpoint}/${encodeURIComponent(cfg.remoteBucket)}/${fullKey.split('/').map(encodeURIComponent).join('/')}`);
  for (const [k, v] of Object.entries(query)) urlObj.searchParams.set(k, v);
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const auth = s3Signature({
    method, urlObj, region: cfg.remoteRegion || 'us-east-1',
    accessKey: cfg.remoteUser, secretKey: cfg.remotePass,
    payloadHash: sha256Hex(body), amzDate,
  });
  return fetchWithTimeout(urlObj.toString(), {
    method, headers: { ...auth, 'Content-Type': 'application/gzip' }, body: method === 'GET' ? undefined : body,
  }, cfg.timeoutMs);
}

async function s3Transport(op, cfg) {
  if (op.list) {
    const keys = [];
    let continuation = '';
    for (let page = 0; page < 20; page++) {
      const q = { 'list-type': '2', prefix: cfg.remotePrefix.replace(/^\/+|\/+$/g, '') + '/' };
      if (continuation) q['continuation-token'] = continuation;
      const r = await s3Request('GET', cfg, { query: q });
      if (!r.ok) throw new Error(`S3 ListObjects HTTP ${r.status}`);
      const xml = await r.text();
      keys.push(...[...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]));
      const truncated = /<IsTruncated>true<\/IsTruncated>/i.test(xml);
      const token = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml);
      if (!truncated || !token) break;
      continuation = token[1];
    }
    return archiveNames(keys);
  }
  if (op.remove) {
    const f = path.basename(String(op.fileName || ''));
    if (!SAFE_REMOTE_FILE_RE(f)) throw new Error('非法的备份文件名');
    const r = await s3Request('DELETE', cfg, { key: f });
    if (!r.ok && r.status !== 404) throw new Error(`S3 DeleteObject HTTP ${r.status}`);
    return true;
  }
  const r = await s3Request('PUT', cfg, { key: op.fileName, body: op.buffer });
  if (!r.ok) throw new Error(`S3 PutObject HTTP ${r.status}`);
  return true;
}

function parseSshTarget(url) {
  const m = /^(?:([^@:\s]+)@)?([^:\s]+)(?::(\d+))?:(.+)$/.exec(cleanStr(url, 512));
  if (!m) throw new Error('SSH 目标格式应为 user@host:/绝对目录 或 user@host:端口:/绝对目录');
  const remoteDir = m[4];
  if (!remoteDir.startsWith('/') || !/^[A-Za-z0-9_./-]+$/.test(remoteDir)) {
    throw new Error('SSH 远端目录需为绝对路径且仅含安全字符');
  }
  return { user: m[1] || '', host: m[2], port: m[3] ? Number(m[3]) : 22, remoteDir: remoteDir.replace(/\/+$/, '') };
}

async function sshExec(cfg, shellCmd) {
  const target = parseSshTarget(cfg.remoteUrl);
  const base = ['-p', String(target.port), '-o', 'BatchMode=yes',
    '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15'];
  if (cfg.remoteKey) {
    if (!fs.existsSync(cfg.remoteKey)) throw new Error(`SSH 私钥不存在：${cfg.remoteKey}`);
    base.push('-i', cfg.remoteKey);
  }
  const dest = `${target.user ? target.user + '@' : ''}${target.host}`;
  const r = spawnSync('ssh', [...base, dest, shellCmd], {
    encoding: 'utf8', timeout: cfg.timeoutMs, windowsHide: true,
  });
  if (r.error) throw new Error(`执行 ssh 失败：${r.error.message}`);
  if (r.status !== 0) throw new Error(`SSH 命令失败：${(r.stderr || r.stdout || '').trim().slice(0, 300)}`);
  return String(r.stdout || '').trim();
}

async function sshTransport(op, cfg) {
  const target = parseSshTarget(cfg.remoteUrl);
  const prefix = cfg.remotePrefix.replace(/^\/+|\/+$/g, '').replace(/[^A-Za-z0-9_.-]/g, '');
  const dir = prefix ? `${target.remoteDir}/${prefix}` : target.remoteDir;
  const base = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15'];
  if (cfg.remoteKey) {
    if (!fs.existsSync(cfg.remoteKey)) throw new Error(`SSH 私钥不存在：${cfg.remoteKey}`);
    base.push('-i', cfg.remoteKey);
  }
  const dest = `${target.user ? target.user + '@' : ''}${target.host}`;
  if (op.list) {
    const out = await sshExec(cfg, `mkdir -p '${dir}' && ls -1 '${dir}'`);
    return archiveNames(out.split('\n'));
  }
  if (op.remove) {
    const f = path.basename(String(op.fileName || ''));
    if (!SAFE_REMOTE_FILE_RE(f)) throw new Error('非法的备份文件名');
    await sshExec(cfg, `rm -f '${dir}/${f}'`);
    return true;
  }
  const tmp = path.join(dataPath('runtime'), `.remote-upload-${process.pid}-${Date.now()}.tmp`);
  try {
    fs.writeFileSync(tmp, op.buffer);
    const r = spawnSync('scp', [...base, '-P', String(target.port), tmp, `${dest}:${dir}/${op.fileName}`], {
      encoding: 'utf8', timeout: cfg.timeoutMs, windowsHide: true,
    });
    if (r.error) throw new Error(`执行 scp 失败：${r.error.message}`);
    if (r.status !== 0) throw new Error(`SCP 上传失败：${(r.stderr || r.stdout || '').trim().slice(0, 300)}`);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  return true;
}

function transportFor(type) {
  return ({ dir: dirTransport, webdav: webdavTransport, s3: s3Transport, ssh: sshTransport })[type];
}

async function remoteOp(op, cfg) {
  const t = transportFor(cfg.remoteType);
  if (!t) return null;
  return t(op, cfg);
}

/* ───────────────────────── 主流程 ───────────────────────── */
export async function runAutoBackup({ manual = false, force = false } = {}) {
  if (running) return { ok: false, skipped: true, message: '已有备份任务正在执行' };
  const cfg = backupConfig();
  const today = localDay();
  const state = readBackupState();
  if (!manual && !force && state.lastRunDay === today) {
    return { ok: true, skipped: true, message: '今日已备份，跳过重复执行', state };
  }
  running = true;
  const started = Date.now();
  try {
    const local = backupData({ maxBackups: cfg.maxCount });
    const archive = createBackupArchive(local.dir, local.name);
    let remote = { type: cfg.remoteType, ok: true, uploaded: false, kept: 0, error: '' };
    if (cfg.remoteType !== 'none') {
      try {
        await remoteOp({ buffer: archive.buffer, fileName: archive.fileName }, cfg);
        const listed = archiveNames(await remoteOp({ list: true }, cfg));
        for (const old of listed.slice(cfg.maxCount)) await remoteOp({ remove: true, fileName: old }, cfg);
        remote.uploaded = true;
        remote.kept = retainedNames(listed, cfg.maxCount).length;
      } catch (e) {
        remote.ok = false;
        remote.error = e?.message || '远端同步失败';
      }
    }
    const ok = remote.ok;
    const result = {
      ok, manual, name: local.name, dir: local.dir, files: local.files,
      maxBackups: cfg.maxCount, archive: archive.fileName,
      archiveBytes: archive.buffer.length, archiveFiles: archive.fileCount,
      remote, elapsedMs: Date.now() - started,
      message: ok
        ? (remote.uploaded ? `本地备份与远端同步完成（${archive.fileName}）` : `本地备份完成（${archive.fileName}）`)
        : `本地备份完成，但远端同步失败：${remote.error}`,
    };
    writeBackupState({
      lastRunAt: Date.now(), lastRunDay: today, lastStatus: ok ? (remote.uploaded ? 'ok' : 'local') : 'partial',
      lastError: remote.error || '', lastArchive: archive.fileName, lastRemoteType: cfg.remoteType,
      lastRemoteOk: remote.ok, nextRunAt: nextBackupAt(new Date(), cfg).toISOString(),
      runs: (Number(state.runs) || 0) + 1,
      failures: (Number(state.failures) || 0) + (ok ? 0 : 1),
    });
    return result;
  } catch (e) {
    const msg = e?.message || '备份执行异常';
    writeBackupState({ lastRunAt: Date.now(), lastRunDay: today, lastStatus: 'failed', lastError: msg });
    return { ok: false, manual, message: msg, elapsedMs: Date.now() - started };
  } finally {
    running = false;
  }
}

export async function pruneRemoteNow() {
  const cfg = backupConfig();
  if (cfg.remoteType === 'none') return { ok: true, pruned: 0 };
  const all = archiveNames(await remoteOp({ list: true }, cfg));
  const remove = all.slice(cfg.maxCount);
  for (const f of remove) await remoteOp({ remove: true, fileName: f }, cfg);
  return { ok: true, pruned: remove.length };
}

export async function testRemoteBackup(override = {}) {
  const cfg = { ...backupConfig(), ...override };
  if (cfg.remoteType === 'none') return { ok: false, message: '远端备份类型为 none，未启用远端' };
  const name = `parseflow-probe-${Date.now()}.txt`;
  try {
    await remoteOp({ buffer: Buffer.from('parseflow-backup-probe\n'), fileName: name }, cfg);
    await remoteOp({ remove: true, fileName: name }, cfg);
    return { ok: true, type: cfg.remoteType, message: '远端连接与写入测试通过' };
  } catch (e) {
    return { ok: false, type: cfg.remoteType, message: e?.message || '远端连接测试失败' };
  }
}

/** 启动定时调度：每天 cfg.time 执行一次；若服务器在备份时段停机，启动后补做一次 */
export function startAutoBackup() {
  rearmAutoBackup();
}

export function rearmAutoBackup() {
  if (timer) { clearTimeout(timer); timer = null; }
  const cfg = backupConfig();
  if (!cfg.enabled) {
    writeBackupState({ nextRunAt: '' });
    return null;
  }
  const now = new Date();
  const state = readBackupState();
  const scheduled = scheduledToday(now, cfg);
  const catchUp = state.lastRunDay !== localDay(now) && now.getTime() >= scheduled.getTime();
  const next = catchUp ? new Date(now.getTime() + 10_000) : nextBackupAt(now, cfg);
  const delay = Math.max(1000, Math.min(next.getTime() - now.getTime(), 2 ** 31 - 1));
  if (!catchUp) writeBackupState({ nextRunAt: next.toISOString() });
  timer = setTimeout(async () => {
    timer = null;
    try { await runAutoBackup(); } catch (e) { console.error('[自动备份] 执行异常:', e?.message || e); }
    rearmAutoBackup();
  }, delay);
  timer.unref?.();
  return next;
}

export function stopAutoBackup() {
  if (timer) { clearTimeout(timer); timer = null; }
}

/** 后台保存备份配置到 .env（只更新白名单键，并立即重载生效） */
export const BACKUP_ENV_KEYS = new Set([
  'BACKUP_ENABLED', 'BACKUP_TIME', 'BACKUP_MAX_COUNT',
  'REMOTE_BACKUP_TYPE', 'REMOTE_BACKUP_DIR', 'REMOTE_BACKUP_URL', 'REMOTE_BACKUP_USER',
  'REMOTE_BACKUP_PASS', 'REMOTE_BACKUP_BUCKET', 'REMOTE_BACKUP_REGION', 'REMOTE_BACKUP_KEY',
  'REMOTE_BACKUP_PORT', 'REMOTE_BACKUP_PREFIX', 'REMOTE_BACKUP_TIMEOUT_MS',
]);

export function saveBackupConfig(patch = {}) {
  const next = {};
  for (const [rawKey, rawVal] of Object.entries(patch)) {
    const key = String(rawKey).toUpperCase();
    if (!BACKUP_ENV_KEYS.has(key)) continue;
    next[key] = cleanStr(rawVal, 1024);
  }
  if (next.BACKUP_TIME !== undefined) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(next.BACKUP_TIME);
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
      throw new Error('备份时间格式应为 HH:MM（例如 04:00）');
    }
    next.BACKUP_TIME = `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
  }
  if (next.BACKUP_MAX_COUNT !== undefined) {
    const n = Number(next.BACKUP_MAX_COUNT);
    if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error('保留份数需为 1~100 的整数');
  }
  if (next.REMOTE_BACKUP_TYPE !== undefined && !REMOTE_TYPES.includes(next.REMOTE_BACKUP_TYPE)) {
    throw new Error('远端类型仅支持 none / dir / webdav / s3 / ssh');
  }
  const envPath = path.join(ROOT, '.env');
  let text = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8').replace(/\r\n?/g, '\n') : '';
  for (const [key, val] of Object.entries(next)) {
    const re = new RegExp(`^[ \\t]*${key}[ \\t]*=.*$`, 'm');
    if (re.test(text)) text = text.replace(re, `${key}=${val}`);
    else text = text.replace(/\s*$/, '\n') + `${key}=${val}\n`;
  }
  fs.writeFileSync(envPath, text, 'utf8');
  reloadEnvFile(envPath);
  rearmAutoBackup();
  return publicBackupConfig();
}
