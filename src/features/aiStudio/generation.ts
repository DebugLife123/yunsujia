export const ratios = ['自动', '3:2', '2:3', '16:9', '9:16', '4:3', '3:4', '1:1', '21:9'] as const;
export type Generation = {
  model?: string;
  ratio: (typeof ratios)[number];
  resolution: '1k' | '2k';
  count: 1 | 2 | 3;
  transparent: boolean;
};
export const defaults: Generation = { ratio: '自动', resolution: '1k', count: 1, transparent: false };
export function aspect(ratio: Generation['ratio']) {
  if (ratio === '自动') return 1;
  const [w, h] = ratio.split(':').map(Number);
  return w / h;
}
export function summary(g: Generation) {
  return `${g.ratio} · ${g.resolution} · ${g.count}张${g.transparent ? ' · 透明' : ''}`;
}
