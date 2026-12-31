/** 批量解析 API：提交多条链接，异步并发处理，导出 JSON / CSV */
import { createBatchJob, getJob, exportJob } from '../queue.mjs';

export const mediaBatchApi = {
  id: 'media.batch',
  path: '/api/v1/media/batch',
  methods: ['POST', 'GET'],
  version: '1.0',
  category: '媒体解析',
  title: '批量解析任务队列',
  description: '一次提交最多 100 条链接或含链接文本，异步并发解析；通过 jobId 查询进度并导出 JSON / CSV。',
  params: [
    { name: 'items', type: 'string[]', required: 'POST 必填', description: '链接数组，最多 100 项' },
    { name: 'jobId', type: 'string', required: 'GET 必填', description: '任务 ID' },
    { name: 'format', type: 'string', required: '否', description: '导出格式：json / csv' },
  ],
  async handler({ params, method, key, user }) {
    if (method === 'GET') {
      const jobId = String(params.jobId || '');
      const job = await getJob(jobId);
      if (!job) return { status: 404, code: 40401, message: '任务不存在' };
      if (job.userId && user && job.userId !== user.id && user.role !== 'admin') {
        return { status: 403, code: 40304, message: '无权查看该任务' };
      }
      if (params.format) {
        const exp = exportJob(job, params.format === 'csv' ? 'csv' : 'json');
        return { status: 200, code: 0, message: 'ok', data: { format: exp.ext, filename: `parseflow-${job.id}.${exp.ext}`, content: exp.body } };
      }
      return {
        status: 200, code: 0, message: 'ok',
        data: { id: job.id, status: job.status, total: job.total, done: job.done, success: job.success, failed: job.failed, results: job.results.filter(Boolean) },
      };
    }
    const items = Array.isArray(params.items) ? params.items : [];
    if (!items.length || items.length > 100) {
      return { status: 400, code: 40001, message: 'items 必须是 1-100 条链接的数组' };
    }
    const job = await createBatchJob({ items, userId: user?.id || '', keyId: key?.id || '', cost: user?.role === 'admin' ? 0 : 1 });
    return { status: 202, code: 0, message: 'accepted', data: { jobId: job.id, status: job.status, total: job.total, queryUrl: `/api/v1/media/batch?jobId=${job.id}` } };
  },
};
