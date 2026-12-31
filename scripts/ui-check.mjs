/** 全界面多设备巡检：无头浏览器逐页检查横向溢出、渲染异常与控制台错误 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const EDGE = process.env.EDGE_BIN || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9344;
const BASE = process.env.UI_CHECK_BASE || 'http://127.0.0.1:8790';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-ui-'));
const child = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.length) break; } catch {}
  await sleep(250);
}
if (!targets) { child.kill(); throw new Error('无法启动无头浏览器'); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
const errors = [];
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') {
    const desc = m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || '';
    if (!desc.includes('Could not establish connection')) errors.push('JS 异常: ' + desc);
  }
  if (m.method === 'Runtime.consoleAPICalled' && m.params?.type === 'error') {
    errors.push('console.error: ' + (m.params.args || []).map((a) => a.value || a.description || '').join(' ').slice(0, 200));
  }
});
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
await send('Page.enable');
await send('Runtime.enable');
await send('Network.enable');

if (process.env.PF_UI_SESSION) {
  await send('Network.setCookie', {
    name: 'ap_session', value: process.env.PF_UI_SESSION, domain: '127.0.0.1', path: '/', httpOnly: true,
  });
}

const routes = [
  ['/#/home', '多平台链接解析'],
  ['/#/prices', '实时价格'],
  ['/#/docs', 'API 文档'],
  ['/#/tutorials', '使用教程'],
  ['/#/rankings', '调用排行榜'],
  ['/user', '用户中心'],
  ['/admin', '管理后台'],
];
// 覆盖超窄 / 手机竖屏 / 手机横屏 / 平板竖屏 / 平板横屏 / 桌面 / 宽屏
const viewports = [
  [320, 700], [360, 800], [390, 844], [844, 390],
  [768, 1024], [1024, 768], [1440, 900], [1920, 1080],
];
let checks = 0;
let failures = 0;
for (const [route, expect] of routes) {
  for (const [width, height] of viewports) {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 800 });
    await send('Page.navigate', { url: BASE + route });
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      const ready = await send('Runtime.evaluate', {
        expression: `(() => {
          const t = (document.getElementById('app')?.innerText||'');
          return t.length > 80 && !t.includes('正在加载平台') && !t.includes('正在加载教程');
        })()`, returnByValue: true,
      });
      if (ready.result?.result?.value) break;
    }
    const res = await send('Runtime.evaluate', {
      expression: `(() => {
        const app = document.getElementById('app');
        const h1 = app && app.querySelector('h1');
        const txt = app ? app.innerText : '';
        return {
          vw: window.innerWidth,
          sw: document.documentElement.scrollWidth,
          h1: h1 ? h1.textContent.trim() : '',
          title: document.title,
          chars: txt.length,
          broken: txt.includes('界面渲染异常'),
          // 元素级：视口外按钮 / 弹窗溢出 / 文本截断（排除可横向滚动表格内部）
          clipped: [...document.querySelectorAll('button, .btn, .chip, h1, h2, h3')].filter((el) => {
            if (!el.offsetParent || el.closest('.table-wrap, .modal-backdrop')) return false;
            // 排除可横向滚动容器（教程标签栏等）与未展开的抽屉侧栏
            let p = el.parentElement;
            while (p && p !== document.body) {
              const cs = getComputedStyle(p);
              const pr = p.getBoundingClientRect();
              if (/(auto|scroll)/.test(cs.overflowX) || (pr.width && (pr.right < -2 || pr.left > window.innerWidth + 2))) return false;
              p = p.parentElement;
            }
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > window.innerWidth + 2 || r.left < -2);
          }).length,
          modalOverflow: [...document.querySelectorAll('.modal')].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > window.innerWidth + 2 || r.left < -2 || r.bottom > window.innerHeight + 2);
          }).length,
          truncated: [...document.querySelectorAll('h1, h2, h3, .card-title, .stat-card strong')].filter((el) => {
            if (!el.offsetParent || el.closest('.sr-only')) return false;
            const cs = getComputedStyle(el);
            return el.scrollWidth > el.clientWidth + 3 && cs.textOverflow !== 'ellipsis' && cs.overflowX === 'hidden';
          }).length,
        };
      })()`, returnByValue: true,
    });
    const d = res.result?.result?.value || {};
    const chars = Number(d.chars) || 0;
    const ok = d.sw <= d.vw + 1 && !d.broken && chars > 20 && !d.clipped && !d.modalOverflow && !d.truncated
      && (!expect || String(d.h1 || '').includes(expect) || String(d.title || '').includes(expect));
    checks++;
    if (!ok) {
      failures++;
      console.log(`✗ ${route} @${width}x${height} -> vw=${d.vw} sw=${d.sw} clipped=${d.clipped} modal=${d.modalOverflow} trunc=${d.truncated} h1=${d.h1} chars=${d.chars} broken=${d.broken}`);
    }
    if (process.env.SHOT && width === 390) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync('.mobile-check', { recursive: true });
      fs.writeFileSync(path.join('.mobile-check', 'ui-' + route.replace(/[^a-z0-9]/gi, '_') + '.png'), Buffer.from(shot.result.data, 'base64'));
    }
  }
}
// 逐一切换页面内标签页，检查溢出与渲染异常
const tabCases = [
  ['/user', 'utab', ['overview', 'checkin', 'analytics', 'logs', 'keys', 'examples', 'cache', 'downloads', 'billing', 'webhooks', 'tasks', 'profile', 'batchjobs', 'shares', 'recharge', 'affiliate', 'transfer', 'reports', 'security', 'extauth']],
  ['/admin', 'atab', ['overview', 'analytics', 'logs', 'users', 'groups', 'invites', 'campaigns', 'orders', 'affiliate', 'reports', 'deliveries', 'batch', 'health', 'loginalerts', 'extapps', 'settings', 'system']],
  ['/#/docs', 'dtab', ['spec', 'examples', 'try', 'openapi', 'faq']],
  ['/#/prices', 'price-filter', ['all', 'custom', 'builtin', 'ext']],
  ['/#/rankings', 'rank-range', ['today', 'week', 'month', 'year']],
];
for (const width of [390, 1024]) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 800 });
  for (const [route, action, values] of tabCases) {
    await send('Page.navigate', { url: BASE + route });
    await sleep(1200);
    for (const value of values) {
      const r = await send('Runtime.evaluate', {
        expression: `(() => {
          const btn = document.querySelector('[data-action="${action}"][data-value="${value}"]');
          if (btn) btn.click();
          return Boolean(btn);
        })()`, returnByValue: true,
      });
      if (!r.result?.result?.value) continue;
      await sleep(280);
      const s = await send('Runtime.evaluate', {
        expression: `(() => ({ vw: window.innerWidth, sw: document.documentElement.scrollWidth, chars: (document.getElementById('app')?.innerText||'').length, broken: (document.getElementById('app')?.innerText||'').includes('界面渲染异常') }))()`,
        returnByValue: true,
      });
      const d = s.result?.result?.value || {};
      checks++;
      if (d.sw > d.vw + 1 || d.broken || (Number(d.chars) || 0) < 20) {
        failures++;
        console.log(`✗ ${route} [${action}=${value}] @${width}px -> vw=${d.vw} sw=${d.sw} chars=${d.chars} broken=${d.broken}`);
      }
    }
  }
}
// 默认用户组行不应出现到期时间输入框（永久有效，仅登录态检查）
if (process.env.PF_UI_SESSION) {
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: BASE + '/admin' });
  await sleep(1400);
  const ov = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('app')?.innerText || '', sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const ovd = ov.result?.result?.value || {};
  if (!ovd.txt.includes('非法路径访问记录') || !ovd.txt.includes('实时流量看板') || !ovd.txt.includes('60 分钟前') || ovd.sw > ovd.vw + 1) {
    failures++; console.log(`✗ 后台概览板块 @390px -> ${JSON.stringify({ sw: ovd.sw, vw: ovd.vw, hasIllegal: ovd.txt.includes('非法路径访问记录'), hasRealtime: ovd.txt.includes('实时流量看板') })}`);
  }
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="atab"][data-value="logs"]')?.click()` });
  await sleep(400);
  const lg = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('app')?.innerText || '', sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const lgd = lg.result?.result?.value || {};
  if (!lgd.txt.includes('上限 2000 条') || lgd.txt.includes('最近 200 条') || lgd.sw > lgd.vw + 1) {
    failures++; console.log(`✗ 全站调用日志条数展示 @390px -> ${JSON.stringify(lgd.txt.slice(0, 160))}`);
  }
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="atab"][data-value="groups"]')?.click()` });
  await sleep(400);
  const grp = await send('Runtime.evaluate', {
    expression: `(() => { const row = document.querySelector('#groupRows tr'); return { txt: row?.innerText || '', hasDate: Boolean(row?.querySelector('input[type="datetime-local"]')), sw: document.documentElement.scrollWidth, vw: window.innerWidth }; })()`,
    returnByValue: true,
  });
  checks++;
  const gd = grp.result?.result?.value || {};
  if (!gd.txt.includes('按用户设置') || !gd.txt.includes('默认并发') || gd.hasDate || gd.sw > gd.vw + 1) { failures++; console.log(`✗ 默认用户组展示 @390px -> ${JSON.stringify(gd)}`); }
  const tl = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('app')?.innerText || '', inputs: document.querySelectorAll('[data-ttl]').length, sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  const tld = tl.result?.result?.value || {};
  checks++;
  if (!tld.txt.includes('积分有效期与到期策略') || tld.inputs !== 5 || tld.sw > tld.vw + 1) {
    failures++; console.log(`✗ 积分有效期可视化配置 @390px -> ${JSON.stringify({ inputs: tld.inputs, sw: tld.sw, vw: tld.vw })}`);
  }
}

// 首页累计运行时间卡片 + 插件完整文档展示（手机视口）
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await send('Page.navigate', { url: BASE + '/#/home' });
await sleep(1400);
const up = await send('Runtime.evaluate', {
  expression: `(() => {
    const ids = ['upYears','upMonths','upDays','upHours','upMinutes','upSeconds'];
    return { found: ids.every((id) => document.getElementById(id)), sw: document.documentElement.scrollWidth, vw: window.innerWidth };
  })()`, returnByValue: true,
});
checks++;
const upd = up.result?.result?.value || {};
if (!upd.found || upd.sw > upd.vw + 1) { failures++; console.log(`✗ 首页累计运行时间卡片 @390px -> ${JSON.stringify(upd)}`); }
await send('Page.navigate', { url: BASE + '/#/tutorials' });
await sleep(1600);
let doc;
for (let i = 0; i < 6; i++) {
  doc = await send('Runtime.evaluate', {
    expression: `(() => {
      const btn = [...document.querySelectorAll('[data-action="tutorial"]')].find((b) => b.textContent.includes('QQ 官方机器人'));
      if (btn) btn.click();
      return Boolean(btn);
    })()`, returnByValue: true,
  });
  await sleep(400);
  const shown = await send('Runtime.evaluate', {
    expression: `Boolean(document.querySelector('.doc-body')?.innerText.includes('QQ 官方机器人'))`, returnByValue: true,
  });
  if (shown.result?.result?.value) break;
}
const docRes = await send('Runtime.evaluate', {
  expression: `(() => ({ txt: (document.getElementById('app')?.innerText||'').slice(0, 400), tables: document.querySelectorAll('.doc-body .table-wrap').length, sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
  returnByValue: true,
});
checks++;
const dd = docRes.result?.result?.value || {};
if (!doc.result?.result?.value || !dd.txt.includes('QQ 官方机器人') || dd.tables < 1 || dd.sw > dd.vw + 1) {
  failures++; console.log(`✗ 插件完整文档展示 @390px -> clicked=${doc?.result?.result?.value} ${JSON.stringify(dd)}`);
}
// 暗色主题 × 多设备 / 横竖屏冒烟
for (const [dw, dh] of [[320, 700], [390, 844], [844, 390], [1440, 900]]) {
  await send('Emulation.setDeviceMetricsOverride', { width: dw, height: dh, deviceScaleFactor: 1, mobile: dw < 800 });
  await send('Runtime.evaluate', { expression: "window.__setTheme && window.__setTheme('dark')" });
  await send('Page.navigate', { url: BASE + '/#/tutorials' });
  await sleep(900);
  const dark = await send('Runtime.evaluate', {
    expression: "({theme: document.documentElement.getAttribute('data-theme'), sw: document.documentElement.scrollWidth, vw: window.innerWidth})",
    returnByValue: true,
  });
  checks++;
  const dd = dark.result?.result?.value || {};
  if (dd.theme !== 'dark' || dd.sw > dd.vw + 1) { failures++; console.log(`✗ 暗色主题 @${dw}x${dh} -> ${JSON.stringify(dd)}`); }
}
await send('Runtime.evaluate', { expression: "window.__setTheme && window.__setTheme('light')" });

// 平台折扣下拉栏与价格页折扣列（仅登录态）
if (process.env.PF_UI_SESSION) {
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: BASE + '/#/prices' });
  await sleep(1200);
  const pr = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('app')?.innerText || '', sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const p = pr.result?.result?.value || {};
  if (!p.txt.includes('折扣') || p.sw > p.vw + 1) { failures++; console.log(`✗ 价格页折扣列 @390px -> ${JSON.stringify(p).slice(0, 180)}`); }

  await send('Page.navigate', { url: BASE + '/admin' });
  await sleep(1400);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="atab"][data-value="groups"]')?.click()` });
  await sleep(400);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="add-discount"]')?.click()` });
  await sleep(300);
  const dp = await send('Runtime.evaluate', {
    expression: `(() => { const s = document.querySelector('select[data-dfield="platform"]'); return { hasSelect: Boolean(s), options: s?.options?.length || 0, sw: document.documentElement.scrollWidth, vw: window.innerWidth }; })()`,
    returnByValue: true,
  });
  checks++;
  const d = dp.result?.result?.value || {};
  if (!d.hasSelect || d.options < 50 || d.sw > d.vw + 1) { failures++; console.log(`✗ 平台折扣下拉栏 @390px -> ${JSON.stringify(d)}`); }

  const cacheApi = await send('Runtime.evaluate', {
    expression: `fetch('/api/user/cache').then(r=>r.json()).then(j=>j.data)`,
    awaitPromise: true, returnByValue: true,
  });
  const c = cacheApi.result?.result?.value || {};
  await send('Page.navigate', { url: BASE + '/user' });
  await sleep(1200);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="utab"][data-value="cache"]')?.click()` });
  await sleep(400);
  const cp = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('app')?.innerText || '', sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const cd = cp.result?.result?.value || {};
  if (!cd.txt.includes('累计命中次数') || !cd.txt.includes('命中率') || !cd.txt.includes(`${c.max ?? 300}`) || cd.sw > cd.vw + 1) {
    failures++; console.log(`✗ 缓存管理页 @390px -> ${JSON.stringify(cd).slice(0, 200)}`);
  }

  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="utab"][data-value="overview"]')?.click()` });
  await sleep(300);
  const u1 = await send('Runtime.evaluate', { expression: `document.getElementById('serviceUptime')?.textContent || ''`, returnByValue: true });
  checks++;
  const s1 = u1.result?.result?.value || '';
  if (!/\d+分 \d+秒/.test(s1) || s1 === '—') { failures++; console.log(`✗ 运行状态累计运行时间 -> "${s1}"`); }

  await send('Page.navigate', { url: BASE + '/#/docs' });
  await sleep(1100);
  const wd = await send('Runtime.evaluate', { expression: `document.getElementById('app')?.innerText || ''`, returnByValue: true });
  checks++;
  if (!wd.result?.result?.value?.includes('/api/weather')) { failures++; console.log('✗ 天气接口文档未展示'); }

  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="dtab"][data-value="examples"]')?.click()` });
  await sleep(350);
  const ex = await send('Runtime.evaluate', {
    expression: `(() => ({ langs: [...document.querySelectorAll('[data-action="elang"]')].map((b) => b.dataset.value), code: document.querySelector('.code code')?.textContent || '' }))()`,
    returnByValue: true,
  });
  checks++;
  const exd = ex.result?.result?.value || {};
  const needLangs = ['python', 'nodejs', 'typescript', 'php', 'java', 'rust'];
  if (!needLangs.every((l) => (exd.langs || []).includes(l)) || !exd.code.includes('/api/v1/media/parse')) {
    failures++; console.log(`✗ 六语言完整示例 @390px -> ${JSON.stringify({ langs: exd.langs, hasUrl: exd.code.includes('/api/v1/media/parse') })}`);
  }

  await send('Page.navigate', { url: BASE + '/user' });
  await sleep(1100);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="utab"][data-value="billing"]')?.click()` });
  await sleep(400);
  const cr = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('app')?.innerText || '', sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const crd = cr.result?.result?.value || {};
  if (!crd.txt.includes('积分状态与有效期') || !crd.txt.includes('签到') || !crd.txt.includes('导出 CSV') || !crd.txt.includes('预计可用天数') || crd.sw > crd.vw + 1) {
    failures++; console.log(`✗ 积分状态与有效期 @390px -> ${JSON.stringify(crd).slice(0, 180)}`);
  }

  await send('Page.navigate', { url: BASE + '/admin' });
  await sleep(1100);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="atab"][data-value="users"]')?.click()` });
  await sleep(400);
  const ps = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('app')?.innerText || '', sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const prd = ps.result?.result?.value || {};
  if (!prd.txt.includes('开通套餐') || !prd.txt.includes('清除权限') || prd.sw > prd.vw + 1) {
    failures++; console.log(`✗ 后台套餐与权限清除入口 @390px -> ${JSON.stringify(prd).slice(0, 180)}`);
  }
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="atab"][data-value="groups"]')?.click()` });
  await sleep(400);
  const ga = await send('Runtime.evaluate', {
    expression: `(() => ({ presets: document.querySelectorAll('[data-group-preset]').length, exps: document.querySelectorAll('input[id^="groupExp-"]').length, sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const gad = ga.result?.result?.value || {};
  if (!gad.presets || !gad.exps || gad.sw > gad.vw + 1) {
    failures++; console.log(`✗ 用户归属到期一键下拉 @390px -> ${JSON.stringify(gad)}`);
  }

  // 套餐配置与开通套餐弹窗数据源一致性
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="atab"][data-value="invites"]')?.click()` });
  await sleep(400);
  const conf = await send('Runtime.evaluate', {
    expression: `(() => ({ cfg: Number(document.getElementById('planCredits-free')?.value), rows: document.querySelectorAll('#planRows tr').length, sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="atab"][data-value="users"]')?.click()` });
  await sleep(300);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="open-plan"]')?.click()` });
  await sleep(300);
  const modal = await send('Runtime.evaluate', {
    expression: `(() => ({ opts: [...document.querySelectorAll('#planId option')].map((o) => o.textContent), sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const pc = conf.result?.result?.value || {}, pm = modal.result?.result?.value || {};
  if (pc.cfg !== 500 || !pm.opts?.some((o) => o.includes('免费套餐') && o.includes('500')) || !pm.opts?.some((o) => o.includes('专业套餐') && o.includes('50,000')) || pc.sw > pc.vw + 1 || pm.sw > pm.vw + 1) {
    failures++; console.log(`✗ 套餐配置与开通弹窗不一致 @390px -> ${JSON.stringify({ pc, pm }).slice(0, 260)}`);
  }
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="close-plan"]')?.click()` });

  // 天气接口在线体验
  await send('Page.navigate', { url: BASE + '/#/docs' });
  await sleep(1100);
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="dtab"][data-value="try"]')?.click()` });
  await sleep(300);
  await send('Runtime.evaluate', { expression: `(() => { const s=document.getElementById('tryApi'); s.value='weather'; s.dispatchEvent(new Event('change',{bubbles:true})); })()` });
  await sleep(300);
  await send('Runtime.evaluate', { expression: `(() => { const d=document.getElementById('tryWeatherDz'); if(d) d.value='广州市'; })()` });
  await send('Runtime.evaluate', { expression: `document.querySelector('[data-action="docs-try"]')?.click()` });
  await sleep(5000);
  const wt = await send('Runtime.evaluate', {
    expression: `(() => ({ txt: document.getElementById('tryResultSlot')?.innerText || '', sw: document.documentElement.scrollWidth, vw: window.innerWidth }))()`,
    returnByValue: true,
  });
  checks++;
  const wtd = wt.result?.result?.value || {};
  if (!wtd.txt.includes('city') && !wtd.txt.includes('广州')) {
    failures++; console.log(`✗ 天气在线体验未返回数据 @390px -> ${JSON.stringify(wtd).slice(0, 200)}`);
  }
}

console.log(`界面巡检：${checks - failures}/${checks} 通过，控制台错误 ${errors.length} 条`);
if (errors.length) console.log(errors.slice(0, 10).join('\n'));
ws.close();
child.kill();
await sleep(500);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(failures || errors.length ? 1 : 0);
