/**
 * QQ 官方机器人（GF-）插件 · ParseFlow 视频解析（完整解析系统）
 *
 * ⚠️ 这是「QQ 官方机器人」（QQ 开放平台，bot.q.qq.com API v2）插件，
 *    和 OneBot / NapCat（kakake- 开头）不是一回事：
 *    · 取文字：  event.content（纯文本字符串，需自己剥 @ 前缀）
 *    · 群：      event.group_openid；发送者：event.author.member_openid
 *    · 单聊发送者：event.author.user_openid
 *    · 消息 id： event.id（被动回复凭证 msg_id）
 *    · 事件类型：event.t（GROUP_AT_MESSAGE_CREATE / GROUP_MESSAGE_CREATE / C2C_MESSAGE_CREATE / INTERACTION_CREATE）
 *    · 发消息：  ctx.actions.call('/v2/groups/{group_openid}/messages', { content, msg_type, msg_id, msg_seq })
 *
 * 指令（主指令名可在配置修改，默认「解析」）：
 *   解析帮助                     Markdown 按钮菜单（无需灰度，msg_type=2 + keyboard，键盘最多 5 行）
 *   解析菜单                     纯文本菜单
 *   解析 <链接或含链接文本>       文字结果（蓝色艾特 + 可选引用回复 + 可选封面）
 *   解析视频 <链接>              下载视频 → 官方分片上传 → 发视频消息
 *   解析图集 <链接>              逐张发图（素材复用：同链接 file_info 有效期内直接复用）
 *   解析刷新 <链接>              跳过服务端缓存强制重新解析
 *   解析状态                     累计解析统计
 *   —— 主人指令（最高主人 / 普通主人）——
 *   解析开关                     查看所有开关状态
 *   解析开启/关闭 <项>           视频/直链/封面/MD/白名单/引用/自动解析
 *   解析密钥 <apk_...>           聊天里直接设置 API 密钥（不带参数查看当前密钥，脱敏显示）
 *   解析冷却 <秒> / 解析上限 <MB> / 解析图数 <张> / 解析重试 <次>
 *   解析白名单 [添加|移除|列表]   群白名单（群内操作当前群）
 *   解析清缓存                   清空素材复用缓存
 *   —— 主人管理（仅最高主人，最高主人在控制台配置里设置）——
 *   解析主人 @用户               添加普通主人
 *   解析删主人 @用户             移除普通主人
 *   解析主人列表                 查看主人列表
 *   —— 自动解析（仿星甲：按群开关，开启后群内出现链接自动解析，无需指令）——
 *   解析开启自动解析 / 解析关闭自动解析（主人或群管理员，群内操作当前群）
 *   —— openid 查询（仿问答插件，支持识别官方机器人）——
 *   我的openid（别名 我的账号 / 我的ID）        获取自己的 OpenID
 *   他的openid（可 +，然后 @ 一或多个用户/机器人）列出被艾特用户与机器人的 OpenID（仅主人）
 *
 * 装法：整个 GF-plugin-parseflow 文件夹拷进 kakake 的 plugins/（文件夹名必须以 GF- 开头）。
 * 配置优先级：环境变量 > 主人指令设置（settings.json）> 控制台配置(config.json) > 默认值；
 * 主人通过指令修改的开关也存 settings.json，覆盖控制台默认值（改回可再次用指令切换）。
 * 也供其它插件通过 ctx.getPluginExports('GF-plugin-parseflow') 复用 parse(text)。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DEFAULT_BASE_URL = 'https://api.xiaoxiaoqi.xyz';
const DEFAULT_TRIGGER = '解析';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const REQUEST_TIMEOUT_MS = 60000;      // ParseFlow 解析接口单次请求超时
const DOWNLOAD_TIMEOUT_MS = 300000;    // 视频/分片 PUT 超时
const VIDEO_HARD_LIMIT_MB = 200;       // 官方硬限制
const MD5_10M_BYTES = 10002432;        // upload_prepare 要求的「前 10MB md5」口径
const PASSIVE_REPLY_LIMIT = 5;         // 同一凭证官方被动回复上限（管理员 50，取保守值）
const DEDUP_MAX = 1000;                // 官方重复推送去重：记录最近 N 条事件 id
const SEQ_MAP_MAX = 500;
const RETRY_DELAY_MS = 3000;           // 解析失败重试间隔
const MEDIA_CACHE_MAX = 200;           // 素材复用缓存上限
const KEYBOARD_MAX_ROWS = 5;           // 官方键盘最多 5 行，超出会发送失败

let runtime = {
  baseUrl: DEFAULT_BASE_URL,
  apiKey: '',
  trigger: DEFAULT_TRIGGER,
  supremeOwner: '',
  showRawLinks: true,
  sendVideo: true,
  autoSendVideo: true,
  sendCover: false,
  mdMenu: true,
  whitelistOnly: false,
  quoteReply: true,
  maxVideoSizeMB: 100,
  maxImages: 4,
  cooldownSec: 0,
  retryCount: 2,
};
let configFile = '';
let lastCtx = null;

const seenEventIds = new Set();
const seenOrder = [];
const msgSeqMap = new Map();
const cooldownMap = new Map();   // key: scope:openid -> last trigger ts
const mediaCache = new Map();    // url -> { fileInfo, expiresAt }
const EMPTY_STATE = () => ({ normalOwners: [], whitelist: [], autoParse: {}, overrides: {}, groupOverrides: {} });
let settings = EMPTY_STATE();

/* ───────────── 统一持久化：控制台配置与主人聊天设置共用同一个 config.json ─────────────
 * 宿主 ctx.configPath = data/<账号>/GF-plugin-parseflow/config.json（= ctx.dataPath/config.json）。
 * · 控制台字段（apiKey/baseUrl/开关等）写在 config.json 顶层
 * · 主人聊天状态（群级开关/主人/白名单/自动解析）写在 config.json 的 _runtime 子对象
 * · API 密钥只有顶层 apiKey 一个字段：控制台填写与「解析密钥」指令写的是同一处，互不覆盖
 * · 兼容旧版独立 settings.json：首次读取时自动迁入 _runtime
 */

function resolveConfigPath(ctx) {
  if (!ctx) return configFile || '';
  if (ctx.configPath) return ctx.configPath;
  if (ctx.dataPath) return path.join(ctx.dataPath, 'config.json');
  return configFile || '';
}

function ensureConfigFile() {
  if (configFile) return configFile;
  const dir = lastCtx?.dataPath;
  if (dir) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
    configFile = path.join(dir, 'config.json');
  }
  return configFile;
}

function readRawConfig() {
  if (!configFile) return {};
  try {
    if (fs.existsSync(configFile)) return JSON.parse(fs.readFileSync(configFile, 'utf8')) || {};
  } catch (e) {
    lastCtx?.logger?.warn?.('[GF-plugin-parseflow] 读取插件配置失败：' + (e?.message || e));
  }
  return {};
}

function writeRawConfig(obj) {
  if (!ensureConfigFile()) return;
  try {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  } catch (e) {
    lastCtx?.logger?.warn?.('[GF-plugin-parseflow] 写入插件配置失败：' + (e?.message || e));
  }
}

/** 从同一个 config.json 的 _runtime 读主人聊天状态（旧 settings.json 自动迁入） */
function loadSettings() {
  const raw = readRawConfig();
  let st = raw._runtime || null;
  let migrated = false;
  if (!st) {
    const legacy = configFile ? path.join(path.dirname(configFile), 'settings.json') : '';
    if (legacy && fs.existsSync(legacy)) {
      try { st = JSON.parse(fs.readFileSync(legacy, 'utf8')); migrated = true; } catch { /* ignore */ }
    }
  }
  const out = {
    normalOwners: Array.isArray(st?.normalOwners) ? st.normalOwners.map(String) : [],
    whitelist: Array.isArray(st?.whitelist) ? st.whitelist.map(String) : [],
    autoParse: st?.autoParse && typeof st.autoParse === 'object' ? st.autoParse : {},
    overrides: st?.overrides && typeof st.overrides === 'object' ? { ...st.overrides } : {},
    groupOverrides: st?.groupOverrides && typeof st.groupOverrides === 'object' ? st.groupOverrides : {},
  };
  // 旧版 settings.json 的 overrides.apiKey 不再使用（密钥统一以 config.json 顶层 apiKey 为准）
  delete out.overrides.apiKey;
  if (migrated) {
    const raw2 = readRawConfig();
    raw2._runtime = out;
    writeRawConfig(raw2);
    lastCtx?.logger?.info?.('[GF-plugin-parseflow] 已将旧 settings.json 状态合并进 config.json（两处配置现已共用同一文件）');
  }
  return out;
}

/** 主人聊天状态写回同一个 config.json（保留控制台配置字段） */
function saveSettings() {
  const raw = readRawConfig();
  raw._runtime = settings;
  writeRawConfig(raw);
}

function loadConfig(ctx) {
  if (ctx) {
    lastCtx = ctx;
    const p = resolveConfigPath(ctx);
    if (p) configFile = p;
    settings = loadSettings();
  }
  const f = readRawConfig();
  const intOr = (v, d) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : d; };
  const ov = settings.overrides || {};
  runtime = {
    baseUrl: String(process.env.PARSEFLOW_BASE_URL || f.baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '') || DEFAULT_BASE_URL,
    // 密钥唯一来源：环境变量 > config.json 顶层 apiKey（控制台与「解析密钥」共用同一字段）
    apiKey: String(process.env.PARSEFLOW_API_KEY || f.apiKey || '').trim(),
    trigger: String(f.trigger || DEFAULT_TRIGGER).trim() || DEFAULT_TRIGGER,
    supremeOwner: String(f.supremeOwner || '').trim(),
    showRawLinks: ov.showRawLinks !== undefined ? ov.showRawLinks !== false : f.showRawLinks !== false,
    sendVideo: ov.sendVideo !== undefined ? ov.sendVideo !== false : f.sendVideo !== false,
    autoSendVideo: ov.autoSendVideo !== undefined ? ov.autoSendVideo !== false : f.autoSendVideo !== false,
    sendCover: ov.sendCover !== undefined ? ov.sendCover !== false : f.sendCover === true,
    mdMenu: ov.mdMenu !== undefined ? ov.mdMenu !== false : f.mdMenu !== false,
    whitelistOnly: ov.whitelistOnly !== undefined ? ov.whitelistOnly !== false : f.whitelistOnly === true,
    quoteReply: ov.quoteReply !== undefined ? ov.quoteReply !== false : f.quoteReply !== false,
    maxVideoSizeMB: Math.min(Math.max(intOr(ov.maxVideoSizeMB ?? f.maxVideoSizeMB, 100), 1), VIDEO_HARD_LIMIT_MB),
    maxImages: Math.min(intOr(ov.maxImages ?? f.maxImages, 4), 10),
    cooldownSec: intOr(ov.cooldownSec ?? f.cooldownSec, 0) || 0,
    retryCount: Math.min(intOr(ov.retryCount ?? f.retryCount, 2), 5),
  };
  return runtime;
}

/** 控制台保存：合并进同一个 config.json，保留 _runtime 主人聊天状态 */
function saveConfig(config) {
  const raw = readRawConfig();
  Object.assign(raw, config);
  writeRawConfig(raw);
}

/**
 * 按作用域写设置（统一写同一个 config.json）：
 * · apiKey → 直接写顶层 apiKey（与控制台共用字段）
 * · 群聊里改（groupOpenid 传入）→ 写 _runtime.groupOverrides[群openid]，仅本群生效
 * · 单聊里改（主人）→ 写 _runtime.overrides，作为全局默认
 */
function applyOverride(key, value, groupOpenid) {
  if (key === 'apiKey' && !groupOpenid) {
    const raw = readRawConfig();
    raw.apiKey = value;
    writeRawConfig(raw);
    loadConfig(null);
    return;
  }
  if (groupOpenid) {
    settings.groupOverrides = settings.groupOverrides || {};
    settings.groupOverrides[groupOpenid] = settings.groupOverrides[groupOpenid] || {};
    settings.groupOverrides[groupOpenid][key] = value;
  } else {
    settings.overrides[key] = value;
  }
  saveSettings();
  loadConfig(null);
}

/** 清空某群的群级覆盖（恢复全局默认） */
function resetGroupOverrides(groupOpenid) {
  if (!groupOpenid) return false;
  if (!settings.groupOverrides?.[groupOpenid]) return false;
  delete settings.groupOverrides[groupOpenid];
  saveSettings();
  loadConfig(null);
  return true;
}

/** 本群生效配置：全局默认 + 本群覆盖合并（各群状态互不跨群） */
function effConfig(event) {
  const g = event?.group_openid;
  const ov = (g && settings.groupOverrides?.[g]) || null;
  return ov && Object.keys(ov).length ? { ...runtime, ...ov } : runtime;
}

/** 密钥脱敏显示（任何回复/日志都不泄露完整密钥） */
function maskKey(k) {
  const s = String(k || '');
  if (!s) return '未设置';
  if (s.length <= 12) return s.slice(0, 4) + '****';
  return s.slice(0, 8) + '****' + s.slice(-4);
}

function apiKeySource() {
  if (process.env.PARSEFLOW_API_KEY) return '环境变量';
  if (readRawConfig().apiKey) return '插件配置 / 解析密钥指令（共用同一字段）';
  return '';
}

/* ───────────── 控制台可视化配置钩子（保存后即时生效，无需重载插件） ───────────── */

export const plugin_config_schema = [
  {
    key: 'apiKey', type: 'string', label: 'API Key',
    description: '在 ParseFlow 用户中心 → API 密钥 创建（apk_ 开头）；主人也可在聊天里用「解析密钥 <apk_...>」直接设置',
    default: '', placeholder: 'apk_...',
  },
  {
    key: 'baseUrl', type: 'string', label: 'ParseFlow 地址',
    description: '填 API 域名（带 https://），默认官方 https://api.xiaoxiaoqi.xyz（自部署可填自己的域名）；完整解析接口为 https://api.xiaoxiaoqi.xyz/api/v1/media/parse，插件自动拼接，末尾不要带 /',
    default: DEFAULT_BASE_URL, placeholder: 'https://api.xiaoxiaoqi.xyz',
  },
  {
    key: 'supremeOwner', type: 'string', label: '最高主人 openid',
    description: '最高主人可添加/移除普通主人、设置密钥与开关；多个用 | 分隔。openid 可在群里发「我的openid」获取',
    default: '', placeholder: 'OPENID1|OPENID2',
  },
  {
    key: 'trigger', type: 'string', label: '主指令名',
    description: '主指令（默认「解析」）；全部子指令自动跟随：解析视频/解析图集/解析刷新/解析状态/解析帮助/解析开启…等',
    default: DEFAULT_TRIGGER, placeholder: DEFAULT_TRIGGER,
  },
  {
    key: 'showRawLinks', type: 'boolean', label: '回复包含直链',
    description: '开启后文本回复附带可复制的视频/图集直链（部分平台 CDN 有防盗链，浏览器裸链 403 属正常）',
    default: true,
  },
  {
    key: 'sendVideo', type: 'boolean', label: '允许发视频消息',
    description: '总开关：关闭后「解析视频」指令与自动发视频都只回文字；开启后「解析视频」会下载视频并分片上传发送',
    default: true,
  },
  {
    key: 'autoSendVideo', type: 'boolean', label: '解析自动发视频',
    description: '开启后「解析」/自动解析拿到视频直链时，除文字结果外自动下载并分片上传发送视频消息（受「允许发视频消息」与视频上限约束）',
    default: true,
  },
  {
    key: 'sendCover', type: 'boolean', label: '文字解析附带封面',
    description: '开启后文字解析成功时随结果一起发送封面图',
    default: false,
  },
  {
    key: 'mdMenu', type: 'boolean', label: 'Markdown 按钮菜单',
    description: '「解析帮助」发 Markdown + 按钮菜单（无需灰度权限，键盘最多 5 行）；关闭则发纯文本菜单',
    default: true,
  },
  {
    key: 'quoteReply', type: 'boolean', label: '引用回复',
    description: '开启后回复引用用户触发解析的那条消息',
    default: true,
  },
  {
    key: 'whitelistOnly', type: 'boolean', label: '启用群白名单',
    description: '开启后只有白名单群能用解析（主人指令不受限）；白名单用「解析白名单 添加/移除/列表」管理',
    default: false,
  },
  {
    key: 'maxVideoSizeMB', type: 'number', label: '视频上传上限（MB）',
    description: '超过此大小不发视频消息、改为回直链；官方硬限制 200MB，视频软限制 30MB（超软限官方自动按文件发送）',
    default: 100, placeholder: '100',
  },
  {
    key: 'maxImages', type: 'number', label: '图集发送张数上限',
    description: '「解析图集」最多发送几张图（1-10，默认 4）',
    default: 4, placeholder: '4',
  },
  {
    key: 'cooldownSec', type: 'number', label: '触发冷却（秒）',
    description: '同一群/同一人两次解析的最小间隔，0 表示不限制（防刷）',
    default: 0, placeholder: '0',
  },
  {
    key: 'retryCount', type: 'number', label: '解析失败自动重试次数',
    description: '网络错误/超时/429/5xx 自动重试（间隔 3 秒），0-5 次；400/401/403/422 不重试',
    default: 2, placeholder: '2',
  },
];

export function plugin_get_config(ctx) {
  return { ...loadConfig(ctx) };
}

export function plugin_set_config(ctx, config) {
  if (ctx) {
    lastCtx = ctx;
    const p = resolveConfigPath(ctx);
    if (p) configFile = p;
    settings = loadSettings(); // 读取同一 config.json 里的 _runtime，避免旧内存覆盖
  }
  saveConfig({
    baseUrl: String(config?.baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, '') || DEFAULT_BASE_URL,
    apiKey: String(config?.apiKey ?? '').trim(),
    supremeOwner: String(config?.supremeOwner ?? '').trim(),
    trigger: String(config?.trigger ?? DEFAULT_TRIGGER).trim() || DEFAULT_TRIGGER,
    showRawLinks: config?.showRawLinks !== false,
    sendVideo: config?.sendVideo !== false,
    autoSendVideo: config?.autoSendVideo !== false,
    sendCover: config?.sendCover === true,
    mdMenu: config?.mdMenu !== false,
    quoteReply: config?.quoteReply !== false,
    whitelistOnly: config?.whitelistOnly === true,
    maxVideoSizeMB: config?.maxVideoSizeMB ?? 100,
    maxImages: config?.maxImages ?? 4,
    cooldownSec: config?.cooldownSec ?? 0,
    retryCount: config?.retryCount ?? 2,
  });
  loadConfig(null);
}

export function plugin_on_config_change(ctx, ui, key, value) {
  if (!key) return;
  plugin_set_config(ctx, { ...plugin_get_config(ctx), [key]: value });
}

/* ───────────── ParseFlow API 调用（含失败自动重试） ───────────── */

/** 按 HTTP 状态码给出面向普通用户的中文提示（错误码表见 /status-codes.json） */
const HTTP_HINTS = {
  400: '参数错误：分享文本可能为空或超过 4096 字符上限',
  401: 'API Key 无效或已过期：请用「解析密钥 <apk_...>」或在插件配置中检查 apiKey',
  403: '账号被禁用或积分不足：请到 ParseFlow 用户中心检查账号状态并充值',
  404: '解析接口不存在：请检查 baseUrl 配置是否正确',
  405: '请求方式不允许：请联系 ParseFlow 服务端排查',
  422: '平台未识别或解析失败：请确认链接来自受支持的平台且分享链接有效',
  429: '请求过于频繁（触发限流）：请稍后重试',
  500: 'ParseFlow 服务内部错误：请稍后重试',
  503: 'ParseFlow 服务已暂停：请稍后再试或联系服务端',
};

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

/** 单次解析（不含重试） */
async function parseOnce(baseUrl, apiKey, content, skipCache) {
  const body = { text: content };
  if (skipCache) body.skipCache = true;
  let res;
  try {
    res = await fetch(`${baseUrl}/api/v1/media/parse`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    const err = new Error(e?.name === 'TimeoutError' || e?.name === 'AbortError'
      ? `无法连接 ParseFlow（${baseUrl}）：请求超时（${Math.round(REQUEST_TIMEOUT_MS / 1000)} 秒）`
      : `无法连接 ParseFlow（${baseUrl}）：${e?.message || e}`);
    err.retryable = true;
    throw err;
  }
  const json = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
  if (res.status < 200 || res.status >= 300) {
    const err = new Error(friendlyHttpError(res.status, json));
    err.retryable = res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503;
    throw err;
  }
  return json.data;
}

/** 供本插件与第三方 GF- 插件调用的解析函数（options: baseUrl / apiKey / skipCache / retry） */
export async function parse(text, options = {}) {
  if (!process.env.PARSEFLOW_BASE_URL && !process.env.PARSEFLOW_API_KEY) loadConfig(null);
  const baseUrl = String(options.baseUrl || runtime.baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const apiKey = String(options.apiKey || runtime.apiKey || '').trim();
  if (!apiKey) throw new Error('未配置 ParseFlow API Key：主人可发「解析密钥 <apk_...>」或在咔咔珂插件配置中填写');
  const content = String(text || '').trim();
  if (!content) throw new Error('请提供分享链接或含链接文本');
  const retry = Math.max(0, Math.floor(Number(options.retry ?? 0)));
  let lastErr = null;
  for (let attempt = 0; attempt <= retry; attempt++) {
    try {
      return await parseOnce(baseUrl, apiKey, content, options.skipCache);
    } catch (e) {
      lastErr = e;
      if (!e?.retryable || attempt >= retry) throw e;
      lastCtx?.logger?.warn?.(`[GF-plugin-parseflow] 解析失败（第 ${attempt + 1} 次），${Math.round(RETRY_DELAY_MS / 1000)} 秒后重试：` + (e?.message || e));
      await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }
  throw lastErr;
}

/* ───────────── 统计（dataPath/stats.json） ───────────── */

function statsFile() {
  const dir = lastCtx?.dataPath;
  return dir ? path.join(dir, 'stats.json') : '';
}

function loadStats() {
  const f = statsFile();
  if (!f) return { total: 0, success: 0, fail: 0, byPlatform: {}, lastAt: '' };
  try {
    const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    return {
      total: s.total || 0, success: s.success || 0, fail: s.fail || 0,
      byPlatform: s.byPlatform && typeof s.byPlatform === 'object' ? s.byPlatform : {},
      lastAt: s.lastAt || '',
    };
  } catch { return { total: 0, success: 0, fail: 0, byPlatform: {}, lastAt: '' }; }
}

function recordStats(data, ok) {
  try {
    const s = loadStats();
    s.total += 1;
    if (ok) s.success += 1; else s.fail += 1;
    const p = ok ? String(data?.platformName || data?.platform || '未知') : '失败';
    s.byPlatform[p] = (s.byPlatform[p] || 0) + 1;
    s.lastAt = new Date().toISOString();
    const f = statsFile();
    if (f) {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(s, null, 2), 'utf8');
    }
  } catch (e) {
    lastCtx?.logger?.warn?.('[GF-plugin-parseflow] 统计写入失败：' + (e?.message || e));
  }
}

function formatStats() {
  const s = loadStats();
  const rate = s.total > 0 ? Math.round((s.success / s.total) * 100) : 0;
  const lines = [
    '📊 ParseFlow 解析统计',
    `累计解析：${s.total} 次（成功 ${s.success} / 失败 ${s.fail}，成功率 ${rate}%）`,
  ];
  const entries = Object.entries(s.byPlatform).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (entries.length) lines.push('平台分布：' + entries.map(([k, v]) => `${k}×${v}`).join('、'));
  if (s.lastAt) {
    try { lines.push(`最近解析：${new Date(s.lastAt).toLocaleString('zh-CN', { hour12: false })}`); } catch { /* ignore */ }
  }
  return lines.join('\n');
}

/** 解析统计面板（MD 蓝字 + 按钮键盘） */
function formatStatsPanel() {
  const s = loadStats();
  const rate = s.total > 0 ? Math.round((s.success / s.total) * 100) : 0;
  const main = String(runtime.trigger).split('|')[0];
  const gray = [
    `累计解析：**${s.total}** 次（成功 ${s.success} / 失败 ${s.fail}，成功率 **${rate}%**）`,
  ];
  const entries = Object.entries(s.byPlatform).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (entries.length) gray.push('平台分布：' + escMd(entries.map(([k, v]) => `${k}×${v}`).join('、')));
  if (s.lastAt) {
    try { gray.push(`最近解析：${new Date(s.lastAt).toLocaleString('zh-CN', { hour12: false })}`); } catch { /* ignore */ }
  }
  gray.push(`快捷操作：${blueLinks([['🔄 跳缓存刷新', `${main}刷新 `], ['🎬 解析视频', `${main}视频 `]])}`);
  return {
    md: [mdTitle('ParseFlow 解析统计'), mdGray(gray), '', mdFooter()].join('\n'),
    rows: [[kbBtn('pf_s_help', '解析帮助', `${main}帮助`, 1), kbBtn('pf_s_parse', '文字解析', `${main} `, 1)]],
  };
}

/* ───────────── 主人系统（最高主人 = 控制台配置；普通主人 = 最高主人指令添加） ───────────── */

function supremeOwnerList() {
  return String(runtime.supremeOwner || '').split('|').map((s) => s.trim()).filter(Boolean);
}

function senderId(event) {
  // 互动事件：群场景用 group_member_openid，单聊用 user_openid
  if (event?.t === 'INTERACTION_CREATE') {
    return String(event.group_member_openid || event.user_openid || event?.author?.member_openid || '');
  }
  const a = event?.author || {};
  return String(a.member_openid || a.user_openid || a.union_openid || '');
}

function isOwner(event) {
  const id = senderId(event);
  if (!id) return false;
  return supremeOwnerList().includes(id) || settings.normalOwners.includes(id);
}

function isGroupAdmin(event) {
  const role = String(event?.author?.member_role || '');
  return role === 'admin' || role === 'owner';
}

/** 取被艾特的用户详情（仿问答插件：openid 从 event.mentions[] 取，正文里的 @ 标记不可靠） */
function mentionDetails(event) {
  const list = Array.isArray(event?.mentions) ? event.mentions : [];
  const seen = new Set();
  const out = [];
  for (const m of list) {
    if (!m) continue;
    const id = String(m.member_openid || m.user_openid || m.id || m.union_openid || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: String(m.member_nickname || m.username || ''),
      isBot: m.bot === true,          // bot=true 为官方机器人条目
      isSelfBot: m.is_you === true,   // is_you=true 为「@ 了当前机器人自己」
    });
  }
  return out;
}

/** 找第一个被艾特的普通用户（添加主人用：排除机器人与机器人自身） */
function findMentionOpenid(event) {
  const people = mentionDetails(event).filter((p) => !p.isBot && !p.isSelfBot);
  return people[0]?.id || '';
}

/* ───────────── 官方机器人事件与回复 ───────────── */

export async function plugin_init(ctx) {
  loadConfig(ctx);
  ctx.logger.info('[GF-plugin-parseflow] 插件已加载，解析接口：', `${runtime.baseUrl}/api/v1/media/parse`,
    runtime.apiKey ? '（密钥 ' + maskKey(runtime.apiKey) + '）' : '（未配置密钥，主人可发「解析密钥 <apk_...>」设置）',
    runtime.supremeOwner ? '' : '（未配置最高主人，主人指令不可用）');
}

/** 群消息有两个事件名，必须同时接受；单聊是 C2C_MESSAGE_CREATE */
const GROUP_MESSAGE_TYPES = ['GROUP_AT_MESSAGE_CREATE', 'GROUP_MESSAGE_CREATE'];

function isMsgEvent(t) {
  return GROUP_MESSAGE_TYPES.includes(t) || t === 'C2C_MESSAGE_CREATE';
}

/** 取文字：实测「接收所有消息」模式下 content 可能带 <@机器人openid> 前缀，必须自己剥 */
function getText(event) {
  let t = String(event?.content || '');
  t = t.replace(/^(?:<@!?[^>]*>\s*)+/, ''); // <@openid> / <@!openid>
  t = t.replace(/^(?:@\S+\s*)+/, '');        // @openid / @昵称
  return t.trim();
}

/** 剥掉正文里所有的 @ 标记（仿问答插件：匹配固定指令时用） */
function stripAllAtTags(s) {
  return String(s || '')
    .replace(/<qqbot-at-user[^>]*>/g, '')
    .replace(/<@!?[^>]*>/g, '')
    .trim();
}

/** 官方为保证可达性会重复推送同一条消息，按事件 id 去重 */
function isDuplicate(event) {
  const id = String(event?.id || '');
  if (!id) return false;
  if (seenEventIds.has(id)) return true;
  seenEventIds.add(id);
  seenOrder.push(id);
  if (seenOrder.length > DEDUP_MAX) {
    const oldest = seenOrder.shift();
    seenEventIds.delete(oldest);
  }
  return false;
}

/** 蓝色艾特：官方新语法 <qqbot-at-user id="xxx" />（⚠️ /> 前必须有空格，否则客户端原样显示不解析；旧 <@userid> 将弃用）；单聊不支持 @，自动跳过 */
function atSender(event) {
  if (event?.t === 'C2C_MESSAGE_CREATE') return '';
  const id = senderId(event);
  return id ? `<qqbot-at-user id="${id}" />` : '';
}

/** 被动回复凭证：消息事件用 msg_id，互动事件用 event_id；超上限后去掉凭证改走主动消息 */
function nextReplyFields(event, extra = {}) {
  const body = { ...extra };
  const eventId = event?.id;
  if (!eventId) return body;
  const n = msgSeqMap.get(eventId) ?? 1;
  msgSeqMap.set(eventId, n + 1);
  if (msgSeqMap.size > SEQ_MAP_MAX) {
    const oldest = msgSeqMap.keys().next().value;
    msgSeqMap.delete(oldest);
  }
  if (n > PASSIVE_REPLY_LIMIT) return body; // 超过同一凭证的被动回复上限，转主动消息
  if (event?.t === 'INTERACTION_CREATE') body.event_id = eventId;
  else body.msg_id = eventId;
  body.msg_seq = n;
  return body;
}

/** 引用回复：引用用户触发消息（message_scene.ext 里 msg_idx= 的值） */
function readMsgIdx(event) {
  const exts = event?.message_scene?.ext;
  if (!Array.isArray(exts)) return '';
  for (const e of exts) {
    const s = String(e || '');
    if (s.startsWith('msg_idx=')) return s.slice('msg_idx='.length);
  }
  return '';
}

function sendTarget(event) {
  if (event?.group_openid) return { scope: 'group', base: `/v2/groups/${event.group_openid}` };
  const id = event?.user_openid || senderId(event);
  if (id) return { scope: 'c2c', base: `/v2/users/${id}` };
  return null;
}

/** 纯文本回复（不带艾特：实测 <qqbot-at-user/> 在 msg_type=0 里不解析会原样显示，艾特只放 Markdown 面板里） */
async function replyText(ctx, event, text, opts = {}) {
  const target = sendTarget(event);
  if (!target) throw new Error('拿不到回复目标（openid），无法发送');
  const body = nextReplyFields(event);
  body.msg_type = 0;
  body.content = text;
  if ((opts.cfg ?? runtime).quoteReply && !opts.noQuote && event?.t !== 'INTERACTION_CREATE') {
    const refIdx = readMsgIdx(event);
    if (refIdx) body.message_reference = { message_id: refIdx };
  }
  await ctx.actions.call(`${target.base}/messages`, body);
}

/** 轻量 MD 通知面板：首行蓝色艾特 + 正文 + 可选蓝字/按钮（需要艾特的场景一律走这里） */
async function replyNotice(ctx, event, title, lines, links = [], kbRows = null) {
  const target = sendTarget(event);
  if (!target) throw new Error('拿不到回复目标（openid），无法发送');
  const md = [
    atSender(event),
    mdTitle(title),
    mdGray([...lines, links.length ? `操作：${blueLinks(links)}` : ''].filter(Boolean)),
    '',
    mdFooter(),
  ].join('\n');
  await replyMarkdown(ctx, event, md, kbRows);
}

/** Markdown 消息（msg_type=2）；可附键盘（指令按钮，非回调） */
async function replyMarkdown(ctx, event, md, kbRows = null) {
  const target = sendTarget(event);
  if (!target) throw new Error('拿不到回复目标（openid），无法发送');
  const body = nextReplyFields(event);
  body.msg_type = 2;
  body.markdown = { content: md };
  const kb = buildKeyboard(kbRows);
  if (kb) body.keyboard = kb;
  await ctx.actions.call(`${target.base}/messages`, body);
}

/** Markdown 敏感字符转义（动态标题/简介用），换行压成空格 */
function escMd(s) {
  return String(s ?? '').replace(/[\[\]]/g, (m) => '\\' + m).replace(/\s*[\r\n]+\s*/g, ' ');
}

/** 蓝字（官方 <qqbot-cmd-input/>，仿问答插件）：点击蓝色文字把指令填入聊天输入框 */
function cmdInput(text, show) {
  const t = String(text ?? '');
  const s = String(show ?? t);
  return `<qqbot-cmd-input text="${encodeURIComponent(t)}" show="${encodeURIComponent(s)}" reference="false"/>`;
}

/** 蓝字组：[[显示文字, 填入指令], ...] */
function blueLinks(items) {
  return (Array.isArray(items) ? items : [])
    .filter((x) => x && x[0])
    .map((x) => cmdInput(x[1] ?? x[0], x[0]))
    .join('  ');
}

/* ── MD 排版体系（仿问答插件：大标题 / 分区 / 灰块 / 蓝链 / 页脚） ── */

/** 大标题：## 标题 */
function mdTitle(t) { return `## ${escMd(t)}`; }
/** 分区：### 小节 */
function mdSection(t) { return `### ${escMd(t)}`; }
/** 灰块：多行引用样式（wenda 灰块同款） */
function mdGray(lines) {
  return (Array.isArray(lines) ? lines : [lines])
    .map((l) => (l === '' ? '>' : `> ${l}`))
    .join('\n');
}
/** 页脚提示 */
function mdFooter() { return mdGray(['点击蓝字直接填入指令（补上链接/参数发送即可），也可点底部按钮。']); }
/** 反馈面板：标题 + 灰块行组（wenda 反馈同款） */
function mdFeedback(title, lines) { return `${mdTitle(title)}\n${mdGray(lines)}`; }

/** 指令按钮（type=2，非回调）：点击把指令填入输入框，不自动发送；data 上限约 100 字符 */
function kbBtn(id, label, data, style = 1) {
  const t = String(label ?? '').slice(0, 20) || '按钮';
  return {
    id: String(id),
    render_data: { label: t, visited_label: t, style },
    action: { type: 2, permission: { type: 2 }, data: String(data ?? '').slice(0, 100), enter: false, unsupport_tips: '当前客户端不支持此操作' },
  };
}

/** 组装键盘：最多 KEYBOARD_MAX_ROWS 行、每行最多 5 个按钮 */
function buildKeyboard(rows) {
  const r = (Array.isArray(rows) ? rows : []).filter((x) => Array.isArray(x) && x.length).slice(0, KEYBOARD_MAX_ROWS);
  if (!r.length) return undefined;
  return { content: { rows: r.map((row) => ({ buttons: row.slice(0, 5) })) } };
}

/** 通用功能面板：MD 正文 + 蓝字 + 指令按钮键盘（mdMenu 关闭时降级为纯文本） */
async function replyPanel(ctx, event, md, kbRows) {
  if (!runtime.mdMenu) return null;
  await replyMarkdown(ctx, event, md, kbRows);
  return true;
}

/** Markdown + 按钮菜单（键盘 ≤5 行；全部为指令按钮，无回调） */
async function replyMarkdownMenu(ctx, event) {
  const target = sendTarget(event);
  if (!target) throw new Error('拿不到回复目标（openid），无法发送');
  const main = String(runtime.trigger).split('|')[0];
  const owner = isOwner(event);
  const md = [
    '# 📖 ParseFlow 解析菜单',
    '---',
    '> 点蓝字直接填入指令（补上链接发送即可），或点底部按钮。',
    '',
    `**解析**：${blueLinks([['文字解析', `${main} `], ['解析视频', `${main}视频 `], ['解析图集', `${main}图集 `], ['跳缓存刷新', `${main}刷新 `]])}`,
    '',
    `**查询**：${blueLinks([['📊 解析状态', `${main}状态`], ['📖 使用帮助', `${main}帮助`], ['我的openid', '我的openid']])}`,
    '',
    owner ? `**主人**：${blueLinks([['⚙️ 开关面板', `${main}开关`], ['👑 主人列表', `${main}主人列表`], ['🔑 设置密钥', `${main}密钥 `]])}` : '',
    owner ? '' : `> 主人指令见 ${blueLinks([['使用帮助', `${main}帮助`]])}；发 ${blueLinks([['我的openid', '我的openid']])} 可查自己的 openid。`,
    '',
    '支持 B站 / 抖音 / 小红书 / 快手 / 微博 等多平台分享链接。',
  ].filter(Boolean).join('\n');
  const rows = [
    [kbBtn('pf_m_parse', '文字解析', `${main} `, 1), kbBtn('pf_m_status', '解析状态', `${main}状态`, 1), kbBtn('pf_m_help', '使用帮助', `${main}帮助`, 1)],
  ];
  if (owner) rows.push([kbBtn('pf_m_panel', '开关面板', `${main}开关`, 0), kbBtn('pf_m_owner', '主人列表', `${main}主人列表`, 0)]);
  const body = nextReplyFields(event);
  body.msg_type = 2;
  body.markdown = { content: md };
  const kb = buildKeyboard(rows);
  if (kb) body.keyboard = kb;
  await ctx.actions.call(`${target.base}/messages`, body);
}

/** 按钮回调：已改用指令按钮（type=2），不再处理回调业务；这里仅 ACK 防止客户端转圈 */
async function handleInteraction(ctx, event) {
  try {
    await ctx.actions.call(`/interactions/${event.id}`, { __method: 'PUT', code: 0 });
  } catch (e) {
    ctx.logger?.warn?.('[GF-plugin-parseflow] 按钮回执 ACK 失败：' + (e?.message || e));
  }
  ctx.logger?.info?.('[GF-plugin-parseflow] 收到按钮回调（已 ACK，不再走回调业务，请用新版指令按钮菜单）');
}

/* ───────────── 视频下载 + 分片上传 + 素材复用 ───────────── */

function md5Hex(buf) { return crypto.createHash('md5').update(buf).digest('hex'); }
function sha1Hex(buf) { return crypto.createHash('sha1').update(buf).digest('hex'); }

function cacheMedia(url, fileInfo, ttlSec) {
  if (!url || !fileInfo) return;
  const t = Number(ttlSec);
  const ms = t > 0 ? Date.now() + t * 1000 : Date.now() + 30 * 24 * 3600 * 1000; // ttl=0 视为长期有效
  mediaCache.set(url, { fileInfo, expiresAt: ms });
  if (mediaCache.size > MEDIA_CACHE_MAX) {
    const oldest = mediaCache.keys().next().value;
    mediaCache.delete(oldest);
  }
}

function getCachedMedia(url) {
  const hit = url ? mediaCache.get(url) : null;
  if (!hit) return null;
  if (hit.expiresAt < Date.now()) { mediaCache.delete(url); return null; }
  return hit.fileInfo;
}

/** 按 ParseFlow 返回的 downloadHeaders 下载视频（部分平台 CDN 校验 Referer/UA） */
async function downloadVideo(url, downloadHeaders) {
  const headers = { 'User-Agent': DEFAULT_UA };
  if (downloadHeaders && typeof downloadHeaders === 'object') Object.assign(headers, downloadHeaders);
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`视频下载失败（HTTP ${res.status}）`);
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

/**
 * 大文件分片上传（官方流程）：
 * 1. {base}/upload_prepare 拿 upload_id / block_size / 各分片预签名 URL
 * 2. 逐片 HTTP PUT 到预签名 URL（注意：走预签名 URL，不是 ctx.actions.call）
 * 3. 每片 PUT 成功后调 {base}/upload_part_finish 通知服务端
 * 4. 带 upload_id 调 {base}/files 完成合并，返回 file_info
 */
async function chunkUpload(ctx, event, buf, fileType, fileName, cacheKey) {
  const cached = getCachedMedia(cacheKey);
  if (cached) return cached;
  const target = sendTarget(event);
  if (!target) throw new Error('拿不到上传目标（openid）');
  const base = target.base;
  const scopeField = target.scope === 'group' ? { group_openid: event.group_openid } : { openid: senderId(event) };

  const prepared = await ctx.actions.call(`${base}/upload_prepare`, {
    ...scopeField,
    file_type: fileType,
    file_size: String(buf.length),
    file_name: fileName,
    md5: md5Hex(buf),
    sha1: sha1Hex(buf),
    md5_10m: md5Hex(buf.subarray(0, Math.min(buf.length, MD5_10M_BYTES))),
  });
  const uploadId = String(prepared?.upload_id || '');
  if (!uploadId) throw new Error('upload_prepare 未返回 upload_id');
  const parts = Array.isArray(prepared?.parts) ? prepared.parts : [];
  if (!parts.length) throw new Error('upload_prepare 未返回分片 parts');
  const defaultBlock = Number(prepared?.block_size) || 5 * 1024 * 1024;

  const sorted = [...parts].sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
  let offset = 0;
  for (const part of sorted) {
    const index = Number(part.index) || 0;
    const presigned = String(part.presigned_url || '');
    if (!presigned) throw new Error(`分片 ${index} 缺少预签名 URL`);
    const blockSize = Number(part.block_size) || Math.min(defaultBlock, buf.length - offset);
    const slice = buf.subarray(offset, Math.min(offset + blockSize, buf.length));
    offset += slice.length;
    let put;
    try {
      put = await fetch(presigned, { method: 'PUT', body: new Uint8Array(slice), signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    } catch (e) {
      throw new Error(`分片 ${index} PUT 异常：${e?.message || e}`);
    }
    if (!put.ok) {
      // 分片 PUT 失败自动重试一次（官方错误码 40093001 建议重试）
      await new Promise((r) => setTimeout(r, 1500));
      put = await fetch(presigned, { method: 'PUT', body: new Uint8Array(slice), signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) }).catch(() => null);
      if (!put || !put.ok) {
        const t = put ? await put.text().catch(() => '') : '';
        throw new Error(`分片 ${index} PUT 失败（HTTP ${put?.status || '无响应'}）：${t.slice(0, 200)}`);
      }
    }
    await ctx.actions.call(`${base}/upload_part_finish`, {
      ...scopeField,
      upload_id: uploadId,
      part_index: index,
      block_size: String(slice.length),
      md5: md5Hex(slice),
    });
  }

  const merged = await ctx.actions.call(`${base}/files`, {
    ...scopeField,
    file_type: fileType,
    srv_send_msg: false,
    upload_id: uploadId,
    file_name: fileName,
  });
  if (!merged?.file_info) throw new Error('分片合并未返回 file_info');
  cacheMedia(cacheKey, merged.file_info, merged.ttl);
  return merged.file_info;
}

/** 发送富媒体消息（msg_type=7）：file_info 来自上传/分片合并接口，原样透传不要解析 */
async function sendMediaMessage(ctx, event, fileInfo) {
  const target = sendTarget(event);
  if (!target) throw new Error('拿不到回复目标（openid），无法发送');
  const body = nextReplyFields(event);
  body.msg_type = 7;
  body.media = { file_info: fileInfo };
  await ctx.actions.call(`${target.base}/messages`, body);
}

/** URL 直传上传（file_type=1 图片 / 2 视频）：平台自行从 url 下载转存，返回 file_info（带素材复用缓存） */
async function uploadByUrl(ctx, event, fileType, url) {
  const cached = getCachedMedia(url);
  if (cached) return cached;
  const target = sendTarget(event);
  if (!target) throw new Error('拿不到上传目标（openid）');
  const scopeField = target.scope === 'group' ? { group_openid: event.group_openid } : { openid: senderId(event) };
  const up = await ctx.actions.call(`${target.base}/files`, { ...scopeField, file_type: fileType, url, srv_send_msg: false });
  if (!up?.file_info) throw new Error('富媒体上传未返回 file_info');
  cacheMedia(url, up.file_info, up.ttl);
  return up.file_info;
}

/** 「解析视频」：下载视频 → 分片上传 → 发 msg_type=7 视频消息；超限/失败回退（cfg = 本群生效配置） */
async function sendVideoMessage(ctx, event, data, cfg = runtime) {
  const videoUrl = String(data?.videoUrl || '');
  if (!videoUrl) throw new Error('本次解析没拿到视频直链，无法发送视频消息');
  // 素材复用：同一链接 file_info 有效期内直接发，跳过下载与分片上传
  const cached = getCachedMedia(videoUrl);
  if (cached) {
    ctx.logger?.info?.('[GF-plugin-parseflow] 素材缓存命中，直接发送视频：', videoUrl);
    await sendMediaMessage(ctx, event, cached);
    return '';
  }
  const limitBytes = (cfg.maxVideoSizeMB ?? runtime.maxVideoSizeMB) * 1024 * 1024;

  ctx.logger?.info?.('[GF-plugin-parseflow] 开始下载视频：', videoUrl);
  const buf = await downloadVideo(videoUrl, data?.downloadHeaders);
  if (buf.length > limitBytes) {
    return `视频太大（约 ${(buf.length / 1024 / 1024).toFixed(1)} MB，上限 ${cfg.maxVideoSizeMB} MB），改为直接给链接：\n${videoUrl}`;
  }
  if (buf.length <= 0) throw new Error('视频下载内容为空');

  ctx.logger?.info?.(`[GF-plugin-parseflow] 下载完成 ${(buf.length / 1024 / 1024).toFixed(1)} MB，开始分片上传…`);
  const fileInfo = await chunkUpload(ctx, event, buf, 2, `parseflow_${Date.now()}.mp4`, videoUrl);
  await sendMediaMessage(ctx, event, fileInfo);
  return '';
}

/** 「解析图集」：逐张 URL 直传发图（素材复用：同一链接有效期内不重复上传） */
async function sendImages(ctx, event, data, cfg = runtime) {
  const images = Array.isArray(data?.images) ? data.images.filter(Boolean) : [];
  if (!images.length) throw new Error('本次解析没拿到图集');
  const urls = images.slice(0, Math.max(1, cfg.maxImages ?? runtime.maxImages));
  let sent = 0;
  for (const url of urls) {
    try {
      const fileInfo = await uploadByUrl(ctx, event, 1, url);
      await sendMediaMessage(ctx, event, fileInfo);
      sent += 1;
    } catch (e) {
      ctx.logger?.warn?.('[GF-plugin-parseflow] 图片发送失败：' + (e?.message || e));
    }
  }
  let text = `图集共 ${images.length} 张，已发送 ${sent} 张`;
  if (sent < urls.length) text += `（${urls.length - sent} 张发送失败，多为平台 CDN 防盗链拦截）`;
  if (sent < images.length && (cfg.showRawLinks ?? runtime.showRawLinks)) text += `\n完整图集直链：\n${images.join('\n')}`;
  return text;
}

/** 文字解析结果后随发封面（开关 sendCover，素材复用避免重复上传） */
async function sendCoverIfNeeded(ctx, event, data, cfg = runtime) {
  if (!(cfg.sendCover ?? runtime.sendCover) || !data?.cover) return;
  try {
    const fileInfo = await uploadByUrl(ctx, event, 1, String(data.cover));
    await sendMediaMessage(ctx, event, fileInfo);
  } catch (e) {
    ctx.logger?.warn?.('[GF-plugin-parseflow] 封面发送失败（不影响结果）：' + (e?.message || e));
  }
}

/* ───────────── 菜单与格式化 ───────────── */

function menuText(mainCmd) {
  return [
    '📖 ParseFlow 解析菜单',
    `① ${mainCmd} <链接或含链接文本> —— 解析并回复文字结果（平台/标题/作者/简介/直链）`,
    `② ${mainCmd}视频 <链接> —— 下载视频并分片上传，直接发视频消息`,
    `③ ${mainCmd}图集 <链接> —— 逐张发送图集图片`,
    `④ ${mainCmd}刷新 <链接> —— 跳过缓存强制重新解析`,
    `⑤ ${mainCmd}状态 —— 查看本机器人累计解析统计`,
    `⑥ ${mainCmd}帮助 —— 显示 Markdown 按钮菜单`,
    '',
    '主人指令：开关 / 密钥 / 白名单 / 主人管理（见文档）。',
    '我的openid / 他的openid（@用户）可查 OpenID。',
    '部分平台 CDN 有防盗链：视频/图片消息发送失败属正常，可改用直链下载。',
  ].join('\n');
}

function switchPanel(cfg = runtime) {
  const on = (v) => (v ? '✅ 开' : '❌ 关');
  const main = String(runtime.trigger).split('|')[0];
  const autoGroups = Object.keys(settings.autoParse || {}).filter((g) => settings.autoParse[g]);
  const scopeNote = '（群内修改仅本群生效；单聊修改为全局默认）';
  return [
    '⚙️ ParseFlow 开关面板（群主/管理员/主人可改）' + scopeNote,
    `发送视频消息：${on(cfg.sendVideo)}（${main}开启/关闭 视频）`,
    `解析自动发视频：${on(cfg.autoSendVideo)}（${main}开启/关闭 自动发视频）`,
    `回复包含直链：${on(cfg.showRawLinks)}（${main}开启/关闭 直链）`,
    `文字解析带封面：${on(cfg.sendCover)}（${main}开启/关闭 封面）`,
    `Markdown 按钮菜单：${on(cfg.mdMenu)}（${main}开启/关闭 MD）`,
    `引用回复：${on(cfg.quoteReply)}（${main}开启/关闭 引用）`,
    `群白名单：${on(cfg.whitelistOnly)}（${main}开启/关闭 白名单）`,
    `视频上限：${cfg.maxVideoSizeMB} MB（${main}上限 <MB>）`,
    `图集张数：${cfg.maxImages} 张（${main}图数 <张>）`,
    `触发冷却：${cfg.cooldownSec} 秒（${main}冷却 <秒>）`,
    `失败重试：${cfg.retryCount} 次（${main}重试 <次>）`,
    `API 密钥：${maskKey(runtime.apiKey)}（来源：${apiKeySource() || '无'}，全局）`,
    `自动解析已开启的群：${autoGroups.length ? autoGroups.length + ' 个' : '无'}`,
  ].join('\n');
}

/** 开关面板（MD 蓝字版，显示本群生效值）：每项开关带「点此切换」蓝字，点按钮也可 */
function switchPanelMd(event, cfg = runtime) {
  const main = String(runtime.trigger).split('|')[0];
  const tg = (label, on, offCmd, onCmd) => on
    ? `${label}：✅ 开  ${blueLinks([['点此关闭', offCmd]])}`
    : `${label}：❌ 关  ${blueLinks([['点此开启', onCmd]])}`;
  const autoGroups = Object.keys(settings.autoParse || {}).filter((g) => settings.autoParse[g]);
  const inGroup = !!(event && event.group_openid);
  const scopeTitle = inGroup ? '以下为**本群**生效值（各群独立、互不影响；单聊修改为全局默认）' : '以下为全局默认值（单聊修改）';
  const md = [
    mdTitle('ParseFlow 开关面板'),
    mdGray([scopeTitle, `可改权限：群主 / 管理员 / 主人  ${blueLinks([['♻️ 恢复本群默认', `${main}重置`]])}`]),
    mdSection('功能开关（点蓝字切换）'),
    mdGray([
      tg('发送视频消息', cfg.sendVideo, `${main}关闭 视频`, `${main}开启 视频`),
      tg('解析自动发视频', cfg.autoSendVideo, `${main}关闭 自动发视频`, `${main}开启 自动发视频`),
      tg('回复包含直链', cfg.showRawLinks, `${main}关闭 直链`, `${main}开启 直链`),
      tg('文字解析带封面', cfg.sendCover, `${main}关闭 封面`, `${main}开启 封面`),
      tg('Markdown 按钮菜单', cfg.mdMenu, `${main}关闭 MD`, `${main}开启 MD`),
      tg('引用回复', cfg.quoteReply, `${main}关闭 引用`, `${main}开启 引用`),
      tg('群白名单', cfg.whitelistOnly, `${main}关闭 白名单`, `${main}开启 白名单`),
      tg('自动解析（本群）', !!(event && event.group_openid && autoParseOn(event.group_openid)), `${main}关闭自动解析`, `${main}开启自动解析`),
    ]),
    mdSection('数值（点蓝字填入指令，补参数发送）'),
    mdGray([
      `视频上限：**${cfg.maxVideoSizeMB} MB**  ${blueLinks([['改上限', `${main}上限 `]])}`,
      `图集张数：**${cfg.maxImages} 张**  ${blueLinks([['改张数', `${main}图数 `]])}`,
      `触发冷却：**${cfg.cooldownSec} 秒**  ${blueLinks([['改冷却', `${main}冷却 `]])}`,
      `失败重试：**${cfg.retryCount} 次**  ${blueLinks([['改重试', `${main}重试 `]])}`,
    ]),
    mdSection('其它'),
    mdGray([
      `API 密钥：${maskKey(runtime.apiKey)}（来源：${apiKeySource() || '无'}，全局）  ${blueLinks([['重设密钥', `${main}密钥 `]])}`,
      `自动解析已开启的群：**${autoGroups.length}** 个`,
      `列表：${blueLinks([['👑 主人列表', `${main}主人列表`], ['📋 群白名单', `${main}白名单`]])}`,
    ]),
    '',
    mdFooter(),
  ].join('\n');
  return {
    md,
    rows: [
      [kbBtn('pf_p_help', '解析帮助', `${main}帮助`, 1), kbBtn('pf_p_status', '解析状态', `${main}状态`, 1)],
      [kbBtn('pf_p_owner', '主人列表', `${main}主人列表`, 1), kbBtn('pf_p_wl', '群白名单', `${main}白名单`, 1)],
    ],
  };
}

function formatResult(d, cfg = runtime) {
  const lines = [
    `【${d.platformName || d.platform || '解析成功'}】${d.title || '（无标题）'}`,
  ];
  if (d.author) lines.push(`作者：${d.author}`);
  if (d.description) lines.push(`简介：${String(d.description).slice(0, 120)}`);
  if (cfg.showRawLinks !== false) {
    if (d.videoUrl) lines.push(`视频：${d.videoUrl}`);
    else if (d.audioUrl) lines.push(`音频：${d.audioUrl}`);
    if (d.images?.length) lines.push(`图集：${d.images.length} 张${d.images[0] ? ' · ' + d.images[0] : ''}`);
    if (d.cover) lines.push(`封面：${d.cover}`);
  }
  return lines.join('\n');
}

/** 解析结果面板（MD 蓝字 + 按钮键盘）：蓝字可一键「重新解析 / 解析视频 / 解析图集」 */
function formatResultPanel(d, input, cfg = runtime) {
  const main = String(runtime.trigger).split('|')[0];
  const gray = [];
  if (d.author) gray.push(`**作者**：${escMd(d.author)}`);
  if (d.description) gray.push(`简介：${escMd(String(d.description).slice(0, 120))}`);
  if (cfg.showRawLinks !== false) {
    if (d.videoUrl) gray.push(`视频直链：${d.videoUrl}`);
    else if (d.audioUrl) gray.push(`音频直链：${d.audioUrl}`);
    if (d.images?.length) gray.push(`图集：${d.images.length} 张`);
    if (d.cover) gray.push(`封面：${d.cover}`);
  }
  // 蓝字快捷指令：⚠️ qqbot-cmd-input 的 text（填入内容）官方限长 100 字符，
  // 超长时只填指令本身（不带链接），用户自行补链接发送，绝不超限（否则 HTTP 400 40034108）
  const links = [];
  const fillCmd = (cmd) => {
    const full = `${cmd} ${input}`;
    return full.length <= 100 ? full : `${cmd} `;
  };
  if (input) {
    links.push(['🔄 重新解析', fillCmd(`${main}刷新`)]);
    if (d.videoUrl) links.push(['🎬 发视频', fillCmd(`${main}视频`)]);
    if (d.images?.length) links.push(['🖼 发图集', fillCmd(`${main}图集`)]);
  }
  links.push(['📊 解析状态', `${main}状态`]);
  gray.push(`快捷操作：${blueLinks(links)}`);
  return {
    md: [mdTitle(`【${d.platformName || d.platform || '解析成功'}】${d.title || '（无标题）'}`), mdGray(gray), '', mdFooter()].join('\n'),
    rows: [[kbBtn('pf_r_help', '解析帮助', `${main}帮助`, 1), kbBtn('pf_r_status', '解析状态', `${main}状态`, 1), kbBtn('pf_r_menu', '解析菜单', `${main}菜单`, 1)]],
  };
}

/* ───────────── 自动解析（仿星甲：按群开关，开启后群内链接自动解析） ───────────── */

/** 提取文本里的分享链接：http(s) 直链 + 常见无协议短链（b23.tv / v.douyin.com / xhslink 等） */
function findUrl(text) {
  const s = String(text || '');
  const m1 = s.match(/https?:\/\/[^\s，,。；！？"'<>【】]+/i);
  if (m1) return m1[0];
  const m2 = s.match(/(?:www\.)?(?:b23\.tv|v\.douyin\.com|xhslink\.com|v\.kuaishou\.com|\w+\.xiaohongshu\.com)\/[A-Za-z0-9_-]+/i);
  return m2 ? 'https://' + m2[0] : '';
}

function autoParseOn(groupOpenid) {
  return !!(groupOpenid && settings.autoParse?.[groupOpenid]);
}

function setAutoParse(groupOpenid, on) {
  if (!groupOpenid) return;
  settings.autoParse = settings.autoParse || {};
  if (on) settings.autoParse[groupOpenid] = true;
  else delete settings.autoParse[groupOpenid];
  saveSettings();
}

/* ───────────── openid 查询（仿问答插件，支持识别官方机器人） ───────────── */

const CMD_MY_OPENID = /^(?:我的openid|我的账号|我的ID)$/i;
const CMD_HIS_OPENID = /^他的openid(?:[+＋]?\s*)?$/i;

async function handleOpenidQuery(ctx, event, raw) {
  const main = String(runtime.trigger).split('|')[0];
  const stripped = stripAllAtTags(raw);
  if (CMD_MY_OPENID.test(stripped)) {
    const openid = senderId(event);
    if (!openid) { await replyText(ctx, event, '无法获取你的 OpenID，请稍后再试'); return; }
    const md = [
      mdTitle('我的 OpenID'),
      atSender(event),
      '',
      cmdInput(openid),
      '',
      mdGray(['点上面的蓝色 OpenID 可自动填入聊天栏，方便复制。', `其它查询：${blueLinks([['他的openid（@用户）', '他的openid '], ['📖 解析菜单', `${main}帮助`]])}`]),
      '',
      mdFooter(),
    ].filter(Boolean).join('\n');
    await replyMarkdown(ctx, event, md, [[kbBtn('pf_id_help', '解析帮助', `${main}帮助`, 1), kbBtn('pf_id_status', '解析状态', `${main}状态`, 1)]]);
    return;
  }
  if (CMD_HIS_OPENID.test(stripped)) {
    if (!isOwner(event)) { await replyText(ctx, event, '取 OpenID 仅主人可用'); return; }
    const people = mentionDetails(event);
    if (!people.length) { await replyText(ctx, event, '没有识别到被艾特的用户。请发「他的openid」并 @ 一个或多个用户或机器人'); return; }
    const lines = [''];
    for (const p of people) {
      const tag = p.isSelfBot ? '（本机器人🤖）' : p.isBot ? '（机器人🤖）' : '';
      lines.push(`${p.name ? `**${escMd(p.name)}**` : ''}${tag} · ${cmdInput(p.id)}`);
    }
    lines.push(`共 **${people.length}** 位。`, `一键操作：${blueLinks([['设为主人', `${main}主人 `], ['删主人', `${main}删主人 `]])}`);
    const md = [
      mdTitle('被艾特用户的 OpenID'),
      ...lines,
      '',
      mdFooter(),
    ].join('\n');
    await replyMarkdown(ctx, event, md, [[kbBtn('pf_id_add', '设为主人', `${main}主人 `, 1), kbBtn('pf_id_del', '删主人', `${main}删主人 `, 1)]]);
    return;
  }
}

/* ───────────── 指令解析与主流程 ───────────── */

// 子指令按「长词优先」排列；\s* 兼容「解析开启视频」与「解析开启 视频」两种写法
function triggerRegex() {
  const parts = String(runtime.trigger || DEFAULT_TRIGGER).split('|').map((s) => s.trim()).filter(Boolean);
  const escaped = parts.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const SUBS = ['主人列表', '删主人', '主人', '开启', '关闭', '状态', '帮助', '菜单', '视频', '图集', '刷新', '白名单', '密钥', '冷却', '上限', '图数', '重置', '重试', '开关', '清缓存'].join('|');
  return new RegExp(`^(?:${escaped.join('|')})(${SUBS})?\\s*([\\s\\S]*)$`, 'i');
}

function checkCooldown(event, cfg = runtime) {
  if (!cfg.cooldownSec) return '';
  const key = (event.group_openid ? 'g:' + event.group_openid : 'u:' + senderId(event));
  const now = Date.now();
  const last = cooldownMap.get(key) || 0;
  const wait = Math.ceil((last + cfg.cooldownSec * 1000 - now) / 1000);
  if (wait > 0) return `解析太频繁啦，请 ${wait} 秒后再试`;
  cooldownMap.set(key, now);
  if (cooldownMap.size > 1000) cooldownMap.delete(cooldownMap.keys().next().value);
  return '';
}

/** 白名单闸门：开启后非白名单群静默忽略（主人指令仍放行） */
function whitelistBlocked(event, cfg = runtime) {
  if (!cfg.whitelistOnly) return false;
  if (event.t === 'C2C_MESSAGE_CREATE') return false; // 单聊不限制
  const g = String(event.group_openid || '');
  return !settings.whitelist.includes(g);
}

/** 消息指令专用的「解析并记统计 + 自动重试」 */
async function parseWithStats(input, skipCache, cfg = runtime) {
  try {
    const data = await parse(input, { skipCache, retry: cfg.retryCount });
    recordStats(data, true);
    return data;
  } catch (e) {
    recordStats(null, false);
    throw e;
  }
}

/* ── 开关 / 主人 / 白名单 / 自动解析 / 密钥 管理 ── */

const SWITCH_MAP = {
  '视频': 'sendVideo', '视频消息': 'sendVideo',
  '自动发视频': 'autoSendVideo', '自动发送视频': 'autoSendVideo',
  '直链': 'showRawLinks', '链接': 'showRawLinks',
  '封面': 'sendCover',
  'md': 'mdMenu', 'markdown': 'mdMenu',
  '白名单': 'whitelistOnly',
  '引用': 'quoteReply', '引用回复': 'quoteReply',
};

const MANAGE_SUBS = ['主人', '删主人', '主人列表', '开关', '开启', '关闭', '冷却', '上限', '图数', '重试', '白名单', '密钥', '清缓存', '重置'];

async function handleManage(ctx, event, sub, input, cfg = runtime) {
  const arg = String(input || '').trim();
  const main = String(runtime.trigger).split('|')[0];

  // —— 密钥：主人可在聊天里直接设置 / 查看（脱敏） ——
  if (sub === '密钥') {
    if (!isOwner(event)) { await replyText(ctx, event, '只有主人可以设置 API 密钥'); return; }
    if (!arg) {
      const ok = await replyPanel(ctx, event, [
        '## 🔑 API 密钥',
        '',
        `当前密钥：**${maskKey(runtime.apiKey)}**`,
        `来源：${apiKeySource() || '未设置'}`,
        '',
        `${blueLinks([['🔑 设置密钥', `${main}密钥 `], ['📊 解析状态', `${main}状态`]])}`,
        '',
        '> 密钥在 ParseFlow 用户中心 → API 密钥 创建（apk_ 开头）。点蓝字填入指令后补上密钥发送即可。',
      ].join('\n'), [[kbBtn('pf_k_status', '解析状态', `${main}状态`, 1), kbBtn('pf_k_panel', '开关面板', `${main}开关`, 1)]]);
      if (!ok) await replyText(ctx, event, [
        '🔑 当前 API 密钥：' + maskKey(runtime.apiKey),
        `来源：${apiKeySource() || '未设置'}`,
        '',
        `设置：${main}密钥 <apk_你的密钥>`,
        '密钥在 ParseFlow 用户中心 → API 密钥 创建（apk_ 开头）。',
      ].join('\n'));
      return;
    }
    if (!/^apk_[A-Za-z0-9_-]{8,}$/.test(arg)) {
      await replyText(ctx, event, '密钥格式不对：应以 apk_ 开头（在 ParseFlow 用户中心 → API 密钥 创建）');
      return;
    }
    applyOverride('apiKey', arg);
    const ok = await replyPanel(ctx, event, [
      '## ✅ API 密钥已设置',
      '',
      `新密钥：**${maskKey(arg)}**（来源：主人指令设置，立即生效）`,
      '',
      `${blueLinks([['📊 测试解析状态', `${main}状态`], ['⚙️ 开关面板', `${main}开关`]])}`,
    ].join('\n'), [[kbBtn('pf_k_status', '解析状态', `${main}状态`, 1)]]);
    if (!ok) await replyText(ctx, event, `✅ API 密钥已设置：${maskKey(arg)}（来源：主人指令设置，立即生效）`);
    return;
  }

  // —— 主人管理：仅最高主人 ——
  if (sub === '主人' || sub === '删主人') {
    if (!isOwner(event)) { await replyText(ctx, event, '只有主人可以管理普通主人'); return; }
    if (!supremeOwnerList().includes(senderId(event))) { await replyText(ctx, event, '只有**最高主人**可以添加/移除普通主人（最高主人在插件配置里设置）'); return; }
    if (event.t === 'C2C_MESSAGE_CREATE') { await replyText(ctx, event, '请在群聊里 @ 用户来设置普通主人'); return; }
    const target = findMentionOpenid(event);
    if (!target) { await replyText(ctx, event, `用法：${main}${sub} @用户`); return; }
    const has = settings.normalOwners.includes(target);
    if (sub === '主人') {
      if (has) { await replyText(ctx, event, '该用户已经是普通主人了'); return; }
      settings.normalOwners.push(target);
      await replyText(ctx, event, `已添加普通主人（当前 ${settings.normalOwners.length} 人）`);
    } else {
      if (!has) { await replyText(ctx, event, '该用户不是普通主人'); return; }
      settings.normalOwners = settings.normalOwners.filter((x) => x !== target);
      await replyText(ctx, event, `已移除普通主人（剩余 ${settings.normalOwners.length} 人）`);
    }
    saveSettings();
    return;
  }
  if (sub === '主人列表') {
    if (!isOwner(event)) { await replyText(ctx, event, '只有主人可以查看主人列表'); return; }
    const ok = await replyPanel(ctx, event, [
      mdTitle('👑 主人列表'),
      mdGray([
        `最高主人：${supremeOwnerList().length ? supremeOwnerList().join('、') : '未设置（请在插件配置里填写最高主人 openid）'}`,
        `普通主人：${settings.normalOwners.length ? settings.normalOwners.join('、') : '无'}`,
        `操作：${blueLinks([['➕ 设为主人', `${main}主人 `], ['➖ 删主人', `${main}删主人 `], ['⚙️ 开关面板', `${main}开关`], ['🔑 设置密钥', `${main}密钥 `]])}`,
      ]),
      '',
      mdFooter(),
    ].join('\n'), [[kbBtn('pf_o_panel', '开关面板', `${main}开关`, 1), kbBtn('pf_o_add', '设为主人', `${main}主人 `, 1)]]);
    if (!ok) await replyText(ctx, event, [
      '👑 主人列表',
      `最高主人：${supremeOwnerList().length ? supremeOwnerList().join('、') : '未设置（请在插件配置里填写最高主人 openid）'}`,
      `普通主人：${settings.normalOwners.length ? settings.normalOwners.join('、') : '无'}`,
    ].join('\n'));
    return;
  }

  // —— 开关查看 ——
  if (sub === '开关') {
    if (cfg.mdMenu) { const p = switchPanelMd(event, cfg); await replyMarkdown(ctx, event, p.md, p.rows); }
    else await replyText(ctx, event, switchPanel(cfg));
    return;
  }

  // —— 以下开关/数值/白名单/自动解析：群内 群主/管理员/主人 可控（仅本群生效）；单聊仅主人（全局默认） ——
  const inGroup = !!(event.group_openid);
  if (!isOwner(event) && !(inGroup && isGroupAdmin(event))) {
    await replyText(ctx, event, '只有群主 / 管理员 / 主人可以修改开关');
    return;
  }
  const scope = inGroup ? String(event.group_openid) : ''; // 空串 = 全局默认（单聊）

  // —— 开 / 关 ——
  if (sub === '开启' || sub === '关闭') {
    const on = sub === '开启';
    if (arg === '自动解析') {
      if (!inGroup) { await replyText(ctx, event, '自动解析只能在群里开关'); return; }
      setAutoParse(String(event.group_openid), on);
      const ok = await replyPanel(ctx, event, [
        mdTitle(`⚙️ 自动解析已${on ? '开启' : '关闭'}`),
        mdGray([
          on ? '本群现在**所有支持平台的链接都会自动解析**，不需要任何指令。' : '本群已关闭自动解析。',
          on ? `关闭：${blueLinks([['❌ 关闭自动解析', `${main}关闭自动解析`]])}` : `开启：${blueLinks([['✅ 开启自动解析', `${main}开启自动解析`]])}`,
          `手动解析依然可用：${blueLinks([[`${main} <链接>`, `${main} `]])}`,
          `其它：${blueLinks([['⚙️ 开关面板', `${main}开关`], ['📖 使用帮助', `${main}帮助`]])}`,
        ]),
        '',
        mdFooter(),
      ].join('\n'), [[kbBtn('pf_a_panel', '开关面板', `${main}开关`, 1), kbBtn(on ? 'pf_a_off' : 'pf_a_on', on ? '关闭自动解析' : '开启自动解析', `${main}${on ? '关闭' : '开启'}自动解析`, 1)]]);
      if (!ok) await replyText(ctx, event, on
        ? '本群已开启自动解析：群里出现支持平台的分享链接会自动解析，无需指令。\n关闭请发：' + main + '关闭自动解析'
        : '本群已关闭自动解析。仍可用 ' + main + ' <链接> 手动解析。');
      return;
    }
    const key = SWITCH_MAP[arg.toLowerCase()] || SWITCH_MAP[arg];
    if (!key) { await replyText(ctx, event, `可开关的项：视频、自动发视频、直链、封面、MD、白名单、引用、自动解析\n查看当前状态：${main}开关`); return; }
    applyOverride(key, on, scope);
    loadConfig(lastCtx); // 立即重载全局默认（本群覆盖由 effConfig 在处理事件时合并）
    const panel = switchPanelMd(event, effConfig(event));
    const scopeNote = inGroup ? '（仅本群生效，其它群不受影响）' : '（单聊修改：作为全局默认）';
    const ok = await replyPanel(ctx, event, [
      mdTitle(`✅ 已${on ? '开启' : '关闭'}「${escMd(arg)}」${scopeNote}`),
      '',
      panel.md.replace(/^## [^\n]+\n/, ''),
    ].join('\n'), panel.rows);
    if (!ok) await replyText(ctx, event, `已${on ? '开启' : '关闭'}「${arg}」${scopeNote}`);
    return;
  }

  // —— 数值设置（群内仅本群生效；单聊为全局默认） ——
  if (sub === '冷却' || sub === '上限' || sub === '图数' || sub === '重试') {
    const n = Math.floor(Number(arg));
    if (!Number.isFinite(n) || n < 0) { await replyText(ctx, event, `用法：${main}${sub} <数字>`); return; }
    if (sub === '冷却') applyOverride('cooldownSec', n, scope);
    if (sub === '上限') applyOverride('maxVideoSizeMB', Math.min(Math.max(n, 1), VIDEO_HARD_LIMIT_MB), scope);
    if (sub === '图数') applyOverride('maxImages', Math.min(Math.max(n, 1), 10), scope);
    if (sub === '重试') applyOverride('retryCount', Math.min(n, 5), scope);
    loadConfig(lastCtx);
    const scopeNote = inGroup ? '（仅本群生效）' : '（全局默认）';
    await replyText(ctx, event, `已设置${scopeNote}`);
    return;
  }

  // —— 重置本群：清空本群所有群级覆盖，恢复全局默认 ——
  if (sub === '重置') {
    if (!inGroup) { await replyText(ctx, event, '重置请在群聊里操作（恢复本群默认）'); return; }
    const had = resetGroupOverrides(String(event.group_openid));
    const panel = switchPanelMd(event, effConfig(event));
    const ok = await replyPanel(ctx, event, [
      mdTitle('♻️ 已恢复本群默认'),
      mdGray([had ? '本群此前修改过的开关/数值已全部恢复为全局默认。' : '本群没有修改过任何开关，无需恢复。', `当前状态见下方面板。`]),
      '',
      panel.md.replace(/^## [^\n]+\n/, ''),
    ].join('\n'), panel.rows);
    if (!ok) await replyText(ctx, event, had ? '已恢复本群默认设置' : '本群没有修改过任何开关');
    return;
  }

  // —— 白名单 ——
  if (sub === '白名单') {
    if (event.t === 'C2C_MESSAGE_CREATE') { await replyText(ctx, event, '白名单请在群聊里操作（作用于当前群）'); return; }
    const g = String(event.group_openid);
    if (arg === '添加' || arg === '加入') {
      if (!settings.whitelist.includes(g)) settings.whitelist.push(g);
      saveSettings();
      await replyText(ctx, event, `已把本群加入白名单（共 ${settings.whitelist.length} 个群）`);
    } else if (arg === '移除' || arg === '删除') {
      settings.whitelist = settings.whitelist.filter((x) => x !== g);
      saveSettings();
      await replyText(ctx, event, `已把本群移出白名单（剩余 ${settings.whitelist.length} 个群）`);
    } else {
      const ok = await replyPanel(ctx, event, [
        mdTitle(`📋 群白名单${cfg.whitelistOnly ? '（已启用）' : '（未启用）'}`),
        mdGray([
          settings.whitelist.length ? settings.whitelist.join('\n') : '空',
          `操作：${blueLinks([['➕ 添加本群', `${main}白名单 添加`], ['➖ 移除本群', `${main}白名单 移除`], [cfg.whitelistOnly ? '关闭白名单' : '启用白名单', `${main}${cfg.whitelistOnly ? '关闭' : '开启'} 白名单`]])}`,
        ]),
        '',
        mdFooter(),
      ].join('\n'), [[kbBtn('pf_w_add', '添加本群', `${main}白名单 添加`, 1), kbBtn('pf_w_del', '移除本群', `${main}白名单 移除`, 1)]]);
      if (!ok) await replyText(ctx, event, [
        '📋 群白名单' + (cfg.whitelistOnly ? '（已启用）' : '（未启用，用 ' + main + '开启 白名单 启用）'),
        settings.whitelist.length ? settings.whitelist.join('\n') : '空',
        '',
        `添加本群：${main}白名单 添加`,
        `移除本群：${main}白名单 移除`,
      ].join('\n'));
    }
    return;
  }

  // —— 清缓存 ——
  if (sub === '清缓存') {
    const count = mediaCache.size;
    mediaCache.clear();
    await replyText(ctx, event, `已清空素材复用缓存（此前 ${count} 项）`);
    return;
  }
}

/* ── 解析动作 ── */

async function doParseAction(ctx, event, sub, input, cfg = runtime) {
  const main = String(runtime.trigger).split('|')[0];
  if (!input) {
    const tip = sub === '视频' ? `用法：${main}视频 <分享链接或含链接文本>`
      : sub === '图集' ? `用法：${main}图集 <分享链接或含链接文本>`
      : sub === '刷新' ? `用法：${main}刷新 <分享链接或含链接文本>`
      : `用法：${main} <分享链接或含链接文本>`;
    await replyNotice(ctx, event, '用法提示', [
      tip,
      `发送「${main}帮助」查看完整菜单，或直接点下方蓝字。`,
    ], [[`📖 ${main}帮助`, `${main}帮助`], [`📊 ${main}状态`, `${main}状态`]], [[kbBtn('pf_u_help', '解析帮助', `${main}帮助`, 1), kbBtn('pf_u_menu', '解析菜单', `${main}菜单`, 1)]]);
    return;
  }
  const cd = checkCooldown(event, cfg);
  if (cd) { await replyNotice(ctx, event, '解析太频繁', [cd], [[`📖 ${main}帮助`, `${main}帮助`]]); return; }

  const data = await parseWithStats(input, sub === '刷新', cfg);

  if (sub === '视频') {
    if (!cfg.sendVideo) {
      await replyNotice(ctx, event, '「解析视频」功能已关闭', formatResult(data, cfg).split('\n'), [[`📊 ${main}状态`, `${main}状态`]]);
      return;
    }
    await replyNotice(ctx, event, '🎬 正在解析视频', [
      '已拿到视频直链，正在下载并分片上传，请稍候…',
      '大视频上传需要一些时间，完成后自动发出视频消息。',
    ], [[`📖 ${main}帮助`, `${main}帮助`], [`📊 ${main}状态`, `${main}状态`]]);
    const fallback = await sendVideoMessage(ctx, event, data, cfg);
    if (fallback) await replyNotice(ctx, event, '视频过大，改为直链', fallback.split('\n'), [[`📊 ${main}状态`, `${main}状态`]]);
    return;
  }
  if (sub === '图集') {
    const text2 = await sendImages(ctx, event, data, cfg);
    await replyNotice(ctx, event, '🖼 图集发送结果', text2.split('\n'), [[`📖 ${main}帮助`, `${main}帮助`]]);
    return;
  }
  // 默认：解析结果面板（MD 蓝字一键重解/发视频/发图集）+ 可选封面 + 可选自动发视频
  if (cfg.mdMenu) {
    const p = formatResultPanel(data, input, cfg);
    await replyMarkdown(ctx, event, p.md, p.rows);
  } else {
    await replyText(ctx, event, formatResult(data, cfg));
  }
  await sendCoverIfNeeded(ctx, event, data, cfg);
  if (cfg.sendVideo && cfg.autoSendVideo && data.videoUrl) {
    try {
      const fallback = await sendVideoMessage(ctx, event, data, cfg);
      if (fallback) await replyNotice(ctx, event, '视频过大，改为直链', fallback.split('\n'), [[`📊 ${main}状态`, `${main}状态`]]);
    } catch (e) {
      // 自动发视频失败不打断：文字结果/直链已经在上面给出
      ctx.logger?.warn?.('[GF-plugin-parseflow] 自动发视频失败（不影响文字结果）：', e?.message || e);
    }
  }
}

/* ── 事件入口 ── */

export async function plugin_onmessage(ctx, event) {
  if (!event) return;
  if (event.t === 'INTERACTION_CREATE') {
    if (event.type !== 11 && event.type !== 12) return;
    if (isDuplicate(event)) return;
    if (!lastCtx) lastCtx = ctx;
    await handleInteraction(ctx, event);
    return;
  }
  if (!isMsgEvent(event.t)) return;
  if (isDuplicate(event)) return;
  const text = getText(event);
  if (!text) return;
  if (!lastCtx) lastCtx = ctx;
  if (!runtime.apiKey && !process.env.PARSEFLOW_API_KEY) loadConfig(ctx);

  // —— openid 查询（固定指令，不随主指令名变化，仿问答插件） ——
  const strippedForId = stripAllAtTags(text);
  if (CMD_MY_OPENID.test(strippedForId) || CMD_HIS_OPENID.test(strippedForId)) {
    try { await handleOpenidQuery(ctx, event, text); }
    catch (e) { ctx.logger?.warn?.('[GF-plugin-parseflow] openid 查询失败：' + (e?.message || e)); }
    return;
  }

  const match = triggerRegex().exec(text);
  // 本群生效配置（群级覆盖 + 全局默认合并；各群状态互不跨群）
  const cfg = effConfig(event);
  if (match) {
    const sub = String(match[1] || '').toLowerCase();
    const input = String(match[2] || '').trim();
    try {
      // 管理指令：不需要白名单/冷却/apiKey
      if (MANAGE_SUBS.includes(sub)) {
        await handleManage(ctx, event, sub, input, cfg);
        return;
      }
      if (sub === '帮助') {
        if (cfg.mdMenu) await replyMarkdownMenu(ctx, event);
        else await replyText(ctx, event, menuText(String(runtime.trigger).split('|')[0]));
        return;
      }
      if (sub === '菜单') {
        if (cfg.mdMenu) await replyMarkdownMenu(ctx, event);
        else await replyText(ctx, event, menuText(String(runtime.trigger).split('|')[0]));
        return;
      }
      if (sub === '状态') {
        if (cfg.mdMenu) { const p = formatStatsPanel(); await replyMarkdown(ctx, event, p.md, p.rows); }
        else await replyText(ctx, event, formatStats());
        return;
      }

      // 解析动作：受白名单约束
      if (whitelistBlocked(event, cfg)) { ctx.logger?.info?.('[GF-plugin-parseflow] 本群不在白名单，忽略'); return; }
      await doParseAction(ctx, event, sub, input, cfg);
    } catch (e) {
      ctx.logger?.warn?.('[GF-plugin-parseflow] 处理失败：', e?.message || e);
      try { await replyText(ctx, event, String(e?.message || e)); }
      catch (e2) { ctx.logger?.warn?.('[GF-plugin-parseflow] 回复失败：' + (e2?.message || e2)); }
    }
    return;
  }

  // —— 自动解析（仿星甲）：群里开了开关、消息不是指令、含支持平台链接 → 自动解析 ——
  if (event.t !== 'C2C_MESSAGE_CREATE' && autoParseOn(event.group_openid) && !whitelistBlocked(event, cfg)) {
    const url = findUrl(text);
    if (url) {
      try {
        const cd = checkCooldown(event, cfg);
        if (cd) return; // 自动解析触发冷却时静默跳过
        const data = await parseWithStats(url, false, cfg);
        if (cfg.mdMenu) {
          const p = formatResultPanel(data, url, cfg);
          // 面板标题前加「自动解析」标识（formatResultPanel 的 md 首行是 ## 标题）
          await replyMarkdown(ctx, event, p.md.replace(/^## /, '## ⚡ 自动解析 · '), p.rows);
        } else {
          await replyText(ctx, event, '自动解析：\n' + formatResult(data, cfg));
        }
        await sendCoverIfNeeded(ctx, event, data, cfg);
        if (cfg.sendVideo && cfg.autoSendVideo && data.videoUrl) {
          try {
            await sendVideoMessage(ctx, event, data, cfg);
          } catch (e) {
            ctx.logger?.warn?.('[GF-plugin-parseflow] 自动发视频失败（静默）：', e?.message || e);
          }
        }
      } catch (e) {
        ctx.logger?.warn?.('[GF-plugin-parseflow] 自动解析失败（静默）：', e?.message || e);
      }
    }
  }
}

export async function plugin_cleanup() {
  seenEventIds.clear();
  seenOrder.length = 0;
  msgSeqMap.clear();
  cooldownMap.clear();
  mediaCache.clear();
}
