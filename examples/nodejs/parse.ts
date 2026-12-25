// TypeScript 示例（Node.js 18+）：保存为 parse.ts 后可用 tsx parse.ts 运行
// 完整接口地址（域名 + 路径）：POST https://api.xiaoxiaoqi.xyz/api/v1/media/parse
// 用法：API_KEY=apk_xxx npx tsx examples/nodejs/parse.ts "https://www.bilibili.com/video/BV..."
interface Envelope<T> {
  code: number;
  message: string;
  requestId: string;
  data: T | null;
  meta?: { api: string; version: string; elapsedMs: number; creditsCost?: number; creditsRemaining?: number };
}
interface MediaData {
  source: 'builtin' | 'local-ext';
  platform: string;
  platformName: string;
  type: string;
  title: string;
  description: string;
  author: string;
  cover: string;
  videoUrl: string | null;
  videoSizeMb?: number | null;
  images: string[];
  audioUrl: string;
  downloadHeaders?: Record<string, string>;
}

const baseUrl = process.env.API_BASE_URL ?? 'https://api.xiaoxiaoqi.xyz';
const apiKey = process.env.API_KEY ?? 'YOUR_API_KEY';
const text = process.argv[2] ?? '粘贴分享链接或含链接文本';

async function parse(text: string): Promise<Envelope<MediaData>> {
  const res = await fetch(`${baseUrl}/api/v1/media/parse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ text }),
  });
  const json = (await res.json()) as Envelope<MediaData>;
  if (res.status < 200 || res.status >= 300 || !json.data) {
    throw new Error(`HTTP ${res.status} [${json.code}] ${json.message}`);
  }
  return json;
}

parse(text).then((json) => {
  const d = json.data!;
  console.log(d.platformName, '|', d.title, '|', d.videoUrl ?? d.cover);
  console.log('视频大小：', d.videoSizeMb != null ? `${d.videoSizeMb} MB` : '未知');
  console.log('本次消耗积分：', json.meta?.creditsCost ?? 0, '| 账号剩余积分：', json.meta?.creditsRemaining ?? '—');
  console.log('下载请求头：', d.downloadHeaders ?? {});
  console.log('提示：部分平台 CDN 有防盗链，浏览器直开可能 403；可用 examples/nodejs/local-player-proxy.mjs 本地播放。');
}).catch((e: unknown) => {
  console.error('解析失败:', e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
