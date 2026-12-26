import test from 'node:test';
import assert from 'node:assert/strict';
import { APIS, publicApiList, getApiByPath } from '../src/registry/index.mjs';
import { openApiSpec, postmanCollection, sdkSource } from '../src/registry/openapi.mjs';
import { exampleApi } from '../src/registry/api-template.mjs';

test('注册表契约完整，文档生成器完全由注册表驱动', () => {
  assert.ok(APIS.length >= 3);
  for (const api of APIS) {
    assert.ok(api.id && api.path.startsWith('/api/'), api.id);
    assert.equal(getApiByPath(api.path), api);
    assert.equal(typeof api.handler, 'function');
    assert.ok(Array.isArray(api.methods) && api.methods.length);
  }
  const list = publicApiList();
  const spec = openApiSpec('http://127.0.0.1:8790');
  const postman = postmanCollection('http://127.0.0.1:8790');
  assert.equal(Object.keys(spec.paths).length, list.length, 'OpenAPI 路径应覆盖全部注册 API');
  assert.equal(postman.item.length, list.length, 'Postman 应覆盖全部注册 API');
  for (const api of list) {
    assert.ok(spec.paths[api.path], api.path);
    const item = spec.paths[api.path];
    const example = (item.post || item.get)?.responses?.[200]?.content?.['application/json']?.example || {};
    assert.ok(!('ok' in example), '示例不应包含 ok 字段');
  }
});

test('新 API 适配器按模板接入后自动进入文档与 SDK', async () => {
  const res = await exampleApi.handler({ params: { text: 'parseflow' } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { echo: 'parseflow' });
  assert.equal((await exampleApi.handler({ params: {} })).status, 400);
  assert.ok(exampleApi.examples('http://127.0.0.1:8790', 'k').nodejs.includes('/api/v1/example/echo'));
  assert.ok(sdkSource('nodejs', 'http://127.0.0.1:8790', 'k', 'media.parse').includes('/api/v1/media/parse'));
});
