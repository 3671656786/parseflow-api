/** 音频 / 字幕提取 API：在媒体解析结果基础上提取纯音频直链与字幕，按次计费（media.audio） */
import { mediaParseApi } from '../media-parse.mjs';

function normalizeSubtitles(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') {
      out.push({ lang: '', label: '', url: '', format: 'text', content: item.slice(0, 4000) });
      continue;
    }
    if (typeof item !== 'object') continue;
    const url = String(item.url || item.src || item.link || item.file || '').trim();
    const content = String(item.content || item.text || item.body || '').slice(0, 20000);
    if (!url && !content) continue;
    out.push({
      lang: String(item.lang || item.language || item.code || '').slice(0, 20),
      label: String(item.label || item.name || item.title || item.lang || '').slice(0, 60),
      url: /^https?:\/\//i.test(url) ? url.slice(0, 2000) : '',
      format: String(item.format || item.ext || item.type || '').slice(0, 20),
      content,
    });
  }
  return out.slice(0, 30);
}

function guessAudioFormat(url) {
  const m = /\.(mp3|m4a|aac|ogg|wav|flac|opus|webm)(?:[?#]|$)/i.exec(String(url || ''));
  if (m) return m[1].toLowerCase();
  if (/music\.163\.com\/song\/media\/outer/i.test(String(url || ''))) return 'mp3';
  return '';
}

export const mediaAudioApi = {
  id: 'media.audio',
  path: '/api/v1/media/audio',
  methods: ['GET', 'POST'],
  version: '1.0',
  category: '媒体解析',
  title: '音频 / 字幕提取',
  description: '解析分享链接并提取纯音频直链与字幕（VTT / SRT / 歌词），适用于音乐、播客、口播视频等场景，按次计费。',
  params: [
    { name: 'text', type: 'string', required: '与 url 二选一', description: '分享链接或含链接文本' },
    { name: 'url', type: 'string', required: '与 text 二选一', description: 'text 的别名' },
    { name: 'skipCache', type: 'boolean', required: '否', description: '跳过 5 分钟热点缓存，强制重新解析' },
  ],
  responseExample: {
    code: 0, message: 'ok', requestId: 'demo',
    data: {
      platform: 'blbl', platformName: '哔哩哔哩', title: '示例音频', author: 'UP主',
      audioUrl: 'https://example.com/audio.m4a', audioFormat: 'm4a', hasAudio: true,
      subtitles: [{ lang: 'zh', label: '中文', url: 'https://example.com/zh.vtt', format: 'vtt', content: '' }],
      hasSubtitles: true, subtitleCount: 1,
    },
    meta: { api: 'media.audio', version: '1.0', elapsedMs: 120, creditsCost: 1, creditsRemaining: 99 },
  },
  sandbox: true,
  async handler({ params, sandbox = false }) {
    const raw = params.text ?? params.url ?? params.link;
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return { status: 400, code: 40001, message: '缺少参数 text（或 url）：请传入分享链接或含链接文本' };
    const wantSandbox = Boolean(sandbox || params.sandbox === true || params.sandbox === 'true' || params.sandbox === 1 || params.sandbox === '1');
    if (wantSandbox) {
      return {
        status: 200, code: 0, message: 'ok（沙箱模拟数据，未扣积分）',
        data: {
          source: 'sandbox', sandbox: true,
          platform: 'sandbox', platformName: '沙箱示例平台', title: '【沙箱】示例音频', author: '沙箱示例作者',
          cover: 'https://example.com/sandbox/cover.jpg', duration: 120,
          audioUrl: 'https://example.com/sandbox/audio.mp3', audioFormat: 'mp3', hasAudio: true,
          subtitles: [{ lang: 'zh', label: '中文', url: 'https://example.com/sandbox/zh.vtt', format: 'vtt', content: '' }],
          hasSubtitles: true, subtitleCount: 1,
          downloadHeaders: { 'User-Agent': 'Mozilla/5.0' },
        },
      };
    }
    const parsed = await mediaParseApi.handler({ params: { text, skipCache: params.skipCache } });
    if (parsed.status !== 200 || !parsed.data) return parsed;
    const d = parsed.data;
    const audioUrl = String(d.audioUrl || d.music?.url || (d.type === 'audio' ? d.videoUrl : '') || '').trim();
    const subtitles = normalizeSubtitles(d.subtitles);
    if (!audioUrl && !subtitles.length) {
      return {
        status: 422, code: 42205,
        message: '该作品未提供独立音频流或字幕（部分平台仅提供视频直链）',
        data: {
          platform: d.platform || '', platformName: d.platformName || '', title: d.title || '',
          type: d.type || 'unknown', videoUrl: d.videoUrl || null,
          audioUrl: '', hasAudio: false, hasSubtitles: false, subtitleCount: 0, subtitles: [],
        },
      };
    }
    return {
      status: 200, code: 0, message: 'ok',
      data: {
        source: 'audio-extract',
        platform: d.platform || '',
        platformName: d.platformName || '',
        type: d.type || 'video',
        title: d.title || '',
        author: d.author || '',
        cover: d.cover || '',
        duration: d.duration ?? null,
        audioUrl,
        audioFormat: guessAudioFormat(audioUrl),
        hasAudio: Boolean(audioUrl),
        subtitles,
        hasSubtitles: subtitles.length > 0,
        subtitleCount: subtitles.length,
        videoUrl: d.videoUrl || null,
        downloadHeaders: d.downloadHeaders || {},
        cached: Boolean(d.cached),
        note: audioUrl ? '' : '未找到独立音频流，仅返回字幕',
      },
    };
  },
};

// 注册表发现约定：导出 api 对象即自动进入开放接口、OpenAPI 与 SDK
export const api = mediaAudioApi;
