/**
 * 零依赖 SMTP 邮件发送器（支持 465 隐式 TLS 与 587 STARTTLS，AUTH PLAIN/LOGIN）
 * 配置全部来自 .env / 环境变量，绝不硬编码凭据。
 */
import net from 'node:net';
import tls from 'node:tls';

export function smtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const from = (process.env.SMTP_FROM || user || '').trim();
  const fromName = (process.env.SMTP_FROM_NAME || 'ParseFlow').trim();
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465;
  return { enabled: Boolean(host && user && pass && from), host, port, user, pass, from, fromName, secure };
}

function encodeMime(text) {
  return `=?UTF-8?B?${Buffer.from(String(text || ''), 'utf8').toString('base64')}?=`;
}

class SmtpClient {
  constructor(cfg) {
    this.cfg = cfg;
    this.socket = null;
    this.buffer = '';
    this.waiters = [];
  }
  connect() {
    return new Promise((resolve, reject) => {
      const onReady = () => {
        this.socket.on('data', (chunk) => {
          this.buffer += chunk.toString('utf8');
          let idx;
          while ((idx = this.buffer.indexOf('\r\n')) >= 0) {
            const line = this.buffer.slice(0, idx);
            this.buffer = this.buffer.slice(idx + 2);
            const w = this.waiters.shift();
            if (w) w.resolve(line);
          }
        });
        this.socket.on('error', (e) => {
          while (this.waiters.length) this.waiters.shift().reject(e);
        });
        resolve();
      };
      if (this.cfg.secure) {
        this.socket = tls.connect(this.cfg.port, this.cfg.host, { servername: this.cfg.host }, onReady);
      } else {
        this.socket = net.connect(this.cfg.port, this.cfg.host, onReady);
      }
      this.socket.setTimeout(15000, () => this.socket?.destroy(new Error('SMTP 连接超时')));
    });
  }
  async cmd(command, expect = 250) {
    if (this.waiters.length) throw new Error('SMTP 状态异常');
    const line = await new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.socket.write(command + '\r\n');
    });
    const code = Number(line.slice(0, 3));
    if (code !== expect) throw new Error(`SMTP ${line}`);
    return line;
  }
  async sendMail(to, subject, text) {
    await this.cmd('EHLO parseflow.local', 250);
    if (!this.cfg.secure) {
      try {
        await this.cmd('STARTTLS', 220);
        const plain = this.socket;
        plain.removeAllListeners('data');
        this.socket = tls.connect({ socket: plain, servername: this.cfg.host });
        await new Promise((res, rej) => {
          this.socket.once('secureConnect', res);
          this.socket.once('error', rej);
        });
        this.buffer = '';
        this.waiters = [];
        this.socket.on('data', (chunk) => {
          this.buffer += chunk.toString('utf8');
          let idx;
          while ((idx = this.buffer.indexOf('\r\n')) >= 0) {
            const line = this.buffer.slice(0, idx);
            this.buffer = this.buffer.slice(idx + 2);
            const w = this.waiters.shift();
            if (w) w.resolve(line);
          }
        });
        await this.cmd('EHLO parseflow.local', 250);
      } catch (e) {
        if (!/SMTP|STARTTLS/.test(e.message)) throw e;
      }
    }
    const auth = Buffer.from(`\0${this.cfg.user}\0${this.cfg.pass}`).toString('base64');
    await this.cmd(`AUTH PLAIN ${auth}`, 235);
    await this.cmd(`MAIL FROM:<${this.cfg.from}>`, 250);
    await this.cmd(`RCPT TO:<${to}>`, 250);
    await this.cmd('DATA', 354);
    const body = [
      `From: ${encodeMime(this.cfg.fromName)} <${this.cfg.from}>`,
      `To: ${to}`,
      `Subject: ${encodeMime(subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(text, 'utf8').toString('base64'),
      '.',
    ].join('\r\n');
    await this.cmd(body, 250);
    try { await this.cmd('QUIT', 221); } catch { /* ignore */ }
  }
  close() { this.socket?.destroy(); }
}

export async function sendMail(to, subject, text) {
  const cfg = smtpConfig();
  if (!cfg.enabled) {
    throw Object.assign(new Error('邮件服务未配置：请在 .env 中填写 SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM'), { status: 503 });
  }
  const client = new SmtpClient(cfg);
  try {
    await client.connect();
    await client.sendMail(to, subject, text);
  } finally {
    client.close();
  }
}

export function makeVerifyCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}
