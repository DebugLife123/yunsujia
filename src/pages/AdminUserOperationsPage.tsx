import { useLocation, useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminAccountsPage from './AdminAccountsPage';
import AdminCreditsPage from './AdminCreditsPage';
import { useAppStore } from '../stores/appStore';
import './AdminUserOperationsPage.css';

type View = 'accounts' | 'credits';

function readView(search: string): View {
  return new URLSearchParams(search).get('view') === 'credits' ? 'credits' : 'accounts';
}

export default function AdminUserOperationsPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const view = readView(location.search);
  const logout = () => { signOut(); navigate('/admin/login', { replace: true }); };
  const selectView = (next: View) => navigate(next === 'credits' ? '/admin/accounts?view=credits' : '/admin/accounts');

  return <div className="admin-page admin-user-operations"><AdminSidebar /><div className="admin-stage"><AdminTopbar title="用户运营" onLogout={logout} /><main className="admin-content admin-user-operations-content">
    <div className="admin-heading"><div><span className="admin-kicker">USERS / OPERATIONS</span><h1>用户运营</h1></div></div>
    <nav className="admin-operation-tabs" aria-label="用户运营模块">
      <button type="button" className={view === 'accounts' ? 'active' : ''} aria-pressed={view === 'accounts'} onClick={() => selectView('accounts')}>账号列表<span>个人用户与企业账号</span></button>
      <button type="button" className={view === 'credits' ? 'active' : ''} aria-pressed={view === 'credits'} onClick={() => selectView('credits')}>积分用量<span>余额、发放与使用记录</span></button>
    </nav>
    <div className="admin-operation-panel">{view === 'credits' ? <AdminCreditsPage embedded /> : <AdminAccountsPage embedded />}</div>
  </main></div></div>;
}
