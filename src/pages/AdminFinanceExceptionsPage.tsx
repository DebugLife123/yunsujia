import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../services/authSession';
import { formatSaasAmount } from '../services/saasRevenue';
import { useAppStore } from '../stores/appStore';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import AdminSubscriptionRevenue from './AdminSubscriptionRevenue';
import { RevenueDialog } from './RechargeRevenuePanel';
import './AdminPage.css';
import './AdminFinanceExceptionsPage.css';

const labels = {
  ALL: '全部待办', UNALLOCATED_RECEIPTS: '未分账', MISSING_BANK_RECEIPTS: '缺少回单',
  PENDING_SUBSCRIPTIONS: '订阅订单', PAYMENT_TIMEOUTS: '支付超时', PENDING_WITHDRAWALS: '提现申请',
  OPEN_SETTLEMENT_BILLS: '未结账单', REGION_HISTORY: '已分账缺地区', HISTORY: '处理记录',
};
type Filter = keyof typeof labels;
const kinds: Record<string, string> = {
  UNRECEIPTED: '待登记实收', SAAS_RECEIPT_RECORD: '登记实收', PLAN: '套餐实收', PERSONAL: '个人充值', COMPANY: '企业充值', ORDER: '订阅订单', TIMEOUT: '支付超时',
  RECEIPT: '缺少回单', WITHDRAWAL: '提现申请', BILL: '未结账单', DISPUTE: '账单异议',
  SAAS_ORDER_ACTIVATE: '审核开通', SAAS_ORDER_REJECT: '驳回订阅', SAAS_REGISTERED_REGION_SET: '登记地区',
  SAAS_REVENUE_ALLOCATE: '套餐补分', CREDIT_REVENUE_ALLOCATE: '充值补分', SAAS_WITHDRAWAL_REJECT: '退回提现',
  SAAS_SETTLEMENT_BATCH_RETRY: '批量补出账', SAAS_FINANCE_CHECK: '手动财务核对',
  SAAS_SETTLEMENT_BILL_GENERATE: '生成账单', SAAS_SETTLEMENT_BILL_AUTO_GENERATE: '自动出账',
  SAAS_SETTLEMENT_BILL_VOID: '作废账单', SAAS_SETTLEMENT_BILL_REFRESH: '重算账单',
  SAAS_SETTLEMENT_RECEIPT_UPLOAD: '上传回单', SAAS_SETTLEMENT_FINANCE_REVIEW: '财务复核',
  SAAS_SETTLEMENT_MANAGER_CONFIRM: '经理审批', SAAS_SETTLEMENT_BANK_RECEIPT: '汇款核销',
  SAAS_CHANGE_REQUEST: '提交结算变更', SAAS_CHANGE_ACCEPTED: '通过结算变更', SAAS_CHANGE_REJECTED: '退回结算变更',
  SAAS_DISPUTE_ACCEPTED: '接受异议', SAAS_DISPUTE_REJECTED: '驳回异议',
};
interface Item {
  id: string; kind: string; number: string; name: string; day: string; amountCents: number | null;
  reason: string; reference: string | null; resellerId: string | null; month: string | null;
  actor: string | null; handledAt: string | null;
}
interface Result { items: Item[]; hasNext: boolean; canUploadReceipt: boolean }
const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', timeStyle: 'medium', hour12: false });

function PlanDialog({ item, close, posted }: { item: Item; close: () => void; posted: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="finance-exception-dialog" aria-labelledby="plan-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><div><span className="finance-exception-dialog-kicker">{item.number}</span>
      <h2 id="plan-title">套餐分账核对 · {item.name}</h2></div>
      <button className="close" type="button" aria-label="关闭分账核对" disabled={busy} onClick={close}>×</button>
    </header>
    <div className="finance-exception-dialog-body">
      <AdminSubscriptionRevenue orderId={item.id} onPosted={posted} onBusy={setBusy} />
    </div>
  </dialog>;
}

function Action({ item, open }: { item: Item; open: () => void }) {
  if (['PLAN', 'PERSONAL', 'COMPANY'].includes(item.kind)) return <button type="button" onClick={open}>核对分账</button>;
  if (['ORDER', 'TIMEOUT', 'UNRECEIPTED'].includes(item.kind)) {
    return <Link to={'/admin/subscription-orders?query=' + encodeURIComponent(item.number)}>查看订单</Link>;
  }
  if (item.resellerId && item.month) return <Link to={'/admin/saas-settlements?month=' + item.month}>打开账单</Link>;
  return null;
}

export default function AdminFinanceExceptionsPage() {
  const signOut = useAppStore(state => state.signOut);
  const [params, setParams] = useSearchParams();
  const requested = params.get('filter');
  const filter = requested && Object.hasOwn(labels, requested) ? requested as Filter : 'ALL';
  const history = filter === 'HISTORY';
  const requestedPage = Number(params.get('page'));
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const search = new URLSearchParams({ filter, page: String(page) });
  for (const key of ['q', 'from', 'to']) {
    const value = params.get(key);
    if (value) search.set(key, value);
  }
  const key = search.toString();
  const [revision, setRevision] = useState(0);
  const [response, setResponse] = useState<{ key: string; revision: number; data?: Result; error?: string }>();
  const current = response?.key === key && response.revision === revision ? response : undefined;
  const data = current?.data;
  const [selected, setSelected] = useState<Item>();
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Result>('/api/v1/admin/saas/finance-exceptions?' + key, { signal: controller.signal, cache: 'no-store' })
      .then(value => {
        if (!controller.signal.aborted) setResponse({ key, revision, data: value });
      }).catch((e: unknown) => {
        if (!controller.signal.aborted) setResponse({ key, revision, error: e instanceof Error ? e.message : '异常列表加载失败。' });
      });
    return () => controller.abort();
  }, [key, revision]);

  function navigate(next: URLSearchParams) {
    setNotice('');
    setParams(next);
    setRevision(value => value + 1);
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const next = new URLSearchParams({ filter });
    for (const name of ['q', 'from', 'to']) {
      const value = String(fields.get(name) || '').trim();
      if (value) next.set(name, value);
    }
    navigate(next);
  }
  function posted() {
    setNotice('分账已入账，可在「处理记录」中核对。');
    setSelected(undefined);
    if (page > 1 && data?.items.length === 1 && !data.hasNext) {
      search.set('page', String(page - 1));
      setParams(search, { replace: true });
    }
    setRevision(value => value + 1);
  }
  const close = () => { setSelected(undefined); setRevision(value => value + 1); };
  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="财务异常处理" onLogout={() => { signOut(); window.location.assign('/admin/login'); }} />
    <main className="admin-content admin-finance-exceptions">
      <AdminWorkspaceTabs group="saas" />
      <header className="admin-heading finance-exceptions-heading">
        <div><span className="admin-kicker">FINANCE EXCEPTIONS</span><h1>异常处理</h1>
          <p>核对实收分账、订阅、提现和汇款回单。总部线下汇款成功并登记后，才扣减代理余额。</p></div>
        <Link className="admin-refresh" to="/admin/saas-finance-checks?view=checks">查看核对报告</Link>
        <Link className="admin-refresh" to="/admin/saas-finance">返回财务总览</Link>
      </header>
      <nav className="finance-exception-filters" aria-label="异常类型">
        {(Object.keys(labels) as Filter[]).map(type => <button key={type} type="button" aria-pressed={filter === type}
          className={filter === type ? 'active' : ''} onClick={() => {
            search.set('filter', type); search.delete('page'); navigate(search);
          }}>{labels[type]}</button>)}
      </nav>
      <form key={key} className="finance-exception-search" onSubmit={apply}>
        <label>关键词<input name="q" defaultValue={search.get('q') || ''} maxLength={160} placeholder="订单号、企业、代理、流水号" /></label>
        <label>开始日期<input name="from" type="date" defaultValue={search.get('from') || ''} /></label>
        <label>结束日期<input name="to" type="date" defaultValue={search.get('to') || ''} /></label>
        <button type="submit">查询</button>
        <button type="reset" onClick={() => navigate(new URLSearchParams({ filter }))}>重置</button>
      </form>
      {filter === 'REGION_HISTORY' && <p>这里只列出原分账缺少省市的套餐订单，补录企业资料后仍保留记录。请核实当时的合同及流水，避免重复分账。</p>}
      {notice && <p className="finance-posted" role="status">{notice}</p>}
      {current?.error && <p className="admin-error" role="alert">{current.error}</p>}
      <section className="finance-exception-card" aria-label="财务异常明细" aria-busy={!current}>
        <header><strong>{!current ? '正在读取…' : data ? '第 ' + page + ' 页 · 本页 ' + data.items.length + ' 条' : '加载失败，请重新查询'}</strong>
          {data && <span>{data.canUploadReceipt ? '可在月结对账上传电子回单' : '电子回单由财务账号上传'}</span>}
        </header>
        {data && (data.items.length ? <div className="finance-exception-table-wrap" tabIndex={0}>
          <table className="finance-exception-table" data-history={history}><thead><tr>
            <th>{history ? '处理时间' : '日期'}</th><th>类型 / 编号</th><th>企业或代理</th>
            <th>{history ? '处理内容' : '待办原因'}</th><th>金额</th><th>{history ? '处理人' : '操作'}</th>
          </tr></thead><tbody>{data.items.map(item => <tr key={item.kind + item.id}>
            <td>{item.day}{item.handledAt && <small>{clock.format(new Date(item.handledAt))}</small>}</td>
            <td><strong>{kinds[item.kind] || item.kind}</strong><small>{item.number}</small></td>
            <td>{item.name}{item.month && <small>账期 {item.month}</small>}</td>
            <td>{item.reason || '—'}{item.reference && <small>流水 {item.reference}</small>}</td>
            <td className="finance-exception-amount">{item.amountCents == null ? '—' : formatSaasAmount(item.amountCents)}</td>
            <td>{history ? item.actor || '—' : <Action item={item} open={() => { setNotice(''); setSelected(item); }} />}</td>
          </tr>)}</tbody></table>
        </div> : <div className="finance-exception-empty"><strong>{history || filter === 'REGION_HISTORY' ? '没有符合条件的处理记录' : '当前没有符合条件的待办'}</strong>
          <span>可重置关键词和日期，查看其他记录。</span></div>)}
      </section>
      {(page > 1 || data?.hasNext) && <div className="finance-paging">
        {page > 1 && <button className="finance-exception-more" onClick={() => { search.set('page', String(page - 1)); navigate(search); }}>上一页</button>}
        {data?.hasNext && <button className="finance-exception-more" onClick={() => { search.set('page', String(page + 1)); navigate(search); }}>下一页</button>}
      </div>}
      {selected && (selected.kind === 'PLAN' ? <PlanDialog item={selected} close={close} posted={posted} />
        : <RevenueDialog id={selected.id} close={close} posted={posted} />)}
    </main>
  </div></div>;
}
