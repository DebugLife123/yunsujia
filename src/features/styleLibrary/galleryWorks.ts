import { templates } from './inspirationTemplates';
import { catalogDirections } from './catalogDirections';
import { submissionImageUrl, type InspirationSubmission, type InspirationSubmissionMaterial } from '../../services/inspirationSubmissions';
import type { PlatformStyleCatalogItem } from '../../services/styleDirectory';
import type { DesignStyle } from '../../services/dataContracts';

export type Work = {
  id: string; title: string; source: '平台精选' | '认证企业' | '用户分享'; style: string; key?: DesignStyle;
  cover: string; images: string[]; description: string; company?: string; companyId?: string;
  materialLinks: InspirationSubmissionMaterial[]; tags: string[]; builtinReference?: boolean;
};
// Same browse category, but never rewrite the identifier used to generate the design.
const displayName = (name: string) => name === '中古风格' ? '中古风' : name;
export const featuredWorks: Work[] = templates.map(t => ({id:t.id, title:t.title, source:'平台精选', style:displayName(t.style), key:t.styleKey,
  cover:t.thumbnail || t.image, images:[t.image], description:t.analysis, tags:t.tags, materialLinks:[], builtinReference:!!t.referenceAssetId}));
const supported = new Set<string>([...templates.map(t => t.styleKey), ...Object.keys(catalogDirections)]);
export function submittedWork(s: InspirationSubmission, directory: PlatformStyleCatalogItem[]): Work {
  const catalog = directory.find(d => d.styleKey === s.style) || directory.find(d => d.styleName === s.style);
  const fallback = Object.entries(catalogDirections).find(([k, [n]]) => k === s.style || n === s.style);
  const preset = templates.find(t => t.styleKey === s.style || t.style === s.style);
  const rawKey = catalog?.styleKey || fallback?.[0] || preset?.styleKey;
  const images = [...s.images].sort((a,b) => a.position-b.position).map(i => submissionImageUrl(s.id,i.id));
  return {id:`submission-${s.id}`, title:s.title, source:s.submitterType === 'BUSINESS' ? '认证企业' : '用户分享',
    style:displayName(catalog?.styleName || fallback?.[1][0] || preset?.style || (/^[\w-]+$/.test(s.style) ? '未匹配风格' : s.style)),
    key:rawKey && supported.has(rawKey) ? rawKey as DesignStyle : undefined, cover:images[0], images, tags:[],
    description:s.description || '', company:s.companyName || undefined, companyId:s.companyId || undefined, materialLinks:s.materials};
}
