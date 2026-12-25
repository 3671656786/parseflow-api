/** 独立 API 平台入口：零运行时依赖，Node.js 20+ 直接启动 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT, VERSION, ensureDataDir } from './config.mjs';
import { ensureAdmin } from './store.mjs';
import { handleOpenApi } from './server/open-api.mjs';
import { handleAuthApi } from './server/auth-api.mjs';
import { handleUserApi } from './server/user-api.mjs';
import { handleAdminApi } from './server/admin-api.mjs';
import { sendJson, okEnvelope, baseUrlOf } from './http.mjs';
import { openApiSpec, postmanCollection, sdkSource } from './registry/openapi.mjs';
import { statusCatalog } from './status-codes.mjs';
import { loadTasks } from './scheduler.mjs';
import { injectHtml, injectModule, etagOf, notModified } from './asset-version.mjs';

const WEB_DIR = path.join(ROOT, 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.ts': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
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
      return sendJson(res, 200, { status: 'ok', version: VERSION, uptime: Math.floor(process.uptime()) });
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
    if (p === '/api/tutorials') {
      const lang = String(url.searchParams.get('lang') || 'zh-CN');
      const dir = path.join(ROOT, '使用教程', lang === 'en' ? 'en' : '');
      const items = [];
      try {
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
        for (const file of files) {
          const content = fs.readFileSync(path.join(dir, file), 'utf8');
          items.push({ name: file, title: content.split('\n')[0].replace(/^#\s*/, '').trim(), content });
        }
      } catch { /* ignore */ }
      // 固定 rid 保证 ETag 稳定，使未变更时返回 304
      const payload = okEnvelope({ data: { lang, items }, api: 'tutorials', version: VERSION, elapsedMs: 0, rid: '' });
      return sendCached(req, res, 200, 'application/json; charset=utf-8',
        Buffer.from(JSON.stringify(payload), 'utf8'), REVALIDATE, { 'Vary': 'Origin' });
    }
    const sdkMatch = /^\/sdk\/(nodejs|typescript|php)$/.exec(p);
    if (sdkMatch) {
      return sendCached(req, res, 200, 'text/plain; charset=utf-8',
        Buffer.from(sdkSource(sdkMatch[1], baseUrlOf(req)), 'utf8'), REVALIDATE, {
          'Content-Disposition': `attachment; filename="parseflow-${sdkMatch[1]}.${sdkMatch[1] === 'php' ? 'php' : sdkMatch[1] === 'typescript' ? 'ts' : 'mjs'}"`,
        });
    }
    if (p.startsWith('/api/v1/')) return await handleOpenApi(req, res, url);
    if (p.startsWith('/api/auth/')) return await handleAuthApi(req, res, url);
    if (p.startsWith('/api/user/')) return await handleUserApi(req, res, url);
    if (p.startsWith('/admin/api/')) return await handleAdminApi(req, res, url);
    if (p.startsWith('/api/') || p.startsWith('/admin/')) {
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
const { generated, password } = ensureAdmin();
loadTasks();

server.listen(config.port, config.host, () => {
  const shownHost = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;
  console.log('');
  console.log('  ╭─────────────────────────────────────────────────────╮');
  console.log(`  │  API 平台 v${VERSION}  ·  独立运营版                     │`);
  console.log('  ├─────────────────────────────────────────────────────┤');
  console.log(`  │  控制台：http://${shownHost}:${config.port}`.padEnd(56) + '│');
  console.log(`  │  开放接口：http://${shownHost}:${config.port}/api/v1/media/parse`.padEnd(56) + '│');
  console.log(`  │  管理员：admin / ${String(password).slice(0, 24)}`.padEnd(56) + '│');
  if (generated) console.log('  │  ↑ 首次生成的初始密码（请妥善保存，可随时修改）        │');
  console.log('  ╰─────────────────────────────────────────────────────╯');
  console.log('');
});
