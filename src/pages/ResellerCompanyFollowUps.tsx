import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiRequestError, apiRequest } from '../services/authSession';
import { newUuid } from '../services/uuid';
import { followUpStatusLabels, type FollowUpStatus, type FollowUpSummary } from '../services/resellerFollowUp';

type FollowUpRecord = FollowUpSummary & { id: string; note: string; createdAt: string };
type FollowUpPage = { records: FollowUpRecord[]; nextCursor: string | null };

const recordedAtFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
});
const statusOptions = Object.entries(followUpStatusLabels);

export default function ResellerCompanyFollowUps({ companyId, onSaved }: {
  companyId: string; onSaved: () => void;
}) {
  const [history, setHistory] = useState<FollowUpPage | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [revision, setRevision] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [status, setStatus] = useState<FollowUpStatus>('TO_CONTACT');
  const [note, setNote] = useState('');
  const [nextContactOn, setNextContactOn] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saved, setSaved] = useState(false);
  const controller = useRef<AbortController>(null);
  const submission = useRef<{ id: string; body: string }>(null);
  const endpoint = '/api/v1/reseller/companies/' + encodeURIComponent(companyId) + '/follow-ups';

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void apiRequest<FollowUpPage>(endpoint, { signal: request.signal, cache: 'no-store' })
      .then((page) => {
        if (!request.signal.aborted) setHistory(page);
      }).catch((error: unknown) => {
        if (!request.signal.aborted) {
          if (error instanceof ApiRequestError && error.status === 404) setHistory(null);
          setHistoryError(error instanceof Error ? error.message : '无法读取跟进记录。');
        }
      });
    return () => request.abort();
  }, [endpoint, revision]);

  async function loadMore() {
    const signal = controller.current?.signal;
    if (!history?.nextCursor || !signal || loadingMore) return;
    setLoadingMore(true);
    setHistoryError('');
    try {
      const page = await apiRequest<FollowUpPage>(endpoint + '?before=' + encodeURIComponent(history.nextCursor), {
        signal, cache: 'no-store',
      });
      if (!signal.aborted) setHistory({ ...page, records: [...history.records, ...page.records] });
    } catch (error) {
      if (!signal.aborted) {
        if (error instanceof ApiRequestError && error.status === 404) setHistory(null);
        setHistoryError(error instanceof Error ? error.message : '无法读取更多跟进记录。');
      }
    } finally {
      if (!signal.aborted) setLoadingMore(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const signal = controller.current?.signal;
    if (!signal || !note.trim() || saving || loadingMore) return;
    const body = JSON.stringify({ status, note: note.trim(), nextContactOn: nextContactOn || null });
    const request = submission.current?.body === body ? submission.current : { id: newUuid(), body };
    submission.current = request;
    setSaving(true);
    setSaved(false);
    setSaveError('');
    try {
      await apiRequest<FollowUpRecord>(endpoint + '/' + request.id, { method: 'PUT', body, signal });
      if (signal.aborted) return;
      submission.current = null;
      setNote('');
      setNextContactOn('');
      setSaved(true);
      setHistory(null);
      setHistoryError('');
      setRevision((current) => current + 1);
      onSaved();
    } catch (error) {
      if (!signal.aborted) {
        const message = error instanceof Error ? error.message : '跟进记录保存失败。';
        if (error instanceof ApiRequestError && error.status === 404) {
          setHistory(null);
          setHistoryError(message);
        } else {
          setSaveError(message);
        }
      }
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }

  return (
    <section className="reseller-panel reseller-follow-ups" id="reseller-follow-ups" tabIndex={-1} aria-labelledby="reseller-company-follow-ups">
      <div className="reseller-panel-header"><h2 id="reseller-company-follow-ups">客户跟进</h2></div>
      {saved && <p className="reseller-follow-up-feedback" role="status">跟进记录已保存。</p>}
      {history ? (
        <div className="reseller-follow-up-grid">
          <form className="reseller-follow-up-form" onSubmit={save}>
            <h3>新增跟进</h3>
            <fieldset disabled={saving || loadingMore}>
              <label>跟进状态
                <select value={status} onChange={(event) => setStatus(event.target.value as FollowUpStatus)}>
                  {statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label>下次联系日期
                <input type="date" value={nextContactOn} onChange={(event) => setNextContactOn(event.target.value)}
                  min="0001-01-01" max="9999-12-31" aria-describedby="reseller-next-contact-hint" />
              </label>
              <p id="reseller-next-contact-hint">最新记录的日期决定待办。留空会清除现有提醒。</p>
              <label className="reseller-follow-up-note">沟通备注
                <textarea required maxLength={2000} rows={4} value={note} onChange={(event) => setNote(event.target.value)} />
              </label>
            </fieldset>
            {saveError && <p className="reseller-follow-up-error" role="alert">{saveError}</p>}
            <button className="reseller-button reseller-button-primary" type="submit" disabled={!note.trim() || saving || loadingMore}>
              {saving ? '保存中…' : '保存跟进'}
            </button>
          </form>
          <div className="reseller-follow-up-history">
            <h3>跟进历史</h3>
            {history.records.length ? (
              <ol>
                {history.records.map((record) => (
                  <li key={record.id}>
                    <div><span className="reseller-pill">{followUpStatusLabels[record.status]}</span>
                      <time dateTime={record.createdAt}>{recordedAtFormat.format(new Date(record.createdAt))}</time></div>
                    <p>{record.note}</p>
                    {record.nextContactOn && <small>下次联系 <time dateTime={record.nextContactOn}>{record.nextContactOn}</time></small>}
                  </li>
                ))}
              </ol>
            ) : <p className="reseller-follow-up-empty">暂无跟进记录。</p>}
            {historyError && <p className="reseller-follow-up-error" role="alert">{historyError}</p>}
            {history.nextCursor && <button className="reseller-button" type="button" disabled={loadingMore || saving} onClick={() => void loadMore()}>
              {loadingMore ? '加载中…' : '查看更多记录'}
            </button>}
          </div>
        </div>
      ) : historyError ? (
        <div className="reseller-empty">
          <p role="alert">{historyError}</p>
          <button className="reseller-button" type="button" onClick={() => {
            setHistoryError('');
            setLoadingMore(false);
            setRevision((current) => current + 1);
          }}>重试加载</button>
        </div>
      ) : <p className="reseller-empty" role="status">正在读取跟进记录…</p>}
    </section>
  );
}
