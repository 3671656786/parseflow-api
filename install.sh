#!/usr/bin/env bash
# ============================================================
# ParseFlow · 析流 — Linux 一键安装脚本（Ubuntu 22.04 优先）
# 用法：
#   curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash
#   sudo bash install.sh [目标目录]
# ============================================================
set -euo pipefail

REPO="https://github.com/3671656786/parseflow-api.git"
TARGET="${1:-/opt/parseflow-api}"
CLI="/usr/local/bin/apikzt"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'
info(){ echo -e "${GREEN}[INFO]${NC} $*"; }
warn(){ echo -e "${YELLOW}[WARN]${NC} $*"; }
fail(){ echo -e "${RED}[FAIL]${NC} $*"; exit 1; }

echo ""
echo -e "${CYAN}============================================================${NC}"
echo -e "${CYAN}  ParseFlow · 析流 — 一键安装（自动下载依赖 + 启动）${NC}"
echo -e "${CYAN}============================================================${NC}"
echo ""
info "目标目录：$TARGET"

# 1. 依赖检查与自动安装
if ! command -v git >/dev/null 2>&1; then
  info "安装 git..."
  apt-get update -qq && apt-get install -y -qq git curl ca-certificates
fi
if ! command -v curl >/dev/null 2>&1; then
  apt-get install -y -qq curl
fi

NEED_NODE=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$NODE_MAJOR" -lt 20 ]; then NEED_NODE=1; fi
else
  NEED_NODE=1
fi
if [ "$NEED_NODE" -eq 1 ]; then
  info "安装 Node.js 22 LTS（NodeSource）..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y -qq nodejs
fi
info "Node.js $(node -v) / npm $(npm -v)"

# 2. 克隆或更新代码（保留 data/ 与 .env）
if [ -d "$TARGET/.git" ]; then
  info "检测到已有仓库，更新代码（保留 data/ 与 .env）..."
  cd "$TARGET"
  git fetch origin main || fail "git fetch 失败，请检查网络"
  git reset --hard origin/main
else
  mkdir -p "$TARGET"
  cd "$TARGET"
  info "克隆仓库..."
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    git clone --depth 1 --branch main "https://${GITHUB_TOKEN}@github.com/3671656786/parseflow-api.git" . || fail "克隆失败（私有仓库请设置 GITHUB_TOKEN）"
  else
    git clone --depth 1 --branch main "$REPO" . || fail "克隆失败，请检查网络或代理"
  fi
fi

# 3. 生成 .env（不覆盖已有）
if [ ! -f "$TARGET/.env" ]; then
  PASSWORD="$(openssl rand -base64 12 | tr -dc 'A-Za-z0-9@#%_' | head -c 16 || true)"
  [ -z "$PASSWORD" ] && PASSWORD="ParseFlow@$(date +%s)"
  cp "$TARGET/.env.example" "$TARGET/.env"
  sed -i "s|^API_PLATFORM_ADMIN_PASSWORD=.*|API_PLATFORM_ADMIN_PASSWORD=${PASSWORD}|" "$TARGET/.env"
  info "已生成 .env，初始管理员：admin / ${PASSWORD}"
else
  info "已存在 .env，保留原配置"
fi

# 4. 自动下载依赖（运行时零依赖，仍执行 npm install 便于后续扩展）
info "检查 / 安装依赖..."
cd "$TARGET"
if ! npm install --omit=dev --silent; then
  warn "默认源失败，尝试国内镜像..."
  npm install --omit=dev --registry=https://registry.npmmirror.com --silent || fail "依赖安装失败"
fi
info "依赖就绪"

# 5. 注册系统命令 apikzt
if [ "$(id -u)" -eq 0 ] && [ -f "$TARGET/scripts/register-cli.sh" ]; then
  bash "$TARGET/scripts/register-cli.sh" "$TARGET" || warn "系统命令注册失败，可稍后手动执行"
fi

# 6. 启动服务（若已由 systemd 托管则提示）
if systemctl is-active --quiet parseflow 2>/dev/null; then
  info "检测到 parseflow.service 已在运行，直接通过 systemd 管理"
else
  node scripts/control.js start
fi

echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  安装完成！${NC}"
echo -e "${GREEN}============================================================${NC}"
echo "  目录：$TARGET"
echo "  控制台：http://<服务器IP>:8790"
echo "  系统命令：apikzt（菜单 / start / stop / restart / status / logs / update）"
echo "  菜单：bash $TARGET/onekey.sh"
echo "  日志：$TARGET/data/parseflow.log"
echo ""
