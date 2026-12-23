import { planRoutes, zoneColors, zoneDescription } from './planAnalysis.ts';
import { reportAvailability } from './availability.ts';
import type { IdentifiedRoom } from '../../services/aiClient';
import type { StructureReview } from '../designQuality/structureReview.ts';
import { roomKind } from './scope.ts';

export type ReportStyle = { name: string; palette: string[]; paletteColors?: string[]; materials: string[]; analysis?: string; note?: string; image?: string; details?: { principles: { title: string; body: string }[] } };
export type ReportInput = {
  projectName: string; floorPlan: string; planAnnotationUrl?: string; publicAnalysisUrl?: string; rooms: IdentifiedRoom[]; selectedRooms: string[];
  results: { name: string; imageUrl: string; review?: StructureReview }[]; style: ReportStyle;
};
export type Box = { x: number; y: number; w: number; h: number };
export type Element = Box & ({ kind: 'text'; text: string; size: number; color: string; bold?: boolean } | { kind: 'rect'; color: string; opacity?: number } | { kind: 'image'; src: string; fit?: 'contain' | 'cover'; crop?: NonNullable<IdentifiedRoom['bounds']>; alt: string });
export type ReportSlide = { title: string; elements: Element[]; notes: string };
export type ConceptDocument = { projectName: string; slides: ReportSlide[]; complete: boolean; missing: string[]; accepted: string[]; omitted: string[]; warnings: string[] };
const C = { paper: '#F4F2ED', hero: '#E9E8DF', ink: '#292B28', muted: '#65685F', green: '#68775E', dark: '#292D29' };
export const disclaimer = '概念示意，非施工依据';
const short = (s: string, max = 100) => s.length > max ? s.slice(0, max - 1) + '…' : s;
/** Layout uses deterministic character wrapping in a shared 1600×900 coordinate system. */
export function wrapText(text: string, width: number, size: number): string[] {
  const lines: string[] = [];
  for (const p of text.split('\n')) {
    let line = '', used = 0;
    for (const c of p) {
      const n = c.codePointAt(0)! <= 255 ? .62 : 1;
      if (used + n > width / size && line) {
        // Keep closing punctuation with the preceding character, not alone on a new line.
        const chars = Array.from(line);
        const carry = /[，。；：！？、）》」』】…,.!?;:)]/.test(c) && chars.length > 1 ? chars.pop()! : '';
        lines.push(chars.join('')); line = carry; used = carry ? (carry.codePointAt(0)! <= 255 ? .62 : 1) : 0;
      }
      line += c; used += n;
    }
    lines.push(line);
  }
  return lines;
}
export function normalizedBounds(bounds?: IdentifiedRoom['bounds']): NonNullable<IdentifiedRoom['bounds']> | undefined {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return;
  if (bounds.x < 0 || bounds.y < 0 || bounds.width <= 0 || bounds.height <= 0 || bounds.x + bounds.width > 1.001 || bounds.y + bounds.height > 1.001) return;
  return bounds;
}
export function buildConceptDocument(input: ReportInput): ConceptDocument {
  const { floorPlan, planAnnotationUrl, rooms, selectedRooms, style } = input;
  const projectName = input.projectName.trim() || '未命名项目';
  const q = reportAvailability(input.results, selectedRooms);
  if (!q.canReport) throw new Error('尚未生成图片，请返回工作台重试。');
  // Historical/unselected images must never leak into the newly agreed scope.
  const accepted = q.rooms.filter(r => selectedRooms.includes(r.name));
  const missing = q.missing;
  const omitted = rooms.filter(r => !selectedRooms.includes(r.name)).map(r => r.name);
  const slides: ReportSlide[] = [];
  const rect = (s: ReportSlide, x: number, y: number, w: number, h: number, color: string, opacity?: number) => s.elements.push({ kind: 'rect', x, y, w, h, color, opacity });
  const text = (s: ReportSlide, t: string, x: number, y: number, w: number, size = 25, color = C.ink, bold = false) => {
    const lines = wrapText(t, w, size);
    s.elements.push({ kind: 'text', text: lines.join('\n'), x, y, w, h: lines.length * size * 1.35, size, color, bold });
  };
  const image = (s: ReportSlide, src: string, x: number, y: number, w: number, h: number, alt: string, crop?: IdentifiedRoom['bounds']) => {
    if (src) s.elements.push({ kind: 'image', src, x, y, w, h, alt, fit: 'contain', crop: normalizedBounds(crop) });
  };
  const page = (title: string, dark = false) => {
    const s: ReportSlide = { title, elements: [], notes: `${projectName} / ${style.name}。${disclaimer}。未出图空间：${omitted.join('、') || '无'}。待补齐：${missing.join('、') || '无'}。` };
    rect(s, 0, 0, 1600, 900, dark ? C.dark : C.paper);
    if (title) text(s, title, 64, 94, 1465, 46, dark ? '#FFFFFF' : C.ink);
    text(s, `${missing.length ? '部分空间汇报 · ' : ''}${disclaimer}`, 64, 850, 1300, 17, dark ? '#D5DFD2' : C.muted);
    slides.push(s); return s;
  };
  let s = page('');
  rect(s, 0, 85, 560, 745, C.hero);
  text(s, '全屋概念设计方案', 64, 158, 440, 25, C.green);
  text(s, projectName, 64, 225, 430, projectName.length > 24 ? 34 : projectName.length > 12 ? 46 : 66);
  text(s, style.name, 64, 493, 430, 30, C.green);
  text(s, short(style.materials.join(' · ') || style.note || '材质方向', 55), 64, 552, 430, 23, C.muted);
  image(s, floorPlan, 64, 664, 190, 147, '原始户型缩略图');
  text(s, `出图空间 ${selectedRooms.length} 个\n${missing.length ? `${missing.length} 个待补齐` : '本次范围已完成'}`, 285, 694, 220, 23, C.green);
  if (!q.cover) text(s, '鸟瞰暂未生成，可返回工作台重试', 700, 430, 700, 28, C.muted);
  image(s, q.cover?.imageUrl || '', 602, 170, 930, 615, '全屋鸟瞰总览');
  text(s, '全屋鸟瞰总览', 602, 105, 900, 26, C.green);
  const contents = page('汇报目录');
  s = page('平面图解析');
  if (planAnnotationUrl) image(s, planAnnotationUrl, 64, 190, 840, 620, '原图标注 · 功能分区与示意动线');
  else text(s, '平面解析图正在自动准备', 180, 450, 650, 28, C.muted);
  s.notes += '图像模型在原始户型图上绘制分区色和动线，生成后纳入汇报；图面上下左右不代表地理朝向，非施工定位。';
  const zones = [['公共区', 'public'], ['卧室区', 'bedroom'], ['厨卫区', 'service']] as const;
  zones.forEach(([label, kind], i) => {
    const y = 207 + i * 124;
    rect(s, 954, y + 4, 18, 18, zoneColors[kind]);
    text(s, label, 990, y, 540, 28, C.ink, true);
    text(s, short(zoneDescription(rooms, kind), 52), 954, y + 45, 575, 22, C.muted);
  });
  rect(s, 954, 575, 580, 1, '#D8D8CF');
  text(s, '日常动线', 954, 600, 575, 28, C.ink, true);
  planRoutes(rooms).forEach((route, i) => {
    const y = 660 + i * 58;
    rect(s, 954, y + 12, 32, 3, route.color);
    text(s, route.label, 1001, y, 76, 23, C.ink, true);
    text(s, short(route.text, 28), 1092, y, 438, 21, C.muted);
  });
  text(s, '基于原始户型图自动绘制功能分区与日常动线；墙体、门窗及尺寸以原始图纸为准。', 64, 812, 1450, 17, C.muted);
  s = page('设计理念与风格定调');
  if (style.image) { image(s, style.image, 64, 205, 695, 535, '风格参考，非本户型效果图'); text(s, '风格意向参考 · 非本户型效果图', 64, 761, 695, 19, C.muted); }
  else { text(s, style.name, 85, 260, 640, 54, C.green); text(s, short(style.analysis || style.note || '沿用所选风格的材质与配色方向。', 150), 85, 385, 640, 29, C.muted); }
  text(s, style.name, 825, 210, 700, 42);
  const principles = style.details?.principles?.slice(0, 3) || [{ title: '统一材质', body: style.materials.join('、') }, { title: '保留原有格局', body: '不为画面效果移动墙体与门窗。' }, { title: '分空间表达', body: '按本次出图范围展示各空间效果，玄关结合全屋总览与平面解析说明。' }];
  principles.forEach((p, i) => { text(s, short(p.title, 24), 825, 305 + i * 145, 700, 28, C.green, true); text(s, short(p.body, 75), 825, 355 + i * 145, 700, 23, C.muted); });
  const publicRooms = accepted.filter(r => roomKind(r.name) !== 'bedroom');
  const bedrooms = accepted.filter(r => roomKind(r.name) === 'bedroom');
  s = page('公共区与重点空间');
  if (!publicRooms.length) { image(s, floorPlan, 64, 215, 850, 570, '原始平面图'); text(s, '本次未交付公共区效果图', 980, 266, 550, 32, C.green); text(s, '以原始平面说明功能关系，不用其他房间图片替代。', 980, 350, 550, 26, C.muted); }
  publicRooms.forEach((r, i) => {
    if (i) s = page(`补充重点空间｜${r.name}`);
    image(s, r.imageUrl, 64, 205, 1010, 605, r.name);
    text(s, r.name, 1130, 208, 400, 30, C.green, true);
    const room = rooms.find(room => room.name === r.name);
    image(s, floorPlan, 1130, 277, 400, 300, `${r.name}平面依据`, room?.bounds);
    text(s, short(room?.description || '空间功能与位置以原图为准。', 92), 1130, 602, 400, 23, C.muted);
  });
  const analysisRoom = publicRooms.find(r => roomKind(r.name) === 'public');
  if (analysisRoom && input.publicAnalysisUrl) {
    s = page('公共区空间爆炸分析');
    rect(s, 600, 184, 936, 642, '#FFFFFF');
    image(s, input.publicAnalysisUrl, 616, 192, 904, 626, `${analysisRoom.name}家具、材质与配色爆炸分析`);
    text(s, analysisRoom.name, 64, 208, 480, 32, C.green, true);
    image(s, analysisRoom.imageUrl, 64, 275, 480, 325, `${analysisRoom.name}原效果图对照`);
    text(s, '从空间效果到家居搭配', 64, 634, 480, 26, C.ink, true);
    text(s, '家具与功能 · 中英文标注\n材质纹理 · 右侧缩略图\n空间配色 · 色卡参考', 64, 687, 480, 23, C.muted);
    s.notes += '基于本版本公共区效果图生成的搭配拆解示意；材质与颜色为视觉参考。';
  }
  const bedPages = Math.max(1, Math.ceil(bedrooms.length / 3));
  for (let k = 0; k < bedPages; k++) {
    s = page(k ? '卧室区｜续页' : '卧室区｜平面与效果对照');
    const batch = bedrooms.slice(k * 3, k * 3 + 3);
    if (!batch.length) { image(s, floorPlan, 64, 205, 850, 600, '原始平面图'); text(s, '本次暂无卧室效果图', 980, 280, 550, 32, C.green); text(s, '未生成的卧室保留说明，可返回工作台重试。', 980, 375, 550, 26, C.muted); }
    const width = batch.length === 1 ? 920 : batch.length === 2 ? 710 : 470;
    batch.forEach((r, i) => {
      const x = 64 + i * (width + 30); const room = rooms.find(room => room.name === r.name);
      image(s, r.imageUrl, x, 205, width, 285, r.name);
      text(s, short(r.name, 25), x, 505, width, 25, C.ink, true);
      image(s, floorPlan, x, 587, 175, 200, `${r.name}平面依据`, room?.bounds);
      text(s, '平面布置', x + 195, 588, width - 195, 23, C.green, true);
      text(s, short(room?.description || '沿用原图房间位置；用材延续全屋风格。', batch.length > 2 ? 53 : 90), x + 195, 640, width - 195, 21, C.muted);
    });
  }
  s = page('材质与家具｜延续全屋的统一感');
  text(s, '全屋配色', 64, 210, 680, 30, C.green, true);
  const palette = (style.paletteColors || style.palette).map((color, i) => ({ color, label: style.palette[i] || color })).filter(({ color }) => /^#[0-9a-f]{6}$/i.test(color)).slice(0, 6);
  if (!palette.length) text(s, '所选风格暂无色卡，待补充。', 64, 290, 680, 25, C.muted);
  palette.forEach(({ color: c, label }, i) => { const x = 64 + i % 3 * 230, y = 280 + Math.floor(i / 3) * 190; rect(s, x, y, 205, 110, c); text(s, short(label, 16), x, y + 128, 210, 20, C.muted); });
  text(s, '材质方向', 64, 693, 680, 28, C.green, true);
  text(s, short(style.materials.join(' · ') || '材质搭配', 60), 64, 742, 680, 23, C.muted);
  const advice = [['公共区', '家具体量需结合实际通行；不因减少视图而改变原有隔墙。'], ['卧室', '床具、衣柜与门扇开启空间一并核对，延续全屋材质。'], ['厨卫与玄关', '厨卫结合效果图核对用材，玄关结合全屋总览与平面解析说明收纳。'], ['选型边界', '色卡以实物样板为准；未确认尺寸、品牌、型号与报价。']];
  advice.forEach(([a, b], i) => { text(s, a, 840, 220 + i * 145, 680, 28, C.green, true); text(s, b, 840, 270 + i * 145, 680, 24, C.muted); });
  s = page('全屋回顾｜平面与鸟瞰对照');
  text(s, '原始户型 · 格局依据', 64, 207, 700, 28, C.green);
  text(s, '全屋鸟瞰 · 同一版本复用', 825, 207, 700, 28, C.green);
  image(s, floorPlan, 64, 275, 700, 480, '原始户型'); image(s, q.cover?.imageUrl || '', 825, 275, 700, 480, '全屋鸟瞰');
  text(s, short(`本次交付：${accepted.map(r => r.name).join('、')}。${missing.length ? `待补齐：${missing.join('、')}。` : ''}`, 150), 64, 780, 1460, 23, C.muted);
  s = page('下一步，确认设计方向', true);
  text(s, short(projectName, 60), 64, 224, 1460, 34, '#D5DFD2');
  const ending = [['风格与配色', `是否保留「${style.name}」的材质与配色方向？`], ['交付范围', missing.length ? `待补齐：${missing.join('、')}。当前为部分空间汇报。` : '本次选定空间已完成，不代表每个识别空间均已出图。'], ['进一步确认', '门窗、主要连接、现场尺寸和材料样板需确认后再深化。']];
  ending.forEach(([a, b], i) => { text(s, `0${i + 1}`, 64 + i * 500, 381, 460, 34, '#D5DFD2'); text(s, a, 64 + i * 500, 450, 460, 30, '#FFFFFF', true); text(s, short(b, 90), 64 + i * 500, 518, 460, 25, '#D5DFD2'); });
  text(s, short(`仅平面与功能说明：${omitted.join('、') || '无其他识别空间'}。`, 140), 64, 736, 1460, 23, '#D5DFD2');
  // Contents and pagination derive from actual pages; >3 bedrooms get continuation pages, never disappear.
  const chapters = slides.slice(2).map((p, i) => `${String(i + 3).padStart(2, '0')}  ${p.title}`);
  chapters.forEach((t, i) => text(contents, short(t, 36), 64 + (i % 2) * 770, 220 + Math.floor(i / 2) * Math.min(125, 550 / Math.ceil(chapters.length / 2)), 715, chapters.length > 14 ? 22 : 29, C.green));
  slides.forEach((p, i) => text(p, `${String(i + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`, 1410, 41, 145, 19, i === slides.length - 1 ? '#D5DFD2' : C.muted));
  return { projectName, slides, complete: missing.length === 0, missing, accepted: accepted.map(r => r.name), omitted, warnings: q.warnings };
}

