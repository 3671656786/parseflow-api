/**
 * API 注册表 —— 平台唯一的扩展点。
 * 新增 API 两种方式：
 *   1) 在 src/registry/apis/ 下新建 xxx.mjs，export const api = { ... }（自动发现，文件名不以 _ 开头）
 *   2) 或在本文件手动 import 并加入 CORE_APIS
 * 接入后鉴权、限流、积分计费、日志、文档、OpenAPI / Postman / SDK 自动生效。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mediaParseApi } from './media-parse.mjs';
import { mediaBatchApi } from './media-batch.mjs';
import { mediaInspectApi } from './media-inspect.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const apisDir = path.join(here, 'apis');

const CORE_APIS = [mediaParseApi, mediaBatchApi, mediaInspectApi];

async function discoverModuleApis() {
  const found = [];
  let files = [];
  try { files = fs.readdirSync(apisDir).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).sort(); } catch { return found; }
  for (const file of files) {
    try {
      const mod = await import(pathToFileURL(path.join(apisDir, file)).href);
      const list = Array.isArray(mod.apis) ? mod.apis : (mod.api ? [mod.api] : (mod.default ? [mod.default] : []));
      for (const api of list) {
        if (api && api.id && api.path && typeof api.handler === 'function') found.push(api);
      }
    } catch (e) {
      console.error(`[registry] 加载扩展 API 模块失败 ${file}:`, e.message);
    }
  }
  return found;
}

export const APIS = [...CORE_APIS, ...(await discoverModuleApis())];

const BY_PATH = new Map(APIS.map((a) => [a.path, a]));

export function getApiByPath(pathname) {
  const p = String(pathname || '').replace(/\/+$/, '');
  return BY_PATH.get(p) || null;
}

export function publicApiList() {
  return APIS.map(({ id, path, methods, version, category, title, description, params, responseExample, platforms }) => ({
    id, path, methods, version, category, title, description, params, responseExample, platforms,
  }));
}
