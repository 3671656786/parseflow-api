// ecosystem.config.cjs — ParseFlow PM2 配置（Windows / Linux 同一份）
//
// 用法：
//   pm2 start ecosystem.config.cjs
//   pm2 restart parseflow-api
//   pm2 logs parseflow-api
//   pm2 stop parseflow-api
//   pm2 save            # 保存进程列表（配合 pm2 startup 实现开机自启）
//
// 日志目录：默认项目内 logs/；可用环境变量 PM2_LOG_DIR 覆盖（也可写入 .env）：
//   PM2_LOG_DIR=/www/wwwlogs/parseflow pm2 start ecosystem.config.cjs
//
// 说明：项目 package.json 为 "type": "module"，因此 PM2 配置使用 .cjs 后缀（CommonJS），
//       避免 Node 把本文件当 ESM 解析导致 module.exports 报错。

const path = require('path');
const fs = require('fs');

// 读取 .env 里的 PM2_LOG_DIR（不依赖 dotenv，安装依赖前也可用）
(function loadLogDirFromEnvFile() {
  if (process.env.PM2_LOG_DIR) return;
  try {
    const raw = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*PM2_LOG_DIR\s*=\s*(.*)\s*$/);
      if (m) {
        const v = m[1].trim().replace(/^["']|["']$/g, '');
        if (v) process.env.PM2_LOG_DIR = v;
        break;
      }
    }
  } catch (e) { /* 没有 .env 就忽略 */ }
})();

const LOG_DIR = process.env.PM2_LOG_DIR
  ? path.resolve(process.env.PM2_LOG_DIR)
  : path.join(__dirname, 'logs');
try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch (e) { /* 权限不足时交给 pm2 处理 */ }

module.exports = {
  apps: [
    {
      name: 'parseflow-api',
      script: path.join(__dirname, 'src', 'main.mjs'),
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      min_uptime: '10s',
      max_restarts: 10,
      max_memory_restart: '512M',
      restart_delay: 2000,
      listen_timeout: 8000,
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        TZ: 'Asia/Shanghai',
      },
      error_file: path.join(LOG_DIR, 'pm2-error.log'),
      out_file: path.join(LOG_DIR, 'pm2-out.log'),
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    },
  ],
};
