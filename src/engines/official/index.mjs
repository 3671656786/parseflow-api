/** 官方 media-parser 解析器 JS 迁移注册表 */
import { parseDoubao } from './parsers/doubao.mjs';
import { parseJimeng } from './parsers/jimeng.mjs';
import { parseXianyu } from './parsers/xianyu.mjs';
import { parseQSMusic } from './parsers/qsmusic.mjs';
import { parseWeibo } from './parsers/weibo.mjs';
import { parseWechatMp } from './parsers/wechat-mp.mjs';
import { parseWeChatChannels } from './parsers/wechat-channels.mjs';
import { parsePipixia } from './parsers/pipixia.mjs';
import { parseTencentChannel } from './parsers/tencent-channel.mjs';
import { parseJianying } from './parsers/jianying.mjs';
import { parseZuiyou } from './parsers/zuiyou.mjs';

export const OFFICIAL_PARSERS = {
  '豆包': parseDoubao,
  '即梦AI': parseJimeng,
  '闲鱼': parseXianyu,
  '汽水音乐': parseQSMusic,
  '微博': parseWeibo,
  '微信公众号': parseWechatMp,
  '视频号': parseWeChatChannels,
  '皮皮虾': parsePipixia,
  '腾讯频道': parseTencentChannel,
  '剪映': parseJianying,
  '最右': parseZuiyou,
};

export function hasOfficialParser(name) {
  return Object.prototype.hasOwnProperty.call(OFFICIAL_PARSERS, name);
}

export async function parseOfficialPlatform(platformName, url) {
  const fn = OFFICIAL_PARSERS[platformName];
  if (!fn) throw new Error(`平台「${platformName}」暂无官方迁移解析器`);
  return fn(url);
}
