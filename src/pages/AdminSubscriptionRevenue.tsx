import { useEffect, useRef, useState, type FormEvent } from 'react';
import SaasRegionFields, { emptyRegion } from '../components/SaasRegionFields';
import { apiRequest } from '../services/authSession';
import { formatSaasAmount as amount, parseSaasAmount } from '../services/saasRevenue';
import { shanghaiDay } from '../services/resellerFollowUp';
import './AdminSubscriptionOrdersPage.css';

interface Region { province: string; city: string; }
interface Receipt {
  amountCents: number; receivedOn: string; reference: string;
  refundOn: string | null; refundReference: string | null;
  provinceShareCents: number | null; cityShareCents: number | null; headquartersShareCents: number | null;
}
interface OrderRevenue {
  registeredRegion: Region | null; receipt: Receipt | null; allocationBlocker: string | null;
  orderedOn: string; attributionLocked: boolean; canVerifyRegisteredRegion: boolean;
}

interface AllocationPreview {
  orderId: string; orderedOn: string; region: Region | null; locked: boolean;
  amountCents: number; policyVersion: number; provinceId: string | null; cityId: string | null;
  provinceName: string | null; cityName: string | null; provinceRate: number; cityRate: number;
  provinceCents: number; cityCents: number; headquartersCents: number;
}

export default function AdminSubscriptionRevenue({ orderId, onPosted, onBusy }: {
  orderId: string; onPosted?: () => void; onBusy?: (busy: boolean) => void;
}) {
  const endpoint = '/api/v1/admin/subscription/orders/' + orderId;
  const [data, setData] = useState<OrderRevenue>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [regionDraft, setRegionDraft] = useState(emptyRegion);
  const [refundOpen, setRefundOpen] = useState(false);
  const [confirmedAllocation, setConfirmedAllocation] = useState(false);
  const [preview, setPreview] = useState<AllocationPreview>();
  const locked = useRef(false);
  const today = shanghaiDay.format();

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<OrderRevenue>(endpoint + '/revenue', { signal: controller.signal, cache: 'no-store' }).then((value) => {
      if (!controller.signal.aborted) setData(value);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '实收记录加载失败。');
    });
    return () => controller.abort();
  }, [endpoint, attempt]);

  async function save(path: string, success: string, body?: object) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    onBusy?.(true);
    setError('');
    setNotice('');
    setPreview(undefined);
    setConfirmedAllocation(false);
    try {
      if (path === '/allocation-preview') {
        setPreview(await apiRequest<AllocationPreview>(endpoint + path, { cache: 'no-store' }));
        return;
      }
      const confirming = path === '/allocation-preview/confirm';
      const value = await apiRequest<OrderRevenue>(endpoint + path, {
        method: confirming ? 'POST' : 'PUT', body: JSON.stringify(body),
      });
      setData(value);
      setNotice(success);
      if (confirming) onPosted?.();
      if (value.receipt?.refundOn) setRefundOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败，请重试。');
    } finally {
      locked.current = false;
      setBusy(false);
      onBusy?.(false);
    }
  }

  function submitRegion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save('/registered-region', '企业注册区域已登记。', regionDraft);
  }

  function submitReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const amountCents = parseSaasAmount(String(values.get('amount')).trim());
    if (amountCents === null) {
      setError('请输入有效的实收金额，最多保留两位小数。');
      return;
    }
    void save('/receipt', '订单实收已登记。', { amountCents, receivedOn: values.get('date'), reference: values.get('reference') });
  }

  function submitRefund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void save('/refund', '全额退款已登记。', { refundOn: values.get('date'), reference: values.get('reference') });
  }

  const region = data?.registeredRegion;
  const receipt = data?.receipt;
  return <section className="admin-order-subscription-section admin-order-revenue">
    <h3>实收与分益</h3>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!data && (error
      ? <button className="admin-orders-secondary" type="button" onClick={() => { setError(''); setAttempt((value) => value + 1); }}>重新加载</button>
      : <p role="status">正在读取实收记录…</p>)}
    {data && <>
      <p>分益归属按下单日 {data.orderedOn}（北京时间）确定。</p>
      {region ? <p>订单注册区域　{region.province} · {region.city}</p> : <p>订单缺少注册区域。</p>}
      {data.canVerifyRegisteredRegion && <form className="admin-order-revenue-form" onSubmit={submitRegion}>
          <p>{receipt?.provinceShareCents != null
            ? '该订单已分账。仅补录企业注册地供以后下单使用，原分账保持不变。'
            : '核实下单时的注册省市后，系统会按下单日合同预览分成。确认分账后才会入账。'}</p>
          <SaasRegionFields value={regionDraft} onChange={setRegionDraft} registered disabled={busy} />
          <button className="admin-orders-secondary" type="submit" disabled={busy || !regionDraft.province || !regionDraft.city}>登记注册区域</button>
        </form>}
      {!receipt ? onPosted ? <p>未找到实收，请返回订单详情核实。</p> : <form className="admin-order-revenue-form" onSubmit={submitReceipt}>
        <p>确认线下款项到账后，按实际金额与收款流水登记。</p>
        <label>实收金额（元）<input name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" max="9999999999.99" required disabled={busy} /></label>
        <label>收款日期<input name="date" type="date" min="2000-01-01" max={today} defaultValue={today} required disabled={busy} /></label>
        <label>收款流水号<input name="reference" maxLength={120} required disabled={busy} /></label>
        <button className="admin-orders-primary" type="submit" disabled={busy}>登记实收</button>
      </form> : <>
        <dl className="admin-order-revenue-data">
          <div><dt>实收金额</dt><dd>{amount(receipt.amountCents)}</dd></div>
          <div><dt>收款日期</dt><dd>{receipt.receivedOn}</dd></div>
          <div><dt>收款流水号</dt><dd>{receipt.reference}</dd></div>
          {receipt.provinceShareCents !== null && <>
            <div><dt>省级分益</dt><dd>{amount(receipt.provinceShareCents)}</dd></div>
            <div><dt>市级分益</dt><dd>{amount(receipt.cityShareCents ?? 0)}</dd></div>
            <div><dt>总部份额</dt><dd>{amount(receipt.headquartersShareCents ?? 0)}</dd></div>
          </>}
          {receipt.refundOn && <>
            <div><dt>全额退款日期</dt><dd>{receipt.refundOn}</dd></div>
            <div><dt>退款流水号</dt><dd>{receipt.refundReference}</dd></div>
          </>}
        </dl>
        {receipt.provinceShareCents === null && <div className="admin-order-revenue-actions">
          {data.allocationBlocker ? <p>{data.allocationBlocker}。</p>
            : !region ? <p>请先核实历史订单的注册地区，再预览分账。</p>
            : !preview ? <button className="admin-orders-secondary" type="button" disabled={busy}
                onClick={() => void save('/allocation-preview', '')}>预览分账</button>
            : <>
              <div className="admin-allocation-preview">
                <strong>方案 V{preview.policyVersion} · 实收 {amount(preview.amountCents)}</strong>
                <p>{preview.locked ? '下单时已锁定归属' : '按下单日合同核算'} · {preview.region ? preview.region.province + ' ' + preview.region.city : '无地区快照'}</p>
                <dl>
                  <div><dt>省代 · {preview.provinceName || '无'}（{preview.provinceRate}%）</dt><dd>{amount(preview.provinceCents)}</dd></div>
                  <div><dt>市代 · {preview.cityName || '无'}（{preview.cityRate}%）</dt><dd>{amount(preview.cityCents)}</dd></div>
                  <div><dt>总部留存</dt><dd>{amount(preview.headquartersCents)}</dd></div>
                </dl>
              </div>
              {!data.attributionLocked && <label>
                <input type="checkbox" checked={confirmedAllocation} disabled={busy} onChange={(event) => setConfirmedAllocation(event.target.checked)} />
                已核对下单日期和当时生效的代理合同
              </label>}
              <button className="admin-orders-primary" type="button"
                disabled={busy || (!data.attributionLocked && !confirmedAllocation)}
                onClick={() => void save('/allocation-preview/confirm', '已生成分益账目。', preview)}>确认分账</button>
            </>}
        </div>}
        {!onPosted && !receipt.refundOn && (refundOpen ? <form className="admin-order-revenue-form" onSubmit={submitRefund}>
          <p>仅在原款项已全额退回后登记。退款由总部单独处理，代理分益保持不变。</p>
          <label>退款日期<input name="date" type="date" min={receipt.receivedOn} max={today} defaultValue={today} required disabled={busy} /></label>
          <label>退款流水号<input name="reference" maxLength={120} required disabled={busy} /></label>
          <button className="admin-orders-secondary" type="button" disabled={busy} onClick={() => setRefundOpen(false)}>取消</button>
          <button className="admin-orders-primary" type="submit" disabled={busy}>确认登记全额退款</button>
        </form> : <button className="admin-orders-secondary" type="button" disabled={busy} onClick={() => setRefundOpen(true)}>登记全额退款</button>)}
      </>}
    </>}
  </section>;
}
