import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import { grantTestCredits, loadAdminCreditUsers, type AdminCreditUser } from '../services/credits';
import { confirmRechargeOrder, loadAdminRechargeOrders, rechargePaymentLabels, type CreditSummary, type RechargeOrder } from '../services/creditRecharge';
import { getAccount } from '../services/adminAccounts';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './AdminCreditsPage.css';

export default function AdminCreditsPage({ embedded = false, view = 'usage' }: { embedded?: boolean; view?: 'usage' | 'orders' }) {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [users, setUsers] = useState<AdminCreditUser[]>([]);
  const [query, setQuery] = useState('');
  const [activeUser, setActiveUser] = useState<AdminCreditUser | null>(null);
  const [entries, setEntries] = useState<CreditSummary['entries']>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [grantError, setGrantError] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [units, setUnits] = useState('1000');
  const [note, setNote] = useState('管理员发放测试积分');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [orders, setOrders] = useState<RechargeOrder[]>([]);
  const [paymentReference, setPaymentReference] = useState<Record<string, string>>({});
  const [orderBusy, setOrderBusy] = useState('');
  const [orderLoading, setOrderLoading] = useState(false);
  const [orderStatus, setOrderStatus] = useState<'ALL' | RechargeOrder['status']>('ALL');
  const activeUserId = activeUser?.userId;
  const load = async (search = query) => {
    setLoading(true); setError('');
    try { const result = await loadAdminCreditUsers(search); setUsers(result); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '用户积分读取失败。'); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (view === 'usage') void Promise.resolve().then(() => load('')); }, [view]);
  const refreshOrders = async () => {
    setOrderLoading(true); setError('');
    try { setOrders(await loadAdminRechargeOrders()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '充值订单读取失败。'); }
    finally { setOrderLoading(false); }
  };
  useEffect(() => { if (view === 'orders') void refreshOrders(); }, [view]);
  const confirmOrder = async (order: RechargeOrder) => {
    if (!window.confirm(`确认已核实 ${order.email} 的 ¥${(order.amountCents / 100).toFixed(2)} 收款，并发放 ${order.credits} 积分？`)) return;
    setOrderBusy(order.id); setError(''); setNotice('');
    try {
      const updated = await confirmRechargeOrder(order.id, paymentReference[order.id] || '');
      setOrders((current) => current.map((item) => item.id === order.id ? updated : item));
      setNotice(`订单 ${order.id} 已确认到账，${order.credits} 积分已入账。`);
      void load(query);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '订单确认失败。'); }
    finally { setOrderBusy(''); }
  };
  useEffect(() => {
    const dialog = dialogRef.current;
    if (activeUser && dialog && !dialog.open) dialog.showModal();
    else if (!activeUser && dialog?.open) dialog.close();
  }, [activeUser]);
  useEffect(() => {
    if (!activeUserId) return;
    let current = true;
    void getAccount(activeUserId)
      .then((detail) => { if (current) setEntries(detail.creditEntries); })
      .catch((reason: unknown) => { if (current) setDetailError(reason instanceof Error ? reason.message : '积分明细读取失败。'); })
      .finally(() => { if (current) setDetailLoading(false); });
    return () => { current = false; };
  }, [activeUserId]);
  const grant = async (event: FormEvent) => {
    event.preventDefault(); if (!activeUser) return;
    const amount = Number(units);
    if (!Number.isInteger(amount) || amount < 1) { setGrantError('请输入大于 0 的整数积分。'); return; }
    setBusy(true); setGrantError(''); setNotice('');
    try {
      const result = await grantTestCredits(activeUser.userId, amount, note);
      setNotice(`已向 ${activeUser.email} 发放 ${amount} 积分。`);
      setUsers((current) => current.map((item) => item.userId === activeUser.userId ? { ...item, balance: result.account.balance, updatedAt: result.account.updatedAt } : item));
      setActiveUser((current) => current ? { ...current, balance: result.account.balance, updatedAt: result.account.updatedAt } : null);
      setEntries(result.entries);
    }
    catch (reason) { setGrantError(reason instanceof Error ? reason.message : '测试积分发放失败。'); }
    finally { setBusy(false); }
  };
  const logout = () => { signOut(); navigate('/login', { replace: true }); };
  const closeDialog = () => { if (!busy) { setActiveUser(null); setGrantError(''); } };
  const openDetails = (user: AdminCreditUser) => { setDetailLoading(true); setDetailError(''); setGrantError(''); setEntries([]); setActiveUser(user); };
  const eventLabels: Record<string, string> = { ADMIN_GRANT: '管理员发放', SIGNUP_GRANT: '新用户初始积分', GENERATION_RESERVE: '效果图生成', GENERATION_REFUND: '生成失败退款', RECHARGE: '积分充值' };
  const dateLabel = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });
  const visibleOrders = orders.filter((order) => orderStatus === 'ALL' || order.status === orderStatus);

  return <div className={`admin-page${embedded ? ' admin-embedded' : ''}`}>{!embedded && <AdminSidebar />}<div className="admin-stage">{!embedded && <AdminTopbar title={view === 'orders' ? '充值订单' : '积分管理'} onLogout={logout} />}<main className="admin-content admin-credits-content">
    <div className="admin-heading"><div><span className="admin-kicker">CONSUMER / CREDITS</span><h1>{view === 'orders' ? '充值订单' : '用户积分管理'}</h1></div></div>
    {view === 'usage' && <>
    <form className="admin-credits-search" onSubmit={(event) => { event.preventDefault(); void load(); }}><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索用户邮箱或昵称" /><button type="submit" disabled={loading}>{loading ? '查询中' : '搜索'}</button></form>
    {error && <div className="admin-error" role="alert">{error}</div>}{notice && <div className="admin-credits-notice">{notice}</div>}
    <section className="admin-credits-layout"><div className="admin-credit-users" aria-busy={loading}>
      {loading ? <div className="admin-empty">正在读取用户…</div> : users.length === 0 ? <div className="admin-empty">没有匹配的个人用户。</div> : <div className="admin-credit-grid" role="list" aria-label="个人用户积分列表">{users.map((user) => <article className="admin-credit-card" role="listitem" key={user.userId}>
          <div className="admin-credit-card-identity"><strong>{user.displayName}</strong><small>{user.email}</small></div>
          <div className="admin-credit-card-balance"><span>积分余额</span><strong>{user.balance.toLocaleString('zh-CN')}</strong></div>
          <button type="button" className="admin-credit-select" onClick={() => openDetails(user)}>查看明细</button>
        </article>)}</div>}
    </div></section></>}
    {view === 'orders' && <>
    {error && <div className="admin-error" role="alert">{error}</div>}{notice && <div className="admin-credits-notice" role="status">{notice}</div>}
    <section className="admin-recharge-orders" aria-busy={orderLoading}>
      <header className="admin-recharge-head"><div><strong>订单记录</strong><span>共 {orders.length} 笔 · 待支付 {orders.filter((order) => order.status === 'PENDING_PAYMENT').length} 笔</span></div><button type="button" onClick={() => void refreshOrders()} disabled={orderLoading}>{orderLoading ? '刷新中…' : '刷新订单'}</button></header>
      <div className="admin-recharge-filters" role="group" aria-label="订单状态筛选">{([['ALL', '全部'], ['PENDING_PAYMENT', '待支付'], ['PAID', '已到账'], ['CANCELLED', '已取消']] as const).map(([value, label]) => <button key={value} type="button" className={orderStatus === value ? 'active' : ''} aria-pressed={orderStatus === value} onClick={() => setOrderStatus(value)}>{label}</button>)}</div>
      {orderLoading && !orders.length ? <p className="admin-recharge-empty">正在读取订单…</p> : !visibleOrders.length ? <p className="admin-recharge-empty">{error ? '订单读取失败，请重试。' : '当前筛选下暂无订单。'}</p> : <div className="admin-recharge-list">{visibleOrders.map((order) => <article key={order.id} className="admin-recharge-row">
        <div className="admin-recharge-main"><strong>{order.email}</strong><small>订单号 {order.id}</small><time>{dateLabel(order.createdAt)}</time></div>
        <div className="admin-recharge-value"><small>充值积分</small><strong>{order.credits.toLocaleString('zh-CN')}</strong></div>
        <div className="admin-recharge-value"><small>应付金额</small><strong>¥{(order.amountCents / 100).toFixed(2)}</strong></div>
        <span className={`admin-recharge-status is-${order.status.toLowerCase()}`}>{order.status === 'PAID' ? '已到账' : order.status === 'CANCELLED' ? '已取消' : '待支付'}</span>
        {order.paymentChannel ? <div className="admin-recharge-reference">
          <strong>{rechargePaymentLabels[order.paymentChannel]}</strong>
          <div>{order.paymentReference || (order.status === 'PENDING_PAYMENT' ? '等待支付平台确认' : '—')}</div>
        </div> : order.status === 'PENDING_PAYMENT' ? <div className="admin-recharge-actions"><input aria-label={`订单 ${order.id} 收款凭证编号`} placeholder="收款凭证编号" value={paymentReference[order.id] || ''} onChange={(event) => setPaymentReference((current) => ({ ...current, [order.id]: event.target.value }))} /><button type="button" disabled={orderBusy === order.id || (paymentReference[order.id] || '').trim().length < 6} onClick={() => void confirmOrder(order)}>{orderBusy === order.id ? '处理中…' : '核实到账并发放'}</button></div> : <div className="admin-recharge-reference">{order.paymentReference || '—'}</div>}
      </article>)}</div>}
    </section></>}
  </main></div>
    <dialog ref={dialogRef} className="admin-credit-dialog" aria-labelledby="admin-credit-dialog-title" onCancel={(event) => { event.preventDefault(); closeDialog(); }}>
      <header className="admin-credit-dialog-header"><div><span className="admin-kicker">CREDIT ACTIVITY</span><h2 id="admin-credit-dialog-title">积分明细</h2>{activeUser && <p>{activeUser.displayName} · {activeUser.email} · 当前余额 {activeUser.balance.toLocaleString('zh-CN')} 积分</p>}</div><button type="button" aria-label="关闭弹窗" disabled={busy} onClick={closeDialog}>×</button></header>
      <section className="admin-credit-history" aria-busy={detailLoading}>
        <div className="admin-credit-history-heading"><h3>积分流水</h3><span>最近 100 条</span></div>
        {detailError && <div className="admin-error" role="alert">{detailError}</div>}
        <div className="admin-credit-history-scroll"><table className="admin-credit-history-table"><thead><tr><th scope="col">发生时间</th><th scope="col">类型 / 说明</th><th scope="col">积分变化</th><th scope="col">变动后余额</th></tr></thead><tbody>
          {detailLoading ? <tr><td colSpan={4} className="admin-credit-history-empty">正在读取积分明细…</td></tr> : entries.length === 0 ? <tr><td colSpan={4} className="admin-credit-history-empty">暂无积分流水</td></tr> : entries.map((entry) => <tr key={entry.id}>
            <td>{dateLabel(entry.createdAt)}</td><td><strong>{eventLabels[entry.eventType] || entry.eventType}</strong><small>{entry.note || '—'}</small></td>
            <td className={entry.delta > 0 ? 'positive' : 'negative'}>{entry.delta > 0 ? '+' : ''}{entry.delta.toLocaleString('zh-CN')} 积分</td><td>{entry.balanceAfter.toLocaleString('zh-CN')} 积分</td>
          </tr>)}
        </tbody></table></div>
      </section>
      <form className="admin-credit-grant" onSubmit={(event) => void grant(event)}><div className="admin-credit-grant-heading"><div><span className="admin-kicker">MANUAL GRANT</span><h3>发放测试积分</h3></div></div>
        {grantError && <div className="admin-error" role="alert">{grantError}</div>}
        {activeUser && <div className="admin-credit-grant-fields"><label>发放数量<input type="number" min="1" step="1" value={units} onChange={(event) => setUnits(event.target.value)} /></label><label>流水说明<input value={note} maxLength={240} onChange={(event) => setNote(event.target.value)} /></label><button type="submit" disabled={busy}>{busy ? '发放中…' : '确认发放'}</button></div>}
      </form>
    </dialog>
  </div>;
}
