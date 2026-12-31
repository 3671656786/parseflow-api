/** 批量解析 API：提交多条链接（数组或 txt / csv 清单），异步并发处理，导出 JSON / CSV / ZIP */
import { createBatchJob, getJob, exportJob, exportJobZip } from '../queue.mjs';

/** 解析 txt / csv 清单：每行一条链接（可带 CSV 表头 url/text/link），也支持 JSON 行 */
export function parseBatchContent(content, max = 100) {
  const text = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return { items: [], error: '' };
  const csvSplit = (line) => {
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { cells.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    cells.push(cur.trim());
    return cells;
  };
  let targetCol = -1;
  let start = 0;
  if (/^(url|text|link|链接|分享链接|内容)$/i.test(lines[0])) {
    targetCol = 0;
    start = 1;
  } else if (/,/.test(lines[0])) {
    const head = csvSplit(lines[0]).map((c) => c.toLowerCase());
    const idx = head.findIndex((c) => ['url', 'text', 'link', '链接', '分享链接', '内容'].includes(c));
    if (idx >= 0) { targetCol = idx; start = 1; }
  }
  const items = [];
  for (let i = start; i < lines.length; i++) {
    let value = '';
    const line = lines[i];
    if (line.startsWith('{')) {
      try {
        const j = JSON.parse(line);
        value = String(j.text ?? j.url ?? j.link ?? '').trim();
      } catch { value = line; }
    } else if (targetCol >= 0) {
      const cells = csvSplit(line);
      value = String(cells[targetCol] ?? '').trim();
      if (!value) value = cells.find((c) => /https?:\/\//i.test(c)) || '';
    } else if (/,/.test(line)) {
      const cells = csvSplit(line);
      value = cells.find((c) => /https?:\/\//i.test(c)) || cells[0] || '';
    } else {
      const m = /https?:\/\/[^\s"'<>]+/i.exec(line);
      value = m ? m[0] : line.replace(/^["']|["']$/g, '').trim();
    }
    value = String(value || '').replace(/^["']|["']$/g, '').trim();
    if (!value) continue;
    items.push(value);
    if (items.length > max) return { items: [], error: `清单超过 ${max} 条上限，请分批提交` };
  }
  return { items, error: '' };
}

export const mediaBatchApi = {
  id: 'media.batch',
  path: '/api/v1/media/batch',
  methods: ['POST', 'GET'],
  version: '1.1',
  category: '媒体解析',
  title: '批量解析任务队列',
  description: '一次提交最多 100 条链接（items 数组，或 txt / csv 清单 content），异步并发解析；通过 jobId 查询进度并导出 JSON / CSV / ZIP。',
  params: [
    { name: 'items', type: 'string[]', required: 'POST 与 content 二选一', description: '链接数组，最多 100 项' },
    { name: 'content', type: 'string', required: 'POST 与 items 二选一', description: 'txt / csv 清单内容（每行一条链接，可带 url/text/link 表头）' },
    { name: 'jobId', type: 'string', required: 'GET 必填', description: '任务 ID' },
    { name: 'format', type: 'string', required: '否', description: '导出格式：json / csv / zip（zip 返回 base64 content）' },
  ],
  sandbox: true,
  async handler({ params, method, key, user, sandbox = false }) {
    const wantSandbox = Boolean(sandbox || params.sandbox === true || params.sandbox === 'true' || params.sandbox === 1 || params.sandbox === '1');
    if (wantSandbox) {
      return {
        status: 202, code: 0, message: 'accepted（沙箱模拟任务，未扣积分）',
        data: {
          sandbox: true, jobId: 'sandbox-batch-job', status: 'done', total: 2, done: 2, success: 2, failed: 0,
          queryUrl: '/api/v1/media/batch?jobId=sandbox-batch-job',
          results: [
            { index: 0, input: 'https://example.com/sandbox/1', ok: true, code: 0, message: 'ok', data: { platformName: '沙箱示例平台', title: '【沙箱】示例 1', videoUrl: 'https://example.com/sandbox/1.mp4' } },
            { index: 1, input: 'https://example.com/sandbox/2', ok: true, code: 0, message: 'ok', data: { platformName: '沙箱示例平台', title: '【沙箱】示例 2', videoUrl: 'https://example.com/sandbox/2.mp4' } },
          ],
        },
      };
    }
    if (method === 'GET') {
      const jobId = String(params.jobId || '');
      const job = await getJob(jobId);
      if (!job) return { status: 404, code: 40401, message: '任务不存在' };
      if (job.userId && user && job.userId !== user.id && user.role !== 'admin') {
        return { status: 403, code: 40304, message: '无权查看该任务' };
      }
      if (params.format) {
        if (params.format === 'zip') {
          const z = exportJobZip(job);
          return {
            status: 200, code: 0, message: 'ok',
            data: { format: 'zip', filename: z.filename, encoding: 'base64', content: z.buffer.toString('base64'), sizeBytes: z.buffer.length, count: z.count, okCount: z.okCount },
          };
        }
        const exp = exportJob(job, params.format === 'csv' ? 'csv' : 'json');
        return { status: 200, code: 0, message: 'ok', data: { format: exp.ext, filename: `parseflow-${job.id}.${exp.ext}`, content: exp.body } };
      }
      return {
        status: 200, code: 0, message: 'ok',
        data: { id: job.id, status: job.status, total: job.total, done: job.done, success: job.success, failed: job.failed, results: job.results.filter(Boolean) },
      };
    }
    let items = Array.isArray(params.items) ? params.items.filter(Boolean) : [];
    if (!items.length && typeof params.content === 'string' && params.content.trim()) {
      const parsed = parseBatchContent(params.content, 100);
      if (parsed.error) return { status: 400, code: 40002, message: parsed.error };
      items = parsed.items;
    }
    if (!items.length || items.length > 100) {
      return { status: 400, code: 40001, message: 'items 必须是 1-100 条链接的数组，或提供 1-100 行的 content 清单' };
    }
    const cost = user?.role === 'admin' ? 0 : 1;
    const job = await createBatchJob({ items, userId: user?.id || '', keyId: key?.id || '', cost });
    return { status: 202, code: 0, message: 'accepted', data: { jobId: job.id, status: job.status, total: job.total, queryUrl: `/api/v1/media/batch?jobId=${job.id}` } };
  },
};
