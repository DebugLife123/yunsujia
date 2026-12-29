import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, X } from 'lucide-react';
import BrandMark from '../components/BrandMark';
import { apiRequest, authRequest, saveAuthSession, type AuthSession } from '../services/authSession';
import { deviceRequest, forgetDevice, hasRememberedDevice, rememberDevice } from '../services/adminDevice';
import { safeLoginDestination } from '../utils/loginDestination';
import './AdminAccess.css';

type Contact = { contactName?: string; phone?: string; email?: string; wechat?: string };

export default function AdminLoginPage() {
  const { search } = useLocation();
  const next = safeLoginDestination(new URLSearchParams(search).get('next'));
  const destination = next && /^\/admin(?:[/?#]|$)/.test(next) ? next : '/admin';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [busy, setBusy] = useState(hasRememberedDevice);
  const dialog = useRef<HTMLDialogElement>(null);
  const [contact, setContact] = useState<Contact | null>(null);
  const [contactFailed, setContactFailed] = useState(false);

  useEffect(() => {
    if (!hasRememberedDevice()) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const r = await deviceRequest('restore', undefined, controller.signal);
        if (r.status === 401 || r.status === 403) { forgetDevice(); return; }
        if (!r.ok) throw new Error();
        const session = await r.json() as AuthSession;
        if (session.user.role !== 'PLATFORM_ADMIN' || controller.signal.aborted) return;
        saveAuthSession(session); window.location.replace(destination);
      } catch { if (!controller.signal.aborted) setError('未能恢复登录状态，请重新登录。'); }
      finally { if (!controller.signal.aborted) setBusy(false); }
    })();
    return () => controller.abort();
  }, [destination]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const errors: { email?: string; password?: string } = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = '请输入有效的管理员邮箱。';
    if (!password) errors.password = '请输入访问密码。';
    setFieldErrors(errors);
    if (Object.keys(errors).length) return;
    setBusy(true); setError('');
    try {
      const session = await authRequest<AuthSession>('/api/v1/auth/admin/login', { email: email.trim(), password, accountType: 'PERSONAL' });
      if (session.user.role !== 'PLATFORM_ADMIN') throw new Error('该账号没有管理员权限。');
      if (remember) await rememberDevice(session.accessToken); else forgetDevice();
      saveAuthSession(session);
      // Cross the auth boundary with fresh HTML, even when this tab predates a release.
      window.location.replace(destination);
    } catch (e) { setError(e instanceof Error ? e.message : '登录失败，请稍后重试。'); setBusy(false); }
  }
  async function help() {
    dialog.current?.showModal(); setContactFailed(false);
    try { setContact(await apiRequest<Contact>('/api/v1/platform-contact')); }
    catch { setContactFailed(true); }
  }

  return <section className="aa-access" aria-labelledby="aa-title">
    <div className="aa-panel">
      <div className="aa-brand"><BrandMark /><strong>云速佳</strong><span>管理平台</span></div>
      <div className="aa-core">
        <p className="aa-overline">ADMINISTRATOR ACCESS</p>
        <h1 id="aa-title">管理员登录</h1><p className="aa-intro">使用平台分配的管理员账号进入控制台。</p>
        <form onSubmit={submit} aria-busy={busy} noValidate>
          <label htmlFor="aa-email">管理员邮箱</label>
          <div className="aa-field"><Mail aria-hidden="true"/><input id="aa-email" type="email" autoComplete="username" required maxLength={320} value={email} aria-invalid={Boolean(fieldErrors.email)} aria-describedby={fieldErrors.email ? 'aa-email-error' : undefined} onChange={e=>{setEmail(e.target.value); setFieldErrors(v=>({...v,email:undefined}));}} placeholder="请输入管理员邮箱" /></div>
          {fieldErrors.email && <p className="aa-error" id="aa-email-error" role="alert">{fieldErrors.email}</p>}
          <label htmlFor="aa-password">密码</label>
          <div className="aa-field"><LockKeyhole aria-hidden="true"/><input id="aa-password" type={visible?'text':'password'} autoComplete="current-password" required maxLength={128} value={password} aria-invalid={Boolean(fieldErrors.password)} aria-describedby={fieldErrors.password ? 'aa-password-error' : undefined} onChange={e=>{setPassword(e.target.value); setFieldErrors(v=>({...v,password:undefined}));}} placeholder="请输入密码"/><button type="button" aria-label={visible?'隐藏密码':'显示密码'} title={visible?'隐藏密码':'显示密码'} aria-pressed={visible} onClick={()=>setVisible(!visible)}>{visible?<EyeOff/>:<Eye/>}</button></div>
          {fieldErrors.password && <p className="aa-error" id="aa-password-error" role="alert">{fieldErrors.password}</p>}
          <div className="aa-options"><label><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>在此设备记住登录</label><button type="button" onClick={()=>void help()}>忘记密码？</button></div>
          {error && <div className="aa-error" role="alert">{error} <button type="button" onClick={()=>void help()}>联系平台管理员</button></div>}
          <button className="aa-submit" type="submit" disabled={busy}>{busy?<><LoaderCircle className="aa-spin"/>正在验证…</>:<>进入控制台<ArrowRight/></>}</button>
        </form>
      </div>
      {!window.location.hostname.startsWith('admin.') && <Link className="aa-home" to="/login"><ArrowLeft/> 返回普通登录</Link>}
    </div>
    <figure className="aa-room"><img src="/reference-design/hero-interior.webp" alt="住宅空间设计效果图"/><figcaption><span>住宅空间设计</span><span>RESIDENTIAL DESIGN</span></figcaption></figure>
    <dialog className="aa-help" ref={dialog} aria-labelledby="aa-help-title"><button type="button" className="aa-close" aria-label="关闭" onClick={()=>dialog.current?.close()}><X/></button><h2 id="aa-help-title">找回管理员密码</h2><p>请联系平台运维核验身份并重置密码。无需提供原密码。</p>
      {contactFailed ? <p role="status">暂时无法读取联系方式，请联系为你开通账号的运维人员。</p> : !contact ? <p role="status">正在读取平台联系方式…</p> : <dl>{([['联系人',contact.contactName],['电话',contact.phone],['邮箱',contact.email],['微信',contact.wechat]] as const).filter(([,v])=>v).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}{!contact.email && !contact.phone && !contact.wechat && <dd>请通过开通账号时的联系渠道联系运维人员。</dd>}</dl>}
    </dialog>
  </section>;
}
