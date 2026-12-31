import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const EXAMPLES = [
  'examples/python/parse.py',
  'examples/nodejs/parse.mjs',
  'examples/nodejs/parse.ts',
  'examples/php/parse.php',
  'examples/rust/src/main.rs',
  'examples/java/ParseFlowClient.java',
  'examples/cpp/parse.cpp',
];

test('七语言示例文件齐全且包含完整接口地址与环境变量配置', () => {
  for (const f of EXAMPLES) {
    const s = read(f);
    assert.ok(s.includes('https://api.xiaoqirui.top/api/v1/media/parse'), f + ' 缺少完整 URL');
    assert.ok(s.includes('API_KEY'), f + ' 缺少 API_KEY');
    assert.ok(s.includes('API_BASE_URL'), f + ' 缺少 API_BASE_URL');
    assert.ok(s.includes('/api/v1/media/parse'), f + ' 缺少接口路径');
  }
});

test('网页完整示例覆盖七语言并可直接复制', () => {
  const app = read('web/app.mjs');
  for (const lang of ['python', 'nodejs', 'typescript', 'php', 'java', 'rust', 'cpp']) {
    assert.match(app, new RegExp(`\\n\\s+${lang}: \``), `网页缺少 ${lang} 示例`);
  }
  assert.match(app, /\['rust', 'Rust'\], \['cpp', 'C\+\+ 17'\]/);
});

test('SDK 下载路由支持 Java / Rust / C++ 且示例与网页同源', () => {
  const main = read('src/main.mjs');
  assert.match(main, /\/sdk\\\/\(nodejs\|typescript\|php\|java\|rust\|cpp\|go\|csharp\|kotlin\)\$/);
  assert.match(main, /rust: 'rs', cpp: 'cpp'/);
  const reg = read('src/registry/media-parse.mjs');
  assert.match(reg, /\n\s+java: `/);
  assert.match(reg, /\n\s+rust: `/);
  assert.match(reg, /cppExample/);
  assert.match(reg, /private static final String DEFAULT_BASE = "\$\{baseUrl\}"/);
});

test('教程ZIP包含七语言示例与多语言文档，且排除编译产物', () => {
  const zipPath = path.join(ROOT, 'assets', 'parseflow-tutorials.zip');
  assert.ok(fs.existsSync(zipPath), '教程 ZIP 不存在');
  const buf = fs.readFileSync(zipPath);
  for (const name of [
    '教程/03-Java与Rust接入.md', '教程/en/03-Java-Rust.md',
    '示例/python/parse.py', '示例/nodejs/parse.mjs', '示例/nodejs/parse.ts',
    '示例/php/parse.php', '示例/rust/src/main.rs', '示例/java/ParseFlowClient.java',
    '示例/cpp/parse.cpp', '示例/cpp/Makefile',
  ]) {
    assert.ok(buf.includes(Buffer.from(name, 'utf8')), 'ZIP 缺少 ' + name);
  }
  assert.ok(!buf.includes(Buffer.from('示例/rust/target/', 'utf8')), 'ZIP 不应包含编译产物');
  assert.ok(!buf.includes(Buffer.from('Cargo.lock', 'utf8')), 'ZIP 不应包含 Cargo.lock');
  assert.ok(!buf.includes(Buffer.from('示例/cpp/parseflow-parse', 'utf8')), 'ZIP 不应包含 C++ 编译产物');
});

test('三语 README 与教程同步七语言说明', () => {
  for (const f of ['README.md', 'README.zh-TW.md', 'README.en-US.md']) {
    const s = read(f);
    assert.match(s, /Rust/, f + ' 缺少 Rust');
    assert.match(s, /Java/, f + ' 缺少 Java');
    assert.match(s, /C\+\+/, f + ' 缺少 C++');
    assert.match(s, /Python/, f + ' 缺少 Python');
  }
  assert.match(read('使用教程/00-新人快速上手.md'), /03-Java与Rust接入\.md/);
  assert.match(read('使用教程/02-API对接与多语言示例.md'), /sdk\/java/);
  assert.match(read('使用教程/en/02-API.md'), /03-Java-Rust\.md/);
});
