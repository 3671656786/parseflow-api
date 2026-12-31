/** AI 内容摘要 API：对视频简介 / 图集文案生成摘要与标签，走平台托管大模型通道，按次小额计费 */
import { mediaParseApi } from '../media-parse.mjs';
import { generateSummary } from '../../ai-summary.mjs';
import { getSettings } from '../../store.mjs';

function toTagList(v) {
  if (Array.isArray(v)) return v;
  return String(v || '').split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean);
}

export const mediaSummarizeApi = {
  id: 'media.summarize',
  path: '/api/v1/media/summarize',
  methods: ['GET', 'POST'],
  version: '1.0',
  category: '媒体解析',
  title: 'AI 内容摘要',
  description: '对视频简介、图集文案生成摘要与关键词标签；可传分享链接自动解析，也可直接传标题/简介。平台托管通道，用户无需自备密钥。',
  params: [
    { name: 'text', type: 'string', required: '否', description: '分享链接或含链接文本（自动解析后摘要）' },
    { name: 'title', type: 'string', required: '否', description: '直接提供标题（与 description / tags 至少一项）' },
    { name: 'description', type: 'string', required: '否', description: '直接提供简介 / 文案' },
    { name: 'tags', type: 'string[]', required: '否', description: '已有标签（数组或逗号分隔）' },
  ],
  responseExample: {
    code: 0, message: 'ok', requestId: 'demo',
    data: {
      title: '示例视频标题', summary: '这是一段摘要。', tags: ['视频', '示例'],
      source: 'local', model: 'local-extractive', summaryLength: 8,
    },
    meta: { api: 'media.summarize', version: '1.0', elapsedMs: 80, creditsCost: 1, creditsRemaining: 99 },
  },
  sandbox: true,
  async handler({ params, sandbox = false }) {
    const wantSandbox = Boolean(sandbox || params.sandbox === true || params.sandbox === 'true' || params.sandbox === 1 || params.sandbox === '1');
    if (wantSandbox) {
      return {
        status: 200, code: 0, message: 'ok（沙箱模拟数据，未扣积分）',
        data: {
          sandbox: true, title: '【沙箱】示例标题',
          summary: '这是沙箱模式返回的模拟摘要，用于联调字段，不会调用大模型也不会消耗积分。',
          tags: ['沙箱', '示例', '摘要'], source: 'sandbox', model: 'sandbox',
          summaryLength: 43,
        },
      };
    }
    if (getSettings().aiSummaryEnabled === false) {
      return { status: 403, code: 40306, message: 'AI 内容摘要功能已由管理员关闭' };
    }
    const raw = params.text ?? params.url ?? params.link;
    const text = typeof raw === 'string' ? raw.trim() : '';
    let input = {
      title: String(params.title || '').trim(),
      description: String(params.description || params.desc || '').trim(),
      tags: toTagList(params.tags),
      platformName: String(params.platformName || '').trim(),
      author: String(params.author || '').trim(),
      type: String(params.type || '').trim(),
    };
    let basedOn = 'input';
    if (text) {
      const parsed = await mediaParseApi.handler({ params: { text, skipCache: params.skipCache } });
      if (parsed.status !== 200 || !parsed.data) return parsed;
      const d = parsed.data;
      input = {
        title: d.title || '',
        description: d.description || '',
        tags: [...toTagList(params.tags), ...(Array.isArray(d.tags) ? d.tags : [])],
        platformName: d.platformName || '',
        author: d.author || '',
        type: d.type || '',
      };
      basedOn = 'parse';
    }
    if (!input.title && !input.description && !input.tags.length) {
      return { status: 400, code: 40001, message: '请提供 text/url 分享链接，或至少提供 title / description / tags 中的一项' };
    }
    const r = await generateSummary(input);
    return {
      status: 200, code: 0, message: 'ok',
      data: {
        source: r.source,
        model: r.model,
        basedOn,
        title: input.title,
        platformName: input.platformName,
        type: input.type,
        summary: r.summary || '',
        tags: r.tags || [],
        summaryLength: (r.summary || '').length,
        originalLength: (input.description || input.title || '').length,
        ...(r.warning ? { warning: r.warning } : {}),
      },
    };
  },
};

// 注册表发现约定：导出 api 对象即自动进入开放接口、OpenAPI 与 SDK
export const api = mediaSummarizeApi;
