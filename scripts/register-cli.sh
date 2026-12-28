#!/usr/bin/env bash
# ============================================================
# scripts/register-cli.sh
# 将 ParseFlow 注册为 Linux 系统命令 apikzt：
#   apikzt                  打开一键运维菜单
#   apikzt start|stop|restart|status|version|deps|backup|backup-status|backup-test|restore|logs|update
# 用法：sudo bash scripts/register-cli.sh [项目目录]
# ============================================================
set -euo pipefail

PROJECT_DIR="${1:-$(cd "$(dirname "$0")/.." && pwd)}"
BIN="/usr/local/bin/apikzt"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; NC='\033[0m'
info(){ echo -e "${GREEN}[OK]${NC} $*"; }
warn(){ echo -e "${YELLOW}[WARN]${NC} $*"; }
fail(){ echo -e "${RED}[FAIL]${NC} $*"; exit 1; }

[ -f "$PROJECT_DIR/src/main.mjs" ] || fail "不是有效的 ParseFlow 项目目录：$PROJECT_DIR"
[ "$(id -u)" -eq 0 ] || fail "需要 root 权限：sudo bash scripts/register-cli.sh $PROJECT_DIR"
command -v node >/dev/null 2>&1 || fail "未找到 node，请先安装 Node.js 20+"

cat > "$BIN" <<EOF
#!/usr/bin/env bash
# ParseFlow CLI（由 register-cli.sh 自动生成）
DIR="$PROJECT_DIR"
if [ ! -d "\$DIR" ]; then
    echo "项目目录不存在：\$DIR（可用 sudo bash \$DIR/scripts/register-cli.sh 重新注册）" >&2
    exit 1
fi
cd "\$DIR" || exit 1
cmd="\${1:-menu}"
shift || true
case "\$cmd" in
    menu)        exec bash "\$DIR/onekey.sh" ;;
    start|start-pm2|pm2|stop|restart|status|pm2-status|version|deps|backup|backup-status|backup-test|restore|logs|update|sources)
                 exec node "\$DIR/scripts/control.js" "\$cmd" "\$@" ;;
    help|-h|--help)
        cat <<'USAGE'
ParseFlow · 析流 CLI

  apikzt                  打开一键运维菜单
  apikzt start            启动服务（自动检查依赖）
  apikzt start-pm2        用 PM2 启动 / 接入守护（需已安装 pm2）
  apikzt stop             停止服务
  apikzt restart          重启服务
  apikzt status           查看状态与健康检查
  apikzt version          查看版本
  apikzt deps             检查 / 安装依赖
  apikzt backup           立即备份数据并同步远端（含密钥）
  apikzt backup-status    查看自动备份计划、保留份数与上次结果
  apikzt backup-test      测试远端连接与写入
  apikzt restore [目录名]  从最近备份恢复
  apikzt logs             查看运行日志
  apikzt update           在线更新（保留数据并重启；脚本差异可加 --reset-scripts）

项目目录: \$DIR
USAGE
        ;;
    *) echo "未知命令: \$cmd（用 apikzt help 查看用法）" >&2; exit 1 ;;
esac
EOF

chmod +x "$BIN"
chmod +x "$PROJECT_DIR/onekey.sh" "$PROJECT_DIR/install.sh" "$PROJECT_DIR/scripts/register-cli.sh" 2>/dev/null || true
info "已注册系统命令：$BIN"
info "项目目录：$PROJECT_DIR"
echo ""
echo "  现在可在任意目录直接使用："
echo "    apikzt            # 打开菜单"
echo "    apikzt status     # 查看状态"
echo "    apikzt start      # 启动服务"
echo "    apikzt help       # 查看全部命令"
echo ""
command -v apikzt >/dev/null 2>&1 && info "apikzt 已在 PATH 中 ✓" || warn "请确认 /usr/local/bin 在 PATH 中"
