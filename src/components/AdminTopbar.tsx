import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAdminNotificationCount } from '../hooks/useAdminNotificationCount';

interface AdminTopbarProps {
  title: string;
  onLogout: () => void;
  parent?: ReactNode;
}

function NotificationIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>;
}

export default function AdminTopbar({ title, onLogout, parent }: AdminTopbarProps) {
  const unreadCount = useAdminNotificationCount();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const query = String(form.get('query') || '').trim();
    if (query) navigate(`/admin/accounts?query=${encodeURIComponent(query)}`);
  };
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menuOpen]);
  return <header className="admin-topbar">
    <div className="admin-topbar-leading"><button className="admin-sidebar-toggle" type="button" aria-label="折叠或展开侧边栏" title="折叠或展开侧边栏" onClick={() => window.dispatchEvent(new Event('admin-sidebar-toggle'))}><MenuIcon /></button><div className="admin-breadcrumb">{parent ? <>{parent}<b>/</b></> : <><span>平台治理</span><b>/</b></>}<strong>{title}</strong></div></div>
    <div className="admin-topbar-actions"><form className="admin-global-search" onSubmit={submitSearch}><input name="query" type="search" aria-label="搜索用户、邮箱或企业名称" placeholder="搜索用户、邮箱或企业名称…" /><button type="submit" aria-label="搜索"><SearchIcon /></button></form><Link className="admin-icon-button admin-notification-button" to="/admin/notifications" title="通知中心" aria-label={unreadCount > 0 ? `通知中心，${unreadCount} 条未读通知` : '通知中心'}><NotificationIcon />{unreadCount > 0 && <span aria-hidden="true">{unreadCount > 99 ? '99+' : unreadCount}</span>}</Link><span className="admin-topbar-divider" aria-hidden="true" /><div className="admin-user-menu"><button className="admin-user-trigger" type="button" aria-expanded={menuOpen} aria-haspopup="menu" onClick={() => setMenuOpen((open) => !open)}><span className="admin-avatar" aria-hidden="true">管</span><span className="admin-role">管理员</span><span className={`admin-user-chevron${menuOpen ? ' is-open' : ''}`} aria-hidden="true">⌄</span></button>{menuOpen && <div className="admin-user-dropdown" role="menu"><Link role="menuitem" to="/admin/notifications" onClick={() => setMenuOpen(false)}>通知中心{unreadCount > 0 && <span>{unreadCount > 99 ? '99+' : unreadCount}</span>}</Link><button role="menuitem" type="button" onClick={() => { setMenuOpen(false); onLogout(); }}>退出登录</button></div>}</div></div>
  </header>;
}

function MenuIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>;
}

function SearchIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>;
}
