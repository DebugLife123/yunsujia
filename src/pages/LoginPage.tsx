import BrandMark from '../components/BrandMark';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { authRequest, loadCaptcha, sendSmsCode as requestSmsCode, type CaptchaChallenge, type AccountType, type AuthSession } from '../services/authSession';
import { useAppStore } from '../stores/appStore';
import { safeLoginDestination } from '../utils/loginDestination';
import { toggleReferenceTheme, useReferenceTheme } from '../services/referenceTheme';
import { Eye, EyeOff, ArrowLeft, ArrowRight, DoorOpen } from 'lucide-react';
import './LoginPage.css';

type FormMode = 'login' | 'register';

export default function LoginPage() {
  const theme = useReferenceTheme();
  const [visible, setVisible] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const setAuthSession = useAppStore((state) => state.setAuthSession);
  const [mode, setMode] = useState<FormMode>('login');
  const [accountType, setAccountType] = useState<AccountType>('personal');
  const [identifierType, setIdentifierType] = useState<'EMAIL' | 'PHONE'>('EMAIL');
  const [phone, setPhone] = useState('');
  const [captcha, setCaptcha] = useState<CaptchaChallenge | null>(null);
  const [captchaCode, setCaptchaCode] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [smsCode, setSmsCode] = useState('');
  const [smsSending, setSmsSending] = useState(false);
  const [smsCooldown, setSmsCooldown] = useState(0);
  const [smsNotice, setSmsNotice] = useState('');
  async function refreshCaptcha() {
    setCaptchaLoading(true); setCaptchaCode(''); setCaptcha(null);
    try { setCaptcha(await loadCaptcha()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '验证码加载失败。'); }
    finally { setCaptchaLoading(false); }
  }
  useEffect(() => { if (identifierType === 'PHONE') void refreshCaptcha(); }, [identifierType]);
  useEffect(() => {
    if (smsCooldown <= 0) return;
    const timer = window.setTimeout(() => setSmsCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [smsCooldown]);
  useEffect(() => {
    setSmsCode(''); setSmsNotice(''); setSmsCooldown(0);
  }, [identifierType, mode]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function sendVerificationCode() {
    if (smsSending || smsCooldown > 0 || pending) return;
    setError('');
    if (!captcha || !captchaCode.trim()) { setError('请先输入图形验证码'); return; }
    setSmsSending(true);
    try {
      const result = await requestSmsCode(phone, captcha.captchaId, captchaCode);
      setSmsCooldown(result.resendAfterSeconds || 60);
      setSmsNotice(`验证码已发送，${Math.max(1, Math.round((result.expiresInSeconds || 300) / 60))} 分钟内有效。`);
      void refreshCaptcha();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '短信验证码发送失败，请稍后重试。');
      void refreshCaptcha();
    } finally { setSmsSending(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (pending) return;
    if (mode === 'register' && identifierType === 'PHONE' && !/^\d{6}$/.test(smsCode.trim())) {
      setError('请输入 6 位短信验证码');
      return;
    }
    setPending(true);
    try {
      const identity = identifierType === 'PHONE'
        ? (mode === 'register' ? { identifierType, phone, smsCode: smsCode.trim() } : { identifierType, phone, captchaId: captcha?.captchaId, captchaCode })
        : { email: accountType === 'personal' && email.trim() === 'yanshi' ? 'yanshi@example.invalid' : email };
      const session = mode === 'login'
        ? await authRequest<AuthSession>('/api/v1/auth/login', { ...identity, password, accountType: accountType.toUpperCase() })
        : await authRequest<AuthSession>('/api/v1/auth/register', { ...identity, password, displayName, accountType, companyName: accountType === 'business' ? companyName : undefined });
      setAuthSession(session);
      const next = new URLSearchParams(location.search).get('next');
      const safeNext = safeLoginDestination(next);
      navigate(safeNext || (session.user.role === 'PLATFORM_ADMIN' ? '/admin' : session.user.role === 'RESELLER_ADMIN' ? '/reseller' : session.user.accountType === 'business' ? '/business' : '/'), { replace: true });
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '请求失败，请稍后重试。');
      if (identifierType === 'PHONE') void refreshCaptcha();
    } finally {
      setPending(false);
    }
  }

  function switchMode(next: FormMode) {
    if (next === mode) return;
    setMode(next); setError(''); setVisible(false); setPassword('');
  }
  const registering = mode === 'register';
  return <div className="reference-login">
    <header className="rl-header">
      <div className="rl-brand-nav"><Link to="/" className="rl-back"><ArrowLeft size={27} aria-hidden="true" />返回官网</Link><Link to="/" className="rl-home" aria-label="云速佳首页"><BrandMark />云速佳</Link></div>
      <button type="button" className="rl-theme" aria-label="深色主题" aria-pressed={theme === 'dark'} onClick={(e) => void toggleReferenceTheme(e.currentTarget)}><img src={`/reference-design/header/${theme === 'dark' ? 'moon' : 'sun'}.svg`} alt="" /></button>
    </header>
    <main className="rl-layout"><ModelOrbit />
      <section className="rl-panel" aria-labelledby="rl-heading"><div className="rl-content">
        <p className="rl-eyebrow">ACCOUNT ACCESS</p>
        <h2 id="rl-heading">{registering ? '创建账号' : '欢迎回来'}</h2>
        <p className="rl-intro">{registering ? '注册后即可保存设计项目与创作记录。' : '登录后继续你的设计项目与创作记录。'}</p>
        <div className="rl-demo">
          <Link to={`/login/demo${location.search}`} className="rl-demo-link" aria-describedby="rl-demo-note"><DoorOpen size={23} aria-hidden="true" /><strong>使用演示账号登录</strong><span className="rl-demo-tag">免注册</span><ArrowRight size={21} aria-hidden="true" /></Link>
          <small id="rl-demo-note">共享体验账号，请勿上传私人图纸或填写个人信息。</small>
        </div>
        <div className="rl-modes" role="group" aria-label="登录或注册">
          <button type="button" disabled={pending} aria-pressed={!registering} aria-controls="rl-form" onClick={() => switchMode('login')}>账号登录</button>
          <button type="button" disabled={pending} aria-pressed={registering} aria-controls="rl-form" onClick={() => switchMode('register')}>注册账号</button>
        </div>
        <form id="rl-form" aria-label={registering ? '注册账号' : '邮箱登录'} aria-busy={pending} aria-describedby={error ? 'rl-error' : undefined} onSubmit={submit} onChange={() => setError('')}>
          <fieldset className="rl-fields" disabled={pending}>
            <fieldset className="rl-types"><legend>账号类型</legend>
              <label><input type="radio" name="accountType" checked={accountType === 'personal'} onChange={() => setAccountType('personal')} />个人使用</label>
              <label><input type="radio" name="accountType" checked={accountType === 'business'} onChange={() => setAccountType('business')} />企业团队</label>
            </fieldset>
            {registering && <label className="rl-field">称呼<input name="displayName" autoComplete="name" placeholder="怎么称呼你" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required pattern=".*\S.*" maxLength={120} /></label>}
            {registering && accountType === 'business' && <label className="rl-field">企业名称<input name="companyName" autoComplete="organization" placeholder="请输入企业名称" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required pattern=".*\S.*" maxLength={160} /></label>}
            <fieldset className="rl-types"><legend>登录方式</legend><label><input type="radio" name="identifierType" checked={identifierType === 'EMAIL'} onChange={() => setIdentifierType('EMAIL')} />邮箱</label><label><input type="radio" name="identifierType" checked={identifierType === 'PHONE'} onChange={() => setIdentifierType('PHONE')} />手机号</label></fieldset>
            {identifierType === 'EMAIL' ? <label className="rl-field">{registering || accountType === 'business' ? '邮箱地址' : '邮箱或演示账号'}<input name="email" type={registering || accountType === 'business' ? 'email' : 'text'} autoCapitalize="none" autoComplete="username" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={320} /></label> : <>
              <label className="rl-field">手机号<input type="tel" autoComplete="username" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="请输入手机号" required maxLength={32} /></label>
              <div className="rl-field"><label htmlFor="rl-captcha">图形验证码</label><div className="rl-captcha"><input id="rl-captcha" value={captchaCode} onChange={e=>setCaptchaCode(e.target.value)} autoComplete="off" required={!registering} maxLength={12} /><button type="button" disabled={captchaLoading} onClick={()=>void refreshCaptcha()} aria-label="刷新图形验证码">{captcha ? <img src={captcha.image} alt="图形验证码" /> : captchaLoading ? '加载中…' : '重新加载'}</button></div></div>
              {registering && <>
                <div className="rl-field"><label htmlFor="rl-sms-code">短信验证码</label><div className="rl-sms-code">
                  <input id="rl-sms-code" name="smsCode" inputMode="numeric" autoComplete="one-time-code" placeholder="6 位短信验证码" value={smsCode} onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required maxLength={6} />
                  <button type="button" disabled={pending || smsSending || smsCooldown > 0 || !captcha || !captchaCode.trim()} onClick={() => void sendVerificationCode()}>{smsSending ? '发送中…' : smsCooldown > 0 ? `${smsCooldown}s 后重发` : '获取验证码'}</button>
                </div></div>
                {smsNotice && <small className="rl-sms-note" role="status">{smsNotice}</small>}
                <small>手机号将作为登录账号，注册需验证短信验证码。</small>
              </>}
            </>}
            <div className="rl-field"><label htmlFor="rl-password">密码</label><div className="rl-password">
              <input id="rl-password" name="password" type={visible ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'} placeholder={registering ? '至少 8 位字符' : '请输入密码'} minLength={registering ? 8 : undefined} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} required />
              <button type="button" aria-label="显示密码" aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div></div>
            {error && <p id="rl-error" className="rl-error" role="alert">{error}</p>}
            <button className="rl-submit" type="submit" disabled={pending || (identifierType === 'PHONE' && (registering ? smsCode.trim().length !== 6 : !captcha))}>{pending ? '正在处理…' : registering ? '创建账号' : '登录'}<ArrowRight size={17} aria-hidden="true" /></button>
          </fieldset>
        </form>
        <div className="rl-foot"><Link to="/admin/login">后台管理入口 <span aria-hidden="true">↗</span></Link></div>
      </div></section>
    </main>
  </div>;
}

const tracks = [['openai', 'claude', 'gemini', 'doubao', 'kimi'], ['deepseek', 'qwen', 'grok', 'hunyuan']];
function ModelOrbit() {
  return <section className="rl-visual" aria-labelledby="rl-title"><div className="model-orbit">
    {tracks.map((track, index) => <div key={track[0]} className={`rl-track ${index ? 'rl-inner' : 'rl-outer'}`} aria-hidden="true">
      {track.map((model, i) => <span className="rl-position" key={model} style={{ '--angle': `${i * 360 / track.length + index * 45}deg` } as CSSProperties}>
        <span className="rl-token"><img src={`/reference-design/models/${model}.svg`} alt="" /></span>
      </span>)}
    </div>)}
    <div className="rl-core"><BrandMark /><p>云速佳</p><h1 id="rl-title">云速佳 <em>AI</em></h1><span>让灵感抵达方案</span></div>
  </div></section>;
}
