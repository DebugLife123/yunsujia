import type { DesignStyle } from '../../stores/appStore';
import { templates } from './inspirationTemplates';
import { catalogDirections } from './catalogDirections';

const styleNotes: Partial<Record<DesignStyle, string>> = {
  modern: '暖白 · 浅木 · 隐藏收纳',
  song: '深木 · 陶器 · 东方留白',
  smallAmerican: '奶油线框 · 橄榄绿 · 复古细节',
};
const reportDetails: Record<string, { subtitle: string; principles: { title: string; body: string }[]; notes: string[] }> = {
  modern: { subtitle: '明亮、克制且适合日常居住的现代空间', principles: [{ title: '统一基底', body: '以暖白墙面与浅木色建立连续、明亮的空间感。' }, { title: '收纳隐形', body: '整合柜体与简洁线条，减少视觉干扰并保持动线通畅。' }, { title: '自然采光', body: '优先保留窗边采光，让灯光作为柔和补充。' }], notes: ['效果图用于方案沟通，实际尺寸以现场测量为准。', '柜体、门窗及固定设施位置请在施工前复核。'] },
  song: { subtitle: '以木、陶与留白表达安静含蓄的东方居住气质', principles: [{ title: '疏朗留白', body: '控制装饰密度，以非对称陈设保留空间呼吸感。' }, { title: '自然材质', body: '结合深木、肌理墙面、石材与手作陶器，呈现温润层次。' }, { title: '当代宋韵', body: '提取宋式审美的克制气质，保持现代住宅的实用尺度。' }], notes: ['木作颜色与墙面肌理会受现场光线和材料批次影响。', '效果图不替代施工图，尺寸与结构需由专业人员复核。'] },
  smallAmerican: { subtitle: '温柔奶油色与复古线条结合的轻松居家方案', principles: [{ title: '经典线条', body: '以简洁线框门板和适度装饰线条建立复古基调。' }, { title: '温暖配色', body: '奶油白搭配橄榄绿、深木色与少量黄铜细节。' }, { title: '小户型友好', body: '优先考虑轻巧家具、整合收纳与清晰活动空间。' }], notes: ['复古线条与五金细节可按预算和现货情况调整。', '家具尺度、收纳容量与过道宽度请结合现场尺寸确认。'] },
};
const catalogOptions = Object.entries(catalogDirections).map(([key, [name, direction]]) => ({
  id: `catalog-${key}`, styleKey: key as keyof typeof catalogDirections, style: name, analysis: direction, prompt: direction,
  category: '全屋', title: name, image: '', tags: [], ruleItems: [], materials: [], palette: [],
}));
export const styleOptions = [...templates, ...catalogOptions as typeof templates].map((template) => ({ ...template, key: template.styleKey, name: template.style, note: styleNotes[template.styleKey] ?? template.style, details: reportDetails[template.styleKey] ?? { subtitle: template.analysis, principles: template.ruleItems.map((item) => ({ title: item.label, body: item.value })), notes: ['效果图用于方案沟通，实际尺寸、材质与结构请结合现场复核。'] } }));
