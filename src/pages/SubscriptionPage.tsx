import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../stores/appStore';
import { Check, CircleHelp, Coins, Sparkles, X } from 'lucide-react';
import { CREDIT_PACKS, PLANS, findPlan, formatCredits, formatPrice } from '../subscription/catalog';
import type { Plan } from '../subscription/types';
import { fetchCreditSummary, type CreditSummary } from '../services/credits';
import { createRechargeOrder, createSubscriptionOrder, loadRechargeOrders, rechargePaymentLabels, startRechargePayment, type RechargeCheckout, type RechargeOrder, type RechargePaymentChannel } from '../services/creditRecharge';
import { createId } from '../utils/id';
import './SubscriptionPage.css';

type Cycle = 'month' | 'year';

const totalCredits = (plan: Plan) => plan.creditsPerPeriod + (plan.bonusCreditsPerPeriod ?? 0);

function ActionNotice({ notice, onClose }: { notice: { tone: 'info' | 'success'; text: string }; onClose: () => void }) {
  return (
    <div className="subscription-notice" role="status">
      <div className="subscription-notice-icon"><CircleHelp size={18} /></div>
      <div><strong>{notice.tone === 'success' ? '积分已到账' : '提示'}</strong><span>{notice.text}</span></div>
      <button type="button" onClick={onClose} aria-label="关闭提示"><X size={16} /></button>
    </div>
  );
}

export default function SubscriptionPage() {
  const authSession = useAppStore((state) => state.authSession);
  const location = useLocation();
  const navigate = useNavigate();
  const isAuthenticated = Boolean(authSession);
  const [cycle, setCycle] = useState<Cycle>('year');
  const [notice, setNotice] = useState<{ tone: 'info' | 'success'; text: string } | null>(null);
  const [summary, setSummary] = useState<CreditSummary | null>(null);
  const [purchasing, setPurchasing] = useState('');
  const [paymentChannel, setPaymentChannel] = useState<RechargePaymentChannel>('WECHAT');
  const [checkout, setCheckout] = useState<RechargeCheckout | null>(null);
  const [paymentOrder, setPaymentOrder] = useState<RechargeOrder | null>(null);
  const [paymentError, setPaymentError] = useState('');
  const featuredId = cycle === 'year' ? 'pro_year' : 'pro_month';
  const demoAccount = authSession?.user.email?.toLowerCase() === 'yanshi@example.invalid';
  const visiblePlans = PLANS.filter((plan) => plan.id !== 'wechat_test' || demoAccount);
  const currentPlan = findPlan((isAuthenticated ? summary?.planId as 'free' | 'pro_month' | 'pro_year' : undefined) || 'free');
  const monthlyPrice = useMemo(() => Math.round(findPlan('pro_year').priceCents / 12), []);
  const returnedFromAlipay = useMemo(() => {
    const params = new URLSearchParams(location.search);
    return params.has('out_trade_no') || params.has('trade_no');
  }, [location.search]);

  useEffect(() => {
    if (!isAuthenticated) { setSummary(null); return; }
    let active = true;
    let attempts = 0;
    let timer: number | undefined;
    const load = async () => {
      try {
        const data = await fetchCreditSummary();
        if (!active) return;
        setSummary(data);
        if (returnedFromAlipay && data.planId && data.planId !== 'free' && timer !== undefined) {
          window.clearInterval(timer);
          timer = undefined;
        }
      } catch { /* Keep the previous summary when a refresh fails. */ }
    };
    void load();
    if (returnedFromAlipay) {
      timer = window.setInterval(() => {
        attempts += 1;
        void load();
        if (attempts >= 12) {
          if (timer !== undefined) window.clearInterval(timer);
          timer = undefined;
        }
      }, 2500);
    }
    return () => { active = false; if (timer !== undefined) window.clearInterval(timer); };
  }, [isAuthenticated, returnedFromAlipay]);

  const requireLogin = () => {
    const next = `${location.pathname}${location.search}${location.hash}`;
    navigate(`/login?next=${encodeURIComponent(next)}`);
  };

  useEffect(() => {
    if (!paymentOrder || paymentOrder.status !== 'PENDING_PAYMENT') return;
    let active = true;
    const refresh = async () => {
      try {
        const orders = await loadRechargeOrders();
        if (!active) return;
        const updated = orders.find((order) => order.id === paymentOrder.id);
        if (!updated || updated.status === 'PENDING_PAYMENT') return;
        setPaymentOrder(updated);
        if (updated.status === 'PAID') {
          setNotice({ tone: 'success', text: '微信支付成功，订阅权益已生效。' });
          const data = await fetchCreditSummary().catch(() => null);
          if (active && data) setSummary(data);
        }
      } catch { /* 保持二维码，等待下一次轮询。 */ }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 2500);
    return () => { active = false; window.clearInterval(timer); };
  }, [paymentOrder?.id, paymentOrder?.status]);

  const purchase = async (payload: { planId?: string; credits?: number; label: string }) => {
    if (!isAuthenticated) {
      requireLogin();
      return;
    }
    if (purchasing) return;
    setPurchasing(payload.label);
    setNotice(null);
    setPaymentError('');
    try {
      const key = createId();
      const order = payload.planId
        ? await createSubscriptionOrder(payload.planId, key)
        : await createRechargeOrder(payload.credits ?? 0, key);
      const channel = payload.planId === 'wechat_test' ? 'WECHAT' : paymentChannel;
      const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const result = await startRechargePayment(order.id, channel, mobile);
      if (result.qrImage) {
        setCheckout(result);
        setPaymentOrder(order);
        return;
      }
      if (result.paymentUrl) {
        window.location.assign(result.paymentUrl);
        return;
      }
      throw new Error(`${rechargePaymentLabels[channel]}收银台暂时不可用，请稍后重试。`);
    } catch (error) {
      setNotice({ tone: 'info', text: error instanceof Error ? error.message : '支付下单失败，请稍后重试。' });
    } finally {
      setPurchasing('');
    }
  };

  return (
    <main className="subscription-page">
      {notice && <ActionNotice notice={notice} onClose={() => setNotice(null)} />}

      <header className="subscription-hero">
        <div className="subscription-hero-copy">
          <span className="subscription-eyebrow">CREDITS & SUBSCRIPTION</span>
          <h1>用积分，把每一次灵感变成方案</h1>
          <p>按创作量选择订阅或积分包，支持支付宝在线支付，积分到账后即可用于效果图生成。</p>
        </div>
        {isAuthenticated ? <div className="subscription-balance" aria-label="当前积分概览">
          <div className="subscription-balance-icon"><Coins size={20} /></div>
          <div><span>当前积分余额</span><strong>{summary ? formatCredits(summary.balance) : '—'} <small>积分</small></strong></div>
          <em>{currentPlan.name}</em>
        </div> : <button className="subscription-balance" type="button" onClick={requireLogin}>
          <div className="subscription-balance-icon"><Coins size={20} /></div>
          <div><span>登录后查看</span><strong>积分余额</strong></div>
        </button>}
      </header>

      <section className="subscription-section" aria-labelledby="plans-heading">
        <div className="subscription-section-heading">
          <div><span className="subscription-kicker">PLANS</span><h2 id="plans-heading">订阅方案</h2></div>
          <div className="subscription-cycle" role="radiogroup" aria-label="订阅周期">
            <button type="button" role="radio" aria-checked={cycle === 'month'} className={cycle === 'month' ? 'active' : ''} onClick={() => setCycle('month')}>月付</button>
            <button type="button" role="radio" aria-checked={cycle === 'year'} className={cycle === 'year' ? 'active' : ''} onClick={() => setCycle('year')}>年付 <em>省 2 个月</em></button>
          </div>
        </div>
        <div className="subscription-payment-channels" role="radiogroup" aria-label="支付方式">
          <span>支付方式</span>
          {(['WECHAT', 'ALIPAY'] as const).map((channel) => (
            <button key={channel} type="button" role="radio" aria-checked={paymentChannel === channel}
              className={paymentChannel === channel ? 'active' : ''} onClick={() => setPaymentChannel(channel)}>
              {rechargePaymentLabels[channel]}
            </button>
          ))}
        </div>

        <div className="subscription-plan-grid">
          {visiblePlans.map((plan) => {
            const featured = plan.id === featuredId;
            const isYear = plan.period === 'year';
            return (
              <article className={`subscription-plan ${featured ? 'featured' : ''}`} key={plan.id}>
                {plan.badge && <span className="subscription-badge">{plan.badge}</span>}
                <span className="subscription-plan-tier">{plan.tier}</span>
                <h3>{plan.name}</h3>
                <p className="subscription-plan-tagline">{plan.tagline}</p>
                <div className="subscription-price"><strong>{formatPrice(plan.priceCents)}</strong>{plan.period !== 'none' && <span>/ {isYear ? '年' : '月'}</span>}</div>
                {isYear && <p className="subscription-price-note">折合 {formatPrice(monthlyPrice)} / 月</p>}
                <div className="subscription-credit-count"><strong>{formatCredits(totalCredits(plan))}</strong><span>积分{plan.period === 'none' ? ' · 一次性' : ` / ${isYear ? '年' : '月'}`}{plan.bonusCreditsPerPeriod ? ` · 含赠送 ${plan.bonusCreditsPerPeriod} 积分` : ''}</span></div>
                <ul className="subscription-highlights">
                  {plan.highlights.map((item) => <li key={item}><Check size={15} aria-hidden="true" />{item}</li>)}
                </ul>
                <button className={`subscription-action ${featured ? 'primary' : ''}`} type="button" disabled={Boolean(purchasing)} onClick={() => plan.id === 'free' ? (isAuthenticated ? setNotice({ tone: 'info', text: '免费体验方案无需购买，注册即赠 3 积分。' }) : requireLogin()) : void purchase({ planId: plan.id, label: plan.name })}>{plan.id === 'free' ? (isAuthenticated ? '当前体验方案' : '登录后体验') : plan.id === 'wechat_test' ? (purchasing === plan.name ? '正在生成微信支付二维码…' : '微信支付 ¥0.01') : purchasing === plan.name ? (paymentChannel === 'WECHAT' ? '正在生成微信支付二维码…' : '正在前往支付宝…') : '选择此方案'}</button>
              </article>
            );
          })}
        </div>
      </section>

      <section className="subscription-section" aria-labelledby="packs-heading">
        <div className="subscription-section-heading"><div><span className="subscription-kicker">CREDIT PACKS</span><h2 id="packs-heading">积分包</h2></div><p>不想订阅时，也可以按次补充积分。积分包有效期均为 12 个月。</p></div>
        <div className="subscription-pack-grid">
          {CREDIT_PACKS.map((pack) => {
            const total = pack.credits + pack.bonus;
            return <article className="subscription-pack" key={pack.id}>
              {pack.bonus > 0 && <span className="subscription-pack-bonus">赠 {pack.bonus} 积分</span>}
              <span className="subscription-pack-name">{pack.name}</span>
              <div className="subscription-pack-total"><strong>{total}</strong><span>积分</span></div>
              <p>{pack.note}</p>
              <div className="subscription-pack-footer"><div><strong>{formatPrice(pack.priceCents)}</strong><small>{formatPrice(Math.round(pack.priceCents / total))} / 积分</small></div><button type="button" disabled={Boolean(purchasing)} onClick={() => void purchase({ credits: pack.credits, label: pack.name })}>{!isAuthenticated ? '登录后购买' : purchasing === pack.name ? '正在打开支付…' : '购买'}</button></div>
            </article>;
          })}
        </div>
      </section>

      {paymentOrder && checkout && <div className="subscription-payment-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { setPaymentOrder(null); setCheckout(null); setPaymentError(''); } }}>
        <section className="subscription-payment-dialog" role="dialog" aria-modal="true" aria-labelledby="subscription-payment-title">
          <header><h2 id="subscription-payment-title">微信支付</h2><button type="button" aria-label="关闭" onClick={() => { setPaymentOrder(null); setCheckout(null); setPaymentError(''); }}>×</button></header>
          {paymentOrder.status === 'PAID' ? <p role="status">支付成功，订阅权益已生效。</p>
            : paymentOrder.status === 'CANCELLED' ? <p role="status">订单已取消。</p>
            : <><p>{PLANS.find((plan) => plan.id === paymentOrder.planId)?.name || paymentOrder.planId || '订阅订单'} · {formatPrice(paymentOrder.amountCents)}</p><img src={checkout.qrImage ?? ''} alt="微信支付二维码" /><p>请使用微信扫码支付，支付结果会自动刷新。</p></>}
          {paymentError && <p role="alert">{paymentError}</p>}
        </section>
      </div>}

      <footer className="subscription-footnote"><Sparkles size={15} /><span>积分消耗已接入实际生成任务：预扣 → 成功结算 → 失败返还。订阅与积分包支持微信支付和支付宝在线支付；订阅按周期一次性购买，到期后需手动续费。</span>{isAuthenticated && <span className="subscription-current-plan">当前方案：{currentPlan.name}</span>}</footer>
    </main>
  );
}
