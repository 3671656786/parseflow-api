/** 独立 API 平台入口：Node.js 20+ 直接启动（Windows / Linux 通用） */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT, VERSION, ensureDataDir, DATA_DIR, LOG_DIR, ensureLogDir } from './config.mjs';
import { startUptimeTracker, getUptimeMs } from './uptime.mjs';
import { ensureAdmin, migrateLegacyUserQps, migrateLegacyCredits, migrateFreePlanForUsers, listUsers, listKeys, appendLog } from './store.mjs';
import { startOtpCleanup, otpBackendInfo } from './otp-store.mjs';
import { smtpConfig } from './mailer.mjs';
import { handleOpenApi } from './server/open-api.mjs';
import { handleAuthApi } from './server/auth-api.mjs';
import { handleUserApi } from './server/user-api.mjs';
import { handleAdminApi } from './server/admin-api.mjs';
import { sendJson, okEnvelope, baseUrlOf, requestId, clientIp } from './http.mjs';
import { ensureTutorialZip, takeTutorialDownload } from './tutorial-download.mjs';
import { tutorialFiles, EXTRA_TUTORIALS } from './tutorial-catalog.mjs';
import { getApiByPath, APIS } from './registry/index.mjs';
import { openApiSpec, postmanCollection, sdkSource } from './registry/openapi.mjs';
import { statusCatalog } from './status-codes.mjs';
import { buildRankings, RANK_RANGES } from './rankings.mjs';
import { loadTasks } from './scheduler.mjs';
import { startQueueWorker } from './queue.mjs';
import { startAutoBackup } from './remote-backup.mjs';
import { dataPath } from './data-paths.mjs';
import { runCompatMigration } from './data-compat.mjs';
import { injectHtml, injectModule, etagOf, notModified } from './asset-version.mjs';

const WEB_DIR = path.join(ROOT, 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
};
const IMMUTABLE_EXT = /\.(png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|pdf|zip|rar|7z|mp3|mp4|webm)$/i;
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'no-cache, must-revalidate';

function sendCached(req, res, status, type, bodyBuf, cacheControl, extra = {}) {
  const etag = etagOf(bodyBuf);
  const headers = {
    'Content-Type': type,
    'Cache-Control': cacheControl,
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff',
    ...extra,
  };
  if (notModified(req, etag)) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(status, { ...headers, 'Content-Length': bodyBuf.length });
  res.end(req.method === 'HEAD' ? undefined : bodyBuf);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const safe = ('/' + path.normalize(rel).replace(/^[\\/]+/, '').replace(/\\/g, '/')).replace(/^(\.\.\/)+/, '');
  const file = path.join(WEB_DIR, safe);
  if (!file.startsWith(WEB_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  const pageAlias = { user: 'user.html', admin: 'admin.html' };
  const key = safe.replace(/^\/+|\/+$/g, '');
  const alias = pageAlias[key];
  const resolved = alias ? path.join(WEB_DIR, alias) : file;
  const exists = fs.existsSync(resolved) && fs.statSync(resolved).isFile();
  const target = exists ? resolved : path.join(WEB_DIR, 'index.html');
  const relTarget = exists ? path.relative(WEB_DIR, target).replace(/\\/g, '/') : 'index.html';
  const ext = path.extname(target).toLowerCase();
  const st = fs.statSync(target);
  const lastModified = new Date(st.mtimeMs).toUTCString();
  const hasVersion = /[?&]v=/.test(url.search || '');

  let body = fs.readFileSync(target);
  if (ext === '.html') {
    body = Buffer.from(injectHtml(WEB_DIR, body.toString('utf8')), 'utf8');
  } else if (ext === '.js' || ext === '.mjs') {
    body = Buffer.from(injectModule(WEB_DIR, body.toString('utf8'), relTarget), 'utf8');
  }

  // 带 ?v= 的 js/mjs/css 与图片/附件永久强缓存；HTML 与无版本资源强校验 304
  const cacheControl = ext === '.html' || (/\.(js|mjs|css)$/i.test(ext) && !hasVersion)
    ? REVALIDATE
    : (IMMUTABLE_EXT.test(ext) || hasVersion) ? IMMUTABLE : REVALIDATE;
  return sendCached(req, res, 200, MIME[ext] || 'application/octet-stream', body, cacheControl, {
    'Last-Modified': lastModified,
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const p = url.pathname;
    if (p === '/health') {
      return sendJson(res, 200, {
        status: 'ok', version: VERSION,
        uptime: Math.floor(process.uptime()),
        cumulativeUptimeSeconds: Math.floor(getUptimeMs() / 1000),
      });
    }
    if (p === '/openapi.json') {
      return sendCached(req, res, 200, 'application/json; charset=utf-8',
        Buffer.from(JSON.stringify(openApiSpec(baseUrlOf(req))), 'utf8'), REVALIDATE);
    }
    if (p === '/postman.json') {
      return sendCached(req, res, 200, 'application/json; charset=utf-8',
        Buffer.from(JSON.stringify(postmanCollection(baseUrlOf(req))), 'utf8'), REVALIDATE);
    }
    if (p === '/status-codes.json') {
      return sendCached(req, res, 200, 'application/json; charset=utf-8',
        Buffer.from(JSON.stringify(statusCatalog()), 'utf8'), REVALIDATE);
    }
    if (p === '/api/rankings') {
      const range = String(url.searchParams.get('range') || 'week');
      if (!RANK_RANGES.includes(range)) {
        return sendJson(res, 400, { code: 40001, message: 'range 仅支持 today / week / month / year', requestId: requestId(), data: null });
      }
      const payload = okEnvelope({ data: await buildRankings({ range }), api: 'rankings', version: VERSION, elapsedMs: 0, rid: requestId() });
      return sendJson(res, 200, payload);
    }
    if (p === '/api/downloads/tutorials') {
      if (req.method !== 'GET') {
        return sendJson(res, 405, { code: 40501, message: '仅支持 GET', requestId: requestId(), data: null });
      }
      const limit = takeTutorialDownload(clientIp(req));
      const rateHeaders = {
        'X-RateLimit-Limit': String(limit.limit),
        'X-RateLimit-Remaining': String(limit.remaining),
        'X-RateLimit-Reset': String(Math.ceil(limit.resetAt / 1000)),
      };
      if (!limit.allowed) {
        return sendJson(res, 429, {
          code: 42905,
          message: `教程包每 IP 每小时最多下载 ${limit.limit} 次，请稍后再试`,
          requestId: requestId(),
          data: null,
        }, rateHeaders);
      }
      const file = ensureTutorialZip();
      const buf = fs.readFileSync(file);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="parseflow-tutorials.zip"',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store',
        'X-Request-Id': requestId(),
        ...rateHeaders,
      });
      res.end(buf);
      return;
    }
    if (p === '/api/tutorials') {
      const lang = String(url.searchParams.get('lang') || 'zh-CN');
      const isEn = lang === 'en';
      const dir = path.join(ROOT, '使用教程', isEn ? 'en' : '');
      const items = [];
      try {
        for (const file of tutorialFiles(lang)) {
          const content = fs.readFileSync(path.join(dir, file), 'utf8');
          items.push({ name: file, title: content.split('\n')[0].replace(/^#\s*/, '').trim(), content });
        }
        if (!isEn) {
          for (const extra of EXTRA_TUTORIALS) {
            const content = fs.readFileSync(path.join(ROOT, extra.rel), 'utf8');
            items.push({ name: extra.name, title: content.split('\n')[0].replace(/^#\s*/, '').trim(), content });
          }
        }
      } catch { /* ignore */ }
      // 固定 rid 保证 ETag 稳定，使未变更时返回 304
      const payload = okEnvelope({ data: { lang, items }, api: 'tutorials', version: VERSION, elapsedMs: 0, rid: '' });
      return sendCached(req, res, 200, 'application/json; charset=utf-8',
        Buffer.from(JSON.stringify(payload), 'utf8'), REVALIDATE, { 'Vary': 'Origin' });
    }
    const sdkMatch = /^\/sdk\/(nodejs|typescript|php|java|rust|cpp)$/.exec(p);
    if (sdkMatch) {
      const lang = sdkMatch[1];
      const ext = ({ nodejs: 'mjs', typescript: 'ts', php: 'php', java: 'java', rust: 'rs', cpp: 'cpp' })[lang];
      return sendCached(req, res, 200, 'text/plain; charset=utf-8',
        Buffer.from(sdkSource(lang, baseUrlOf(req)), 'utf8'), REVALIDATE, {
          'Content-Disposition': `attachment; filename="parseflow-${lang}.${ext}"`,
        });
    }
    if (p.startsWith('/api/v1/') || getApiByPath(p)) return await handleOpenApi(req, res, url);
    if (p.startsWith('/api/auth/')) return await handleAuthApi(req, res, url);
    if (p.startsWith('/api/user/')) return await handleUserApi(req, res, url);
    if (p.startsWith('/admin/api/')) return await handleAdminApi(req, res, url);
    if (p.startsWith('/api/') || p.startsWith('/admin/')) {
      appendLog({
        id: '', at: Date.now(), userId: '', username: '', api: p, method: req.method || 'GET',
        keyId: '', keyName: '', status: 404, ok: false, code: 40401,
        message: '非法路径访问', elapsedMs: 0, creditsCost: 0, platform: '',
        illegal: true, ip: clientIp(req),
      });
      return sendJson(res, 404, { code: 40401, message: '接口不存在', requestId: '' });
    }
    return serveStatic(req, res, url);
  } catch (e) {
    console.error('[服务异常]', e);
    if (!res.headersSent) sendJson(res, 500, { code: 50000, message: '服务内部错误' });
    else res.end();
  }
});

ensureDataDir();
ensureLogDir();
startUptimeTracker();
const compat = await runCompatMigration({ verify: false, deep: false });
if (compat.legacyBefore > 0) {
  console.log(`[INFO] 数据兼容适配：v${compat.fromVersion} → v${compat.toVersion}，迁移旧格式 ${compat.legacyBefore} 项，结果${compat.ok ? '成功' : '存在残留旧文件，可执行 npm run compat:migrate 复查'}`);
}
// 兼容旧版：把误放在 data/ 下的日志迁移到专属 logs/
try {
  const legacyLog = path.join(DATA_DIR, 'parseflow.log');
  const newLog = path.join(LOG_DIR, 'parseflow.log');
  if (fs.existsSync(legacyLog) && !fs.existsSync(newLog)) fs.renameSync(legacyLog, newLog);
} catch { /* ignore */ }
const { generated, password, username, synced } = ensureAdmin();
if (synced) console.log(`[INFO] 已按 .env 同步管理员账号：${username}`);
const migratedQps = migrateLegacyUserQps();
if (migratedQps) console.log(`[INFO] 已迁移 ${migratedQps} 个历史用户的 QPS 快照为跟随全局`);
const migratedCredits = migrateLegacyCredits();
if (migratedCredits) console.log(`[INFO] 已迁移 ${migratedCredits} 个历史用户的余额为 90 天有效期`);
const migratedFreePlan = migrateFreePlanForUsers();
if (migratedFreePlan) console.log(`[INFO] 已为 ${migratedFreePlan} 个存量用户补发免费套餐月度积分`);
loadTasks();
startAutoBackup();
// Redis 开启时启动批量任务队列 worker（未开启自动空转，不影响本地队列）
startQueueWorker();
// 未启用 Redis 时：验证码存本地数据库表，定期清理过期行（每 10 分钟）
startOtpCleanup(10 * 60_000);

// PID 文件：供 scripts/control.js 在 Windows / Linux 上统一管理进程
const PID_FILE = dataPath('runtime/parseflow.pid');
try { fs.writeFileSync(PID_FILE, String(process.pid)); } catch { /* ignore */ }
function cleanupPid() {
  try {
    if (fs.existsSync(PID_FILE) && fs.readFileSync(PID_FILE, 'utf8').trim() === String(process.pid)) fs.rmSync(PID_FILE, { force: true });
  } catch { /* ignore */ }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => { cleanupPid(); process.exit(0); });
}

server.on('error', (err) => {
  if (err?.code === 'EADDRINUSE') {
    console.error(`\n[启动失败] 端口 ${config.host}:${config.port} 已被占用，请先停止旧进程：apikzt restart（或 ss -ltnp | grep ${config.port}）\n`);
  } else {
    console.error('[启动失败]', err);
  }
  process.exit(1);
});

server.listen(config.port, config.host, () => {
  const shownHost = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
  console.log('');
  console.log('  ╭─────────────────────────────────────────────────────╮');
  console.log(`  │  API 平台 v${VERSION}  ·  独立运营版                     │`);
  console.log('  ├─────────────────────────────────────────────────────┤');
  console.log(`  │  控制台：http://${shownHost}:${config.port}`.padEnd(56) + '│');
  console.log(`  │  开放接口：http://${shownHost}:${config.port}/api/v1/media/parse`.padEnd(56) + '│');
  const shownPass = generated ? String(password || '').slice(0, 24)
    : (config.adminPassword ? '由 .env 配置' : '已设置（不显示）');
  console.log(`  │  管理员：${username} / ${shownPass}`.padEnd(56) + '│');
  if (generated) console.log('  │  ↑ 首次生成的初始密码（请妥善保存，可随时修改）        │');
  console.log('  ╰─────────────────────────────────────────────────────╯');
  const fmtDur = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    return [d ? `${d}天` : '', h ? `${h}时` : '', `${m}分${ss}秒`].filter(Boolean).join('');
  };
  const users = listUsers(), keys = listKeys();
  const platforms = new Set((APIS.find((a) => a.id === 'media.parse')?.platforms || []).map((p) => p.name || p.key).filter(Boolean));
  console.log(`[INFO] 启动时间：${new Date().toLocaleString('zh-CN', { hour12: false })} · PID ${process.pid} · 本次进程 ${fmtDur(process.uptime() * 1000)} · 累计运行 ${fmtDur(getUptimeMs())}`);
  console.log(`[INFO] 数据目录：${DATA_DIR} · 日志目录：${LOG_DIR}`);
  console.log(`[INFO] 运行规模：用户 ${users.length} · 密钥 ${keys.length} · 接口 ${APIS.length}（${APIS.map((a) => a.path).join('、')}）· 平台 ${platforms.size}`);
  void (async () => {
    try {
      const otp = await otpBackendInfo();
      const mail = smtpConfig();
      console.log(`[INFO] 验证码存储：${otp.redisEnabled ? (otp.reachable ? `Redis ${otp.redisUrl}（已连接）` : `Redis 不可达，已回退本地表（${otp.lastError || '未知错误'}）`) : '本地数据库表（可在 .env 开启 Redis）'}`);
      console.log(`[INFO] 邮件服务：${mail.enabled ? `已配置 ${mail.host}:${mail.port}` : '未配置（SMTP）'}`);
      const { publicBackupConfig } = await import('./remote-backup.mjs');
      const b = publicBackupConfig();
      console.log(`[INFO] 自动备份：${b.enabled ? `每天 ${b.time} · 保留 ${b.maxCount} 份` : '已关闭'} · 远端 ${b.remoteType}${b.remoteType !== 'none' ? '（可在后台测试连接）' : '（仅本地）'}`);
    } catch { /* 状态探测不影响启动 */ }
  })();
  console.log('');
});
