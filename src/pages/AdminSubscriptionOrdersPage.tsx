import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../services/authSession';
import { subscriptionOrderStatusLabel, type CompanySubscription, type SubscriptionOrder, type SubscriptionOrderStatus } from '../services/subscription';
import { useAppStore } from '../stores/appStore';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import AdminSubscriptionRevenue from './AdminSubscriptionRevenue';
import './AdminPage.css';
import './AdminResellersPage.css';
import './AdminSubscriptionOrdersPage.css';

interface Order extends SubscriptionOrder {
  companyId: string;
  companyName: string;
  confirmable: boolean;
  resellerCode?: string | null;
  companyConfirmation?: string | null;
}
interface OrderDetail { order: Order; subscription: CompanySubscription | null; companyOrders: Order[]; }

const statusFilters: Record<SubscriptionOrderStatus, string> = {
  PENDING: '待处理', ACTIVATED: '已开通', REJECTED: '未通过', PAID: '已支付', CANCELLED: '已取消或撤回',
};
function dateLabel(value: string | null) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'; }

export default function AdminSubscriptionOrdersPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [listError, setListError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmingOrder, setConfirmingOrder] = useState<Order | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [params] = useSearchParams();
  const [query, setQuery] = useState(() => params.get('query')?.trim() || '');
  const [filters, setFilters] = useState({ query, status: 'ALL' });
  const [filterStatus, setFilterStatus] = useState('ALL');
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const detailRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (filters.query) params.set('query', filters.query);
    if (filters.status !== 'ALL') params.set('status', filters.status);
    const path = '/api/v1/admin/subscription/orders' + (params.size ? '?' + params : '');
    void apiRequest<Order[]>(path, { signal: controller.signal }).then((records) => {
      if (!controller.signal.aborted) setOrders(records);
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setListError(reason instanceof Error ? reason.message : '订阅订单加载失败。');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [filters]);

  useEffect(() => () => detailRequest.current?.abort(), []);

  function loadOrders(next = filters) {
    setLoading(true);
    setListError('');
    setFilters({ ...next });
  }

  function submitFilters(event: FormEvent) {
    event.preventDefault();
    loadOrders({ query: query.trim(), status: filterStatus });
  }

  function resetFilters() {
    setQuery('');
    setFilterStatus('ALL');
    loadOrders({ query: '', status: 'ALL' });
  }

  async function openDetail(order: Order) {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    setDetailOrder(order);
    setDetail(null);
    setDetailLoading(true);
    setDetailError('');
    try {
      const record = await apiRequest<OrderDetail>('/api/v1/admin/subscription/orders/' + order.id, { signal: controller.signal });
      if (!controller.signal.aborted) setDetail(record);
    } catch (reason) {
      if (!controller.signal.aborted) setDetailError(reason instanceof Error ? reason.message : '订单详情加载失败。');
    } finally {
      if (!controller.signal.aborted) setDetailLoading(false);
    }
  }

  function closeDetail() {
    detailRequest.current?.abort();
    setDetailOrder(null);
  }

  useEffect(() => {
    if (!confirmingOrder) return undefined;
    confirmButtonRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyId) setConfirmingOrder(null);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [confirmingOrder, busyId]);

  async function confirmSelectedOrder(approved: boolean) {
    const order = confirmingOrder;
    if (!order || busyId) return;
    const manual = order.paymentChannel === 'MANUAL';
    if (manual && !reviewNote.trim()) return;
    setBusyId(order.id); setConfirmError(''); setNotice('');
    try {
      const path = `/api/v1/admin/subscription/orders/${order.id}`;
      if (manual) {
        const record = await apiRequest<OrderDetail>(path + '/review', {
          method: 'POST',
          body: JSON.stringify({ approved, note: reviewNote.trim() }),
        });
        if (detailOrder?.id === order.id) setDetail(record);
      } else {
        await apiRequest(path + '/sandbox-confirm', { method: 'POST' });
      }
      setConfirmingOrder(null);
      setNotice(`${order.orderNo} ${manual ? (approved ? '已审核通过，企业订阅已生效。' : '已驳回，企业端可查看审核意见。') : '已在沙箱环境确认。'}`);
      loadOrders();
    } catch (requestError) { setConfirmError(requestError instanceof Error ? requestError.message : '处理失败，请重试。'); }
    finally { setBusyId(''); }
  }

  function logout() { signOut(); navigate('/admin/login', { replace: true }); }

  return <div className="admin-page admin-resellers-page"><AdminSidebar />
    <div className="admin-stage"><AdminTopbar title="订阅订单" onLogout={logout} />
      <main className="admin-reseller-content"><div className="admin-heading"><div><span className="admin-kicker">SUBSCRIPTION ORDERS</span><h1>订阅订单</h1></div><button className="admin-refresh" type="button" onClick={() => loadOrders()} disabled={loading}>{loading ? '同步中…' : '刷新'}</button></div><AdminWorkspaceTabs group="saas" />
        {notice && <div className="admin-reseller-notice" role="status">{notice}</div>}
        <section className="admin-reseller-list admin-orders-panel"><header><div><span className="admin-kicker">ALL SUBSCRIPTION ORDERS</span><h2>全部订单</h2></div><span>{!loading && !listError && <>{orders.length} 笔订单 · {orders.filter((order) => order.status === 'PENDING').length} 笔待确认</>}</span></header>
          <form className="admin-orders-toolbar" onSubmit={submitFilters}><label><span>搜索订单</span><input type="search" maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="订单号、企业、套餐或代理商" /></label><label><span>订单状态</span><select value={filterStatus} onChange={(event) => setFilterStatus(event.target.value)}><option value="ALL">全部状态</option>{Object.entries(statusFilters).map(([status, label]) => <option key={status} value={status}>{label}</option>)}</select></label><button type="submit" className="admin-orders-primary" disabled={loading}>查询</button><button type="button" className="admin-orders-secondary" onClick={resetFilters} disabled={loading}>重置</button></form>
          {loading ? <div className="admin-empty" role="status">正在加载订单…</div> : listError ? <div className="admin-empty admin-order-request-error"><p className="admin-error" role="alert">{listError}</p><button className="admin-orders-secondary" type="button" onClick={() => loadOrders()}>重试加载订单</button></div> : !orders.length ? <div className="admin-empty">目前没有符合条件的订单</div> : <div className="admin-order-rows">{orders.map((order) => <article key={order.id}><div><strong>{order.companyName}</strong><small>{order.orderNo} · {order.planName}（{order.planCode}）</small>{order.resellerName && <small>代理代办 · {order.resellerName}（{order.resellerCode}）</small>}</div><b>{order.paymentChannel === 'MANUAL' ? '平台审核' : `¥${(order.amountCents / 100).toFixed(2)}`}</b><time>{new Date(order.createdAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}</time><span className={`admin-order-status ${order.status.toLowerCase()}`}>{subscriptionOrderStatusLabel(order)}</span><div className="admin-order-actions"><button type="button" className="admin-order-detail-button" onClick={() => void openDetail(order)}>详情</button>{order.confirmable ? <button type="button" disabled={Boolean(busyId)} onClick={() => { setConfirmError(''); setReviewNote(''); setConfirmingOrder(order); }}>{order.paymentChannel === 'MANUAL' ? '审核申请' : '沙箱确认'}</button> : <span className="admin-order-no-action">—</span>}</div></article>)}</div>}
        </section></main>
      {confirmingOrder && <div className="admin-order-confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyId) setConfirmingOrder(null); }}>
        <section className="admin-order-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-order-confirm-title" aria-describedby="admin-order-confirm-description">
          <h2 id="admin-order-confirm-title">{confirmingOrder.resellerName ? '审核代理商代办续费' : confirmingOrder.paymentChannel === 'MANUAL' ? '审核订阅申请' : '确认沙箱订单'}</h2>
          <p id="admin-order-confirm-description">{confirmingOrder.paymentChannel === 'MANUAL' ? '审核通过后，套餐立即生效并增加 30 天有效期。企业可查看审核意见。' : '确认后将记录一笔模拟支付并激活企业订阅。'}</p>
          <dl>
            <div><dt>企业</dt><dd>{confirmingOrder.companyName}</dd></div>
            <div><dt>套餐</dt><dd>{confirmingOrder.planName}（{confirmingOrder.planCode}）</dd></div>
            <div><dt>编号</dt><dd>{confirmingOrder.orderNo}</dd></div>
            {confirmingOrder.resellerName && <>
              <div><dt>代办代理商</dt><dd>{confirmingOrder.resellerName}（{confirmingOrder.resellerCode}）</dd></div>
              <div><dt>企业确认说明</dt><dd className="admin-order-confirmation-copy">{confirmingOrder.companyConfirmation}</dd></div>
            </>}
          </dl>
          {confirmingOrder.paymentChannel === 'MANUAL' && <label className="admin-order-review-note">
            <span>审核意见（必填）</span>
            <textarea rows={3} maxLength={500} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} disabled={Boolean(busyId)} />
          </label>}
          {confirmError && <p className="admin-error" role="alert">{confirmError}</p>}
          <div className="admin-order-confirm-actions">
            <button ref={confirmButtonRef} type="button" disabled={Boolean(busyId)} onClick={() => setConfirmingOrder(null)}>返回</button>
            {confirmingOrder.paymentChannel === 'MANUAL' && <button type="button" disabled={Boolean(busyId) || !reviewNote.trim()} onClick={() => void confirmSelectedOrder(false)}>驳回申请</button>}
            <button className="primary" type="button" disabled={Boolean(busyId) || (confirmingOrder.paymentChannel === 'MANUAL' && !reviewNote.trim())} onClick={() => void confirmSelectedOrder(true)}>{busyId ? '处理中…' : confirmingOrder.resellerName ? '确认并续费' : '确认并开通'}</button>
          </div>
        </section>
      </div>}
      {detailOrder && <div className="admin-order-detail-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDetail(); }}><section className="admin-order-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-order-detail-title"><header><div><span className="admin-kicker">ORDER DETAIL</span><h2 id="admin-order-detail-title">订阅订单详情</h2><p>{detailOrder.companyName} · {detailOrder.orderNo}</p></div><button type="button" aria-label="关闭订单详情" onClick={closeDetail}>×</button></header>{detailLoading ? <div className="admin-empty" role="status">正在读取订单详情…</div> : detailError ? <div className="admin-empty admin-order-request-error"><p className="admin-error" role="alert">{detailError}</p><button className="admin-orders-secondary" type="button" onClick={() => void openDetail(detailOrder)}>重试加载详情</button></div> : detail && <><dl className="admin-order-detail-grid"><div><dt>企业</dt><dd>{detail.order.companyName}</dd></div><div><dt>订单状态</dt><dd><span className={`admin-order-status ${detail.order.status.toLowerCase()}`}>{subscriptionOrderStatusLabel(detail.order)}</span></dd></div><div><dt>套餐</dt><dd>{detail.order.planName}（{detail.order.planCode}）</dd></div><div><dt>订单金额</dt><dd className="admin-order-detail-price">{detail.order.paymentChannel === 'MANUAL' ? '见实收记录' : `¥${(detail.order.amountCents / 100).toFixed(2)}`}</dd></div><div><dt>办理方式</dt><dd>{detail.order.paymentChannel === 'MANUAL' ? '平台审核' : detail.order.paymentChannel === 'SANDBOX' ? '沙箱支付' : detail.order.paymentChannel}</dd></div>{detail.order.resellerName && <><div><dt>代办代理商</dt><dd>{detail.order.resellerName}（{detail.order.resellerCode}）</dd></div><div><dt>企业确认说明</dt><dd className="admin-order-confirmation-copy">{detail.order.companyConfirmation}</dd></div></>}<div><dt>创建时间</dt><dd>{dateLabel(detail.order.createdAt)}</dd></div><div><dt>{detail.order.paymentChannel === 'MANUAL' ? '审核时间' : '支付时间'}</dt><dd>{dateLabel(detail.order.reviewedAt || detail.order.paidAt)}</dd></div>{detail.order.reviewNote && <div><dt>审核意见</dt><dd>{detail.order.reviewNote}</dd></div>}<div><dt>订单号</dt><dd>{detail.order.orderNo}</dd></div></dl>{detail.order.status === 'ACTIVATED' && detail.order.paymentChannel === 'MANUAL' && <AdminSubscriptionRevenue key={detail.order.id} orderId={detail.order.id} />}<section className="admin-order-subscription-section"><h3>当前订阅</h3>{detail.subscription ? <dl className="admin-order-detail-grid"><div><dt>当前套餐</dt><dd>{detail.subscription.planName}（{detail.subscription.planCode}）</dd></div><div><dt>订阅状态</dt><dd>{detail.subscription.status}</dd></div><div><dt>有效期</dt><dd>{dateLabel(detail.subscription.startedAt)} 至 {dateLabel(detail.subscription.expiresAt)}</dd></div><div><dt>资源使用</dt><dd>生图 {detail.subscription.generationUsed} 次 · 材料 {detail.subscription.materialCount} 条 · 案例 {detail.subscription.caseCount} 个</dd></div></dl> : <p className="admin-order-detail-empty">该企业尚未建立订阅记录。</p>}</section><section className="admin-order-history"><h3>企业订阅订单历史</h3>{detail.companyOrders.length ? <div>{detail.companyOrders.map((item) => <button type="button" key={item.id} onClick={() => { if (item.id !== detail.order.id) void openDetail(item); }}><span><strong>{item.planName}</strong><small>{item.orderNo} · {dateLabel(item.createdAt)}</small></span><span className={`admin-order-status ${item.status.toLowerCase()}`}>{subscriptionOrderStatusLabel(item)}</span><b>{item.paymentChannel === 'MANUAL' ? '平台审核' : `¥${(item.amountCents / 100).toFixed(2)}`}</b></button>)}</div> : <p className="admin-order-detail-empty">暂无其他订单。</p>}</section></>}</section></div>}
    </div></div>;
}
