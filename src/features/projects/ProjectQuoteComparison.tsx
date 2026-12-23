import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ProjectCompanyQuote } from '../../services/inquiries';
import { consultationUrl, projectQuoteExpired } from './projectProgressLinks';
import { projectInquiryBudgetLabel } from './ProjectInquirySummary';
import './projectQuoteComparison.css';

const money = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 });
const snapshotDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' });
const dateLabel = (isoDate: string) => isoDate.replaceAll('-', '/');

export default function ProjectQuoteComparison({ projectName, quotes, loading, error, refresh }: {
  projectName: string;
  quotes: ProjectCompanyQuote[] | null;
  loading: boolean;
  error: boolean;
  refresh: () => void;
}) {
  const headingId = useId();
  const [selection, setSelection] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const selected = selection.flatMap((id) => quotes?.find(({ companyId }) => companyId === id) ?? []);
  const selectedIds = selected.map(({ companyId }) => companyId);
  const comparing = open && selected.length >= 2;

  const toggle = (id: string) => {
    const alreadySelected = selectedIds.includes(id);
    if (!alreadySelected && selectedIds.length >= 3) return;
    setOpen(false);
    setSelection(alreadySelected ? selectedIds.filter((item) => item !== id) : [...selectedIds, id]);
  };

  return <section className="project-quote-comparison" id="project-quote-comparison" aria-labelledby={headingId} tabIndex={-1}>
    <div className="project-quote-heading">
      <h4 id={headingId}>报价对比</h4>
      <button className="detail-button" type="button" onClick={refresh} disabled={loading}>
        {loading ? '正在读取…' : error ? '重试' : '刷新报价'}
      </button>
    </div>
    {error && <p className="project-quote-feedback" role="alert">
      {quotes ? '暂时无法同步，当前显示上一次读取的报价。' : '暂时无法读取报价，请重试。'}
    </p>}
    {!quotes && !error && <p className="detail-empty" role="status">正在读取企业报价…</p>}
    {quotes?.length === 0 && !error && <p className="detail-empty">企业发送报价后会显示在这里。</p>}
    {!!quotes?.length && <>
      <ul className="project-quote-options" aria-label="选择要对比的企业">
        {quotes.map(({ companyId, companyName, inquiryId, revision, quote }) => {
          const checked = selectedIds.includes(companyId);
          return <li key={companyId}>
            <label>
              <input type="checkbox" checked={checked} disabled={!checked && selected.length >= 3}
                aria-label={`选择 ${companyName}`} onChange={() => toggle(companyId)} />
              <span>
                <strong>{companyName}</strong>
                <small>第 {revision} 版 · 有效期至 {dateLabel(quote.validUntil)}</small>
              </span>
            </label>
            <div className="project-quote-option-price">
              <b>{money.format(quote.total)}</b>
              {projectQuoteExpired(quote.validUntil) && <span className="project-quote-expired">已过期</span>}
            </div>
            <Link to={consultationUrl(inquiryId)} aria-label={`与${companyName}继续沟通`}>继续沟通</Link>
          </li>;
        })}
      </ul>
      <div className="project-quote-actions">
        <span>{quotes.length < 2 ? '收到两家企业报价后即可对比' : '选择 2–3 家企业'}</span>
        <button className="detail-button primary" type="button" disabled={selected.length < 2} onClick={() => {
          setOpen(true);
          refresh();
        }}>并排对比{selected.length > 0 ? `（${selected.length}）` : ''}</button>
      </div>
    </>}
    {comparing && <ComparisonDialog projectName={projectName} quotes={selected} error={error} onClose={() => setOpen(false)} />}
  </section>;
}

function ComparisonDialog({ projectName, quotes, error, onClose }: {
  projectName: string;
  quotes: ProjectCompanyQuote[];
  error: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const tableId = useId();
  const [showDetails, setShowDetails] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const basis = quotes[0].quote.context;
  const differentBasis = quotes.some(({ quote: { context } }) =>
    context.versionNumber !== basis.versionNumber || context.versionName !== basis.versionName ||
    context.budget.createdAt !== basis.budget.createdAt || context.budget.totalLow !== basis.budget.totalLow ||
    context.budget.totalHigh !== basis.budget.totalHigh || context.budget.styleName !== basis.budget.styleName ||
    context.budget.dataQuality !== basis.budget.dataQuality);

  return <dialog ref={dialog} className="project-quote-dialog" aria-labelledby={headingId} onCancel={(event) => {
    event.preventDefault();
    onClose();
  }}>
    <header>
      <div><h2 id={headingId}>整装报价对比</h2><p>{projectName}</p></div>
      <button className="detail-button" type="button" onClick={onClose} autoFocus>关闭</button>
    </header>
    {differentBasis && <p className="project-quote-note">所选报价对应的方案版本或预算快照有差异，比较前请核对各列资料。</p>}
    {error && <p className="project-quote-feedback" role="alert">暂时无法同步，当前显示上一次读取的报价。</p>}
    <div className="project-quote-table-area" id={tableId} role="region" aria-label="报价对比表，可横向滚动" tabIndex={0}>
      <table className="project-quote-table">
        <thead>
          <tr><th scope="col">对比项目</th>{quotes.map((item) => <th scope="col" key={item.companyId}>
            <strong>{item.companyName}</strong><small>报价第 {item.revision} 版</small>
          </th>)}</tr>
        </thead>
        <tbody>
          <tr className="project-quote-total-row"><th scope="row">报价总价</th>
            {quotes.map(({ companyId, quote }) => <td key={companyId}>{money.format(quote.total)}</td>)}</tr>
          <tr><th scope="row">预计工期</th>
            {quotes.map(({ companyId, quote }) => <td key={companyId}>{quote.workDays} 天</td>)}</tr>
          <tr><th scope="row">有效期至</th>
            {quotes.map(({ companyId, quote }) => <td key={companyId}>{dateLabel(quote.validUntil)}
              {projectQuoteExpired(quote.validUntil) && <small className="project-quote-expired">已过期</small>}
            </td>)}</tr>
          <tr><th scope="row">方案版本</th>
            {quotes.map(({ companyId, quote: { context } }) => <td key={companyId}>V{context.versionNumber} · {context.versionName}</td>)}</tr>
          <tr><th scope="row">预算快照</th>
            {quotes.map(({ companyId, quote: { context: { budget } } }) => <td key={companyId}>
              {projectInquiryBudgetLabel(budget)}<small>{snapshotDate.format(new Date(budget.createdAt))}</small>
            </td>)}</tr>
          <tr><th scope="row">咨询会话</th>
            {quotes.map(({ companyId, companyName, inquiryId }) => <td key={companyId}>
              <Link to={`/inquiries?focus=${encodeURIComponent(inquiryId)}`} aria-label={`与${companyName}继续沟通`}>继续沟通</Link>
            </td>)}</tr>
          {showDetails && <>
            <tr><th scope="row">施工项目与包含范围</th>
              {quotes.map(({ companyId, quote }) => <td key={companyId}><ul className="project-quote-lines">
                {quote.lines.map((line, index) => <li key={index}><strong>{line.name}</strong><b>{money.format(line.amount)}</b><span>{line.scope}</span></li>)}
              </ul></td>)}</tr>
            <tr><th scope="row">增项说明</th>
              {quotes.map(({ companyId, quote }) => <td className="project-quote-extras" key={companyId}>{quote.extras || '未填写'}</td>)}</tr>
          </>}
        </tbody>
      </table>
    </div>
    <footer>
      <span className="project-quote-scroll-hint">左右滑动可查看其他企业</span>
      <button className="detail-button" type="button" aria-expanded={showDetails} aria-controls={tableId}
        onClick={() => setShowDetails((value) => !value)}>{showDetails ? '收起施工明细' : '展开施工明细与增项'}</button>
    </footer>
  </dialog>;
}
