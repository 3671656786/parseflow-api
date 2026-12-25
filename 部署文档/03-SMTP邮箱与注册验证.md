# 03 · SMTP 邮箱配置与注册验证码

注册必须完成邮箱验证码校验。复制 `.env.example` 为 `.env`（`.env` 已被 `.gitignore` 排除，不会上传仓库），填写 SMTP 信息：

```env
SMTP_HOST=smtp.qq.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=你的QQ号@qq.com
SMTP_PASS=QQ邮箱SMTP授权码
SMTP_FROM=你的QQ号@qq.com
SMTP_FROM_NAME=ParseFlow
```

- QQ 邮箱：`smtp.qq.com`，端口 465（隐式 TLS）或 587（STARTTLS），密码为**邮箱授权码**而非登录密码。
- Gmail：`smtp.gmail.com`，端口 465，密码为**应用专用密码**。
- 自架邮局：按实际主机与端口填写；587 端口设 `SMTP_SECURE=false`，代码会自动 STARTTLS。

未配置 SMTP 时，`POST /api/auth/email/code` 返回 HTTP 503（code 50301），注册接口拒绝无验证码请求，不存在绕过。

验证码 10 分钟有效，同一邮箱发送间隔 60 秒；管理员可在后台直接创建用户，无需邮箱验证。
