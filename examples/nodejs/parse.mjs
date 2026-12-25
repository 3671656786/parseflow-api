// Node.js 18+ 示例：零依赖，直接运行
// 完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
// 用法：API_KEY=apk_xxx node examples/nodejs/parse.mjs "https://www.bilibili.com/video/BV..."
const baseUrl = process.env.API_BASE_URL || 'https://api.xiaoxiaoqi.xyz';
const apiKey = process.env.API_KEY || 'YOUR_API_KEY';
const text = process.argv[2] || '7.22 复制打开抖音，看看【示例作品】https://v.douyin.com/xxxxx/';

async function main() {
  const res = await fetch(`${baseUrl}/api/v1/media/parse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ text }),
  });
  const json = await res.json();
  if (res.status < 200 || res.status >= 300) {
    console.error(`解析失败 HTTP ${res.status} [${json.code}] ${json.message}`);
    process.exitCode = 1;
    return;
  }
  const d = json.data;
  console.log('平台：', d.platformName, `(source=${d.source})`);
  console.log('标题：', d.title);
  console.log('作者：', d.author);
  console.log('封面：', d.cover);
  console.log('视频：', d.videoUrl || '（无）');
  console.log('视频大小：', d.videoSizeMb != null ? `${d.videoSizeMb} MB` : '未知');
  console.log('图集：', d.images?.length || 0, '张');
  console.log('本次消耗积分：', json.meta?.creditsCost ?? 0, '| 账号剩余积分：', json.meta?.creditsRemaining ?? '—');
  console.log('耗时：', json.meta?.elapsedMs, 'ms');
  console.log('下载请求头（供客户端直连 CDN 时使用）：', JSON.stringify(d.downloadHeaders || {}));
  console.log('提示：浏览器直接打开部分平台直链会因防盗链返回 403，可在本地运行 local-player-proxy.mjs 播放，或按 downloadHeaders 用脚本下载。');
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
