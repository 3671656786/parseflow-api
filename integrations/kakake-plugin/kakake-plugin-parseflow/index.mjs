/**
 * 咔咔珂（kakake）插件适配 · ParseFlow 视频解析
 * 直接把 kakake-plugin-parseflow 文件夹拷进 kakake 的 plugins/ 即可加载（纯 ESM JS，零第三方依赖）。
 *
 * 配置（三选一，优先级从高到低）：
 *   1) 环境变量：PARSEFLOW_BASE_URL / PARSEFLOW_API_KEY
 *   2) 咔咔珂控制台 → 插件 → 配置（宿主调用 plugin_set_config 写入 ctx.configPath）
 *   3) 手动编辑配置文件：ctx.configPath（即 data/<账号>/kakake-plugin-parseflow/config.json）
 *      { "baseUrl": "https://api.xiaoxiaoqi.xyz", "apiKey": "apk_..." }
 *
 * 也供其它插件通过 ctx.getPluginExports('kakake-plugin-parseflow') 复用 parse(text)。
 */
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_BASE_URL = 'https://api.xiaoxiaoqi.xyz';

let runtime = { baseUrl: DEFAULT_BASE_URL, apiKey: '', trigger: '解析|视频解析|parse', showRawLinks: true };
let configFile = '';
let lastCtx = null;

function resolveConfigPath(ctx) {
  if (!ctx) return configFile || '';
  if (ctx.configPath) return ctx.configPath;
  if (ctx.dataPath) return path.join(ctx.dataPath, 'config.json');
  return configFile || '';
}

function readFileConfig() {
  if (!configFile) return {};
  try {
    if (fs.existsSync(configFile)) return JSON.parse(fs.readFileSync(configFile, 'utf8')) || {};
  } catch (e) {
    lastCtx?.logger?.warn?.('[ParseFlow] 读取插件配置失败：' + (e?.message || e));
  }
  return {};
}

function loadConfig(ctx) {
  if (ctx) {
    lastCtx = ctx;
    const p = resolveConfigPath(ctx);
    if (p) configFile = p;
  }
  const fileConfig = readFileConfig();
  const baseUrl = String(process.env.PARSEFLOW_BASE_URL || fileConfig.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const apiKey = String(process.env.PARSEFLOW_API_KEY || fileConfig.apiKey || '').trim();
  const trigger = String(fileConfig.trigger || runtime.trigger || '解析|视频解析|parse').trim() || '解析|视频解析|parse';
  const showRawLinks = fileConfig.showRawLinks !== false;
  runtime = { baseUrl: baseUrl || DEFAULT_BASE_URL, apiKey, trigger, showRawLinks };
  return runtime;
}

function saveConfig(config) {
  if (!configFile) {
    const dir = lastCtx?.dataPath;
    if (dir) {
      try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
      configFile = path.join(dir, 'config.json');
    }
  }
  if (!configFile) return;
  try {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n', 'utf8');
  } catch (e) {
    lastCtx?.logger?.warn?.('[ParseFlow] 写入插件配置失败：' + (e?.message || e));
  }
}

/* ───────────── 咔咔珂插件配置钩子（控制台可视化配置） ───────────── */

export const plugin_config_schema = [
  {
    key: 'baseUrl', type: 'string', label: 'ParseFlow 地址',
    description: 'ParseFlow 平台地址，官方为 https://api.xiaoxiaoqi.xyz（自部署可填自己的域名）',
    default: DEFAULT_BASE_URL, placeholder: 'https://api.xiaoxiaoqi.xyz',
  },
  {
    key: 'apiKey', type: 'string', label: 'API Key',
    description: '在 ParseFlow 用户中心 → API 密钥 创建（apk_ 开头）；请使用普通用户密钥以便计费到对应账号',
    default: '', placeholder: 'apk_...',
  },
  {
    key: 'trigger', type: 'string', label: '触发指令',
    description: '多个指令用 | 分隔，例如 解析|视频解析|parse',
    default: '解析|视频解析|parse', placeholder: '解析|视频解析|parse',
  },
  {
    key: 'showRawLinks', type: 'boolean', label: '回复包含直链',
    description: '开启后回复附带可复制的视频/图集直链',
    default: true,
  },
];

export function plugin_get_config(ctx) {
  const cfg = loadConfig(ctx);
  return { baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, trigger: cfg.trigger, showRawLinks: cfg.showRawLinks };
}

export function plugin_set_config(ctx, config) {
  const next = {
    baseUrl: String(config?.baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, ''),
    apiKey: String(config?.apiKey ?? '').trim(),
    trigger: String(config?.trigger ?? '解析|视频解析|parse').trim() || '解析|视频解析|parse',
    showRawLinks: config?.showRawLinks !== false,
  };
  if (ctx) { lastCtx = ctx; const p = resolveConfigPath(ctx); if (p) configFile = p; }
  saveConfig(next);
  runtime = next;
}

export function plugin_on_config_change(ctx, ui, key, value) {
  if (!key) return;
  plugin_set_config(ctx, { ...plugin_get_config(ctx), [key]: value });
}

/** 按 HTTP 状态码给出面向普通用户的中文提示（错误码表见 /status-codes.json） */
const HTTP_HINTS = {
  400: '参数错误：分享文本可能为空或超过 4096 字符上限',
  401: 'API Key 无效或已过期：请在插件配置中检查 apiKey（apk_ 开头）',
  403: '账号被禁用或积分不足：请到 ParseFlow 用户中心检查账号状态并充值',
  404: '解析接口不存在：请检查 baseUrl 配置是否正确',
  405: '请求方式不允许：请联系 ParseFlow 服务端排查',
  422: '平台未识别或解析失败：请确认链接来自受支持的平台且分享链接有效',
  429: '请求过于频繁（触发限流）：请稍后重试',
  500: 'ParseFlow 服务内部错误：请稍后重试',
  503: 'ParseFlow 服务已暂停：请稍后再试或联系服务端',
};

/** 组装友好错误信息：中文提示在前，服务端原始信息与请求 ID 附后便于排查（不泄露 apiKey） */
function friendlyHttpError(status, json) {
  const detail = String(json?.message || '').trim();
  const hint = HTTP_HINTS[status] || '';
  const requestId = json?.requestId ? `（请求ID ${json.requestId}）` : '';
  if (hint) {
    return `解析失败：${hint}${detail ? `\n服务端信息：${detail}` : ''}${requestId}`;
  }
  const codeInfo = json?.code != null ? `HTTP ${status} / code ${json.code}` : `HTTP ${status}`;
  return `解析失败：${detail || codeInfo}${requestId}（${codeInfo}）`;
}

/** 供本插件与第三方 kakake 插件调用的解析函数 */
export async function parse(text, options = {}) {
  // 每次调用轻量重读配置，控制台修改 baseUrl/apiKey 后无需重载插件
  if (!process.env.PARSEFLOW_BASE_URL && !process.env.PARSEFLOW_API_KEY) loadConfig(null);
  const baseUrl = String(options.baseUrl || runtime.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const apiKey = String(options.apiKey || runtime.apiKey || '').trim();
  if (!apiKey) throw new Error('未配置 ParseFlow API Key：请在咔咔珂插件配置中填写 apiKey');
  const content = String(text || '').trim();
  if (!content) throw new Error('请提供分享链接或含链接文本');
  const body = { text: content };
  if (options.skipCache) body.skipCache = true;
  let res;
  try {
    res = await fetch(`${baseUrl}/api/v1/media/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
    });
  } catch (e) {
    const reason = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? '请求超时（60 秒）' : (e?.message || String(e));
    throw new Error(`无法连接 ParseFlow（${baseUrl}）：${reason}`);
  }
  const json = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(friendlyHttpError(res.status, json));
  }
  return json.data;
}

export async function plugin_init(ctx) {
  loadConfig(ctx);
  ctx.logger.info('[ParseFlow] 插件已加载，API 地址：', runtime.baseUrl, runtime.apiKey ? '（已配置密钥）' : '（未配置密钥，请在插件配置填写 apiKey）');
}

function getText(event) {
  if (typeof event.message === 'string') return event.message.trim();
  const parts = Array.isArray(event.message) ? event.message : [];
  return parts
    .filter((p) => p && p.type === 'text' && p.data?.text)
    .map((p) => String(p.data.text))
    .join('')
    .trim();
}

async function sendReply(ctx, event, text) {
  const message = [{ type: 'text', data: { text } }];
  if (event.message_type === 'group') {
    await ctx.actions.call('send_group_msg', { group_id: event.group_id, message });
  } else if (event.message_type === 'private') {
    await ctx.actions.call('send_private_msg', { user_id: event.user_id, message });
  }
}

function formatResult(d) {
  const lines = [
    `【${d.platformName || d.platform || '解析成功'}】${d.title || '（无标题）'}`,
  ];
  if (d.author) lines.push(`作者：${d.author}`);
  if (d.description) lines.push(`简介：${String(d.description).slice(0, 120)}`);
  if (runtime.showRawLinks !== false) {
    if (d.videoUrl) lines.push(`视频：${d.videoUrl}`);
    else if (d.audioUrl) lines.push(`音频：${d.audioUrl}`);
    if (d.images?.length) lines.push(`图集：${d.images.length} 张${d.images[0] ? ' · ' + d.images[0] : ''}`);
    if (d.cover) lines.push(`封面：${d.cover}`);
  }
  return lines.join('\n');
}

function triggerRegex() {
  const parts = String(runtime.trigger || '解析').split('|').map((s) => s.trim()).filter(Boolean);
  const escaped = parts.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^(?:${escaped.join('|')})(?:\\s+([\\s\\S]+))?$`, 'i');
}

export async function plugin_onmessage(ctx, event) {
  const text = getText(event);
  if (!text) return;
  const match = triggerRegex().exec(text);
  if (!match) return;
  if (!lastCtx) lastCtx = ctx;
  const input = (match[1] || '').trim();
  if (!input) {
    try { await sendReply(ctx, event, `用法：${String(runtime.trigger || '解析').split('|')[0]} <分享链接或含链接文本>`); }
    catch (e) { ctx.logger?.warn?.('[ParseFlow] 发送提示失败：' + (e?.message || e)); }
    return;
  }
  try {
    const data = await parse(input);
    await sendReply(ctx, event, formatResult(data));
  } catch (e) {
    ctx.logger?.warn?.('[ParseFlow] 解析失败：', e?.message || e);
    // parse() 抛出的已是面向用户的完整中文提示，直接回复，避免重复前缀
    try { await sendReply(ctx, event, String(e?.message || e)); }
    catch (e2) { ctx.logger?.warn?.('[ParseFlow] 回复失败：' + (e2?.message || e2)); }
  }
}

export async function plugin_cleanup() {
  // 无常驻资源
}
