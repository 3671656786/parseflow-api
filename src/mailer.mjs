/**
 * 零依赖 SMTP 邮件发送器（兼容 QQ / 163 / 126 / Gmail / Outlook / 阿里云 / 腾讯企业邮等）
 * - 465 隐式 TLS；587 / 25 STARTTLS（支持 SMTP_REQUIRE_TLS=true 强制）
 * - AUTH PLAIN 与 AUTH LOGIN 自动协商（可用 SMTP_AUTH_METHOD=plain|login 强制）
 * - 正确处理多行 EHLO 响应与服务器问候语
 * 配置全部来自 .env / 环境变量，绝不硬编码凭据。
 */
import net from 'node:net';
import tls from 'node:tls';

export function smtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const portRaw = process.env.SMTP_PORT;
  const port = Number(portRaw || 465);
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const from = (process.env.SMTP_FROM || user || '').trim();
  const fromName = (process.env.SMTP_FROM_NAME || 'ParseFlow').trim();
  const secureRaw = process.env.SMTP_SECURE;
  const secure = secureRaw !== undefined && secureRaw !== ''
    ? String(secureRaw).toLowerCase() === 'true'
    : port === 465;
  return {
    enabled: Boolean(host && user && pass && from),
    host,
    port,
    user,
    pass,
    from,
    fromName,
    secure,
    servername: (process.env.SMTP_TLS_SERVERNAME || host).trim(),
    rejectUnauthorized: String(process.env.SMTP_TLS_REJECT_UNAUTHORIZED ?? 'true').toLowerCase() !== 'false',
    authMethod: (process.env.SMTP_AUTH_METHOD || '').trim().toLowerCase(),
    heloName: (process.env.SMTP_HELO_NAME || 'parseflow.local').trim(),
    requireTls: String(process.env.SMTP_REQUIRE_TLS || '').toLowerCase() === 'true',
    timeoutMs: Math.max(3000, Number(process.env.SMTP_TIMEOUT_MS) || 20000),
  };
}

function encodeMime(text) {
  return `=?UTF-8?B?${Buffer.from(String(text || ''), 'utf8').toString('base64')}?=`;
}

class SmtpClient {
  constructor(cfg) {
    this.cfg = cfg;
    this.socket = null;
    this.buffer = '';
    this.queue = [];
    this.waiters = [];
    this.error = null;
    this.authMethods = [];
    this.capabilities = '';
    this.closedByUs = false;
  }

  _attach(socket) {
    this.socket = socket;
    this.buffer = '';
    this.queue = [];
    this.waiters = [];
    this.error = null;
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('error', (e) => this._onError(e));
    socket.on('close', () => { if (!this.closedByUs) this._onError(new Error('SMTP 连接被服务器关闭')); });
    socket.setTimeout(this.cfg.timeoutMs, () => {
      this._onError(new Error(`SMTP 连接超时（${this.cfg.timeoutMs}ms）`));
      try { socket.destroy(); } catch { /* ignore */ }
    });
  }

  _onData(chunk) {
    this.buffer += chunk.toString('utf8');
    let idx;
    while ((idx = this.buffer.indexOf('\r\n')) >= 0) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      const w = this.waiters.shift();
      if (w) w.resolve(line);
      else this.queue.push(line);
    }
  }

  _onError(err) {
    if (!this.error) this.error = err;
    while (this.waiters.length) this.waiters.shift().reject(this.error);
  }

  _nextLine() {
    if (this.queue.length) return Promise.resolve(this.queue.shift());
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }));
  }

  /** 读取完整 SMTP 响应（支持 250-xxx 多行） */
  async readResponse() {
    const lines = [];
    for (;;) {
      const line = await this._nextLine();
      lines.push(line);
      if (lines.length > 200) throw new Error('SMTP 响应异常（行数过多）');
      if (!/^\d{3}-/.test(line)) break;
    }
    const last = lines[lines.length - 1];
    const code = Number(String(last || '').slice(0, 3));
    if (!Number.isFinite(code)) throw new Error(`SMTP 响应格式错误：${last}`);
    return { code, lines, raw: lines.join('\n') };
  }

  async cmd(command, expect = 250) {
    if (this.error) throw this.error;
    this.socket.write(command + '\r\n');
    const resp = await this.readResponse();
    if (resp.code !== expect) {
      throw Object.assign(new Error(`SMTP ${resp.code}: ${resp.lines.join(' ')}`), { smtpCode: resp.code, response: resp.raw });
    }
    return resp;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const onErr = (e) => reject(e);
      if (this.cfg.secure) {
        const s = tls.connect({
          port: this.cfg.port,
          host: this.cfg.host,
          servername: this.cfg.servername,
          rejectUnauthorized: this.cfg.rejectUnauthorized,
        }, () => { this._attach(s); resolve(); });
        s.once('error', onErr);
      } else {
        const s = net.connect({ port: this.cfg.port, host: this.cfg.host }, () => { this._attach(s); resolve(); });
        s.once('error', onErr);
      }
    });
    // 读取服务器问候语（220）
    const greeting = await this.readResponse();
    if (greeting.code !== 220) throw new Error(`SMTP 连接被拒绝：${greeting.lines.join(' ')}`);
    await this.hello();
    if (!this.cfg.secure && this.capabilities) {
      const hasStartTls = /^STARTTLS$/im.test(this.capabilities);
      if (hasStartTls) {
        await this.cmd('STARTTLS', 220);
        await this.startTls();
        await this.hello();
      } else if (this.cfg.requireTls) {
        throw new Error('服务器不支持 STARTTLS，已按 SMTP_REQUIRE_TLS=true 中止（可改用 465 端口）');
      }
    }
  }

  async startTls() {
    const plain = this.socket;
    plain.removeAllListeners('data');
    plain.removeAllListeners('error');
    plain.removeAllListeners('close');
    this.buffer = '';
    this.queue = [];
    this.waiters = [];
    const secureSocket = tls.connect({
      socket: plain,
      servername: this.cfg.servername,
      rejectUnauthorized: this.cfg.rejectUnauthorized,
    });
    await new Promise((resolve, reject) => {
      secureSocket.once('secureConnect', resolve);
      secureSocket.once('error', reject);
    });
    this._attach(secureSocket);
  }

  async hello() {
    const resp = await this.cmd(`EHLO ${this.cfg.heloName}`, 250);
    const caps = resp.lines.map((l) => l.slice(4).trim()).filter(Boolean);
    this.capabilities = caps.join('\n');
    const authLine = caps.find((l) => /^AUTH[\s=]/i.test(l));
    if (authLine) {
      const methods = authLine.replace(/^AUTH[\s=]*/i, '').toUpperCase().split(/\s+/).filter(Boolean);
      if (methods.length) this.authMethods = methods;
    }
  }

  async authPlain() {
    const token = Buffer.from(`\0${this.cfg.user}\0${this.cfg.pass}`).toString('base64');
    await this.cmd(`AUTH PLAIN ${token}`, 235);
  }

  async authLogin() {
    await this.cmd('AUTH LOGIN', 334);
    await this.cmd(Buffer.from(this.cfg.user, 'utf8').toString('base64'), 334);
    await this.cmd(Buffer.from(this.cfg.pass, 'utf8').toString('base64'), 235);
  }

  async auth() {
    const prefer = this.cfg.authMethod;
    const methods = this.authMethods;
    let order;
    if (prefer === 'plain' || prefer === 'login') order = [prefer];
    else if (methods.length) {
      order = [];
      if (methods.includes('PLAIN')) order.push('plain');
      if (methods.includes('LOGIN')) order.push('login');
      if (!order.length) order = ['plain', 'login'];
    } else order = ['plain', 'login'];

    let lastErr = null;
    for (let i = 0; i < order.length; i++) {
      const method = order[i];
      try {
        if (method === 'login') await this.authLogin();
        else await this.authPlain();
        return;
      } catch (e) {
        lastErr = e;
        // 服务器直接断开或已报错时换下一个机制；同一连接通常允许重试
        if (this.socket?.destroyed) break;
      }
    }
    const hint = lastErr && (/535|AUTH|auth|认证/i.test(`${lastErr.message || ''}`))
      ? '（提示：QQ / 163 / 126 等邮箱请填写「授权码」而非登录密码；Gmail / Outlook 需开启 SMTP 并使用应用专用密码）'
      : '';
    throw new Error(`${lastErr?.message || 'SMTP 认证失败'}${hint}`);
  }

  async sendMail(to, subject, text, { html = '', attachments = [] } = {}) {
    const fromHeader = this.cfg.from.includes('<') ? this.cfg.from : `${encodeMime(this.cfg.fromName)} <${this.cfg.from}>`;
    const b64 = (s) => (Buffer.isBuffer(s) ? s : Buffer.from(String(s || ''), 'utf8')).toString('base64').replace(/(.{76})/g, '$1\r\n');
    const domain = String(this.cfg.from).split('@')[1] || 'parseflow.local';
    const baseHeaders = [
      `Date: ${new Date().toUTCString()}`,
      `From: ${fromHeader}`,
      `To: <${to}>`,
      `Subject: ${encodeMime(subject)}`,
      `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@${domain}>`,
      'MIME-Version: 1.0',
      'X-Mailer: ParseFlow Mailer',
    ];
    let headers;
    let body;
    const altBoundary = `----=_PF_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
    const attachmentText = (altBoundary, htmlText) => (htmlText
      ? [
          `--${altBoundary}`,
          'Content-Type: text/plain; charset=UTF-8',
          'Content-Transfer-Encoding: base64',
          '',
          b64(text),
          `--${altBoundary}`,
          'Content-Type: text/html; charset=UTF-8',
          'Content-Transfer-Encoding: base64',
          '',
          b64(htmlText),
          `--${altBoundary}--`,
        ].join('\r\n')
      : ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(text)].join('\r\n'));
    const atts = Array.isArray(attachments) ? attachments.filter((a) => a && a.filename && a.content !== undefined) : [];
    if (atts.length) {
      const mixedBoundary = `----=_PF_MIX_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
      headers = [...baseHeaders, `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`, ''];
      const parts = [];
      parts.push(`--${mixedBoundary}`);
      if (html) {
        parts.push(`Content-Type: multipart/alternative; boundary="${altBoundary}"`, '', attachmentText(altBoundary, html), '');
      } else {
        parts.push(attachmentText(altBoundary, ''), '');
      }
      for (const a of atts) {
        const fn = String(a.filename).replace(/[\r\n"\\]/g, '_').slice(0, 120) || 'attachment.bin';
        parts.push(`--${mixedBoundary}`);
        parts.push(`Content-Type: ${a.contentType || 'application/octet-stream'}; name="${fn}"`);
        parts.push(`Content-Disposition: attachment; filename="${fn}"`);
        parts.push('Content-Transfer-Encoding: base64', '', b64(a.content), '');
      }
      parts.push(`--${mixedBoundary}--`);
      body = parts.join('\r\n');
    } else if (html) {
      // 同时提供纯文本与 HTML，邮件客户端优先显示美化后的 HTML
      headers = [...baseHeaders, `Content-Type: multipart/alternative; boundary="${altBoundary}"`, ''];
      body = [
        `--${altBoundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        b64(text),
        `--${altBoundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        b64(html),
        `--${altBoundary}--`,
      ].join('\r\n');
    } else {
      headers = [...baseHeaders, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', ''];
      body = b64(text);
    }
    const mail = headers.join('\r\n') + '\r\n' + body + '\r\n.';
    await this.cmd('MAIL FROM:<' + this.cfg.from + '>', 250);
    // 兼容部分服务器 RCPT 返回 251
    this.socket.write(`RCPT TO:<${to}>\r\n`);
    const rcpt = await this.readResponse();
    if (rcpt.code !== 250 && rcpt.code !== 251) throw new Error(`SMTP 收件人被拒绝：${rcpt.lines.join(' ')}`);
    await this.cmd('DATA', 354);
    this.socket.write(mail + '\r\n');
    const done = await this.readResponse();
    if (done.code !== 250) throw new Error(`SMTP 投递失败：${done.lines.join(' ')}`);
    try { await this.cmd('QUIT', 221); } catch { /* ignore */ }
    this.closedByUs = true;
  }

  close() {
    this.closedByUs = true;
    try { this.socket?.destroy(); } catch { /* ignore */ }
  }
}

export async function sendMail(to, subject, text, options = {}) {
  const cfg = smtpConfig();
  if (!cfg.enabled) {
    throw Object.assign(new Error('邮件服务未配置：请在 .env 中填写 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM'), { status: 503 });
  }
  const recipient = String(to || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) throw new Error('收件邮箱格式不正确');
  const client = new SmtpClient(cfg);
  try {
    await client.connect();
    await client.auth();
    await client.sendMail(recipient, subject, text, options);
  } finally {
    client.close();
  }
}

export function makeVerifyCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
