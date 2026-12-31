/**
 * 零依赖 PDF 生成器（纯 Node.js）：
 * - 使用 PDF 预定义中文 CMap（UniGB-UCS2-H + STSong-Light），无需嵌入字体文件即可输出中文；
 * - 支持标题、正文、自动换行与分页；生成标准 PDF 1.4（xref / trailer 完整）。
 */

function toHexText(str) {
  const s = String(str ?? '');
  let hex = 'FEFF'; // UTF-16BE BOM
  for (let i = 0; i < s.length; i++) {
    hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  }
  return `<${hex}>`;
}

function charUnits(ch) {
  const code = ch.codePointAt(0);
  if (code > 0x2e80) return 2; // CJK 宽字符
  return 1;
}

/** 按显示宽度折行（maxUnits：1 个 ASCII 字符 1 单位，CJK 字符 2 单位） */
export function wrapLine(text, maxUnits = 86) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    if (!raw) { out.push(''); continue; }
    let cur = '';
    let units = 0;
    for (const ch of raw) {
      const u = charUnits(ch);
      if (units + u > maxUnits && cur) {
        out.push(cur);
        cur = '';
        units = 0;
      }
      cur += ch;
      units += u;
    }
    if (cur) out.push(cur);
  }
  return out;
}

/**
 * 生成 PDF Buffer。
 * options: { title, subtitle, lines: string[] | {text, size?, bold?, gap?, rule?}[], footer, pageSize }
 */
export function buildPdf({ title = '', subtitle = '', lines = [], footer = '', headerRight = '' } = {}) {
  const PAGE_W = 595.28, PAGE_H = 841.89;
  const LEFT = 48, RIGHT = 48, TOP = 56, BOTTOM = 54;
  const items = [];
  if (title) {
    for (const l of wrapLine(title, 60)) items.push({ text: l, size: 18, gap: 22, title: true });
    items.push({ text: '', size: 6, gap: 8 });
  }
  if (subtitle) {
    for (const l of wrapLine(subtitle, 78)) items.push({ text: l, size: 9.5, gap: 14, muted: true });
    items.push({ text: '', size: 4, gap: 8 });
  }
  for (const row of lines) {
    const obj = typeof row === 'string' ? { text: row } : (row || {});
    if (obj.rule) { items.push({ rule: true, gap: 10 }); continue; }
    const size = Number(obj.size) || 10.5;
    const gap = Number(obj.gap) || (size + 6);
    const maxUnits = Math.max(30, Math.floor((PAGE_W - LEFT - RIGHT) / (size * 0.5)));
    const wrapped = obj.nowrap ? [String(obj.text ?? '')] : wrapLine(obj.text ?? '', maxUnits);
    for (const l of wrapped) {
      items.push({ text: l, size, gap, bold: Boolean(obj.bold), muted: Boolean(obj.muted), indent: Number(obj.indent) || 0 });
    }
  }

  // 分页
  const pages = [];
  let page = [];
  let y = PAGE_H - TOP;
  for (const it of items) {
    const h = it.rule ? 8 : (it.gap || 14);
    if (y - h < BOTTOM) {
      pages.push(page);
      page = [];
      y = PAGE_H - TOP;
    }
    if (it.rule) {
      page.push({ rule: true, y });
      y -= h;
    } else {
      page.push({ ...it, y });
      y -= h;
    }
  }
  if (page.length || !pages.length) pages.push(page);

  const pageCount = pages.length;
  const contentOf = (pg, idx) => {
    const cmds = [];
    // 页眉线
    cmds.push('0.75 w 0.72 0.76 0.74 RG');
    cmds.push(`${LEFT} ${PAGE_H - 38} m ${PAGE_W - RIGHT} ${PAGE_H - 38} l S`);
    if (headerRight) {
      cmds.push('0 0 0 rg');
      cmds.push(`BT /F1 8 Tf ${PAGE_W - RIGHT - 150} ${PAGE_H - 32} Td ${toHexText(headerRight)} Tj ET`);
    }
    for (const it of pg) {
      if (it.rule) {
        cmds.push('1 w 0.80 0.83 0.82 RG');
        cmds.push(`${LEFT} ${it.y + 3} m ${PAGE_W - RIGHT} ${it.y + 3} l S`);
        continue;
      }
      const gray = it.muted ? 0.38 : 0;
      cmds.push(`${gray} ${gray} ${gray} rg`);
      const font = it.title ? 18 : (it.bold ? 11 : it.size);
      cmds.push(`BT /F1 ${font.toFixed(1)} Tf ${LEFT + (it.indent || 0)} ${it.y.toFixed(1)} Td ${toHexText(it.text)} Tj ET`);
    }
    // 页脚
    const footText = `${footer || ''}    ${idx + 1} / ${pageCount}`.trim();
    cmds.push('0.45 0.45 0.45 rg');
    cmds.push('0.5 w 0.82 0.85 0.84 RG');
    cmds.push(`${LEFT} 38 m ${PAGE_W - RIGHT} 38 l S`);
    cmds.push(`BT /F1 8 Tf ${LEFT} 24 Td ${toHexText(footText)} Tj ET`);
    return cmds.join('\n');
  };

  // 对象：1 Catalog, 2 Pages, 3 Type0 Font, 4 CIDFont, 5 FontDescriptor, 6.. page/content
  const objects = [];
  const addObj = (body) => { objects.push(body); return objects.length; };
  addObj(null); // 1 catalog placeholder
  addObj(null); // 2 pages placeholder
  addObj('<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [4 0 R] >>');
  addObj('<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 5 0 R /DW 1000 >>');
  addObj('<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -254 /CapHeight 880 /StemV 93 >>');
  const pageNums = [];
  pages.forEach((pg, idx) => {
    const content = Buffer.from(contentOf(pg, idx), 'latin1');
    const contentNum = addObj(`<< /Length ${content.length} >>\nstream\n${content.toString('latin1')}\nendstream`);
    const pageNum = addObj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>`);
    pageNums.push(pageNum);
  });
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = `<< /Type /Pages /Kids [${pageNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pageNums.length} >>`;

  // 序列化（用 latin1 保留二进制安全：内容流里的 hex 全是 ASCII）
  const chunks = [];
  let offset = 0;
  const push = (s) => { const b = Buffer.from(s, 'latin1'); chunks.push(b); offset += b.length; };
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [0];
  objects.forEach((body, i) => {
    offsets.push(offset);
    push(`${i + 1} 0 obj\n${body}\nendobj\n`);
  });
  const xrefAt = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
  return Buffer.concat(chunks);
}
