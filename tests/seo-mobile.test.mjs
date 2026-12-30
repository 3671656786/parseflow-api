import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const PAGES = ['index.html', 'user.html', 'admin.html'];

test('全部页面具备 H1、Description、Keywords 与移动端适配元标签', () => {
  for (const file of PAGES) {
    const html = fs.readFileSync(path.join(WEB, file), 'utf8');
    assert.match(html, /<h1\b[^>]*>.+<\/h1>/, `${file} 缺少 H1`);
    assert.match(html, /<meta name="description" content="[^"]{20,}"/, `${file} 缺少描述`);
    assert.match(html, /<meta name="keywords" content="[^"]{10,}"/, `${file} 缺少关键词`);
    assert.match(html, /<meta name="viewport" content="width=device-width/, `${file} 缺少 viewport`);
    assert.match(html, /name="apple-mobile-web-app-capable"/, `${file} 缺少移动端适配标签`);
    assert.match(html, /name="format-detection"/, `${file} 缺少 format-detection`);
    assert.match(html, /name="HandheldFriendly"/, `${file} 缺少 HandheldFriendly`);
    assert.match(html, /<style>[\s\S]*@media[\s\S]*<\/style>/, `${file} 缺少内联 @media 响应规则`);
    assert.match(html, /rel="apple-touch-icon"/, `${file} 缺少 Apple Touch Icon`);
    assert.match(html, /rel="manifest" href="\.\/manifest\.webmanifest"/, `${file} 缺少 Web Manifest`);
  }
});

test('PWA 图标与清单完整可用', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(WEB, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.icons.length, 2);
  for (const icon of manifest.icons) {
    const file = path.join(WEB, path.basename(icon.src));
    assert.ok(fs.existsSync(file), `缺少图标 ${file}`);
    const buf = fs.readFileSync(file);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} 非合法 PNG`);
    assert.equal(buf.readUInt32BE(16), Number(icon.sizes.split('x')[0]));
  }
  const touch = fs.readFileSync(path.join(WEB, 'apple-touch-icon.png'));
  assert.equal(touch.readUInt32BE(16), 180);
  assert.equal(touch.readUInt32BE(20), 180);
  assert.ok(fs.existsSync(path.join(WEB, 'favicon.svg')));
});

test('移动端触摸目标与分页按钮尺寸不低于 40px', () => {
  const css = fs.readFileSync(path.join(WEB, 'styles.css'), 'utf8');
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*\.btn-sm[\s\S]*min-height:\s*40px/);
  assert.match(css, /\.pager button[\s\S]*/);
  assert.match(css, /min-width:\s*40px/);
});
