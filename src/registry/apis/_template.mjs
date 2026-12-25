/**
 * 预留扩展 API 模块模板（文件名以 _ 开头不会被自动加载）
 * 启用方式：复制为 src/registry/apis/<name>.mjs 并实现 handler，重启后自动出现在：
 *   控制台文档 / OpenAPI / Postman / SDK / 管理后台「接口计费」/ 限流与日志
 *
 * 示例 1：随机一言（本地数据，无需第三方）
 * 示例 2：天气查询（调用任意免费天气 API，地址由环境变量配置）
 */
export const api = {
  id: 'tools.quote',
  path: '/api/v1/tools/quote',
  methods: ['GET'],
  version: '1.0',
  category: '工具',
  title: '随机一言',
  description: '返回一条随机短句；演示如何以模块方式新增 API。',
  params: [],
  requestExample: {},
  responseExample: { code: 0, message: 'ok', requestId: 'uuid', data: { text: '保持简单。', source: 'ParseFlow' } },
  statusCodes: [200, 401, 403, 429, 500],
  async handler() {
    const quotes = [
      { text: '保持简单。', source: 'ParseFlow' },
      { text: '代码是写给人看的，顺带能在机器上运行。', source: 'ParseFlow' },
    ];
    return { status: 200, code: 0, message: 'ok', data: quotes[Math.floor(Math.random() * quotes.length)] };
  },
  examples(baseUrl, apiKey = 'YOUR_API_KEY') {
    return {
      nodejs: `const res = await fetch('${baseUrl}/api/v1/tools/quote', { headers: { Authorization: 'Bearer ${apiKey}' } });\nconsole.log(await res.json());`,
      typescript: `const res = await fetch('${baseUrl}/api/v1/tools/quote', { headers: { Authorization: 'Bearer ${apiKey}' } });\nconsole.log(await res.json());`,
      php: `<?php\n$ch = curl_init('${baseUrl}/api/v1/tools/quote');\ncurl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['Authorization: Bearer ${apiKey}']]);\necho curl_exec($ch);`,
    };
  },
};

/*
export const apiWeather = {
  id: 'tools.weather',
  path: '/api/v1/tools/weather',
  methods: ['GET'],
  version: '1.0',
  category: '工具',
  title: '天气查询',
  description: '转发到外部天气服务（密钥与地址放 .env，勿写死在代码里）。',
  params: [{ name: 'city', type: 'string', required: '是', description: '城市名称', example: '上海' }],
  async handler({ params }) {
    const city = String(params.city || '').trim();
    if (!city) return { status: 400, code: 40001, message: '缺少参数 city' };
    const endpoint = process.env.WEATHER_API_URL;
    if (!endpoint) return { status: 503, code: 50300, message: '天气服务未配置：请在 .env 设置 WEATHER_API_URL' };
    const res = await fetch(`${endpoint}?city=${encodeURIComponent(city)}`);
    if (!res.ok) return { status: 502, code: 50200, message: '天气服务暂不可用' };
    return { status: 200, code: 0, message: 'ok', data: await res.json() };
  },
};
*/
