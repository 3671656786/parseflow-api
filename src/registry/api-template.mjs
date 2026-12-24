/**
 * 新 API 适配器模板（复制本文件为 xxx.mjs 后修改，再在 index.mjs 注册）
 *
 * 扩展契约：
 *   id            唯一标识，如 'media.ocr'（用于日志、OpenAPI operationId、SDK 选择）
 *   path          以 /api/v1/ 开头的路由，唯一
 *   methods       ['POST'] 或 ['GET', 'POST']
 *   version       接口版本，如 '1.0'
 *   category      文档分组，如 '媒体解析'
 *   title / description  中英文界面展示文案（中文源，前端 i18n 自动转换）
 *   params        [{ name, type, required, description, example? }] 用于文档与 OpenAPI
 *   requestExample / responseExample  可选，文档示例
 *   statusCodes   可选，指定该接口在 OpenAPI 中展示的 HTTP 状态码
 *   handler({ params, req, key, user })  返回 { status, code, message, data? }
 *                 code: 0 表示成功；status 遵循 src/status-codes.mjs 的 11 个状态码
 *   examples(baseUrl, apiKey)  可选，返回 { nodejs, typescript, php } 代码示例
 *
 * 接入后自动生效：鉴权、三级限流、积分扣费、调用日志、Key 权限、Webhook、缓存、文档页、OpenAPI、Postman、SDK。
 */
export const exampleApi = {
  id: 'example.echo',
  path: '/api/v1/example/echo',
  methods: ['POST'],
  version: '1.0',
  category: '示例',
  title: '示例接口',
  description: '演示新增 API 的标准写法。',
  params: [
    { name: 'text', type: 'string', required: '是', description: '输入文本', example: 'hello' },
  ],
  requestExample: { text: 'hello' },
  responseExample: { code: 0, message: 'ok', requestId: 'uuid', data: { echo: 'hello' } },
  statusCodes: [200, 400, 401, 403, 429, 500],
  async handler({ params }) {
    const text = String(params.text || '').trim();
    if (!text) return { status: 400, code: 40001, message: '缺少参数 text' };
    return { status: 200, code: 0, message: 'ok', data: { echo: text } };
  },
  examples(baseUrl, apiKey = 'YOUR_API_KEY') {
    return {
      nodejs: `const res = await fetch('${baseUrl}/api/v1/example/echo', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ${apiKey}' },
  body: JSON.stringify({ text: 'hello' })
});
console.log(await res.json());`,
      typescript: `// TypeScript 示例（与 Node.js 相同契约）\n`,
      php: `<?php\n// PHP 8.3 示例\n`,
    };
  },
};
