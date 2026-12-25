# 09 · 咔咔珂（kakake）插件开发提示词

> 把下面「提示词正文」整段复制到另一个对话，即可让该对话独立开发 / 迭代 ParseFlow 的咔咔珂插件。

---

## 提示词正文（可直接复制）

```text
你是一名资深的 Node.js / 咔咔珂（kakake）插件开发工程师。请为 ParseFlow · 析流 API 平台开发（或升级）一个咔咔珂插件：kakake-plugin-parseflow。

【一、任务目标】
1. 在群聊 / 私聊中通过指令「解析 <链接或含链接文本>」「视频解析 <链接>」「parse <链接>」调用 ParseFlow 解析接口，并回复结构化结果（平台、标题、作者、简介、封面、视频/音频/图集直链）。
2. 插件必须遵循咔咔珂插件规范，纯 ESM JavaScript（.mjs），零第三方依赖，宿主 Node.js ≥ 20，可直接将整个插件目录拷入 kakake 的 plugins/ 加载使用，无需构建。
3. 支持在咔咔珂控制台可视化配置（配置保存后即时生效、无需重载插件），同时兼容环境变量与手动编辑 config.json。
4. 支持导出 parse(text, options) 供其它咔咔珂插件通过 ctx.getPluginExports('kakake-plugin-parseflow') 复用。

【二、请先阅读的项目上下文】
项目根目录：E:/API/parseflow-api
- 完整可用参考插件（QQ 官方机器人 API v2，GF- 前缀）：integrations/kakake-plugin/GF-plugin-parseflow/
  - index.mjs（插件入口与全部钩子：plugin_init / plugin_onmessage / plugin_config_schema / parse 等）
  - plugin.json（name / displayName / author / version / entry / description）
  - package.json
  - 插件文档.md（安装、配置表、全部指令、按群作用域、自动解析、视频分片上传、素材复用、FAQ）
  - 注意：GF-plugin-parseflow 面向 QQ 官方机器人（event.content / group_openid / ctx.actions.call('/v2/...')）；本提示词目标 kakake-plugin-parseflow 面向 OneBot/NapCat（event.message / group_id / send_group_msg），请勿直接混用事件模型，但可复用其配置、指令与交互设计。
- 咔咔珂适配说明：使用教程/06-咔咔珂插件.md
- 接口与计费说明：使用教程/02-API对接与多语言示例.md、使用教程/07-批量Webhook与监控.md
- 服务端入口：src/main.mjs、src/server/open-api.mjs、src/registry/media-parse.mjs

【三、ParseFlow API 约定（必须严格遵守）】
- 完整调用地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse（亦支持 GET；域名 https://api.xiaoxiaoqi.xyz + 路径 /api/v1/media/parse，自部署时替换域名部分）。
- 鉴权（三选一，推荐 Bearer）：
  Authorization: Bearer <API_KEY>
  或 X-API-Key: <API_KEY>
  或 ?key=<API_KEY>
- 请求体（JSON）：{ "text": "链接或含链接文本" }；兼容字段 url / link；可选 skipCache: true。
  支持整段中文分享文案（自动提取 URL），文本上限 4096 字符。
- 统一响应信封：{ code, message, requestId, data, meta }；没有 ok 字段！成功与否以 HTTP 状态码为准（200-299 成功）。
- HTTP 状态码：200 成功；400 参数错误；401 Key 缺失/无效；403 账号或密钥禁用/积分不足/IP 白名单；404 接口不存在；405 方法不允许；422 平台未识别或解析失败；429 三级限流（Key/账号/全局）；500 内部错误；503 服务暂停。
- 响应头含 X-RateLimit-Limit / X-RateLimit-Remaining / X-Request-Id；出错时 meta.creditsCost = 0，成功时 meta.creditsCost 为本次扣除积分。
- data 主要字段：source、platform、platformName、type、title、description、author、cover、videoUrl、videoList、images、audioUrl、stats、tags、duration、publishTime、downloadHeaders、subtitles、liveItems、cached。
- 计费：仅成功解析扣积分；平台可单独定价（可在 /api/auth/public 的 platformCosts / apiCosts 查看实时价格）。请使用普通用户密钥，使消耗计入对应账号。
- 直链防盗链：部分平台 CDN 校验 Referer/UA；按 data.downloadHeaders 提示客户端，浏览器裸链 403 属正常现象，不要误判为解析失败。

【四、咔咔珂插件契约（参考现有 index.mjs）】
- plugin.json：{ "name": "kakake-plugin-parseflow", "displayName": "ParseFlow 视频解析", "author": "ParseFlow", "version": "1.0.0", "entry": "index.mjs", "description": "..." }
  文件夹名必须与 name 一致（插件 ID = 文件夹名）。
- 必须导出：
  - plugin_init(ctx)：读取配置并记录加载日志（不要打印 apiKey 明文）
  - plugin_onmessage(ctx, event)：处理消息；event.message 可能是字符串或消息段数组 [{ type:'text', data:{text} }]
  - plugin_cleanup()：释放资源（无常驻资源可空实现）
  - plugin_config_schema：控制台配置表单定义（数组，每项 { key, type, label, description, default, placeholder }）
  - plugin_get_config(ctx) / plugin_set_config(ctx, config) / plugin_on_config_change(ctx, ui, key, value)：控制台配置钩子，保存后即时生效
  - parse(text, options = {})：供本插件与第三方插件调用
- 配置字段：
  - baseUrl（string，默认 https://api.xiaoxiaoqi.xyz）
  - apiKey（string，默认空，apk_ 开头）
  - trigger（string，默认 "解析|视频解析|parse"，多个用 | 分隔）
  - showRawLinks（boolean，默认 true）
- 配置优先级（高→低）：环境变量 PARSEFLOW_BASE_URL / PARSEFLOW_API_KEY > ctx.configPath 指向的 config.json > 默认值。
  ctx.configPath 可能不存在，需兼容 ctx.dataPath/config.json；多账号各自独立配置。
- 回复方式：ctx.actions.call('send_group_msg', { group_id, message }) 或 ctx.actions.call('send_private_msg', { user_id, message })，message 为 [{ type:'text', data:{ text } }]。
- 触发指令匹配：按 trigger 分隔转义后生成正则 ^(?:指令1|指令2)(?:\s+([\s\S]+))?$，忽略大小写；只发指令不带内容时回复用法提示。

【五、功能与体验要求】
1. 网络请求使用 fetch + AbortSignal.timeout(60000)；连接失败超时给出明确中文提示（区分超时与网络错误）。
2. 错误处理要面向普通用户：
   - 未配置 apiKey → 提示在咔咔珂插件配置中填写；
   - 401 → 提示 API Key 无效或已过期；
   - 403 → 提示账号被禁用或积分不足，请到 ParseFlow 用户中心充值；
   - 429 → 提示请求过于频繁，稍后重试；
   - 503 → 提示服务已暂停；
   - 422 → 提示平台未识别或链接不支持；
   - 其它 → 展示服务端 message 与 HTTP/code。
3. 回复格式化：首行【平台名】标题，随后作者、简介（截断 120 字）、视频/音频/图集/封面链接（showRawLinks 开启时），图集显示张数。
4. 控制台保存配置后无需重启插件；每次 parse() 轻量重读配置（除非使用环境变量覆盖）。
5. 不得在日志、回复或异常信息中泄露 apiKey；不得使用 eval / child_process；不得引入第三方 npm 包。

【六、交付物与验收标准】
1. 交付完整目录：
   kakake-plugin-parseflow/
     package.json
     plugin.json
     index.mjs
     插件文档.md（安装、控制台/文件/环境变量三种配置、指令用法、导出复用、FAQ）
2. 验收清单：
   - 直接拷贝目录到 plugins/ 后咔咔珂能识别并加载，日志正常；
   - 控制台可视化配置保存后即时生效，多账号配置互不干扰；
   - 群聊与私聊发送「解析 <B站/抖音/小红书分享文案>」能正确返回平台、标题与直链；
   - 只发「解析」返回用法提示；
   - 模拟 401/403/422/429/超时，均返回友好中文错误而非崩溃；
   - 其它插件可通过 ctx.getPluginExports('kakake-plugin-parseflow').parse(text) 调用；
   - 零第三方依赖，Node.js 20+ 下语法检查通过（node --check index.mjs）。
3. 完成后请给出文件清单、配置项说明、安装步骤与自测方法。
```

---

## 附：快速对接速查表

| 项目 | 值 |
| --- | --- |
| 完整调用地址（域名 + 路径） | `POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse` |
| 域名 / 路径 | `https://api.xiaoxiaoqi.xyz` + `/api/v1/media/parse` |
| 鉴权头 | `Authorization: Bearer <API_KEY>` / `X-API-Key: <API_KEY>` |
| 请求体 | `{"text":"链接或含链接文本"}` |
| 成功判定 | HTTP 200–299（响应无 `ok` 字段） |
| 错误码表 | `GET /status-codes.json` |
| 实时价格 | `GET /api/auth/public` 的 `apiCosts` / `platformCosts` / `webhookCostPerDelivery` |
| 密钥获取 | ParseFlow 用户中心 → API 密钥 → 创建 |
