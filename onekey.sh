#!/usr/bin/env bash
# ParseFlow · 析流 — 一键运维菜单（Ubuntu / Linux / macOS 通用）
# 用法：bash onekey.sh  或  ./onekey.sh

cd "$(dirname "$0")" || exit 1

VERSION=$(node -p "require('./package.json').version" 2>/dev/null || echo "unknown")
PORT="${API_PLATFORM_PORT:-}"
if [ -z "$PORT" ] && [ -f .env ]; then
  PORT=$(sed -n 's/^[[:space:]]*API_PLATFORM_PORT[[:space:]]*=[[:space:]]*\([0-9][0-9]*\).*/\1/p' .env | head -1)
fi
PORT="${PORT:-8790}"

if [ -t 1 ] && [ "${NO_COLOR:-}" = "" ]; then
  C_DIM=$'\033[2m'; C_B=$'\033[1m'; C_CYAN=$'\033[36m'; C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'; C_RED=$'\033[31m'; C_GRAY=$'\033[90m'; C_RST=$'\033[0m'
else
  C_DIM=""; C_B=""; C_CYAN=""; C_GREEN=""; C_YELLOW=""; C_RED=""; C_GRAY=""; C_RST=""
fi

service_state() {
  if curl -fsS --max-time 1 "http://127.0.0.1:${PORT}/health" >/dev/null 2>&1; then echo "up"; else echo "down"; fi
}

print_header() {
  local state dot pm2_state
  state=$(service_state)
  pm2_state=$(node scripts/control.js pm2-status 2>/dev/null || true)
  case "$state" in
    up)   dot="${C_GREEN}● 运行中${C_RST}" ;;
    *)    dot="${C_RED}● 已停止${C_RST}" ;;
  esac
  echo ""
  echo "  ${C_CYAN}┌────────────────────────────────────────────────┐${C_RST}"
  echo "    ${C_B}ParseFlow · 析流${C_RST} ${C_DIM}·${C_RST} ${C_B}一键运维${C_RST}"
  echo "    ${C_GRAY}v${VERSION}${C_RST}    ${dot}"
  if [ -n "$pm2_state" ]; then
    echo "    ${C_GREEN}PM2：${pm2_state}${C_RST}"
  else
    echo "    ${C_GRAY}PM2：未托管（安装 pm2 后可用第 10 项接入）${C_RST}"
  fi
  echo "  ${C_CYAN}└────────────────────────────────────────────────┘${C_RST}"
}

item() {
  local n="$1" text="$2" desc="${3:-}"
  if [ -n "$desc" ]; then
    printf "   ${C_YELLOW}%2s${C_RST})  %s  ${C_DIM}— %s${C_RST}\n" "$n" "$text" "$desc"
  else
    printf "   ${C_YELLOW}%2s${C_RST})  %s\n" "$n" "$text"
  fi
}
group() { printf "  ${C_DIM}── %s ──────────────────────────────${C_RST}\n" "$1"; }

while true; do
  clear 2>/dev/null || true
  print_header
  echo ""
  group "服务控制"
  item 1 "启动服务"   "自动检查 / 安装依赖"
  item 2 "停止服务"
  item 3 "重启服务"
  item 4 "查看状态"   "含版本、健康检查与 PM2"
  item 10 "PM2 启动 / 重启" "服务器部署推荐 · 需已安装 pm2"
  echo ""
  group "依赖与数据"
  item 5 "检查 / 安装依赖"
  item 6 "备份数据"   "数据 / .env / config.json"
  item 7 "恢复数据"   "从最近备份"
  echo ""
  group "代码运维"
  item 8 "在线更新"   "支持 GitHub 直链 / API / gh-proxy.com 代理"
  item 9 "查看日志"
  item 11 "下载源白名单测速 / 选择" "auto / github / githubapi / ghproxy"
  echo ""
  group "退出"
  item 0 "退出"
  echo ""
  printf "  ${C_DIM}端口 %s ｜ 控制台 http://127.0.0.1:%s ｜ apikzt 查看命令行用法${C_RST}\n" "$PORT" "$PORT"
  echo ""
  printf "  ${C_CYAN}➜${C_RST} ${C_B}请选择${C_RST} ${C_DIM}[0-11]${C_RST}: "
  read -r choice
  echo ""
  case "$choice" in
    1) node scripts/control.js start ;;
    2) node scripts/control.js stop ;;
    3) node scripts/control.js restart ;;
    4) node scripts/control.js status ;;
    5) node scripts/control.js deps ;;
    6) node scripts/control.js backup ;;
    7) node scripts/control.js restore ;;
    8) node scripts/control.js update ;;
    9) node scripts/control.js logs ;;
    10) node scripts/control.js start-pm2 ;;
    11) node scripts/control.js sources ;;
    0) exit 0 ;;
    *) printf "  ${C_RED}✗ 无效选择${C_RST}：%s（请输入 0-11）\n" "$choice" ;;
  esac
  echo ""
  printf "  ${C_DIM}按回车返回菜单...${C_RST}"
  read -r _
done
