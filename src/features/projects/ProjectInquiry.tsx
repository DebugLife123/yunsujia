import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { loadProjectInquiries, loadProjectInquiryCompanies, loadProjectQuotes, previewProjectInquiry, sendProjectInquiry, type ProjectCompanyQuote, type ProjectInquiryCompany, type ProjectInquiryLink, type ProjectInquiryPreview, type ProjectInquirySelection } from '../../services/inquiries';
import type { AuthUser } from '../../services/authSession';
import type { SavedBudget } from '../../services/budgetApi';
import type { Project } from '../../services/dataContracts';
import { ProjectInquirySummary, projectInquiryBudgetLabel } from './ProjectInquirySummary';
import ProjectQuoteComparison from './ProjectQuoteComparison';
import ProjectProgress from './ProjectProgress';
import { consultationUrl } from './projectProgressLinks';
import './projectInquiry.css';

type Props = {
  project: Project;
  versionId?: string;
  budgets: SavedBudget[];
  budgetState: 'loading' | 'ready' | 'error';
  budgetUrl: string;
  user: AuthUser;
};

const dateLabel = (value: string) => new Date(value).toLocaleDateString('zh-CN');
const messageFrom = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback;

export default function ProjectInquiry(props: Props & { editUrl: string; children: ReactNode }) {
  const { project, children } = props;
  const inquiryDetails = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<ProjectInquiryLink[] | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [quotes, setQuotes] = useState<ProjectCompanyQuote[] | null>(null);
  const [quotesLoading, setQuotesLoading] = useState(true);
  const [quotesError, setQuotesError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;

    async function refresh() {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      const historyRequest = loadProjectInquiries(project.id, controller.signal).then((items) => {
        if (!controller.signal.aborted) { setHistory(items); setHistoryError(false); }
      }).catch(() => { if (!controller.signal.aborted) setHistoryError(true); });
      const quoteRequest = loadProjectQuotes(project.id, controller.signal).then((items) => {
        if (!controller.signal.aborted) { setQuotes(items); setQuotesError(false); }
      }).catch(() => { if (!controller.signal.aborted) setQuotesError(true); })
        .finally(() => { if (!controller.signal.aborted) setQuotesLoading(false); });
      await Promise.all([historyRequest, quoteRequest]);
      pending = false;
    }

    void refresh();
    const timer = window.setInterval(refresh, 15000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [project.id, attempt]);

  const refresh = () => {
    setQuotesLoading(true);
    setAttempt((value) => value + 1);
  };

  const showQuoteComparison = () => {
    const details = inquiryDetails.current;
    if (!details) return;
    details.open = true;
    const comparison = details.querySelector<HTMLElement>('#project-quote-comparison');
    comparison?.focus({ preventScroll: true });
    comparison?.scrollIntoView({ block: 'start' });
  };

  return <>
    <ProjectProgress versions={project.versions.length} budgetCount={props.budgets.length} budgetState={props.budgetState}
      inquiries={history} quotes={quotes} historyError={historyError} quotesError={quotesError} budgetUrl={props.budgetUrl}
      editUrl={props.editUrl} openInquiry={() => setOpen(true)} openQuoteComparison={showQuoteComparison} />
    {children}
    <details className="project-disclosure" ref={inquiryDetails}>
      <summary><span>询价与报价</span><small>{history && `${history.length} 条询价`}{history && quotes && ' · '}{quotes && `${quotes.length} 家报价`}</small></summary>
      <section className="project-disclosure-body project-inquiry-section">
        <div className="detail-section-heading">
          <h3>整装询价</h3>
          <button type="button" className="detail-button" onClick={() => setOpen(true)}>发起整装询价</button>
        </div>
        {historyError && <p className="detail-empty">询价记录暂时无法加载。 <button type="button" className="detail-button" onClick={refresh}>重试</button></p>}
        {history?.length ? <ul className="project-inquiry-history">{history.map((item) => <li key={item.id}>
          <strong>{item.companyName}</strong><time dateTime={item.createdAt}>{dateLabel(item.createdAt)}</time>
          <Link to={consultationUrl(item.id)}>查看咨询</Link>
        </li>)}</ul> : !historyError && <p className="detail-empty">{history ? '选一版方案和一份预算快照，发给企业询价。' : '正在读取询价记录…'}</p>}
        <ProjectQuoteComparison projectName={project.name} quotes={quotes} loading={quotesLoading} error={quotesError} refresh={refresh} />
      </section>
    </details>
    {open && <ProjectInquiryDialog {...props} onClose={() => setOpen(false)} onSent={(item) => {
      setHistory((current) => [item, ...(current ?? []).filter(({ id }) => id !== item.id)]);
      refresh();
    }} />}
  </>;
}

function ProjectInquiryDialog({ project, versionId, budgets, budgetState, budgetUrl, user, onClose, onSent }: Props & {
  onClose: () => void;
  onSent: (item: ProjectInquiryLink) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const requestInFlight = useRef(false);
  const [companies, setCompanies] = useState<ProjectInquiryCompany[] | null>(null);
  const [companyId, setCompanyId] = useState('');
  const [companyQuery, setCompanyQuery] = useState('');
  const [companyError, setCompanyError] = useState('');
  const [companyAttempt, setCompanyAttempt] = useState(0);
  const [version, setVersion] = useState(versionId || project.versions.at(-1)?.id || '');
  const [budget, setBudget] = useState('');
  const [contactName, setContactName] = useState(user.displayName || '');
  const [contactInfo, setContactInfo] = useState(user.phone || user.email || '');
  const [message, setMessage] = useState('');
  const [preview, setPreview] = useState<{ data: ProjectInquiryPreview; selection: ProjectInquirySelection; key: string } | null>(null);
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<ProjectInquiryLink | null>(null);
  const budgetId = budget || budgets[0]?.id || '';
  const hasMaterials = project.versions.length > 0 && budgets.length > 0;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!hasMaterials) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadProjectInquiryCompanies(companyQuery.trim(), controller.signal).then((items) => {
        if (!controller.signal.aborted) {
          setCompanies(items);
          setCompanyError('');
        }
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) setCompanyError(messageFrom(reason, '企业列表暂时无法加载'));
      });
    }, 180);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [hasMaterials, companyQuery, companyAttempt]);

  async function showPreview() {
    if (requestInFlight.current || !companyId || !version || !budgetId) return;
    const selection = { companyId, versionId: version, budgetId };
    requestInFlight.current = true;
    setBusy('preview');
    setError('');
    try {
      const data = await previewProjectInquiry(project.id, selection);
      setPreview({
        data, selection,
        key: `project-inquiry-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
      });
    } catch (reason) {
      setError(messageFrom(reason, '询价预览暂时无法加载'));
    } finally {
      requestInFlight.current = false;
      setBusy(null);
    }
  }

  async function send() {
    if (!preview || requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy('send');
    setError('');
    try {
      const inquiry = await sendProjectInquiry(project.id, {
        ...preview.selection,
        previewFingerprint: preview.data.fingerprint,
        contactName: contactName.trim(), contactInfo: contactInfo.trim(), message: message.trim(),
      }, preview.key);
      const link = { id: inquiry.id, companyName: inquiry.companyName, status: inquiry.status, createdAt: inquiry.createdAt };
      setSent(link);
      onSent(link);
    } catch (reason) {
      setError(messageFrom(reason, '询价发送失败，请重试'));
    } finally {
      requestInFlight.current = false;
      setBusy(null);
    }
  }

  const close = () => { if (!requestInFlight.current) onClose(); };
  const ready = Boolean(companyId && companies?.some(({ id }) => id === companyId) && version && budgetId && contactName.trim() && contactInfo.trim() && message.trim());

  return <dialog ref={dialog} className="project-inquiry-dialog" aria-labelledby={headingId} onCancel={(event) => { event.preventDefault(); close(); }}>
    <header>
      <h2 id={headingId}>{sent ? '询价已发送' : preview ? '确认询价资料' : '发起整装询价'}</h2>
      <button type="button" className="detail-button" aria-label="关闭整装询价" disabled={Boolean(busy)} onClick={close}>关闭</button>
    </header>
    {sent ? <>
      <div className="project-inquiry-body" role="status"><p>已发给 {sent.companyName}。企业回复后，可在「我的咨询」继续沟通。</p></div>
      <footer><Link className="detail-button primary" to={consultationUrl(sent.id)}>查看咨询</Link></footer>
    </> : preview ? <>
      <div className="project-inquiry-body">
        <p className="project-inquiry-recipient">接收企业 <strong>{preview.data.company.name}</strong>{preview.data.company.city && ` · ${preview.data.company.city}`}</p>
        <ProjectInquirySummary snapshot={preview.data.snapshot} />
        <dl className="project-inquiry-facts">
          <div><dt>联系人</dt><dd>{contactName.trim()}</dd></div>
          <div><dt>联系方式</dt><dd>{contactInfo.trim()}</dd></div>
        </dl>
        <div className="project-inquiry-message"><strong>询价需求</strong><p>{message.trim()}</p></div>
        {error && <p role="alert" className="project-inquiry-error">{error}</p>}
      </div>
      <footer>
        <button type="button" className="detail-button" disabled={Boolean(busy)} onClick={() => { setError(''); setPreview(null); }}>返回修改</button>
        <button type="button" className="detail-button primary" disabled={Boolean(busy)} onClick={() => void send()}>{busy === 'send' ? '发送中…' : error ? '重试发送' : '确认发送'}</button>
      </footer>
    </> : !hasMaterials ? <div className="project-inquiry-body">
      {!project.versions.length && <p>请先在项目中保存一个方案版本。</p>}
      {budgetState === 'loading' ? <p role="status">正在加载预算快照…</p> : budgetState === 'error' ? <p role="alert">预算快照暂时无法加载，请刷新项目页后重试。</p> : !budgets.length && <p>请先为这个项目保存一份预算快照。 <Link to={budgetUrl}>去做预算</Link></p>}
    </div> : <form className="project-inquiry-form" onSubmit={(event) => { event.preventDefault(); void showPreview(); }}>
      <div className="project-inquiry-body">
        <fieldset disabled={Boolean(busy)}>
          <label>搜索企业<input type="search" maxLength={100} value={companyQuery} placeholder="输入企业名称或城市" onChange={(event) => {
            setCompanyQuery(event.target.value);
            setCompanyId('');
            setCompanies(null);
            setCompanyError('');
          }} /></label>
          <label>接收企业<select required value={companyId} onChange={(event) => setCompanyId(event.target.value)} disabled={!companies?.length}>
            <option value="">{companyError ? '企业列表读取失败' : !companies ? '正在加载企业…' : companies.length ? '请选择企业' : '没有找到可接收询价的企业'}</option>
            {companies?.map((item) => <option key={item.id} value={item.id}>{item.name}{item.city && ` · ${item.city}`}</option>)}
          </select></label>
          {companyError && <p role="alert" className="project-inquiry-error">{companyError} <button type="button" className="detail-button" onClick={() => {
            setCompanyError('');
            setCompanyAttempt((value) => value + 1);
          }}>重试</button></p>}
          <div className="project-inquiry-fields">
            <label>方案版本<select required value={version} onChange={(event) => setVersion(event.target.value)}>
              {project.versions.map((item, index) => <option key={item.id} value={item.id}>V{index + 1} · {item.name || (item.mode === 'photo' ? '现场效果图' : '全屋方案')}</option>)}
            </select></label>
            <label>预算快照<select required value={budgetId} onChange={(event) => setBudget(event.target.value)}>
              {budgets.map((item) => <option key={item.id} value={item.id}>{dateLabel(item.createdAt)} · {projectInquiryBudgetLabel(item)}</option>)}
            </select></label>
            <label>联系人<input required maxLength={120} value={contactName} onChange={(event) => setContactName(event.target.value)} /></label>
            <label>联系方式<input required maxLength={160} value={contactInfo} onChange={(event) => setContactInfo(event.target.value)} placeholder="手机号、微信或邮箱" /></label>
          </div>
          <label>询价需求<textarea required rows={3} maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} placeholder="例如：希望了解整装报价、包含项目和预计工期" /></label>
        </fieldset>
        {error && <p role="alert" className="project-inquiry-error">{error}</p>}
      </div>
      <footer><button type="submit" className="detail-button primary" disabled={!ready || Boolean(busy)}>{busy === 'preview' ? '正在读取…' : '预览询价'}</button></footer>
    </form>}
  </dialog>;
}
