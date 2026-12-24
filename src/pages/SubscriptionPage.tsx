import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../stores/appStore';
import { Check, CircleHelp, Coins, Sparkles, X } from 'lucide-react';
import { CREDIT_PACKS, PLANS, findPlan, formatCredits, formatPrice } from '../subscription/catalog';
import type { Plan } from '../subscription/types';
import { fetchCreditSummary, type CreditSummary } from '../services/credits';
import { createRechargeOrder, createSubscriptionOrder, startRechargePayment } from '../services/creditRecharge';
import { createId } from '../utils/id';
import './SubscriptionPage.css';

type Cycle = 'month' | 'year';

const totalCredits = (plan: Plan) => plan.creditsPerPeriod + (plan.bonusCreditsPerPeriod ?? 0);
const creditsLabel = (plan: Plan) => plan.period === 'none'
  ? `${plan.creditsPerPeriod} 积分（一次性）`
  : `${totalCredits(plan)} 积分 / ${plan.period === 'year' ? '年' : '月'}${plan.bonusCreditsPerPeriod ? `（含赠送 ${plan.bonusCreditsPerPeriod} 积分）` : ''}`;

const COMPARE_ROWS: { label: string; value: (plan: Plan) => string }[] = [
  { label: '每期积分', value: creditsLabel },
  { label: '并发生成任务', value: (plan) => `${plan.limits.concurrency} 个` },
  { label: '方案记录保留', value: (plan) => (plan.limits.historyDays >= 3650 ? '长期保留' : `${plan.limits.historyDays} 天`) },
  { label: '去水印导出', value: (plan) => (plan.entitlements.nowatermark ? '支持' : '不支持') },
  { label: '2K / 4K 高清原图', value: (plan) => (plan.entitlements.hires ? '支持' : '不支持') },
  { label: '优先生成队列', value: (plan) => (plan.entitlements.priority ? '支持' : '不支持') },
];

const FAQS = [
  ['积分怎么用？', '户型图分析和单张效果图各消耗 1 积分，房间局部编辑消耗 0.5 积分，全屋方案按空间数量扣减。生成成功才结算，失败自动返还。'],
  ['会员到期后，我的方案还在吗？', '已生成的效果图和历史方案不会删除。订阅权益和生成额度会按套餐周期变化，页面展示不影响已有项目。'],
  ['积分包和会员可以一起使用吗？', '可以。会员额度与积分包统一进入积分余额，按实际生成任务扣减。'],
  ['支付方式和到账时间？', '支持支付宝在线支付。支付成功后系统会自动确认并到账积分，通常几秒内到账；如遇回调延迟，请稍后刷新页面或联系平台客服。'],
  ['订阅会自动续费吗？', '当前订阅按所选周期一次性支付，不会自动扣款；到期后如需继续使用，可在订阅页面重新购买。'],
];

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
  const featuredId = cycle === 'year' ? 'pro_year' : 'pro_month';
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

  const purchase = async (payload: { planId?: string; credits?: number; label: string }) => {
    if (!isAuthenticated) {
      requireLogin();
      return;
    }
    if (purchasing) return;
    setPurchasing(payload.label);
    setNotice(null);
    try {
      const key = createId();
      const order = payload.planId
        ? await createSubscriptionOrder(payload.planId, key)
        : await createRechargeOrder(payload.credits ?? 0, key);
      const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const checkout = await startRechargePayment(order.id, 'ALIPAY', mobile);
      if (!checkout.paymentUrl) throw new Error('支付宝收银台暂时不可用，请稍后重试。');
      window.location.assign(checkout.paymentUrl);
    } catch (error) {
      setNotice({ tone: 'info', text: error instanceof Error ? error.message : '支付宝下单失败，请稍后重试。' });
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

        <div className="subscription-plan-grid">
          {PLANS.map((plan) => {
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
                <button className={`subscription-action ${featured ? 'primary' : ''}`} type="button" disabled={Boolean(purchasing)} onClick={() => plan.id === 'free' ? (isAuthenticated ? setNotice({ tone: 'info', text: '免费体验方案无需购买，注册即赠 3 积分。' }) : requireLogin()) : void purchase({ planId: plan.id, label: plan.name })}>{plan.id === 'free' ? (isAuthenticated ? '当前体验方案' : '登录后体验') : purchasing === plan.name ? '正在前往支付宝…' : '选择此方案'}</button>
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
              <div className="subscription-pack-footer"><div><strong>{formatPrice(pack.priceCents)}</strong><small>{formatPrice(Math.round(pack.priceCents / total))} / 积分</small></div><button type="button" disabled={Boolean(purchasing)} onClick={() => void purchase({ credits: pack.credits, label: pack.name })}>{!isAuthenticated ? '登录后购买' : purchasing === pack.name ? '正在前往支付宝…' : '购买'}</button></div>
            </article>;
          })}
        </div>
      </section>

      <section className="subscription-section" aria-labelledby="compare-heading">
        <div className="subscription-section-heading"><div><span className="subscription-kicker">COMPARE</span><h2 id="compare-heading">权益对比</h2></div><p>积分数决定可创作量，权益决定交付质量与效率。</p></div>
        <div className="subscription-table-wrap"><table className="subscription-table"><thead><tr><th scope="col">对比项</th>{PLANS.map((plan) => <th className={plan.id === featuredId ? 'featured' : ''} scope="col" key={plan.id}>{plan.name}</th>)}</tr></thead><tbody>{COMPARE_ROWS.map((row) => <tr key={row.label}><th scope="row">{row.label}</th>{PLANS.map((plan) => { const value = row.value(plan); return <td className={`${plan.id === featuredId ? 'featured' : ''} ${value === '不支持' ? 'disabled' : ''}`} key={plan.id}>{value === '不支持' ? '—' : value}</td>; })}</tr>)}<tr><th scope="row">未用完积分</th>{PLANS.map((plan) => <td className={plan.id === featuredId ? 'featured' : ''} key={plan.id}>{plan.period === 'none' ? '永久有效' : '按周期管理'}</td>)}</tr></tbody></table></div>
      </section>

      <section className="subscription-faq" aria-labelledby="faq-heading">
        <div><span className="subscription-kicker">FAQ</span><h2 id="faq-heading">常见问题</h2></div>
        <div className="subscription-faq-list">{FAQS.map(([question, answer]) => <details key={question}><summary>{question}<span>+</span></summary><p>{answer}</p></details>)}</div>
      </section>

      <footer className="subscription-footnote"><Sparkles size={15} /><span>积分消耗已接入实际生成任务：预扣 → 成功结算 → 失败返还。订阅与积分包支持支付宝在线支付；订阅按周期一次性购买，到期后需手动续费。</span>{isAuthenticated && <span className="subscription-current-plan">当前方案：{currentPlan.name}</span>}</footer>
    </main>
  );
}
