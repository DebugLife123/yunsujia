import { Link } from 'react-router-dom';
import type { ProjectCompanyQuote, ProjectInquiryLink } from '../../services/inquiries';
import { consultationUrl, projectQuoteExpired } from './projectProgressLinks';

type Props = {
  versions: number;
  budgetCount: number;
  budgetState: 'loading' | 'ready' | 'error';
  inquiries: ProjectInquiryLink[] | null;
  quotes: ProjectCompanyQuote[] | null;
  historyError: boolean;
  quotesError: boolean;
  editUrl: string;
  budgetUrl: string;
  openInquiry: () => void;
  openQuoteComparison: () => void;
};

const quantity = (count: number | undefined, unit: string, empty: string) =>
  count === undefined ? '读取中' : count ? `${count} ${unit}` : empty;

function nextAction(props: Props, proposed: ProjectInquiryLink | undefined, confirmed: ProjectInquiryLink | undefined,
                    activeQuotes: ProjectCompanyQuote[], activeInquiry: ProjectInquiryLink | undefined) {
  if (proposed) {
    const future = proposed.siteVisitAt && Date.parse(`${proposed.siteVisitAt}+08:00`) > Date.now();
    return <Link className="detail-button primary" to={consultationUrl(proposed.id, 'visit')}>
      {future ? '确认量房时间' : '调整量房时间'}
    </Link>;
  }
  if (confirmed) return <Link className="detail-button primary" to={consultationUrl(confirmed.id, 'visit')}>查看量房安排</Link>;
  if (activeQuotes.length > 1) return <button type="button" className="detail-button primary" onClick={props.openQuoteComparison}>对比报价</button>;
  if (activeQuotes.length === 1) return <Link className="detail-button primary" to={consultationUrl(activeQuotes[0].inquiryId, 'quote')}>查看报价</Link>;
  if (activeInquiry) return <Link className="detail-button primary" to={consultationUrl(activeInquiry.id)}>查看咨询</Link>;
  if (props.quotes?.length) return <button type="button" className="detail-button primary" onClick={props.openQuoteComparison}>查看报价记录</button>;
  if (!props.versions) return <Link className="detail-button primary" to={props.editUrl}>完善设计方案</Link>;
  if (props.budgetState === 'ready' && !props.budgetCount) return <Link className="detail-button primary" to={props.budgetUrl}>去做预算</Link>;
  if (props.budgetCount > 0 && props.inquiries && props.quotes) {
    return <button type="button" className="detail-button primary" onClick={props.openInquiry}>发起询价</button>;
  }
}

export default function ProjectProgress(props: Props) {
  const { versions, budgetCount, budgetState, inquiries, quotes, historyError, quotesError } = props;
  const proposed = inquiries?.find((item) => item.siteVisitStatus === 'PROPOSED' && item.status !== 'CLOSED');
  const confirmed = inquiries?.find((item) => item.siteVisitStatus === 'CONFIRMED');
  const requested = inquiries?.find((item) => item.siteVisitStatus === 'REQUESTED' && item.status !== 'CLOSED');
  const activeInquiry = inquiries?.find((item) => item.status !== 'CLOSED');
  const activeQuotes = quotes?.filter(({ quote }) => !projectQuoteExpired(quote.validUntil)) ?? [];
  const visitLabel = proposed ? '待确认时间' : confirmed ? '时间已确认' : requested ? '等待企业确认'
    : inquiries?.some((item) => item.siteVisitStatus) ? '会话已完成' : '未预约';
  const steps = [
    { title: '设计方案', detail: quantity(versions, '个版本', '未保存'), state: versions ? 'complete' : 'idle' },
    { title: '装修预算', detail: budgetState === 'error' ? '读取失败' : quantity(budgetState === 'ready' ? budgetCount : undefined, '份快照', '未保存'), state: budgetCount ? 'complete' : 'idle' },
    { title: '企业询价', detail: historyError && !inquiries ? '读取失败' : quantity(inquiries?.length, '条记录', '未询价'), state: inquiries?.length ? 'complete' : 'idle' },
    { title: '企业报价', detail: quotesError && !quotes ? '读取失败' : quantity(quotes?.length, '家企业', '未收到'), state: quotes?.length ? 'complete' : 'idle' },
    { title: '上门量房', detail: historyError && !inquiries ? '读取失败' : inquiries ? visitLabel : '读取中', state: proposed ? 'action' : confirmed ? 'complete' : requested ? 'waiting' : 'idle' },
  ];

  return <section className="project-progress" aria-labelledby="project-progress-title">
    <header>
      <h3 id="project-progress-title">项目进度</h3>
      {nextAction(props, proposed, confirmed, activeQuotes, activeInquiry)}
    </header>
    <ul>{steps.map(({ title, detail, state }) => <li key={title} data-state={state}>
      <span className="project-progress-mark" aria-hidden="true" />
      <div><strong>{title}</strong><span>{detail}</span></div>
    </li>)}</ul>
  </section>;
}
