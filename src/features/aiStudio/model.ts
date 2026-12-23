import { createId } from '../../utils/id';
import daylight from './media/daylight.webp';
import cream from './media/cream.webp';
import walnut from './media/walnut.webp';
import nordic from './media/nordic.webp';
import linen from './media/linen.webp';
import reading from './media/reading.webp';
import kitchen from './media/kitchen.webp';
import lounge from './media/lounge.webp';
import { defaults, type Generation } from './generation';

export const base = '/ai-studio';
export const image = { daylight, cream, walnut, nordic, linen, reading, kitchen, lounge };
export type Scene = keyof typeof image;
export const ideas: {
  scene: Scene;
  title: string;
  space: string;
  style: string;
  material: string;
  prompt: string;
  palette: string[];
}[] = [
  {
    scene: 'daylight',
    title: '日光里的原木客厅',
    space: '客厅',
    style: '自然原木',
    material: '浅橡木 · 棉麻',
    prompt: '想要一个自然原木的客厅，浅橡木配米色棉麻沙发，让午后的自然光照进来。',
    palette: ['#bca47e', '#e5dece', '#797f6c'],
  },
  {
    scene: 'cream',
    title: '奶油色的弧形会客厅',
    space: '客厅',
    style: '奶油暖调',
    material: '微水泥 · 柔软织物',
    prompt: '设计一个奶油暖调的客厅，用弧形门洞和柔软的织物，营造放松的氛围。',
    palette: ['#e8dcc2', '#c7ac87', '#9c8167'],
  },
  {
    scene: 'walnut',
    title: '胡桃木与东方留白',
    space: '客厅',
    style: '东方雅致',
    material: '胡桃木 · 格栅',
    prompt: '一个东方雅致的客厅，用胡桃木格栅和大面积留白，让空间安静克制。',
    palette: ['#9d795b', '#d7c9b5', '#625344'],
  },
  {
    scene: 'nordic',
    title: '晨光落在亚麻床边',
    space: '卧室',
    style: '北欧简约',
    material: '亚麻 · 白橡木',
    prompt: '设计一个北欧简约的卧室，亚麻床品、白橡木和轻薄窗帘，保留明亮采光。',
    palette: ['#dbcdaf', '#ac936e', '#ede8df'],
  },
  {
    scene: 'reading',
    title: '午后一角的阅读时光',
    space: '书房',
    style: '自然原木',
    material: '木作 · 粗织布',
    prompt: '想要一个自然原木的书房，靠窗做阅读长椅，保留整面木质书架。',
    palette: ['#aa9174', '#d7c9b5', '#706658'],
  },
  {
    scene: 'kitchen',
    title: '为日常留白的厨房',
    space: '厨房',
    style: '现代简约',
    material: '浅石材 · 白蜡木',
    prompt: '想设计一个现代简约的厨房，浅石材搭配白蜡木，台面整洁，保留自然光。',
    palette: ['#e8e7de', '#b7ad9a', '#898982'],
  },
];
export const spaces = ['客厅', '卧室', '书房', '厨房', '餐厅'];
export const styles = ['现代简约', '自然原木', '奶油暖调', '东方雅致', '北欧简约'];
export const moods = ['明亮通透', '柔和温暖', '安静沉稳'];
export type Brief = { space: string; style: string; mood: string; notes: string };
export type Message = { who: 'user' | 'assistant'; text: string; referenceImage?: ReferenceImage; source?: 'model'; editResultId?: string };
export type Result = {
  id: string;
  generationJobId?: string;
  generationPrompt?: string;
  generation?: Generation;
  scene: Scene;
  brief: Brief;
  parent?: string;
  /** Number of conversation messages shown before this generated result. */
  messageIndex?: number;
  favorite: boolean;
  project?: string;
  /** 正式项目 ID；project 只保留用于兼容旧的本地预览记录。 */
  projectId?: string;
  date: string;
  /** Business sessions may later provide a stored asset URL; fixtures remain the fallback. */
  imageUrl?: string;
  referenceImage?: ReferenceImage;
};
export type ReferenceImage = { url: string; label: string };
export type Session = {
  generation?: Generation;
  id: string;
  title: string;
  date: string;
  messages: Message[];
  brief: Brief;
  results: Result[];
  referenceImage?: ReferenceImage;
};
export const uid = createId;
export const today = () => new Date().toISOString();
export const fmt = (s: string) => new Date(s).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
export function extract(text: string, hasReferenceImage = false): Brief {
  return {
    space: spaces.find((x) => text.includes(x)) || '',
    style:
      styles.find((x) => text.includes(x)) ||
      (/原木/.test(text) ? '自然原木' : /奶油/.test(text) ? '奶油暖调' : ''),
    mood: hasReferenceImage ? '' : /明亮|通透/.test(text)
      ? moods[0]
      : /温暖|温馨|柔和/.test(text)
        ? moods[1]
        : /安静|沉稳/.test(text)
          ? moods[2]
          : '',
    notes: text,
  };
}
export function newSession(text: string, generation: Generation = defaults, referenceImage?: ReferenceImage): Session {
  const brief = extract(text, Boolean(referenceImage));
  return {
    generation,
    id: uid(),
    title: brief.space ? `${brief.style || '我的'}${brief.space}` : text.slice(0, 15),
    date: today(),
    brief,
    messages: [{ who: 'user', text, referenceImage }],
    results: [],
    referenceImage,
  };
}
export function fixture(s: Session, b: Brief, offset = 0): Scene {
  const choices: Scene[] =
    b.space === '卧室'
      ? ['nordic', 'linen']
      : b.space === '厨房'
        ? ['kitchen']
        : b.space === '书房'
          ? ['reading']
          : b.style === '奶油暖调'
            ? ['cream', 'daylight', 'lounge']
            : b.style === '东方雅致'
              ? ['walnut', 'reading']
              : ['daylight', 'lounge', 'cream', 'walnut'];
  return choices[(s.results.length + offset) % choices.length];
}
export function sample(): Session {
  const s = newSession(ideas[0].prompt);
  s.id = 'sample-daylight';
  s.title = '日光里的原木客厅';
  const make = (id: string, scene: Scene): Result => ({
    id,
    scene,
    brief: { ...s.brief },
    favorite: false,
    date: s.date,
  });
  s.results = [make('sample-1', 'daylight'), make('sample-2', 'lounge')];
  return s;
}
export const previewStore = 'jyz:isolated-ui-preview:v1';
export function restore(): Session[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(previewStore) || 'null');
    if (
      Array.isArray(saved) &&
      saved.every(
        (s) => typeof s.id === 'string' && s.brief && Array.isArray(s.messages) && Array.isArray(s.results),
      )
    )
      return saved;
  } catch {
    /* Storage disabled: use memory. */
  }
  return [sample()];
}
