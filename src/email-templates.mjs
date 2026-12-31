/**
 * 系统邮件模板（验证码 / 找回密码 / 到期提醒 / 用量告警 / SMTP 测试）
 * - 暖纸 + 森林青绿品牌色，内联样式 + table 布局，兼容 QQ 邮箱 / 163 / Gmail / Outlook
 * - 同时提供纯文本回退，所有动态字段均做 HTML 转义
 */
import { config } from './config.mjs';

export function escapeHtml(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function siteBaseUrl() {
  const raw = String(config.publicBaseUrl || '').trim().replace(/\/+$/, '');
  return raw || 'https://api.xiaoqirui.top';
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',Arial,sans-serif";

/** 通用邮件布局：600px 居中卡片、品牌抬头、可选验证码框 / 信息行 / 按钮 / 安全提示 */
export function renderEmailLayout({
  preheader = '', heading = '', intro = [], code = '', codeHint = '',
  rows = [], note = '', action = null, footerNote = '',
}) {
  const site = siteBaseUrl();
  const host = site.replace(/^https?:\/\//i, '');
  const introHtml = (Array.isArray(intro) ? intro : [intro]).filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.8;color:#44524b;font-family:${FONT}">${escapeHtml(p)}</p>`).join('');
  const codeHtml = code ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 8px">
      <tr><td align="center" style="background:#eef6f1;border:1px dashed #9fc5b3;border-radius:14px;padding:22px 16px">
        <div style="font-size:12px;letter-spacing:1px;color:#4c6a5f;margin-bottom:8px;font-family:${FONT}">验证码</div>
        <div style="font-size:34px;line-height:1.2;font-weight:700;letter-spacing:8px;color:#1f4d3d;font-family:${FONT}">${escapeHtml(code)}</div>
      </td></tr>
    </table>
    <p style="margin:0 0 18px;text-align:center;font-size:12.5px;line-height:1.7;color:#6b7a73;font-family:${FONT}">${escapeHtml(codeHint || '')}</p>` : '';
  const rowsHtml = rows.length ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0;border:1px solid #e7ded0;border-radius:12px;border-collapse:separate;overflow:hidden">
      ${rows.map(([k, v], i) => `<tr>
        <td style="padding:11px 14px;font-size:13px;color:#6b7a73;background:#faf7f1;border-bottom:${i === rows.length - 1 ? '0' : '1px solid #efe6d8'};width:34%;font-family:${FONT}">${escapeHtml(k)}</td>
        <td style="padding:11px 14px;font-size:13.5px;color:#22312b;border-bottom:${i === rows.length - 1 ? '0' : '1px solid #efe6d8'};word-break:break-word;font-family:${FONT}">${escapeHtml(v)}</td>
      </tr>`).join('')}
    </table>` : '';
  const noteHtml = note ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0">
      <tr><td style="background:#fbf4e6;border:1px solid #efdfc0;border-radius:10px;padding:12px 14px;font-size:12.5px;line-height:1.75;color:#7a5c2e;font-family:${FONT}">${escapeHtml(note)}</td></tr>
    </table>` : '';
  const actionHtml = action && action.label ? `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 4px">
      <tr><td style="border-radius:10px;background:#1f4d3d">
        <a href="${escapeHtml(action.url || site)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;font-family:${FONT}">${escapeHtml(action.label)}</a>
      </td></tr>
    </table>` : '';
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="x-apple-disable-message-reformatting" />
<title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f4efe5;color:#22312b;font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#f4efe5;font-size:1px;line-height:1px">${escapeHtml(preheader || heading)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4efe5;padding:28px 12px">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#fffdf8;border:1px solid #e7ded0;border-radius:18px;border-collapse:separate;overflow:hidden">
      <tr><td style="background:#184133;padding:22px 28px">
        <div style="font-size:20px;font-weight:700;letter-spacing:0.5px;color:#ffffff;line-height:1.4;font-family:${FONT}">ParseFlow · 析流 API</div>
        <div style="margin-top:4px;font-size:12px;letter-spacing:1.2px;color:#b8d6c8;font-family:${FONT}">多平台媒体解析服务</div>
      </td></tr>
      <tr><td style="padding:30px 28px 26px 28px">
        <h1 style="margin:0 0 16px;font-size:21px;line-height:1.5;color:#1e2a24;font-family:${FONT}">${escapeHtml(heading)}</h1>
        ${introHtml}
        ${codeHtml}
        ${rowsHtml}
        ${actionHtml}
        ${noteHtml}
      </td></tr>
      <tr><td style="padding:16px 28px 22px;border-top:1px solid #eee6d9;background:#faf7f1">
        <p style="margin:0 0 6px;font-size:12px;line-height:1.7;color:#7d8a84;font-family:${FONT}">${escapeHtml(footerNote || '此邮件由系统自动发送，请勿直接回复；如非本人操作，请忽略本邮件。')}</p>
        <p style="margin:0;font-size:12px;line-height:1.7;color:#7d8a84;font-family:${FONT}">ParseFlow · <a href="${escapeHtml(site)}" target="_blank" rel="noopener noreferrer" style="color:#2f6f57;text-decoration:none">${escapeHtml(host)}</a></p>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

export function registerCodeMail({ code, ttlMinutes = 10, maxAttempts = 3 }) {
  const subject = 'ParseFlow 注册验证码';
  const text = `您的 ParseFlow 注册验证码为：${code}\n\n${ttlMinutes} 分钟内有效，请勿泄露给他人；连续输错 ${maxAttempts} 次将自动失效。`;
  const html = renderEmailLayout({
    preheader: `注册验证码 ${code}，${ttlMinutes} 分钟内有效`,
    heading: '注册验证码',
    intro: ['您好，欢迎注册 ParseFlow · 析流 API。', '请在注册页面输入下方验证码，完成邮箱验证：'],
    code,
    codeHint: `${ttlMinutes} 分钟内有效 · 连续输错 ${maxAttempts} 次将自动失效`,
    note: '请勿将验证码转发或告知他人；ParseFlow 工作人员不会向您索要验证码。',
  });
  return { subject, text, html };
}

export function resetPasswordMail({ code, ttlMinutes = 10, maxAttempts = 3 }) {
  const subject = 'ParseFlow 重置密码验证码';
  const text = `您的 ParseFlow 重置密码验证码为：${code}\n\n${ttlMinutes} 分钟内有效，请勿泄露给他人；连续输错 ${maxAttempts} 次将自动失效。如非本人操作，请忽略本邮件，您的密码不会被修改。`;
  const html = renderEmailLayout({
    preheader: `重置密码验证码 ${code}，${ttlMinutes} 分钟内有效`,
    heading: '重置密码验证码',
    intro: ['您好，我们收到了重置 ParseFlow 账号密码的请求。', '请在找回密码页面输入下方验证码，并设置新的登录密码：'],
    code,
    codeHint: `${ttlMinutes} 分钟内有效 · 连续输错 ${maxAttempts} 次将自动失效`,
    note: '如非本人操作，请忽略本邮件，您的密码不会被修改。请勿将验证码转发或告知他人。',
  });
  return { subject, text, html };
}

export function smtpTestMail() {
  const subject = 'ParseFlow SMTP 测试邮件';
  const site = siteBaseUrl();
  const text = `这是一封来自 ParseFlow 的 SMTP 测试邮件，收到即表示邮件配置可用。\n\n服务地址：${site}`;
  const html = renderEmailLayout({
    preheader: 'SMTP 配置测试',
    heading: 'SMTP 测试成功',
    intro: ['这是一封来自 ParseFlow 的测试邮件。', '收到此邮件，即表示您的 SMTP 配置可用，验证码、找回密码与到期提醒等系统邮件均可正常发送。'],
    rows: [['服务地址', site], ['发送时间', new Date().toLocaleString('zh-CN', { hour12: false })]],
    action: { label: '访问 ParseFlow', url: site },
    footerNote: '此邮件由 ParseFlow 管理后台发起，仅用于 SMTP 配置验证。',
  });
  return { subject, text, html };
}

export function creditExpiryMail({ username = '', amount = '', days = '', expireAtText = '', sources = [] }) {
  const subject = `ParseFlow 积分即将到期提醒（${days} 天）`;
  const sourceText = Array.isArray(sources) ? sources.join('、') : String(sources || '');
  const text = `您好 ${username}，您有 ${amount} 积分将在 ${days} 天内到期（${expireAtText}），来源：${sourceText}。请及时使用。`;
  const html = renderEmailLayout({
    preheader: `${amount} 积分将在 ${days} 天内到期`,
    heading: '积分即将到期提醒',
    intro: [`您好 ${username}，您的账户有积分即将到期，请及时使用：`],
    rows: [['到期积分', String(amount)], ['剩余天数', `${days} 天`], ['到期时间', expireAtText], ['积分来源', sourceText || '—']],
    action: { label: '前往用户中心', url: `${siteBaseUrl()}/user` },
    note: '积分到期后将自动失效且不再计入可用余额，建议提前使用。',
  });
  return { subject, text, html };
}

export function keyUsageAlertMail({ username = '', keyName = '', used = 0, limit = 0, pct = 0 }) {
  const subject = `ParseFlow API Key 用量告警（${pct}%）`;
  const text = `您好 ${username}，密钥「${keyName}」今日已调用 ${used}/${limit} 次（${pct}%），请注意配额。`;
  const html = renderEmailLayout({
    preheader: `密钥 ${keyName} 今日用量已达 ${pct}%`,
    heading: 'API Key 用量告警',
    intro: [`您好 ${username}，您的 API Key 今日用量已接近或达到配额上限：`],
    rows: [['密钥名称', String(keyName)], ['今日调用', `${used} / ${limit} 次`], ['已用比例', `${pct}%`]],
    action: { label: '查看密钥用量', url: `${siteBaseUrl()}/user` },
    note: '超出每日额度后该密钥当日将无法继续调用，请及时调整配额或等待次日重置。',
  });
  return { subject, text, html };
}

export function usageReportMail({ username = '', period = 'weekly', totals = {}, fromDay = '', toDay = '', filename = '', format = 'pdf' } = {}) {
  const periodLabel = { daily: '日报', weekly: '周报', monthly: '月报', custom: '账单' }[period] || '报表';
  const subject = `ParseFlow 用量${periodLabel}（${fromDay} ~ ${toDay}）`;
  const text = `您好 ${username}，您订阅的 ParseFlow 用量${periodLabel}已生成：\n\n统计周期：${fromDay} ~ ${toDay}\n调用总数：${totals.calls || 0} 次（成功 ${totals.success || 0} / 失败 ${totals.failed || 0}，成功率 ${totals.successRate || 0}%）\n积分消耗：${totals.creditsSpent || 0}\n平均耗时：${totals.avgElapsedMs || 0} ms\n\n详细报表见附件 ${filename}（${String(format).toUpperCase()}）。`;
  const html = renderEmailLayout({
    preheader: `用量${periodLabel} ${fromDay} ~ ${toDay}`,
    heading: `API 用量${periodLabel}`,
    intro: [`您好 ${username}，您订阅的 ParseFlow 用量报表已生成，详细数据见附件：`],
    rows: [
      ['统计周期', `${fromDay} ~ ${toDay}`],
      ['调用总数', `${totals.calls || 0} 次`],
      ['成功 / 失败', `${totals.success || 0} / ${totals.failed || 0}`],
      ['成功率', `${totals.successRate || 0}%`],
      ['积分消耗', String(totals.creditsSpent || 0)],
      ['平均耗时', `${totals.avgElapsedMs || 0} ms`],
      ['附件', filename],
    ],
    action: { label: '打开用户中心', url: `${siteBaseUrl()}/user?tab=growth` },
    note: '可在用户中心「增长与工具 → 用量报表」调整订阅频率、格式或关闭订阅。',
  });
  return { subject, text, html };
}

export function newLoginAlertMail({ username = '', ip = '', device = '', timeText = '', freezeUrl = '', newIp = true, newDevice = true } = {}) {
  const subject = 'ParseFlow 新设备登录提醒';
  const changes = [newIp ? '新 IP' : '', newDevice ? '新设备' : ''].filter(Boolean).join(' + ') || '异常登录';
  const text = `您好 ${username}，您的 ParseFlow 账号于 ${timeText} 检测到${changes}登录：\n\nIP：${ip}\n设备：${device}\n\n如非本人操作，请立即点击以下链接冻结全部会话：\n${freezeUrl}\n\n冻结后所有已登录会话立即失效，需重新登录。`;
  const html = renderEmailLayout({
    preheader: `检测到${changes}登录，如非本人请立即冻结会话`,
    heading: '新设备登录提醒',
    intro: [`您好 ${username}，您的账号检测到${changes}登录：`],
    rows: [['登录时间', timeText], ['登录 IP', String(ip || '未知')], ['设备信息', String(device || '未知')], ['风险类型', changes]],
    action: { label: '一键冻结全部会话', url: freezeUrl || `${siteBaseUrl()}/user?tab=growth` },
    note: '如为您本人操作，可忽略本邮件。冻结链接仅可使用一次；若链接已失效，可登录后在用户中心手动冻结全部会话或修改密码。',
  });
  return { subject, text, html };
}

export function healthAlertMail({ platformName = '', successRate = 0, reachable = 0, checked = 0, lastError = '', timeText = '' } = {}) {
  const subject = `ParseFlow 直链巡检告警：${platformName || '未知平台'} 可用性下降`;
  const text = `ParseFlow 直链健康巡检发现平台「${platformName}」可用性下降：\n\n时间：${timeText}\n抽检样本：${reachable}/${checked} 可用（成功率 ${successRate}%）\n最近错误：${lastError || '无'}\n\n请登录管理后台「运营与巡检」查看各平台健康度并检查解析/直链状态。`;
  const html = renderEmailLayout({
    preheader: `${platformName} 直链可用性下降（成功率 ${successRate}%）`,
    heading: '直链健康巡检告警',
    intro: ['ParseFlow 定时抽样验证各平台直链可用性时发现异常：'],
    rows: [['平台', String(platformName)], ['巡检时间', timeText], ['抽检可用', `${reachable} / ${checked}`], ['成功率', `${successRate}%`], ['最近错误', String(lastError || '无')]],
    action: { label: '查看健康度面板', url: `${siteBaseUrl()}/admin?tab=ops` },
    note: '巡检仅发少量 HEAD/GET Range 请求验证直链，不传输文件本体；直链可能因平台签名过期或防盗链策略变化而失效。',
  });
  return { subject, text, html };
}
