/** 解析结果短链分享 API：生成可设有效期的分享页（标题 / 封面 / 直链二维码） */
import { mediaParseApi } from '../media-parse.mjs';
import { createShare } from '../../shares.mjs';
import { baseUrlOf } from '../../http.mjs';

export const mediaShareApi = {
  id: 'media.share',
  path: '/api/v1/media/share',
  methods: ['GET', 'POST'],
  version: '1.0',
  category: '媒体解析',
  title: '解析结果短链分享',
  description: '把解析结果生成短链分享页：展示标题、封面、直链与二维码，可设置有效期（默认 7 天，最长 30 天，0 为永久）。',
  params: [
    { name: 'text', type: 'string', required: '与 url 二选一', description: '分享链接或含链接文本（先解析再生成分享）' },
    { name: 'url', type: 'string', required: '与 text 二选一', description: 'text 的别名' },
    { name: 'expiresInHours', type: 'number', required: '否', description: '有效期小时数（默认 168，范围 0-720，0 表示永久）' },
    { name: 'note', type: 'string', required: '否', description: '分享备注（最长 160 字）' },
    { name: 'password', type: 'string', required: '否', description: '访问密码（可选，最长 64 字；设置后打开分享页需输入密码）' },
    { name: 'maxViews', type: 'number', required: '否', description: '最大浏览次数（可选，0 表示不限）' },
  ],
  responseExample: {
    code: 0, message: 'ok', requestId: 'demo',
    data: {
      code: 'Ab3xY9k', title: '示例视频标题', platformName: '哔哩哔哩',
      cover: 'https://...', url: 'https://...',
      path: '/s/Ab3xY9k', shareUrl: 'https://your-domain/s/Ab3xY9k',
      qrUrl: 'https://your-domain/api/share/Ab3xY9k/qr.svg',
      createdAt: 1767225600000, expiresAt: 1767830400000,
    },
    meta: { api: 'media.share', version: '1.0', elapsedMs: 60, creditsCost: 0, creditsRemaining: 99 },
  },
  sandbox: true,
  async handler({ params, user, req, sandbox = false }) {
    const wantSandbox = Boolean(sandbox || params.sandbox === true || params.sandbox === 'true' || params.sandbox === 1 || params.sandbox === '1');
    const origin = req ? baseUrlOf(req) : '';
    if (wantSandbox) {
      const now = Date.now();
      return {
        status: 200, code: 0, message: 'ok（沙箱模拟数据，未扣积分）',
        data: {
          sandbox: true, code: 'SANDBOX', title: '【沙箱】示例分享标题', platformName: '沙箱示例平台',
          cover: 'https://example.com/sandbox/cover.jpg', url: 'https://example.com/sandbox/video.mp4',
          path: '/s/SANDBOX', shareUrl: `${origin}/s/SANDBOX`, qrUrl: `${origin}/api/share/SANDBOX/qr.svg`,
          createdAt: now, expiresAt: now + 168 * 3600_000, views: 0,
          maxViews: 0, hasPassword: false,
        },
      };
    }
    if (!user?.id) return { status: 401, code: 40101, message: '需要 API Key 对应的用户账号' };

    let data = null;
    const raw = params.text ?? params.url ?? params.link;
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text) {
      const parsed = await mediaParseApi.handler({ params: { text, skipCache: params.skipCache } });
      if (parsed.status !== 200 || !parsed.data) return parsed;
      data = parsed.data;
    } else if (params.data && typeof params.data === 'object') {
      data = params.data;
    } else if (params.title && (params.videoUrl || params.cover || params.audioUrl || params.url)) {
      data = {
        title: params.title,
        cover: params.cover,
        videoUrl: params.videoUrl || params.url,
        audioUrl: params.audioUrl,
        images: Array.isArray(params.images) ? params.images : [],
        description: params.description || '',
        platformName: params.platformName || '',
        platform: params.platform || '',
        type: params.type || 'video',
        author: params.author || '',
      };
    } else {
      return { status: 400, code: 40001, message: '请提供 text/url 分享链接，或提供 data / title 等结果字段' };
    }

    const r = createShare({
      userId: user.id,
      username: user.username || '',
      data,
      expiresInHours: params.expiresInHours ?? params.shareHours ?? 168,
      note: params.note || params.shareNote || '',
      password: params.password ?? params.sharePassword ?? '',
      maxViews: params.maxViews ?? 0,
    });
    if (!r.ok) return { status: 400, code: 40001, message: r.message };
    return {
      status: 200, code: 0, message: 'ok',
      data: {
        ...r.share,
        shareUrl: `${origin}${r.share.path}`,
        qrUrl: `${origin}/api/share/${r.share.code}/qr.svg`,
      },
    };
  },
};

// 注册表发现约定：导出 api 对象即自动进入开放接口、OpenAPI 与 SDK
export const api = mediaShareApi;
