/** 管理后台：/admin/api/* —— 用户/积分/限流/全局设置/全站日志/引擎状态/兑换码/系统维护 */
import fs from 'node:fs';
import { VERSION, ROOT, DATA_DIR, config } from '../config.mjs';
import { sendJson, okEnvelope, errEnvelope, readJsonBody, requestId, baseUrlOf } from '../http.mjs';
import { currentSessionUser } from '../auth.mjs';
import {
  listUsers, publicUserView, createUser, updateUser, getUserById,
  listKeys, publicKeyView, getKeyById, updateKey, deleteKey,
  listLogs, clearLogs, getSettings, updateSettings, appendLog, roundCredits,
  usableCredits, setUserCredits, creditLotsView, ensurePlanReset, markDirty,
  listBannedIps, unbanIp,
} from '../store.mjs';
import { publicApiList, getApiByPath } from '../registry/index.mjs';
import { LOCAL_EXT_PLATFORMS } from '../engines/local-platforms.mjs';
import { buildAnalytics } from '../analytics.mjs';
import { realtimeStats } from '../metrics.mjs';
import { listAudit, audit } from '../audit.mjs';
import { publicBilling, createInvite, listInvites, listRedemptions, toggleInvite, deleteInvite, savePlan, deletePlan, recordLedgerEntry, billing } from '../billing.mjs';
import { listWebhooks, listDeliveries, replayDelivery, pruneWebhookDeliveries } from '../webhooks.mjs';
import { listCampaigns, publicCampaigns, createCampaign, updateCampaign, deleteCampaign, activeCreditBonus } from '../campaigns.mjs';
import { affiliateOverview } from '../affiliate.mjs';
import { allTransfers, transferConfig } from '../transfers.mjs';
import { adminPaymentConfig, savePaymentConfig, listRechargeOrders, confirmRechargeOrder, cancelRechargeOrder, revenueSummary } from '../payments.mjs';
import { getReportPref, runDueReportEmails } from '../reports.mjs';
import { healthStatus, runHealthCheck } from '../health-check.mjs';
import { listAllLoginAlerts, freezeAllSessions } from '../login-security.mjs';
import { listJobs } from '../queue.mjs';
import { listTasks } from '../scheduler.mjs';
import { listExternalApps, createExternalApp, updateExternalApp, deleteExternalApp, externalAuthStats, listRecentRequests, listAllGrants, revokeGrant } from '../external-auth.mjs';
import { cacheStats, cacheClear, concurrencyStats } from '../cache.mjs';
import { statusCatalog } from '../status-codes.mjs';
import {
  backupData, listBackups, gitInfo, checkUpdate, safeUpdate,
  UPDATE_SOURCE, UPDATE_SOURCES, ALLOWED_UPDATE_REPOS, ALLOWED_UPDATE_HOSTS,
  pingUpdateSources, fetchLatestRelease,
} from '../maintenance.mjs';
import { smtpConfig, sendMail } from '../mailer.mjs';
import { smtpTestMail } from '../email-templates.mjs';
import { reloadEnvFile } from '../config.mjs';
import { normalizeGroups, activeDiscounts, bestDiscount, priceBreakdown } from '../pricing.mjs';
import { otpBackendInfo, resetRedisClient } from '../otp-store.mjs';
import { redisAuxInfo, resetAuxRedisClient } from '../redis-aux.mjs';
import { publicBackupConfig, runAutoBackup, saveBackupConfig, testRemoteBackup, pruneRemoteNow } from '../remote-backup.mjs';
import { archiveStats, queryArchive, pruneArchive, reloadArchive } from '../sqlite.mjs';
import { dataLayoutStatus, DIR_CATEGORIES, userHomeDir } from '../data-paths.mjs';

function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  // 防止 CSV 公式注入（以 = + - @ 开头的文本前置单引号）
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(headers, rows) {
  return '\uFEFF' + [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\r\n') + '\r\n';
}

export async function handleAdminApi(req, res, url) {
  const rid = requestId();
  const method = (req.method || 'GET').toUpperCase();
  const path = url.pathname.replace(/\/+$/, '');
  const send = (status, body) => sendJson(res, status, body, { 'X-Request-Id': rid });

  const user = await currentSessionUser(req);
  if (!user) return send(401, errEnvelope({ code: 40101, message: '请先登录', rid }));
  if (user.role !== 'admin') return send(403, errEnvelope({ code: 40301, message: '仅管理员可访问', rid }));

  let body = {};
  if (method === 'POST') {
    try { body = await readJsonBody(req); } catch (e) { return send(e.status || 400, errEnvelope({ code: 40003, message: e.message, rid })); }
  }

  if (path === '/admin/api/state' && method === 'GET') {
    const users = listUsers();
    const keys = listKeys();
    const logs = listLogs({ limit: 2000 });
    return send(200, okEnvelope({
      data: {
        version: VERSION,
        baseUrl: baseUrlOf(req),
        apis: publicApiList(),
        users: users.map(publicUserView),
        keys: keys.map(publicKeyView),
        logs,
        settings: getSettings(),
        engines: {
          builtin: { name: '内置解析引擎（B站/抖音/头条/小红书/快手/TikTok/X/Telegram）', platforms: 8, online: true },
          local: {
            name: '本地扩展解析器（参考 ucmao/media-parser 协议，TS/JS 本地实现）',
            platforms: LOCAL_EXT_PLATFORMS.filter((p) => p.handler).length,
            online: true,
          },
        },
        stats: {
          userCount: users.length,
          keyCount: keys.length,
          totalCalls: logs.reduce((a, l) => a + (l.status === 200 ? 1 : 0), 0),
          successCalls: logs.filter((l) => l.ok).length,
          failedCalls: logs.filter((l) => !l.ok).length,
          creditsGranted: users.reduce((a, u) => a + (u.credits || 0), 0),
        },
      },
      api: 'admin.state', version: VERSION, elapsedMs: 0, rid,
    }));
  }

  if (path === '/admin/api/users' && method === 'POST') {
    try {
      const created = createUser({ username: body.username, password: body.password, role: body.role === 'admin' ? 'admin' : 'user' });
      return send(200, okEnvelope({ data: publicUserView(created), api: 'admin.user.create', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }

  const userMatch = /^\/admin\/api\/users\/([a-f0-9]+)$/.exec(path);
  if (userMatch && method === 'POST') {
    const target = getUserById(userMatch[1]);
    if (!target) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    const patch = {};
    let creditTarget = null;
    if (body.credits !== undefined || body.creditsDelta !== undefined) {
      const delta = Number(body.creditsDelta);
      const val = Number(body.credits);
      const cur = usableCredits(target);
      if (Number.isFinite(delta) && delta !== 0) creditTarget = roundCredits(Math.max(0, cur + delta));
      else if (Number.isFinite(val)) creditTarget = roundCredits(Math.max(0, val));
    }
    if (body.qps !== undefined) {
      patch.qps = Math.max(0, Math.floor(Number(body.qps) || 0));
      patch.qpsCustom = patch.qps > 0;
    }
    if (body.defaultKeyRateLimit !== undefined) patch.defaultKeyRateLimit = Math.max(0, Math.floor(Number(body.defaultKeyRateLimit) || 0));
    if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
    if (body.password) patch.password = String(body.password);
    const oldCredits = usableCredits(target);
    updateUser(target.id, patch);
    if (creditTarget !== null) {
      const nowCredits = setUserCredits(target.id, creditTarget);
      if (nowCredits !== oldCredits) recordLedgerEntry(target.id, roundCredits(nowCredits - oldCredits), '管理员调整', user.username);
    }
    audit({ action: 'admin.user.update', target: target.username, ip: 'console' });
    return send(200, okEnvelope({ data: publicUserView(getUserById(target.id)), api: 'admin.user.update', version: VERSION, elapsedMs: 0, rid }));
  }

  const planMatch = /^\/admin\/api\/users\/([a-f0-9]+)\/plan$/.exec(path);
  if (planMatch && method === 'POST') {
    const target = getUserById(planMatch[1]);
    if (!target) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    const plans = billing().plans || [];
    const plan = plans.find((p) => p.id === body.planId)
      || plans.find((p) => p.id === 'free')
      || { id: 'free', name: '免费套餐', price: 0, credits: getSettings().freePlanCredits || 500 };
    const months = Math.min(120, Math.max(1, Math.floor(Number(body.months) || 1)));
    const now = Date.now();
    const d = new Date(now + 8 * 3600_000);
    const expiresAt = plan.id === 'free' ? 0 : Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1) - 8 * 3600_000;
    target.plan = {
      id: plan.id, name: plan.name, price: Number(plan.price) || 0,
      creditsPerMonth: roundCredits(Number(plan.creditsPerMonth ?? plan.credits) || 0),
      startedAt: now, expiresAt, nextResetAt: now,
    };
    markDirty('users', target);
    ensurePlanReset(target, now);
    audit({ action: 'admin.user.plan', target: target.username, result: plan.id, ip: 'console' });
    return send(200, okEnvelope({
      data: { user: publicUserView(target), plan: target.plan, lots: creditLotsView(target) },
      api: 'admin.user.plan', version: VERSION, elapsedMs: 0, rid,
    }));
  }

  if (path === '/admin/api/settings' && method === 'POST') {
    const next = { ...body };
    if (Array.isArray(next.ipBlacklist)) {
      next.ipBlacklist = next.ipBlacklist.map((s) => String(s).trim()).filter(Boolean);
    } else {
      delete next.ipBlacklist;
    }
    return send(200, okEnvelope({ data: updateSettings(next), api: 'admin.settings', version: VERSION, elapsedMs: 0, rid }));
  }

  const toggleMatch = /^\/admin\/api\/keys\/([a-f0-9]+)\/toggle$/.exec(path);
  if (toggleMatch && method === 'POST') {
    const hit = getKeyById(toggleMatch[1]);
    if (!hit) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    updateKey(hit.id, { enabled: !hit.enabled });
    return send(200, okEnvelope({ data: publicKeyView(getKeyById(hit.id)), api: 'admin.key.toggle', version: VERSION, elapsedMs: 0, rid }));
  }

  const deleteMatch = /^\/admin\/api\/keys\/([a-f0-9]+)$/.exec(path);
  if (deleteMatch && method === 'DELETE') {
    const deleted = deleteKey(deleteMatch[1]);
    if (!deleted) return send(404, errEnvelope({ code: 40401, message: '密钥不存在', rid }));
    return send(200, okEnvelope({ data: { ok: true, ...deleted }, api: 'admin.key.delete', version: VERSION, elapsedMs: 0, rid }));
  }

  if (path === '/admin/api/realtime' && method === 'GET') {
    return send(200, okEnvelope({ data: realtimeStats(), api: 'admin.realtime', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/logs' && method === 'GET') {
    return send(200, okEnvelope({ data: { logs: listLogs({ limit: Number(url.searchParams.get('limit')) || 2000 }) }, api: 'admin.logs', version: VERSION, elapsedMs: 0, rid }));
  }

  if (path === '/admin/api/logs' && method === 'DELETE') {
    clearLogs();
    return send(200, okEnvelope({ data: { ok: true }, api: 'admin.logs.clear', version: VERSION, elapsedMs: 0, rid }));
  }

  if (path === '/admin/api/playground' && method === 'POST') {
    const api = getApiByPath(String(body.path || ''));
    if (!api) return send(404, errEnvelope({ code: 40401, message: '接口不存在', rid }));
    const started = Date.now();
    try {
      const result = await api.handler({ params: body.params || {}, req, key: { id: 'admin', name: '管理后台调试' } });
      const elapsedMs = Date.now() - started;
      const payload = result.status === 200
        ? okEnvelope({ data: result.data, api: api.id, version: api.version, elapsedMs, rid })
        : errEnvelope({ code: result.code || 42200, message: result.message, rid, data: result.data ?? null });
      appendLog({
        id: rid, at: Date.now(), userId: user.id, api: api.path, method: 'POST', keyId: 'admin', keyName: '管理后台调试',
        status: result.status, ok: result.status === 200, code: payload.code, message: payload.message,
        elapsedMs, ip: 'console', creditsCost: 0,
      });
      return send(result.status, payload);
    } catch (e) {
      return send(500, errEnvelope({ code: 50000, message: e.message || '调试执行异常', rid }));
    }
  }

  if (path === '/admin/api/analytics' && method === 'GET') {
    return send(200, okEnvelope({ data: buildAnalytics({ limit: 2000 }), api: 'admin.analytics', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/audit' && method === 'GET') {
    return send(200, okEnvelope({ data: { logs: listAudit(Number(url.searchParams.get('limit')) || 100) }, api: 'admin.audit', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/billing' && method === 'GET') {
    return send(200, okEnvelope({ data: publicBilling(null, true), api: 'admin.billing', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/invites' && method === 'GET') {
    return send(200, okEnvelope({ data: { invites: listInvites() }, api: 'admin.invites', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/invites' && method === 'POST') {
    const count = Math.min(50, Math.max(1, Math.floor(Number(body.count) || 1)));
    const created = [];
    try {
      for (let i = 0; i < count; i++) {
        created.push(createInvite(body));
      }
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
    audit({ action: 'invite.create', target: created.map((x) => x.code).join(','), count, ip: 'console' });
    return send(200, okEnvelope({ data: { invite: created[0], invites: created }, api: 'admin.invite.create', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/redemptions' && method === 'GET') {
    const code = String(url.searchParams.get('code') || '').trim();
    const limit = Number(url.searchParams.get('limit')) || 500;
    const redemptions = listRedemptions({ code, limit });
    const totalCredits = redemptions.reduce((a, r) => a + (Number(r.credits) || 0), 0);
    return send(200, okEnvelope({ data: { code, redemptions, totalCredits, count: redemptions.length }, api: 'admin.redemptions', version: VERSION, elapsedMs: 0, rid }));
  }
  const inviteToggleMatch = /^\/admin\/api\/invites\/([A-Za-z0-9-]+)\/toggle$/.exec(path);
  if (inviteToggleMatch && method === 'POST') {
    const list = listInvites();
    const hit = list.find((x) => x.code === inviteToggleMatch[1]);
    if (!hit) return send(404, errEnvelope({ code: 40401, message: '兑换码不存在', rid }));
    const next = body.enabled !== undefined ? Boolean(body.enabled) : !hit.enabled;
    const rec = toggleInvite(hit.code, next);
    return send(200, okEnvelope({ data: { invite: rec }, api: 'admin.invite.toggle', version: VERSION, elapsedMs: 0, rid }));
  }
  const inviteMatch = /^\/admin\/api\/invites\/([A-Za-z0-9-]+)$/.exec(path);
  if (inviteMatch && method === 'DELETE') {
    if (!deleteInvite(inviteMatch[1])) return send(404, errEnvelope({ code: 40401, message: '兑换码不存在', rid }));
    audit({ action: 'invite.delete', target: inviteMatch[1], ip: 'console' });
    return send(200, okEnvelope({ data: { deleted: true }, api: 'admin.invite.delete', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/plans' && method === 'POST') {
    const plans = savePlan(body);
    audit({ action: 'plan.save', target: String(body.id || ''), ip: 'console' });
    return send(200, okEnvelope({ data: { plans }, api: 'admin.plans', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/plans/delete' && method === 'POST') {
    const r = deletePlan(url.searchParams.get('id') || body.id);
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid }));
    audit({ action: 'plan.delete', target: String(body.id || ''), ip: 'console' });
    return send(200, okEnvelope({ data: r, api: 'admin.plans.delete', version: VERSION, elapsedMs: 0, rid }));
  }
  const clearPermsMatch = /^\/admin\/api\/users\/([a-f0-9]+)\/clear-perms$/.exec(path);
  if (clearPermsMatch && method === 'POST') {
    const target = getUserById(clearPermsMatch[1]);
    if (!target) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    const free = (billing().plans || []).find((p) => p.id === 'free')
      || { name: '免费套餐', credits: getSettings().freePlanCredits || 500, price: 0 };
    updateUser(target.id, {
      qps: 0, qpsCustom: false, groupId: '', defaultKeyRateLimit: 0,
      plan: {
        id: 'free', name: free.name || '免费套餐', price: 0,
        creditsPerMonth: roundCredits(Number(free.credits) || 0),
        startedAt: Date.now(), expiresAt: 0, nextResetAt: Date.now(),
      },
    });
    audit({ action: 'admin.user.clearPerms', target: target.username, ip: 'console' });
    return send(200, okEnvelope({ data: publicUserView(getUserById(target.id)), api: 'admin.user.clearPerms', version: VERSION, elapsedMs: 0, rid }));
  }

  // 系统维护：版本信息 / 备份 / 检查更新 / 安全更新 / 重启 / 导出
  if (path === '/admin/api/groups' && method === 'GET') {
    const st = getSettings();
    return send(200, okEnvelope({ data: { groups: normalizeGroups(st), discounts: activeDiscounts(st), settings: { cacheCostFactor: st.cacheCostFactor, proxyEnabled: st.proxyEnabled, proxyCreditPerMB: st.proxyCreditPerMB, directCreditPerMB: st.directCreditPerMB, proxyMaxMB: st.proxyMaxMB } }, api: 'admin.groups', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/groups' && method === 'POST') {
    const res = updateSettings({ groups: Array.isArray(body.groups) ? body.groups : [] });
    audit({ action: 'system.groups.save', target: String(res.groups?.length || 0), ip: 'console' });
    return send(200, okEnvelope({ data: { groups: normalizeGroups(res) }, api: 'admin.groups.save', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/groups/assign' && method === 'POST') {
    const target = getUserById(String(body.userId || ''));
    if (!target) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    const gid = String(body.groupId || 'default').trim();
    const valid = normalizeGroups(getSettings()).some((g) => g.id === gid);
    if (!valid) return send(400, errEnvelope({ code: 40001, message: '用户组不存在或已过期', rid }));
    const rawExp = body.groupExpiresAt ?? body.expiresAt;
    let groupExpiresAt = 0;
    if (gid !== 'default' && rawExp !== undefined && rawExp !== null && rawExp !== '') {
      const ts = typeof rawExp === 'number' ? rawExp : Date.parse(String(rawExp));
      if (!Number.isFinite(ts)) return send(400, errEnvelope({ code: 40001, message: '到期时间格式无效', rid }));
      groupExpiresAt = Math.floor(ts);
    }
    updateUser(target.id, { groupId: gid, groupExpiresAt });
    audit({ action: 'system.groups.assign', target: target.username, result: gid, ip: 'console' });
    return send(200, okEnvelope({ data: { userId: target.id, groupId: gid, groupExpiresAt }, api: 'admin.groups.assign', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/discounts' && method === 'POST') {
    const res = updateSettings({ discounts: Array.isArray(body.discounts) ? body.discounts : [] });
    audit({ action: 'system.discounts.save', target: String(res.discounts?.length || 0), ip: 'console' });
    return send(200, okEnvelope({ data: { discounts: activeDiscounts(res) }, api: 'admin.discounts.save', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/security/banned-ips' && method === 'GET') {
    return send(200, okEnvelope({ data: { items: listBannedIps() }, api: 'admin.security.bannedIps', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/security/illegal-paths' && method === 'GET') {
    const all = listLogs({ limit: 2200 });
    const items = all.filter((l) => l.illegal || (l.status === 404 && l.code === 40401));
    const byPath = new Map();
    for (const l of items) {
      const key = l.api || '';
      const cur = byPath.get(key) || { path: key, count: 0, ips: new Set(), lastAt: 0, methods: new Set() };
      cur.count++;
      cur.lastAt = Math.max(cur.lastAt, Number(l.at) || 0);
      if (l.ip) cur.ips.add(l.ip);
      if (l.method) cur.methods.add(l.method);
      byPath.set(key, cur);
    }
    const paths = [...byPath.values()]
      .map((x) => ({ path: x.path, count: x.count, ips: [...x.ips], methods: [...x.methods], lastAt: x.lastAt }))
      .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
    return send(200, okEnvelope({
      data: { paths, recent: items.slice(0, 100), total: items.length },
      api: 'admin.security.illegalPaths', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/security/ban-ip' && method === 'POST') {
    const ip = String(body.ip || '').trim();
    if (!ip || ip.length > 80) return send(400, errEnvelope({ code: 40001, message: '无效的 IP', rid }));
    const st = getSettings();
    const list = [...new Set([...(Array.isArray(st.ipBlacklist) ? st.ipBlacklist : []), ip])];
    updateSettings({ ipBlacklist: list });
    audit({ action: 'security.banIp', target: ip, ip: 'console' });
    return send(200, okEnvelope({ data: { ipBlacklist: list }, api: 'admin.security.banIp', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/security/unban-ip' && method === 'POST') {
    const r = unbanIp(String(body.ip || ''));
    audit({ action: 'security.unbanIp', target: String(body.ip || ''), result: r.ok ? 'ok' : 'missing', ip: 'console' });
    return send(200, okEnvelope({ data: r, api: 'admin.security.unbanIp', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/system' && method === 'GET') {
    return send(200, okEnvelope({
      data: {
        version: VERSION,
        node: process.version,
        platform: process.platform,
        arch: process.arch,
        pid: process.pid,
        uptime: Math.floor(process.uptime()),
        root: ROOT,
        dataDir: DATA_DIR,
        publicBaseUrl: config.publicBaseUrl,
        git: gitInfo(),
        backups: listBackups(),
        backup: publicBackupConfig(),
        dataLayout: {
          ...dataLayoutStatus(),
          categories: DIR_CATEGORIES,
          userHomes: (listUsers() || []).filter((u) => fs.existsSync(userHomeDir(u.id))).length,
          totalUsers: (listUsers() || []).length,
        },
        updateLog: null,
        smtp: (() => {
          const c = smtpConfig();
          return { configured: c.enabled, host: c.host, port: c.port, secure: c.secure, authMethod: c.authMethod || 'auto' };
        })(),
        otp: await otpBackendInfo(),
        redisAux: await redisAuxInfo(),
        sqlite: archiveStats(),
        bannedIps: listBannedIps(),
      },
      api: 'admin.system', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/system/test-redis' && method === 'POST') {
    resetRedisClient();
    resetAuxRedisClient();
    const info = await otpBackendInfo();
    const aux = await redisAuxInfo();
    return send(200, okEnvelope({
      data: { ...info, aux },
      api: 'admin.system.testRedis',
      version: VERSION,
      elapsedMs: 0,
      rid,
    }));
  }
  if (path === '/admin/api/system/reload-env' && method === 'POST') {
    const r = reloadEnvFile();
    if (r.ok) { resetRedisClient(); resetAuxRedisClient(); reloadArchive(); }
    audit({ action: 'system.reloadEnv', target: '', result: r.ok ? 'ok' : 'failed', ip: 'console' });
    const c = smtpConfig();
    return send(r.ok ? 200 : 400, okEnvelope({
      data: {
        ...r,
        smtp: { configured: c.enabled, host: c.host, port: c.port, secure: c.secure, authMethod: c.authMethod || 'auto' },
        otp: await otpBackendInfo(),
        redisAux: await redisAuxInfo(),
      },
      api: 'admin.system.reloadEnv', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/system/test-mail' && method === 'POST') {
    const to = String(body.to || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return send(400, errEnvelope({ code: 40001, message: '请填写有效的收件邮箱', rid }));
    const cfg = smtpConfig();
    if (!cfg.enabled) return send(503, errEnvelope({ code: 50301, message: 'SMTP 未配置：请在 .env 填写 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM 后重启', rid }));
    try {
      const mail = smtpTestMail();
      await sendMail(to, mail.subject, mail.text, { html: mail.html });
      audit({ action: 'system.testMail', target: to, ip: 'console' });
      return send(200, okEnvelope({ data: { sent: true, to, host: cfg.host, port: cfg.port, secure: cfg.secure }, api: 'admin.system.testMail', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(502, errEnvelope({ code: 50201, message: `测试邮件发送失败：${e.message}`, rid }));
    }
  }
  if (path === '/admin/api/system/update-sources' && method === 'GET') {
    return send(200, okEnvelope({
      data: {
        sources: UPDATE_SOURCES,
        selected: UPDATE_SOURCE.get(),
        proxy: 'https://gh-proxy.com/',
        whitelist: {
          sources: UPDATE_SOURCES.map((s) => s.id),
          repos: [...ALLOWED_UPDATE_REPOS],
          hosts: [...ALLOWED_UPDATE_HOSTS],
        },
      },
      api: 'admin.system.updateSources', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/system/update-sources' && method === 'POST') {
    try {
      const selected = UPDATE_SOURCE.set(String(body.source || 'auto'));
      audit({ action: 'system.updateSource', target: selected, ip: 'console' });
      return send(200, okEnvelope({ data: { selected, sources: UPDATE_SOURCES }, api: 'admin.system.updateSources.save', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }
  if (path === '/admin/api/system/update-sources/ping' && method === 'POST') {
    try {
      const r = await pingUpdateSources({ timeoutMs: Math.min(10000, Math.max(800, Number(body.timeoutMs) || 3000)) });
      return send(200, okEnvelope({ data: { ...r, sources: UPDATE_SOURCES.map((s) => ({ ...s, ...(r.sources.find((x) => x.id === s.id) || {}) })) }, api: 'admin.system.updateSources.ping', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) { return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid })); }
  }
  if (path === '/admin/api/system/release' && method === 'POST') {
    try {
      const r = await fetchLatestRelease({ source: body.source || UPDATE_SOURCE.get() });
      return send(200, okEnvelope({ data: r, api: 'admin.system.release', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) { return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid })); }
  }
  if (path === '/admin/api/system/check-update' && method === 'POST') {
    try {
      const r = await checkUpdate({ source: body.source || UPDATE_SOURCE.get() });
      return send(200, okEnvelope({ data: r, api: 'admin.system.checkUpdate', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) { return send(e.status || 400, errEnvelope({ code: 40001, message: e.message, rid })); }
  }
  if (path === '/admin/api/system/update' && method === 'POST') {
    let r;
    try { r = await safeUpdate({ install: body.install !== false, source: body.source || UPDATE_SOURCE.get() }); }
    catch (e) { return send(e.status || 400, errEnvelope({ code: 40901, message: e.message, rid })); }
    audit({ action: 'system.update', target: r.to || '', result: r.ok ? 'ok' : 'blocked', ip: 'console' });
    if (!r.ok) return send(409, errEnvelope({ code: 40901, message: r.message, rid, data: r }));
    return send(200, okEnvelope({ data: r, api: 'admin.system.update', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/archive' && method === 'GET') {
    return send(200, okEnvelope({ data: archiveStats(), api: 'admin.archive', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/archive/query' && method === 'GET') {
    const q = queryArchive(Object.fromEntries(url.searchParams));
    return send(q.ok ? 200 : 400, okEnvelope({ data: q, api: 'admin.archive.query', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/archive/prune' && method === 'POST') {
    const days = Number(body.retentionDays) || undefined;
    const r = pruneArchive({ retentionDays: days });
    audit({ action: 'archive.prune', result: r.ok ? 'ok' : 'failed', ip: 'console' });
    return send(200, okEnvelope({ data: r, api: 'admin.archive.prune', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/system/backup' && method === 'POST') {
    const r = await runAutoBackup({ manual: true });
    audit({ action: 'system.backup', target: r.name || '', result: r.ok ? 'ok' : 'failed', ip: 'console' });
    return send(r.ok ? 200 : 502, okEnvelope({ data: r, api: 'admin.system.backup', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/system/backup/config' && method === 'GET') {
    return send(200, okEnvelope({ data: publicBackupConfig(), api: 'admin.system.backup.config', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/system/backup/config' && method === 'POST') {
    try {
      const data = saveBackupConfig(body);
      audit({ action: 'system.backup.config', target: `${data.time}/${data.maxCount}/${data.remoteType}`, ip: 'console' });
      return send(200, okEnvelope({ data, api: 'admin.system.backup.config.save', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(400, errEnvelope({ code: 40001, message: e.message, rid }));
    }
  }
  if (path === '/admin/api/system/backup/test' && method === 'POST') {
    const r = await testRemoteBackup(body);
    audit({ action: 'system.backup.test', target: r.type || '', result: r.ok ? 'ok' : 'failed', ip: 'console' });
    return send(r.ok ? 200 : 502, okEnvelope({ data: r, api: 'admin.system.backup.test', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/system/backup/prune' && method === 'POST') {
    try {
      const r = await pruneRemoteNow();
      return send(200, okEnvelope({ data: r, api: 'admin.system.backup.prune', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(502, errEnvelope({ code: 50201, message: e.message, rid }));
    }
  }
  if (path === '/admin/api/export' && method === 'GET') {
    const type = String(url.searchParams.get('type') || 'users');
    let csv = '';
    let name = 'export.csv';
    if (type === 'users') {
      name = 'users.csv';
      csv = toCsv(
        ['no', 'id', 'uid', 'username', 'role', 'email', 'credits', 'qps', 'enabled', 'inviteCode', 'invitedCount', 'createdAt'],
        listUsers().map((u) => [u.no || '', u.id, u.uid || '', u.username, u.role, u.email || '', u.credits, u.qps, u.enabled, u.inviteCode || '', u.invitedCount || 0, new Date(u.createdAt || 0).toISOString()]),
      );
    } else if (type === 'logs') {
      name = 'logs.csv';
      csv = toCsv(
        ['time', 'username', 'api', 'method', 'status', 'code', 'platform', 'creditsCost', 'elapsedMs', 'ip', 'message'],
        listLogs({ limit: 2000 }).map((l) => [new Date(l.at || 0).toISOString(), l.username || '', l.api || '', l.method || '', l.status, l.code, l.platform || '', l.creditsCost || 0, l.elapsedMs || 0, l.ip || '', l.message || '']),
      );
    } else if (type === 'ledger') {
      name = 'ledger.csv';
      csv = toCsv(
        ['time', 'username', 'delta', 'balance', 'reason', 'ref'],
        (billing().ledger || []).map((l) => [new Date(l.at || 0).toISOString(), l.username || '', l.delta, l.balance, l.reason || '', l.ref || '']),
      );
    } else if (type === 'invites') {
      name = 'invites.csv';
      csv = toCsv(
        ['code', 'rewardType', 'credits', 'creditsMin', 'creditsMax', 'packageDays', 'tiers', 'maxUses', 'perUserLimit', 'used', 'enabled', 'startsAt', 'endsAt', 'audienceUsers', 'audienceEmails', 'note', 'createdAt'],
        listInvites().map((i) => [
          i.code, i.rewardType, i.credits, i.creditsMin ?? '', i.creditsMax ?? '', i.packageDays ?? '',
          (i.tiers || []).map((t) => t.credits).join('/'), i.maxUses, i.perUserLimit, i.used, i.enabled,
          i.startsAt ? new Date(i.startsAt).toISOString() : '', i.endsAt ? new Date(i.endsAt).toISOString() : '',
          (i.audienceUsers || []).join('|'), (i.audienceEmails || []).join('|'), i.note || '', new Date(i.createdAt || 0).toISOString(),
        ]),
      );
    } else if (type === 'redemptions') {
      name = 'redemptions.csv';
      const codeFilter = String(url.searchParams.get('code') || '').trim();
      csv = toCsv(
        ['time', 'code', 'username', 'userId', 'credits', 'rewardType', 'packageDays', 'expireAt', 'userUseIndex', 'ip'],
        listRedemptions({ code: codeFilter, limit: 2000 }).map((r) => [
          new Date(r.at || 0).toISOString(), r.code, r.username || '', r.userId || '', r.credits || 0,
          r.rewardType || '', r.packageDays || 0, r.expireAt ? new Date(r.expireAt).toISOString() : '',
          r.userUseIndex || '', r.ip || '',
        ]),
      );
    } else {
      return send(400, errEnvelope({ code: 40001, message: '不支持的导出类型', rid }));
    }
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(csv);
  }
  if (path === '/admin/api/webhooks' && method === 'GET') {
    return send(200, okEnvelope({ data: { webhooks: listWebhooks() }, api: 'admin.webhooks', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/tasks' && method === 'GET') {
    return send(200, okEnvelope({ data: { tasks: listTasks() }, api: 'admin.tasks', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/cache' && method === 'GET') {
    return send(200, okEnvelope({ data: { ...(await cacheStats()), ...concurrencyStats() }, api: 'admin.cache', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/cache' && method === 'DELETE') {
    await cacheClear();
    return send(200, okEnvelope({ data: { cleared: true }, api: 'admin.cache.clear', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/analytics' && method === 'GET') {
    return send(200, okEnvelope({ data: buildAnalytics({ limit: 5000 }), api: 'admin.analytics', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/status-codes' && method === 'GET') {
    return send(200, okEnvelope({ data: statusCatalog(), api: 'admin.status-codes', version: VERSION, elapsedMs: 0, rid }));
  }

  // ── 限时活动中心 ──
  if (path === '/admin/api/campaigns' && method === 'GET') {
    return send(200, okEnvelope({
      data: { campaigns: listCampaigns(), active: publicCampaigns(), bonus: activeCreditBonus() },
      api: 'admin.campaigns', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/campaigns' && method === 'POST') {
    try {
      const isUpdate = Boolean(body.id);
      const campaign = isUpdate ? updateCampaign(String(body.id), body) : createCampaign(body);
      if (!campaign) return send(404, errEnvelope({ code: 40401, message: '活动不存在', rid }));
      audit({ action: isUpdate ? 'campaign.update' : 'campaign.create', target: campaign.id, result: campaign.name, ip: 'console' });
      return send(200, okEnvelope({ data: { campaign, campaigns: listCampaigns() }, api: 'admin.campaign.save', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message || '保存活动失败', rid }));
    }
  }
  const campaignMatch = /^\/admin\/api\/campaigns\/([A-Za-z0-9_-]+)$/.exec(path);
  if (campaignMatch && method === 'DELETE') {
    const deleted = deleteCampaign(campaignMatch[1]);
    if (!deleted) return send(404, errEnvelope({ code: 40401, message: '活动不存在', rid }));
    audit({ action: 'campaign.delete', target: campaignMatch[1], ip: 'console' });
    return send(200, okEnvelope({ data: { deleted: true, campaigns: listCampaigns() }, api: 'admin.campaign.delete', version: VERSION, elapsedMs: 0, rid }));
  }

  // ── 外部应用设备授权（应用注册 / 授权记录 / 吊销） ──
  if (path === '/admin/api/external-auth' && method === 'GET') {
    const reqLimit = Number(url.searchParams.get('requestLimit')) || 60;
    return send(200, okEnvelope({
      data: {
        stats: externalAuthStats(),
        apps: listExternalApps(),
        requests: listRecentRequests(reqLimit),
        grants: listAllGrants(Number(url.searchParams.get('grantLimit')) || 100),
      },
      api: 'admin.externalauth', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/external-auth/apps' && method === 'POST') {
    try {
      const r = createExternalApp({ name: body.name, note: body.note, publicClient: body.publicClient });
      audit({ action: 'externalauth.app.create', target: r.app.clientId, result: r.app.name, ip: 'console' });
      return send(200, okEnvelope({ data: r, api: 'admin.externalauth.app.create', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: e.code || 40001, message: e.message || '创建失败', rid }));
    }
  }
  const extAppId = /^\/admin\/api\/external-auth\/apps\/([A-Za-z0-9_-]+)$/.exec(path);
  if (extAppId && method === 'POST') {
    const app = updateExternalApp(extAppId[1], body);
    if (!app) return send(404, errEnvelope({ code: 40401, message: '应用不存在', rid }));
    audit({ action: 'externalauth.app.update', target: app.clientId, result: app.enabled ? 'enabled' : 'disabled', ip: 'console' });
    return send(200, okEnvelope({ data: { app }, api: 'admin.externalauth.app.update', version: VERSION, elapsedMs: 0, rid }));
  }
  if (extAppId && method === 'DELETE') {
    const r = deleteExternalApp(extAppId[1]);
    if (!r.ok) return send(404, errEnvelope({ code: 40401, message: '应用不存在', rid }));
    return send(200, okEnvelope({ data: r, api: 'admin.externalauth.app.delete', version: VERSION, elapsedMs: 0, rid }));
  }
  const extGrantAdmin = /^\/admin\/api\/external-auth\/grants\/([A-Za-z0-9_-]+)\/revoke$/.exec(path);
  if (extGrantAdmin && method === 'POST') {
    const r = revokeGrant(extGrantAdmin[1], { actor: 'admin', ip: 'console' });
    if (!r.ok) return send(404, errEnvelope({ code: 40401, message: r.message, rid }));
    return send(200, okEnvelope({ data: r, api: 'admin.externalauth.grant.revoke', version: VERSION, elapsedMs: 0, rid }));
  }

  // ── 分销返佣 / 积分转赠 ──
  if (path === '/admin/api/affiliate' && method === 'GET') {
    const st = getSettings();
    return send(200, okEnvelope({
      data: {
        ...affiliateOverview(),
        settings: {
          affiliateEnabled: st.affiliateEnabled !== false,
          affiliateRate: Math.max(0, Math.min(1, Number(st.affiliateRate) || 0)),
          affiliateWithdrawMin: Number(st.affiliateWithdrawMin) || 0,
        },
      },
      api: 'admin.affiliate', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/transfers' && method === 'GET') {
    return send(200, okEnvelope({
      data: { records: allTransfers(Number(url.searchParams.get('limit')) || 300), config: transferConfig(), settingsEnabled: getSettings().transferEnabled !== false },
      api: 'admin.transfers', version: VERSION, elapsedMs: 0, rid,
    }));
  }

  // ── 多货币充值：币种 / 渠道配置、订单确认与营收统计 ──
  if (path === '/admin/api/payments/config' && method === 'GET') {
    return send(200, okEnvelope({ data: adminPaymentConfig(), api: 'admin.payments.config', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/payments/config' && method === 'POST') {
    try {
      const config = savePaymentConfig({ currencies: body.currencies, channels: body.channels });
      audit({ action: 'payments.config.save', target: `${config.currencies.length} currencies / ${config.channels.length} channels`, ip: 'console' });
      return send(200, okEnvelope({ data: config, api: 'admin.payments.config.save', version: VERSION, elapsedMs: 0, rid }));
    } catch (e) {
      return send(e.status || 400, errEnvelope({ code: 40001, message: e.message || '保存支付配置失败', rid }));
    }
  }
  if (path === '/admin/api/orders' && method === 'GET') {
    const status = String(url.searchParams.get('status') || '').trim();
    const userId = String(url.searchParams.get('userId') || '').trim();
    let orders = listRechargeOrders({ userId: userId || null, limit: Number(url.searchParams.get('limit')) || 200 });
    if (status) orders = orders.filter((o) => o.status === status);
    return send(200, okEnvelope({ data: { orders, revenue: revenueSummary() }, api: 'admin.orders', version: VERSION, elapsedMs: 0, rid }));
  }
  const orderConfirm = /^\/admin\/api\/orders\/([A-Za-z0-9]+)\/confirm$/.exec(path);
  if (orderConfirm && method === 'POST') {
    const r = confirmRechargeOrder(orderConfirm[1], user);
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid, data: r.order ? { order: r.order } : null }));
    audit({ action: 'recharge.confirm', target: r.order.id, result: r.order.username, ip: 'console' });
    return send(200, okEnvelope({
      data: { order: r.order, user: r.user ? publicUserView(r.user) : null, credits: r.credits, entry: r.entry },
      api: 'admin.order.confirm', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  const orderCancel = /^\/admin\/api\/orders\/([A-Za-z0-9]+)\/cancel$/.exec(path);
  if (orderCancel && method === 'POST') {
    const r = cancelRechargeOrder(orderCancel[1], user);
    if (!r.ok) return send(400, errEnvelope({ code: 40001, message: r.message, rid }));
    audit({ action: 'recharge.cancel', target: r.order.id, ip: 'console' });
    return send(200, okEnvelope({ data: { order: r.order }, api: 'admin.order.cancel', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/revenue' && method === 'GET') {
    return send(200, okEnvelope({ data: revenueSummary(), api: 'admin.revenue', version: VERSION, elapsedMs: 0, rid }));
  }

  // ── Webhook 投递日志（管理员视图） ──
  if (path === '/admin/api/webhook-deliveries' && method === 'GET') {
    return send(200, okEnvelope({
      data: {
        deliveries: listDeliveries({
          userId: String(url.searchParams.get('userId') || '') || null,
          hookId: String(url.searchParams.get('hookId') || ''),
          event: String(url.searchParams.get('event') || ''),
          status: String(url.searchParams.get('status') || ''),
          limit: Number(url.searchParams.get('limit')) || 100,
        }),
      },
      api: 'admin.webhook.deliveries', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/webhook-deliveries/prune' && method === 'POST') {
    const removed = pruneWebhookDeliveries();
    return send(200, okEnvelope({ data: { removed }, api: 'admin.webhook.prune', version: VERSION, elapsedMs: 0, rid }));
  }
  const adminDeliveryReplay = /^\/admin\/api\/webhook-deliveries\/([a-f0-9]+)\/replay$/.exec(path);
  if (adminDeliveryReplay && method === 'POST') {
    const r = replayDelivery(adminDeliveryReplay[1], null);
    return send(r.ok ? 200 : 400, r.ok
      ? okEnvelope({ data: r, api: 'admin.webhook.replay', version: VERSION, elapsedMs: 0, rid })
      : errEnvelope({ code: 40001, message: r.message, rid }));
  }

  // ── 用量报表订阅概览与手动触发 ──
  if (path === '/admin/api/reports' && method === 'GET') {
    const users = listUsers();
    const subscribers = users
      .map((u) => ({ userId: u.id, username: u.username, email: u.email || '', enabled: u.enabled !== false, pref: getReportPref(u) }))
      .filter((x) => x.pref.enabled);
    return send(200, okEnvelope({
      data: {
        schedulerEnabled: getSettings().reportSchedulerEnabled !== false,
        smtpConfigured: smtpConfig().enabled,
        totalUsers: users.length,
        subscriberCount: subscribers.length,
        subscribers,
        generatedAt: Date.now(),
      },
      api: 'admin.reports', version: VERSION, elapsedMs: 0, rid,
    }));
  }
  if (path === '/admin/api/reports/run' && method === 'POST') {
    const r = await runDueReportEmails();
    audit({ action: 'reports.run', target: String(r.sent || 0), result: r.skipped || 'ok', ip: 'console' });
    return send(200, okEnvelope({ data: r, api: 'admin.reports.run', version: VERSION, elapsedMs: 0, rid }));
  }

  // ── 运维：直链健康巡检与异常登录告警 ──
  if (path === '/admin/api/ops/health' && method === 'GET') {
    return send(200, okEnvelope({ data: healthStatus(), api: 'admin.ops.health', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/ops/health/check' && method === 'POST') {
    const r = await runHealthCheck({ sampleSize: body.sampleSize, skipEmail: body.skipEmail === true });
    audit({ action: 'ops.health.check', target: String(r.checkedPlatforms || 0), result: r.skipped ? r.reason : `${r.healthy}/${r.degraded}/${r.down}`, ip: 'console' });
    return send(200, okEnvelope({ data: r, api: 'admin.ops.health.check', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/ops/login-alerts' && method === 'GET') {
    const alerts = listAllLoginAlerts(Number(url.searchParams.get('limit')) || 100, String(url.searchParams.get('username') || ''));
    return send(200, okEnvelope({ data: { alerts, total: alerts.length }, api: 'admin.ops.loginAlerts', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/ops/login-alerts/freeze' && method === 'POST') {
    const target = getUserById(String(body.userId || ''));
    if (!target) return send(404, errEnvelope({ code: 40401, message: '用户不存在', rid }));
    const r = freezeAllSessions(target.id, user.username);
    audit({ action: 'ops.freezeSessions', target: target.username, ip: 'console' });
    return send(200, okEnvelope({ data: r, api: 'admin.ops.freezeSessions', version: VERSION, elapsedMs: 0, rid }));
  }
  if (path === '/admin/api/batch/jobs' && method === 'GET') {
    return send(200, okEnvelope({ data: { jobs: listJobs(String(url.searchParams.get('userId') || '') || null, Number(url.searchParams.get('limit')) || 100) }, api: 'admin.batch.jobs', version: VERSION, elapsedMs: 0, rid }));
  }

  return send(404, errEnvelope({ code: 40401, message: '管理接口不存在', rid }));
}
