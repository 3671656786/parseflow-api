import test from 'node:test';
import assert from 'node:assert/strict';
import { getPlatform, extractUrl, extractVideoAddress, DOMAIN_TO_NAME, isShortLink } from '../src/engines/official/catalog.mjs';
import { detectExtPlatform } from '../src/engines/local-platforms.mjs';
import { OFFICIAL_PARSERS, hasOfficialParser } from '../src/engines/official/index.mjs';
import { apiCost } from '../src/store.mjs';
import { APIS } from '../src/registry/index.mjs';

test('官方域名目录迁移完整（185 域名 + 特殊规则）', () => {
  assert.ok(DOMAIN_TO_NAME.size >= 185);
  assert.equal(getPlatform('https://www.douyin.com/video/123'), '抖音');
  assert.equal(getPlatform('https://v.douyin.com/abc/'), '抖音');
  assert.equal(getPlatform('https://www.xiaohongshu.com/explore/123'), '小红书');
  assert.equal(getPlatform('https://xhslink.com/a/xyz'), '小红书');
  assert.equal(getPlatform('https://www.iesdouyin.com/xg/abc'), '西瓜视频');
  assert.equal(getPlatform('https://random.m.chenzhongtech.com/x'), '快手');
  assert.equal(getPlatform('https://foo.lofter.com/post/1'), '网易LOFTER');
  assert.equal(getPlatform('https://www.cctv.com/2024/x'), '央视');
  assert.equal(getPlatform('https://www.yangshipin.cn/video'), '央视频');
  assert.equal(isShortLink('https://b23.tv/abc'), true);
  assert.equal(isShortLink('https://www.bilibili.com/video/BV1'), false);
});

test('含链接文本与短链清洗、查询参数保留', () => {
  assert.equal(extractUrl('7.22 复制打开抖音 https://v.douyin.com/iABC123/3.05 看看'), 'https://v.douyin.com/iABC123/');
  assert.equal(extractUrl('打开 https://www.bilibili.com/video/BV1xx411c7mD?p=1 观看'), 'https://www.bilibili.com/video/BV1xx411c7mD?p=1');
  assert.equal(
    extractVideoAddress('https://www.xiaohongshu.com/explore/123?xsec_token=abc&utm_source=x'),
    'https://www.xiaohongshu.com/explore/123?xsec_token=abc'
  );
});

test('平台识别覆盖 50 个官方平台且内置平台优先', () => {
  assert.equal(detectExtPlatform('https://www.bilibili.com/video/BV1xx411c7mD'), null);
  assert.equal(detectExtPlatform('https://www.douyin.com/video/123'), null);
  assert.equal(detectExtPlatform('https://www.xiaohongshu.com/explore/123'), null);
  assert.equal(detectExtPlatform('https://www.kuaishou.com/short-video/1'), null);
  assert.equal(detectExtPlatform('https://mp.weixin.qq.com/s/abc'), '微信公众号');
  assert.equal(detectExtPlatform('https://www.doubao.com/thread/abc'), '豆包');
  assert.equal(detectExtPlatform('https://e.tb.cn/h.abc?tk=1'), '闲鱼');
});

test('官方迁移解析器注册表可用', () => {
  const names = Object.keys(OFFICIAL_PARSERS);
  for (const p of ['豆包', '即梦AI', '闲鱼', '汽水音乐', '微博', '微信公众号', '视频号', '皮皮虾', '腾讯频道', '剪映', '最右']) {
    assert.equal(hasOfficialParser(p), true, p);
  }
  assert.ok(names.length >= 11);
});

test('按接口积分函数：独立配置优先，否则回退全局', () => {
  assert.equal(apiCost({ creditCostPerCall: 1, apiCosts: { 'media.parse': 5 } }, 'media.parse'), 5);
  assert.equal(apiCost({ creditCostPerCall: 2, apiCosts: {} }, 'media.parse'), 2);
  assert.equal(apiCost({ creditCostPerCall: 1, apiCosts: { 'tools.weather': 0 } }, 'tools.weather'), 0);
});

test('注册表包含核心接口并预留模块目录', async () => {
  const paths = APIS.map((a) => a.path);
  assert.ok(paths.includes('/api/v1/media/parse'));
  assert.ok(paths.includes('/api/v1/media/batch'));
  assert.ok(paths.includes('/api/v1/media/inspect'));
});
