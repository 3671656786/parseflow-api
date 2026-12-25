# 扩展 API 模块目录

在此目录新增 `<name>.mjs` 并导出 `api`（或 `apis` 数组）即可自动注册新接口，无需改动核心代码：

```js
export const api = {
  id: 'tools.weather',
  path: '/api/v1/tools/weather',
  methods: ['GET'],
  category: '工具',
  title: '天气查询',
  description: '……',
  params: [{ name: 'city', type: 'string', description: '城市' }],
  async handler({ params, key, user }) {
    return { status: 200, code: 0, message: 'ok', data: { city: params.city } };
  },
};
```

- 文件名以 `_` 开头会被忽略（参考 `_template.mjs` 中天气/一言示例）。
- 注册后自动获得：API Key 鉴权、三级限流、按接口积分扣费、调用日志、Webhook、缓存、文档页、在线调试、`/openapi.json`、`/postman.json` 与 SDK。
- 在管理后台「全局设置 → 接口计费」中可为每个接口单独配置每次消耗积分（支持批量设置）。
