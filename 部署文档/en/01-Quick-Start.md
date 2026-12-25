# 01 · Quick Start

> ⚠️ This project is currently **In Development**; APIs and features may change. Do not use for mission-critical production workloads.

## Requirements
- Node.js >= 20 (22 LTS recommended), Windows 10/11 or Ubuntu 22.04 LTS
- Minimal backend dependencies (`dotenv` only); setup scripts run `npm install --omit=dev` automatically

## One-click install
- Windows: double-click `install.bat`
- Linux: `curl -fsSL https://raw.githubusercontent.com/3671656786/parseflow-api/main/install.sh | sudo bash`

## Manual start
```bash
node src/main.mjs
```
Website and API share the same port (default 8790, configurable via `API_PLATFORM_PORT` in `.env`). Without `.env`, port 8790 is used.

## Ops menu
- Windows: `onekey.bat`
- Linux: `apikzt` (or `bash onekey.sh`)
