import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAppStore } from '../stores/appStore';
import { apiRequest } from '../services/authSession';
import { useAdminNotificationCount } from '../hooks/useAdminNotificationCount';
import type { ResellerLevel } from '../services/saasRevenue';
import './ResellerPortalLayout.css';

const navigation = [
  { label: '工作台', to: '/reseller', view: null, icon: 'M3 10.5 12 3l9 7.5M5.5 9.5V21h13V9.5M9.5 21v-6h5v6' },
  { label: '名下企业', to: '/reseller?view=companies', view: 'companies', icon: 'M4 20V8h16v12M2 20h20M7 8V5h10v3M8 12h2M14 12h2M8 16h2M14 16h2' },
  { label: '订阅跟进', to: '/reseller?view=subscriptions', view: 'subscriptions', icon: 'M4 5h16M4 12h16M4 19h16M8 5v.01M8 12v.01M8 19v.01' },
];
const revenueNavigation = [
  { label: '分益明细', view: 'entries', icon: 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5' },
  { label: '结算汇总', view: 'settlements', icon: 'M3 7h18v12H3zM3 11h18M7 15h3M6 7V5h12v2' },
  { label: '业绩报表', view: 'performance', icon: 'M4 4v16h16M8 16v-4m4 4V9m4 7V6' },
];

function PortalIcon({ path }: { path: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>;
}

export default function ResellerPortalLayout() {
  const authSession = useAppStore((state) => state.authSession);
  const signOut = useAppStore((state) => state.signOut);
  const navigate = useNavigate();
  const location = useLocation();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [level, setLevel] = useState<ResellerLevel | null>(null);
  const notificationCount = useAdminNotificationCount();
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<ResellerLevel>('/api/v1/reseller/level', { signal: controller.signal, cache: 'no-store' })
      .then((value) => { if (!controller.signal.aborted) setLevel(value); })
      .catch(() => { if (!controller.signal.aborted) setLevel(null); });
    return () => controller.abort();
  }, [authSession?.user.id, location.pathname]);
  const city = level === 'CITY' || level === 'PROVINCE_WITH_CITY';
  const province = level === 'PROVINCE' || level === 'PROVINCE_WITH_CITY';
  const currentView = new URLSearchParams(location.search).get('view');
  const revenueView = currentView === 'settlements' || currentView === 'performance' ? currentView : 'entries';
  const isRevenue = location.pathname === '/reseller/revenue';
  const accountName = authSession?.user.displayName?.trim() || '代理账号';
  const avatarLetter = Array.from(accountName)[0] || '代';
  const pageTitle = location.pathname.endsWith('/profile')
    ? '账号安全'
    : location.pathname === '/reseller/city-management' ? (province ? '市代管理' : '经营提醒')
    : location.pathname === '/reseller/exit' ? '退出交接'
    : location.pathname === '/reseller/contracts' ? '我的合同'
    : location.pathname === '/reseller/leads' ? '客户线索'
    : location.pathname === '/reseller/city-recommendations'
      ? '市级代理推荐'
      : isRevenue
      ? revenueNavigation.find((item) => item.view === revenueView)?.label
      : location.pathname === '/reseller/notifications'
      ? '消息中心'
      : new URLSearchParams(location.search).has('company')
      ? '企业详情'
      : navigation.find((item) => item.view === currentView)?.label || '工作台';

  useEffect(() => {
    if (!confirmSignOut) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConfirmSignOut(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmSignOut]);

  function finishSignOut() {
    setConfirmSignOut(false);
    signOut();
    navigate('/reseller/login', { replace: true });
  }

  return (
    <div className="reseller-portal">
      <aside className="reseller-portal-sidebar">
        <Link className="reseller-portal-brand" to="/reseller" aria-label="简艺装代理商工作台首页">
          <span className="reseller-portal-mark" aria-hidden="true"><i /><i /><i /></span>
          <span><strong>简艺装</strong><small>SAAS 代理商</small></span>
        </Link>

        <div className="reseller-portal-caption">业务管理</div>
        <nav className="reseller-portal-nav" aria-label="代理商工作台">
          {navigation.filter((item) => !item.view || city).map((item) => {
            const active = location.pathname === '/reseller' && (item.view ? currentView === item.view : !currentView);
            return <Link key={item.to} to={item.to} className={active ? 'is-active' : undefined} aria-current={active ? 'page' : undefined}>
              <PortalIcon path={item.icon} /><span>{item.label}</span>
            </Link>;
          })}
          {(province || city) && <NavLink to="/reseller/city-management" className={({ isActive }) => isActive ? 'is-active' : undefined}>
            <PortalIcon path="M3 21V5h8v16M11 10h10v11H3M6 9h2M6 14h2M15 14h2M15 18h2" /><span>{province ? '市代管理' : '经营提醒'}</span>
          </NavLink>}
          <NavLink to="/reseller/leads" className={({ isActive }) => isActive ? 'is-active' : undefined}>
            <PortalIcon path="M4 3h16v18H4zM8 8h8M8 12h5M8 16h3" /><span>客户线索</span>
          </NavLink>
          <NavLink to="/reseller/contracts" className={({ isActive }) => isActive ? 'is-active' : undefined}>
            <PortalIcon path="M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h5" /><span>我的合同</span>
          </NavLink>
          <NavLink to="/reseller/exit" className={({ isActive }) => isActive ? 'is-active' : undefined}>
            <PortalIcon path="M14 4H4v16h10M9 12h12m-5-5 5 5-5 5" /><span>退出交接</span>
          </NavLink>
          <NavLink to="/reseller/notifications" className={({ isActive }) => isActive ? 'is-active' : undefined}>
            <PortalIcon path="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" />
            <span>消息中心</span>{notificationCount > 0 && <b className="reseller-notification-badge" aria-label={'未读消息 ' + notificationCount}>{notificationCount > 99 ? '99+' : notificationCount}</b>}
          </NavLink>
          {province && <NavLink to="/reseller/city-recommendations" className={({ isActive }) => isActive ? 'is-active' : undefined}>
            <PortalIcon path="M12 4v16M4 12h16" /><span>市代推荐</span>
          </NavLink>}
          {revenueNavigation.map((item) => {
            const active = isRevenue && item.view === revenueView;
            return <Link key={item.view} to={'/reseller/revenue?view=' + item.view}
              className={active ? 'is-active' : undefined} aria-current={active ? 'page' : undefined}>
              <PortalIcon path={item.icon} /><span>{item.label}</span>
            </Link>;
          })}
        </nav>

        <div className="reseller-portal-sidebar-bottom">
          <NavLink className={({ isActive }) => isActive ? 'reseller-portal-profile is-active' : 'reseller-portal-profile'} to="/reseller/profile">
            <span className="reseller-portal-avatar" aria-hidden="true">{avatarLetter}</span>
            <span className="reseller-portal-account"><strong>{accountName}</strong><small>代理账号</small></span>
            <PortalIcon path="M9 18l6-6-6-6" />
          </NavLink>
          <button className="reseller-portal-signout" type="button" onClick={() => setConfirmSignOut(true)}>
            <PortalIcon path="M10 17l5-5-5-5M15 12H3M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
            <span>退出代理账号</span>
          </button>
        </div>
      </aside>

      <div className="reseller-portal-main">
        <header className="reseller-portal-header">
          <div className="reseller-portal-breadcrumb"><span>代理商工作台</span><i aria-hidden="true">/</i><strong>{pageTitle}</strong></div>
          <div className="reseller-portal-header-actions">
            <Link className="reseller-portal-header-account" to="/reseller/profile">
              <span className="reseller-portal-status" aria-hidden="true" />
              <span>{accountName}</span>
            </Link>
            <button className="reseller-portal-header-signout" type="button" onClick={() => setConfirmSignOut(true)} aria-label="退出代理账号">
              <PortalIcon path="M10 17l5-5-5-5M15 12H3M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" />
            </button>
          </div>
        </header>
        <main className="reseller-portal-content"><Outlet /></main>
      </div>

      {confirmSignOut && <div className="reseller-portal-dialog-backdrop" onClick={(event) => { if (event.target === event.currentTarget) setConfirmSignOut(false); }}>
        <section className="reseller-portal-dialog" role="dialog" aria-modal="true" aria-labelledby="reseller-signout-title">
          <span className="reseller-portal-dialog-icon" aria-hidden="true"><PortalIcon path="M10 17l5-5-5-5M15 12H3M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></span>
          <h2 id="reseller-signout-title">退出代理工作台</h2>
          <p>退出后需要重新登录才能查看企业和订阅信息。</p>
          <div><button type="button" onClick={() => setConfirmSignOut(false)}>继续使用</button><button type="button" onClick={finishSignOut}>退出登录</button></div>
        </section>
      </div>}
    </div>
  );
}
