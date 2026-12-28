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
用户中心 → 定时任务，添加订阅链接与间隔（分钟），结果变化时触发 Webhook 或写入 `data/kakake-notify.json` 供咔咔珂插件拉取推送；执行失败自动重试最多 3 次，任务行可展开查看最近 50 条执行日志。

## 热点缓存与并发控制
相同链接默认缓存 5 分钟（可传 `skipCache: true` 跳过），单平台并发上限 3，避免瞬时流量冲击；命中缓存按实时价 5% 扣费。管理员可查看缓存与并发状态、手动清缓存。

## 全站日志与非法路径记录
全站调用日志最多保留 2000+ 条（每文件 200 条分片存储于 `data/logs.000.json` 等，超出整文件自动删除），普通用户个人日志保留 200 条。404 非法路径探测会被标记并记录到「管理后台 → 概览 → 非法路径访问记录」，可一键拉黑来源 IP。
