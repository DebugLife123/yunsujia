import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { useAppStore } from '../stores/appStore';
import { apiRequest, currentAccessToken } from '../services/authSession';
import { formatSaasAmount as money, latestSaasSettlementMonth } from '../services/saasRevenue';
import { shanghaiDay } from '../services/resellerFollowUp';
import { notificationReadUpdated } from '../services/notifications';
import AdminResellerSettlements from './AdminResellerSettlements';
import './AdminPage.css';
import './AdminFinanceChecksPage.css';

const root = '/api/v1/admin/saas/';
const stamp = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium', hour12: false });
const time = (value: string) => stamp.format(new Date(value));
const labels: Record<string, string> = {
  COMPLETE: '检查完成', PARTIAL_FAILURE: '待处理', BLOCKED: '无法出账', RUNNING: '执行中',
  GENERATED: '已生成', EMPTY: '无应付', EXISTING: '已有账单', VOID: '已作废', INACTIVE: '已暂停',
  FAILED: '执行失败', MISSING_ACCOUNT: '缺收款资料', DAILY: '每日核对', MONTHLY: '月结核对', MANUAL: '手动核对',
  PLAN: '套餐', PERSONAL: '个人充值', COMPANY: '企业充值', BILL: '月结账单',
  OVERPAID: '累计汇款', WITHDRAWAL: '提现', MISSING: '电子回单',
};
type RunItem = { resellerId: string; resellerName: string; resellerCode: string; status: string; reason: string };
type Run = { id: string; status: string; startedAt: string; automatic: boolean; message: string;
  totalResellers: number; generatedCount: number; skippedCount: number; failedCount: number; items: RunItem[] };
type Report = { id: string; source: string; checkedAt: string; issueCount: number; differenceCents: number };
type Issue = { targetId: string; kind: string; reference: string; name: string; day: string;
  expectedCents: number; actualCents: number; reason: string };
type Monitor = {
  month: string; staffing: { financeReady: boolean; managerReady: boolean; overlappingRoles: boolean };
  lastAutomaticAt: string | null; lastDailyAt: string | null; missedDays: number | null; monthlyChecked: boolean;
  batchStatus: string | null; heartbeat: string | null; stalled: boolean; failedCount: number; message: string | null;
  lastReportAt: string | null; issueCount: number; missingReceipts: number;
};
type Overview = { canExecute: boolean; runs: Run[]; reports: Report[]; monitor: Monitor };
type Estimate = { total: number; expected: number; skipped: number; blocked: number };

function TaskMonitor({ value: m }: { value: Monitor }) {
  const { financeReady, managerReady, overlappingRoles } = m.staffing;
  const warnings = [
    !financeReady && '缺少有效财务账号，无法自动出账',
    !managerReady && '缺少有效经理账号，无法审批',
    overlappingRoles && '财务与经理名单重叠，重叠账号无法审核',
    m.stalled && '出账超过 30 分钟没有进展，请检查任务后补出账',
    m.missedDays != null && m.missedDays > 0 && '每日核对已漏跑 ' + m.missedDays + ' 天',
  ].filter(Boolean);
  return <section className="checks-monitor" aria-label="任务运行监控">
    <header><h2>任务运行监控</h2><span>北京时间 · 当前状态</span></header>
    <div className="monitor-grid">
      <Link to={'?view=runs&month=' + m.month}>
        <span>{m.month} 月结 · {m.monthlyChecked ? '已核对' : '待核对'}</span>
        <strong>{m.stalled ? '执行停滞' : m.batchStatus ? labels[m.batchStatus] : '尚无批次'}{m.failedCount > 0 && ' · ' + m.failedCount + ' 家'}</strong>
        <small>{m.batchStatus === 'RUNNING' && m.heartbeat ? '最近进展 ' + time(m.heartbeat) : m.message || '等待执行'}</small>
        <small>上次自动出账 {m.lastAutomaticAt ? time(m.lastAutomaticAt) : '暂无记录'}</small>
      </Link>
      <Link to={m.lastReportAt ? '?view=checks&month=' + shanghaiDay.format(new Date(m.lastReportAt)).slice(0,7) : '?view=checks'}>
        <span>最新核对报告</span>
        <strong>{m.lastReportAt ? m.issueCount + ' 条差异' : '暂无报告'}</strong>
        <small>{m.lastReportAt ? time(m.lastReportAt) : '等待首次核对'}</small>
        <small>上次日核对 {m.lastDailyAt ? time(m.lastDailyAt) : '暂无记录'}</small>
      </Link>
      <Link to="/admin/saas-finance-exceptions?filter=MISSING_BANK_RECEIPTS">
        <span>电子回单</span><strong>{m.missingReceipts} 笔待补</strong><small>查看当前缺回单的汇款 ›</small>
      </Link>
    </div>
    {warnings.length > 0 && <ul>{warnings.map(w => <li key={String(w)}>{w}</li>)}</ul>}
  </section>;
}
const message = (e: unknown) => e instanceof Error ? e.message : '读取失败，请刷新后重试。';
const category = (row: Issue) => labels[row.kind.split('_')[0]] || row.kind;

function issueLink(item: Issue) {
  if (item.kind.endsWith('_UNALLOCATED')) return '/admin/saas-finance-exceptions?filter=UNALLOCATED_RECEIPTS&q=' + item.targetId;
  if (item.kind.startsWith('PLAN_')) return '/admin/subscription-orders?query=' + encodeURIComponent(item.reference);
  if (/^(PERSONAL|COMPANY)_/.test(item.kind)) return '/admin/recharge-orders?revenueId=' + item.targetId;
  if (item.kind === 'MISSING_RECEIPT') return '/admin/saas-finance-exceptions?filter=MISSING_BANK_RECEIPTS&q=' + item.targetId;
  if (item.kind === 'OVERPAID') return '/admin/resellers';
  return '/admin/saas-settlements?month=' + item.day.slice(0, 7);
}

async function download(report: Report, items: Issue[]) {
  const token = currentAccessToken();
  const { default: excel } = await import('write-excel-file/browser');
  const yuan = (cents: number) => ({ value: cents / 100, format: '#,##0.00' });
  const blob = await excel([
    ['核对时间', time(report.checkedAt), '待核对条数', report.issueCount, '绝对差额合计（元）', yuan(report.differenceCents)],
    ['日期或账期首日','类型','企业或代理','编号','核对项目','应有（元）','实际（元）','差额（元）','关联记录'],
    ...items.map(row => [row.day, category(row), row.name, row.reference, row.reason,
      yuan(row.expectedCents), yuan(row.actualCents), yuan(row.actualCents - row.expectedCents),row.targetId]),
  ], { columns: [24,24,28,40,36,18,18,18,40].map(width => ({ width })), stickyRowsCount: 2 }).toBlob();
  if (token !== currentAccessToken()) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = '财务核对-' + report.id + '.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function RunItems({ items, month }: { items: RunItem[]; month: string }) {
  const [pending, setPending] = useState(false);
  const [partner, setPartner] = useState('');
  const rows = items.filter(item => !pending || ['MISSING_ACCOUNT','BLOCKED','FAILED'].includes(item.status));
  const selected = rows.find(item => item.resellerId === partner);
  return <>
    <label className="checks-filter"><input type="checkbox" checked={pending} onChange={e => setPending(e.target.checked)} />只看待处理</label>
    {rows.length ? <div className="checks-scroll"><table><thead><tr>
      <th>代理</th><th>执行结果</th><th>原因</th><th>操作</th>
    </tr></thead><tbody>{rows.map(item => <tr key={item.resellerId}>
      <td>{item.resellerName}<small>{item.resellerCode}</small></td>
      <td>{labels[item.status]}</td><td>{item.reason}</td>
      <td><button onClick={() => setPartner(partner === item.resellerId ? '' : item.resellerId)}>
        {partner === item.resellerId ? '收起账单' : '核对账单'}</button></td>
    </tr>)}</tbody></table></div> : <p>该批次没有符合条件的代理记录。</p>}
    {selected && <div className="checks-account"><h3>{selected.resellerName} · {month}</h3>
      <AdminResellerSettlements key={partner} resellerId={partner} fixedMonth={month} onChange={() => window.dispatchEvent(new Event(notificationReadUpdated))} />
    </div>}
  </>;
}

function Detail({ run, report, month }: { run?: Run; report?: Report; month: string }) {
  const [items, setItems] = useState<RunItem[]>();
  const [issues, setIssues] = useState<Issue[]>();
  const runId = run?.id;
  const reportId = report?.id;
  const [error,setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' as const };
    const request = runId ? apiRequest<Run>(root + 'settlement-runs/' + runId, options).then(data => setItems(data.items))
      : apiRequest<Issue[]>(root + 'finance-checks/' + reportId, options).then(setIssues);
    request.catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  }, [runId, run?.status, run?.generatedCount, run?.skippedCount, run?.failedCount, reportId]);
  return <div className="checks-detail">
    <h2>{run ? '代理出账明细' : '差异明细'} · {time(run?.startedAt ?? report!.checkedAt)}</h2>
    {error && <p role="alert">{error}</p>}
    {!error && !items && !issues && <p role="status">正在读取明细…</p>}
    {run && <p>{run.message} · 执行时的记录会保留，补出账将新建批次。</p>}
    {items && <RunItems items={items} month={month} />}
    {issues && report && <>
      <button onClick={() => void download(report,issues).catch(e => setError(message(e)))}>导出 Excel</button>
      {!issues.length ? <p>本次核对未发现差异。</p> : <div className="checks-scroll"><table><thead><tr>
        <th>日期 / 账期</th><th>企业或代理 / 编号</th><th>核对项目</th><th>应有</th><th>实际</th><th>差额</th><th>操作</th>
      </tr></thead><tbody>{issues.map(row => <tr key={row.kind + row.targetId}>
        <td>{/^(BILL_TOTAL|WITHDRAWAL|MISSING_RECEIPT)$/.test(row.kind) ? row.day.slice(0,7) : row.day}</td>
        <td>{row.name}<small>{row.reference}</small></td><td>{category(row)} · {row.reason}</td>
        <td className="num">{money(row.expectedCents)}</td><td className="num">{money(row.actualCents)}</td>
        <td className="num">{money(row.actualCents - row.expectedCents)}</td><td><Link to={issueLink(row)}>去核对</Link></td>
      </tr>)}</tbody></table></div>}
    </>}
  </div>;
}

export default function AdminFinanceChecksPage() {
  const [params,setParams] = useSearchParams();
  const signOut = useAppStore(state => state.signOut);
  const checks = params.get('view') === 'checks';
  const today = shanghaiDay.format();
  const current = today.slice(0,7);
  const latest = latestSaasSettlementMonth(today);
  const raw = params.get('month') || '';
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) && raw >= '2000-01' && raw <= current ? raw : checks ? current : latest;
  const [version, setVersion] = useState(0);
  const [result,setResult] = useState<{ key: string; data?: Overview; error?: string }>();
  const [selected,setSelected] = useState<string>();
  const [busy,setBusy] = useState(false);
  const lock = useRef(false);
  const [notice,setNotice] = useState('');
  const [error,setError] = useState('');
  const key = month + ':' + version;
  const response = result?.key === key ? result : undefined;
  const data = response?.data;
  const monitoring = Boolean(data?.monitor);
  const runs = data?.runs || [];
  const reports = data?.reports || [];
  const run = checks ? undefined : runs.find(r => r.id === selected) || runs[0];
  const report = checks ? reports.find(r => r.id === selected) || reports[0] : undefined;
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Overview>(root + 'finance-checks?month=' + month, { signal: controller.signal, cache: 'no-store' })
      .then(value => { if (!controller.signal.aborted) setResult({key,data:value}); })
      .catch(e => { if (!controller.signal.aborted) setResult({key,error:message(e)}); });
    return () => controller.abort();
  }, [key,month]);

  useEffect(() => {
    if (busy || !monitoring) return;
    const controller = new AbortController();
    async function refresh() {
      if (document.hidden || lock.current) return;
      try {
        const value = await apiRequest<Overview>(root + 'finance-checks?month=' + month,
          { signal: controller.signal, cache: 'no-store' });
        if (!controller.signal.aborted && !lock.current) {
          setResult({ key, data: value });
          setError(previous => previous === '任务状态更新失败，请手动刷新。' ? '' : previous);
        }
      } catch {
        if (!controller.signal.aborted) setError('任务状态更新失败，请手动刷新。');
      }
    }
    const interval = window.setInterval(refresh, 60000);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, [busy, key, month, monitoring]);

  function switchView(next: boolean, date: string) {
    setParams({ view: next ? 'checks' : 'runs', month: date });
    setSelected(undefined); setNotice(''); setError('');
  }
  async function execute() {
    if (lock.current || !data?.canExecute) return;
    const token = currentAccessToken();
    lock.current = true; setBusy(true); setNotice(''); setError('');
    try {
      if (checks) {
        const id = await apiRequest<string>(root + 'finance-checks', { method: 'POST' });
        switchView(true,current); setSelected(id); setNotice('已生成新的核对报告。');
      } else {
        const estimate = await apiRequest<Estimate>(root + 'settlement-runs/preview?month=' + month, { cache: 'no-store' });
        const last = runs[0];
        const previous = last ? '上次批次 ' + labels[last.status] + '，新增 ' + last.generatedCount + ' 家，待处理 ' + last.failedCount + ' 家。' : '本期暂无批次。';
        if (token !== currentAccessToken() || !window.confirm(month + ' · ' + previous + '\n本次共 ' + estimate.total +
          ' 家，预计新增 ' + estimate.expected + ' 家，跳过 ' + estimate.skipped + ' 家，受阻 ' + estimate.blocked +
          ' 家。执行时将重新核对，已有和作废账单不会重开。本次不会汇款。确认补出账？')) return;
        const value = await apiRequest<Run>(root + 'settlement-runs?month=' + month, { method: 'POST' });
        setSelected(value.id);
        setNotice(value.message + ' · 新增 ' + value.generatedCount + ' 家，跳过 ' + value.skippedCount + ' 家，待处理 ' + value.failedCount + ' 家。');
      }
      setVersion(v => v+1);
      window.dispatchEvent(new Event(notificationReadUpdated));
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); lock.current = false; }
  }

  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="出账与核对" onLogout={() => { signOut(); window.location.assign('/admin/login'); }} />
    <main className="admin-content admin-checks">
      <AdminWorkspaceTabs group="saas" />
      <header className="admin-heading"><div><h1>出账与核对</h1>
        <p>月结按北京时间上月 26 日至当月 25 日计算。出账后仍需财务复核和经理审批。</p></div>
        <Link to={'/admin/saas-settlements?month=' + month}>月结对账 ›</Link>
      </header>
      {data?.monitor && <TaskMonitor value={data.monitor} />}
      <section className="checks-body">
        <nav aria-label="核对类型">
          <button disabled={busy} aria-pressed={!checks} onClick={() => switchView(false,latest)}>月结执行记录</button>
          <button disabled={busy} aria-pressed={checks} onClick={() => switchView(true,current)}>财务核对报告</button>
        </nav>
        <div className="checks-tools">
          <label>{checks ? '报告月份' : '结算月份'}<input type="month" value={month} min="2000-01" max={current} disabled={busy}
            onChange={e => { if (e.target.value && e.target.validity.valid) switchView(checks,e.target.value); }} /></label>
          <button disabled={busy} onClick={() => { setSelected(undefined); setVersion(v => v+1); setError(''); setNotice(''); }}>刷新</button>
          {data?.canExecute && (checks || month === latest) && <button className="checks-primary" disabled={busy || (!checks && runs[0]?.status === 'RUNNING' && !data.monitor?.stalled)}
            onClick={() => void execute()}>{busy ? '正在执行…' : checks ? '立即核对' : '检查并补出账'}</button>}
        </div>
        <p>{checks ? '按报告生成月份查询。每次核对全部历史账务，差额按实际减应有计算，合计取各项绝对值。缺回单不增加差额。'
          : '仅最近已关账的月份支持批量补出账。已作废账单需逐户核实。点击执行记录查看代理明细。'}</p>
        {notice && <p role="status">{notice}</p>}
        {(error || response?.error) && <p role="alert">{error || response?.error}</p>}
        {!response && <p role="status">正在读取记录…</p>}
        {data && !report && !run && <p>{checks ? '该月尚无核对报告。' : '该账期尚无批次记录，请核对月结账单。'}</p>}
        {run && <div className="checks-scroll checks-history"><table><thead><tr>
          <th>执行时间</th><th>来源</th><th>代理总数</th><th>新出账</th><th>无需出账</th><th>待处理</th><th>状态</th>
        </tr></thead><tbody>{runs.map(r => <tr key={r.id} aria-selected={r.id === run.id}>
          <td><button onClick={() => setSelected(r.id)}>{time(r.startedAt)}</button></td><td>{r.automatic ? '自动' : '人工'}</td>
          <td>{r.totalResellers}</td><td>{r.generatedCount}</td><td>{r.skippedCount}</td><td>{r.failedCount}</td><td>{labels[r.status]}</td>
        </tr>)}</tbody></table></div>}
        {report && <div className="checks-scroll checks-history"><table><thead><tr>
          <th>报告时间</th><th>来源</th><th>待核对条数</th><th>绝对差额合计</th>
        </tr></thead><tbody>{reports.map(r => <tr key={r.id} aria-selected={r.id === report.id}>
          <td><button onClick={() => setSelected(r.id)}>{time(r.checkedAt)}</button></td>
          <td>{labels[r.source]}</td><td>{r.issueCount}</td><td className="num">{money(r.differenceCents)}</td>
        </tr>)}</tbody></table></div>}
        {(run || report) && <Detail key={run?.id || report?.id} run={run} report={report} month={month} />}
      </section>
    </main>
  </div></div>;
}
