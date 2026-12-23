import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/authSession';
import { useAppStore } from '../stores/appStore';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import './AdminPage.css';
import './AdminResellersPage.css';
import './AdminSubscriptionOrdersPage.css';

type OrderStatus = 'PENDING' | 'PAID' | 'CANCELLED';
interface Order { id: string; orderNo: string; companyId: string; companyName: string; planCode: string; planName: string; amountCents: number; status: OrderStatus; paymentChannel: string; createdAt: string; paidAt: string | null; }
interface Subscription { planCode: string; planName: string; monthlyPriceCents: number; status: string; startedAt: string; expiresAt: string; generationQuota: number; materialLimit: number; caseLimit: number; generationUsed: number; materialCount: number; caseCount: number; }
interface OrderDetail { order: Order; subscription: Subscription | null; companyOrders: Order[]; }

const statusLabels: Record<OrderStatus, string> = { PENDING: '待确认', PAID: '已支付', CANCELLED: '已取消' };
function dateLabel(value: string | null) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—'; }

export default function AdminSubscriptionOrdersPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmingOrder, setConfirmingOrder] = useState<Order | null>(null);
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ query: '', status: 'ALL' });
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  async function load(nextFilters = filters) {
    setLoading(true);
    const params = new URLSearchParams();
    if (nextFilters.query) params.set('query', nextFilters.query);
    if (nextFilters.status !== 'ALL') params.set('status', nextFilters.status);
    try { setOrders(await apiRequest<Order[]>(`/api/v1/admin/subscription/orders${params.toString() ? `?${params.toString()}` : ''}`)); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : '订阅订单加载失败。'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void Promise.resolve().then(() => load(filters)); }, []);

  async function submitFilters(event: FormEvent) {
    event.preventDefault();
    const next = { query: query.trim(), status: filters.status };
    setFilters(next);
    await load(next);
  }

  async function resetFilters() {
    const next = { query: '', status: 'ALL' };
    setQuery(''); setFilters(next); await load(next);
  }

  async function openDetail(order: Order) {
    setDetailOrder(order); setDetail(null); setDetailLoading(true); setError('');
    try { setDetail(await apiRequest<OrderDetail>(`/api/v1/admin/subscription/orders/${order.id}`)); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : '订单详情加载失败。'); }
    finally { setDetailLoading(false); }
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

  async function confirmSelectedOrder() {
    const order = confirmingOrder;
    if (!order) return;
    setBusyId(order.id); setError(''); setNotice('');
    try {
      await apiRequest(`/api/v1/admin/subscription/orders/${order.id}/sandbox-confirm`, { method: 'POST' });
      setConfirmingOrder(null);
      setNotice(`${order.orderNo} 已在沙箱环境确认，企业订阅已激活。`);
      await load(filters);
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : '沙箱确认失败。'); }
    finally { setBusyId(''); }
  }

  function logout() { signOut(); navigate('/admin/login', { replace: true }); }

  return <div className="admin-page admin-resellers-page"><AdminSidebar />
    <div className="admin-stage"><AdminTopbar title="订阅订单" onLogout={logout} />
      <main className="admin-reseller-content"><div className="admin-heading"><div><span className="admin-kicker">SUBSCRIPTION ORDERS</span><h1>订阅订单</h1></div><button className="admin-refresh" type="button" onClick={() => { setError(''); void load(filters); }} disabled={loading}>{loading ? '同步中…' : '刷新'}</button></div><AdminWorkspaceTabs group="saas" />
        {error && <div className="admin-error" role="alert">{error}</div>}{notice && <div className="admin-reseller-notice" role="status">{notice}</div>}
        <section className="admin-reseller-list admin-orders-panel"><header><div><span className="admin-kicker">ALL SUBSCRIPTION ORDERS</span><h2>全部订单</h2></div><span>{orders.length} 笔订单 · {orders.filter((order) => order.status === 'PENDING').length} 笔待确认</span></header>
          <form className="admin-orders-toolbar" onSubmit={(event) => void submitFilters(event)}><label><span>搜索订单</span><input type="search" maxLength={120} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="订单号、企业名称或套餐名称" /></label><label><span>订单状态</span><select value={filters.status} onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}><option value="ALL">全部状态</option><option value="PENDING">待确认</option><option value="PAID">已支付</option><option value="CANCELLED">已取消</option></select></label><button type="submit" className="admin-orders-primary" disabled={loading}>查询</button><button type="button" className="admin-orders-secondary" onClick={() => void resetFilters()} disabled={loading}>重置</button></form>
          {loading ? <div className="admin-empty">正在加载订单…</div> : !orders.length ? <div className="admin-empty">目前没有符合条件的订单</div> : <div className="admin-order-rows">{orders.map((order) => <article key={order.id}><div><strong>{order.companyName}</strong><small>{order.orderNo} · {order.planName}（{order.planCode}）</small></div><b>¥{(order.amountCents / 100).toFixed(2)}</b><time>{new Date(order.createdAt).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })}</time><span className={`admin-order-status ${order.status.toLowerCase()}`}>{statusLabels[order.status]}</span><div className="admin-order-actions"><button type="button" className="admin-order-detail-button" onClick={() => void openDetail(order)}>详情</button>{order.status === 'PENDING' ? <button type="button" disabled={Boolean(busyId)} onClick={() => setConfirmingOrder(order)}>沙箱确认</button> : <span className="admin-order-no-action">—</span>}</div></article>)}</div>}
        </section></main>
      {confirmingOrder && <div className="admin-order-confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busyId) setConfirmingOrder(null); }}>
        <section className="admin-order-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-order-confirm-title" aria-describedby="admin-order-confirm-description">
          <span className="admin-kicker">SANDBOX SETTLEMENT</span>
          <h2 id="admin-order-confirm-title">确认开通企业订阅？</h2>
          <p id="admin-order-confirm-description">确认后将把此订单标记为沙箱已支付，并立即激活企业订阅。此操作不会产生真实扣款。</p>
          <dl><div><dt>企业</dt><dd>{confirmingOrder.companyName}</dd></div><div><dt>订阅套餐</dt><dd>{confirmingOrder.planName}（{confirmingOrder.planCode}）</dd></div><div><dt>订单金额</dt><dd>¥{(confirmingOrder.amountCents / 100).toFixed(2)}</dd></div><div><dt>订单号</dt><dd>{confirmingOrder.orderNo}</dd></div></dl>
          <div className="admin-order-confirm-actions"><button type="button" disabled={Boolean(busyId)} onClick={() => setConfirmingOrder(null)}>取消</button><button ref={confirmButtonRef} className="primary" type="button" disabled={Boolean(busyId)} onClick={() => void confirmSelectedOrder()}>{busyId ? '确认中…' : '确认并开通'}</button></div>
        </section>
      </div>}
      {detailOrder && <div className="admin-order-detail-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetailOrder(null); }}><section className="admin-order-detail-dialog" role="dialog" aria-modal="true" aria-labelledby="admin-order-detail-title"><header><div><span className="admin-kicker">ORDER DETAIL</span><h2 id="admin-order-detail-title">订阅订单详情</h2><p>{detailOrder.companyName} · {detailOrder.orderNo}</p></div><button type="button" aria-label="关闭订单详情" onClick={() => setDetailOrder(null)}>×</button></header>{detailLoading ? <div className="admin-empty">正在读取订单详情…</div> : detail && <><dl className="admin-order-detail-grid"><div><dt>企业</dt><dd>{detail.order.companyName}</dd></div><div><dt>订单状态</dt><dd><span className={`admin-order-status ${detail.order.status.toLowerCase()}`}>{statusLabels[detail.order.status]}</span></dd></div><div><dt>套餐</dt><dd>{detail.order.planName}（{detail.order.planCode}）</dd></div><div><dt>订单金额</dt><dd className="admin-order-detail-price">¥{(detail.order.amountCents / 100).toFixed(2)}</dd></div><div><dt>支付渠道</dt><dd>{detail.order.paymentChannel === 'SANDBOX' ? '沙箱支付' : detail.order.paymentChannel}</dd></div><div><dt>创建时间</dt><dd>{dateLabel(detail.order.createdAt)}</dd></div><div><dt>支付时间</dt><dd>{dateLabel(detail.order.paidAt)}</dd></div><div><dt>订单号</dt><dd>{detail.order.orderNo}</dd></div></dl><section className="admin-order-subscription-section"><h3>当前订阅</h3>{detail.subscription ? <dl className="admin-order-detail-grid"><div><dt>当前套餐</dt><dd>{detail.subscription.planName}（{detail.subscription.planCode}）</dd></div><div><dt>订阅状态</dt><dd>{detail.subscription.status}</dd></div><div><dt>有效期</dt><dd>{dateLabel(detail.subscription.startedAt)} 至 {dateLabel(detail.subscription.expiresAt)}</dd></div><div><dt>资源使用</dt><dd>生图 {detail.subscription.generationUsed} 次 · 材料 {detail.subscription.materialCount} 条 · 案例 {detail.subscription.caseCount} 个</dd></div></dl> : <p className="admin-order-detail-empty">该企业尚未建立订阅记录。</p>}</section><section className="admin-order-history"><h3>企业订阅订单历史</h3>{detail.companyOrders.length ? <div>{detail.companyOrders.map((item) => <button type="button" key={item.id} onClick={() => { if (item.id !== detail.order.id) void openDetail(item); }}><span><strong>{item.planName}</strong><small>{item.orderNo} · {dateLabel(item.createdAt)}</small></span><span className={`admin-order-status ${item.status.toLowerCase()}`}>{statusLabels[item.status]}</span><b>¥{(item.amountCents / 100).toFixed(2)}</b></button>)}</div> : <p className="admin-order-detail-empty">暂无其他订单。</p>}</section></>}</section></div>}
    </div></div>;
}
