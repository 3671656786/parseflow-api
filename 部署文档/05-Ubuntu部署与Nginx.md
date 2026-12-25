# 05 · Ubuntu 22.04 部署与 Nginx 反代

## 一键安装
```bash
curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash
```
或 systemd 方式：
```bash
git clone git@github.com:3671656786/parseflow-api.git
cd parseflow-api
sudo bash scripts/install-ubuntu22.sh
```
安装后自动注册系统命令 `apikzt`：`apikzt` 打开菜单，`apikzt status/logs/update` 等。

## Docker Compose
```bash
API_PLATFORM_ADMIN_PASSWORD='你的密码' docker compose up -d --build
```

## Nginx 反向代理
配置样例见 `deploy/nginx-parseflow.conf`，关键请求头：
```nginx
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```
同时在 `.env` 设置可信代理来源：
```env
API_PLATFORM_TRUSTED_PROXIES=127.0.0.1
```
仅 TCP 对端命中可信列表时才采信代理头，真实 IP 写入调用日志并用于限流与 IP 黑名单；未配置时忽略所有代理头，防止伪造。

Linux 解析引擎默认直连，不用假设本机 7897 代理；如需代理设置 `HTTP_PROXY` / `HTTPS_PROXY` / `X_PROXY_URL`。
