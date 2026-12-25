import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { sendMail, smtpConfig } from '../src/mailer.mjs';

function startMockSmtp({ advertise }) {
  const mails = [];
  const rawLines = [];
  const server = net.createServer((socket) => {
    socket.write('220 mock.example ESMTP ready\r\n');
    let buf = '';
    let inData = false;
    let dataBuf = '';
    let loginStep = 0;
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        rawLines.push(line);
        if (inData) {
          if (line === '.') { inData = false; mails.push(dataBuf); dataBuf = ''; socket.write('250 queued\r\n'); }
          else dataBuf += line + '\r\n';
          continue;
        }
        if (loginStep === 1) { loginStep = 2; socket.write('334 UGFzc3dvcmQ6\r\n'); continue; }
        if (loginStep === 2) { loginStep = 0; socket.write('235 authenticated\r\n'); continue; }
        const cmd = line.toUpperCase();
        if (cmd.startsWith('EHLO')) socket.write(`250-mock.example\r\n250-SIZE 10485760\r\n250 AUTH ${advertise}\r\n`);
        else if (cmd.startsWith('AUTH LOGIN')) { loginStep = 1; socket.write('334 VXNlcm5hbWU6\r\n'); }
        else if (cmd.startsWith('AUTH PLAIN')) {
          if (advertise.includes('PLAIN')) socket.write('235 authenticated\r\n');
          else socket.write('504 unsupported\r\n');
        }
        else if (cmd.startsWith('MAIL FROM') || cmd.startsWith('RCPT TO')) socket.write('250 ok\r\n');
        else if (cmd === 'DATA') { inData = true; socket.write('354 end with .\r\n'); }
        else if (cmd === 'QUIT') { socket.write('221 bye\r\n'); socket.end(); }
        else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => {});
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, mails, rawLines })));
}

function decodeBody(raw) {
  const blank = raw.indexOf('\r\n\r\n');
  const body = (blank >= 0 ? raw.slice(blank + 4) : raw).replace(/\r\n/g, '');
  return Buffer.from(body, 'base64').toString('utf8');
}

function setEnv(port, extra = {}) {
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(port),
    SMTP_SECURE: 'false',
    SMTP_USER: 'mailer@test.com',
    SMTP_PASS: 'secret-pass',
    SMTP_FROM: 'mailer@test.com',
    SMTP_FROM_NAME: 'ParseFlow Test',
    SMTP_AUTH_METHOD: '',
    SMTP_REQUIRE_TLS: '',
    ...extra,
  });
}

test('SMTP 端口默认加密策略与配置解析', () => {
  delete process.env.SMTP_SECURE;
  delete process.env.SMTP_PORT;
  process.env.SMTP_HOST = 'smtp.qq.com';
  process.env.SMTP_USER = 'u';
  process.env.SMTP_PASS = 'p';
  process.env.SMTP_FROM = 'u@qq.com';
  assert.equal(smtpConfig().port, 465);
  assert.equal(smtpConfig().secure, true);

  process.env.SMTP_PORT = '587';
  assert.equal(smtpConfig().secure, false);
  process.env.SMTP_PORT = '465';
  process.env.SMTP_SECURE = 'false';
  assert.equal(smtpConfig().secure, false);
  delete process.env.SMTP_SECURE;
});

test('SMTP 多行 EHLO + 仅支持 AUTH LOGIN 的邮箱可正常发信', async () => {
  const mock = await startMockSmtp({ advertise: 'LOGIN' });
  try {
    setEnv(mock.port);
    await sendMail('user@example.com', '验证码测试', '您的验证码是：654321');
    assert.equal(mock.mails.length, 1);
    const text = decodeBody(mock.mails[0]);
    assert.match(text, /654321/);
    assert.ok(mock.rawLines.some((l) => /^AUTH LOGIN$/i.test(l)), '应使用 AUTH LOGIN');
    assert.ok(mock.rawLines.some((l) => /^MAIL FROM:<mailer@test\.com>$/i.test(l)));
    assert.ok(mock.rawLines.some((l) => /^RCPT TO:<user@example\.com>$/i.test(l)));
  } finally {
    mock.server.close();
  }
});

test('SMTP 广告 AUTH PLAIN 时优先 PLAIN，并支持强制 LOGIN', async () => {
  const mock = await startMockSmtp({ advertise: 'PLAIN LOGIN' });
  try {
    setEnv(mock.port);
    await sendMail('a@example.com', 'Hi', 'hello plaIN');
    assert.ok(mock.rawLines.some((l) => /^AUTH PLAIN /i.test(l)));

    // 强制 LOGIN
    const rawCount = mock.rawLines.length;
    setEnv(mock.port, { SMTP_AUTH_METHOD: 'login' });
    await sendMail('b@example.com', 'Hi', 'hello login');
    assert.ok(mock.rawLines.slice(rawCount).some((l) => /^AUTH LOGIN$/i.test(l)));
  } finally {
    mock.server.close();
  }
});

test('SMTP 认证失败给出授权码提示', async () => {
  const server = net.createServer((socket) => {
    socket.write('220 mock\r\n');
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx;
      while ((idx = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        if (/^EHLO/i.test(line)) socket.write('250-mock\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^AUTH/i.test(line)) socket.write('535 authentication failed\r\n');
        else socket.write('250 ok\r\n');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    setEnv(server.address().port);
    await assert.rejects(() => sendMail('x@example.com', 'S', 'B'), /授权码|应用专用密码/);
  } finally {
    server.close();
  }
});
