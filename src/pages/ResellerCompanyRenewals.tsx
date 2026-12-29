import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiRequestError } from '../services/authSession';
import { createResellerRenewal, loadResellerRenewals, subscriptionOrderStatusLabel, type ResellerRenewals, type SubscriptionOrder } from '../services/subscription';

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });
const refreshOnConflict = new Set(['PENDING_SUBSCRIPTION_APPLICATION', 'RENEWAL_PLAN_CHANGED', 'IDEMPOTENCY_CONFLICT']);

function displayDate(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? dateFormat.format(time) : '—';
}

export default function ResellerCompanyRenewals({ companyId, onRefreshCompany }: {
  companyId: string; onRefreshCompany: () => void;
}) {
  const [data, setData] = useState<ResellerRenewals | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [submissionError, setSubmissionError] = useState('');
  const [lastSubmission, setLastSubmission] = useState<SubscriptionOrder | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const controller = useRef<AbortController>(null);
  const submittingRef = useRef(false);
  const currentPlan = data?.currentPlan;
  const submittedOrder = lastSubmission
    && (data?.orders.find((order) => order.id === lastSubmission.id) ?? lastSubmission);
  const notice = submittedOrder?.status === 'PENDING'
    ? `申请 ${submittedOrder.orderNo} 已提交，等待平台审核。`
    : '';

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    void loadResellerRenewals(companyId, request.signal).then((result) => {
      if (!request.signal.aborted) setData(result);
    }).catch((error: unknown) => {
      if (request.signal.aborted) return;
      if (error instanceof ApiRequestError && (error.status === 404 || error.status === 403)) setData(null);
      setLoadError(error instanceof Error ? error.message : '暂时无法读取续费申请。');
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [companyId, revision]);

  function refresh() {
    setLoadError('');
    setLoading(true);
    setRevision((current) => current + 1);
    onRefreshCompany();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const signal = controller.current?.signal;
    if (!signal || !currentPlan?.eligible || data?.pending || loadError || loading
        || !confirmation.trim() || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmissionError('');
    setLastSubmission(null);
    try {
      const order = await createResellerRenewal(companyId, currentPlan.code, confirmation.trim(), signal);
      if (signal.aborted) return;
      setConfirmation('');
      setLastSubmission(order);
      refresh();
    } catch (error) {
      if (signal.aborted) return;
      setSubmissionError(error instanceof Error ? error.message : '续费申请提交失败，请重试。');
      if (error instanceof ApiRequestError && (error.status === 404 || (error.code && refreshOnConflict.has(error.code)))) {
        refresh();
      }
    } finally {
      submittingRef.current = false;
      if (!signal.aborted) setSubmitting(false);
    }
  }

  return (
    <section className="reseller-panel reseller-renewal" id="reseller-renewal" tabIndex={-1} aria-labelledby="reseller-renewal-title">
      <div className="reseller-panel-header">
        <h2 id="reseller-renewal-title">代理商代办续费</h2>
        <button className="reseller-button" type="button" disabled={loading || submitting} onClick={refresh}>刷新申请</button>
      </div>
      <div className="reseller-renewal-body">
        {notice && <p className="reseller-renewal-notice" role="status">{notice}</p>}
        {loadError && <p className="reseller-follow-up-error" role="alert">{loadError}</p>}
        {submissionError && <p className="reseller-follow-up-error" role="alert">{submissionError}</p>}
        {loading && !data && <p role="status">正在读取续费申请…</p>}
        {data && (
          <div className="reseller-renewal-grid">
            <div className="reseller-renewal-application">
              {currentPlan && <dl className="reseller-renewal-meta">
                <div><dt>当前套餐</dt><dd>{currentPlan.name}</dd></div>
                <div><dt>当前到期日</dt><dd><time dateTime={currentPlan.expiresAt}>{displayDate(currentPlan.expiresAt)}</time></dd></div>
              </dl>}
              {data.pending ? (
                <div className="reseller-renewal-pending">
                  <strong>已有待审核的订阅申请</strong>
                  <p>{data.pending.orderNo} · {data.pending.planName}</p>
                  <small>提交于 {displayDate(data.pending.createdAt)}</small>
                </div>
              ) : currentPlan?.eligible ? (
                <form className="reseller-follow-up-form" onSubmit={submit}>
                  <label>企业确认说明
                    <textarea required maxLength={500} rows={3} value={confirmation} disabled={submitting}
                      placeholder="填写企业确认方式、联系人及确认结果"
                      onChange={(event) => setConfirmation(event.target.value)} />
                  </label>
                  <p className="reseller-renewal-hint">提交后由平台审核。通过后按原套餐续费 30 天。</p>
                  <button type="submit" className="reseller-button reseller-button-primary"
                    disabled={!confirmation.trim() || loading || Boolean(loadError) || submitting}>
                    {submitting ? '提交中…' : '提交续费申请'}
                  </button>
                </form>
              ) : <p className="reseller-renewal-hint">企业开通可续费的正式套餐后，可以在这里申请原套餐续费。</p>}
            </div>
            <div className="reseller-follow-up-history">
              <h3>本代理商的续费记录</h3>
              {data.orders.length ? <ol>{data.orders.map((order) => (
                <li key={order.id}>
                  <div>
                    <strong>{order.planName}</strong>
                    <span className="reseller-pill" data-tone={order.status === 'ACTIVATED' ? 'good'
                      : order.status === 'REJECTED' ? 'danger' : order.status === 'PENDING' ? 'warning' : 'neutral'}>
                      {subscriptionOrderStatusLabel(order)}
                    </span>
                  </div>
                  <small>{order.orderNo} · <time dateTime={order.createdAt}>{displayDate(order.createdAt)}</time></small>
                  {order.reviewNote && <p>审核意见：{order.reviewNote}</p>}
                </li>
              ))}</ol> : <p className="reseller-follow-up-empty">暂无代办续费记录。</p>}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
