import { createId } from '../utils/id';
import { useEffect, useRef, useState } from 'react';
import {
  cancelRechargeOrder, createRechargeOrder, createTestRechargeOrder, loadCredits, loadRechargeOrders, loadRechargePaymentChannels,
  loadRechargeRate, loadTestProduct, rechargePaymentLabels, startRechargePayment,
  type CreditSummary, type RechargeCheckout, type RechargeOrder, type RechargePaymentChannel, type TestProduct,
} from '../services/creditRecharge';
import './CreditsPage.css';

const eventLabels: Record<string, string> = {
  SIGNUP_GRANT: '新用户初始积分',
  ADMIN_GRANT: '管理员发放',
  GENERATION_RESERVE: '效果图生成',
  GENERATION_REFUND: '生成失败退回',
  RECHARGE: '积分充值',
};
const rechargePlans = [
  { credits: 99 },
  { credits: 199 },
] as const;

export default function CreditsPage() {
  const [summary, setSummary] = useState<CreditSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedPlan, setSelectedPlan] = useState(0);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [orders, setOrders] = useState<RechargeOrder[]>([]);
  const [orderBusy, setOrderBusy] = useState(false);
  const [orderError, setOrderError] = useState('');
  const [paymentChannels, setPaymentChannels] = useState<RechargePaymentChannel[]>([]);
  const [paymentOrder, setPaymentOrder] = useState<RechargeOrder | null>(null);
  const [checkout, setCheckout] = useState<RechargeCheckout | null>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const orderRequest = useRef<{ credits: number; key: string } | null>(null);
  const [rechargeRate, setRechargeRate] = useState<number | null>(null);
  const [rateError, setRateError] = useState('');
  const [testProduct, setTestProduct] = useState<TestProduct | null>(null);
  const [testOrderBusy, setTestOrderBusy] = useState(false);
  const [testOrderError, setTestOrderError] = useState('');
  useEffect(() => {
    let active = true;
    void loadTestProduct().then((product) => { if (active) setTestProduct(product); })
      .catch(() => { if (active) setTestProduct(null); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    void loadRechargeRate().then(({ creditsPerYuan }) => { if (active) setRechargeRate(creditsPerYuan); })
      .catch(() => { if (active) setRateError('充值比例读取失败，请刷新页面重试。'); });
    return () => { active = false; };
  }, []);
  const load = async () => {
    setLoading(true); setError('');
    try { setSummary(await loadCredits()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '积分账户读取失败。'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void Promise.resolve().then(load); }, []);
  useEffect(() => { void loadRechargeOrders().then(setOrders).catch(() => setOrderError('充值订单读取失败，请刷新页面重试。')); }, []);
  useEffect(() => { void loadRechargePaymentChannels().then(setPaymentChannels).catch(() => {}); }, []);
  const openPayment = (order: RechargeOrder) => {
    setCheckout(null);
    setPaymentError('');
    setPaymentOrder(order);
  };
  const paymentOrderId = paymentOrder?.id;
  useEffect(() => {
    if (!paymentOrderId || !checkout || paymentOrder?.status !== 'PENDING_PAYMENT') return;
    let active = true;
    let checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const fresh = await loadRechargeOrders();
        const updated = fresh.find((order) => order.id === paymentOrderId);
        if (!active || !updated || updated.status === 'PENDING_PAYMENT') return;
        setOrders(fresh);
        setPaymentOrder(updated);
        if (updated.status === 'PAID') void load();
      } catch {
        // The next poll retries transient failures while the checkout is open.
      } finally { checking = false; }
    };
    const timer = window.setInterval(() => void check(), 4000);
    return () => { active = false; window.clearInterval(timer); };
  }, [checkout, paymentOrderId, paymentOrder?.status]);

  const startPayment = async (channel: RechargePaymentChannel) => {
    if (!paymentOrder || paymentBusy) return;
    setPaymentBusy(true);
    setPaymentError('');
    try {
      const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const response = await startRechargePayment(paymentOrder.id, channel, mobile);
      setCheckout(response);
      const updated = { ...paymentOrder, paymentChannel: channel };
      setPaymentOrder(updated);
      setOrders((current) => current.map((order) => order.id === updated.id ? updated : order));
    } catch (reason) {
      setPaymentError(reason instanceof Error ? reason.message : '付款入口加载失败，请重试。');
      try {
        const fresh = await loadRechargeOrders();
        setOrders(fresh);
        const updated = fresh.find((order) => order.id === paymentOrder.id);
        if (updated) setPaymentOrder(updated);
      } catch { /* Keep the original payment error. */ }
    } finally { setPaymentBusy(false); }
  };
  const createOrder = async () => {
    setOrderBusy(true); setOrderError('');
    try {
      const credits = rechargePlans[selectedPlan].credits;
      if (orderRequest.current?.credits !== credits) orderRequest.current = { credits, key: createId() };
      const order = await createRechargeOrder(credits, orderRequest.current.key);
      setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)]);
      orderRequest.current = null;
      setShowConfirmation(false);
      if (paymentChannels.length && order.status === 'PENDING_PAYMENT') openPayment(order);
    } catch (reason) { setOrderError(reason instanceof Error ? reason.message : '创建订单失败。'); }
    finally { setOrderBusy(false); }
  };
  const channelsForOrder = paymentChannels.filter((channel) => !paymentOrder?.paymentChannel || paymentOrder.paymentChannel === channel);
  const planPrice = (credits: number, rate: number) => (Math.ceil(credits * 100 / rate) / 100).toFixed(2);
  const cancelOrder = async (id: string) => {
    setOrderBusy(true); setOrderError('');
    try { const order = await cancelRechargeOrder(id); setOrders((current) => current.map((item) => item.id === id ? order : item)); }
    catch (reason) { setOrderError(reason instanceof Error ? reason.message : '取消订单失败。'); }
    finally { setOrderBusy(false); }
  };
  const createTestOrder = async () => {
    if (!testProduct?.enabled || testOrderBusy) return;
    setTestOrderBusy(true); setTestOrderError('');
    try {
      const order = await createTestRechargeOrder(`test-${createId()}`);
      setOrders((current) => [order, ...current.filter((item) => item.id !== order.id)]);
      if (order.status === 'PENDING_PAYMENT') {
        if (paymentChannels.length) openPayment(order);
        else setTestOrderError('在线付款方式暂未开放，请稍后重试。');
      }
    } catch (reason) {
      setTestOrderError(reason instanceof Error ? reason.message : '创建测试订单失败。');
    } finally { setTestOrderBusy(false); }
  };

  return <div className="credits-page">
    <header className="credits-heading"><div><span>ACCOUNT / CREDITS</span><h1>我的积分</h1></div><button type="button" onClick={() => void load()} disabled={loading}>{loading ? '同步中' : '刷新'}</button></header>
    {error && <div className="credits-error" role="alert">{error}</div>}
    <section className="credits-summary">
      <div><small>可用积分</small><strong>{summary?.account.balance ?? 0}</strong><span>生成费用以各创作页面确认价格为准</span></div>
      <p>积分用于效果图生成；充值完成后积分会记入账户。</p>
    </section>
    <section id="recharge" className="credits-recharge" aria-labelledby="credits-recharge-title">
      <div className="credits-recharge-heading"><div><span>RECHARGE</span><h2 id="credits-recharge-title">充值积分</h2></div><small>{rechargeRate ? `¥1 = ${rechargeRate} 积分` : '正在读取充值比例'}</small></div>
      {rateError && <p className="credits-error" role="alert">{rateError}</p>}
      <div className="credits-plans" role="radiogroup" aria-label="选择充值档位">
        {rechargePlans.map((plan, index) => <button key={plan.credits} type="button" role="radio" aria-checked={selectedPlan === index} className={selectedPlan === index ? 'selected' : ''} onClick={() => setSelectedPlan(index)}><strong>{plan.credits} <span>积分</span></strong><small>{rechargeRate ? `¥${planPrice(plan.credits, rechargeRate)}` : '价格读取中'}</small></button>)}
      </div>
      <div className="credits-recharge-footer"><p>{paymentChannels.length ? paymentChannels.map((channel) => rechargePaymentLabels[channel]).join(' · ') : '在线付款暂未开放。创建订单后，请联系平台核实线下付款方式；确认到账后发放积分。'}</p><button type="button" disabled={!rechargeRate || orderBusy} onClick={() => setShowConfirmation(true)}>创建充值订单</button></div>
      {testProduct?.enabled && <div className="credits-test-product">
        <div><span>PAYMENT TEST</span><strong>{testProduct.name}</strong><small>¥{(testProduct.priceCents / 100).toFixed(2)} · 到账 {testProduct.credits} 积分（验证完成后下架）</small></div>
        <button type="button" disabled={testOrderBusy || !paymentChannels.length} onClick={() => void createTestOrder()}>{testOrderBusy ? '创建中…' : `¥${(testProduct.priceCents / 100).toFixed(2)} 支付验证`}</button>
        {testOrderError && <p className="credits-error" role="alert">{testOrderError}</p>}
      </div>}
    </section>
    <section className="credits-orders"><header><h2>充值订单</h2><button type="button" onClick={() => { void loadRechargeOrders().then(setOrders).catch(() => setOrderError('充值订单读取失败。')); void load(); }}>刷新状态</button></header>
      {orderError && <p className="credits-error" role="alert">{orderError}</p>}
      {!orders.length ? <p className="credits-empty">暂无充值订单。</p> : <div className="credits-order-list">{orders.map((order) => <article key={order.id}>
        <div><strong>{order.credits} 积分 · ¥{(order.amountCents / 100).toFixed(2)}</strong><small>{new Date(order.createdAt).toLocaleString('zh-CN')} · {order.id}{order.paymentChannel ? ` · ${rechargePaymentLabels[order.paymentChannel]}` : ''}</small></div>
        <span>{order.status === 'PAID' ? '已到账' : order.status === 'CANCELLED' ? '已取消' : '待支付'}</span>
        {order.status === 'PENDING_PAYMENT' && paymentChannels.some((channel) => !order.paymentChannel || channel === order.paymentChannel) && <button type="button" disabled={orderBusy} onClick={() => openPayment(order)}>去付款</button>}
        {order.status === 'PENDING_PAYMENT' && !order.paymentChannel && <button type="button" disabled={orderBusy} onClick={() => void cancelOrder(order.id)}>取消订单</button>}
      </article>)}</div>}
    </section>
    <section className="credits-ledger"><header><div><span>TRANSACTION LEDGER</span><h2>积分流水</h2></div><small>最近 {summary?.entries.length ?? 0} 条</small></header>
      {loading ? <div className="credits-empty">正在读取积分记录…</div> : !summary?.entries.length ? <div className="credits-empty">暂时没有积分记录。</div> : <div className="credits-rows">{summary.entries.map((entry) => <div key={entry.id}><span><strong>{eventLabels[entry.eventType] || entry.eventType}</strong><small>{entry.note || '积分变动'} · {new Date(entry.createdAt).toLocaleString('zh-CN')}</small></span><b className={entry.delta > 0 ? 'positive' : 'negative'}>{entry.delta > 0 ? '+' : ''}{entry.delta}</b><em>余额 {entry.balanceAfter}</em></div>)}</div>}
    </section>
    {showConfirmation && rechargeRate && <div className="credits-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !orderBusy) setShowConfirmation(false); }}><section className="credits-dialog" role="dialog" aria-modal="true" aria-labelledby="credits-dialog-title"><header><h2 id="credits-dialog-title">确认充值订单</h2><button type="button" aria-label="关闭" disabled={orderBusy} onClick={() => setShowConfirmation(false)}>×</button></header><dl><div><dt>充值积分</dt><dd>{rechargePlans[selectedPlan].credits} 积分</dd></div><div><dt>应付金额</dt><dd>¥{planPrice(rechargePlans[selectedPlan].credits, rechargeRate)}</dd></div></dl>{orderError && <p className="credits-error" role="alert">{orderError}</p>}<button type="button" className="credits-dialog-primary" disabled={orderBusy} onClick={() => void createOrder()}>{orderBusy ? '创建中…' : '确认创建'}</button></section></div>}
    {paymentOrder && <div className="credits-dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !paymentBusy) setPaymentOrder(null); }}>
      <section className="credits-dialog credits-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="credits-payment-title">
        <header><h2 id="credits-payment-title">支付充值订单</h2><button type="button" aria-label="关闭" disabled={paymentBusy} onClick={() => setPaymentOrder(null)}>×</button></header>
        <dl><div><dt>{paymentOrder.credits} 积分</dt><dd>¥{(paymentOrder.amountCents / 100).toFixed(2)}</dd></div></dl>
        {paymentOrder.status === 'PAID' ? <p role="status">支付成功，积分已入账。</p> : paymentOrder.status === 'CANCELLED' ? <p role="status">订单已取消。</p> : checkout?.qrImage ? <>
          <img src={checkout.qrImage} alt="微信支付二维码" />
          <p>请使用微信扫一扫付款，支付后会自动刷新订单状态。</p>
        </> : checkout?.paymentUrl ? <>
          <a className="credits-dialog-primary" href={checkout.paymentUrl}>前往支付宝付款</a>
          <p>支付后可返回此页查看到账结果。</p>
        </> : <>
          <div className="credits-payment-methods">{channelsForOrder.map((channel) => <button key={channel} className="credits-dialog-primary" type="button" disabled={paymentBusy} onClick={() => void startPayment(channel)}>{rechargePaymentLabels[channel]}</button>)}</div>
          {paymentBusy && <p role="status">正在打开收银台…</p>}
          {!channelsForOrder.length && <p>该订单的在线付款方式暂不可用。</p>}
        </>}
        {paymentError && <p className="credits-error" role="alert">{paymentError}</p>}
      </section>
    </div>}
  </div>;
}
