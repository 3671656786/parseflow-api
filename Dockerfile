FROM node:22-bookworm-slim

LABEL org.opencontainers.image.title="ParseFlow API Platform"
LABEL org.opencontainers.image.description="独立可扩展的多平台媒体解析 SaaS API 平台（本地解析，零上游依赖）"

WORKDIR /app
COPY package.json config.json ./
COPY src ./src
COPY web ./web

# 非 root 运行；数据目录挂载到 /app/data
RUN groupadd -r parseflow && useradd -r -g parseflow -d /app parseflow \
    && mkdir -p /app/data && chown -R parseflow:parseflow /app
USER parseflow

ENV API_PLATFORM_HOST=0.0.0.0 \
    API_PLATFORM_PORT=8790 \
    NODE_ENV=production

EXPOSE 8790
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:8790/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/main.mjs"]
