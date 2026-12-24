/**
 * 咔咔珂（kakake）插件适配 · ParseFlow 视频解析
 * 直接把本目录拷进 kakake 的 plugins/ 即可加载（纯 ESM JS，零依赖）。
 *
 * 配置（二选一）：
 *   1) 环境变量：PARSEFLOW_BASE_URL / PARSEFLOW_API_KEY
 *   2) 插件数据目录 config.json：{ "baseUrl": "http://127.0.0.1:8790", "apiKey": "apk_..." }
 *
 * 也供其它插件通过 ctx.getPluginExports('kakake-plugin-parseflow') 复用 parse(text)。
 */
import fs from 'node:fs';
import path from 'node:path';

let runtime = { baseUrl: 'http://127.0.0.1:8790', apiKey: '' };

function loadConfig(ctx) {
  let fileConfig = {};
  try {
    const p = path.join(ctx.dataPath || '', 'config.json');
    if (fs.existsSync(p)) fileConfig = JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch { /* ignore */ }
  runtime = {
    baseUrl: String(process.env.PARSEFLOW_BASE_URL || fileConfig.baseUrl || 'http://127.0.0.1:8790').replace(/\/+$/, ''),
    apiKey: String(process.env.PARSEFLOW_API_KEY || fileConfig.apiKey || '').trim(),
  };
  return runtime;
}

/** 供本插件与第三方 kakake 插件调用的解析函数 */
export async function parse(text, options = {}) {
  const baseUrl = String(options.baseUrl || runtime.baseUrl).replace(/\/+$/, '');
  const apiKey = String(options.apiKey || runtime.apiKey).trim();
  if (!apiKey) throw new Error('未配置 ParseFlow API Key（请在插件 config.json 中设置 apiKey）');
  const res = await fetch(`${baseUrl}/api/v1/media/parse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ text: String(text || '').trim() }),
  });
  const json = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
  if (res.status < 200 || res.status >= 300) throw new Error(json.message || `解析失败（HTTP ${res.status} / code ${json.code}）`);
  return json.data;
}

export async function plugin_init(ctx) {
  loadConfig(ctx);
  ctx.logger.info('[ParseFlow] 插件已加载，API 地址：', runtime.baseUrl, runtime.apiKey ? '（已配置密钥）' : '（未配置密钥，请设置 apiKey）');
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
  if (d.description) lines.push(`简介：${d.description.slice(0, 120)}`);
  if (d.videoUrl) lines.push(`视频：${d.videoUrl}`);
  else if (d.audioUrl) lines.push(`音频：${d.audioUrl}`);
  if (d.images?.length) lines.push(`图集：${d.images.length} 张 · ${d.images[0]}`);
  if (d.cover) lines.push(`封面：${d.cover}`);
  return lines.join('\n');
}

export async function plugin_onmessage(ctx, event) {
  const text = getText(event);
  if (!text) return;
  const match = /^(?:解析|视频解析|parse)\s+([\s\S]+)$/i.exec(text);
  if (!match) return;
  const input = match[1].trim();
  if (!input) {
    await sendReply(ctx, event, '用法：解析 <分享链接或含链接文本>');
    return;
  }
  try {
    const data = await parse(input);
    await sendReply(ctx, event, formatResult(data));
  } catch (e) {
    ctx.logger.warn('[ParseFlow] 解析失败：', e.message);
    await sendReply(ctx, event, `解析失败：${e.message}`);
  }
}

export async function plugin_cleanup() {
  // 无常驻资源
}
