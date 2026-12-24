/* ParseFlow 控制台：前台体验 / API 文档 / 用户中心 / 管理后台（零依赖，兼容桌面与移动端） */
import { getLang, setLang, applyI18n, translateText } from './i18n.js';
const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const navEl = $('#mainNav');
const authArea = $('#authArea');
const backdrop = $('#modalBackdrop');
const modalBody = $('#modalBody');
const modalTitle = $('#modalTitle');
const toastStack = $('#toastStack');

const state = {
  user: null,
  publicSettings: {},
  userState: null,
  adminState: null,
  route: 'home',
  userTab: 'overview',
  adminTab: 'overview',
  exampleLang: 'nodejs',
  platformFilter: 'builtin',
  parseResult: null,
  parsing: false,
  selectedKey: '',
  tutorialDocs: [],
  tutorialIndex: 0,
};

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtTime(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}
function fmtNum(n) {
  return typeof n === 'number' ? n.toLocaleString('zh-CN') : '—';
}
function toast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = translateText(msg, getLang());
  toastStack.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}
async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });
  const json = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
  return { ...json, status: res.status, ok: res.status >= 200 && res.status < 300 };
}
function codeExamples(baseUrl, apiKey) {
  const url = `${baseUrl}/api/v1/media/parse`;
  const key = apiKey || 'YOUR_API_KEY';
  return {
    curl: `# POST：链接或含链接文本
curl -X POST '${url}' \\
  -H 'Content-Type: application/json' \\
  -H 'Authorization: Bearer ${key}' \\
  -d '{"text":"7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/"}'

# GET：直接传 url 参数（密钥放请求头或 ?key=）
curl -G '${url}' \\
  -H 'Authorization: Bearer ${key}' \\
  --data-urlencode 'url=https://www.bilibili.com/video/BV1xx411c7mD'`,

    nodejs: `// Node.js 18+（内置 fetch，零依赖，可直接运行）
const BASE = '${baseUrl}';
const API_KEY = '${key}';
const TEXT = '7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接'; // 支持含链接文本

async function parse(text) {
  const res = await fetch(BASE + '/api/v1/media/parse', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + API_KEY,
    },
    body: JSON.stringify({ text }),
  });
  const json = await res.json();
  if (res.status < 200 || res.status >= 300) throw new Error('HTTP ' + res.status + ' [' + json.code + '] ' + json.message);
  return json;
}

parse(TEXT).then(({ data, meta }) => {
  console.log('平台：', data.platformName, '（引擎：' + data.source + '）');
  console.log('标题：', data.title);
  console.log('作者：', data.author);
  console.log('封面：', data.cover);
  console.log('视频：', data.videoUrl || '（无）');
  console.log('图集：', data.images.length, '张');
  console.log('耗时：', meta.elapsedMs, 'ms');
}).catch((e) => { console.error('解析失败：', e.message); process.exitCode = 1; });`,

    typescript: `// TypeScript（Node.js 18+，可用 tsx parse.ts 运行）
interface Envelope<T> {
  ok: boolean; code: number; message: string; requestId: string;
  data: T | null; meta?: { api: string; version: string; elapsedMs: number };
}
interface MediaData {
  source: 'builtin' | 'local-ext';
  platform: string; platformName: string; type: string;
  title: string; description: string; author: string;
  cover: string; videoUrl: string | null; images: string[];
  audioUrl: string; stats: Record<string, number>;
}

const BASE = '${baseUrl}';
const API_KEY = '${key}';

export async function parseShareText(text: string): Promise<Envelope<MediaData>> {
  const res = await fetch(BASE + '/api/v1/media/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
    body: JSON.stringify({ text }), // text 可为纯链接或含链接文本
  });
  const json = (await res.json()) as Envelope<MediaData>;
  if (res.status < 200 || res.status >= 300 || !json.data) throw new Error('HTTP ' + res.status + ' [' + json.code + '] ' + json.message);
  return json;
}

parseShareText('https://www.bilibili.com/video/BV1xx411c7mD')
  .then((r) => console.log(r.data!.platformName, r.data!.title, r.data!.videoUrl))
  .catch((e: unknown) => console.error(e));`,

    php: `<?php
// PHP 8.0+（cURL 扩展，PHP 8.3.38 已实测通过）
declare(strict_types=1);

$baseUrl = '${baseUrl}';
$apiKey  = '${key}';
$text    = '7.22 复制打开抖音，看看【示例】https://www.bilibili.com/video/BV1xx411c7mD 复制此链接';

$ch = curl_init($baseUrl . '/api/v1/media/parse');
curl_setopt_array($ch, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        'Content-Type: application/json; charset=utf-8',
        'Authorization: Bearer ' . $apiKey,
    ],
    CURLOPT_POSTFIELDS => json_encode(['text' => $text], JSON_UNESCAPED_UNICODE),
    CURLOPT_TIMEOUT => 45,
]);
$body = curl_exec($ch);
$err  = curl_error($ch);
curl_close($ch);
if ($body === false) throw new RuntimeException('请求失败：' . $err);

$json = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
if (empty($json['ok'])) {
    fwrite(STDERR, '解析失败 [' . ($json['code'] ?? -1) . ']：' . ($json['message'] ?? '未知') . PHP_EOL);
    exit(1);
}
$data = $json['data'];
echo '平台：', $data['platformName'], PHP_EOL;
echo '标题：', $data['title'], PHP_EOL;
echo '作者：', $data['author'], PHP_EOL;
echo '视频：', $data['videoUrl'] ?? '（无）', PHP_EOL;
echo '图集：', count($data['images'] ?? []), ' 张', PHP_EOL;`,
  };
}

/* ───────────── 导航与登录态 ───────────── */

function   syncRoute() {
  const hash = (location.hash || '#/home').replace(/^#\/?/, '');
  const [route] = hash.split('/');
  state.route = ['home', 'docs', 'tutorials', 'user', 'admin'].includes(route) ? route : 'home';
  if (state.route === 'user' && !state.user) state.route = 'home';
  if (state.route === 'admin' && state.user?.role !== 'admin') state.route = 'home';
}

function renderNav() {
  const items = [
    { key: 'home', label: '前台体验', href: '#/home' },
    { key: 'docs', label: 'API 文档', href: '#/docs' },
    { key: 'tutorials', label: '使用教程', href: '#/tutorials' },
    ...(state.user ? [{ key: 'user', label: '用户中心', href: '#/user' }] : []),
    ...(state.user?.role === 'admin' ? [{ key: 'admin', label: '管理后台', href: '#/admin' }] : []),
  ];
  navEl.innerHTML = items.map((it) => `<a href="${it.href}" class="${state.route === it.key ? 'active' : ''}">${esc(it.label)}</a>`).join('');
  const langBtn = $('#langBtn');
  if (langBtn) langBtn.textContent = { 'zh-CN': '简', 'zh-TW': '繁', en: 'EN' }[getLang()] || '简';
  authArea.innerHTML = state.user
    ? `<span class="chip ${state.user.role === 'admin' ? 'builtin' : ''}">${esc(state.user.username)}${state.user.role === 'admin' ? ' · 管理员' : ''} · ${fmtNum(state.user.credits)} 积分</span>
       <button type="button" class="btn btn-soft btn-sm" data-action="logout">退出</button>`
    : `<button type="button" class="btn btn-primary btn-sm" data-action="open-auth">登录 / 注册</button>`;
}

async function refreshState() {
  const auth = await api('/api/auth/me');
  state.user = auth.ok ? auth.data.user : null;
  const pub = await api('/api/auth/public');
  state.publicSettings = pub.ok ? pub.data : {};
  if (state.user) {
    const us = await api('/api/user/state');
    if (us.ok) state.userState = us.data;
  } else {
    state.userState = null;
  }
  if (state.user?.role === 'admin') {
    const adm = await api('/admin/api/state');
    if (adm.ok) state.adminState = adm.data;
  } else {
    state.adminState = null;
  }
  syncRoute();
  renderNav();
  renderView();
}

/* ───────────── 前台体验页（截图同款解析面板） ───────────── */

function renderParseResult(r) {
  if (!r) return '';
  if (!r.ok) {
    return `<div class="card result warn-box">解析失败（${esc(r.code)}）：${esc(r.message)}</div>`;
  }
  const d = r.data || {};
  const rows = [];
  if (d.source) rows.push(['引擎', d.source === 'builtin' ? '内置引擎' : '本地扩展解析器']);
  if (d.platformName) rows.push(['平台', d.platformName]);
  if (d.type) rows.push(['类型', d.type]);
  if (d.author) rows.push(['作者', d.author]);
  if (d.duration) rows.push(['时长', `${d.duration} 秒`]);
  if (d.publishTime) rows.push(['发布时间', d.publishTime]);
  if (d.description) rows.push(['简介', d.description]);
  return `<div class="card result">
    <div class="section-head"><div><h2 class="card-title">解析结果</h2><p class="card-sub">耗时 ${r.meta?.elapsedMs ?? 0} ms · 请求 ID ${esc(r.requestId || '')}</p></div>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy-json">复制 JSON</button></div>
    <div class="result-head">
      ${d.cover ? `<img class="result-cover" src="${esc(d.cover)}" alt="封面" referrerpolicy="no-referrer" />` : ''}
      <div class="result-info">
        <h3 class="result-title">${esc(d.title || '（无标题）')}</h3>
        <div class="result-meta"><span class="chip builtin">${esc(d.platformName || d.platform || '未知平台')}</span>
          <span>来源：${esc(d.source === 'builtin' ? '内置本地引擎' : '本地扩展解析器')}</span></div>
        <div class="result-desc">${esc(d.description || '')}</div>
      </div>
    </div>
    <table class="kv-table">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
    ${d.videoUrl ? `<div class="btn-row"><a class="btn btn-primary btn-sm" href="${esc(d.videoUrl)}" target="_blank" rel="noopener">打开视频直链</a>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(d.videoUrl)}">复制视频地址</button></div>` : ''}
    ${d.audioUrl ? `<div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(d.audioUrl)}">复制音频地址</button></div>` : ''}
    ${Array.isArray(d.images) && d.images.length ? `<div class="gallery">${d.images.slice(0, 24).map((img) => {
      const url = typeof img === 'string' ? img : img?.url || img?.image || '';
      return url ? `<img src="${esc(url)}" alt="图集" loading="lazy" referrerpolicy="no-referrer" />` : '';
    }).join('')}</div>` : ''}
  </div>`;
}

function renderHome() {
  const apis = state.adminState?.apis || state.userState?.apis || [];
  const platforms = apis[0]?.platforms || [];
  const builtin = platforms.filter((p) => p.source === '内置引擎');
  const extended = platforms.filter((p) => p.source !== '内置引擎');
  const shown = state.platformFilter === 'ext' ? extended : builtin;
  const engine = state.adminState?.engines?.local;

  app.innerHTML = `
  <div class="section-head">
    <div><h1>多平台链接解析，一个 API 全覆盖</h1><p>粘贴分享文本即可拿到结构化媒体数据；支持 Node.js / TypeScript / PHP 调用</p></div>
    <span class="chip builtin">内置 8 平台 · 本地</span>
    <span class="chip ext">本地扩展 ${engine?.platforms ?? 42} 平台 · 在线</span>
  </div>

  <div class="hero">
    <div class="parse-panel">
      <label class="field-label" for="parseInput">链接或含链接文本</label>
      <textarea id="parseInput" class="parse-textarea" placeholder="粘贴 B 站 / 抖音 / 小红书 / 快手 / TikTok / X(推特) / Telegram 分享链接..."></textarea>
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-action="parse" ${state.parsing ? 'disabled' : ''}>${state.parsing ? '解析中…' : '<svg class="parse-btn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg> 解析'}</button>
        <button type="button" class="btn btn-soft" data-action="clear-input">清空</button>
        ${!state.user ? '<span class="muted" style="font-size:12px;align-self:center">登录后可使用个人额度与 API Key</span>' : ''}
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">快速开始</h3>
      <p class="card-sub">三步接入你的业务</p>
      <div class="stat-card" style="margin-bottom:10px"><small>1 · 注册登录并进入用户中心</small><strong style="font-size:14px">创建 API Key</strong></div>
      <div class="stat-card" style="margin-bottom:10px"><small>2 · 在代码请求头携带密钥</small><strong class="mono" style="font-size:12px">Authorization: Bearer apk_…</strong></div>
      <div class="stat-card"><small>3 · POST 分享链接获取 JSON</small><strong class="mono" style="font-size:12px">/api/v1/media/parse</strong></div>
      <div class="btn-row"><a class="btn btn-soft btn-sm" href="#/user">查看调用示例 →</a></div>
    </div>
  </div>

  <div id="parseResultSlot">${renderParseResult(state.parseResult)}</div>

  <div class="card" style="margin-top:18px">
    <div class="section-head"><div><h2 class="card-title">支持平台</h2><p class="card-sub">内置 8 平台 + 本地扩展 45 平台，全部在本机服务器解析，不依赖任何上游服务</p></div>
      <div class="tabs" style="margin:0">
        <button type="button" class="tab ${state.platformFilter === 'builtin' ? 'active' : ''}" data-action="filter" data-value="builtin">内置 ${builtin.length}</button>
        <button type="button" class="tab ${state.platformFilter === 'ext' ? 'active' : ''}" data-action="filter" data-value="ext">扩展 ${extended.length}</button>
      </div>
    </div>
    <div class="chip-row">${shown.map((p) => `<span class="chip ${state.platformFilter === 'ext' ? 'ext' : 'builtin'}">${esc(p.name)}</span>`).join('') || '<span class="muted">—</span>'}</div>
  </div>`;
}

async function runParse() {
  const input = $('#parseInput');
  const text = input?.value.trim();
  if (!text) return toast('请先粘贴链接或含链接文本', true);
  state.parsing = true;
  renderHome();
  const payload = { text };
  const res = state.user
    ? await api('/api/user/demo', { method: 'POST', body: payload })
    : await api('/api/auth/public', { method: 'GET' }).then(async (p) => {
        // 未登录用户提示登录（体验页与用户积分绑定）
        return { status: 401, ok: false, code: 40101, message: '请先登录后再使用在线解析体验' };
      });
  state.parsing = false;
  state.parseResult = res;
  if (res.ok && state.user) {
    const us = await api('/api/user/state');
    if (us.ok) state.userState = us.data;
    state.user.credits = us.data.user.credits;
  }
  renderNav();
  renderView();
  if (!res.ok) toast(res.message || '解析失败', true);
}

/* ───────────── 用户中心 ───────────── */

function renderUserCenter() {
  const s = state.userState;
  if (!s) return app.innerHTML = '<div class="card">正在加载…</div>';
  const tabs = [
    ['overview', '概览'], ['keys', 'API Key'], ['examples', '调用示例'], ['logs', '调用日志'],
  ];
  let content = '';
  if (state.userTab === 'overview') {
    content = `<div class="grid-stats">
        <div class="stat-card"><small>积分余额</small><strong>${fmtNum(s.user.credits)}</strong></div>
        <div class="stat-card"><small>累计调用</small><strong>${fmtNum(s.stats.totalCalls)}</strong></div>
        <div class="stat-card"><small>成功 / 失败</small><strong>${fmtNum(s.stats.successCalls)} / ${fmtNum(s.stats.failedCalls)}</strong></div>
        <div class="stat-card"><small>账号 QPS（次/分）</small><strong>${fmtNum(s.user.qps)}</strong></div>
      </div>
      <div class="card" style="margin-top:16px"><h3 class="card-title">计费与限流规则</h3>
        <p class="card-sub">每次成功解析扣 ${s.settings.creditCostPerCall} 积分；用户 QPS ${s.settings.defaultQps} 次/分；平台全局 QPS ${s.settings.globalQps} 次/分；单 Key 可单独设置上限。</p>
        <div class="btn-row"><a class="btn btn-primary btn-sm" href="#/user" data-action="utab" data-value="keys">立即创建 API Key</a>
        <a class="btn btn-soft btn-sm" href="#/user" data-action="utab" data-value="examples">查看多语言示例</a></div>
      </div>`;
  } else if (state.userTab === 'keys') {
    content = `<div class="card"><h3 class="card-title">创建 API Key</h3><p class="card-sub">密钥仅在创建时完整显示一次，请妥善保存</p>
      <div class="form-grid">
        <div class="field"><label>名称</label><input class="input" id="newKeyName" placeholder="例如：我的生产环境" /></div>
        <div class="field"><label>单 Key 限流（次/分，0=跟随账号）</label><input class="input" id="newKeyRate" type="number" min="0" value="0" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-key">创建密钥</button></div>
      <div id="newSecretSlot"></div>
      </div>
      <div class="card"><h3 class="card-title">我的密钥（${s.keys.length}）</h3>
      ${s.keys.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>名称</th><th>掩码</th><th>限流</th><th>调用次数</th><th>状态</th><th>操作</th></tr></thead><tbody>
        ${s.keys.map((k) => `<tr><td>${esc(k.name)}</td><td class="mono">${esc(k.mask)}</td><td>${k.rateLimit || '跟随账号'}</td><td>${fmtNum(k.calls)}</td>
          <td><span class="tag ${k.enabled ? 'ok' : 'off'}">${k.enabled ? '启用' : '禁用'}</span></td>
          <td><button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(k.mask)}">复制掩码</button>
            <button type="button" class="btn btn-soft btn-sm" data-action="toggle-key" data-value="${esc(k.id)}">${k.enabled ? '禁用' : '启用'}</button>
            <button type="button" class="btn btn-danger btn-sm" data-action="delete-key" data-value="${esc(k.id)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">还没有 API Key，先创建一个吧</div>'}</div>`;
  } else if (state.userTab === 'examples') {
    const key = state.selectedKey || s.keys.find((k) => k.enabled)?.mask || 'YOUR_API_KEY';
    const codes = codeExamples(s.baseUrl, key);
    content = `<div class="card"><h3 class="card-title">多语言调用示例</h3><p class="card-sub">同一接口，Node.js / TypeScript / PHP 均可直接调用</p>
      <div class="field" style="max-width:320px;margin-bottom:14px"><label>示例使用的密钥（可粘贴完整 Key）</label><input class="input mono" id="exampleKey" value="${esc(key)}" /></div>
      <div class="tabs">${['nodejs', 'typescript', 'php'].map((l) => `<button type="button" class="tab ${state.exampleLang === l ? 'active' : ''}" data-action="elang" data-value="${l}">${l === 'nodejs' ? 'Node.js' : l === 'typescript' ? 'TypeScript' : 'PHP 8.3'}</button>`).join('')}</div>
      <pre class="code"><code>${esc(codes[state.exampleLang])}</code></pre>
      <div class="btn-row"><button type="button" class="btn btn-soft btn-sm" data-action="copy-code">复制代码</button>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(s.baseUrl + '/api/v1/media/parse')}">复制接口地址</button></div>
      <div class="warn-box" style="margin-top:14px">GET 方式也支持：<code class="mono">GET ${esc(s.baseUrl)}/api/v1/media/parse?url=ENCODED_URL</code>（密钥放 Authorization 头或 ?key= 参数）。跨域 CORS 已开放。</div>
    </div>`;
  } else {
    content = `<div class="card"><div class="section-head"><div><h2 class="card-title">调用日志</h2><p class="card-sub">最近 100 条个人调用记录</p></div>
      <button type="button" class="btn btn-danger btn-sm" data-action="clear-user-logs">清空日志</button></div>
      ${s.logs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>接口</th><th>状态</th><th>积分</th><th>耗时</th><th>说明</th></tr></thead><tbody>
      ${s.logs.map((l) => `<tr><td>${fmtTime(l.at)}</td><td class="mono">${esc(l.api)}</td>
        <td><span class="tag ${l.ok ? 'ok' : 'fail'}">${l.status} ${esc(l.code)}</span></td><td>${l.creditsCost || 0}</td><td>${l.elapsedMs || 0}ms</td>
        <td title="${esc(l.message)}">${esc((l.message || '').slice(0, 40))}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无调用记录</div>'}</div>`;
  }

  app.innerHTML = `
  <div class="section-head"><div><h1>用户中心</h1><p>${esc(s.user.username)} · 余额 ${fmtNum(s.user.credits)} 积分 · 注册于 ${fmtTime(s.user.createdAt)}</p></div></div>
  <div class="tabs">${tabs.map(([k, label]) => `<button type="button" class="tab ${state.userTab === k ? 'active' : ''}" data-action="utab" data-value="${k}">${label}</button>`).join('')}</div>
  ${content}`;
}

/* ───────────── 管理后台 ───────────── */

function renderAdmin() {
  const s = state.adminState;
  if (!s) return app.innerHTML = '<div class="card">正在加载…</div>';
  const tabs = [['overview', '总览与引擎'], ['users', '用户与积分'], ['settings', '全局设置'], ['logs', '全站日志']];
  let content = '';
  if (state.adminTab === 'overview') {
    content = `<div class="grid-stats">
      <div class="stat-card"><small>注册用户</small><strong>${fmtNum(s.stats.userCount)}</strong></div>
      <div class="stat-card"><small>API Key 总数</small><strong>${fmtNum(s.stats.keyCount)}</strong></div>
      <div class="stat-card"><small>成功调用</small><strong>${fmtNum(s.stats.successCalls)}</strong></div>
      <div class="stat-card"><small>失败调用</small><strong>${fmtNum(s.stats.failedCalls)}</strong></div>
    </div>
    <div class="card" style="margin-top:16px"><h3 class="card-title">解析引擎状态</h3>
      <div class="switch-row"><div><strong>内置解析引擎</strong><small>${esc(s.engines.builtin.name)}</small></div><span class="tag ok">在线 · 8 平台</span></div>
      <div class="switch-row"><div><strong>本地扩展解析器</strong><small>${esc(s.engines.local.name)}</small></div>
        <span class="tag ok">在线 · ${s.engines.local.platforms} 平台</span></div>
      <div class="warn-box" style="margin-top:12px">全部解析在本机 Node.js 进程内完成，不调用任何第三方解析服务；无需配置上游地址或 API Key。</div>
    </div>
    <div class="card"><h3 class="card-title">全站 API Key（${s.keys.length}）</h3>
      ${s.keys.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>名称</th><th>掩码</th><th>所属用户</th><th>调用</th><th>状态</th><th>操作</th></tr></thead><tbody>
      ${s.keys.map((k) => `<tr><td>${esc(k.name)}</td><td class="mono">${esc(k.mask)}</td><td>${esc(s.users.find((u) => u.id === k.userId)?.username || '—')}</td><td>${fmtNum(k.calls)}</td>
        <td><span class="tag ${k.enabled ? 'ok' : 'off'}">${k.enabled ? '启用' : '禁用'}</span></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="admin-toggle-key" data-value="${esc(k.id)}">${k.enabled ? '禁用' : '启用'}</button>
        <button type="button" class="btn btn-danger btn-sm" data-action="admin-delete-key" data-value="${esc(k.id)}">删除</button></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无密钥</div>'}
    </div>`;
  } else if (state.adminTab === 'users') {
    content = `<div class="card"><h3 class="card-title">新建用户</h3>
      <div class="form-grid"><div class="field"><label>用户名</label><input class="input" id="newUserName" placeholder="3-32 位字母数字" /></div>
      <div class="field"><label>密码（至少 6 位）</label><input class="input" id="newUserPass" type="password" /></div></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="create-user">创建用户</button></div>
    </div>
    <div class="card"><h3 class="card-title">用户列表（${s.users.length}）</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>用户名</th><th>角色</th><th>积分</th><th>QPS/分</th><th>状态</th><th>积分操作</th><th>操作</th></tr></thead><tbody>
      ${s.users.map((u) => `<tr><td>${esc(u.username)}</td>
        <td>${u.role === 'admin' ? '<span class="tag admin">管理员</span>' : '<span class="tag">用户</span>'}</td>
        <td class="mono">${fmtNum(u.credits)}</td><td>${u.qps || '默认'}</td>
        <td><span class="tag ${u.enabled ? 'ok' : 'off'}">${u.enabled ? '正常' : '禁用'}</span></td>
        <td><input class="input" style="width:92px;padding:4px 8px" type="number" id="creditDelta-${esc(u.id)}" placeholder="+100 / -50" />
          <button type="button" class="btn btn-soft btn-sm" data-action="adjust-credits" data-value="${esc(u.id)}">调整</button></td>
        <td><button type="button" class="btn btn-soft btn-sm" data-action="toggle-user" data-value="${esc(u.id)}">${u.enabled ? '禁用' : '启用'}</button></td></tr>`).join('')}
      </tbody></table></div>
    </div>`;
  } else if (state.adminTab === 'settings') {
    const st = s.settings;
    content = `<div class="card"><h3 class="card-title">运营开关</h3>
      ${[
        ['apiEnabled', 'API 服务总开关', '关闭后所有 /api/v1/* 请求立即返回 503'],
        ['homepageEnabled', '前台体验页', '是否允许访问首页'],
        ['demoEnabled', '在线体验解析', '登录用户在首页的解析体验（10 次/分）'],
        ['registrationEnabled', '开放用户注册', '关闭后新用户无法自助注册'],
        ['strictCredits', '积分严格校验', '积分不足时拒绝调用'],
      ].map(([k, label, desc]) => `<div class="switch-row"><div><strong>${label}</strong><small>${desc}</small></div>
        <input type="checkbox" data-setting="${k}" ${st[k] ? 'checked' : ''} /></div>`).join('')}
      <div class="form-grid" style="margin-top:16px">
        ${[['defaultCredits', '新用户赠送积分'], ['defaultQps', '新用户 QPS（次/分）'], ['globalQps', '平台全局 QPS（次/分）'], ['creditCostPerCall', '每次成功解析扣费'], ['dailyRegisterLimit', '每日注册上限']]
          .map(([k, label]) => `<div class="field"><label>${label}</label><input class="input" type="number" min="0" data-setting="${k}" value="${Number(st[k] ?? 0)}" /></div>`).join('')}
        <div class="field"><label>IP 黑名单（逗号分隔）</label><input class="input" data-setting="ipBlacklist" value="${esc((st.ipBlacklist || []).join(', '))}" /></div>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="save-settings">保存设置</button></div>
    </div>`;
  } else {
    content = `<div class="card"><div class="section-head"><div><h2 class="card-title">全站调用日志</h2><p class="card-sub">最近 200 条</p></div>
      <button type="button" class="btn btn-danger btn-sm" data-action="clear-all-logs">清空全部</button></div>
      ${s.logs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>时间</th><th>用户</th><th>接口</th><th>状态</th><th>积分</th><th>耗时</th><th>IP</th><th>说明</th></tr></thead><tbody>
      ${s.logs.map((l) => `<tr><td>${fmtTime(l.at)}</td><td>${esc(l.username || '—')}</td><td class="mono">${esc(l.api)}</td>
        <td><span class="tag ${l.ok ? 'ok' : 'fail'}">${l.status} ${esc(l.code)}</span></td><td>${l.creditsCost || 0}</td><td>${l.elapsedMs || 0}ms</td>
        <td class="mono">${esc(l.ip || '')}</td><td title="${esc(l.message)}">${esc((l.message || '').slice(0, 36))}</td></tr>`).join('')}
      </tbody></table></div>` : '<div class="empty">暂无调用记录</div>'}</div>`;
  }
  app.innerHTML = `
  <div class="section-head"><div><h1>管理后台</h1><p>ParseFlow v${esc(s.version)} · 独立运营控制台</p></div></div>
  <div class="tabs">${tabs.map(([k, label]) => `<button type="button" class="tab ${state.adminTab === k ? 'active' : ''}" data-action="atab" data-value="${k}">${label}</button>`).join('')}</div>
  ${content}`;
}

/* ───────────── API 文档与完整示例 ───────────── */

function renderDocs() {
  const baseUrl = state.userState?.baseUrl || location.origin;
  const key = state.selectedKey || state.userState?.keys?.find((k) => k.enabled)?.mask || 'YOUR_API_KEY';
  const codes = codeExamples(baseUrl, key);
  const langs = [['curl', 'cURL'], ['nodejs', 'Node.js'], ['typescript', 'TypeScript'], ['php', 'PHP 8.3']];
  const tabs = [['spec', '接口规范'], ['examples', '完整示例'], ['try', '在线调试'], ['faq', '接入指南']];
  if (!state.docsTab) state.docsTab = 'spec';

  let content = '';
  if (state.docsTab === 'spec') {
    content = `
    <div class="card"><h3 class="card-title">接口概览</h3>
      <table class="kv-table">
        <tr><td>接口地址</td><td class="mono">POST ${esc(baseUrl)}/api/v1/media/parse</td></tr>
        <tr><td>兼容方法</td><td>POST（JSON body） / GET（query 参数） / OPTIONS（CORS 预检）</td></tr>
        <tr><td>鉴权方式</td><td class="mono">Authorization: Bearer &lt;API_KEY&gt;</td></tr>
        <tr><td>备选鉴权</td><td class="mono">X-API-Key: &lt;API_KEY&gt;</td> 或 <span class="mono">?key=&lt;API_KEY&gt;</span></td></tr>
        <tr><td>内容类型</td><td class="mono">application/json; charset=utf-8</td></tr>
        <tr><td>跨域 CORS</td><td>已开放，浏览器 / 后端 / 移动端均可直接调用</td></tr>
        <tr><td>解析范围</td><td>内置 8 平台 + 本地扩展 45 平台，全程本地解析、零上游依赖</td></tr>
      </table>
    </div>
    <div class="card"><h3 class="card-title">请求参数</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>参数</th><th>类型</th><th>必填</th><th>说明</th></tr></thead><tbody>
        <tr><td class="mono">text</td><td>string</td><td>与 url 二选一</td><td>链接或含链接文本（支持整段中文分享文案，自动提取 URL）</td></tr>
        <tr><td class="mono">url</td><td>string</td><td>与 text 二选一</td><td>text 的别名，适合直接传 URL</td></tr>
        <tr><td class="mono">link</td><td>string</td><td>与 text 二选一</td><td>text 的别名</td></tr>
      </tbody></table></div>
    </div>
    <div class="card"><h3 class="card-title">响应字段（data）</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>字段</th><th>类型</th><th>说明</th></tr></thead><tbody>
        ${[
          ['source', 'string', 'builtin（内置引擎）/ local-ext（本地扩展）'],
          ['platform', 'string', '平台代码，如 blbl / dy / xhs'],
          ['platformName', 'string', '平台中文名'],
          ['type', 'string', 'video / image / audio / live / animated / unknown'],
          ['title', 'string', '作品标题'],
          ['description', 'string', '作品文案或简介'],
          ['author', 'string', '作者昵称'],
          ['cover', 'string', '封面图片地址'],
          ['videoUrl', 'string|null', '无水印视频直链'],
          ['videoList', 'string[]', '多视频列表（首项与 videoUrl 相同）'],
          ['images', 'string[]', '图集地址列表'],
          ['audioUrl', 'string', '背景音乐 / 独立音频地址'],
          ['stats', 'object', '播放 / 点赞 / 评论 / 分享 / 收藏等计数'],
          ['tags', 'string[]', '标签列表'],
          ['duration', 'number|null', '时长（秒）'],
          ['publishTime', 'string', '发布时间'],
        ].map(([k, t, d]) => `<tr><td class="mono">${k}</td><td class="mono">${t}</td><td>${d}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="card-sub" style="margin:12px 0 0">外层统一信封：<span class="mono">{ ok, code, message, requestId, data, meta }</span>，meta 含 api / version / elapsedMs / rateLimit。</p>
    </div>
    <div class="card"><h3 class="card-title">错误码</h3>
      <div class="table-wrap"><table class="data"><thead><tr><th>HTTP</th><th>code</th><th>说明</th></tr></thead><tbody>
        ${[
          ['400', '40001 / 40002 / 40003', '缺少参数 / 文本过长 / JSON 非法'],
          ['401', '40101', '未提供或无效 API Key'],
          ['403', '40301–40304', '账号禁用 / 密钥禁用 / 积分不足 / IP 黑名单'],
          ['422', '42201–42203', '平台未识别或解析失败'],
          ['429', '42901 / 42902 / 42903', 'Key / 账号 / 平台全局三级限流'],
          ['503', '50300', 'API 总开关已关闭'],
        ].map(([h, c, d]) => `<tr><td>${h}</td><td class="mono">${c}</td><td>${d}</td></tr>`).join('')}
      </tbody></table></div>
    </div>`;
  } else if (state.docsTab === 'examples') {
    content = `<div class="card"><h3 class="card-title">完整可运行示例</h3>
      <p class="card-sub">默认填入你的密钥（可在下方切换），覆盖 POST / GET、含链接文本、错误处理与 UTF-8 编码</p>
      <div class="field" style="max-width:420px;margin-bottom:14px"><label>示例使用的 API Key</label><input class="input mono" id="exampleKey" value="${esc(key)}" /></div>
      <div class="tabs">${langs.map(([k, label]) => `<button type="button" class="tab ${state.exampleLang === k ? 'active' : ''}" data-action="elang" data-value="${k}">${label}</button>`).join('')}</div>
      <pre class="code"><code>${esc(codes[state.exampleLang] || codes.nodejs)}</code></pre>
      <div class="btn-row"><button type="button" class="btn btn-primary btn-sm" data-action="copy-code">复制代码</button>
      <button type="button" class="btn btn-soft btn-sm" data-action="copy" data-value="${esc(baseUrl + '/api/v1/media/parse')}">复制接口地址</button></div>
      <div class="warn-box" style="margin-top:14px">仓库内还附带可直接运行的完整文件：<span class="mono">examples/nodejs/parse.mjs</span>、<span class="mono">examples/nodejs/parse.ts</span>、<span class="mono">examples/php/parse.php</span>。</div>
    </div>`;
  } else if (state.docsTab === 'try') {
    content = `<div class="card"><h3 class="card-title">在线调试</h3>
      <p class="card-sub">使用当前密钥发起真实请求，立即查看完整 JSON 响应</p>
      <div class="field"><label>API Key（留空则使用登录态体验额度）</label><input class="input mono" id="tryKey" placeholder="${esc(state.userState?.keys?.find((k) => k.enabled)?.mask || 'apk_...')}" /></div>
      <div class="field" style="margin-top:12px"><label>链接或含链接文本</label>
        <textarea class="parse-textarea" id="tryText" placeholder="粘贴分享链接或整段分享文案..."></textarea></div>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="docs-try">发送请求</button></div>
      <div id="tryResultSlot" style="margin-top:14px">${state.tryResult ? `<pre class="code"><code>${esc(JSON.stringify(state.tryResult, null, 2))}</code></pre>` : ''}</div>
    </div>`;
  } else {
    content = `<div class="card"><h3 class="card-title">接入与部署指南</h3>
      <table class="kv-table">
        <tr><td>1. 获取密钥</td><td>注册登录 → 用户中心 → API Key → 创建密钥（仅显示一次，请保存）</td></tr>
        <tr><td>2. 计费与限流</td><td>每次成功解析扣积分（管理员可配置）；Key / 账号 / 平台全局三级 QPS 限流，响应头带 X-RateLimit-*</td></tr>
        <tr><td>3. Nginx 反代</td><td>在 .env 设置 <code class="mono">API_PLATFORM_TRUSTED_PROXIES=127.0.0.1</code>，Nginx 透传 X-Real-IP / X-Forwarded-For，真实 IP 用于限流与黑名单</td></tr>
        <tr><td>4. Ubuntu 22.04</td><td><code class="mono">sudo bash scripts/install-ubuntu22.sh</code> 一键安装 systemd 服务；亦支持 Docker Compose</td></tr>
        <tr><td>5. 咔咔珂插件</td><td>将 <code class="mono">integrations/kakake-plugin/kakake-plugin-parseflow</code> 拷入 plugins/，配置 baseUrl 与 apiKey 后使用「解析 &lt;链接&gt;」指令</td></tr>
        <tr><td>6. 扩展新 API</td><td>在 <code class="mono">src/registry/</code> 新增定义并加入 APIS 数组，文档/鉴权/限流/日志自动生成</td></tr>
      </table>
    </div>`;
  }

  app.innerHTML = `
  <div class="section-head"><div><h1>API 文档</h1><p>完整接口规范、多语言示例与在线调试</p></div>
    <span class="chip builtin">RESTful · JSON · CORS</span></div>
  <div class="tabs">${tabs.map(([k, label]) => `<button type="button" class="tab ${state.docsTab === k ? 'active' : ''}" data-action="dtab" data-value="${k}">${label}</button>`).join('')}</div>
  ${content}`;
}

/* ───────────── 使用教程（从 使用教程/*.md 加载） ───────────── */

function mdToHtml(md) {
  const lines = String(md || '').replace(/\r\n/g, '\n').split('\n');
  let html = '', inCode = false, inTable = false;
  for (const line of lines) {
    if (/^```/.test(line)) {
      if (inCode) { html += '</code></pre>'; inCode = false; }
      else { html += '<pre class="code"><code>'; inCode = true; }
      continue;
    }
    if (inCode) { html += esc(line) + '\n'; continue; }
    if (/^\|/.test(line)) {
      if (!inTable) { html += '<table><thead><tr>'; inTable = 'head'; }
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (inTable === 'head') { html += cells.map((c) => `<th>${esc(c)}</th>`).join('') + '</tr></thead><tbody>'; inTable = 'body'; }
      else if (!/^[\s|:-]+$/.test(line)) html += '<tr>' + cells.map((c) => `<td>${esc(c)}</td>`).join('') + '</tr>';
      continue;
    }
    if (inTable) { html += '</tbody></table>'; inTable = false; }
    if (/^#\s/.test(line)) html += `<h1>${esc(line.replace(/^#\s/, ''))}</h1>`;
    else if (/^##\s/.test(line)) html += `<h2>${esc(line.replace(/^##\s/, ''))}</h2>`;
    else if (/^###\s/.test(line)) html += `<h3>${esc(line.replace(/^###\s/, ''))}</h3>`;
    else if (/^\s*[-*]\s/.test(line)) html += `<li>${esc(line.replace(/^\s*[-*]\s/, ''))}</li>`;
    else if (line.trim()) html += `<p>${esc(line).replace(/`([^`]+)`/g, '<code>$1</code>')}</p>`;
  }
  if (inCode) html += '</code></pre>';
  if (inTable) html += '</tbody></table>';
  return html;
}

async function loadTutorials() {
  const lang = getLang() === 'en' ? 'en' : 'zh';
  const res = await api(`/api/tutorials?lang=${encodeURIComponent(lang)}`);
  state.tutorialDocs = res.ok && Array.isArray(res.data?.items) ? res.data.items : [];
  if (state.tutorialIndex >= state.tutorialDocs.length) state.tutorialIndex = 0;
  renderView();
}

function renderTutorials() {
  const docs = state.tutorialDocs;
  if (!docs.length) {
    app.innerHTML = `<div class="section-head"><div><h1>使用教程</h1><p>加载中…</p></div></div><div class="card">正在加载教程…</div>`;
    if (!state._tutorialLoaded) { state._tutorialLoaded = true; void loadTutorials(); }
    return;
  }
  const cur = docs[state.tutorialIndex] || docs[0];
  app.innerHTML = `
  <div class="section-head"><div><h1>使用教程</h1><p>从入门到部署与二次开发，完整操作指南</p></div>
    <span class="chip builtin">${docs.length} 篇文档</span></div>
  <div class="doc-layout">
    <div class="card doc-nav">${docs.map((d, i) => `<button type="button" class="${i === state.tutorialIndex ? 'active' : ''}" data-action="tutorial" data-value="${i}">${esc(d.title)}</button>`).join('')}</div>
    <div class="card doc-body">${mdToHtml(cur.content)}</div>
  </div>`;
}

function renderView() {
  if (state.route === 'tutorials') renderTutorials();
  else if (state.route === 'docs') renderDocs();
  else if (state.route === 'user') renderUserCenter();
  else if (state.route === 'admin') renderAdmin();
  else renderHome();
  applyI18n(app, getLang());
}

/* ───────────── 登录 / 注册弹窗 ───────────── */

function openAuth(mode = 'login') {
  modalTitle.textContent = mode === 'register' ? '注册新账号' : '登录 ParseFlow';
  modalBody.innerHTML = `
    <div class="tabs">
      <button type="button" class="tab ${mode === 'login' ? 'active' : ''}" data-action="auth-mode" data-value="login">登录</button>
      <button type="button" class="tab ${mode === 'register' ? 'active' : ''}" data-action="auth-mode" data-value="register">注册</button>
    </div>
    <div class="field"><label>用户名</label><input class="input" id="authUser" autocomplete="username" placeholder="3-32 位字母、数字、下划线" /></div>
    <div class="field"><label>密码</label><input class="input" id="authPass" type="password" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}" placeholder="至少 6 位" /></div>
    ${mode === 'register' ? `
      <div class="field"><label>邮箱（用于接收验证码）</label><input class="input" id="authEmail" type="email" placeholder="you@example.com" /></div>
      <div class="field"><label>邮箱验证码</label>
        <div style="display:flex;gap:8px"><input class="input" id="authCode" placeholder="6 位验证码" /><button type="button" class="btn btn-soft btn-sm" data-action="send-email-code" style="white-space:nowrap">发送验证码</button></div>
      </div>
      ${state.publicSettings.smtpConfigured === false ? '<div class="warn-box" style="margin-bottom:12px">邮件服务尚未配置：请在 .env 填写 SMTP_* 后重启服务（见 .env.example 与「使用教程」）。</div>' : ''}
    ` : '<div class="field"><label>2FA 动态验证码（若已开启）</label><input class="input" id="authTotp" placeholder="6 位动态码，未开启可留空" /></div>'}
    <div class="btn-row"><button type="button" class="btn btn-primary" style="flex:1" data-action="auth-submit" data-value="${mode}">${mode === 'login' ? '登录' : '注册并登录'}</button></div>
    ${mode === 'register' ? `<p class="muted" style="font-size:12px;margin:10px 0 0">注册需邮箱验证，即赠送 ${fmtNum(state.publicSettings.defaultCredits ?? 100)} 积分。</p>` : ''}`;
  backdrop.hidden = false;
}
function closeAuth() { backdrop.hidden = true; }

async function submitAuth(mode) {
  const username = $('#authUser')?.value.trim();
  const password = $('#authPass')?.value || '';
  const payload = mode === 'register'
    ? { username, password, email: $('#authEmail')?.value.trim(), code: $('#authCode')?.value.trim() }
    : { username, password, totpCode: $('#authTotp')?.value.trim() };
  const res = await api(`/api/auth/${mode}`, { method: 'POST', body: payload });
  if (!res.ok) return toast(res.message || '操作失败', true);
  closeAuth();
  toast(mode === 'register' ? '注册成功，欢迎使用' : '登录成功');
  await refreshState();
}

/* ───────────── 事件委托 ───────────── */

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.dataset.action;
  const value = el.dataset.value;

  if (action === 'open-auth') return openAuth('login');
  if (action === 'auth-mode') return openAuth(value);
  if (action === 'auth-submit') return submitAuth(value);
  if (action === 'close-modal') return closeAuth();
  if (action === 'logout') {
    await api('/api/auth/logout', { method: 'POST' });
    state.parseResult = null;
    toast('已退出登录');
    return refreshState();
  }
  if (action === 'parse') return runParse();
  if (action === 'clear-input') {
    const input = $('#parseInput');
    if (input) { input.value = ''; input.focus(); }
    state.parseResult = null;
    return renderView();
  }
  if (action === 'filter') { state.platformFilter = value; return renderView(); }
  if (action === 'copy' || action === 'copy-json' || action === 'copy-code') {
    const text = action === 'copy-json' ? JSON.stringify(state.parseResult, null, 2)
      : action === 'copy-code' ? codeExamples(state.userState?.baseUrl || location.origin, $('#exampleKey')?.value || 'YOUR_API_KEY')[state.exampleLang]
      : value || '';
    try { await navigator.clipboard.writeText(text); toast('已复制到剪贴板'); }
    catch { toast('复制失败，请手动选择文本', true); }
    return;
  }
  if (action === 'utab') { state.userTab = value; return renderView(); }
  if (action === 'atab') { state.adminTab = value; return renderView(); }
  if (action === 'dtab') { state.docsTab = value; return renderView(); }
  if (action === 'tutorial') { state.tutorialIndex = Number(value) || 0; return renderView(); }
  if (action === 'send-email-code') {
    const email = $('#authEmail')?.value.trim();
    if (!email) return toast('请先填写邮箱', true);
    const r = await api('/api/auth/email/code', { method: 'POST', body: { email } });
    toast(r.ok ? '验证码已发送，请查收邮箱' : (r.message || '发送失败'), !r.ok);
    return;
  }
  if (action === 'elang') { state.exampleLang = value; return renderView(); }
  if (action === 'docs-try') {
    const text = $('#tryText')?.value.trim();
    if (!text) return toast('请输入链接或含链接文本', true);
    const k = $('#tryKey')?.value.trim();
    const base = state.userState?.baseUrl || location.origin;
    const url = k ? `${base}/api/v1/media/parse` : '/api/user/demo';
    const headers = { 'Content-Type': 'application/json' };
    if (k) headers.Authorization = `Bearer ${k}`;
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ text }) });
    state.tryResult = await res.json().catch(() => ({ code: res.status, message: `HTTP ${res.status}` }));
    state.tryResult.httpStatus = res.status;
    renderView();
    if (res.status < 200 || res.status >= 300) toast(state.tryResult.message || '请求失败', true);
    return;
  }

  if (action === 'create-key') {
    const res = await api('/api/user/keys', { method: 'POST', body: { name: $('#newKeyName')?.value, rateLimit: Number($('#newKeyRate')?.value) || 0 } });
    if (!res.ok) return toast(res.message, true);
    toast('API Key 创建成功');
    state.selectedKey = res.data.secret;
    await refreshState();
    const slot = $('#newSecretSlot');
    if (slot) slot.innerHTML = `<div class="secret-box" style="margin-top:14px"><span class="muted" style="font-size:12px">请立即保存（仅显示一次）：</span>
      <code class="mono" style="flex:1;word-break:break-all">${esc(res.data.secret)}</code>
      <button type="button" class="btn btn-primary btn-sm" data-action="copy" data-value="${esc(res.data.secret)}">复制</button></div>`;
    return;
  }
  if (action === 'toggle-key' || action === 'delete-key') {
    const url = action === 'toggle-key' ? `/api/user/keys/${value}/toggle` : `/api/user/keys/${value}`;
    const res = await api(url, { method: action === 'toggle-key' ? 'POST' : 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast(action === 'toggle-key' ? '状态已更新' : '密钥已删除');
    return refreshState();
  }
  if (action === 'clear-user-logs') {
    if (!confirm('确认清空个人调用日志？')) return;
    const res = await api('/api/user/logs', { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已清空'); return refreshState();
  }
  if (action === 'create-user') {
    const res = await api('/admin/api/users', { method: 'POST', body: { username: $('#newUserName')?.value, password: $('#newUserPass')?.value } });
    if (!res.ok) return toast(res.message, true);
    toast('用户创建成功'); return refreshState();
  }
  if (action === 'adjust-credits') {
    const delta = Number($(`#creditDelta-${value}`)?.value);
    if (!Number.isFinite(delta) || delta === 0) return toast('请输入非零积分变动值', true);
    const res = await api(`/admin/api/users/${value}`, { method: 'POST', body: { creditsDelta: delta } });
    if (!res.ok) return toast(res.message, true);
    toast('积分已调整'); return refreshState();
  }
  if (action === 'toggle-user') {
    const u = state.adminState?.users.find((x) => x.id === value);
    if (!u) return toast('用户不存在', true);
    const res = await api(`/admin/api/users/${value}`, { method: 'POST', body: { enabled: !u.enabled } });
    if (!res.ok) return toast(res.message, true);
    toast('用户状态已更新'); return refreshState();
  }
  if (action === 'admin-toggle-key' || action === 'admin-delete-key') {
    const url = action === 'admin-toggle-key' ? `/admin/api/keys/${value}/toggle` : `/admin/api/keys/${value}`;
    const res = await api(url, { method: action === 'admin-toggle-key' ? 'POST' : 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已更新'); return refreshState();
  }
  if (action === 'save-settings') {
    const patch = {};
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const k = el.dataset.setting;
      if (el.type === 'checkbox') patch[k] = el.checked;
      else if (k === 'ipBlacklist') patch[k] = el.value.split(',').map((s) => s.trim()).filter(Boolean);
      else patch[k] = Number(el.value);
    });
    const res = await api('/admin/api/settings', { method: 'POST', body: patch });
    if (!res.ok) return toast(res.message, true);
    toast('设置已保存'); return refreshState();
  }
  if (action === 'clear-all-logs') {
    if (!confirm('确认清空全站调用日志？')) return;
    const res = await api('/admin/api/logs', { method: 'DELETE' });
    if (!res.ok) return toast(res.message, true);
    toast('已清空'); return refreshState();
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'exampleKey') state.selectedKey = e.target.value.trim();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAuth();
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && state.route === 'home') runParse();
});
$('#modalClose').addEventListener('click', closeAuth);
backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeAuth(); });
$('#themeToggle').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  if (typeof window.__setTheme === 'function') window.__setTheme(next);
  else { document.documentElement.dataset.theme = next; localStorage.setItem('pf_theme', next); }
});
window.addEventListener('hashchange', () => { syncRoute(); renderNav(); renderView(); });
$('#langBtn').addEventListener('click', () => {
  const order = ['zh-CN', 'zh-TW', 'en'];
  const next = order[(order.indexOf(getLang()) + 1) % order.length];
  setLang(next);
  document.documentElement.lang = next === 'zh-TW' ? 'zh-Hant' : next === 'zh-CN' ? 'zh-Hans' : 'en';
  // 重新渲染整页（从简体中文源生成），确保所有界面与提示同步切换
  renderNav();
  if (state.route === 'tutorials') { state._tutorialLoaded = false; state.tutorialDocs = []; void loadTutorials(); }
  else { renderView(); applyI18n(document.body, next); }
});

(function initTheme() {
  const saved = localStorage.getItem('pf_theme');
  document.documentElement.dataset.theme = saved || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
})();
document.documentElement.lang = getLang() === 'zh-TW' ? 'zh-Hant' : getLang() === 'zh-CN' ? 'zh-Hans' : 'en';
applyI18n(document.body, getLang());

refreshState();
