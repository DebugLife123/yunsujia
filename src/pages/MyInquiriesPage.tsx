import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { latestProjectQuote, latestSiteVisit, loadMyInquiries, markInquiryRead, mergeInquiry, replyToCompanyInquiry, sortInquiries, type CompanyInquiry, type InquiryEvent, type InquiryListFilter, type InquiryStatus } from '../services/inquiries';
import InquirySubjectCard from '../components/InquirySubjectCard';
import { InquiryQuoteCard, SiteVisitCard } from '../components/InquiryProjectQuote';
import './MyInquiriesPage.css';

const statusLabels: Record<InquiryStatus, string> = {
  NEW: '等待企业处理',
  CONTACTED: '企业已联系',
  QUOTED: '企业已报价',
  CLOSED: '已完成',
};

function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

function eventLabel(event: InquiryEvent) {
  if (event.eventType === 'STATUS_CHANGED') return statusLabels[event.status || 'NEW'];
  return event.actorType === 'COMPANY' ? '企业回复' : '我的消息';
}

function latestPreview(item: CompanyInquiry) {
  const event = item.events[item.events.length - 1];
  return event?.content || item.message;
}

export default function MyInquiriesPage() {
  const [searchParams] = useSearchParams();
  const focusId = searchParams.get('focus');
  const focusMessage = searchParams.get('message');
  const [items, setItems] = useState<CompanyInquiry[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyingId, setReplyingId] = useState('');
  const [sendStates, setSendStates] = useState<Record<string, 'sending' | 'failed'>>({});
  const [sendErrors, setSendErrors] = useState<Record<string, string>>({});
  const [listFilter, setListFilter] = useState<InquiryListFilter>('ALL');
  const [listQuery, setListQuery] = useState('');
  const messageListRef = useRef<HTMLDivElement>(null);
  const previousMessageState = useRef<{ inquiryId: string; eventCount: number } | null>(null);
  const shouldFollowMessages = useRef(true);

  const visibleItems = useMemo(() => {
    const query = listQuery.trim().toLocaleLowerCase();
    return sortInquiries(items).filter((item) => {
      const matchesFilter = listFilter === 'ALL' || (listFilter === 'UNREAD' ? item.unread : listFilter === 'CLOSED' ? item.status === 'CLOSED' : item.status === listFilter);
      const matchesQuery = !query || `${item.materialName} ${item.companyName} ${item.contactName} ${item.contactInfo}`.toLocaleLowerCase().includes(query);
      return matchesFilter && matchesQuery;
    });
  }, [items, listFilter, listQuery]);
  const selected = useMemo(() => visibleItems.find((item) => item.id === selectedId) || visibleItems[0] || null, [selectedId, visibleItems]);
  const latestQuoteId = latestProjectQuote(selected)?.id;
  const latestVisitId = latestSiteVisit(selected)?.id;
  const focusedMessageId = focusId && selected?.id === focusId
    ? focusMessage === 'quote' ? latestQuoteId : focusMessage === 'visit' ? latestVisitId : undefined
    : undefined;
  const focusedMessageRef = useRef<HTMLDivElement>(null);
  const onVisitSaved = (saved: CompanyInquiry) => setItems((current) => mergeInquiry(current, saved, false));

  useEffect(() => {
    const list = messageListRef.current;
    if (!list || !selected) return;
    const previous = previousMessageState.current;
    const switchedConversation = previous?.inquiryId !== selected.id;
    const receivedMessage = !switchedConversation && selected.events.length > (previous?.eventCount || 0);
    previousMessageState.current = { inquiryId: selected.id, eventCount: selected.events.length };
    if (!switchedConversation && (!receivedMessage || !shouldFollowMessages.current)) return;
    const frame = window.requestAnimationFrame(() => {
      list.scrollTo({ top: list.scrollHeight, behavior: switchedConversation ? 'auto' : 'smooth' });
      shouldFollowMessages.current = true;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selected]);

  useEffect(() => {
    const message = focusedMessageRef.current;
    if (!focusedMessageId || !message) return;
    const frame = window.requestAnimationFrame(() => {
      message.scrollIntoView({ block: 'center', inline: 'nearest' });
      message.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusId, focusMessage, focusedMessageId]);

  const markAsRead = useCallback((item: CompanyInquiry) => {
    if (!item.unread) return;
    const throughEventId = item.events[item.events.length - 1]?.id;
    if (!throughEventId) return;
    void markInquiryRead(false, item.id, throughEventId).then((saved) => {
      setItems((current) => mergeInquiry(current, saved, false));
    }).catch(() => undefined);
  }, []);

  const openInquiry = (item: CompanyInquiry) => {
    setSelectedId(item.id);
    markAsRead(item);
  };

  const applyLoadedItems = useCallback((result: CompanyInquiry[]) => {
    const sorted = sortInquiries(result);
    setItems(sorted);
    const nextId = (focusId && sorted.some((item) => item.id === focusId) ? focusId : sorted[0]?.id) || '';
    setSelectedId(nextId);
    const next = sorted.find((item) => item.id === nextId);
    if (next) markAsRead(next);
  }, [focusId, markAsRead]);

  const refresh = () => {
    setState('loading');
    setError('');
    void loadMyInquiries(focusId).then((result) => { applyLoadedItems(result); setState('ready'); }).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : '咨询记录暂时无法加载。');
      setState('error');
    });
  };

  async function sendReply(inquiry: CompanyInquiry) {
    const content = (replyDrafts[inquiry.id] || '').trim();
    if (!content || replyingId) return;
    setReplyingId(inquiry.id);
    setSendStates((current) => ({ ...current, [inquiry.id]: 'sending' }));
    setSendErrors((current) => { const next = { ...current }; delete next[inquiry.id]; return next; });
    setError('');
    try {
      const saved = await replyToCompanyInquiry(inquiry.id, content);
      setItems((current) => mergeInquiry(current, saved, false));
      setReplyDrafts((current) => ({ ...current, [inquiry.id]: '' }));
      setSendStates((current) => { const next = { ...current }; delete next[inquiry.id]; return next; });
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : '回复暂时无法发送。';
      setSendStates((current) => ({ ...current, [inquiry.id]: 'failed' }));
      setSendErrors((current) => ({ ...current, [inquiry.id]: message }));
      setError(message);
    } finally {
      setReplyingId('');
    }
  }

  useEffect(() => {
    let active = true;
    void loadMyInquiries(focusId).then((result) => { if (active) { applyLoadedItems(result); setState('ready'); } }).catch((reason: unknown) => {
      if (!active) return;
      setError(reason instanceof Error ? reason.message : '咨询记录暂时无法加载。');
      setState('error');
    });
    return () => { active = false; };
  }, [applyLoadedItems, focusId]);

  const syncInquiries = useCallback(async () => {
    try {
      const result = await loadMyInquiries(focusId);
      const sorted = sortInquiries(result);
      setItems(sorted);
      const activeInquiry = sorted.find((item) => item.id === selectedId);
      if (activeInquiry) markAsRead(activeInquiry);
    } catch {
      // Background syncing should not replace the current conversation with an error state.
    }
  }, [focusId, markAsRead, selectedId]);

  useEffect(() => {
    if (state !== 'ready') return undefined;
    let pending = false;
    const sync = () => {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      void syncInquiries().finally(() => { pending = false; });
    };
    const timer = window.setInterval(sync, 4000);
    window.addEventListener('focus', sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', sync);
    };
  }, [state, syncInquiries]);

  return <main className="my-inquiries-page">
    <header className="my-inquiries-header">
      <div><span>CONVERSATIONS</span><h1>我的咨询</h1></div>
      <button type="button" onClick={refresh} disabled={state === 'loading' || Boolean(replyingId)}>{state === 'loading' ? '同步中…' : '刷新'}</button>
    </header>
    {error && <p className="my-inquiries-error" role="alert">{error}</p>}
    {state === 'loading' ? <section className="my-inquiries-empty"><strong>正在读取咨询记录</strong><span>请稍候。</span></section> : state === 'ready' && items.length === 0 ? <section className="my-inquiries-empty"><strong>还没有咨询记录</strong><span>在材料或风格模板详情中咨询企业后，往来记录会保存在这里。</span><Link to="/materials">浏览材料</Link></section> : <section className="chat-shell" aria-label="咨询会话">
      <aside className="chat-conversation-list">
        <div className="chat-list-heading"><div><strong>会话</strong><small>{items.filter((item) => item.unread).length ? `${items.filter((item) => item.unread).length} 条未读` : '全部已读'}</small></div><span>{items.length}</span></div>
        <div className="chat-list-tools"><input type="search" value={listQuery} onChange={(event) => setListQuery(event.target.value)} placeholder="搜索项目、材料或联系人" aria-label="搜索咨询" /><div className="chat-list-filters"><button type="button" className={listFilter === 'ALL' ? 'active' : ''} onClick={() => setListFilter('ALL')}>全部</button><button type="button" className={listFilter === 'UNREAD' ? 'active' : ''} onClick={() => setListFilter('UNREAD')}>未读</button><button type="button" className={listFilter === 'CLOSED' ? 'active' : ''} onClick={() => setListFilter('CLOSED')}>已完成</button></div></div>
        <div className="chat-list-items">
          {visibleItems.map((item) => <button type="button" className={`chat-conversation ${selected?.id === item.id ? 'active' : ''} ${item.unread ? 'unread' : ''}`} key={item.id} onClick={() => openInquiry(item)}>
            <span className="chat-avatar" aria-hidden="true">{(item.materialName || '材').slice(0, 1)}</span>
            <span className="chat-conversation-copy"><strong>{item.materialName || '材料咨询'}</strong><small>{item.companyName || '合作企业'} · {latestPreview(item)}</small></span>
            <span className="chat-conversation-meta"><time>{dateLabel(item.updatedAt || item.createdAt).split(' ')[0]}</time>{item.unread && <i aria-label="未读" />}</span>
          </button>)}
        </div>
      </aside>
      <section className="chat-window">
        {!selected ? <div className="chat-window-empty"><span className="chat-window-empty-mark">✦</span><strong>选择一个会话</strong><p>从左侧选择咨询，查看与企业的沟通记录。</p></div> : <>
          <header className="chat-window-header">
            <div><strong>{selected.materialName || '材料咨询'}</strong><span>{selected.companyName || '合作企业'} · {selected.contactName} · {selected.contactInfo}</span></div>
            <span className={`my-inquiry-status ${selected.status.toLowerCase()}`}>{statusLabels[selected.status]}</span>
          </header>
          <InquirySubjectCard key={selected.id} inquiryId={selected.id} title={selected.materialName} />
          <div className="chat-window-meta"><span>开始于 {dateLabel(selected.createdAt)}</span><span>{selected.status === 'CLOSED' ? '会话已完成' : '与企业沟通中'}</span></div>
          <div className="chat-message-list" ref={messageListRef} onScroll={(event) => {
            const list = event.currentTarget;
            shouldFollowMessages.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
          }}>
            <div className="chat-day-divider"><span>{dateLabel(selected.createdAt).split(' ')[0]}</span></div>
            <div className="chat-message-row consumer"><div className="chat-message-avatar">我</div><div className="chat-message-stack"><span className="chat-message-author">我</span><div className="chat-bubble">{selected.message}</div><time>{dateLabel(selected.createdAt)}</time></div></div>
            {selected.events.filter((event) => event.eventType !== 'CREATED').map((event) => event.eventType === 'STATUS_CHANGED' ? <div className="chat-status-event" key={event.id}><span>{eventLabel(event)}</span><time>{dateLabel(event.createdAt)}</time></div> : <div className={`chat-message-row ${event.actorType === 'COMPANY' ? 'company' : 'consumer'}`} key={event.id} ref={event.id === focusedMessageId ? focusedMessageRef : undefined} tabIndex={event.id === focusedMessageId ? -1 : undefined}><div className="chat-message-avatar">{event.actorType === 'COMPANY' ? '企' : '我'}</div><div className="chat-message-stack"><span className="chat-message-author">{event.actorType === 'COMPANY' ? '企业' : '我'}</span>
              {event.quote && event.quoteRevision ? <InquiryQuoteCard quote={event.quote} revision={event.quoteRevision} latest={event.id === latestQuoteId}
                visitContext={{ inquiry: selected, onSaved: onVisitSaved }} />
                : event.siteVisit ? <SiteVisitCard visit={event.siteVisit} eventId={event.id} latest={event.id === latestVisitId}
                  context={{ inquiry: selected, onSaved: onVisitSaved }} />
                : ['MATERIAL', 'CASE', 'STYLE_TEMPLATE'].includes(event.eventType) ? <InquirySubjectCard inquiryId={selected.id} eventId={event.id} kind={event.eventType === 'CASE' ? 'CASE' : event.eventType === 'STYLE_TEMPLATE' ? 'STYLE_TEMPLATE' : 'MATERIAL'} title={event.subjectName || event.materialName || '推荐内容'} /> : <div className="chat-bubble">{event.content}</div>}<time>{dateLabel(event.createdAt)}</time></div></div>)}
          </div>
          {selected.status !== 'CLOSED' ? <form className="chat-composer" onSubmit={(event) => { event.preventDefault(); void sendReply(selected); }}>
            <textarea aria-label="继续沟通" rows={2} maxLength={2000} disabled={replyingId === selected.id} value={replyDrafts[selected.id] || ''} onChange={(event) => setReplyDrafts((current) => ({ ...current, [selected.id]: event.target.value }))} placeholder="输入消息，补充尺寸、预算、交付时间等信息" />
            <div><span>{sendStates[selected.id] === 'failed' ? (sendErrors[selected.id] || '发送失败，请重试') : `${(replyDrafts[selected.id] || '').length}/2000`}</span><button type="submit" disabled={!replyDrafts[selected.id]?.trim() || Boolean(replyingId)}>{replyingId === selected.id ? '发送中…' : sendStates[selected.id] === 'failed' ? '重试发送' : '发送'}</button></div>
          </form> : <div className="chat-closed-notice">该咨询已完成，暂时不能继续发送消息。</div>}
        </>}
      </section>
    </section>}
  </main>;
}
