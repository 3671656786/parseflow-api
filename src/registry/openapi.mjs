/** 从 API 注册表自动生成 OpenAPI 3.0 / Postman Collection / 多语言 SDK
 *  新增 API 只需在 src/registry/ 增加定义并注册到 APIS，此处无需改动。
 */
import { APIS } from './index.mjs';
import { VERSION } from '../config.mjs';

function exampleFromParams(api) {
  if (api.requestExample) return api.requestExample;
  return Object.fromEntries((api.params || []).map((p) => [p.name, p.example ?? '']));
}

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
  const defaultStatus = {
    200: '成功', 202: '任务已受理', 400: '参数错误', 401: '鉴权失败',
    403: '禁用 / 积分不足 / IP 黑名单', 404: '资源不存在',
    422: '处理失败', 429: '触发限流', 500: '服务内部错误',
  };
  for (const api of APIS) {
    const statusList = api.statusCodes || [200, 400, 401, 403, 422, 429, 500];
    for (const method of api.methods) {
      const m = method.toLowerCase();
      const isGet = m === 'get';
      const operation = {
        summary: api.title,
        description: api.description,
        tags: [api.category || '开放接口'],
        operationId: api.id,
        security: [{ ApiKeyAuth: [] }],
        responses: Object.fromEntries(statusList.map((s) => [s, { description: defaultStatus[s] || '响应' }])),
      };
      const example = exampleFromParams(api);
      if (operation.responses[200] || operation.responses[202]) {
        const successCode = operation.responses[200] ? 200 : 202;
        operation.responses[successCode].content = {
          'application/json': { schema: { $ref: '#/components/schemas/Envelope' }, example: api.responseExample ?? { code: 0, message: 'ok', data: null } },
        };
      }
      if (isGet) {
        operation.parameters = (api.params || []).map((p) => ({
          name: p.name, in: 'query', required: false,
          description: p.description, schema: { type: p.type || 'string' },
        }));
      } else if (api.params?.length || api.requestExample) {
        operation.requestBody = {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: Object.fromEntries((api.params || []).map((p) => [p.name, { type: p.type || 'string', description: p.description }])),
              },
              example,
            },
          },
        };
      }
      paths[api.path] = { ...(paths[api.path] || {}), [m]: operation };
    }
  }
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
    item: APIS.map((api) => {
      const method = api.methods?.[0] || 'POST';
      const example = exampleFromParams(api);
      const req = { method, header: [{ key: 'Content-Type', value: 'application/json' }] };
      if (method === 'GET') {
        const qs = Object.entries(example).map(([key, value]) => ({ key, value: String(value) }));
        req.url = { raw: `${baseUrl}${api.path}`, host: [baseUrl.replace(/^https?:\/\//, '')], path: api.path.split('/').filter(Boolean), ...(qs.length ? { query: qs } : {}) };
      } else {
        req.body = { mode: 'raw', raw: JSON.stringify(example, null, 2) };
        req.url = `${baseUrl}${api.path}`;
      }
      return { name: api.title, request: req };
    }),
  };
}

export function sdkSource(lang, baseUrl, apiKey = 'YOUR_API_KEY', apiId = '') {
  const api = (apiId ? APIS.find((a) => a.id === apiId) : null) || APIS[0];
  return api?.examples?.(baseUrl, apiKey)?.[lang] || '';
}
