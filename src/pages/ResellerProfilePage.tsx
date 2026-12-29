import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/authSession';
import { useAppStore } from '../stores/appStore';
import './ResellerPage.css';

export default function ResellerProfilePage() {
  const navigate = useNavigate();
  const session = useAppStore((state) => state.authSession);
  const signOut = useAppStore((state) => state.signOut);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    setPending(true);
    try {
      await apiRequest<void>('/api/v1/auth/me/password', {
        method: 'PATCH',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setNotice('密码已更新');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '密码修改失败，请重试。');
    } finally {
      setPending(false);
    }
  }

  return <div className="reseller-content">
    <section className="reseller-panel">
      <div className="reseller-panel-header"><h2>账号安全</h2></div>
      <div className="reseller-panel-body">
        <dl className="reseller-kv">
          <div><dt>姓名</dt><dd>{session?.user.displayName || '代理账号'}</dd></div>
          <div><dt>登录邮箱</dt><dd>{session?.user.email || '—'}</dd></div>
          <div><dt>账号角色</dt><dd>代理商</dd></div>
        </dl>
        <form className="reseller-form" onSubmit={submit}>
          <label>当前密码<input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required disabled={pending} /></label>
          <label>新密码<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={8} maxLength={128} autoComplete="new-password" required disabled={pending} /></label>
          {error && <p role="alert" className="reseller-follow-up-error">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <div className="reseller-form-actions">
            <button className="reseller-button reseller-button-primary" type="submit" disabled={pending}>{pending ? '正在保存…' : '修改密码'}</button>
            <button className="reseller-button" type="button" onClick={() => { signOut(); navigate('/reseller/login', { replace: true }); }}>退出登录</button>
          </div>
        </form>
      </div>
    </section>
  </div>;
}
