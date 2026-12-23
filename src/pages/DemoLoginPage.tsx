import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { authRequest, type AuthSession } from '../services/authSession';
import { useAppStore } from '../stores/appStore';

export default function DemoLoginPage() {
  const setSession = useAppStore(s => s.setAuthSession);
  const request = useRef<Promise<AuthSession> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    request.current ??= authRequest<AuthSession>('/api/v1/auth/demo/login', {});
    request.current.then(session => { if (active) setSession(session); }, () => {
      if (active) setError('演示账号暂时无法登录，请使用普通账号或稍后重试。');
    });
    return () => { active = false; };
  }, [setSession]);
  return <main className="rl-demo-status"><p role="status">{error || '正在登录演示账号…'}</p><Link to="/login">返回登录</Link></main>;
}
