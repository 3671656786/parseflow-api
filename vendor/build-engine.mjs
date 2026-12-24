/**
 * 将 vendor/media-parser-ts 打包为单文件 ESM 引擎（仅构建期需要 esbuild，运行时零依赖）。
 * 用法：node vendor/build-engine.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(ROOT, 'vendor', 'media-parser-ts', 'entry.ts');
const OUT = path.join(ROOT, 'src', 'engines', 'media-engine.mjs');

const esbuildCandidates = [
  path.join(ROOT, 'node_modules', 'esbuild'),
  path.resolve(ROOT, '..', 'kakake', 'node_modules', 'esbuild'),
];
let esbuild = null;
for (const candidate of esbuildCandidates) {
  try {
    esbuild = createRequire(import.meta.url)(candidate);
    break;
  } catch { /* try next */ }
}
if (!esbuild) {
  console.error('未找到 esbuild：请先 npm install，或保证 ../kakake/node_modules/esbuild 存在');
  process.exit(1);
}

fs.writeFileSync(ENTRY, [
  "export { parseMedia, detectPlatform, failedResult, resolveToutiaoShareLink } from './parse-media.js';",
  "export { resolveCookieRef } from './cookie-ref.js';",
].join('\n') + '\n');

await esbuild.build({
  entryPoints: [ENTRY],
  outfile: OUT,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  charset: 'utf8',
  legalComments: 'inline',
  logLevel: 'info',
});
fs.rmSync(ENTRY, { force: true });
console.log(`[引擎构建] 已生成 ${OUT}`);
