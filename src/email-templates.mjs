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
