import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { shanghaiDay } from '../services/resellerFollowUp';
import { useAppStore } from '../stores/appStore';
import { loadSaasFinanceOverview, type FinanceAlert, type FinanceOverview } from '../services/saasFinance';
import './AdminPage.css';
import './AdminSaasFinanceOverviewPage.css';

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY', maximumFractionDigits: 2 });
const integer = new Intl.NumberFormat('zh-CN');
const today = shanghaiDay.format();
const amount = (cents: number) => currency.format((cents || 0) / 100);
const count = (value: number) => integer.format(value || 0);

type RangeMode = 'today' | 'month' | 'year' | 'custom';

function defaultRange(mode: RangeMode, date = today): [string, string] {
  if (mode === 'today') return [date, date];
  if (mode === 'year') return [date.slice(0, 4) + '-01-01', date];
  return [date.slice(0, 7) + '-01', date];
}

function AlertRow({ item, from, to }: { item: FinanceAlert; from: string; to: string }) {
  const params = new URLSearchParams({ filter: item.code });
  if (['UNALLOCATED_RECEIPTS', 'MISSING_BANK_RECEIPTS'].includes(item.code)) {
    params.set('from', from);
    params.set('to', to);
  }
  return <article className={`finance-alert ${item.severity.toLowerCase()}`}>
    <span className="finance-alert-mark">{item.severity === 'HIGH' ? '!' : 'i'}</span>
    <div><strong>{item.title}</strong><p>{item.detail}</p></div>
    <Link className="finance-alert-value" to={'/admin/saas-finance-exceptions?' + params}>{item.amountCents ? amount(item.amountCents) : `${count(item.count)} 笔`}　查看明细 ›</Link>
  </article>;
}

function Stat({ label, value, detail, tone = '' }: { label: string; value: string; detail: string; tone?: string }) {
  return <article className={`finance-stat ${tone}`}><small>{label}</small><strong>{value}</strong><span>{detail}</span></article>;
}

export default function AdminSaasFinanceOverviewPage() {
  const signOut = useAppStore((state) => state.signOut);
  const [params] = useSearchParams();
  const day = params.get('day') || '';
  const validDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0, 10) === day;
  const [mode, setMode] = useState<RangeMode>(validDay ? 'custom' : 'month');
  const [from, setFrom] = useState(() => validDay ? day : defaultRange('month')[0]);
  const [to, setTo] = useState(() => validDay ? day : defaultRange('month')[1]);
  const [customFrom, setCustomFrom] = useState(from);
  const [customTo, setCustomTo] = useState(to);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; attempt: number; data?: FinanceOverview; error?: string }>();
  const key = `${from}/${to}`;

  useEffect(() => {
    const controller = new AbortController();
    loadSaasFinanceOverview(from, to, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult({ key, attempt, data });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setResult({ key, attempt, error: reason instanceof Error ? reason.message : '财务总览加载失败，请重试。' });
    });
    return () => controller.abort();
  }, [from, to, attempt, key]);

  const current = result?.key === key && result.attempt === attempt ? result : undefined;
  const data = current?.data;
  const loading = !current;
  const trendMax = useMemo(() => Math.max(1, ...(data?.trends || []).map((row) => row.netReceivedCents)), [data]);
  const onMode = (next: RangeMode) => {
    setMode(next);
    if (next === 'custom') return;
    const range = defaultRange(next);
    setFrom(range[0]); setTo(range[1]); setCustomFrom(range[0]); setCustomTo(range[1]);
  };
  const applyCustom = () => {
    if (!customFrom || !customTo || customFrom > customTo) return;
    setFrom(customFrom); setTo(customTo);
  };

  return <div className="admin-page">
    <AdminSidebar />
    <div className="admin-stage">
      <AdminTopbar title="SaaS 财务总览" onLogout={() => { signOut(); window.location.assign('/admin/login'); }} />
      <main className="admin-content finance-overview-page">
        <AdminWorkspaceTabs group="saas" />
        <header className="admin-heading finance-heading">
          <div><span className="admin-kicker">SAAS FINANCIAL CONTROL</span><h1>总部财务总览</h1><p>集中查看平台实收、收益分配、总部留存、代理应付和待处理事项。</p></div>
          <button className="admin-refresh" type="button" disabled={loading} onClick={() => setAttempt((value) => value + 1)}>刷新数据</button>
        </header>
        <section className="finance-range" aria-label="财务统计范围">
          {([['today', '今天'], ['month', '本月'], ['year', '今年'], ['custom', '自定义']] as const).map(([value, label]) =>
            <button key={value} type="button" className={mode === value ? 'active' : ''} onClick={() => onMode(value)}>{label}</button>)}
          {mode === 'custom' && <div className="finance-date-inputs"><label>开始日期<input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} /></label><span>至</span><label>结束日期<input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} /></label><button type="button" className="apply" disabled={!customFrom || !customTo || customFrom > customTo} onClick={applyCustom}>应用</button></div>}
          <span className="finance-range-label">{from} 至 {to} · 北京时间</span>
        </section>
        {current?.error && <div className="admin-error" role="alert">{current.error}<button type="button" onClick={() => setAttempt((value) => value + 1)}>重新加载</button></div>}
        {loading && <p className="finance-loading" role="status">正在读取财务总览…</p>}
        {data && <>
          <section className="finance-stat-grid" aria-label="财务核心指标">
            <Stat label="渠道实收" value={amount(data.receivedCents)} detail={`退款 ${amount(data.refundedCents)}`} />
            <Stat label="渠道净实收" value={amount(data.netReceivedCents)} detail={`总部留存 ${amount(data.headquartersCents)}`} tone="primary" />
            <Stat label="代理分益" value={amount(data.provinceCents + data.cityCents)} detail={`省代 ${amount(data.provinceCents)} · 市代 ${amount(data.cityCents)}`} />
            <Stat label="待分账实收" value={amount(data.unallocatedCents)} detail={`${count(data.unallocatedCount)} 笔收款需要核对`} tone={data.unallocatedCents ? 'warning' : ''} />
          </section>
          <div className="finance-layout">
            <section className="finance-card finance-sources"><header><div><span className="finance-kicker">REVENUE MIX</span><h2>收入来源</h2></div><strong>{amount(data.netReceivedCents)}</strong></header>
              <div className="finance-source-list">{[['SaaS 套餐', data.subscriptionCents, '#6652c4'], ['个人充值', data.personalCents, '#2d8a83'], ['企业充值', data.companyCents, '#bd7b27']].map(([label, value, color]) => {
                const numeric = Number(value); const total = Math.max(1, data.receivedCents);
                return <div className="finance-source-row" key={String(label)}><div><span>{label}</span><strong>{amount(numeric)}</strong></div><div className="finance-progress"><i style={{ width: `${Math.min(100, numeric / total * 100)}%`, background: String(color) }} /></div></div>;
              })}</div>
              <p className="finance-muted">净实收已扣除退款。待分账金额暂不计入总部留存。</p>
            </section>
            <section className="finance-card finance-payouts"><header><div><span className="finance-kicker">PAYOUT CONTROL</span><h2>代理应付与汇款</h2></div><a href="/admin/saas-settlements">进入月结对账</a></header>
              <dl className="finance-payout-grid"><div><dt>本期已汇</dt><dd>{amount(data.settledPayoutCents)}</dd></div><div><dt>待处理提现</dt><dd>{count(data.pendingWithdrawalCount)} 笔</dd></div><div><dt>待汇金额</dt><dd>{amount(data.pendingWithdrawalCents)}</dd></div><div><dt>未结算账单</dt><dd>{count(data.openBillCount)} 笔 · {amount(data.outstandingBillCents)}</dd></div></dl>
              <p className="finance-muted">只有总部登记实际外部汇款后，代理收益余额才会减少。</p>
            </section>
          </div>
          <div className="finance-layout">
            <section className="finance-card finance-trend"><header><div><span className="finance-kicker">CASH FLOW</span><h2>实收趋势</h2></div><span>{data.trends.length} 个收款日</span></header>
              {data.trends.length ? <div className="finance-bars">{data.trends.map((row) => <div className="finance-bar-row" key={row.day}><time>{row.day.slice(5)}</time><div className="finance-bar-track"><i style={{ width: `${Math.max(2, row.netReceivedCents / trendMax * 100)}%` }} /><em style={{ width: `${Math.max(1, row.unallocatedCents / trendMax * 100)}%` }} /></div><strong>{amount(row.netReceivedCents)}</strong></div>)}</div> : <p className="finance-empty">所选时间范围没有实收记录。</p>}
              <div className="finance-legend"><span><i className="received" />净实收</span><span><i className="unallocated" />待分账</span></div>
            </section>
            <section className="finance-card finance-split"><header><div><span className="finance-kicker">SHARE ALLOCATION</span><h2>收益分配</h2></div><span>按实收入账</span></header>
              <div className="finance-split-total"><strong>{amount(data.receivedCents)}</strong><span>渠道实收</span></div>
              {[['省级代理', data.provinceCents, '#6652c4'], ['市级代理', data.cityCents, '#2d8a83'], ['总部留存', data.headquartersCents, '#bd7b27'], ['待分账', data.unallocatedCents, '#8a7d96']].map(([label, value, color]) => <div className="finance-split-row" key={String(label)}><span><i style={{ background: String(color) }} />{label}</span><strong>{amount(Number(value))}</strong></div>)}
            </section>
          </div>
          <section className="finance-alerts finance-card" aria-label="财务异常提醒"><header><div><span className="finance-kicker">ACTION QUEUE</span><h2>异常与待办</h2></div><Link to="/admin/saas-finance-exceptions">全部待办与处理记录 ›</Link></header>
            {data.alerts.length ? <div className="finance-alert-list">{data.alerts.map((item) => <AlertRow key={item.code} item={item} from={from} to={to} />)}</div> : <p className="finance-empty">当前统计范围和平台待办均未发现需要人工处理的财务事项。</p>}
          </section>
          <p className="finance-footnote">订阅和充值按实际到账统计，退款由总部承担。在线支付配置、外部汇款和正式商户参数仍由对应业务流程处理。</p>
        </>}
      </main>
    </div>
  </div>;
}
