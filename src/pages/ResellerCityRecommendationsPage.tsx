import { useEffect, useRef, useState, type FormEvent } from 'react';
import SaasRegionFields, { emptyRegion } from '../components/SaasRegionFields';
import CityResellerRecommendationList from '../components/CityResellerRecommendationList';
import { apiRequest } from '../services/authSession';
import { portalRecommendationPath, type PortalRecommendations } from '../services/cityResellerRecommendations';
import { newUuid } from '../services/uuid';
import './ResellerPage.css';

export default function ResellerCityRecommendationsPage() {
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ page: number; attempt: number; data?: PortalRecommendations; error?: string }>();
  const [sending, setSending] = useState(false);
  const [region, setRegion] = useState(emptyRegion);
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>();
  const pending = useRef<{ body: string; key: string } | null>(null);
  const submitting = useRef(false);
  const current = response?.page === page && response.attempt === attempt ? response : undefined;
  const data = current?.data;

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<PortalRecommendations>(portalRecommendationPath + '?page=' + page, { signal: controller.signal, cache: 'no-store' })
      .then((result) => { if (!controller.signal.aborted) setResponse({ page, attempt, data: result }); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResponse({ page, attempt, error: error instanceof Error ? error.message : '推荐记录加载失败。' });
      });
    return () => controller.abort();
  }, [page, attempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !region.province || !region.city) return;
    const form = event.currentTarget;
    const body = JSON.stringify(Object.fromEntries(new FormData(form)));
    if (pending.current?.body !== body) pending.current = { body, key: newUuid() };
    submitting.current = true;
    setSending(true);
    setFeedback(undefined);
    try {
      await apiRequest(portalRecommendationPath, { method: 'POST', body, headers: { 'Idempotency-Key': pending.current.key } });
      pending.current = null;
      form.reset();
      setRegion(emptyRegion);
      setFeedback({ error: false, message: '推荐已提交，等待总部审批。' });
      setPage(1);
      setAttempt((value) => value + 1);
    } catch (error) {
      setFeedback({ error: true, message: error instanceof Error ? error.message : '推荐提交失败。' });
    } finally {
      submitting.current = false;
      setSending(false);
    }
  }

  return <div className="reseller-content city-recommendation-layout">
    <header className="reseller-page-heading">
      <div><h1>市级代理推荐</h1><p>推荐本省的市代人选，并查看总部审核和开通进度。</p></div>
    </header>
    {current?.error && <p className="city-recommendation-error" role="alert">{current.error} <button className="reseller-button" type="button"
      onClick={() => setAttempt((value) => value + 1)}>重试</button></p>}
    {!current && <p role="status">正在读取推荐记录…</p>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'} className={feedback.error ? 'city-recommendation-error' : undefined}>{feedback.message}</p>}
    {data && <>
      <section className="city-recommendation-panel"><h2>提交市代推荐</h2>
        {data.provinceCodes.length ? <form className="city-recommendation-form" onSubmit={(event) => void submit(event)}>
          <SaasRegionFields value={region} onChange={setRegion} provinceCodes={data.provinceCodes} disabled={sending} />
          <label>拟签约代理名称<input name="candidateName" maxLength={160} required disabled={sending} /></label>
          <label>联系人<input name="contactName" maxLength={120} required disabled={sending} /></label>
          <label>联系方式<input name="contactInfo" maxLength={200} required disabled={sending} /></label>
          <label className="city-recommendation-wide">推荐说明<textarea name="note" maxLength={1000} disabled={sending} /></label>
          <div className="city-recommendation-actions"><button className="reseller-button" type="submit" disabled={sending || !region.province || !region.city}>{sending ? '提交中…' : '提交总部审批'}</button></div>
        </form> : <p className="city-recommendation-empty">有效的省级代理可提交推荐。你仍可查看本账号的历史推荐。</p>}
      </section>
      <section className="city-recommendation-panel"><h2>我的推荐</h2>
        <CityResellerRecommendationList items={data.recommendations.items} />
        {(page > 1 || data.recommendations.hasNext) && <div className="city-recommendation-pagination">
          <button className="reseller-button" type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button>
          <span>第 {page} 页</span>
          <button className="reseller-button" type="button" disabled={!data.recommendations.hasNext} onClick={() => setPage(page + 1)}>下一页</button>
        </div>}
      </section>
    </>}
  </div>;
}
