import { useState } from 'react';
import { apiUrl } from '../../services/apiBase';
import { styleCatalogByKey } from '../../services/styleCatalog';
import type { ProjectBudgetSummary, ProjectInquirySnapshot } from '../../services/inquiries';
import './projectInquiry.css';

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 });
const dataQualityLabels: Record<string, string> = { REFERENCE: '行业参考', PARTIAL: '部分企业报价', QUOTED: '企业报价', PACKAGE: '套餐计价' };

export const projectInquiryBudgetLabel = ({ totalLow, totalHigh }: Pick<ProjectBudgetSummary, 'totalLow' | 'totalHigh'>) =>
  `${currency.format(totalLow)} – ${currency.format(totalHigh)}`;

export function ProjectInquiryCover({ url, title }: { url: string | null; title: string }) {
  const [failed, setFailed] = useState(false);
  if (!url || failed) return <span className="project-inquiry-cover-empty">{failed ? '方案封面暂时无法加载' : '暂无方案封面'}</span>;
  return <img src={url.startsWith('/api/') ? apiUrl(url) : url} alt={title} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

export function ProjectInquirySummary({ snapshot }: { snapshot: ProjectInquirySnapshot }) {
  const { budget } = snapshot;
  return <div className="project-inquiry-snapshot">
    <div className="project-inquiry-cover"><ProjectInquiryCover key={snapshot.coverImageUrl} url={snapshot.coverImageUrl} title={`${snapshot.versionName}封面`} /></div>
    <dl className="project-inquiry-facts">
      <div><dt>项目</dt><dd>{snapshot.projectName}{snapshot.spaceType && ` · ${snapshot.spaceType}`}{snapshot.area != null && ` · ${snapshot.area} ㎡`}</dd></div>
      <div><dt>方案版本</dt><dd>V{snapshot.versionNumber} · {snapshot.versionName}{snapshot.style && <small>{Array.from(styleCatalogByKey.values()).find(item => item.key === snapshot.style)?.name || snapshot.style}</small>}</dd></div>
      <div><dt>预算快照</dt><dd>{projectInquiryBudgetLabel(budget)}<small>{new Date(budget.createdAt).toLocaleDateString('zh-CN')} · {[budget.styleName, dataQualityLabels[budget.dataQuality]].filter(Boolean).join(' · ') || '预算试算'}</small></dd></div>
    </dl>
  </div>;
}
