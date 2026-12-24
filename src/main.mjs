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
import { sendJson, baseUrlOf } from './http.mjs';
import { openApiSpec, postmanCollection, sdkSource } from './registry/openapi.mjs';
import { statusCatalog } from './status-codes.mjs';
import { loadTasks } from './scheduler.mjs';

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
};

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const safe = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const file = path.join(WEB_DIR, safe);
  if (!file.startsWith(WEB_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(WEB_DIR, 'index.html');
  const ext = path.extname(target).toLowerCase();
  const body = fs.readFileSync(target);
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const p = url.pathname;
    if (p === '/health') {
      return sendJson(res, 200, { status: 'ok', version: VERSION, uptime: Math.floor(process.uptime()) });
    }
    if (p === '/openapi.json') {
      return sendJson(res, 200, openApiSpec(baseUrlOf(req)));
    }
    if (p === '/postman.json') {
      return sendJson(res, 200, postmanCollection(baseUrlOf(req)));
    }
    if (p === '/status-codes.json') {
      return sendJson(res, 200, statusCatalog());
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
      return sendJson(res, 200, { lang, items });
    }
    const sdkMatch = /^\/sdk\/(nodejs|typescript|php)$/.exec(p);
    if (sdkMatch) {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="parseflow-${sdkMatch[1]}.${sdkMatch[1] === 'php' ? 'php' : sdkMatch[1] === 'typescript' ? 'ts' : 'mjs'}"` });
      }
      return res.end(sdkSource(sdkMatch[1], baseUrlOf(req)));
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
