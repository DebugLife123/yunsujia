import { createId } from '../utils/id';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { readAuthSession } from '../services/authSession';
import { formatInquiryMaterialPrice, loadShareableMaterials, loadShareableShowcases, sendMaterialToInquiry, sendShowcaseToInquiry, type InquiryShowcaseType, type CompanyInquiry, type InquirySubject } from '../services/inquiries';
import { SubjectImage } from './InquirySubjectCard';
import './InquiryMaterialPicker.css';

export default function InquiryMaterialPicker({ inquiryId, customerName, disabled, onSent, onBusyChange, showcase = false }: {
  showcase?: boolean;
  inquiryId: string;
  customerName: string;
  disabled: boolean;
  onSent: (inquiry: CompanyInquiry) => void;
  onBusyChange: (value: boolean) => void;
}) {
  const role = readAuthSession()?.user.role;
  const canSend = role === 'COMPANY_ADMIN' || role === 'COMPANY_EDITOR';
  const [open, setOpen] = useState(false);
  const [showcaseType, setShowcaseType] = useState<InquiryShowcaseType>('CASE');
  const contentLabel = showcase ? (showcaseType === 'CASE' ? '案例' : '风格模板') : '材料';
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<InquirySubject[]>([]);
  const [selected, setSelected] = useState<InquirySubject | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [sendError, setSendError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const requestKey = useRef('');
  const headingId = useId();

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (showcase ? loadShareableShowcases(showcaseType, query, controller.signal) : loadShareableMaterials(query, controller.signal)).then((result) => {
        if (!controller.signal.aborted) { setItems(result); setLoading(false); }
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) { setLoadError(reason instanceof Error ? reason.message : `${contentLabel}加载失败`); setLoading(false); }
      });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [open, query, attempt, showcase, showcaseType, contentLabel]);

  async function send() {
    if (!selected?.id || busy.current) return;
    busy.current = true;
    setSending(true); setSendError(''); onBusyChange(true);
    try {
      const saved = showcase
        ? await sendShowcaseToInquiry(inquiryId, showcaseType, selected.id, requestKey.current)
        : await sendMaterialToInquiry(inquiryId, selected.id, requestKey.current);
      onSent(saved); setOpen(false); setSelected(null);
    } catch (reason) {
      setSendError(reason instanceof Error ? reason.message : `${contentLabel}发送失败，请重试`);
    } finally { busy.current = false; setSending(false); onBusyChange(false); }
  }

  if (!canSend) return null;
  return <>
    <button className="inquiry-material-trigger" type="button" disabled={disabled || sending} onClick={() => {
      setOpen(true); setQuery(''); setItems([]); setSelected(null); setLoading(true); setLoadError(''); setSendError('');
    }}>＋ {showcase ? '发送案例 / 模板' : '发送材料'}</button>
    {open && createPortal(<dialog className="inquiry-material-picker" ref={dialog} aria-labelledby={headingId} onCancel={(event) => { event.preventDefault(); if (!busy.current) setOpen(false); }}>
      <header><div><h2 id={headingId}>{showcase ? '选择案例 / 模板' : '选择材料'}</h2><span>发送给 {customerName || '客户'}</span></div><button type="button" aria-label={showcase ? '关闭案例选择' : '关闭材料选择'} disabled={sending} onClick={() => setOpen(false)}>×</button></header>
      {showcase && <div className="inquiry-showcase-tabs" role="tablist" aria-label="推荐内容类型">{([['CASE', '企业案例'], ['STYLE_TEMPLATE', '风格模板']] as const).map(([type, label]) => <button type="button" role="tab" aria-selected={showcaseType === type} disabled={sending} key={type} onClick={() => {
        if (showcaseType === type) return;
        setShowcaseType(type); setQuery(''); setItems([]); setSelected(null); setLoading(true); setLoadError(''); setSendError('');
      }}>{label}</button>)}</div>}
      <div className="inquiry-material-search"><input type="search" aria-label={`搜索可发送${contentLabel}`} placeholder={showcase ? '搜索名称或风格' : '搜索材料名称或规格'} maxLength={100} value={query} disabled={sending} onChange={(event) => { setQuery(event.target.value); setLoading(true); setLoadError(''); setItems([]); setSelected(null); setSendError(''); }} /></div>
      <div className="inquiry-material-options" aria-label={`可发送${contentLabel}`}>
        {loading ? <p role="status">正在读取{contentLabel}…</p> : loadError ? <p role="alert">{loadError}<button type="button" onClick={() => { setLoadError(''); setLoading(true); setAttempt((value) => value + 1); }}>重试</button></p> : items.length === 0 ? <p>{query ? `没有符合条件的${contentLabel}` : showcase ? `暂无已公开的${contentLabel}` : '暂无已上架且有效的材料'}</p> : items.map((item) => <div className={`inquiry-material-option ${selected?.id === item.id ? 'selected' : ''}`} key={`${item.type}-${item.id}`}>
          <div className="inquiry-material-option-image"><SubjectImage path={item.images[0]?.path} title={item.title} /></div>
          <button type="button" disabled={sending} aria-pressed={selected?.id === item.id} onClick={() => { if (selected?.id !== item.id) requestKey.current = createId(); setSelected(item); setSendError(''); }}>
            <span><strong>{item.title}</strong><small>{(showcase ? [item.style, item.area == null ? null : `${item.area} ㎡`, item.region] : [item.brand, item.specification, item.region]).filter(Boolean).join(' · ')}</small></span>{!showcase && <b>{formatInquiryMaterialPrice(item)}</b>}<i aria-hidden="true">{selected?.id === item.id ? '✓' : ''}</i>
          </button>
        </div>)}
      </div>
      {sendError && <p className="inquiry-material-error" role="alert">{sendError}</p>}
      <footer><span>{selected ? `已选：${selected.title}` : `未选择${contentLabel}`}</span><button type="button" disabled={sending} onClick={() => setOpen(false)}>取消</button><button type="button" className="inquiry-material-send" disabled={sending || !selected || loading} onClick={() => void send()}>{sending ? '发送中…' : sendError ? '重试发送' : `发送${contentLabel}`}</button></footer>
    </dialog>, document.body)}
  </>;
}
