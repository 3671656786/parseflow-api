/**
 * AI 内容摘要：对视频简介、图文文案生成摘要与标签。
 * - 平台托管通道：配置 AI_SUMMARY_API_URL（OpenAI 兼容 /chat/completions）后走大模型；
 * - 未配置或调用失败时自动回退本地摘要算法（零依赖、离线可用），保证接口始终可用。
 */
import { getSettings } from './store.mjs';

function cleanText(v) {
  return String(v ?? '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[\u200b-\u200f\u202a-\u202e]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function tidyTags(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const t = cleanText(raw).replace(/^#+/, '').replace(/[，,。；;、|/]+$/g, '').slice(0, 16);
    if (!t || t.length < 1) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}

const ZH_STOP_WORDS = new Set([
  '今天', '明天', '昨天', '现在', '时候', '大家', '我们', '你们', '他们', '她们', '自己',
  '这个', '那个', '这些', '那些', '这样', '那样', '这里', '那里', '什么', '怎么', '怎样',
  '可以', '没有', '就是', '还是', '已经', '非常', '比较', '以及', '或者', '但是', '因为',
  '所以', '如果', '虽然', '然后', '而且', '并且', '不过', '其实', '真的', '感觉', '觉得',
  '知道', '看到', '一起', '一下', '一种', '一样', '一些', '一个', '一家', '一位', '一次',
  '带大家', '小伙伴', '朋友们', '视频', '内容', '分享', '推荐', '介绍', '日常', '生活'
]);
const ZH_PARTICLE_RE = /[的了是在和与及或也都就还又把被让给对从到向于以而并且但很更最这那哪我你他她它们着过得很着吗呢啊吧哦呀]/;
const EN_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'your', 'you', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'all', 'can', 'will', 'just', 'about', 'into', 'over',
  'very', 'more', 'most', 'some', 'our', 'out', 'its', 'it', 'is', 'to', 'of', 'in', 'on', 'at', 'by', 'or', 'an', 'as', 'be'
]);

function splitSentences(text) {
  return String(text || '')
    .split(/(?<=[。！？!?；;…])|\n+|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.replace(/[\s\p{P}]/gu, '').length >= 2);
}

function extractTerms(text) {
  const raw = String(text || '');
  const counts = new Map();
  const add = (term, weight = 1) => {
    const t = String(term || '').trim();
    if (!t) return;
    counts.set(t, (counts.get(t) || 0) + weight);
  };
  // 英文 / 数字词
  for (const m of raw.matchAll(/[A-Za-z][A-Za-z0-9+#.-]{1,19}|\d+(?:\.\d+)?/g)) {
    const w = m[0].toLowerCase();
    if (w.length < 2 || EN_STOP_WORDS.has(w)) continue;
    add(w, 1);
  }
  // 中文 2 字 n-gram（过滤含虚词/代词或常见停用词的片段），配合后续去重叠得到较干净的关键词
  for (const run of raw.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const s = run[0];
    for (let i = 0; i + 2 <= s.length; i++) {
      const gram = s.slice(i, i + 2);
      if (ZH_PARTICLE_RE.test(gram)) continue;
      if (ZH_STOP_WORDS.has(gram)) continue;
      add(gram, 1);
    }
  }
  return counts;
}

function rankTerms({ title = '', description = '', tags = [] }) {
  const titleCounts = extractTerms(title);
  const bodyCounts = extractTerms(description);
  const scores = new Map();
  for (const [w, c] of bodyCounts) scores.set(w, (scores.get(w) || 0) + c);
  for (const [w, c] of titleCounts) scores.set(w, (scores.get(w) || 0) + c * 2.6);
  for (const t of tags) {
    const clean = String(t || '').trim();
    if (clean) scores.set(clean, (scores.get(clean) || 0) + 3);
  }
  const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]));
  // 去重：跳过已被已选词包含或与已选中文词共享字符的候选，避免「城市」「市美」「美食」叠出碎片
  const picked = [];
  const usedZhChars = new Set();
  for (const [w, score] of sorted) {
    const isZh = /^[\u4e00-\u9fff]+$/.test(w);
    if (picked.some((p) => p.w === w || p.w.includes(w) || w.includes(p.w))) continue;
    if (isZh && [...w].some((ch) => usedZhChars.has(ch))) continue;
    picked.push({ w, score });
    if (isZh) for (const ch of w) usedZhChars.add(ch);
    if (picked.length >= 14) break;
  }
  return picked;
}

function localSummary({ title = '', description = '', tags = [], platformName = '', author = '', type = '' }) {
  const d = cleanText(description);
  const t = cleanText(title);
  const ranked = rankTerms({ title: t, description: d, tags });
  const keywordWeight = new Map(ranked.map((x, i) => [x.w, Math.max(0.4, 1 - i * 0.06)]));

  let summary = '';
  if (d) {
    const sentences = splitSentences(d);
    let chosen = [];
    if (sentences.length <= 2) {
      chosen = sentences;
    } else {
      const scored = sentences.map((s, idx) => {
        let score = 0;
        for (const [w, weight] of keywordWeight) {
          if (s.includes(w)) score += weight;
        }
        // 首句通常是主题句，给予轻微加权；过短句降权
        if (idx === 0) score += 1.1;
        if (idx === 1) score += 0.25;
        const plainLen = s.replace(/[\s\p{P}]/gu, '').length;
        if (plainLen < 8) score *= 0.6;
        if (plainLen > 90) score *= 0.85;
        return { s, idx, score };
      });
      const top = [...scored].sort((a, b) => b.score - a.score || a.idx - b.idx).slice(0, 2);
      chosen = top.sort((a, b) => a.idx - b.idx).map((x) => x.s);
    }
    const maxLen = 150;
    for (const part of chosen) {
      if (summary && summary.length + part.length > maxLen) break;
      if (!summary && part.length > maxLen) {
        summary = part.slice(0, maxLen).replace(/[，,；;、\s]+$/, '') + '…';
        break;
      }
      const sep = summary && /[A-Za-z0-9.)"']$/.test(summary) ? ' ' : '';
      summary += sep + part;
      if (summary.length >= 120) break;
    }
    if (!summary) summary = d.slice(0, 140);
    if (summary.length < d.length && !/[….!?！？。]$/.test(summary)) {
      summary = summary.replace(/[，,；;、\s]+$/, '') + '…';
    }
  }
  if (!summary) {
    summary = t ? `《${t}》${platformName ? `来自${platformName}` : ''}${author ? `，作者 ${author}` : ''}${type === 'image' ? '的图文内容' : '的内容'}，暂无更多文字简介。` : '暂无可用文字内容。';
  }

  const autoTags = [];
  const addTag = (v) => {
    const x = cleanText(v).replace(/^#+/, '').replace(/[，,。；;、|/]+$/g, '').slice(0, 16);
    if (x) autoTags.push(x);
  };
  if (platformName) addTag(platformName);
  if (type === 'video') addTag('视频');
  else if (type === 'image') addTag('图文');
  else if (type === 'audio') addTag('音频');
  if (author) addTag(author);
  const strongTerms = ranked.filter((x) => x.score >= 2).slice(0, 4);
  for (const { w } of (strongTerms.length ? strongTerms : ranked.slice(0, 2))) addTag(w);
  if (autoTags.filter(Boolean).length < 3) {
    for (const seg of t.split(/[，,。；;、|\s/【】\[\]（）()《》!?！？]+/)) {
      if (seg.trim().length >= 2) addTag(seg);
    }
  }
  return { summary, tags: tidyTags([...tags, ...autoTags]), source: 'local', model: 'local-extractive' };
}

function parseAiContent(content) {
  const raw = String(content || '').trim();
  if (!raw) return null;
  // 支持 ```json fenced``` 或直接 JSON
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw);
  const body = fenced ? fenced[1] : raw;
  try {
    const j = JSON.parse(body);
    if (j && typeof j === 'object') {
      const summary = cleanText(j.summary || j.abstract || '').slice(0, 400);
      const tags = tidyTags(j.tags || j.keywords || []);
      if (summary) return { summary, tags };
    }
  } catch { /* 非 JSON 文本按纯文本摘要处理 */ }
  return { summary: cleanText(raw).slice(0, 300), tags: [] };
}

/**
 * 生成内容摘要。deps.fetcher 可注入以便测试。
 * 返回 { summary, tags, source: 'ai'|'local'|'local-fallback', model, warning? }
 */
export async function generateSummary({ title = '', description = '', tags = [], platformName = '', author = '', type = '' } = {}, { fetcher = fetch } = {}) {
  const input = {
    title: cleanText(title).slice(0, 200),
    description: cleanText(description).slice(0, 2000),
    tags: tidyTags(tags),
    platformName: cleanText(platformName).slice(0, 60),
    author: cleanText(author).slice(0, 60),
    type: cleanText(type).slice(0, 20),
  };
  if (!input.title && !input.description && !input.tags.length) {
    return { summary: '', tags: [], source: 'local', model: 'none', empty: true };
  }
  const url = String(process.env.AI_SUMMARY_API_URL || '').trim();
  const apiKey = String(process.env.AI_SUMMARY_API_KEY || '').trim();
  const model = String(process.env.AI_SUMMARY_MODEL || 'gpt-4o-mini').trim() || 'gpt-4o-mini';
  if (getSettings().aiSummaryEnabled !== false && url) {
    const ctrl = new AbortController();
    const timeout = Math.max(3000, Number(process.env.AI_SUMMARY_TIMEOUT_MS) || 15000);
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const prompt = [
        '你是内容摘要助手。请阅读下面的视频/图文信息，输出 JSON：{"summary":"不超过120字的中文摘要","tags":["标签1","标签2"]}。',
        '要求：摘要客观、通顺、不编造原文没有的信息；标签 3-8 个，每个不超过 12 字；只输出 JSON。',
        '',
        `标题：${input.title || '（无）'}`,
        `平台：${input.platformName || '（未知）'}`,
        `作者：${input.author || '（未知）'}`,
        `类型：${input.type || '（未知）'}`,
        `原始标签：${input.tags.join('、') || '（无）'}`,
        `文案/简介：${input.description || '（无）'}`,
      ].join('\n');
      const payload = {
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: '你只输出严格合法的 JSON，不要输出解释或 Markdown。' },
          { role: 'user', content: prompt },
        ],
      };
      const headers = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetcher(url, { method: 'POST', headers, body: JSON.stringify(payload), signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json().catch(() => null);
      const content = json?.choices?.[0]?.message?.content ?? json?.output_text ?? json?.summary ?? '';
      const parsed = parseAiContent(content);
      if (parsed?.summary) {
        const merged = tidyTags([...input.tags, ...parsed.tags]);
        return { ...input, summary: parsed.summary, tags: merged, source: 'ai', model };
      }
      throw new Error('模型返回为空');
    } catch (e) {
      const local = localSummary(input);
      return { ...input, ...local, source: 'local-fallback', warning: `大模型调用失败，已使用本地摘要：${e?.name === 'AbortError' ? '请求超时' : (e?.message || '未知错误')}` };
    } finally {
      clearTimeout(timer);
    }
  }
  const local = localSummary(input);
  return { ...input, ...local };
}
