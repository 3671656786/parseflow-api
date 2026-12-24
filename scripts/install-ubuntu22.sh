#!/usr/bin/env bash
# ParseFlow · Ubuntu 22.04 LTS 一键安装脚本
# 用法：sudo bash scripts/install-ubuntu22.sh
set -euo pipefail

APP_DIR="/opt/parseflow-api"
SERVICE_NAME="parseflow"
APP_USER="parseflow"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "请以 root 运行：sudo bash scripts/install-ubuntu22.sh" >&2
  exit 1
fi

echo "[1/6] 检查 Node.js（需要 >= 20）..."
need_node=1
if command -v node >/dev/null 2>&1; then
  node_major="$(node -p 'process.versions.node.split(".")[0]')"
  if [ "$node_major" -ge 20 ]; then
    need_node=0
    echo "      已安装 Node.js $(node -v)"
  fi
fi
if [ "$need_node" -eq 1 ]; then
  echo "      安装 Node.js 22 LTS（NodeSource）..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
  echo "      Node.js $(node -v)"
fi

echo "[2/6] 创建运行用户 ${APP_USER}..."
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  useradd --system --no-create-home --shell /usr/sbin/nologin "$APP_USER"
fi

echo "[3/6] 部署程序到 ${APP_DIR}..."
mkdir -p "$APP_DIR"
# 保留已有 data/ 与 .env，避免升级覆盖业务数据
backup=""
if [ -d "$APP_DIR/data" ]; then
  backup="${APP_DIR}.data.bak.$(date +%s)"
  mv "$APP_DIR/data" "$backup"
fi
cp -a "$SRC_DIR"/. "$APP_DIR"/
rm -rf "$APP_DIR/.git" "$APP_DIR/data"
if [ -n "$backup" ]; then
  mv "$backup" "$APP_DIR/data"
fi
mkdir -p "$APP_DIR/data"

echo "[4/6] 初始化 .env..."
if [ ! -f "$APP_DIR/.env" ]; then
  PASSWORD="$(openssl rand -base64 12 | tr -dc 'A-Za-z0-9@#%_' | head -c 16)"
  cat > "$APP_DIR/.env" <<EOF
API_PLATFORM_HOST=0.0.0.0
API_PLATFORM_PORT=8790
API_PLATFORM_ADMIN_PASSWORD=${PASSWORD}
API_PLATFORM_RATE_LIMIT=60
API_PLATFORM_CORS_ORIGINS=*
# 若前面挂 Nginx 反代，请取消注释并填写 Nginx 来源 IP
# API_PLATFORM_TRUSTED_PROXIES=127.0.0.1
EOF
  echo "      初始管理员密码：admin / ${PASSWORD}"
else
  echo "      已存在 .env，保留原配置"
fi

echo "[5/6] 配置权限与 systemd 服务..."
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
chmod 600 "$APP_DIR/.env"
cp "$APP_DIR/deploy/parseflow.service" "/etc/systemd/system/${SERVICE_NAME}.service"
systemctl daemon-reload
systemctl enable --now "$SERVICE_NAME"

echo "[6/6] 检查运行状态..."
sleep 2
systemctl --no-pager status "$SERVICE_NAME" | head -12 || true

echo ""
echo "✅ ParseFlow 已安装并启动"
echo "   控制台：http://<服务器IP>:8790"
echo "   健康检查：curl http://127.0.0.1:8790/health"
echo "   查看日志：journalctl -u ${SERVICE_NAME} -f"
echo ""
