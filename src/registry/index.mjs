/**
 * API 注册表 —— 平台唯一的扩展点。
 * 新增 API：在 src/registry/ 下新建一个定义文件并加入 APIS 数组即可，
 * 控制台列表、文档、在线调试、示例与限流日志自动生效。
 */
import { mediaParseApi } from './media-parse.mjs';
import { mediaBatchApi } from './media-batch.mjs';
import { mediaInspectApi } from './media-inspect.mjs';

export const APIS = [mediaParseApi, mediaBatchApi, mediaInspectApi];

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
