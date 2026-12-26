#!/usr/bin/env bash
# ============================================================
# ParseFlow · 析流 — Linux 一键安装脚本（Ubuntu 22.04 优先）
# 用法：
#   curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash
#   sudo bash install.sh [目标目录]
# ============================================================
set -euo pipefail

# 在线更新白名单：仅允许官方仓库与 gh-proxy.com 加速代理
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

# 2. 克隆或更新代码（保留 data/ 与 .env；有本地改动时不覆盖）
PROXY_REPO="https://gh-proxy.com/https://github.com/3671656786/parseflow-api.git"
if [ -d "$TARGET/.git" ]; then
  info "检测到已有仓库，更新代码（保留 data/ 与 .env）..."
  cd "$TARGET"
  git config core.filemode false 2>/dev/null || true
  BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)"
  [ "$BRANCH" = "HEAD" ] && BRANCH="main"
  git fetch origin "$BRANCH" || {
    warn "GitHub 直连失败，尝试 gh-proxy.com 代理加速..."
    git fetch "$PROXY_REPO" "$BRANCH" || fail "git fetch 失败，请检查网络或切换下载源（UPDATE_SOURCE）"
  }
  if [ "${API_PLATFORM_UPDATE_RESET_SCRIPTS:-0}" = "1" ]; then
    BACKUP_SCRIPTS="$TARGET/data/backup/scripts-$(date -u +%Y-%m-%dT%H-%M-%SZ)"
    mkdir -p "$BACKUP_SCRIPTS"
    for f in install.sh onekey.sh scripts/register-cli.sh; do
      if [ -f "$TARGET/$f" ] && ! git -C "$TARGET" diff --quiet -- "$f"; then
        mkdir -p "$BACKUP_SCRIPTS/$(dirname "$f")"
        cp -a "$TARGET/$f" "$BACKUP_SCRIPTS/$f"
        git -C "$TARGET" checkout -- "$f"
        info "已备份并还原本地脚本：$f"
      fi
    done
  fi
  if [ -n "$(git status --porcelain -uno 2>/dev/null)" ]; then
    warn "检测到本地已修改的跟踪文件，已跳过代码覆盖（防止丢失你的修改）。"
    warn "如需更新，请先 git stash 或提交后再执行，或设置 API_PLATFORM_UPDATE_RESET_SCRIPTS=1 仅备份并还原运维脚本；当前继续使用现有代码。"
  elif git merge --ff-only FETCH_HEAD; then
    info "代码已更新"
  else
    warn "无法快进更新（本地分支与远程分叉），已保留当前代码未改动"
  fi
else
  mkdir -p "$TARGET"
  cd "$TARGET"
  BRANCH="main"
  info "克隆仓库..."
  git clone --depth 1 --branch "$BRANCH" "$REPO" . || {
    warn "GitHub 直连失败，尝试 gh-proxy.com 代理加速..."
    git clone --depth 1 --branch "$BRANCH" "$PROXY_REPO" . || fail "克隆失败，请检查网络或代理"
  }
  git config core.filemode false 2>/dev/null || true
fi

# 3. 生成 .env（不覆盖已有）
if [ ! -f "$TARGET/.env" ]; then
  PASSWORD="$(openssl rand -base64 12 | tr -dc 'A-Za-z0-9@#%_' | head -c 16 || true)"
  [ -z "$PASSWORD" ] && PASSWORD="ParseFlow@$(date +%s)"
  cp "$TARGET/.env.example" "$TARGET/.env"
  ADMIN_USER="$(grep -E '^API_PLATFORM_ADMIN_USERNAME=' "$TARGET/.env" | head -1 | cut -d= -f2)"
  ADMIN_USER="${ADMIN_USER:-admin}"
  sed -i "s|^API_PLATFORM_ADMIN_PASSWORD=.*|API_PLATFORM_ADMIN_PASSWORD=${PASSWORD}|" "$TARGET/.env"
  info "已生成 .env，初始管理员：${ADMIN_USER} / ${PASSWORD}"
else
  info "已存在 .env，保留原配置"
fi

# 4. 自动下载依赖（npm install --omit=dev，支持 package.json 声明的后端依赖）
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

# 6. 启动服务（保留 data 与 .env；有进程时询问是否重启；检测到 pm2 直接调用）
if [ "${USE_PM2:-0}" = "1" ] && ! command -v pm2 >/dev/null 2>&1; then
  info "安装 PM2..."
  npm install -g pm2 || warn "PM2 安装失败，回退为内置后台进程启动"
fi

PORT_NUM="$(grep -E '^API_PLATFORM_PORT=' "$TARGET/.env" 2>/dev/null | head -1 | cut -d= -f2)"
PORT_NUM="${PORT_NUM:-8790}"
PORT_BUSY=0
if command -v ss >/dev/null 2>&1; then
  ss -ltn 2>/dev/null | grep -q ":${PORT_NUM} " && PORT_BUSY=1
elif command -v netstat >/dev/null 2>&1; then
  netstat -ltn 2>/dev/null | grep -q ":${PORT_NUM} " && PORT_BUSY=1
elif command -v fuser >/dev/null 2>&1; then
  fuser -n tcp "${PORT_NUM}" >/dev/null 2>&1 && PORT_BUSY=1
elif curl -fsS --max-time 2 "http://127.0.0.1:${PORT_NUM}/health" >/dev/null 2>&1; then
  PORT_BUSY=1
fi

if [ "$PORT_BUSY" = "1" ] || systemctl is-active --quiet parseflow 2>/dev/null || node "$TARGET/scripts/control.js" pm2-status 2>/dev/null | grep -q "online"; then
  info "检测到已有实例在运行（端口 ${PORT_NUM}）"
  REPLY="${API_PLATFORM_RESTART:-}"
  if [ -z "$REPLY" ] && [ -r /dev/tty ] && [ -t 1 ]; then
    read -r -p "  是否重启现有服务？[y/N]: " REPLY < /dev/tty || REPLY=""
  fi
  case "$REPLY" in
    y|Y|yes|YES|1)
      info "重启服务..."
      node "$TARGET/scripts/control.js" restart
      ;;
    *)
      info "保留现有进程，跳过本次启动（如需重启：apikzt restart 或 bash onekey.sh）"
      ;;
  esac
elif command -v pm2 >/dev/null 2>&1; then
  info "检测到 pm2，通过统一启动入口接入（自动清理端口冲突）"
  cd "$TARGET"
  node "$TARGET/scripts/control.js" start-pm2
else
  node "$TARGET/scripts/control.js" start
fi

echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  安装完成！${NC}"
echo -e "${GREEN}============================================================${NC}"
echo "  目录：$TARGET"
echo "  控制台：http://<服务器IP>:8790"
echo "  系统命令：apikzt（菜单 / start / start-pm2 / stop / restart / status / logs / update）"
echo "  菜单：bash $TARGET/onekey.sh"
echo "  日志：$TARGET/logs/parseflow.log（PM2 日志也在 logs/）"
echo "  PM2（可选，推荐服务器）："
echo "    npm install -g pm2 && pm2 start $TARGET/ecosystem.config.cjs && pm2 save && pm2 startup"
echo "    或直接：apikzt start-pm2"
echo ""
