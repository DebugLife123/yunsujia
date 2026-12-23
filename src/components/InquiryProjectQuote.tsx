import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { projectInquiryBudgetLabel } from '../features/projects/ProjectInquirySummary';
import {
  idempotencyKey,
  latestProjectQuote,
  loadInquirySubject,
  sendProjectQuote,
  updateSiteVisit,
  type CompanyInquiry,
  type ProjectQuote,
  type ProjectQuoteContext,
  type ProjectQuoteInput,
  type SiteVisit,
  type SiteVisitInput,
} from '../services/inquiries';
import './InquiryProjectQuote.css';

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 });
const chinaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
const textDate = (value: string) => value.replaceAll('-', '/');
const moneyPattern = /^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?$/;

function QuoteDialog({ title, subtitle, onClose, busy = false, children }: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return createPortal(<dialog ref={dialog} className="inquiry-quote-dialog" aria-labelledby={headingId} onCancel={(event) => {
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <header>
      <div><h2 id={headingId}>{title}</h2>{subtitle && <span>{subtitle}</span>}</div>
      <button type="button" className="inquiry-quote-button" disabled={busy} onClick={onClose}>关闭</button>
    </header>
    {children}
  </dialog>, document.body);
}

function QuoteDetails({ quote }: { quote: ProjectQuote }) {
  const { context } = quote;
  return <div className="inquiry-quote-details">
    <div className="inquiry-quote-context">
      <strong>{context.projectName}</strong>
      <span>方案 V{context.versionNumber} · {context.versionName}</span>
      <span>询价预算 {projectInquiryBudgetLabel(context.budget)} · {new Date(context.budget.createdAt).toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })} 快照</span>
    </div>
    <div className="inquiry-quote-total"><span>报价合计</span><strong>{currency.format(quote.total)}</strong></div>
    <div className="inquiry-quote-terms">
      <div><span>预计工期</span><strong>{quote.workDays} 天</strong></div>
      <div><span>有效期至</span><strong>{textDate(quote.validUntil)}</strong></div>
    </div>
    <section className="inquiry-quote-scope">
      <h3>施工项目与包含范围</h3>
      <ul>{quote.lines.map((line, index) => <li key={index}>
        <strong>{line.name}</strong><b>{currency.format(line.amount)}</b><div>{line.scope}</div>
      </li>)}</ul>
    </section>
    <section className="inquiry-quote-scope">
      <h3>增项说明</h3><div className="inquiry-quote-extras">{quote.extras || '无'}</div>
    </section>
  </div>;
}

interface SiteVisitContext {
  inquiry: CompanyInquiry;
  onSaved: (inquiry: CompanyInquiry) => void;
  company?: boolean;
}

export function InquiryQuoteCard({ quote, revision, latest, visitContext }: {
  quote: ProjectQuote;
  revision: number;
  latest: boolean;
  visitContext?: SiteVisitContext;
}) {
  const [open, setOpen] = useState(false);
  const [booking, setBooking] = useState(false);
  const expired = quote.validUntil < chinaDate.format();
  const status = latest ? expired ? '最新报价 · 已过期' : '当前有效' : '已被新版替代';
  const active = latest && !expired;
  const canRequestVisit = active && visitContext && visitContext.inquiry.status !== 'CLOSED'
    && !visitContext.inquiry.events.some((event) => event.eventType === 'SITE_VISIT');
  return <>
    <section className="inquiry-quote-card" aria-label={`整装报价单第 ${revision} 版`}>
      <div className="inquiry-quote-card-heading">
        <strong>整装报价单</strong>
        <span className={active ? 'current' : ''}>{status}</span>
      </div>
      <span className="inquiry-quote-revision">第 {revision} 版</span>
      <b>{currency.format(quote.total)}</b>
      <div className="inquiry-quote-card-footer">
        <span>有效期至 {textDate(quote.validUntil)}</span>
        <button type="button" onClick={() => setOpen(true)}>查看报价明细</button>
      </div>
    </section>
    {open && <QuoteDialog title={`整装报价单 · 第 ${revision} 版`} subtitle={status} onClose={() => setOpen(false)}>
      <QuoteDetails quote={quote} />
      {canRequestVisit && <footer>
        <button type="button" className="inquiry-quote-button primary" onClick={() => { setOpen(false); setBooking(true); }}>预约量房</button>
      </footer>}
    </QuoteDialog>}
    {booking && visitContext && <SiteVisitDialog context={visitContext} revision={revision} action="REQUEST" onClose={() => setBooking(false)} />}
  </>;
}

const visitDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

function formatVisitTime(value: string) {
  return value.slice(0, 16).replace('T', ' ');
}

function SiteVisitDialog({ context, revision, action, eventId = 0, proposedTime, onClose }: {
  context: SiteVisitContext;
  revision: number;
  action: SiteVisitInput['action'];
  eventId?: number;
  proposedTime?: string;
  onClose: () => void;
}) {
  const [scheduledAt, setScheduledAt] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<{ body: string; key: string } | null>(null);
  const inFlight = useRef(false);
  const confirming = action === 'CONFIRM';
  const title = action === 'REQUEST' ? '预约量房' : confirming ? '确认量房时间' : '提出新的量房时间';

  async function submitVisit() {
    if (inFlight.current) return;
    const input: SiteVisitInput = { action, quoteRevision: revision, previousEventId: eventId,
      scheduledAt: confirming ? undefined : scheduledAt, note: note.trim() };
    const body = JSON.stringify(input);
    if (pending.current?.body !== body) pending.current = { body, key: idempotencyKey('site-visit') };
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const saved = await updateSiteVisit(Boolean(context.company), context.inquiry.id, input, pending.current.key);
      context.onSaved(saved);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '预约暂时无法提交，请重试。');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <QuoteDialog title={title} subtitle={`关联整装报价第 ${revision} 版`} busy={busy} onClose={onClose}>
    <form className="inquiry-quote-form" onSubmit={(event) => { event.preventDefault(); void submitVisit(); }}>
      <div className="inquiry-quote-form-body">
        {confirming && proposedTime ? <strong>{formatVisitTime(proposedTime)}（北京时间）</strong> : <label>
          上门时间（北京时间）
          <input type="datetime-local" required min={visitDateTime.format().replace(' ', 'T')}
            value={scheduledAt} onChange={(event) => setScheduledAt(event.target.value)} disabled={busy} />
        </label>}
        <label>备注（选填）
          <textarea maxLength={500} rows={2} value={note} onChange={(event) => setNote(event.target.value)} disabled={busy} />
        </label>
        {error && <div className="inquiry-quote-error" role="alert">{error}</div>}
      </div>
      <footer><button type="submit" className="inquiry-quote-button primary" disabled={busy}>{busy ? '正在提交…' : title}</button></footer>
    </form>
  </QuoteDialog>;
}

export function SiteVisitCard({ visit, eventId, latest, context }: {
  visit: SiteVisit;
  eventId: number;
  latest: boolean;
  context?: SiteVisitContext;
}) {
  const [action, setAction] = useState<'PROPOSE' | 'CONFIRM' | null>(null);
  const pendingResponse = latest && context && context.inquiry.status !== 'CLOSED'
    && visit.status === (context.company ? 'REQUESTED' : 'PROPOSED');
  const status = visit.status === 'CONFIRMED' ? '已确认'
    : visit.status === 'PROPOSED' ? '企业建议改期' : '业主已提交时间';
  const isFuture = visit.scheduledAt > visitDateTime.format().replace(' ', 'T');

  return <>
    <section className="inquiry-quote-card" aria-label="量房预约">
      <div className="inquiry-quote-card-heading">
        <strong>量房预约</strong><span className={latest ? 'current' : ''}>{status}</span>
      </div>
      <span className="inquiry-quote-revision">关联整装报价第 {visit.quoteRevision} 版</span>
      <div className="inquiry-site-visit-time"><time dateTime={`${visit.scheduledAt}+08:00`}>{formatVisitTime(visit.scheduledAt)}</time><small>北京时间</small></div>
      {visit.note && <div className="inquiry-quote-extras">{visit.note}</div>}
      {pendingResponse && <div className="inquiry-quote-card-footer">
        <button type="button" onClick={() => setAction('PROPOSE')}>{context.company ? '提出改期' : '重新提议时间'}</button>
        {isFuture && <button type="button" onClick={() => setAction('CONFIRM')}>确认时间</button>}
      </div>}
    </section>
    {action && context && <SiteVisitDialog context={context} revision={visit.quoteRevision} eventId={eventId}
      proposedTime={visit.scheduledAt} action={action} onClose={() => setAction(null)} />}
  </>;
}

type DraftLine = { id: number; name: string; scope: string; amount: string };
const emptyLine = { name: '', scope: '', amount: '' };

type QuoteComposerProps = {
  inquiry: CompanyInquiry;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
  onSent: (inquiry: CompanyInquiry) => void;
};

export function InquiryQuoteComposer({ inquiry, disabled, onBusyChange, onSent }: QuoteComposerProps) {
  const [open, setOpen] = useState(false);
  const previous = latestProjectQuote(inquiry);
  return <>
    <button className="inquiry-material-trigger inquiry-quote-trigger" type="button" disabled={disabled} onClick={() => setOpen(true)}>
      {previous ? '发送新版报价单' : '发送报价单'}
    </button>
    {open && <QuoteEditor inquiry={inquiry} onBusyChange={onBusyChange} onSent={onSent} onClose={() => setOpen(false)} />}
  </>;
}

function QuoteEditor({ inquiry, onBusyChange, onSent, onClose }: Omit<QuoteComposerProps, 'disabled'> & { onClose: () => void }) {
  const previous = latestProjectQuote(inquiry);
  const [baseRevision] = useState(previous?.quoteRevision ?? 0);
  const [lines, setLines] = useState<DraftLine[]>(() => previous?.quote?.lines.map((line, id) => ({
    id, name: line.name, scope: line.scope, amount: String(line.amount),
  })) || [{ id: 0, ...emptyLine }]);
  const nextLineId = useRef(lines.length);
  const [extras, setExtras] = useState(previous?.quote?.extras ?? '');
  const [workDays, setWorkDays] = useState(previous?.quote ? String(previous.quote.workDays) : '');
  const today = chinaDate.format();
  const [validUntil, setValidUntil] = useState(() =>
    previous?.quote && previous.quote.validUntil >= today ? previous.quote.validUntil : '');
  const [context, setContext] = useState<ProjectQuoteContext | null>(previous?.quote?.context ?? null);
  const [contextError, setContextError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<{ input: ProjectQuoteInput; quote: ProjectQuote; key: string } | null>(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const hasPreviousContext = useRef(context !== null);
  const changed = (previous?.quoteRevision ?? 0) !== baseRevision;
  const closed = inquiry.status === 'CLOSED';

  useEffect(() => {
    if (hasPreviousContext.current) return;
    const controller = new AbortController();
    void loadInquirySubject(true, inquiry.id, controller.signal).then((subject) => {
      if (controller.signal.aborted) return;
      if (!subject.projectSnapshot) {
        setContextError('找不到原询价资料，请刷新会话后重试。');
        return;
      }
      const { projectName, versionNumber, versionName, budget } = subject.projectSnapshot;
      setContext({ projectName, versionNumber, versionName, budget });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setContextError(reason instanceof Error ? reason.message : '询价资料暂时无法读取。');
    });
    return () => controller.abort();
  }, [inquiry.id, attempt]);

  const updateLine = (id: number, field: 'name' | 'scope' | 'amount', value: string) => {
    setLines((current) => current.map((line) => line.id === id ? { ...line, [field]: value } : line));
  };

  function preparePreview() {
    if (!context || changed || closed) return;
    const invalidLine = lines.findIndex((line) => !line.name.trim() || !line.scope.trim() || !moneyPattern.test(line.amount.trim()));
    if (invalidLine >= 0) { setError(`请检查第 ${invalidLine + 1} 项的名称、包含范围和金额。金额精确到分。`); return; }
    if (!Number.isInteger(Number(workDays)) || Number(workDays) < 1 || Number(workDays) > 3650 || validUntil < today) {
      setError('请填写预计工期和有效期，有效期须为今天或之后。');
      return;
    }
    const input = {
      previousRevision: baseRevision,
      lines: lines.map((line) => ({ name: line.name.trim(), scope: line.scope.trim(), amount: Number(line.amount.trim()) })),
      extras: extras.trim(), workDays: Number(workDays), validUntil,
    };
    const total = input.lines.reduce((sum, line) => sum + Math.round(line.amount * 100), 0) / 100;
    setError('');
    setPreview({ input, quote: { ...input, total, context }, key: idempotencyKey('inquiry-project-quote') });
  }

  async function send() {
    if (!preview || inFlight.current || changed || closed) return;
    inFlight.current = true;
    setSending(true);
    setError('');
    onBusyChange(true);
    try {
      onSent(await sendProjectQuote(inquiry.id, preview.input, preview.key));
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '报价单发送失败，请重试。');
    } finally {
      inFlight.current = false;
      setSending(false);
      onBusyChange(false);
    }
  }

  const stateError = closed ? '咨询已完成，无法发送报价。' : changed ? '会话里已有新版报价，请关闭弹窗后重新打开。' : '';
  return <QuoteDialog title={preview ? '确认报价单' : baseRevision ? '填写新版整装报价单' : '填写整装报价单'}
    subtitle={`发送给 ${inquiry.contactName} · 第 ${baseRevision + 1} 版`} busy={sending}
    onClose={() => { if (!inFlight.current) onClose(); }}>
    {preview ? <>
      <QuoteDetails quote={preview.quote} />
      {(stateError || error) && <div className="inquiry-quote-error" role="alert">{stateError || error}</div>}
      <footer>
        <button className="inquiry-quote-button" type="button" disabled={sending} onClick={() => { setPreview(null); setError(''); }}>返回修改</button>
        <button className="inquiry-quote-button primary" type="button" disabled={sending || Boolean(stateError)} onClick={() => void send()}>
          {sending ? '发送中…' : error ? '重试发送' : '确认发送'}
        </button>
      </footer>
    </> : <form className="inquiry-quote-form" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); preparePreview(); }}>
      <div className="inquiry-quote-form-body">
        {lines.map((line, index) => <fieldset key={line.id}>
          <legend>施工项目 {index + 1}</legend>
          <div className="inquiry-quote-form-grid">
            <label>项目名称<input required maxLength={100} value={line.name} onChange={(event) => updateLine(line.id, 'name', event.target.value)} placeholder="如水电改造" /></label>
            <label>金额（元）<input required inputMode="decimal" maxLength={11} value={line.amount} onChange={(event) => updateLine(line.id, 'amount', event.target.value)} placeholder="0.00" /></label>
          </div>
          <label>包含范围<textarea required rows={2} maxLength={500} value={line.scope} onChange={(event) => updateLine(line.id, 'scope', event.target.value)} placeholder="如包含管线铺设和人工" /></label>
          {lines.length > 1 && <button type="button" className="inquiry-quote-text-button" onClick={() => setLines((current) => current.filter(({ id }) => id !== line.id))}>移除此项</button>}
        </fieldset>)}
        <button className="inquiry-quote-button" type="button" disabled={lines.length >= 20} onClick={() => {
          const id = nextLineId.current++;
          setLines((current) => [...current, { id, ...emptyLine }]);
        }}>添加施工项目</button>
        <label>增项说明（选填）<textarea rows={2} maxLength={1500} value={extras} onChange={(event) => setExtras(event.target.value)} placeholder="如超出约定点位的施工费用另计" /></label>
        <div className="inquiry-quote-form-grid">
          <label>预计工期（天）<input type="number" required min={1} max={3650} step={1} value={workDays} onChange={(event) => setWorkDays(event.target.value)} /></label>
          <label>报价有效期<input type="date" required min={today} max="9999-12-31" value={validUntil} onChange={(event) => setValidUntil(event.target.value)} /></label>
        </div>
        {contextError && <div className="inquiry-quote-error" role="alert">{contextError} <button type="button" className="inquiry-quote-text-button" onClick={() => {
          setContextError('');
          setAttempt((value) => value + 1);
        }}>重试</button></div>}
        {(stateError || error) && <div className="inquiry-quote-error" role="alert">{stateError || error}</div>}
      </div>
      <footer>
        <button className="inquiry-quote-button primary" type="submit" disabled={!context || Boolean(stateError)}>
          {!context && !contextError ? '正在读取询价资料…' : '预览报价单'}
        </button>
      </footer>
    </form>}
  </QuoteDialog>;
}
