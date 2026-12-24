import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = path.join(ROOT, 'integrations', 'kakake-plugin', 'kakake-plugin-parseflow', 'index.mjs');

let mock;
let baseUrl;
let replies = [];

test.before(async () => {
  mock = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const payload = JSON.parse(body || '{}');
    assert.equal(req.headers.authorization, 'Bearer apk_test_key');
    assert.equal(req.url, '/api/v1/media/parse');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      ok: true, code: 0, message: 'ok', requestId: 'test',
      data: {
        source: 'builtin', platform: 'blbl', platformName: '哔哩哔哩',
        title: '插件测试标题', author: '测试UP主', cover: 'https://example.com/c.jpg',
        videoUrl: 'https://example.com/v.mp4', images: [],
      },
      meta: { api: 'media.parse', version: '1.0', elapsedMs: 1 },
    }));
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${mock.address().port}`;
  process.env.PARSEFLOW_BASE_URL = baseUrl;
  process.env.PARSEFLOW_API_KEY = 'apk_test_key';
});

test.after(() => {
  mock?.close();
  delete process.env.PARSEFLOW_BASE_URL;
  delete process.env.PARSEFLOW_API_KEY;
});

test('咔咔珂插件（Node.js ESM）可加载并调用 ParseFlow API', async () => {
  const mod = await import(pathToFileURL(PLUGIN).href);
  assert.equal(typeof mod.plugin_init, 'function');
  assert.equal(typeof mod.plugin_onmessage, 'function');
  assert.equal(typeof mod.parse, 'function');
  assert.equal(typeof mod.plugin_cleanup, 'function');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-kakake-'));
  const ctx = {
    dataPath: tmp,
    logger: { info() {}, warn() {}, error() {} },
    actions: {
      call: async (action, params) => {
        replies.push({ action, params });
        return { ok: true };
      },
    },
  };

  await mod.plugin_init(ctx);
  await mod.plugin_onmessage(ctx, {
    message_type: 'group',
    group_id: 12345,
    message: [{ type: 'text', data: { text: '解析 7.22 复制打开看看 https://www.bilibili.com/video/BV1xx411c7mD' } }],
  });

  assert.equal(replies.length, 1);
  assert.equal(replies[0].action, 'send_group_msg');
  assert.equal(replies[0].params.group_id, 12345);
  const text = replies[0].params.message[0].data.text;
  assert.match(text, /哔哩哔哩/);
  assert.match(text, /插件测试标题/);
  assert.match(text, /https:\/\/example\.com\/v\.mp4/);

  // 其它插件通过导出复用
  const data = await mod.parse('https://www.bilibili.com/video/BV1xx411c7mD');
  assert.equal(data.title, '插件测试标题');
  fs.rmSync(tmp, { recursive: true, force: true });
});
