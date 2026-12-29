import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Clock3, Coins, RefreshCw, Sparkles } from 'lucide-react';
import { loadCredits, loadRechargeOrders, rechargePaymentLabels, type CreditSummary, type RechargeOrder } from '../services/creditRecharge';
import { formatCredits, formatPrice } from '../subscription/catalog';
import './PaymentResultPage.css';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_UUID_PATTERN = /^[0-9a-f]{32}$/i;

function normalizeOrderId(value: string | null) {
  const raw = (value || '').trim();
  if (UUID_PATTERN.test(raw)) return raw.toLowerCase();
  if (COMPACT_UUID_PATTERN.test(raw)) {
    const compact = raw.toLowerCase();
    return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
  }
  return '';
}

function paidTime(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN');
}

export default function PaymentResultPage() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const orderId = normalizeOrderId(params.get('orderId') || params.get('out_trade_no'));
  const tradeNo = (params.get('trade_no') || '').trim();
  const [order, setOrder] = useState<RechargeOrder | null>(null);
  const [summary, setSummary] = useState<CreditSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [timedOut, setTimedOut] = useState(false);
  const [pollVersion, setPollVersion] = useState(0);
  const inFlight = useRef(false);

  const lookupOrder = useCallback(async () => {
    const orders = await loadRechargeOrders();
    const found = orderId
      ? orders.find((item) => item.id.toLowerCase() === orderId)
      : tradeNo
        ? orders.find((item) => item.paymentReference === tradeNo)
        : undefined;
    if (!found) throw new Error('暂未找到对应订单。如刚完成支付，请稍后点击刷新状态。');
    setOrder(found);
    if (found.status === 'PAID') {
      try { setSummary(await loadCredits()); } catch { /* The order result is already confirmed by the backend. */ }
    }
    return found;
  }, [orderId, tradeNo]);

  useEffect(() => {
    if (!orderId && !tradeNo) {
      setLoading(false);
      setError('缺少订单号，无法查询支付结果。');
      return;
    }
    let active = true;
    let stopped = false;
    let pollTimer: number | undefined;
    let clockTimer: number | undefined;
    const started = Date.now();
    const check = async () => {
      if (!active || stopped || inFlight.current) return;
      inFlight.current = true;
      setChecking(true);
      try {
        const found = await lookupOrder();
        if (!active) return;
        setError('');
        setLoading(false);
        if (found.status === 'PAID' || found.status === 'CANCELLED') {
          stopped = true;
          if (pollTimer !== undefined) window.clearInterval(pollTimer);
          if (clockTimer !== undefined) window.clearInterval(clockTimer);
        } else if (Date.now() - started >= 120_000) {
          stopped = true;
          setTimedOut(true);
          if (pollTimer !== undefined) window.clearInterval(pollTimer);
          if (clockTimer !== undefined) window.clearInterval(clockTimer);
        }
      } catch (reason) {
        if (!active) return;
        setLoading(false);
        setError(reason instanceof Error ? reason.message : '支付结果读取失败，请稍后重试。');
      } finally {
        inFlight.current = false;
        if (active) setChecking(false);
      }
    };
    void check();
    pollTimer = window.setInterval(() => void check(), 2500);
    clockTimer = window.setInterval(() => { if (active) setElapsed(Math.floor((Date.now() - started) / 1000)); }, 1000);
    return () => {
      active = false;
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      if (clockTimer !== undefined) window.clearInterval(clockTimer);
      inFlight.current = false;
    };
  }, [lookupOrder, pollVersion]);

  const refresh = () => {
    setError('');
    setTimedOut(false);
    setElapsed(0);
    setPollVersion((value) => value + 1);
  };

  const paid = order?.status === 'PAID';
  const cancelled = order?.status === 'CANCELLED';
  const pending = Boolean(order) && !paid && !cancelled;
  const paymentLabel = order?.paymentChannel ? rechargePaymentLabels[order.paymentChannel] : '在线支付';

  return (
    <main className="payment-result-page">
      <header className="payment-result-heading">
        <span className="payment-result-eyebrow">PAYMENT RESULT</span>
        <h1>支付结果</h1>
        <p>支付完成后，积分和订阅会由支付平台回调自动确认到账，无需人工确认。</p>
      </header>

      <section className={`payment-result-card ${paid ? 'is-paid' : cancelled ? 'is-cancelled' : 'is-pending'}`} aria-live="polite">
        {loading && !order ? (
          <div className="payment-result-state">
            <span className="payment-result-spinner" aria-hidden="true" />
            <h2>正在查询支付结果…</h2>
            <p>正在读取订单和到账状态。</p>
          </div>
        ) : error && !order ? (
          <div className="payment-result-state">
            <AlertCircle size={38} aria-hidden="true" />
            <h2>暂时无法确认订单</h2>
            <p role="alert">{error}</p>
            <div className="payment-result-actions">
              <button type="button" className="payment-result-primary" onClick={refresh} disabled={checking}>
                <RefreshCw size={16} />{checking ? '查询中…' : '刷新状态'}
              </button>
              <Link to="/credits" className="payment-result-secondary"><ArrowLeft size={16} />返回积分中心</Link>
            </div>
          </div>
        ) : paid && order ? (
          <>
            <div className="payment-result-state">
              <CheckCircle2 size={42} aria-hidden="true" />
              <h2>支付成功，积分已自动到账</h2>
              <p>订单已由支付平台确认，积分已经计入你的账户。</p>
            </div>
            <dl className="payment-result-details">
              <div><dt>到账积分</dt><dd className="payment-result-amount">+{formatCredits(order.credits)}</dd></div>
              {summary && <div><dt>当前积分余额</dt><dd>{formatCredits(summary.account.balance)}</dd></div>}
              <div><dt>支付金额</dt><dd>{formatPrice(order.amountCents)}</dd></div>
              <div><dt>支付方式</dt><dd>{paymentLabel}</dd></div>
              <div><dt>支付时间</dt><dd>{paidTime(order.paidAt)}</dd></div>
              <div><dt>订单类型</dt><dd>{order.orderKind === 'SUBSCRIPTION' ? '积分订阅' : '积分充值'}</dd></div>
              <div className="payment-result-wide"><dt>订单号</dt><dd>{order.id}</dd></div>
            </dl>
            <div className="payment-result-actions">
              <Link to="/credits" className="payment-result-primary"><Coins size={16} />查看积分明细</Link>
              <Link to="/ai-studio" className="payment-result-secondary"><Sparkles size={16} />继续创作</Link>
              <button type="button" className="payment-result-link" onClick={refresh} disabled={checking}>
                <RefreshCw size={15} />{checking ? '刷新中…' : '刷新状态'}
              </button>
            </div>
          </>
        ) : cancelled && order ? (
          <>
            <div className="payment-result-state">
              <AlertCircle size={42} aria-hidden="true" />
              <h2>订单已取消</h2>
              <p>该订单未完成支付或已取消，不会发放积分。</p>
            </div>
            <dl className="payment-result-details">
              <div><dt>订单积分</dt><dd>{formatCredits(order.credits)}</dd></div>
              <div><dt>订单金额</dt><dd>{formatPrice(order.amountCents)}</dd></div>
              <div className="payment-result-wide"><dt>订单号</dt><dd>{order.id}</dd></div>
            </dl>
            <div className="payment-result-actions">
              <Link to="/credits" className="payment-result-primary"><Coins size={16} />返回积分中心</Link>
              <Link to="/ai-studio" className="payment-result-secondary"><Sparkles size={16} />去创作</Link>
            </div>
          </>
        ) : (
          <>
            <div className="payment-result-state">
              <Clock3 size={42} aria-hidden="true" />
              <h2>正在确认支付结果</h2>
              <p>支付平台正在处理，积分到账后会立即自动更新，请不要重复支付。</p>
              {pending && <span className="payment-result-elapsed">已等待 {elapsed} 秒</span>}
              {timedOut && <span className="payment-result-slow">确认时间较长，可能支付平台回调延迟。可以点击刷新状态，或稍后在积分中心查看。</span>}
            </div>
            {order && (
              <dl className="payment-result-details">
                <div><dt>应付金额</dt><dd>{formatPrice(order.amountCents)}</dd></div>
                <div><dt>待到账积分</dt><dd>{formatCredits(order.credits)}</dd></div>
                <div><dt>支付方式</dt><dd>{paymentLabel}</dd></div>
                <div><dt>订单类型</dt><dd>{order.orderKind === 'SUBSCRIPTION' ? '积分订阅' : '积分充值'}</dd></div>
                <div className="payment-result-wide"><dt>订单号</dt><dd>{order.id}</dd></div>
              </dl>
            )}
            <div className="payment-result-actions">
              <button type="button" className="payment-result-primary" onClick={refresh} disabled={checking}>
                <RefreshCw size={16} />{checking ? '查询中…' : '刷新状态'}
              </button>
              <Link to="/credits" className="payment-result-secondary"><ArrowLeft size={16} />返回积分中心</Link>
            </div>
            <p className="payment-result-help">如果你已经完成付款但长时间未到账，请保留订单号和支付凭证，联系平台客服核对。</p>
          </>
        )}
      </section>
    </main>
  );
}
