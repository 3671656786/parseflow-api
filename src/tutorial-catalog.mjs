/**
 * 使用教程清单：仅包含「调用 API」相关教程。
 * 项目安装、部署、Nginx、SMTP 服务端配置、运维菜单等属于部署文档，
 * 不进入网站「使用教程」，也不打入一键下载的教程 ZIP。
 */
export const API_TUTORIALS = Object.freeze([
  '00-新人快速上手.md',
  '02-API对接与多语言示例.md',
  '03-Java与Rust接入.md',
  '06-咔咔珂插件.md',
  '07-批量Webhook与监控.md',
  '08-安全与2FA.md',
  '09-kakake插件开发提示词.md',
]);

export const API_TUTORIALS_EN = Object.freeze([
  '02-API.md',
  '03-Java-Rust.md',
]);

/** 插件完整文档直接取自插件目录（单一来源，随插件更新自动同步到网站与 ZIP） */
export const EXTRA_TUTORIALS = Object.freeze([
  { name: 'GF-plugin-parseflow-插件文档.md', rel: 'integrations/kakake-plugin/GF-plugin-parseflow/插件文档.md' },
]);

export function tutorialFiles(lang = 'zh-CN') {
  return lang === 'en' ? API_TUTORIALS_EN : API_TUTORIALS;
}
