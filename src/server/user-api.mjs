/** 用户中心：/api/user/* —— 个人 Key、积分、日志、体验页解析 */
import { createHash } from 'node:crypto';
import { sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, clientIp, baseUrlOf } from '../http.mjs';
import { currentSessionUser, sessionTokenFromReq } from '../auth.mjs';
import {
  listKeys, publicKeyView, createKey, getKeyById, revealKey, updateKey, deleteKey,
  listLogs, clearLogs, getSettings, chargeCredits, apiCost, effectiveCost, minApiCost,
  publicUserView, ensureInviteCode, listUsers, appendLog, usableCredits, getUserById, roundCredits,
  creditLotsView, ensurePlanReset, checkCreditExpiryAlerts, recordProxyTask, listProxyTasks, clearProxyTasks,
} from '../store.mjs';
import { audit } from '../audit.mjs';
import { takeRateToken } from '../rate-limit.mjs';
import { publicApiList, getApiByPath } from '../registry/index.mjs';
import { publicBilling, redeemInvite, recordLedgerEntry, billing, usageForecast } from '../billing.mjs';
import { sendMail, smtpConfig } from '../mailer.mjs';
import { creditExpiryMail, keyUsageAlertMail } from '../email-templates.mjs';
import { checkinStatus, performCheckin } from '../checkin.mjs';
import { listWebhooks, addWebhook, deleteWebhook, updateWebhook, listWebhookEvents, listDeliveries, getDelivery, replayDelivery } from '../webhooks.mjs';
import { affiliateStats, bindAffiliate, withdrawAffiliate } from '../affiliate.mjs';
import { transferCredits, listTransfers } from '../transfers.mjs';
import { publicPaymentConfig, createRechargeOrder, cancelRechargeOrder, listRechargeOrders } from '../payments.mjs';
import { buildUsageReport, reportAttachment, getReportPref, setReportPref, sendReportEmailNow } from '../reports.mjs';
import { listLoginAlerts, freezeAllSessions, listSessions, revokeSessionById } from '../login-security.mjs';
import { createShare, listShares, deleteShare } from '../shares.mjs';
import { listJobs, getJob, exportJobZip, exportJob, createBatchJob } from '../queue.mjs';
import { parseBatchContent } from '../registry/media-batch.mjs';
import { listTasks, addTask, deleteTask, runTaskNow } from '../scheduler.mjs';
import { getRequestByUserCode, pendingRequestView, confirmAuthRequest, listUserGrants, revokeGrant } from '../external-auth.mjs';
import { buildAnalytics } from '../analytics.mjs';
import { cacheStats, cacheClear } from '../cache.mjs';
import { resolveUserGroup, effectiveUserQps, effectiveProxyThreads, proxyThreadMultiplier, PROXY_THREAD_MAX, bestDiscount, proxyCharge, directCharge } from '../pricing.mjs';

const PROXY_REFERERS = {
  blbl: 'https://www.bilibili.com/',
  dy: 'https://www.douyin.com/',
  xhs: 'https://www.xiaohongshu.com/',
  ks: 'https://www.kuaishou.com/',
  toutiao: 'https://www.toutiao.com/',
  tt: 'https://www.tiktok.com/',
  x: 'https://x.com/',
  tg: 'https://t.me/',
};

const PROXY_EXT_BY_MIME = {
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv',
  'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/aac': '.aac', 'audio/ogg': '.ogg', 'audio/wav': '.wav',
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/avif': '.avif',
  'application/zip': '.zip', 'application/pdf': '.pdf', 'application/octet-stream': '',
};
const SAFE_EXT_RE = /^\.[a-z0-9]{1,8}$/i;

function proxyNoCache(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Accel-Buffering', 'no');
}

/** 从上游 Content-Disposition / URL 路径 / Content-Type 推断安全扩展名 */
function proxyFileName(target, disposition, contentType) {
  const base = `parseflow-${createHash('sha1').update(target.href).digest('hex').slice(0, 10)}`;
  const mime = String(contentType || '').split(';')[0].trim().toLowerCase();
  let ext = '';
  const disp = String(disposition || '');
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disp);
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disp);
  for (const raw of [star && decodeURIComponent(star[1]), plain && plain[1]]) {
    const m = raw && /\.([\w]{1,8})$/.exec(raw.trim());
    if (m) { const cand = '.' + m[1].toLowerCase(); if (SAFE_EXT_RE.test(cand)) { ext = cand; break; } }
  }
  if (!ext) {
    const m = /\.([a-z0-9]{1,8})$/i.exec(target.pathname || '');
    if (m) { const cand = '.' + m[1].toLowerCase(); if (SAFE_EXT_RE.test(cand)) ext = cand; }
  }
  if (!ext) ext = PROXY_EXT_BY_MIME[mime] || '';
  return { filename: base + ext, contentType: mime || 'application/octet-stream' };
}

const PROXY_CHARGE_STEP = 256 * 1024; // 每 256KB 增量实时扣费一次
const PROXY_IDLE_MS = 20000;          // 上游 20 秒无数据视为假死，触发断点重试

function proxyReadWithIdle(reader, idleMs = PROXY_IDLE_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('proxy idle timeout'), { code: 'PROXY_IDLE' })), idleMs);
    reader.read().then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

function proxyIsPrivate(h) {
  return /^(localhost|::1|0\.0\.0\.0)$/i.test(h) || h.endsWith('.local')
    || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
}

/** 校验目标与重定向（SSRF 防护），返回最终 target 与上游响应 */
async function proxyFetchUpstream(rawUrl, platform, method = 'GET', extraHeaders = {}) {
  let target;
  try { target = new URL(String(rawUrl || '').trim()); } catch { return { error: '无效的下载链接', status: 400, code: 40001 }; }
  if (!/^https?:$/i.test(target.protocol)) return { error: '仅支持 http(s) 直链', status: 400, code: 40001 };
  if (proxyIsPrivate(target.hostname)) return { error: '不允许代理访问内网地址', status: 403, code: 40300 };
  const referer = PROXY_REFERERS[platform] || '';
  const headers = { 'User-Agent': 'Mozilla/5.0', ...extraHeaders };
  if (referer) headers.Referer = referer;
  let upstream = null;
  for (let hop = 0; hop < 4; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      upstream = await fetch(target, { method, headers, redirect: 'manual', signal: ctrl.signal });
    } catch { return { error: '上游直链连接失败或超时', status: 422, code: 42203 }; }
    finally { clearTimeout(timer); }
    if ([301, 302, 303, 307, 308].includes(upstream.status) && upstream.headers.get('location')) {
      if (upstream.body) { try { await upstream.body.cancel(); } catch {} }
      target = new URL(upstream.headers.get('location'), target);
      if (!/^https?:$/i.test(target.protocol) || proxyIsPrivate(target.hostname)) {
        return { error: '跳转目标不在允许范围', status: 403, code: 40300 };
      }
      continue;
    }
    break;
  }
  return { target, upstream };
}

export async function handleUserApi(req, res, url) {
  const rid = requestId();
  const method = (req.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/\/+$/, '');
  const send = (status, body) => sendJson(res, status, body, { 'X-Request-Id': rid });
  const sendDownload = (contentType, filename, buf) => {
    const data = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf ?? ''), 'utf8');
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${String(filename).replace(/["\r\n]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Content-Length': String(data.length),
      'Cache-Control': 'no-store',
      'X-Request-Id': rid,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  };
  const user = await currentSessionUser(req);
  if (!user) return send(401, errEnvelope({ code: 40101, message: '请先登录', rid }));

  // 代理下载第一步：仅探测大小与预计消耗，不传输文件本体、不扣费
  if (path === '/api/user/proxy-download/info' && method === 'GET') {
    proxyNoCache(res);
    const st = getSettings();
    const group = resolveUserGroup(st, user);
    if (st.proxyEnabled === false || group.proxyEnabled === false) {
      return send(403, errEnvelope({ code: 40305, message: '当前用户组或站点未开启代理下载', rid }));
    }
    const rawUrl = String(url.searchParams.get('url') || '').trim();
    const platform = String(url.searchParams.get('platform') || '').trim();
    const maxBytes = Math.max(1, Number(st.proxyMaxMB) || 500) * 1024 * 1024;
    let r = await proxyFetchUpstream(rawUrl, platform, 'HEAD');
    if (r.error) return send(r.status, errEnvelope({ code: r.code, message: r.error, rid }));
    let { target, upstream } = r;
    let contentLen = Number(upstream.headers.get('content-length') || 0);
    // 上游不支持 HEAD 或未返回长度时，用 GET 只读响应头后立即取消正文
    if (!upstream.ok || !contentLen) {
      if (upstream.body) { try { await upstream.body.cancel(); } catch {} }
      r = await proxyFetchUpstream(rawUrl, platform, 'GET');
      if (r.error) return send(r.status, errEnvelope({ code: r.code, message: r.error, rid }));
      target = r.target; upstream = r.upstream;
      contentLen = Number(upstream.headers.get('content-length') || 0);
      if (upstream.body) { try { await upstream.body.cancel(); } catch {} }
    }
    if (!upstream.ok) return send(422, errEnvelope({ code: 42203, message: `上游直链不可用（HTTP ${upstream.status}）`, rid }));
    if (contentLen > maxBytes) return send(413, errEnvelope({ code: 41301, message: `文件超过代理上限 ${st.proxyMaxMB || 500} MB`, rid }));
    const { filename, contentType } = proxyFileName(target, upstream.headers.get('content-disposition'), upstream.headers.get('content-type'));
    const available = usableCredits(user);
    const maxThreads = effectiveProxyThreads(user, st);
    const threads = Math.min(maxThreads, Math.max(1, Math.floor(Number(url.searchParams.get('threads')) || 1)));
    const threadMultiplier = proxyThreadMultiplier(threads);
    const estimatedCost = roundCredits(proxyCharge(contentLen, st, user) * threadMultiplier);
    const directEstimatedCost = roundCredits(directCharge(contentLen, st, user));
    // 探测浏览器直连可行性：不带平台 Referer 模拟浏览器直连，防盗链直链会 403 → 自动建议/切换代理下载
    let directSupported = true;
    if (platform) {
      const probe = await proxyFetchUpstream(rawUrl, '', 'GET', { 'Accept-Encoding': 'identity', Range: 'bytes=0-0' });
      directSupported = Boolean(!probe.error && probe.upstream && probe.upstream.ok);
      if (probe.upstream?.body) { try { await probe.upstream.body.cancel(); } catch {} }
    }
    const qs = new URLSearchParams({ url: rawUrl, platform, filename, threads: String(threads) });
    return send(200, okEnvelope({
      data: {
        filename, contentType,
        sizeBytes: contentLen,
        sizeMb: Math.round((contentLen / 1048576) * 100) / 100,
        threads, maxThreads, threadMultiplier,
        estimatedCost,
        directEstimatedCost,
        directSupported,
        directBlockedReason: directSupported ? '' : 'hotlink',
        proxyRate: Math.max(0, Number(st.proxyCreditPerMB) || 0),
        directRate: Math.max(0, Number(st.directCreditPerMB) || 0),
        creditsRemaining: available,
        canAfford: available >= 0.0001,
        downloadUrl: `/api/user/proxy-download?${qs}`,
      },
      api: 'user.proxyDownload.info', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  // 代理下载第二步：Range 断点续传 + 上游空闲重试 + 每 256KB 增量实时扣费
  if (path === '/api/user/proxy-download' && method === 'GET') {
    proxyNoCache(res);
    const st = getSettings();
    const group = resolveUserGroup(st, user);
    if (st.proxyEnabled === false || group.proxyEnabled === false) {
      return send(403, errEnvelope({ code: 40305, message: '当前用户组或站点未开启代理下载', rid }));
    }
    const rawUrl = String(url.searchParams.get('url') || '').trim();
    const platform = String(url.searchParams.get('platform') || '').trim();
    if (usableCredits(user) < 0.0001) return send(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid }));
    const maxThreads = effectiveProxyThreads(user, st);
    const threads = Math.min(maxThreads, Math.max(1, Math.floor(Number(url.searchParams.get('threads')) || 1)));
    const threadMultiplier = proxyThreadMultiplier(threads);

    const maxBytes = Math.max(1, Number(st.proxyMaxMB) || 500) * 1024 * 1024;
    const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
    let rangeStart = 0;
    let rangeEnd = Infinity;
    if (rangeMatch) {
      rangeStart = rangeMatch[1] ? Number(rangeMatch[1]) : 0;
      rangeEnd = rangeMatch[2] ? Number(rangeMatch[2]) : Infinity;
      if (!Number.isInteger(rangeStart) || rangeStart < 0 || (Number.isFinite(rangeEnd) && rangeEnd < rangeStart)) {
        return send(416, errEnvelope({ code: 41601, message: '无效的 Range 范围', rid }));
      }
      if (rangeEnd - rangeStart + 1 > maxBytes) return send(413, errEnvelope({ code: 41301, message: `文件超过代理上限 ${st.proxyMaxMB || 500} MB`, rid }));
    }

    const firstRange = rangeMatch ? `bytes=${rangeStart}-${Number.isFinite(rangeEnd) ? rangeEnd : ''}` : undefined;
    const r = await proxyFetchUpstream(rawUrl, platform, 'GET', { 'Accept-Encoding': 'identity', ...(firstRange ? { Range: firstRange } : {}) });
    if (r.error) return send(r.status, errEnvelope({ code: r.code, message: r.error, rid }));
    const { target, upstream } = r;
    if (!upstream || !upstream.ok || !upstream.body) {
      return send(422, errEnvelope({ code: 42203, message: `上游直链不可用（HTTP ${upstream?.status || 0}）`, rid }));
    }
    const cr = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/.exec(upstream.headers.get('content-range') || '');
    const upstreamTotal = Number(cr ? (cr[3] !== '*' ? cr[3] : 0) : (upstream.headers.get('content-length') || 0));
    const crPartLen = cr ? (Number(cr[2]) - Number(cr[1]) + 1) : 0;
    const respLen = Number(upstream.headers.get('content-length') || 0) || crPartLen;
    if (upstreamTotal > maxBytes) return send(413, errEnvelope({ code: 41301, message: `文件超过代理上限 ${st.proxyMaxMB || 500} MB`, rid }));

    const { filename, contentType } = proxyFileName(target, upstream.headers.get('content-disposition'), upstream.headers.get('content-type'));
    const outHeaders = {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Pragma': 'no-cache',
      'Expires': '0',
      'X-Accel-Buffering': 'no',
      'X-Request-Id': rid,
      'X-ParseFlow-Threads': String(threads),
    };
    // 只有上游真正按 Range 返回 206 时才向客户端返回 206，并严格按实际分片长度设置响应头
    const rangeSatisfied = Boolean(rangeMatch && upstream.status === 206 && upstreamTotal > 0);
    if (rangeSatisfied) {
      const partStart = cr ? Number(cr[1]) : rangeStart;
      const partLen = respLen || (Number.isFinite(rangeEnd) ? Math.min(rangeEnd - partStart + 1, upstreamTotal - partStart) : upstreamTotal - partStart);
      outHeaders['Content-Range'] = `bytes ${partStart}-${partStart + partLen - 1}/${upstreamTotal}`;
      outHeaders['Content-Length'] = String(partLen);
    } else if (upstreamTotal > 0) {
      outHeaders['Content-Length'] = String(upstreamTotal);
    }
    res.writeHead(rangeSatisfied ? 206 : 200, outHeaders);

    let sent = 0;
    let chargedBytes = 0;
    let clientGone = false;
    res.on('close', () => { if (!res.writableEnded) clientGone = true; });
    // 按已确认传输字节增量扣费，失败/中断只扣已消耗，不多扣
    const chargeFor = (targetBytes) => {
      if (targetBytes <= chargedBytes) return;
      const stepBytes = targetBytes - chargedBytes;
      const delta = roundCredits(Math.max(0, (proxyCharge(targetBytes, st, user) - proxyCharge(chargedBytes, st, user)) * threadMultiplier));
      chargedBytes = targetBytes;
      if (delta > 0) {
        const actual = Math.min(delta, Math.max(0, usableCredits(user)));
        if (actual > 0) {
          chargeCredits(user.id, actual);
          const mb = Math.max(0.0001, stepBytes / 1048576).toFixed(2);
          recordLedgerEntry(user.id, -actual, `代理下载 ${mb} MB${threadMultiplier > 1 ? `（${threadMultiplier} 倍多线程）` : ''}`, `proxy:${rid}`);
        }
      }
    };

    const maxAttempts = 3;
    for (let attempt = 0; attempt <= maxAttempts && !clientGone; attempt++) {
      let cur = attempt === 0 ? { target, upstream } : await proxyFetchUpstream(
        rawUrl, platform, 'GET',
        { 'Accept-Encoding': 'identity', Range: `bytes=${rangeStart + sent}-${Number.isFinite(rangeEnd) ? rangeEnd : ''}` },
      );
      if (cur.error) { await new Promise((t) => setTimeout(t, 250 * 2 ** attempt)); continue; }
      let reader = null;
      try {
        reader = cur.upstream.body.getReader();
        // 上游忽略 Range 返回 200 时，本地跳过已发字节，保证重试不重复传输
        let skip = cur.upstream.status === 200 ? rangeStart + sent : 0;
        for (;;) {
          const { done, value } = await proxyReadWithIdle(reader);
          if (done) break;
          let buf = Buffer.from(value);
          if (skip > 0) {
            if (buf.length <= skip) { skip -= buf.length; continue; }
            buf = buf.subarray(skip); skip = 0;
          }
          const remainAllowed = Number.isFinite(rangeEnd)
            ? (rangeEnd - (rangeStart + sent) + 1)
            : (maxBytes - (rangeStart + sent));
          if (buf.length > remainAllowed) buf = buf.subarray(0, remainAllowed);
          if (!buf.length) break;
          if (!res.write(buf)) await new Promise((t) => res.once('drain', t));
          sent += buf.length;
          if (sent - chargedBytes >= PROXY_CHARGE_STEP) chargeFor(Math.floor(sent / PROXY_CHARGE_STEP) * PROXY_CHARGE_STEP);
        }
        break;
      } catch {
        if (reader) { try { await reader.cancel(); } catch {} }
        if (attempt === maxAttempts || clientGone) break;
        await new Promise((t) => setTimeout(t, 250 * 2 ** attempt));
      }
    }
    try { res.end(); } catch {}
    chargeFor(sent);
    try {
      recordProxyTask(user.id, {
        filename, url: rawUrl, platform, sizeBytes: contentLen || sent,
        sent, creditsCost: proxyCharge(chargedBytes, st, user) * threadMultiplier,
        threads, status: clientGone ? 'partial' : 'done',
      });
    } catch { /* 任务记录失败不影响下载 */ }
    return;
  }

  if (path === '/api/user/proxy-tasks' && method === 'GET') {
    return send(200, okEnvelope({ data: { items: listProxyTasks(user.id, 100) }, api: 'user.proxyTasks', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/proxy-tasks' && method === 'DELETE') {
    clearProxyTasks(user.id);
    return send(200, okEnvelope({ data: { ok: true }, api: 'user.proxyTasks.clear', version: '1.0', elapsedMs: 0, rid }));
  }

  let body = {};
  if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
    try { body = await readJsonBody(req); } catch (e) { return send(e.status || 400, errEnvelope({ code: 40003, message: e.message, rid })); }
  }

  // 浏览器直连下载：服务端只校验直链、按文件大小收取 0.1 积分/MB 服务费并返回 CDN 直链，
  // 文件本体由用户浏览器直接向 CDN 请求，不消耗服务器流量；原有 /api/user/proxy-download 代理保留。
  if (path === '/api/user/proxy-download/direct' && method === 'POST') {
    proxyNoCache(res);
    const st = getSettings();
    const group = resolveUserGroup(st, user);
    if (st.proxyEnabled === false || group.proxyEnabled === false) {
      return send(403, errEnvelope({ code: 40305, message: '当前用户组或站点未开启代理下载', rid }));
    }
    const rawUrl = String(body.url || '').trim();
    const platform = String(body.platform || '').trim();
    const maxBytes = Math.max(1, Number(st.proxyMaxMB) || 500) * 1024 * 1024;
    let r = await proxyFetchUpstream(rawUrl, platform, 'HEAD');
    if (r.error) return send(r.status, errEnvelope({ code: r.code, message: r.error, rid }));
    let { target, upstream } = r;
    let contentLen = Number(upstream.headers.get('content-length') || 0);
    if (!upstream.ok || !contentLen) {
      if (upstream.body) { try { await upstream.body.cancel(); } catch {} }
      r = await proxyFetchUpstream(rawUrl, platform, 'GET');
      if (r.error) return send(r.status, errEnvelope({ code: r.code, message: r.error, rid }));
      target = r.target; upstream = r.upstream;
      contentLen = Number(upstream.headers.get('content-length') || 0);
      if (upstream.body) { try { await upstream.body.cancel(); } catch {} }
    }
    if (!upstream.ok) return send(422, errEnvelope({ code: 42203, message: `上游直链不可用（HTTP ${upstream.status}）`, rid }));
    if (contentLen <= 0) {
      return send(422, errEnvelope({ code: 42204, message: '无法获取文件大小，浏览器直连不可用，请使用原有代理下载', rid }));
    }
    if (contentLen > maxBytes) {
      return send(413, errEnvelope({ code: 41301, message: `文件超过代理上限 ${st.proxyMaxMB || 500} MB`, rid }));
    }
    // 模拟浏览器直连：不带平台 Referer 探测直链是否允许站外直接访问（防盗链会 403）
    const probe = await proxyFetchUpstream(rawUrl, '', 'GET', { 'Accept-Encoding': 'identity', Range: 'bytes=0-0' });
    if (probe.error) return send(probe.status || 422, errEnvelope({ code: 42204, message: '浏览器直连探测失败，请使用原有代理下载', rid }));
    const probeOk = Boolean(probe.upstream && probe.upstream.ok);
    const probeHeaders = probe.upstream?.headers;
    if (probe.upstream?.body) { try { await probe.upstream.body.cancel(); } catch {} }
    if (!probeOk) {
      return send(422, errEnvelope({ code: 42204, message: '该平台直链有防盗链限制，浏览器直连不可用，请使用原有代理下载', rid }));
    }
    const acao = String(probeHeaders?.get('access-control-allow-origin') || '');
    const reqOrigin = String(req.headers.origin || '').trim();
    const canFetch = acao === '*' || Boolean(reqOrigin && acao === reqOrigin);
    const { filename, contentType } = proxyFileName(target, upstream.headers.get('content-disposition'), upstream.headers.get('content-type'));
    const fee = roundCredits(directCharge(contentLen, st, user));
    const available = usableCredits(user);
    if (fee > 0 && available < fee) {
      return send(403, errEnvelope({ code: 40303, message: `积分不足：浏览器直连服务费需 ${fee} 积分`, rid, data: { credits: available, cost: fee } }));
    }
    if (fee > 0) {
      const charged = chargeCredits(user.id, fee);
      if (!charged.ok) return send(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid }));
      const mb = (contentLen / 1048576).toFixed(2);
      recordLedgerEntry(user.id, -fee, `浏览器直连下载服务费 ${mb} MB`, `direct:${rid}`);
    }
    const fresh = getUserById(user.id) || user;
    recordProxyTask(user.id, {
      filename, url: rawUrl, platform, mode: 'direct', sizeBytes: contentLen,
      sent: contentLen, creditsCost: fee, threads: 1, status: 'done',
    });
    return send(200, okEnvelope({
      data: {
        mode: 'direct',
        url: target.href,
        filename, contentType,
        sizeBytes: contentLen,
        sizeMb: Math.round((contentLen / 1048576) * 100) / 100,
        rate: Math.max(0, Number(st.directCreditPerMB) || 0),
        charged: fee,
        creditsRemaining: usableCredits(fresh),
        canFetch,
      },
      api: 'user.proxyDownload.direct', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  if (path === '/api/user/credits' && method === 'GET') {
    ensurePlanReset(user);
    const fresh = getUserById(user.id) || user;
    const alerts = checkCreditExpiryAlerts(fresh);
    const st = getSettings();
    const tc = st.creditTtlDays || {};
    if (alerts.length && smtpConfig().enabled && fresh.email) {
      for (const a of alerts) {
        const mail = creditExpiryMail({
          username: fresh.username, amount: a.amount, days: a.days,
          expireAtText: new Date(a.expireAt).toLocaleString('zh-CN', { hour12: false }),
          sources: a.sources,
        });
        void sendMail(fresh.email, mail.subject, mail.text, { html: mail.html }).catch(() => {});
      }
    }
    const plans = (billing().plans || []).filter((p) => p.enabled !== false);
    const freePlan = plans.find((p) => p.id === 'free') || null;
    const freeMonthly = roundCredits(Math.max(0, Number(freePlan?.credits ?? st.freePlanCredits) || 0));
    // 统一套餐字段（creditsPerMonth / credits），无显式套餐时回退默认免费套餐展示额度
    const plan = fresh.plan
      ? {
          ...fresh.plan,
          creditsPerMonth: roundCredits(Math.max(0, Number(fresh.plan.creditsPerMonth ?? fresh.plan.credits) || 0)),
        }
      : {
          id: 'free', name: freePlan?.name || '免费套餐', price: 0,
          creditsPerMonth: freeMonthly, expiresAt: 0, isDefault: true,
        };
    return send(200, okEnvelope({
      data: {
        credits: usableCredits(fresh),
        lots: creditLotsView(fresh),
        plan,
        plans,
        ttlRules: { checkinDays: tc.checkin ?? 7, inviteDays: tc.invite ?? 90, registerDays: tc.register ?? 90, planDays: tc.plan ?? 30, otherDays: tc.other ?? 30 },
        alerts,
        forecast: usageForecast(fresh.id),
        ledger: publicBilling(fresh.id, false).ledger,
      },
      api: 'user.credits', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  if (path === '/api/user/state' && method === 'GET') {
    ensureInviteCode(user);
    const keys = listKeys(user.id);
    const logs = listLogs({ userId: user.id, limit: 200 });
    const today = new Date().toISOString().slice(0, 10);
    const todayByKey = new Map();
    for (const l of logs) {
      if (l.keyId && new Date(l.at || 0).toISOString().slice(0, 10) === today) {
        todayByKey.set(l.keyId, (todayByKey.get(l.keyId) || 0) + 1);
      }
    }
    const keyAlerts = [];
    for (const k of keys) {
      if (k.enabled === false) continue;
      if (Number(k.dailyLimit) > 0) {
        const used = todayByKey.get(k.id) || 0;
        const pct = Math.round((used / Number(k.dailyLimit)) * 100);
        if (pct >= 80) {
          keyAlerts.push({ keyId: k.id, name: k.name, type: 'daily', used, limit: Number(k.dailyLimit), pct });
          if (k.alertedDay !== today) {
            updateKey(k.id, { alertedDay: today });
            if (smtpConfig().enabled && user.email) {
              const mail = keyUsageAlertMail({
                username: user.username, keyName: k.name, used, limit: Number(k.dailyLimit), pct,
              });
              void sendMail(user.email, mail.subject, mail.text, { html: mail.html }).catch(() => {});
            }
          }
        }
      }
      if (k.expiresAt && k.expiresAt - Date.now() < 7 * 86400_000) {
        keyAlerts.push({ keyId: k.id, name: k.name, type: 'expiring', expireAt: k.expiresAt });
      }
    }
    return send(200, okEnvelope({
      data: {
        user: { ...publicUserView(user), qps: effectiveUserQps(user, getSettings()) },
        keys: keys.map(publicKeyView),
        keyAlerts,
        logs,
        apis: publicApiList(),
        baseUrl: baseUrlOf(req),
        settings: getSettings(),
        group: resolveUserGroup(getSettings(), user),
        stats: {
          totalCalls: keys.reduce((a, k) => a + (k.calls || 0), 0),
          successCalls: logs.filter((l) => l.ok).length,
          failedCalls: logs.filter((l) => !l.ok).length,
        },
      },
      api: 'user.state', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  if (path === '/api/user/keys' && method === 'POST') {
    if (listKeys(user.id).length >= 20) {
      return send(400, errEnvelope({ code: 40001, message: '每个账号最多创建 20 个 API Key', rid }));
    }
    if (!String(body.name || '').trim()) return send(400, errEnvelope({ code: 40001, message: '请填写密钥名称', rid }));
    const { record, secret } = createKey({
      userId: user.id,
      name: body.name,
      note: body.note,
      rateLimit: body.rateLimit || user.defaultKeyRateLimit || 0,
      platforms: body.platforms || [],
      ipWhitelist: body.ipWhitelist || [],
      expiresAt: body.expiresAt || null,
      dailyLimit: body.dailyLimit || 0,
    });
    return send(200, okEnvelope({ data: { key: publicKeyView(record), secret }, api: 'user.key.create', version: '1.0', elapsedMs: 0, rid }));
  }

  const revealMatch = /^\/api\/user\/keys\/([a-f0-9]+)\/reveal$/.exec(path);
  if (revealMatch && method === 'POST') {
    const r = revealKey(revealMatch[1], user.id, body.password);
    if (!r.ok) return send(403, errEnvelope({ code: 40301, message: r.message, rid }));
    audit({ action: 'key.reveal', target: revealMatch[1], username: user.username, ip: clientIp(req) });
    return send(200, okEnvelope({ data: { secret: r.secret, name: r.name }, api: 'user.key.reveal', version: '1.0', elapsedMs: 0, rid }));
  }

  const toggleMatch = /^\/api\/user\/keys\/([a-f0-9]+)\/toggle$/.exec(path);
  if (toggleMatch && method === 'POST') {
    const hit = getKeyById(toggleMatch[1]);
    if (!hit || hit.userId !== user.id) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    updateKey(hit.id, { enabled: !hit.enabled });
    return send(200, okEnvelope({ data: publicKeyView(getKeyById(hit.id)), api: 'user.key.toggle', version: '1.0', elapsedMs: 0, rid }));
  }

  const deleteMatch = /^\/api\/user\/keys\/([a-f0-9]+)$/.exec(path);
  if (deleteMatch && method === 'DELETE') {
    const hit = getKeyById(deleteMatch[1]);
    if (!hit || hit.userId !== user.id) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    const deleted = deleteKey(hit.id);
    return send(200, okEnvelope({ data: { ok: true, ...deleted }, api: 'user.key.delete', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/user/logs' && method === 'DELETE') {
    clearLogs(user.id);
    return send(200, okEnvelope({ data: { ok: true }, api: 'user.logs.clear', version: '1.0', elapsedMs: 0, rid }));
  }

  // 前台体验页解析：IP 限流 + 积分扣除；与开放接口共享同一解析引擎
  // 天气接口登录态在线体验（无 Key 时走此处，按接口价格扣费并限流）
  if (path === '/api/user/weather-demo' && method === 'GET') {
    const limit = await takeRateToken(`demo-weather:${clientIp(req)}|${user.id}`, 10);
    if (!limit.allowed) return send(429, errEnvelope({ code: 42901, message: '天气在线体验每分钟最多 10 次', rid }));
    const api = getApiByPath('/api/weather');
    if (!api) return send(404, errEnvelope({ code: 40401, message: '天气接口未注册', rid }));
    const st = getSettings();
    const cost = apiCost(st, 'weather');
    const available = usableCredits(user);
    if (cost > 0 && st.strictCredits && available < cost) {
      return send(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid, data: { credits: available, cost } }));
    }
    const started = Date.now();
    let result;
    try {
      result = await api.handler({ params: Object.fromEntries(url.searchParams.entries()), req, key: { id: 'demo', name: '天气在线体验' }, user });
    } catch (e) {
      return send(500, errEnvelope({ code: 50000, message: e.message || '天气查询异常', rid }));
    }
    let charged = 0;
    if (result.status >= 200 && result.status < 300 && cost > 0) {
      const charge = chargeCredits(user.id, cost);
      if (!charge.ok) return send(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid }));
      charged = cost;
      recordLedgerEntry(user.id, -cost, '天气在线体验', 'weather');
    }
    return send(result.status || 200, okEnvelope({
      data: result.data, api: 'weather', version: api.version, elapsedMs: Date.now() - started,
      rid, message: result.message, creditsCost: charged, creditsRemaining: usableCredits(getUserById(user.id) || user),
    }));
  }

  if (path === '/api/user/demo' && method === 'POST') {
    const settings = getSettings();
    if (!settings.demoEnabled) return send(403, errEnvelope({ code: 40301, message: '体验解析已关闭', rid }));
    const limit = await takeRateToken(`demo:${clientIp(req)}|${user.id}`, 10);
    if (!limit.allowed) return send(429, errEnvelope({ code: 42901, message: '体验解析每分钟最多 10 次', rid }));
    const api = getApiByPath('/api/v1/media/parse');
    // 预检：按最低可能价格判断，实际成功后再按平台定价扣费
    const minCost = minApiCost(settings, 'media.parse');
    const availableCredits = usableCredits(user);
    if (minCost > 0 && settings.strictCredits && availableCredits < minCost) {
      return send(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid, data: { credits: availableCredits, cost: minCost } }));
    }
    const started = Date.now();
    let result;
    try {
      result = await api.handler({ params: body, req, key: { id: 'demo', name: '前台体验' }, user });
    } catch (e) {
      return send(500, errEnvelope({ code: 50000, message: e.message || '解析异常', rid }));
    }
    const cost = effectiveCost(settings, 'media.parse', result.data || null);
    let charged = 0;
    if (result.status === 200 && cost > 0) {
      const charge = chargeCredits(user.id, cost);
      if (!charge.ok) {
        return send(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid, data: { credits: user.credits, cost } }));
      }
      charged = cost;
      recordLedgerEntry(user.id, -cost, '在线体验解析', 'media.parse');
    }
    const elapsedMs = Date.now() - started;
    appendLog({
      id: rid, at: Date.now(), userId: user.id, username: user.username, api: '/api/v1/media/parse',
      method: 'DEMO', keyId: 'demo', keyName: '前台体验', status: result.status || 200,
      ok: result.status === 200, code: result.code || 0, message: result.message || 'ok',
      elapsedMs, creditsCost: charged, platform: result.data?.platform || '',
      ip: clientIp(req),
    });
    const remainingCredits = usableCredits(getUserById(user.id) || user);
    if (result.status === 200) {
      const bodyOut = okEnvelope({
        data: result.data,
        api: api.id,
        version: api.version,
        elapsedMs,
        rid,
        creditsCost: charged,
        creditsRemaining: remainingCredits,
      });
      return send(result.status, bodyOut);
    }
    const errBody = errEnvelope({ code: result.code || 42200, message: result.message, rid, data: result.data ?? null, meta: { api: api.id, elapsedMs, creditsCost: 0, creditsRemaining: remainingCredits } });
    return send(result.status, errBody);
  }

  // 每日签到（随机积分 + 算术验证）
  if (path === '/api/user/checkin' && method === 'GET') {
    return send(200, okEnvelope({ data: checkinStatus(user.id), api: 'user.checkin.status', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/checkin' && method === 'POST') {
    const limit = await takeRateToken(`checkin:${user.id}`, 20);
    if (!limit.allowed) return send(429, errEnvelope({ code: 42901, message: '操作过于频繁，请稍后再试', rid }));
    const r = performCheckin(user.id, body.captcha);
    if (!r.ok) {
      return send(r.status || 400, errEnvelope({
        code: r.code || 40004, message: r.message, rid,
        data: r.status === 409 ? r.data : null,
      }));
    }
    audit({ action: 'user.checkin', target: user.username, ip: clientIp(req), ref: String(r.amount) });
    const fresh = publicUserView(user);
    return send(200, okEnvelope({
      data: { amount: r.amount, balance: r.balance, checkin: r.status, user: fresh },
      api: 'user.checkin', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  // 套餐、积分流水与邀请码
  if (path === '/api/user/billing' && method === 'GET') {
    const s = getSettings();
    const code = ensureInviteCode(user);
    const invited = listUsers().filter((u) => u.invitedBy === user.id).map((u) => ({ username: u.username, at: u.createdAt }));
    return send(200, okEnvelope({
      data: {
        ...publicBilling(user.id, user.role === 'admin'),
        invite: {
          code,
          invitedCount: invited.length,
          invitedUsers: invited.slice(0, 30),
          rewardInviter: roundCredits(Math.max(0, Number(s.inviteRewardInviter) || 0)),
          rewardInvitee: roundCredits(Math.max(0, Number(s.inviteRewardInvitee) || 0)),
          registerBonus: roundCredits(Math.max(0, Number(s.defaultCredits) || 0)),
        },
      },
      api: 'user.billing', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  if (path === '/api/user/redeem' && method === 'POST') {
    const r = redeemInvite(user.id, body.code, { ip: clientIp(req) });
    return send(r.ok ? 200 : 400, r.ok ? okEnvelope({ data: r, api: 'user.redeem', version: '1.0', elapsedMs: 0, rid }) : errEnvelope({ code: 40005, message: r.message, rid }));
  }
  if (path === '/api/user/redemptions' && method === 'GET') {
    const b = billing();
    const mine = (b.redemptions || []).filter((r) => r.userId === user.id).slice(0, 100);
    return send(200, okEnvelope({ data: { redemptions: mine }, api: 'user.redemptions', version: '1.0', elapsedMs: 0, rid }));
  }

  // Webhook 事件订阅中心（订阅管理 + 事件目录 + 投递日志 + 重放）
  if (path === '/api/user/webhook-events' && method === 'GET') {
    return send(200, okEnvelope({ data: { events: listWebhookEvents() }, api: 'user.webhook.events', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/webhooks' && method === 'GET') {
    return send(200, okEnvelope({ data: { webhooks: listWebhooks(user.id), events: listWebhookEvents(), maxHooks: 20 }, api: 'user.webhooks', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/webhooks' && method === 'POST') {
    try {
      const h = addWebhook({ userId: user.id, url: body.url, events: body.events, secret: body.secret });
      return send(200, okEnvelope({ data: { webhook: h }, api: 'user.webhook.create', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) { return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid })); }
  }
  const whDeliveries = /^\/api\/user\/webhooks\/([a-f0-9]+)\/deliveries$/.exec(path);
  if (whDeliveries && method === 'GET') {
    const hookId = whDeliveries[1];
    const hook = listWebhooks(user.id).find((h) => h.id === hookId);
    if (!hook) return send(404, errEnvelope({ code: 40401, message: 'Webhook 不存在', rid }));
    const items = listDeliveries({
      userId: user.id, hookId, event: String(url.searchParams.get('event') || ''),
      status: String(url.searchParams.get('status') || ''), limit: Number(url.searchParams.get('limit')) || 100,
    });
    return send(200, okEnvelope({ data: { deliveries: items, webhook: hook }, api: 'user.webhook.deliveries', version: '1.0', elapsedMs: 0, rid }));
  }
  const whMatch = /^\/api\/user\/webhooks\/([a-f0-9]+)$/.exec(path);
  if (whMatch && (method === 'POST' || method === 'PATCH')) {
    try {
      const updated = updateWebhook(whMatch[1], user.id, body || {});
      if (!updated) return send(404, errEnvelope({ code: 40401, message: 'Webhook 不存在', rid }));
      return send(200, okEnvelope({ data: { webhook: updated }, api: 'user.webhook.update', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) { return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid })); }
  }
  if (whMatch && method === 'DELETE') {
    const deleted = deleteWebhook(whMatch[1], user.id);
    return send(deleted ? 200 : 404, deleted
      ? okEnvelope({ data: { deleted: true }, api: 'user.webhook.delete', version: '1.0', elapsedMs: 0, rid })
      : errEnvelope({ code: 40401, message: 'Webhook 不存在', rid }));
  }
  if (path === '/api/user/webhook-deliveries' && method === 'GET') {
    const items = listDeliveries({
      userId: user.id,
      hookId: String(url.searchParams.get('hookId') || ''),
      event: String(url.searchParams.get('event') || ''),
      status: String(url.searchParams.get('status') || ''),
      limit: Number(url.searchParams.get('limit')) || 100,
    });
    return send(200, okEnvelope({ data: { deliveries: items }, api: 'user.webhook.deliveries', version: '1.0', elapsedMs: 0, rid }));
  }
  const whDeliveryReplay = /^\/api\/user\/webhook-deliveries\/([a-f0-9]+)\/replay$/.exec(path);
  if (whDeliveryReplay && method === 'POST') {
    const r = replayDelivery(whDeliveryReplay[1], user.id);
    return send(r.ok ? 200 : 400, r.ok
      ? okEnvelope({ data: r, api: 'user.webhook.replay', version: '1.0', elapsedMs: 0, rid })
      : errEnvelope({ code: 40001, message: r.message, rid }));
  }
  const whDelivery = /^\/api\/user\/webhook-deliveries\/([a-f0-9]+)$/.exec(path);
  if (whDelivery && method === 'GET') {
    const d = getDelivery(whDelivery[1], user.id);
    if (!d) return send(404, errEnvelope({ code: 40401, message: '投递记录不存在', rid }));
    return send(200, okEnvelope({ data: { delivery: d }, api: 'user.webhook.delivery', version: '1.0', elapsedMs: 0, rid }));
  }

  // ── 分销返佣 ──
  if (path === '/api/user/affiliate' && method === 'GET') {
    return send(200, okEnvelope({ data: affiliateStats(user), api: 'user.affiliate', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/affiliate/bind' && method === 'POST') {
    const r = bindAffiliate(user.id, body.code || body.affiliateCode || body.ref);
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid }));
    const fresh = getUserById(user.id) || user;
    return send(200, okEnvelope({ data: { ...r, affiliate: affiliateStats(fresh) }, api: 'user.affiliate.bind', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/affiliate/withdraw' && method === 'POST') {
    const r = withdrawAffiliate(user.id);
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid, data: { available: r.available, min: r.min } }));
    audit({ action: 'affiliate.withdraw', target: user.username, result: String(r.amount), ip: clientIp(req) });
    return send(200, okEnvelope({ data: r, api: 'user.affiliate.withdraw', version: '1.0', elapsedMs: 0, rid }));
  }

  // ── 积分转赠 ──
  if (path === '/api/user/transfers' && method === 'GET') {
    const data = listTransfers(user.id, Number(url.searchParams.get('limit')) || 100);
    return send(200, okEnvelope({ data, api: 'user.transfers', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/transfer' && method === 'POST') {
    const limit = await takeRateToken(`transfer:${user.id}`, 20);
    if (!limit.allowed) return send(429, errEnvelope({ code: 42901, message: '转赠操作过于频繁，请稍后再试', rid }));
    const r = transferCredits(user, { to: body.to || body.toUser || body.username || body.email, amount: body.amount, note: body.note });
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid, data: { dailyUsed: r.dailyUsed, dailyLimit: r.dailyLimit } }));
    audit({ action: 'user.transfer', target: r.transfer.toUsername, result: String(r.transfer.amount), ip: clientIp(req) });
    return send(200, okEnvelope({ data: r, api: 'user.transfer', version: '1.0', elapsedMs: 0, rid }));
  }

  // ── 外部登录授权（设备授权流确认端） ──
  if (path === '/api/user/external-auth/pending' && method === 'GET') {
    const code = String(url.searchParams.get('code') || '');
    const r = getRequestByUserCode(code);
    if (!r) return send(404, errEnvelope({ code: 40410, message: '验证码不存在或已过期，请让外部应用重新发起', rid }));
    return send(200, okEnvelope({ data: pendingRequestView(r, user.id), api: 'user.extauth.pending', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/external-auth/confirm' && method === 'POST') {
    const code = String(body.code || '');
    const approve = body.approve !== false;
    const r = confirmAuthRequest(user.id, code, approve, { ip: clientIp(req) });
    if (!r.ok) return send(410, errEnvelope({ code: 41010, message: r.message || '验证码不存在或已过期', rid }));
    audit({ action: approve ? 'user.extauth.confirm' : 'user.extauth.deny', target: code, username: user.username, result: r.status, ip: clientIp(req) });
    return send(200, okEnvelope({ data: r, api: 'user.extauth.confirm', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/external-auth/grants' && method === 'GET') {
    return send(200, okEnvelope({ data: { grants: listUserGrants(user.id) }, api: 'user.extauth.grants', version: '1.0', elapsedMs: 0, rid }));
  }
  const extGrantRevoke = /^\/api\/user\/external-auth\/grants\/([A-Za-z0-9_-]+)$/.exec(path);
  if (extGrantRevoke && method === 'DELETE') {
    const r = revokeGrant(extGrantRevoke[1], { userId: user.id, actor: 'user', ip: clientIp(req) });
    if (!r.ok) return send(404, errEnvelope({ code: 40401, message: r.message, rid }));
    return send(200, okEnvelope({ data: r, api: 'user.extauth.revoke', version: '1.0', elapsedMs: 0, rid }));
  }

  // ── 多货币充值 ──
  if ((path === '/api/user/recharge/config' || path === '/api/user/recharge-config') && method === 'GET') {
    return send(200, okEnvelope({ data: publicPaymentConfig(), api: 'user.recharge.config', version: '1.0', elapsedMs: 0, rid }));
  }
  if ((path === '/api/user/recharges' || path === '/api/user/recharge') && method === 'GET') {
    return send(200, okEnvelope({
      data: { config: publicPaymentConfig(), orders: listRechargeOrders({ userId: user.id, limit: Number(url.searchParams.get('limit')) || 100 }) },
      api: 'user.recharges', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  if (path === '/api/user/recharge' && method === 'POST') {
    const r = createRechargeOrder(user, { planId: body.planId, currency: body.currency, channel: body.channel });
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid }));
    audit({ action: 'recharge.create', target: user.username, result: r.order.id, ip: clientIp(req) });
    return send(200, okEnvelope({ data: { order: r.order, config: publicPaymentConfig() }, api: 'user.recharge.create', version: '1.0', elapsedMs: 0, rid }));
  }
  const rechargeCancel = /^\/api\/user\/recharge\/([A-Za-z0-9]+)\/cancel$/.exec(path);
  if (rechargeCancel && method === 'POST') {
    const r = cancelRechargeOrder(rechargeCancel[1], user);
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid }));
    return send(200, okEnvelope({ data: { order: r.order }, api: 'user.recharge.cancel', version: '1.0', elapsedMs: 0, rid }));
  }

  // ── 用量报表导出（JSON / CSV / PDF）与订阅邮件 ──
  if ((path === '/api/user/reports' || path === '/api/user/reports/export') && method === 'GET') {
    const period = String(url.searchParams.get('period') || 'monthly');
    const from = Number(url.searchParams.get('from') || 0);
    const to = Number(url.searchParams.get('to') || 0);
    const format = String(url.searchParams.get('format') || 'json').toLowerCase();
    const report = buildUsageReport(user.id, { period, from, to });
    if (!report) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    if (format === 'csv' || format === 'pdf') {
      const att = reportAttachment(report, format);
      return sendDownload(att.contentType, att.filename, att.content);
    }
    return send(200, okEnvelope({
      data: { report, pref: getReportPref(user), smtpConfigured: smtpConfig().enabled, email: user.email || '' },
      api: 'user.reports', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  if (path === '/api/user/reports/pref' && method === 'GET') {
    return send(200, okEnvelope({
      data: { pref: getReportPref(user), smtpConfigured: smtpConfig().enabled, email: user.email || '' },
      api: 'user.reports.pref', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  if (path === '/api/user/reports/pref' && method === 'POST') {
    const next = setReportPref(user.id, body || {});
    if (!next) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    if (next.enabled && !user.email) {
      setReportPref(user.id, { enabled: false });
      return send(400, errEnvelope({ code: 40001, message: '请先在账号资料中绑定邮箱后再开启报表订阅', rid }));
    }
    return send(200, okEnvelope({ data: { pref: next, smtpConfigured: smtpConfig().enabled, email: user.email || '' }, api: 'user.reports.pref.save', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/reports/test-email' && method === 'POST') {
    try {
      const r = await sendReportEmailNow(user, { period: body.period || 'weekly', format: body.format });
      return send(200, okEnvelope({ data: r, api: 'user.reports.testEmail', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 502, errEnvelope({ code: 50201, message: `报表邮件发送失败：${e.message || '未知错误'}`, rid }));
    }
  }

  // ── 在线会话：查看登录设备（含外部授权会话）、单踢 ──
  if (path === '/api/user/sessions' && method === 'GET') {
    return send(200, okEnvelope({
      data: { sessions: listSessions(user.id, sessionTokenFromReq(req)) },
      api: 'user.sessions', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  const sessionKick = /^\/api\/user\/sessions\/([A-Za-z0-9_-]+)\/revoke$/.exec(path);
  if (sessionKick && method === 'POST') {
    const r = revokeSessionById(user.id, sessionKick[1], { ip: clientIp(req) });
    if (!r.ok) return send(404, errEnvelope({ code: 40401, message: r.message, rid }));
    audit({ action: 'auth.session.kick', target: sessionKick[1], username: user.username, result: r.kind === 'external' ? `external:${r.appName}` : r.device, ip: clientIp(req) });
    return send(200, okEnvelope({ data: r, api: 'user.sessions.revoke', version: '1.0', elapsedMs: 0, rid }));
  }

  // ── 登录安全：异常登录告警与一键冻结全部会话 ──
  if (path === '/api/user/security/login-alerts' && method === 'GET') {
    return send(200, okEnvelope({
      data: { alerts: listLoginAlerts(user.id, Number(url.searchParams.get('limit')) || 30), sessionFrozenAt: Number(user.sessionFrozenAt) || 0 },
      api: 'user.security.loginAlerts', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  if (path === '/api/user/security/freeze-sessions' && method === 'POST') {
    const r = freezeAllSessions(user.id, user.username);
    return send(200, okEnvelope({
      data: { ...r, message: '已冻结全部登录会话，请重新登录' },
      api: 'user.security.freezeSessions', version: '1.0', elapsedMs: 0, rid,
    }));
  }

  // ── 短链分享管理 ──
  if (path === '/api/user/shares' && method === 'GET') {
    return send(200, okEnvelope({ data: { shares: listShares(user.id, Number(url.searchParams.get('limit')) || 100) }, api: 'user.shares', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/shares' && method === 'POST') {
    const payload = body.data && typeof body.data === 'object' ? body.data : body;
    const r = createShare({
      userId: user.id, username: user.username, data: payload,
      expiresInHours: body.expiresInHours ?? payload.expiresInHours ?? 168,
      note: body.note || payload.note || '',
      password: body.password ?? payload.password ?? '',
      maxViews: body.maxViews ?? payload.maxViews ?? 0,
    });
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid }));
    const origin = baseUrlOf(req);
    return send(200, okEnvelope({
      data: { share: { ...r.share, url: `${origin}${r.share.path}`, qrUrl: `${origin}/api/share/${r.share.code}/qr.svg` } },
      api: 'user.share.create', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  const shareDel = /^\/api\/user\/shares\/([A-Za-z0-9]+)$/.exec(path);
  if (shareDel && method === 'DELETE') {
    const deleted = deleteShare(shareDel[1], user.id);
    return send(deleted ? 200 : 404, deleted
      ? okEnvelope({ data: { deleted: true }, api: 'user.share.delete', version: '1.0', elapsedMs: 0, rid })
      : errEnvelope({ code: 40401, message: '分享不存在', rid }));
  }

  // ── 批量解析任务中心（上传 txt/csv 清单、进度查询、结果导出 ZIP / CSV / JSON） ──
  if (path === '/api/user/batch/jobs' && method === 'GET') {
    return send(200, okEnvelope({ data: { jobs: listJobs(user.id, Number(url.searchParams.get('limit')) || 50) }, api: 'user.batch.jobs', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/batch/jobs' && method === 'POST') {
    let items = Array.isArray(body.items) ? body.items.filter(Boolean) : [];
    if (!items.length && typeof body.content === 'string' && body.content.trim()) {
      const parsed = parseBatchContent(body.content, 100);
      if (parsed.error) return send(400, errEnvelope({ code: 40002, message: parsed.error, rid }));
      items = parsed.items;
    }
    if (!items.length || items.length > 100) {
      return send(400, errEnvelope({ code: 40001, message: '请提供 items 数组，或上传 1-100 行的 txt / csv 清单内容 content', rid }));
    }
    const st = getSettings();
    const cost = user.role === 'admin' ? 0 : 1;
    if (cost > 0 && st.strictCredits && usableCredits(user) < cost) {
      return send(403, errEnvelope({ code: 40303, message: '积分不足，请联系管理员充值', rid, data: { credits: usableCredits(user), cost } }));
    }
    const job = await createBatchJob({ items, userId: user.id, keyId: 'session', cost });
    return send(200, okEnvelope({ data: { job }, api: 'user.batch.create', version: '1.0', elapsedMs: 0, rid }));
  }
  const batchJob = /^\/api\/user\/batch\/jobs\/([a-f0-9]+)$/.exec(path);
  if (batchJob && method === 'GET') {
    const job = await getJob(batchJob[1]);
    if (!job || job.userId !== user.id) return send(404, errEnvelope({ code: 40401, message: '批量任务不存在', rid }));
    return send(200, okEnvelope({
      data: { id: job.id, status: job.status, total: job.total, done: job.done, success: job.success, failed: job.failed, createdAt: job.createdAt, startedAt: job.startedAt || 0, finishedAt: job.finishedAt || 0, results: (job.results || []).filter(Boolean) },
      api: 'user.batch.job', version: '1.0', elapsedMs: 0, rid,
    }));
  }
  const batchExport = /^\/api\/user\/batch\/jobs\/([a-f0-9]+)\/export$/.exec(path);
  if (batchExport && method === 'GET') {
    const job = await getJob(batchExport[1]);
    if (!job || job.userId !== user.id) return send(404, errEnvelope({ code: 40401, message: '批量任务不存在', rid }));
    const format = String(url.searchParams.get('format') || 'zip').toLowerCase();
    if (format === 'zip') {
      const z = exportJobZip(job);
      return sendDownload(z.mime, z.filename, z.buffer);
    }
    const exp = exportJob(job, format === 'csv' ? 'csv' : 'json');
    return sendDownload(exp.mime, `parseflow-${job.id}.${exp.ext}`, Buffer.from(exp.body, 'utf8'));
  }

  // 定时任务与监控
  if (path === '/api/user/tasks' && method === 'GET') {
    return send(200, okEnvelope({ data: { tasks: listTasks(user.id) }, api: 'user.tasks', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/tasks' && method === 'POST') {
    try {
      const t = addTask({ userId: user.id, name: body.name, text: body.text, intervalMinutes: body.intervalMinutes, notify: body.notify });
      return send(200, okEnvelope({ data: { task: t }, api: 'user.task.create', version: '1.0', elapsedMs: 0, rid }));
    } catch (e) { return send(400, errEnvelope({ code: 40001, message: e.message, rid })); }
  }
  const taskMatch = /^\/api\/user\/tasks\/([a-f0-9]+)$/.exec(path);
  if (taskMatch && method === 'DELETE') {
    const deleted = deleteTask(taskMatch[1], user.id);
    return send(deleted ? 200 : 404, deleted
      ? okEnvelope({ data: { deleted: true }, api: 'user.task.delete', version: '1.0', elapsedMs: 0, rid })
      : errEnvelope({ code: 40401, message: '任务不存在', rid }));
  }
  const taskRun = /^\/api\/user\/tasks\/([a-f0-9]+)\/run$/.exec(path);
  if (taskRun && method === 'POST') {
    if (!runTaskNow(taskRun[1], user.id)) return send(404, errEnvelope({ code: 40401, message: '任务不存在', rid }));
    return send(200, okEnvelope({ data: { triggered: true }, api: 'user.task.run', version: '1.0', elapsedMs: 0, rid }));
  }

  if (path === '/api/user/analytics' && method === 'GET') {
    return send(200, okEnvelope({ data: buildAnalytics({ userId: user.id }), api: 'user.analytics', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/cache' && method === 'GET') {
    return send(200, okEnvelope({ data: await cacheStats(), api: 'user.cache', version: '1.0', elapsedMs: 0, rid }));
  }
  if (path === '/api/user/cache' && method === 'DELETE') {
    await cacheClear();
    return send(200, okEnvelope({ data: { cleared: true }, api: 'user.cache.clear', version: '1.0', elapsedMs: 0, rid }));
  }

  return send(404, errEnvelope({ code: 40401, message: '用户接口不存在', rid }));
}
