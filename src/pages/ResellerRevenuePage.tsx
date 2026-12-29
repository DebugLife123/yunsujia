import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiDownload, apiRequest } from '../services/authSession';
import { newUuid } from '../services/uuid';
import { billProgress, incomeSources, remainingWithdrawal, type IncomeSource, type RevenueEntry as Entry, withdrawalStatus, type Withdrawal, formatSaasAmount as yuan, latestSaasSettlementMonth, saasSettlementStatus, type SaasSettlementStatus } from '../services/saasRevenue';
import { shanghaiDay } from '../services/resellerFollowUp';
import RenewalTrends from '../components/RenewalTrends';
import { MonthlyPerformance } from '../components/MonthlyPerformance';
import SettlementDisputes from './SettlementDisputes';
import type { SettlementDispute } from '../services/saasRevenue';
import './ResellerPage.css';
import './ResellerRevenuePage.css';


function StatementExport({ month, source, settlement }: { month: string; source: IncomeSource; settlement: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true); setError('');
    try {
      const { downloadStatement } = await import('../services/resellerWorkbook');
      await downloadStatement(month, settlement, source, controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '导出失败，请稍后再试。');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="statement-export">
    <button className="reseller-button" type="button" disabled={busy} onClick={() => void download()}>
      {busy ? '正在导出…' : settlement ? '下载月结对账单 Excel' : '导出本月明细 Excel'}
    </button>
    {error && <span role="alert">{error}</span>}
  </div>;
}

type Month = { month: string; receiptCount: number; refundedCents: number; netReceivedCents: number; shareCents: number; settledCents: number; pendingCents: number };
type RevenueOverview = { months: Month[]; topProvinces: { province: string; netReceivedCents: number }[] };
type EntryPage = { entries: Entry[]; hasNext: boolean };
type Transfer = { receiptId: string; paidOn: string; amountCents: number; available: boolean };
type SettlementBill = {
  transfers: Transfer[];
  revision: number | null; disputes: SettlementDispute[];
  startsOn: string; endsOn: string; plannedPayOn: string | null; status: SaasSettlementStatus | null;
  accruedCents: number | null; payableCents: number | null; paidCents: number | null;
};
type View = 'entries' | 'settlements' | 'performance';
type Result = { url: string; attempt: number; data: EntryPage | RevenueOverview } | { url: string; attempt: number; error: string };
type BillResult = { month: string; attempt: number } & ({ bill: SettlementBill } | { error: string });

const titles: Record<View, string> = { entries: '分益明细', settlements: '结算汇总', performance: '业绩报表' };

function TransferReceipt({ transfer, month }: { transfer: Transfer; month: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setBusy(true);
    setError('');
    try {
      const file = await apiDownload(`/api/v1/reseller/revenue/settlement-bill/receipts/${transfer.receiptId}?month=${month}`);
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      const extension = file.type === 'application/pdf' ? 'pdf' : file.type === 'image/png' ? 'png' : 'jpg';
      link.download = `银行回单-${transfer.paidOn}-${transfer.receiptId.slice(0, 8)}.${extension}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '回单读取失败，请重试。');
    } finally { setBusy(false); }
  }
  return <div className="withdrawal-line">
    <time dateTime={transfer.paidOn}>{transfer.paidOn}</time>
    <strong>{yuan(transfer.amountCents)}</strong>
    {transfer.available ? <button className="reseller-button" disabled={busy} type="button" onClick={() => void download()}>
      {busy ? '下载中…' : '下载电子回单'}
    </button> : <span>待总部上传回单</span>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

function RevenueEntries({ entries }: { entries: Entry[] }) {
  return <table className="reseller-revenue-table">
    <thead><tr><th scope="col">日期</th><th scope="col">收入来源 / 订单号</th><th scope="col">区域</th><th scope="col">实收变动</th><th scope="col">我的比例</th><th scope="col">我的分益</th><th scope="col">账期进度</th></tr></thead>
    <tbody>{entries.map((entry) => <tr key={entry.orderNo + entry.kind}>
      <td><time dateTime={entry.entryOn}>{entry.entryOn}</time></td>
      <th scope="row">{incomeSources[entry.source]} · 方案 V{entry.policyVersion}{entry.kind === 'REFUND' && ' · 全额退款'}<small>{entry.orderNo}</small></th>
      <td>{entry.province} · {entry.city}</td><td>{yuan(entry.amountCents)}</td>
      <td>{[entry.provinceRate ? '省 ' + entry.provinceRate + '%' : '', entry.cityRate ? '市 ' + entry.cityRate + '%' : ''].filter(Boolean).join(' / ')}</td>
      <td className="reseller-revenue-net" data-negative={entry.shareCents < 0 || undefined}>{yuan(entry.shareCents)}</td>
      <td>{entry.kind === 'RECEIPT' && entry.billStatus
        ? <Link to={'/reseller/revenue?view=settlements&month=' + entry.settlementMonth}>{billProgress(entry)}</Link>
        : billProgress(entry)}
        {entry.kind === 'RECEIPT' && <small>{entry.settlementMonth}</small>}</td>
    </tr>)}</tbody>
  </table>;
}

function RevenueMonths({ months, view }: { months: Month[]; view: 'settlements' | 'performance' }) {
  const settlement = view === 'settlements';
  return <table className="reseller-revenue-table">
    <thead><tr><th scope="col">月份</th>{settlement
      ? <><th scope="col">本月分益</th><th scope="col">本月已结算</th><th scope="col">结转待结</th><th scope="col">结算状态</th></>
      : <><th scope="col">实收订单</th><th scope="col">退款金额</th><th scope="col">净实收</th><th scope="col">净分益</th></>}</tr></thead>
    <tbody>{months.map((month) => <tr key={month.month}>
      <th scope="row">{month.month}</th>{settlement
        ? <><td>{yuan(month.shareCents)}</td><td>{yuan(month.settledCents)}</td><td className="reseller-revenue-net" data-negative={month.pendingCents < 0 || undefined}>{yuan(month.pendingCents)}</td>
          <td><span className="reseller-pill" data-tone={month.pendingCents ? 'warning' : month.settledCents ? 'good' : 'neutral'}>{month.pendingCents < 0 ? '待冲抵' : month.pendingCents ? (month.settledCents ? '部分结算' : '待结算') : month.settledCents ? '已结算' : '无净额'}</span></td></>
        : <><td>{month.receiptCount} 笔</td><td>{yuan(month.refundedCents)}</td><td>{yuan(month.netReceivedCents)}</td><td>{yuan(month.shareCents)}</td></>}
    </tr>)}</tbody>
  </table>;
}

export default function ResellerRevenuePage() {
  const [params, setParams] = useSearchParams();
  const [result, setResult] = useState<Result>();
  const [billResult, setBillResult] = useState<BillResult>();
  const [attempt, setAttempt] = useState(0);
  const rawView = params.get('view');
  const view: View = rawView === 'settlements' || rawView === 'performance' ? rawView : 'entries';
  const today = shanghaiDay.format();
  const latestMonth = today.slice(0, 7);
  const rawMonth = params.get('month') ?? (view === 'settlements' ? latestSaasSettlementMonth(today) : latestMonth);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) && rawMonth >= '2000-01' && rawMonth <= latestMonth ? rawMonth : latestMonth;
  const rawSource = params.get('source') || '';
  const source: IncomeSource = view === 'entries' && Object.hasOwn(incomeSources, rawSource) ? rawSource as IncomeSource : 'ALL';
  const rawPage = Number(params.get('page'));
  const page = Number.isInteger(rawPage) && rawPage > 0 && rawPage <= 10000 ? rawPage : 1;
  const url = '/api/v1/reseller/revenue/' + (view === 'entries' ? 'entries?month=' + month + '&page=' + page + '&source=' + source : 'overview?month=' + month);
  const response = result?.url === url && result.attempt === attempt ? result : undefined;
  const billResponse = billResult?.month === month && billResult.attempt === attempt ? billResult : undefined;

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<EntryPage | RevenueOverview>(url, { signal: controller.signal, cache: 'no-store' }).then((data) => {
      if (!controller.signal.aborted) setResult({ url, attempt, data });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setResult({ url, attempt, error: error instanceof Error ? error.message : '暂时无法读取分益数据。' });
    });
    return () => controller.abort();
  }, [url, attempt]);

  useEffect(() => {
    if (view !== 'settlements') return;
    const controller = new AbortController();
    void apiRequest<SettlementBill>(`/api/v1/reseller/revenue/settlement-bill?month=${month}`,
      { signal: controller.signal, cache: 'no-store' }).then((bill) => {
      if (!controller.signal.aborted) setBillResult({ month, attempt, bill });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setBillResult({ month, attempt, error: reason instanceof Error ? reason.message : '月结账单加载失败。' });
    });
    return () => controller.abort();
  }, [view, month, attempt]);

  function change(filterMonth: string, nextPage = 1, nextSource = source) {
    setParams({ view, month: filterMonth, ...(nextSource !== 'ALL' && { source: nextSource }), ...(nextPage > 1 && { page: String(nextPage) }) });
  }

  const data = response && 'data' in response ? response.data : undefined;
  const entryPage = data && 'entries' in data ? data : undefined;
  const overview = data && 'months' in data ? data : undefined;
  const current = overview?.months[0];
  return <div className="reseller-content reseller-revenue" aria-busy={!response}>
    <header className="reseller-page-heading">
      <div><h1>{titles[view]}</h1><p>{view === 'settlements' ? '查看每期账单、审批进度及到账核销金额。' : '按订阅、个人积分及企业算力充值实收统计。退款由总部处理，不扣减代理分益。'}</p></div>
      <button className="reseller-button" type="button" disabled={!response} onClick={() => setAttempt((value) => value + 1)}>刷新数据</button>
    </header>
    {view !== 'performance' && <WithdrawalPanel attempt={attempt} />}
    <section className="reseller-panel" aria-label={titles[view]}>
      <div className="reseller-toolbar"><label>统计月份
        <input type="month" min="2000-01" max={latestMonth} value={month} onChange={(event) => {
          if (event.target.value) change(event.target.value);
        }} />
      </label>
        {view === 'entries' && <label>收入来源
          <select value={source} onChange={e => change(month, 1, e.target.value as IncomeSource)}>
            {Object.entries(incomeSources).map(([key,name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>}
        {entryPage && (page > 1 || entryPage.entries.length > 0) &&
          <StatementExport key={month + source} month={month} settlement={false} source={source} />}
        {view === 'settlements' && billResponse && 'bill' in billResponse && billResponse.bill.status && billResponse.bill.status !== 'VOID' &&
          <StatementExport key={month} month={month} settlement source="ALL" />}
      </div>
      {view === 'entries' && <p className="reseller-revenue-hint">明细按自然月筛选，导出包含全部分页。每月 26 日起计入下一账期，进度按整张账单显示。</p>}
      {view === 'settlements' && <>
        {!billResponse && <p className="reseller-empty" role="status">正在读取月结账单…</p>}
        {billResponse && 'error' in billResponse && <p className="reseller-empty" role="alert">{billResponse.error}</p>}
        {billResponse && 'bill' in billResponse && <SettlementStatement key={month} month={month} bill={billResponse.bill} refresh={() => setAttempt((n) => n + 1)} />}
      </>}
      {!response && <p className="reseller-empty" role="status">正在读取数据…</p>}
      {response && 'error' in response && <p className="reseller-empty" role="alert">{response.error}</p>}
      {entryPage && <>
        {entryPage.entries.length ? <div className="reseller-revenue-scroll" tabIndex={0} role="region" aria-label="收款与退款记录">
          <RevenueEntries entries={entryPage.entries} />
        </div> : <p className="reseller-empty">{page === 1 ? '所选月份暂无分益记录。' : '该页暂无分益记录。'}</p>}
        {(page > 1 || entryPage.hasNext) && <nav className="reseller-pagination" aria-label="分益分页">
          <span>第 {page} 页</span><div>
            <button className="reseller-button" type="button" disabled={page <= 1} onClick={() => change(month, page - 1)}>上一页</button>
            <button className="reseller-button" type="button" disabled={!entryPage.hasNext || page >= 10000} onClick={() => change(month, page + 1)}>下一页</button>
          </div></nav>}
      </>}
      {overview && view === 'settlements' && <details className="reseller-revenue-history">
        <summary>查看最近十二个月自然月统计</summary>
        <div className="reseller-revenue-scroll" tabIndex={0} role="region" aria-label="自然月分益统计">
          <RevenueMonths months={overview.months} view="settlements" />
        </div>
      </details>}
      {overview && view === 'performance' && current && <>
        <dl className="reseller-revenue-summary">
          <div><dt>本月净实收</dt><dd>{yuan(current.netReceivedCents)}</dd></div>
          <div><dt>本月实收订单</dt><dd>{current.receiptCount} 笔</dd></div>
          <div><dt>本月退款金额</dt><dd>{yuan(current.refundedCents)}</dd></div>
        </dl>
        <div className="reseller-revenue-scroll" tabIndex={0} role="region" aria-label="最近十二个月汇总"><RevenueMonths months={overview.months} view={view} /></div>
      </>}
    </section>
    {view === 'performance' && <RenewalTrends month={month} attempt={attempt} />}
    {view === 'performance' && <MonthlyPerformance month={month} attempt={attempt} />}
    {view === 'performance' && overview && overview.topProvinces.length > 0 && <section className="reseller-panel" aria-labelledby="reseller-revenue-ranking">
      <div className="reseller-panel-header"><div><h2 id="reseller-revenue-ranking">省级业绩前五</h2><p>按所选月份净实收排序</p></div></div>
      <ol className="reseller-revenue-ranking">{overview.topProvinces.map((item) => <li key={item.province}>{item.province}<strong>{yuan(item.netReceivedCents)}</strong></li>)}</ol>
    </section>}
  </div>;
}

function SettlementStatement({ bill, month, refresh }: { bill: SettlementBill; month: string; refresh: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canDispute = bill.status && !['VOID', 'PAID'].includes(bill.status)
    && !bill.disputes.some((d) => d.revision === bill.revision);
  async function submit(form: HTMLFormElement) {
    if (busy) return;
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      await apiRequest('/api/v1/reseller/revenue/settlement-bill/disputes?month=' + month, {
        method: 'POST', body: JSON.stringify({ revision: bill.revision, ...fields }),
      });
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '异议提交失败，请刷新账单。');
    } finally { setBusy(false); }
  }
  return <>
    <p className="reseller-revenue-hint">{bill.startsOn} 至 {bill.endsOn}（北京时间）
      {bill.plannedPayOn && ` · 计划打款日 ${bill.plannedPayOn}`}</p>
    {bill.status === null ? <p className="reseller-empty">本期暂无月结账单。</p> : <>
      <p className="reseller-revenue-hint">{bill.disputes.some(d => !d.decision) ? '异议处理中，暂停汇款' : saasSettlementStatus[bill.status]}
        {bill.status !== 'VOID' && bill.accruedCents != null && ' · 出账时本期分益 ' + yuan(bill.accruedCents) + '，账单应付可含往期结转。'}</p>
      {bill.status !== 'VOID' && <dl className="reseller-revenue-summary">
        <div><dt>账单应付</dt><dd>{yuan(bill.payableCents ?? 0)}</dd></div>
        <div><dt>已核销</dt><dd>{yuan(bill.paidCents ?? 0)}</dd></div>
        <div><dt>待核销</dt><dd>{yuan((bill.payableCents ?? 0) - (bill.paidCents ?? 0))}</dd></div>
      </dl>}
      {!!bill.transfers?.length && <section className="reseller-revenue-history" aria-label="汇款明细">
        <strong>汇款明细 · {bill.transfers.length} 笔</strong>
        {bill.transfers.map(transfer => <TransferReceipt key={transfer.receiptId} month={month} transfer={transfer} />)}
      </section>}
      <SettlementDisputes items={bill.disputes} />
      {canDispute && <details className="saas-dispute-form"><summary>对本期账单提出异议</summary>
        <form onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
          <p>每版账单可提交一次。总部核对期间暂停本期剩余汇款，已汇款金额保留。</p>
          <label>异议原因<textarea name="reason" required maxLength={500} placeholder="填写需要核对的订单、金额和原因" /></label>
          <label>凭证备注（选填）<textarea name="evidenceNote" maxLength={300} placeholder="填写凭证编号或附件说明" /></label>
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={busy} className="reseller-button">{busy ? '提交中…' : '提交异议'}</button>
        </form>
      </details>}
    </>}
  </>;
}

type Wallet = {
  earnedCents: number; paidCents: number; balanceCents: number; availableCents: number;
  month: string; recent: Withdrawal[];
  payout: { tail: string | null; canApply: boolean; pendingKind: string | null; proposedTail: string | null;
    decision: 'ACCEPTED' | 'REJECTED' | null; reply: string | null };
};

function WithdrawalPanel({ attempt }: { attempt: number }) {
  const path = '/api/v1/reseller/revenue/withdrawals';
  const [wallet, setWallet] = useState<Wallet>();
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef('');
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Wallet>(path, { signal: controller.signal, cache: 'no-store' }).then((value) => {
      if (controller.signal.aborted) return;
      setWallet(value);
      setError('');
      key.current = newUuid();
    }).catch(() => {
      if (!controller.signal.aborted) {
        setWallet(undefined);
        setError('收益余额读取失败，请刷新数据。');
      }
    });
    return () => controller.abort();
  }, [attempt, version]);

  async function apply(value: Wallet) {
    if (busy || !window.confirm(`申请提现 ${yuan(value.availableCents)}？总部核对后将线下汇款至签约账户。`)) return;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await apiRequest<Withdrawal>(path, {
        method: 'POST', headers: { 'Idempotency-Key': key.current },
        body: JSON.stringify({ month: value.month, amountCents: value.availableCents }),
      });
      setWallet(undefined);
      setNotice('已通知总部。可在提现记录中查看汇款进度。');
      setVersion((n) => n + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '申请结果未确认，请刷新后查看提现记录。');
    } finally {
      setBusy(false);
    }
  }

  async function changePayout(form: HTMLFormElement) {
    const data = new FormData(form);
    const { reason, ...account } = Object.fromEntries(data);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await apiRequest<Wallet>('/api/v1/reseller/revenue/account-changes', {
        method: 'POST', body: JSON.stringify({ account, reason }),
      });
      setWallet(updated);
      setNotice('申请已发送到总部，审核结果会通过站内消息通知你。');
      setVersion((n) => n + 1);
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : '账户变更申请提交失败。');
    } finally {
      setBusy(false);
    }
  }

  const latest = wallet?.recent[0];
  return <section className="reseller-panel withdrawal-panel" aria-label="我的收益">
    <div className="reseller-panel-header">
      <div><h2>我的收益</h2><p>每月 26 日起可申请提取截至 25 日的未付收益。总部线下汇款成功并登记后扣减余额。</p></div>
      <button type="button" className="reseller-button reseller-button-primary" disabled={busy || !wallet?.availableCents}
        onClick={() => wallet && void apply(wallet)}>{busy ? '提交中…' : '申请提现'}</button>
    </div>
    {error && <p role="alert" className="reseller-revenue-hint">{error}</p>}
    {notice && <p role="status" className="reseller-revenue-hint">{notice}</p>}
    {wallet && <>
      {wallet.payout && <div className="withdrawal-progress">
        <strong>签约收款账户 · {wallet.payout.tail ? '尾号 ' + wallet.payout.tail : '请联系总部首次登记'}</strong>
        {wallet.payout.pendingKind === 'PAYMENT' ? <span>总部正在核对汇款金额，审核期间暂停新提现。</span>
          : wallet.payout.pendingKind === 'ACCOUNT' ? <span>变更至尾号 {wallet.payout.proposedTail} 的申请正在审核，期间暂停新提现。</span>
          : wallet.payout.decision ? <span>上次变更{wallet.payout.decision === 'ACCEPTED' ? '已通过' : '已退回'} · {wallet.payout.reply}</span>
          : wallet.payout.tail && !wallet.payout.canApply && <span>已确认账单结清后才可申请变更。</span>}
        {wallet.payout.canApply && <details className="payout-change">
          <summary>申请变更收款账户</summary>
          <form onSubmit={event => { event.preventDefault(); void changePayout(event.currentTarget); }}>
            <p>请先将新签约资料交给总部。这里只填账号后四位，勿填写完整卡号。审批通过后未付账单会重新审核。</p>
            <label>新收款户名<input name="accountHolder" required maxLength={120} /></label>
            <label>新开户行<input name="bankName" required maxLength={120} /></label>
            <label>新账号后四位<input name="accountLastFour" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required /></label>
            <label>签约资料编号<input name="contractReference" required maxLength={120} /></label>
            <label>变更原因<input name="reason" required maxLength={500} /></label>
            <button className="reseller-button reseller-button-primary" type="submit" disabled={busy}>提交总部审核</button>
          </form>
        </details>}
      </div>}
      <dl className="reseller-revenue-summary">
        <div><dt>未汇款余额</dt><dd>{yuan(wallet.balanceCents)}</dd></div>
        <div><dt>可申请提现 · {wallet.month}</dt><dd>{yuan(wallet.availableCents)}</dd></div>
        <div><dt>累计收益</dt><dd>{yuan(wallet.earnedCents)}</dd></div>
        <div><dt>累计已汇款</dt><dd>{yuan(wallet.paidCents)}</dd></div>
      </dl>
      {latest && latest.status !== 'REJECTED' && latest.status !== 'PAID' && <div className="withdrawal-progress">
        <strong>{latest.month} 提现 · {withdrawalStatus[latest.status]}</strong>
        <span>已汇 {yuan(latest.paidCents)} / {yuan(latest.amountCents)} · 待汇 {yuan(remainingWithdrawal(latest))}</span>
        <progress aria-label="汇款进度" value={latest.paidCents} max={latest.amountCents} />
      </div>}
      {latest && <details className="reseller-revenue-history">
        <summary>提现记录 · 最近一笔 {yuan(latest.amountCents)} · {withdrawalStatus[latest.status]}</summary>
        {wallet.recent.map((item) => <div className="withdrawal-line" key={item.id}>
          <time dateTime={item.requestedAt}>{new Date(item.requestedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}</time>
          <span>{item.month} 账期 · 申请 {yuan(item.amountCents)} · 已汇 {yuan(item.paidCents)}
            {item.status !== 'REJECTED' && ' · 待汇 ' + yuan(remainingWithdrawal(item))}</span>
          {item.paidCents > 0 && <Link to={`/reseller/revenue?view=settlements&month=${item.month}`}>查看汇款与回单</Link>}
          <strong>{withdrawalStatus[item.status]}</strong>{item.rejectionReason && <span>{item.rejectionReason}</span>}
        </div>)}
      </details>}
    </>}
  </section>;
}
