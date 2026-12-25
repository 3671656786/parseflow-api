import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = path.join(ROOT, 'integrations', 'kakake-plugin', 'GF-plugin-parseflow', 'index.mjs');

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
      code: 0, message: 'ok', requestId: 'test',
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

test('GF-plugin-parseflow（QQ 官方机器人 ESM）可加载并调用 ParseFlow API', async () => {
  const mod = await import(pathToFileURL(PLUGIN).href);
  for (const fn of ['plugin_init', 'plugin_onmessage', 'plugin_cleanup', 'parse', 'plugin_get_config', 'plugin_set_config']) {
    assert.equal(typeof mod[fn], 'function', `缺少导出 ${fn}`);
  }
  assert.ok(Array.isArray(mod.plugin_config_schema) && mod.plugin_config_schema.length > 0);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-gf-plugin-'));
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
    t: 'GROUP_AT_MESSAGE_CREATE',
    id: 'evt-kakake-test-1',
    content: '解析 https://www.bilibili.com/video/BV1xx411c7mD',
    group_openid: 'G1',
    author: { member_openid: 'U1' },
  });

  const panel = replies.find((r) => String(r.action).includes('/v2/groups/G1/messages') && r.params?.markdown?.content);
  assert.ok(panel, '应通过官方 API 发送 Markdown 结果面板');
  assert.match(panel.params.markdown.content, /哔哩哔哩/);
  assert.match(panel.params.markdown.content, /插件测试标题/);
  assert.match(panel.params.markdown.content, /https:\/\/example\.com\/v\.mp4/);

  // 其它插件通过导出复用
  const data = await mod.parse('https://www.bilibili.com/video/BV1xx411c7mD');
  assert.equal(data.title, '插件测试标题');
  await mod.plugin_cleanup();
  fs.rmSync(tmp, { recursive: true, force: true });
});
