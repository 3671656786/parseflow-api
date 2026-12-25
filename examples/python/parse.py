#!/usr/bin/env python3
"""ParseFlow Python 3 示例（仅标准库，零依赖）

完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
用法：API_KEY=apk_xxx python3 examples/python/parse.py "分享链接或含链接文本"
"""
import json
import os
import sys
import urllib.error
import urllib.request

BASE_URL = os.environ.get("API_BASE_URL", "https://api.xiaoxiaoqi.xyz").rstrip("/")
API_KEY = os.environ.get("API_KEY", "YOUR_API_KEY").strip()
ENDPOINT = BASE_URL + "/api/v1/media/parse"
TEXT = sys.argv[1] if len(sys.argv) > 1 else "7.22 复制打开抖音，看看【示例】https://v.douyin.com/xxxxx/"

if not API_KEY or API_KEY == "YOUR_API_KEY":
    sys.exit("请先设置环境变量 API_KEY=apk_你的密钥（在 ParseFlow 用户中心 → API 密钥创建）")

body = json.dumps({"text": TEXT}, ensure_ascii=False).encode("utf-8")
req = urllib.request.Request(
    ENDPOINT,
    data=body,
    headers={
        "Content-Type": "application/json; charset=utf-8",
        "Authorization": "Bearer " + API_KEY,
    },
    method="POST",
)

HINTS = {
    400: "参数有误或文本超长",
    401: "API Key 无效",
    403: "账号/密钥禁用或积分不足",
    422: "平台未识别或解析失败",
    429: "触发限流，请稍后重试",
    503: "服务暂停",
}

try:
    with urllib.request.urlopen(req, timeout=60) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
        status = resp.status
except urllib.error.HTTPError as e:
    status = e.code
    try:
        payload = json.loads(e.read().decode("utf-8"))
    except Exception:
        payload = {}
except Exception as e:
    sys.exit(f"请求失败：{e}")

if status < 200 or status >= 300:
    hint = HINTS.get(status, "请查看 message")
    sys.exit(
        f"解析失败 HTTP {status} / code {payload.get('code', '?')}："
        f"{payload.get('message') or hint}（requestId={payload.get('requestId', '-')}）"
    )

data = payload.get("data") or {}
meta = payload.get("meta") or {}
print(f"完整接口地址：POST {ENDPOINT}")
print("平台：", data.get("platformName") or data.get("platform"))
print("标题：", data.get("title") or "（无标题）")
print("作者：", data.get("author") or "—")
print("视频：", data.get("videoUrl") or "—")
size = data.get("videoSizeMb")
print("视频大小：", f"{size} MB" if size is not None else "未知")
print("图集：", len(data.get("images") or []), "张")
print("下载请求头：", json.dumps(data.get("downloadHeaders") or {}, ensure_ascii=False))
print("本次消耗积分：", meta.get("creditsCost", 0))
print("账号剩余积分：", meta.get("creditsRemaining", "—"))
print("耗时：", meta.get("elapsedMs", 0), "ms")
print("Request-ID：", payload.get("requestId", "-"))
print("提示：部分平台 CDN 有防盗链校验，请按 downloadHeaders 在客户端下载，或运行 examples/nodejs/local-player-proxy.mjs。")
