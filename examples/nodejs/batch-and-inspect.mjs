/**
 * 批量解析 + 直链可用性诊断示例（Node.js 18+，零依赖）
 *
 * 完整接口地址（域名 + 路径）：
 *   POST https://api.xiaoxiaoqi.xyz/api/v1/media/batch
 *   GET  https://api.xiaoxiaoqi.xyz/api/v1/media/batch?jobId=<jobId>&format=csv
 *   POST https://api.xiaoxiaoqi.xyz/api/v1/media/inspect
 *
 * 用法：
 *   API_KEY=apk_xxx node examples/nodejs/batch-and-inspect.mjs "链接1" "链接2"
 *   API_KEY=apk_xxx node examples/nodejs/batch-and-inspect.mjs --inspect "https://cdn.example.com/video.mp4" blbl
 */
const BASE_URL = (process.env.API_BASE_URL || 'https://api.xiaoxiaoqi.xyz').replace(/\/+$/, '');
const API_KEY = (process.env.API_KEY || '').trim();

if (!API_KEY) {
  console.error('请先设置环境变量 API_KEY=apk_你的密钥');
  process.exit(1);
}

async function call(path, options = {}) {
  const res = await fetch(BASE_URL + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(60000),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HTTP ${res.status} / ${json.code}：${json.message || '请求失败'}`);
  }
  return json;
}

async function inspect(url, platform) {
  const json = await call('/api/v1/media/inspect', {
    method: 'POST',
    body: JSON.stringify({ url, platform }),
  });
  console.log('[直链诊断]', JSON.stringify(json.data, null, 2));
  console.log('本次消耗积分：', json.meta?.creditsCost ?? 0, '| 剩余积分：', json.meta?.creditsRemaining ?? '—');
}

async function batch(items) {
  const created = await call('/api/v1/media/batch', {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
  const jobId = created.data.jobId;
  console.log(`[批量任务] 已提交 ${created.data.total} 条，完整查询地址：${BASE_URL}/api/v1/media/batch?jobId=${jobId}`);

  for (let i = 0; i < 60; i++) {
    const status = await call(`/api/v1/media/batch?jobId=${encodeURIComponent(jobId)}`);
    const d = status.data;
    console.log(`[进度] ${d.done}/${d.total}（成功 ${d.success}，失败 ${d.failed}，状态 ${d.status}）`);
    if (d.status === 'done' || d.status === 'completed' || d.status === 'finished' || d.done >= d.total) {
      const csv = await call(`/api/v1/media/batch?jobId=${encodeURIComponent(jobId)}&format=csv`);
      console.log(`[导出] ${csv.data.filename}（${csv.data.format}）`);
      console.log(String(csv.data.content).slice(0, 600));
      return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.warn('[批量任务] 等待超时，可稍后手动查询 jobId=', jobId);
}

const args = process.argv.slice(2);
if (args[0] === '--inspect') {
  if (!args[1]) {
    console.error('用法：--inspect "直链URL" [平台代码]');
    process.exit(1);
  }
  await inspect(args[1], args[2]);
} else {
  if (!args.length) {
    console.error('用法：node examples/nodejs/batch-and-inspect.mjs "链接1" "链接2"');
    console.error('  或：node examples/nodejs/batch-and-inspect.mjs --inspect "直链URL" [平台代码]');
    process.exit(1);
  }
  await batch(args);
}
