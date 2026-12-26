import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { translateText, LANGS, SIMPLIFIED_ONLY } from '../web/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function extractUiStrings() {
  const s = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  const out = new Set();
  for (const q of ['"', "'", '`']) {
    const re = new RegExp(`${q}([^${q}\n]*[\\u4e00-\\u9fff][^${q}\n]*)${q}`, 'g');
    for (const m of s.matchAll(re)) {
      const t = m[1].trim();
      if (t && t.length < 120 && !t.includes('<') && !t.includes('${') && !t.includes('http')) out.add(t);
    }
  }
  return [...out];
}

test('支持三种语言标识', () => {
  assert.deepEqual(LANGS, ['zh-CN', 'zh-TW', 'en']);
});

test('简体原文保持不变', () => {
  assert.equal(translateText('前台体验', 'zh-CN'), '前台体验');
});

test('繁體中文转换无遗漏简体常用字', () => {
  const strings = extractUiStrings();
  for (const s of strings) {
    const tw = translateText(s, 'zh-TW');
    const left = [...tw].filter((c) => SIMPLIFIED_ONLY.has(c));
    assert.equal(left.length, 0, `繁體遗留简体字 ${left.join('')}：${s} => ${tw}`);
  }
  assert.equal(translateText('用户中心 · 视频解析', 'zh-TW'), '使用者中心 · 影片解析');
});

test('英文覆盖全部界面中文文案', () => {
  const strings = extractUiStrings();
  const leftovers = strings.filter((s) => /[\u4e00-\u9fff]/.test(translateText(s, 'en')));
  assert.deepEqual(leftovers, [], `未翻译的英文文案：${leftovers.join(' | ')}`);
});

test('响应式与多语言入口已配置', () => {
  const css = fs.readFileSync(path.join(ROOT, 'web', 'styles.css'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'web', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'web', 'app.mjs'), 'utf8');
  assert.match(html, /name="viewport"[^>]*width=device-width/);
  assert.match(html, /id="langBtn"/);
  assert.match(app, /getLang\(\)\)/);
  assert.match(css, /@media \(max-width: 960px\)/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /@media \(max-width: 600px\)/);
  assert.match(app, /applyI18n\(app, getLang\(\), true\)/);
  assert.match(app, /applyI18n\(navEl, getLang\(\), true\)/);
  assert.match(app, /applyI18n\(document\.body, next, true\)/);
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'web', 'i18n.js'), 'utf8');
  assert.match(i18nSrc, /force = false/);
  for (const doc of ['README.md', 'README.zh-TW.md', 'README.en-US.md']) {
    assert.ok(fs.existsSync(path.join(ROOT, doc)), `缺少文档 ${doc}`);
  }
});
