import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  escapeHtml, renderEmailLayout, registerCodeMail, resetPasswordMail,
  smtpTestMail, creditExpiryMail, keyUsageAlertMail,
} from '../src/email-templates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('邮件 HTML 模板：品牌布局、响应式、纯文本回退与转义', () => {
  const reg = registerCodeMail({ code: '123456', ttlMinutes: 10, maxAttempts: 3 });
  assert.equal(reg.subject, 'ParseFlow 注册验证码');
  assert.match(reg.text, /验证码为：123456/);
  assert.match(reg.html, /<!DOCTYPE html>/);
  assert.match(reg.html, /ParseFlow · 析流 API/);
  assert.match(reg.html, /name="viewport"[^>]*width=device-width/);
  assert.match(reg.html, /123456/);
  assert.match(reg.html, /10 分钟内有效/);

  const reset = resetPasswordMail({ code: '654321', ttlMinutes: 15, maxAttempts: 5 });
  assert.equal(reset.subject, 'ParseFlow 重置密码验证码');
  assert.match(reset.text, /重置密码验证码为：654321/);
  assert.match(reset.html, /重置密码验证码/);
  assert.match(reset.html, /15 分钟内有效/);

  const xss = renderEmailLayout({ heading: '<script>alert(1)</script>', intro: ['a & b'], rows: [['<x>', '"q"']], note: '<b>n</b>' });
  assert.doesNotMatch(xss, /<script>/);
  assert.match(xss, /&lt;script&gt;/);
  assert.match(xss, /a &amp; b/);
  assert.equal(escapeHtml('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('系统通知邮件全部使用美化模板', () => {
  const testMail = smtpTestMail();
  assert.equal(testMail.subject, 'ParseFlow SMTP 测试邮件');
  assert.match(testMail.html, /SMTP 测试成功/);
  assert.match(testMail.text, /SMTP 测试邮件/);

  const expiry = creditExpiryMail({ username: 'alice', amount: '100', days: 3, expireAtText: '2026/12/31 00:00:00', sources: ['注册赠送'] });
  assert.match(expiry.subject, /积分即将到期提醒（3 天）/);
  assert.match(expiry.html, /积分即将到期提醒/);
  assert.match(expiry.html, /注册赠送/);
  assert.match(expiry.html, /100/);

  const alert = keyUsageAlertMail({ username: 'bob', keyName: '生产密钥', used: 80, limit: 100, pct: 80 });
  assert.match(alert.subject, /API Key 用量告警（80%）/);
  assert.match(alert.html, /生产密钥/);
  assert.match(alert.html, /80 \/ 100/);

  // 所有 sendMail 调用点都传入 HTML 模板
  const auth = fs.readFileSync(path.join(ROOT, 'src', 'server', 'auth-api.mjs'), 'utf8');
  const admin = fs.readFileSync(path.join(ROOT, 'src', 'server', 'admin-api.mjs'), 'utf8');
  const user = fs.readFileSync(path.join(ROOT, 'src', 'server', 'user-api.mjs'), 'utf8');
  for (const src of [auth, admin, user]) {
    const calls = [...src.matchAll(/sendMail\(([^;]*?)\)/g)].map((m) => m[0]);
    assert.ok(calls.length > 0);
    for (const call of calls) assert.match(call, /html:/, `邮件调用缺少 HTML 正文：${call.slice(0, 80)}`);
  }
  const mailer = fs.readFileSync(path.join(ROOT, 'src', 'mailer.mjs'), 'utf8');
  assert.match(mailer, /multipart\/alternative/);
  assert.match(mailer, /Content-Type: text\/html; charset=UTF-8/);
  assert.match(mailer, /Content-Type: text\/plain; charset=UTF-8/);
});

test('登录弹窗包含忘记密码入口与找回密码表单', () => {
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  assert.match(app, /data-action="open-forgot"/);
  assert.match(app, /\/api\/auth\/password\/forgot/);
  assert.match(app, /\/api\/auth\/password\/reset/);
  assert.match(app, /id="resetEmail"/);
  assert.match(app, /id="resetCode"/);
  assert.match(app, /id="resetPass"/);
  const api = fs.readFileSync(path.join(ROOT, 'src', 'server', 'auth-api.mjs'), 'utf8');
  assert.match(api, /\/api\/auth\/password\/forgot/);
  assert.match(api, /\/api\/auth\/password\/reset/);
  assert.match(api, /getUserByEmail/);
});
