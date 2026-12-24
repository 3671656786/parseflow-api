/**
 * HTTP 状态码规范（API 成败以 HTTP 状态码为准，ok/code 仅作补充说明）
 * 共 11 个状态码：2xx 成功 2 个，4xx 客户端错误 7 个，5xx 服务端错误 2 个。
 */
export const HTTP_STATUS = {
  200: { category: '成功', meaning: '请求成功，data 为结构化解析结果' },
  202: { category: '成功', meaning: '批量任务已受理，异步处理中，凭 jobId 查询进度' },
  400: { category: '客户端错误', meaning: '参数缺失、格式错误或请求体过大' },
  401: { category: '客户端错误', meaning: '未提供 API Key 或密钥无效' },
  403: { category: '客户端错误', meaning: '账号/密钥禁用、积分不足、IP 黑名单或权限不足' },
  404: { category: '客户端错误', meaning: '接口或任务不存在' },
  405: { category: '客户端错误', meaning: '请求方法不被该接口允许' },
  422: { category: '客户端错误', meaning: '语义错误：平台未识别或解析失败' },
  429: { category: '客户端错误', meaning: '触发 Key / 账号 / 全局三级限流' },
  500: { category: '服务端错误', meaning: '服务内部异常，请稍后重试' },
  503: { category: '服务端错误', meaning: 'API 总开关关闭或依赖服务不可用' },
};

export const BUSINESS_CODES = {
  40001: '缺少参数', 40002: '参数过长', 40003: '请求体 JSON 非法',
  40101: 'API Key 缺失或无效', 40102: '登录会话失效',
  40300: '来源 IP 被拉黑', 40301: '密钥已禁用', 40302: '账号已禁用', 40303: '积分不足', 40304: '权限不足',
  40401: '资源不存在', 40501: '方法不允许',
  42201: '内置引擎解析失败', 42202: '平台未识别', 42203: '本地扩展解析失败',
  42901: '单 Key 限流', 42902: '账号限流', 42903: '平台全局限流', 42904: 'Key 单日额度用尽',
  50000: '服务内部错误', 50300: 'API 服务已暂停', 50301: 'SMTP 邮件服务未配置',
};

export function statusCatalog() {
  return {
    principle: '统一以 HTTP 状态码判断成败（2xx 成功、4xx 调用方问题、5xx 服务端问题）；响应不含 ok 字段，code 仅作业务细节补充',
    count: Object.keys(HTTP_STATUS).length,
    http: HTTP_STATUS,
    business: BUSINESS_CODES,
  };
}
