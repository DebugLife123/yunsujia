import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import AuthPageLayout from '../components/AuthPageLayout';
import { apiRequest, type AuthSession } from '../services/authSession';
import { useAppStore } from '../stores/appStore';

export default function ResellerInitialPasswordPage() {
  const navigate = useNavigate();
  const session = useAppStore((state) => state.authSession);
  const setAuthSession = useAppStore((state) => state.setAuthSession);
  const signOut = useAppStore((state) => state.signOut);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  if (!session?.user.passwordChangeRequired) return <Navigate to="/reseller" replace />;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (password !== confirmation) {
      setError('两次输入的新密码不一致。');
      return;
    }
    setPending(true);
    setError('');
    try {
      const freshSession = await apiRequest<AuthSession>('/api/v1/auth/me/password/initial', { method: 'PATCH', body: JSON.stringify({ newPassword: password }) });
      setAuthSession(freshSession);
      navigate('/reseller', { replace: true });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '密码修改失败，请重试。');
    } finally {
      setPending(false);
    }
  }

  return <AuthPageLayout>
    <div className="auth-heading">
      <h2>设置代理登录密码</h2>
      <p>你已使用临时密码登录。请设置新密码后进入代理工作台。</p>
    </div>
    <form className="auth-form" onSubmit={submit}>
      <label>新密码<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={72} autoComplete="new-password" disabled={pending} required /></label>
      <label>确认新密码<input type="password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} minLength={8} maxLength={72} autoComplete="new-password" disabled={pending} required /></label>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button className="auth-submit" type="submit" disabled={pending}>{pending ? '正在保存…' : '保存并进入工作台'}</button>
    </form>
    <div className="auth-entry-links"><button className="auth-toggle" type="button" disabled={pending} onClick={() => {
      signOut();
      navigate('/reseller/login', { replace: true });
    }}>返回代理商登录</button></div>
  </AuthPageLayout>;
}
