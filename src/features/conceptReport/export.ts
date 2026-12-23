import type { ConceptDocument, Element, ReportInput } from './document';
import { buildConceptDocument } from './document';
import { readGenerationImage } from '../../services/workspaceData';
import { safeReportFilename } from './scope';

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
export function slideSvg(slide: ConceptDocument['slides'][number]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">${slide.elements.map(e => {
    if (e.kind === 'rect') return `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="${e.color}" opacity="${e.opacity ?? 1}"/>`;
    if (e.kind === 'image') return `<image x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" href="${escape(e.src)}" preserveAspectRatio="xMidYMid meet"/>`;
    return `<text fill="${e.color}" font-family="Microsoft YaHei,PingFang SC,sans-serif" font-size="${e.size}" font-weight="${e.bold ? 600 : 400}">${e.text.split('\n').map((line, i) => `<tspan x="${e.x}" y="${e.y + e.size + i * e.size * 1.35}">${escape(line)}</tspan>`).join('')}</text>`;
  }).join('')}</svg>`;
}
export async function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const im = new Image(); im.onload = () => resolve(im); im.onerror = () => reject(new Error('汇报图片无法加载，请返回工作台检查图片。')); im.src = src; });
}
function canvas(width: number, height: number) {
  const c = document.createElement('canvas'); c.width = width; c.height = height;
  const context = c.getContext('2d'); if (!context) throw new Error('浏览器无法创建汇报画布');
  return { c, context };
}
/** Resolve all images before enabling export: failed assets never silently become blank pages. */
export async function prepareDocument(input: ReportInput): Promise<ConceptDocument> {
  if (!input.planAnnotationUrl) throw new Error('平面解析图尚未准备完成，暂不能导出汇报。');
  const doc = buildConceptDocument(input);
  const sources = new Map<string, Promise<HTMLImageElement>>();
  const source = (url: string) => {
    if (!sources.has(url)) sources.set(url, (async () => {
      const resolved = await readGenerationImage(url);
      try {
        const response = await fetch(resolved);
        if (!response.ok) throw new Error('汇报素材读取失败，请重试。');
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) throw new Error('汇报素材不是有效图片。');
        const local = URL.createObjectURL(blob);
        try { return await loadImage(local); } finally { URL.revokeObjectURL(local); }
      } finally { if (resolved !== url && resolved.startsWith('blob:')) URL.revokeObjectURL(resolved); }
    })());
    return sources.get(url)!;
  };
  const processed = new Map<string, Promise<string>>();
  for (const slide of doc.slides) {
    for (const e of slide.elements) {
      if (e.kind !== 'image') continue;
      const key = JSON.stringify([e.src, e.crop, slide.title === '平面图解析']);
      if (!processed.has(key)) processed.set(key, (async () => {
        const im = await source(e.src);
        const b = e.crop;
        const sw = im.naturalWidth * (b?.width || 1), sh = im.naturalHeight * (b?.height || 1);
        const scale = Math.min(1, 1800 / Math.max(sw, sh));
        const { c, context } = canvas(Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale)));
        context.fillStyle = '#F4F2ED'; context.fillRect(0, 0, c.width, c.height);
        context.drawImage(im, (b?.x || 0) * im.naturalWidth, (b?.y || 0) * im.naturalHeight, sw, sh, 0, 0, c.width, c.height);
        return c.toDataURL('image/png');
      })());
      e.src = await processed.get(key)!; delete e.crop;
    }
  }
  return doc;
}
export async function slidePng(slide: ConceptDocument['slides'][number]) {
  const url = URL.createObjectURL(new Blob([slideSvg(slide)], { type: 'image/svg+xml;charset=utf-8' }));
  try { const im = await loadImage(url); const { c, context } = canvas(1920, 1080); context.drawImage(im, 0, 0, 1920, 1080); return c.toDataURL('image/png'); }
  finally { URL.revokeObjectURL(url); }
}
export async function exportConceptPdf(doc: ConceptDocument) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: [960, 540], compress: true });
  pdf.setProperties({ title: `${doc.projectName} · 概念汇报`, subject: '概念示意，非施工依据', creator: '云速佳' });
  for (let i = 0; i < doc.slides.length; i++) {
    if (i) pdf.addPage([960, 540], 'landscape');
    pdf.addImage(await slidePng(doc.slides[i]), 'PNG', 0, 0, 960, 540, undefined, 'FAST');
  }
  pdf.save(safeReportFilename(doc.projectName) + '.pdf');
}
export async function exportConceptPpt(doc: ConceptDocument) {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const ppt = new PptxGenJS(); ppt.layout = 'LAYOUT_WIDE'; ppt.author = '云速佳'; ppt.title = doc.projectName; ppt.subject = '概念示意，非施工依据';
  ppt.theme = { headFontFace: 'Microsoft YaHei', bodyFontFace: 'Microsoft YaHei' };
  const box = (e: Element) => ({ x: e.x / 120, y: e.y / 120, w: e.w / 120, h: e.h / 120 });
  for (const page of doc.slides) {
    const slide = ppt.addSlide(); slide.addNotes(page.notes);
    for (const e of page.elements) {
      if (e.kind === 'rect') slide.addShape(ppt.ShapeType.rect, { ...box(e), line: { transparency: 100 }, fill: { color: e.color.slice(1), transparency: (1 - (e.opacity ?? 1)) * 100 } });
      else if (e.kind === 'image') {
        const im = await loadImage(e.src); const scale = Math.min(e.w / im.naturalWidth, e.h / im.naturalHeight);
        const w = im.naturalWidth * scale, h = im.naturalHeight * scale;
        slide.addImage({ data: e.src, x: (e.x + (e.w - w) / 2) / 120, y: (e.y + (e.h - h) / 2) / 120, w: w / 120, h: h / 120, altText: e.alt });
      }
      else slide.addText(e.text, { ...box(e), h: e.h / 120 + .06, margin: 0, fontFace: 'Microsoft YaHei', fontSize: e.size * .6, color: e.color.slice(1), bold: e.bold, breakLine: false, valign: 'top', lineSpacingMultiple: 1.1, paraSpaceAfter: 0, fit: 'shrink' });
    }
  }
  await ppt.writeFile({ fileName: safeReportFilename(doc.projectName) + '.pptx' });
}
