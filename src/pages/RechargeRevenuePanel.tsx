import { useEffect, useRef, useState, type FormEvent } from 'react';
import SaasRegionFields, { emptyRegion, type RegionSelection } from '../components/SaasRegionFields';
import { apiRequest } from '../services/authSession';
import type { RechargeOrder } from '../services/credits';
import './SaasOperations.css';

interface Revenue {
  orderId: string; company: boolean; amountCents: number; paidAt: string | null;
  province: string | null; city: string | null; provinceId: string | null; cityId: string | null; provinceName: string | null; cityName: string | null;
  provinceRate: number | null; cityRate: number | null; policyVersion: number | null;
  provinceCents: number | null; cityCents: number | null; headquartersCents: number | null;
  allocatedAt: string | null; blocker: string | null; orderedOn: string; canVerifyRegisteredRegion: boolean;
}
interface Exceptions { items: Revenue[]; hasNext: boolean }
const root = '/api/v1/admin/credits/recharge-orders/';
const money = (amount: number | null) => amount == null ? '—' : '¥' + (amount / 100).toFixed(2);
const date = (time: string | null) => time ? new Date(time).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }) : '待核实';

export function RevenueDialog({ id, close, posted }: { id: string; close: () => void; posted: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<Revenue>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [regionDraft, setRegionDraft] = useState<RegionSelection>(emptyRegion);
  useEffect(() => {
    const controller = new AbortController();
    const element = dialog.current!;
    element.showModal();
    apiRequest<Revenue>(root + id + '/revenue', { signal: controller.signal, cache: 'no-store' })
      .then(setDetail).catch((err) => { if (!controller.signal.aborted) setError(err.message); });
    return () => { controller.abort(); element.close(); };
  }, [id]);
  async function allocate() {
    if (busy || !detail?.policyVersion || detail.allocatedAt || detail.blocker) return;
    setBusy(true); setError('');
    try {
      const result = await apiRequest<Revenue>(root + id + '/allocate-revenue', {
        method: 'POST', body: JSON.stringify(detail),
      });
      setDetail(result);
      posted();
    } catch (err) { setError(err instanceof Error ? err.message : '补分失败，请关闭后重试。'); }
    finally { setBusy(false); }
  }
  async function verifyRegion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !regionDraft.province || !regionDraft.city) return;
    setBusy(true); setError('');
    try {
      const result = await apiRequest<Revenue>(root + id + '/registered-region', {
        method: 'PUT', body: JSON.stringify(regionDraft),
      });
      setDetail(result);
    } catch (err) { setError(err instanceof Error ? err.message : '核实注册地区失败，请重试。'); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="saas-ops saas-ops-dialog" aria-labelledby="revenue-title"
    onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
    <header><h2 id="revenue-title">{detail?.allocatedAt ? '已入账分成' : '充值分成核对'}</h2>
      <button disabled={busy} onClick={close}>关闭</button></header>
    <p>订单号 {id}</p>
    {error && <p role="alert">{error}</p>}
    {!detail && !error && <p>正在读取分成…</p>}
    {detail && <>
      <p>{detail.company ? '企业算力' : '个人充值'} · {detail.province || '省份待核实'} {detail.city} · 到账 {date(detail.paidAt)}</p>
      <header><strong>实收 {money(detail.amountCents)}</strong><span>税率 0% · {detail.policyVersion ? '方案 V' + detail.policyVersion : '暂无方案'}</span></header>
      {detail.blocker && <p role="alert">{detail.blocker}</p>}
      {detail.canVerifyRegisteredRegion && <form onSubmit={(event) => void verifyRegion(event)}>
        <p>请核对下单日（{detail.orderedOn}）的注册地区和代理合同。提交后补齐缺失的注册资料并显示分成预览，确认补分后才会入账。</p>
        <SaasRegionFields registered value={regionDraft} onChange={setRegionDraft} disabled={busy} />
        <button type="submit" disabled={busy || !regionDraft.province || !regionDraft.city}>{busy ? '核实中…' : '核实历史注册地区'}</button>
      </form>}
      {detail.provinceCents != null && <div className="saas-ops-detail">
        <header><span>省代 · {detail.provinceName || '无'}（{detail.provinceRate}%）</span><strong>{money(detail.provinceCents)}</strong></header>
        <header><span>市代 · {detail.cityName || '无'}（{detail.cityRate}%）</span><strong>{money(detail.cityCents)}</strong></header>
        <header><span>总部留存</span><strong>{money(detail.headquartersCents)}</strong></header>
      </div>}
      {detail.allocatedAt ? <p role="status">入账时间 {date(detail.allocatedAt)}</p> : !detail.blocker && <>
        <p>按下单时的代理归属和当前方案补记收益，不会再次发放积分。</p>
        <button className="primary" disabled={busy || !!error} onClick={() => void allocate()}>{busy ? '提交中…' : '确认补分'}</button>
      </>}
    </>}
  </dialog>;
}

export default function RechargeRevenuePanel({ orders, orderId, select }: {
  orders: RechargeOrder[]; orderId: string; select: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    orders: RechargeOrder[]; page: number; revision: number; data?: Exceptions; error?: string;
  }>();
  const current = result?.orders === orders && result.page === page && result.revision === revision ? result : undefined;
  const data = current?.data;
  const error = current?.error;
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Exceptions>(root + 'revenue-exceptions?page=' + page, { signal: controller.signal, cache: 'no-store' })
      .then((value) => {
        if (controller.signal.aborted) return;
        if (!value.items.length && page > 1) setPage(page - 1);
        else setResult({ orders, page, revision, data: value });
      }).catch((err) => {
        if (!controller.signal.aborted) setResult({ orders, page, revision, error: err.message || '核对失败，请重试。' });
      });
    return () => controller.abort();
  }, [orders, page, revision]);
  const refresh = () => setRevision((value) => value + 1);
  return <section className="saas-ops" aria-label="充值分成异常">
    <header><h2>充值分成异常</h2><button onClick={refresh}>刷新核对</button></header>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p>正在核对到账订单…</p>}
    {data && !data.items.length && <p>暂无待补分或金额异常的充值订单。</p>}
    {data?.items.map((item) => <div key={item.orderId} className="saas-ops-row">
      <div><strong>{item.company ? '企业' : '个人'} · {money(item.amountCents)}</strong><small>{item.orderId}</small></div>
      <div>{item.province} {item.city}<small>{date(item.paidAt)}</small></div>
      <span>{item.blocker || '已到账，待补分'}</span>
      <button onClick={() => select(item.orderId)}>{item.blocker ? '查看原因' : '预览补分'}</button>
    </div>)}
    {data && (page > 1 || data.hasNext) && <div className="saas-ops-actions">
      <button disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button>第 {page} 页
      <button disabled={!data.hasNext} onClick={() => setPage(page + 1)}>下一页</button></div>}
    {orderId && <RevenueDialog key={orderId} id={orderId} close={() => select('')} posted={refresh} />}
  </section>;
}
