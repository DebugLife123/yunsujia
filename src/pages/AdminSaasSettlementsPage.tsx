import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import AdminResellerSettlements from './AdminResellerSettlements';
import { notificationReadUpdated } from '../services/notifications';
import './AdminResellersPage.css';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { apiRequest } from '../services/authSession';
import SettlementReceiptAction from './SettlementReceiptAction';
import { withdrawalStatus, type Withdrawal, formatSaasAmount as amount, latestSaasSettlementMonth, saasSettlementStatus, type SaasSettlementStatus } from '../services/saasRevenue';
import { shanghaiDay } from '../services/resellerFollowUp';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './AdminSaasSettlementsPage.css';

interface ReconciliationRow {
  resellerId: string;
  resellerName: string;
  resellerCode: string;
  shareCents: number;
  payableCents: number;
  paidCents: number;
  outstandingCents: number;
  status: SaasSettlementStatus | null;
  payments: { amountCents: number; paidOn: string; reference: string; bankReceiptReference: string; receiptFileName?: string | null }[];
}

interface Finance {
  subscriptionCents: number; personalCents: number; companyCents: number;
  provinceCents: number; cityCents: number; headquartersCents: number; unallocatedCents: number;
  withdrawalCount: number; pendingCount: number; pendingCents: number;
  regions: { province: string; city: string; receivedCents: number; previousCents: number }[];
}

interface Reconciliation {
  finance: Finance;
  pendingDisputes: { resellerId: string; name: string; code: string; month: string }[];
  pendingChanges: { resellerId: string; name: string; code: string; month: string; kind: 'ACCOUNT' | 'PAYMENT' }[];
  startsOn: string;
  endsOn: string;
  receivedCents: number;
  refundedCents: number;
  netReceivedCents: number;
  shareCents: number;
  payableCents: number;
  paidCents: number;
  outstandingCents: number;
  resellers: ReconciliationRow[];
}

function csvCell(value: string | number) {
  const text = typeof value === 'string' && /^[\s\uFEFF]*[=+\-@\t\r\n]/.test(value) ? "'" + value : String(value);
  return '"' + text.replaceAll('"', '""') + '"';
}

function exportCsv(data: Reconciliation, month: string) {
  const header = ['代理名称', '代理编码', '本期分益（元）', '账单应付（元）', '已核销（元）', '未核销（元）', '账单状态'];
  const rows = data.resellers.map((row) => [
    row.resellerName, row.resellerCode, row.shareCents / 100, row.payableCents / 100,
    row.paidCents / 100, row.outstandingCents / 100, data.pendingDisputes.some((d) => d.month === month && d.resellerId === row.resellerId) ? '异议处理中' : row.status ? saasSettlementStatus[row.status] : '尚未出账',
  ]);
  const payments = data.resellers.flatMap((row) => row.payments.map((payment) => [
    row.resellerName, row.resellerCode, payment.paidOn, payment.amountCents / 100, payment.reference, payment.bankReceiptReference,
  ]));
  const text = [
    ['SaaS 月结对账', month],
    ['账期开始', data.startsOn, '账期结束', data.endsOn],
    ['渠道实收（元）', data.receivedCents / 100],
    ['订阅实收（元）', data.finance.subscriptionCents / 100],
    ['个人充值（元）', data.finance.personalCents / 100],
    ['企业充值（元）', data.finance.companyCents / 100],
    ['省代分益（元）', data.finance.provinceCents / 100],
    ['市代分益（元）', data.finance.cityCents / 100],
    ['总部留存（元）', data.finance.headquartersCents / 100],
    ['待分账实收（元）', data.finance.unallocatedCents / 100],
    ['提现申请（笔）', data.finance.withdrawalCount, '未完成（笔）', data.finance.pendingCount, '申请待汇（元）', data.finance.pendingCents / 100],
    ['退款（元）', data.refundedCents / 100],
    ['渠道净实收（元）', data.netReceivedCents / 100],
    ['代理分益（元）', data.shareCents / 100],
    ['账单应付（元）', data.payableCents / 100],
    ['已核销（元）', data.paidCents / 100],
    ['未核销（元）', data.outstandingCents / 100],
    [], ['省份', '城市', '本期实收（元）', '上期实收（元）'],
    ...data.finance.regions.map((r) => [r.province, r.city, r.receivedCents / 100, r.previousCents / 100]),
    [], header, ...rows,
    [], ['代理名称', '代理编码', '打款日期', '打款金额（元）', '银行流水号', '银行回单编号'], ...payments,
  ].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'saas-settlement-' + month + '.csv';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function FinanceOverview({ finance: f }: { finance: Finance }) {
  const [province, setProvince] = useState('');
  const regions = f.regions.filter((r) => !province || r.province === province);
  const total = regions.reduce((sum, r) => sum + r.receivedCents, 0);
  const prior = regions.reduce((sum, r) => sum + r.previousCents, 0);
  const incomes = [['订阅实收', f.subscriptionCents], ['个人充值', f.personalCents], ['企业充值', f.companyCents]] as const;
  const split = [['省代分益', f.provinceCents], ['市代分益', f.cityCents], ['总部留存', f.headquartersCents], ['待分账实收', f.unallocatedCents]] as const;
  return <section className="finance-overview" aria-label="财务运营看板">
    <div className="finance-ledger">
      {[incomes, split].map((group, i) => <div key={i}>
        <h2>{i ? '净实收分配' : '实收来源'}</h2>
        <dl>{group.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{amount(value)}</dd></div>)}</dl>
        <div className="finance-band" aria-hidden>{group.map(([label, value]) =>
          <span key={label} style={{ flexGrow: Math.max(0, value) }} />)}</div>
      </div>)}
    </div>
    {f.unallocatedCents > 0 && <p role="status">本期还有 <strong>{amount(f.unallocatedCents)}</strong> 实收待分账，请核对订阅收款和算力充值明细。</p>}
    <p>本期提现申请 {f.withdrawalCount} 笔，未完成 {f.pendingCount} 笔，申请待汇 <strong>{amount(f.pendingCents)}</strong>。已出账部分计入下方未核销金额。</p>
    <p>退款由总部承担，代理分益保持不变。总部留存已扣除代理分益及待分账实收。</p>
    <details><summary>地区实收对比 · {f.regions.length} 个地区</summary>
      <label>省份 <select value={province} onChange={(e) => setProvince(e.target.value)}>
        <option value="">全部省份</option>
        {Array.from(new Set(f.regions.map((r) => r.province))).sort().map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <div className="finance-regions"><table><thead><tr><th>省市</th><th>本期</th><th>上期</th><th>增减</th></tr></thead>
        <tbody>{regions.map((r) => <tr key={r.province + '/' + r.city}><th>{r.province} · {r.city}</th>
          <td>{amount(r.receivedCents)}</td><td>{amount(r.previousCents)}</td><td>{amount(r.receivedCents - r.previousCents)}</td></tr>)}</tbody>
        <tfoot><tr><th>合计</th><td>{amount(total)}</td><td>{amount(prior)}</td><td>{amount(total-prior)}</td></tr></tfoot>
      </table></div>
    </details>
  </section>;
}

export default function AdminSaasSettlementsPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const today = shanghaiDay.format();
  const [params] = useSearchParams();
  const [month, setMonth] = useState(() => {
    const requested = params.get('month') || '';
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(requested) && requested >= '2000-01' && requested <= today.slice(0, 7)
      ? requested : latestSaasSettlementMonth(today);
  });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('');
  const [result, setResult] = useState<
    | { month: string; attempt: number; data: Reconciliation }
    | { month: string; attempt: number; error: string }
  >();

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Reconciliation>(`/api/v1/admin/saas/settlement-reconciliation?month=${month}`, {
      signal: controller.signal, cache: 'no-store',
    }).then((data) => {
      if (!controller.signal.aborted) setResult({ month, attempt, data });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setResult({
        month, attempt, error: reason instanceof Error ? reason.message : '月结对账加载失败。',
      });
    });
    return () => controller.abort();
  }, [month, attempt]);

  const current = result?.month === month && result.attempt === attempt ? result : undefined;
  const data = current && 'data' in current ? current.data : undefined;
  const error = current && 'error' in current ? current.error : '';
  const loading = !current;

  return <div className="admin-page">
    <AdminSidebar />
    <div className="admin-stage">
      <AdminTopbar title="SaaS 月结对账" onLogout={() => { signOut(); navigate('/admin/login', { replace: true }); }} />
      <main className="admin-saas-reconciliation">
        <AdminWorkspaceTabs group="saas" />
        <header className="admin-saas-reconciliation-heading">
          <h1>SaaS 月结对账</h1>
          <button type="button" className="admin-refresh" disabled={!data || loading}
            onClick={() => data && exportCsv(data, month)}>导出 CSV</button>
        </header>
        {data && data.pendingDisputes.length > 0 && <section className="admin-withdrawals">
          <h2>账单异议 · 全部待处理 {data.pendingDisputes.length} 笔</h2>
          {data.pendingDisputes.map((item) => <details key={item.resellerId + item.month}>
            <summary>{item.month}　{item.name} · {item.code}　暂停汇款</summary>
            <AdminResellerSettlements resellerId={item.resellerId} fixedMonth={item.month} onChange={() => {
              setAttempt((n) => n + 1);
              window.dispatchEvent(new Event(notificationReadUpdated));
            }} />
          </details>)}
        </section>}
        {data && data.pendingChanges?.length > 0 && <section className="admin-withdrawals">
          <h2>账户变更与汇款更正 · 待总部经理复核 {data.pendingChanges.length} 笔</h2>
          {data.pendingChanges.map((item) => <PendingChange key={item.resellerId} item={item}
            refresh={() => {
              setAttempt((n) => n + 1);
              window.dispatchEvent(new Event(notificationReadUpdated));
            }} />)}
        </section>}
        <WithdrawalQueue attempt={attempt} refresh={() => {
          setAttempt((value) => value + 1);
          window.dispatchEvent(new Event(notificationReadUpdated));
        }} />
        <div className="admin-saas-reconciliation-controls">
          <label>结算月份<input type="month" min="2000-01" max={today.slice(0, 7)} value={month}
            onChange={(event) => {
              if (event.target.value && event.target.validity.valid) setMonth(event.target.value);
            }} /></label>
          <button type="button" className="admin-refresh" onClick={() => setAttempt((value) => value + 1)}
            disabled={loading}>刷新</button>
          <button type="button" className="admin-refresh" onClick={() => navigate('/admin/saas-finance-checks?month=' + month)}>出账记录与补出账</button>
          {data && <span>{data.startsOn} 至 {data.endsOn} · 北京时间</span>}
        </div>
        {error && <div className="admin-error" role="alert">{error} <button type="button" onClick={() => setAttempt((value) => value + 1)}>重新加载</button></div>}
        {loading && !data && <p role="status">正在读取月结数据…</p>}
        {data && <>
          <FinanceOverview finance={data.finance} />
          <dl className="admin-saas-reconciliation-summary">
            <div><dt>渠道实收</dt><dd>{amount(data.receivedCents)}</dd></div>
            <div><dt>退款</dt><dd>{amount(data.refundedCents)}</dd></div>
            <div><dt>渠道净实收</dt><dd>{amount(data.netReceivedCents)}</dd></div>
            <div><dt>代理分益</dt><dd>{amount(data.shareCents)}</dd></div>
            <div><dt>账单应付</dt><dd>{amount(data.payableCents)}</dd></div>
            <div><dt>已核销</dt><dd>{amount(data.paidCents)}</dd></div>
            <div><dt>未核销</dt><dd>{amount(data.outstandingCents)}</dd></div>
          </dl>
          <p className="admin-saas-reconciliation-note">渠道实收按到账日统计，退款按退款日统计。代理分益分别列出，省、市代理可能分得同一笔收款。账单应付可包含往期结转，银行回单按所属账单月份列示。</p>
          <div className="admin-saas-reconciliation-table-wrap">
            <table className="admin-saas-reconciliation-table">
              <thead><tr><th scope="col">代理</th><th scope="col">本期分益</th><th scope="col">账单应付</th><th scope="col">已核销</th><th scope="col">未核销</th><th scope="col">状态</th><th scope="col">银行回单</th></tr></thead>
              <tbody>{data.resellers.map((row) => <tr key={row.resellerId}>
                <th scope="row"><span>{row.resellerName}</span><small>{row.resellerCode}</small>
                  <button type="button" className="admin-refresh" aria-expanded={selected === row.resellerId}
                    onClick={() => setSelected(selected === row.resellerId ? '' : row.resellerId)}>
                    {selected === row.resellerId ? '收起详情' : '账单与更正'}
                  </button>
                </th>
                <td>{amount(row.shareCents)}</td><td>{amount(row.payableCents)}</td>
                <td>{amount(row.paidCents)}</td><td>{amount(row.outstandingCents)}</td>
                <td>{data.pendingDisputes.some((d) => d.month === month && d.resellerId === row.resellerId) ? '异议处理中' : row.status ? saasSettlementStatus[row.status] : '尚未出账'}</td>
                <td className="admin-saas-reconciliation-receipts">{row.payments.length > 0 ? <details>
                  <summary>查看 {row.payments.length} 笔</summary>
                  <ul>{row.payments.map((payment) => <li key={payment.reference}>
                    <strong>{payment.paidOn} · {amount(payment.amountCents)}</strong>
                    <span>流水号 {payment.reference}</span>
                    <span>回单编号 {payment.bankReceiptReference}</span>
                    <SettlementReceiptAction resellerId={row.resellerId} month={month} reference={payment.reference} fileName={payment.receiptFileName} onDone={() => setAttempt((value) => value + 1)} />
                  </li>)}</ul>
                </details> : '—'}</td>
              </tr>)}</tbody>
            </table>
            {!data.resellers.length && <p>本账期没有已分配的代理分益或月结账单。</p>}
          </div>
          {data.resellers.filter(row => row.resellerId === selected).map(row =>
            <section key={selected + month + attempt} className="admin-withdrawals">
              <h2>{row.resellerName} · {row.resellerCode} · {month}</h2>
              <AdminResellerSettlements resellerId={selected} fixedMonth={month} onChange={() => {
                setAttempt(n => n + 1);
                window.dispatchEvent(new Event(notificationReadUpdated));
              }} />
            </section>)}
        </>}
      </main>
    </div>
  </div>;
}

type Task = { resellerId: string; name: string; code: string; request: Withdrawal; canReject: boolean };

function PendingChange({ item, refresh }: { item: Reconciliation['pendingChanges'][number]; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{item.month}　{item.name} · {item.code}　{item.kind === 'ACCOUNT' ? '收款账户变更' : '汇款金额更正'}</summary>
    {open && <AdminResellerSettlements resellerId={item.resellerId} fixedMonth={item.month} onChange={refresh} />}
  </details>;
}

function WithdrawalQueue({ attempt, refresh }: { attempt: number; refresh: () => void }) {
  const url = '/api/v1/admin/saas/withdrawals';
  const [tasks, setTasks] = useState<Task[]>();
  const [openId, setOpenId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Task[]>(url, { signal: controller.signal, cache: 'no-store' }).then((items) => {
      if (controller.signal.aborted) return;
      setTasks(items);
      setError('');
    }).catch(() => {
      if (!controller.signal.aborted) setError('提现待办加载失败，请刷新后重试。');
    });
    return () => controller.abort();
  }, [attempt]);

  async function reject(id: string, reason: string) {
    if (busy || !reason.trim()) return;
    setBusy(true);
    setNotice('');
    try {
      await apiRequest(url + '/' + id + '/reject', { method: 'POST', body: JSON.stringify({ reason }) });
      setNotice('已退回申请，代理可核对后重新申请。');
      setOpenId('');
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '退回失败，请刷新后重试。');
    } finally {
      setBusy(false);
    }
  }

  return <section className="admin-withdrawals" aria-label="提现待办">
    <h2>提现待办{tasks && ` · ${tasks.length} 笔`}</h2>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!error && !tasks && <p role="status">正在读取提现申请…</p>}
    {tasks?.length === 0 && <p>暂无待处理的提现申请。</p>}
    {tasks?.map(({ resellerId, name, code, request, canReject }) => {
      const open = openId === request.id;
      return <article key={request.id}>
        <div className="admin-withdrawal-line">
          <div><strong>{name} · {code}</strong><small>{request.month} 账期 · {new Date(request.requestedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} 申请</small></div>
          <div>待汇 {amount(request.amountCents - request.paidCents)}<small>申请 {amount(request.amountCents)} · 已汇 {amount(request.paidCents)}</small></div>
          <span>{withdrawalStatus[request.status]}</span>
          <button type="button" className="admin-refresh" disabled={busy} aria-expanded={open}
            onClick={() => { setNotice(''); setOpenId(open ? '' : request.id); }}>{open ? '收起' : '查看并处理'}</button>
        </div>
        {open && <div key={String(request.status === 'DISPUTED')}>
          {canReject && <details><summary>退回提现申请</summary>
            <form className="admin-reseller-form" onSubmit={(event) => {
              event.preventDefault();
              void reject(request.id, String(new FormData(event.currentTarget).get('reason')));
            }}>
              <label>退回原因<input name="reason" maxLength={200} required pattern=".*\S.*" disabled={busy} /></label>
              <button disabled={busy} type="submit">确认退回</button>
            </form>
          </details>}
          <AdminResellerSettlements key={attempt} resellerId={resellerId} fixedMonth={request.month} onChange={refresh} />
        </div>}
      </article>;
    })}
  </section>;
}
