/** 从 API 注册表自动生成 OpenAPI 3.0 / Postman Collection / 多语言 SDK */
import { APIS } from './index.mjs';
import { VERSION } from '../config.mjs';

export function openApiSpec(baseUrl) {
  const paths = {};
  const schemas = {
    Envelope: {
      type: 'object',
      properties: {
        code: { type: 'integer' }, message: { type: 'string' },
        requestId: { type: 'string' }, data: { type: 'object', nullable: true },
        meta: { type: 'object' },
      },
    },
  };
  for (const api of APIS) {
    for (const method of api.methods) {
      const m = method.toLowerCase();
      const isGet = m === 'get';
      const operation = {
        summary: api.title,
        description: api.description,
        tags: [api.category],
        operationId: api.id,
        security: [{ ApiKeyAuth: [] }],
        responses: {
          200: {
            description: '成功',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Envelope' }, example: api.responseExample } },
          },
          401: { description: 'API Key 无效' },
          403: { description: '禁用 / 积分不足 / IP 黑名单' },
          422: { description: '解析失败' },
          429: { description: '触发限流' },
        },
      };
      if (isGet) {
        operation.parameters = api.params.map((p) => ({ name: p.name, in: 'query', required: false, description: p.description, schema: { type: p.type } }));
      } else {
        operation.requestBody = {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: Object.fromEntries(api.params.map((p) => [p.name, { type: p.type, description: p.description }])),
              },
              example: { text: '粘贴 B站 / 抖音 / 小红书 / 快手 / TikTok / X / Telegram 分享链接' },
            },
          },
        };
      }
      paths[api.path] = { ...(paths[api.path] || {}), [m]: operation };
    }
  }
  // 附加批量与直链诊断接口
  paths['/api/v1/media/batch'] = {
    post: {
      summary: '批量解析任务', tags: ['媒体解析'], security: [{ ApiKeyAuth: [] }],
      requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'string' } } } } } } },
      responses: { 202: { description: '任务已入队' } },
    },
  };
  paths['/api/v1/media/inspect'] = {
    post: {
      summary: '直链可用性诊断（不代理文件流量）', tags: ['媒体解析'], security: [{ ApiKeyAuth: [] }],
      responses: { 200: { description: '诊断结果' } },
    },
  };
  return {
    openapi: '3.0.3',
    info: { title: 'ParseFlow API', version: VERSION, description: '独立多平台媒体解析 SaaS API 平台，全程本地解析，返回可直接下载的 CDN 直链' },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        ApiKeyAuth: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Bearer <API_KEY>' },
      },
      schemas,
    },
    paths,
  };
}

export function postmanCollection(baseUrl, apiKey = 'YOUR_API_KEY') {
  return {
    info: { name: 'ParseFlow API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: apiKey, type: 'string' }] },
    item: APIS.map((api) => ({
      name: api.title,
      request: {
        method: 'POST',
        header: [{ key: 'Content-Type', value: 'application/json' }],
        body: { mode: 'raw', raw: JSON.stringify({ text: 'https://www.bilibili.com/video/BV1xx411c7mD' }, null, 2) },
        url: `${baseUrl}${api.path}`,
      },
    })),
  };
}

export function sdkSource(lang, baseUrl, apiKey = 'YOUR_API_KEY') {
  const api = APIS[0];
  return api.examples(baseUrl, apiKey)[lang] || '';
}
