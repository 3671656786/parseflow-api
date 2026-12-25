#!/usr/bin/env bash
# ParseFlow cURL 示例（零依赖）
# 完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
# 用法：API_KEY=apk_xxx bash examples/curl/parse.sh "分享链接或含链接文本"
set -euo pipefail

BASE="${API_BASE_URL:-https://api.xiaoxiaoqi.xyz}"
BASE="${BASE%/}"
API_KEY="${API_KEY:-YOUR_API_KEY}"
TEXT="${1:-7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/}"
ENDPOINT="${BASE}/api/v1/media/parse"

echo "[ParseFlow] 完整接口地址：POST ${ENDPOINT}"

# 1) POST JSON body（推荐，支持整段中文分享文案）
curl -sS -X POST "$ENDPOINT" \
  -H 'Content-Type: application/json; charset=utf-8' \
  -H "Authorization: Bearer ${API_KEY}" \
  --data-binary "$(printf '{"text":"%s"}' "$TEXT" | sed 's/\\/\\\\/g; s/"/\\"/g')" \
  --max-time 60

echo ""

# 2) GET 传参（适合纯 URL，密钥放请求头）
URL_ONLY="$(printf '%s' "$TEXT" | grep -oE 'https?://[^[:space:]]+' | head -n 1 || true)"
if [ -n "$URL_ONLY" ] && [ "${PARSEFLOW_GET_DEMO:-0}" = "1" ]; then
  echo "[ParseFlow] GET 示例：${ENDPOINT}?url=..."
  curl -sS -G "$ENDPOINT" \
    -H "Authorization: Bearer ${API_KEY}" \
    --data-urlencode "url=${URL_ONLY}" \
    --max-time 60
  echo ""
fi

# 3) 批量任务（如需运行设置 PARSEFLOW_BATCH_DEMO=1）
if [ "${PARSEFLOW_BATCH_DEMO:-0}" = "1" ]; then
  echo "[ParseFlow] 批量接口：POST ${BASE}/api/v1/media/batch"
  curl -sS -X POST "${BASE}/api/v1/media/batch" \
    -H 'Content-Type: application/json; charset=utf-8' \
    -H "Authorization: Bearer ${API_KEY}" \
    -d "{\"items\":[\"${URL_ONLY:-https://www.bilibili.com/video/BV1xx411c7mD}\"]}" \
    --max-time 30
  echo ""
fi
