# 07 · 批量任务、Webhook 与定时监控

## 批量解析
```bash
curl -X POST https://api.xiaoxiaoqi.xyz/api/v1/media/batch \
  -H 'Authorization: Bearer apk_xxx' -H 'Content-Type: application/json' \
  -d '{"items":["https://...","https://..."]}'
# 返回 HTTP 202 + jobId
curl 'https://api.xiaoxiaoqi.xyz/api/v1/media/batch?jobId=<jobId>&format=csv' \
  -H 'Authorization: Bearer apk_xxx'
```

## Webhook 回调
用户中心 → Webhook 管理，添加回调 URL 与事件（`parse.success` / `parse.failed` / `task.changed`）。
请求头包含 `X-ParseFlow-Event`、`X-ParseFlow-Delivery` 与 `X-ParseFlow-Signature`（`sha256=HMAC(key, rawBody)`），可用于验签；失败自动重试一次。

## 定时任务与监控
用户中心 → 定时任务，添加订阅链接与间隔（分钟），结果变化时触发 Webhook 或写入 `data/kakake-notify.json` 供咔咔珂插件拉取推送。

## 热点缓存与并发控制
相同链接默认缓存 5 分钟（可传 `skipCache: true` 跳过），单平台并发上限 3，避免瞬时流量冲击；管理员可查看缓存与并发状态、手动清缓存。
