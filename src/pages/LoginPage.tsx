import BrandMark from '../components/BrandMark';
import { useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  authRequest, loadCaptcha, sendSmsCode as requestSmsCode,
  type CaptchaChallenge, type AccountType, type AuthSession, type SmsPurpose,
} from '../services/authSession';
import { useAppStore } from '../stores/appStore';
import { safeLoginDestination } from '../utils/loginDestination';
import { toggleReferenceTheme, useReferenceTheme } from '../services/referenceTheme';
import { Eye, EyeOff, ArrowLeft, ArrowRight } from 'lucide-react';
import './LoginPage.css';

type FormMode = 'login' | 'register';
type LoginMethod = 'sms' | 'password';
type RegisterMethod = 'phone' | 'email';

function normalizePhoneInput(value: string) {
  let phone = value.trim().replace(/[\s()-]/g, '');
  if (phone.startsWith('+86')) phone = phone.slice(3);
  else if (phone.startsWith('86') && phone.length === 13) phone = phone.slice(2);
  return phone;
}

function isPhone(value: string) {
  return /^1[3-9]\d{9}$/.test(normalizePhoneInput(value));
}

function maskPhone(phone: string) {
  return phone.length === 11 ? `${phone.slice(0, 3)}****${phone.slice(7)}` : phone;
}

export default function LoginPage() {
  const theme = useReferenceTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const setAuthSession = useAppStore((state) => state.setAuthSession);

  const [mode, setMode] = useState<FormMode>('login');
  const [loginMethod, setLoginMethod] = useState<LoginMethod>('sms');
  const [registerMethod, setRegisterMethod] = useState<RegisterMethod>('phone');
  const [accountType, setAccountType] = useState<AccountType>('personal');

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [account, setAccount] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [companyName, setCompanyName] = useState('');

  const [smsCode, setSmsCode] = useState('');
  const [smsCooldown, setSmsCooldown] = useState(0);
  const [smsNotice, setSmsNotice] = useState('');
  const [smsSentTo, setSmsSentTo] = useState('');

  const [captchaModalOpen, setCaptchaModalOpen] = useState(false);
  const [captchaPurpose, setCaptchaPurpose] = useState<SmsPurpose>('REGISTER');
  const [modalCaptcha, setModalCaptcha] = useState<CaptchaChallenge | null>(null);
  const [modalCaptchaCode, setModalCaptchaCode] = useState('');
  const [modalCaptchaLoading, setModalCaptchaLoading] = useState(false);
  const [modalCaptchaSubmitting, setModalCaptchaSubmitting] = useState(false);
  const [modalCaptchaError, setModalCaptchaError] = useState('');

  const [loginCaptcha, setLoginCaptcha] = useState<CaptchaChallenge | null>(null);
  const [loginCaptchaCode, setLoginCaptchaCode] = useState('');
  const [loginCaptchaLoading, setLoginCaptchaLoading] = useState(false);

  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const registering = mode === 'register';
  const passwordLogin = mode === 'login' && loginMethod === 'password';
  const passwordLoginIsPhone = passwordLogin && isPhone(account);
  const normalizedPhone = normalizePhoneInput(phone);
  const smsAvailable = Boolean(normalizedPhone) && smsSentTo === normalizedPhone;

  async function refreshLoginCaptcha() {
    setLoginCaptchaLoading(true);
    setLoginCaptchaCode('');
    setLoginCaptcha(null);
    try { setLoginCaptcha(await loadCaptcha()); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '验证码加载失败。'); }
    finally { setLoginCaptchaLoading(false); }
  }

  async function loadModalCaptcha() {
    setModalCaptchaLoading(true);
    setModalCaptchaCode('');
    setModalCaptcha(null);
    try { setModalCaptcha(await loadCaptcha()); }
    catch (reason) { setModalCaptchaError(reason instanceof Error ? reason.message : '图形验证码加载失败，请重试。'); }
    finally { setModalCaptchaLoading(false); }
  }

  useEffect(() => {
    if (passwordLoginIsPhone) void refreshLoginCaptcha();
  }, [passwordLoginIsPhone]);

  useEffect(() => {
    if (smsCooldown <= 0) return;
    const timer = window.setTimeout(() => setSmsCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [smsCooldown]);

  useEffect(() => {
    setSmsCode('');
    setSmsNotice('');
    setSmsCooldown(0);
    setSmsSentTo('');
    setCaptchaModalOpen(false);
    setModalCaptcha(null);
    setModalCaptchaCode('');
    setModalCaptchaError('');
  }, [mode, loginMethod, registerMethod]);

  useEffect(() => {
    if (!smsSentTo || smsSentTo === normalizedPhone) return;
    setSmsSentTo('');
    setSmsCode('');
    setSmsNotice('');
    setSmsCooldown(0);
  }, [normalizedPhone, smsSentTo]);

  useEffect(() => {
    if (!captchaModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !modalCaptchaSubmitting) {
        setCaptchaModalOpen(false);
        setModalCaptcha(null);
        setModalCaptchaCode('');
        setModalCaptchaError('');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [captchaModalOpen, modalCaptchaSubmitting]);

  function openCaptchaModal(purpose: SmsPurpose) {
    if (pending || modalCaptchaSubmitting) return;
    setError('');
    if (!isPhone(phone)) { setError('请输入正确的 11 位手机号'); return; }
    setCaptchaPurpose(purpose);
    setCaptchaModalOpen(true);
    setModalCaptchaError('');
    void loadModalCaptcha();
  }

  function closeCaptchaModal() {
    if (modalCaptchaSubmitting) return;
    setCaptchaModalOpen(false);
    setModalCaptcha(null);
    setModalCaptchaCode('');
    setModalCaptchaError('');
  }

  async function confirmCaptcha(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (modalCaptchaSubmitting) return;
    setModalCaptchaError('');
    if (!modalCaptcha || modalCaptchaCode.trim().length !== 4) {
      setModalCaptchaError('请输入 4 位图形验证码');
      return;
    }
    setModalCaptchaSubmitting(true);
    try {
      const result = await requestSmsCode(phone.trim(), captchaPurpose, modalCaptcha.captchaId, modalCaptchaCode.trim());
      setSmsCooldown(result.resendAfterSeconds || 60);
      setSmsSentTo(normalizedPhone);
      setSmsCode('');
      setSmsNotice(`验证码已发送至 ${maskPhone(normalizedPhone)}，${Math.max(1, Math.round((result.expiresInSeconds || 300) / 60))} 分钟内有效。`);
      setCaptchaModalOpen(false);
      setModalCaptcha(null);
      setModalCaptchaCode('');
    } catch (reason) {
      setModalCaptchaError(reason instanceof Error ? reason.message : '短信验证码发送失败，请稍后重试。');
      void loadModalCaptcha();
    } finally {
      setModalCaptchaSubmitting(false);
    }
  }

  function finishLogin(session: AuthSession) {
    setAuthSession(session);
    const next = new URLSearchParams(location.search).get('next');
    const safeNext = safeLoginDestination(next);
    navigate(safeNext || (session.user.role === 'PLATFORM_ADMIN' ? '/admin' : session.user.role === 'RESELLER_ADMIN' ? '/reseller' : session.user.accountType === 'business' ? '/business' : '/'), { replace: true });
  }

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (pending) return;
    if (loginMethod === 'sms') {
      if (!isPhone(phone)) { setError('请输入正确的 11 位手机号'); return; }
      if (!smsAvailable) { setError('请先获取短信验证码'); return; }
      if (!/^\d{6}$/.test(smsCode.trim())) { setError('请输入 6 位短信验证码'); return; }
      setPending(true);
      try {
        const session = await authRequest<AuthSession>('/api/v1/auth/sms-login', { phone: normalizedPhone, smsCode: smsCode.trim() });
        finishLogin(session);
      } catch (requestError) {
        setError(requestError instanceof Error ? requestError.message : '登录失败，请稍后重试。');
      } finally { setPending(false); }
      return;
    }
    if (!account.trim()) { setError('请输入邮箱或手机号'); return; }
    if (!password) { setError('请输入密码'); return; }
    const phoneAccount = isPhone(account);
    if (phoneAccount && (!loginCaptcha || loginCaptchaCode.trim().length !== 4)) {
      setError('请输入图形验证码');
      return;
    }
    setPending(true);
    try {
      const identity = phoneAccount
        ? { identifierType: 'PHONE' as const, phone: normalizePhoneInput(account), captchaId: loginCaptcha?.captchaId, captchaCode: loginCaptchaCode.trim() }
        : { identifierType: 'EMAIL' as const, email: account.trim() === 'yanshi' ? 'yanshi@example.invalid' : account.trim() };
      const session = await authRequest<AuthSession>('/api/v1/auth/login', { ...identity, password });
      finishLogin(session);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '登录失败，请稍后重试。');
      if (phoneAccount) void refreshLoginCaptcha();
    } finally { setPending(false); }
  }

  async function submitRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (pending) return;
    if (!displayName.trim()) { setError('请填写称呼'); return; }
    if (accountType === 'business' && !companyName.trim()) { setError('请填写企业名称'); return; }
    if (password.length < 8) { setError('密码至少需要 8 位字符'); return; }
    if (registerMethod === 'phone') {
      if (!isPhone(phone)) { setError('请输入正确的 11 位手机号'); return; }
      if (!smsAvailable) { setError('请先获取短信验证码'); return; }
      if (!/^\d{6}$/.test(smsCode.trim())) { setError('请输入 6 位短信验证码'); return; }
      setPending(true);
      try {
        const session = await authRequest<AuthSession>('/api/v1/auth/register', {
          identifierType: 'PHONE', phone: normalizedPhone, smsCode: smsCode.trim(), password, displayName,
          accountType, companyName: accountType === 'business' ? companyName : undefined,
        });
        finishLogin(session);
      } catch (requestError) {
        setError(requestError instanceof Error ? requestError.message : '注册失败，请稍后重试。');
      } finally { setPending(false); }
      return;
    }
    if (!email.trim()) { setError('请输入邮箱地址'); return; }
    setPending(true);
    try {
      const session = await authRequest<AuthSession>('/api/v1/auth/register', {
        email: email.trim(), password, displayName, accountType,
        companyName: accountType === 'business' ? companyName : undefined,
      });
      finishLogin(session);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '注册失败，请稍后重试。');
    } finally { setPending(false); }
  }

  function switchMode(next: FormMode) {
    if (next === mode) return;
    setMode(next);
    setError('');
    setVisible(false);
    setPassword('');
    setLoginCaptcha(null);
    setLoginCaptchaCode('');
  }

  function switchLoginMethod(next: LoginMethod) {
    if (next === loginMethod) return;
    setLoginMethod(next);
    setError('');
  }

  function switchRegisterMethod(next: RegisterMethod) {
    if (next === registerMethod) return;
    setRegisterMethod(next);
    setError('');
  }

  const phoneField = (purpose: SmsPurpose) => (
    <div className="rl-field">
      <label htmlFor="rl-phone">手机号</label>
      <div className="rl-sms-code">
        <input id="rl-phone" name="phone" type="tel" inputMode="numeric" autoComplete="tel" placeholder="请输入 11 位手机号" value={phone} onChange={(e) => setPhone(e.target.value)} required maxLength={32} />
        <button type="button" disabled={pending || smsCooldown > 0 || !isPhone(phone)} onClick={() => openCaptchaModal(purpose)}>{smsCooldown > 0 ? `${smsCooldown}s 后重发` : '获取验证码'}</button>
      </div>
      {smsNotice && <small className="rl-sms-note" role="status">{smsNotice}</small>}
    </div>
  );

  const passwordField = (autoComplete: 'new-password' | 'current-password', placeholder: string, minLength?: number) => (
    <div className="rl-field">
      <label htmlFor="rl-password">密码</label>
      <div className="rl-password">
        <input id="rl-password" name="password" type={visible ? 'text' : 'password'} autoComplete={autoComplete} placeholder={placeholder} minLength={minLength} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} required />
        <button type="button" aria-label="显示密码" aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button>
      </div>
    </div>
  );

  const smsCodeField = (
    <label className="rl-field">短信验证码
      <input name="smsCode" inputMode="numeric" autoComplete="one-time-code" placeholder="请输入 6 位短信验证码" value={smsCode} onChange={(e) => setSmsCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required maxLength={6} />
    </label>
  );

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
        <div className="rl-modes" role="group" aria-label="登录或注册">
          <button type="button" disabled={pending} aria-pressed={!registering} aria-controls="rl-form" onClick={() => switchMode('login')}>登录</button>
          <button type="button" disabled={pending} aria-pressed={registering} aria-controls="rl-form" onClick={() => switchMode('register')}>注册</button>
        </div>

        {registering ? <form id="rl-form" aria-label="注册账号" aria-busy={pending} aria-describedby={error ? 'rl-error' : undefined} onSubmit={submitRegister} onChange={() => setError('')}>
          <fieldset className="rl-fields" disabled={pending}>
            <div className="rl-submodes" role="group" aria-label="账号类型">
              <button type="button" aria-pressed={accountType === 'personal'} onClick={() => setAccountType('personal')}>个人注册</button>
              <button type="button" aria-pressed={accountType === 'business'} onClick={() => setAccountType('business')}>企业注册</button>
            </div>
            {registerMethod === 'phone' ? <>
              {phoneField('REGISTER')}
              {smsAvailable && <>
                {smsCodeField}
                {passwordField('new-password', '至少 8 位字符', 8)}
                <label className="rl-field">称呼<input name="displayName" autoComplete="name" placeholder="怎么称呼你" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required pattern=".*\S.*" maxLength={120} /></label>
                {accountType === 'business' && <label className="rl-field">企业名称<input name="companyName" autoComplete="organization" placeholder="请输入企业名称" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required pattern=".*\S.*" maxLength={160} /></label>}
              </>}
            </> : <>
              <label className="rl-field">邮箱地址<input name="email" type="email" autoCapitalize="none" autoComplete="username" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={320} /></label>
              {passwordField('new-password', '至少 8 位字符', 8)}
              <label className="rl-field">称呼<input name="displayName" autoComplete="name" placeholder="怎么称呼你" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required pattern=".*\S.*" maxLength={120} /></label>
              {accountType === 'business' && <label className="rl-field">企业名称<input name="companyName" autoComplete="organization" placeholder="请输入企业名称" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required pattern=".*\S.*" maxLength={160} /></label>}
            </>}
            {registerMethod === 'phone' && !smsAvailable && <small className="rl-hint">请先获取短信验证码，验证通过后继续填写注册信息。</small>}
            {error && <p id="rl-error" className="rl-error" role="alert">{error}</p>}
            <button className="rl-submit" type="submit" disabled={pending || (registerMethod === 'phone' ? (!smsAvailable || smsCode.trim().length !== 6) : (!email.trim() || password.length < 8 || !displayName.trim() || (accountType === 'business' && !companyName.trim())))}>{pending ? '正在处理…' : '注册并登录'}<ArrowRight size={17} aria-hidden="true" /></button>
            <div className="rl-switch"><button type="button" onClick={() => switchRegisterMethod(registerMethod === 'phone' ? 'email' : 'phone')}>{registerMethod === 'phone' ? '使用邮箱注册' : '使用手机号注册'}</button></div>
          </fieldset>
        </form> : <form id="rl-form" aria-label="登录" aria-busy={pending} aria-describedby={error ? 'rl-error' : undefined} onSubmit={submitLogin} onChange={() => setError('')}>
          <fieldset className="rl-fields" disabled={pending}>
            <div className="rl-submodes" role="group" aria-label="登录方式">
              <button type="button" aria-pressed={loginMethod === 'sms'} onClick={() => switchLoginMethod('sms')}>验证码登录</button>
              <button type="button" aria-pressed={loginMethod === 'password'} onClick={() => switchLoginMethod('password')}>账号密码登录</button>
            </div>
            {loginMethod === 'sms' ? <>
              {phoneField('LOGIN')}
              {smsAvailable && smsCodeField}
            </> : <>
              <label className="rl-field">邮箱或手机号<input name="account" autoCapitalize="none" autoComplete="username" placeholder="请输入邮箱或手机号" value={account} onChange={(e) => setAccount(e.target.value)} required maxLength={320} /></label>
              {passwordField('current-password', '请输入密码')}
              {passwordLoginIsPhone && <div className="rl-field">
                <label htmlFor="rl-login-captcha">图形验证码</label>
                <div className="rl-captcha">
                  <input id="rl-login-captcha" value={loginCaptchaCode} onChange={(e) => setLoginCaptchaCode(e.target.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 4).toUpperCase())} autoComplete="off" placeholder="4 位图形验证码" required maxLength={4} />
                  <button type="button" disabled={loginCaptchaLoading} onClick={() => void refreshLoginCaptcha()} aria-label="刷新图形验证码">{loginCaptcha ? <img src={loginCaptcha.image} alt="图形验证码" /> : loginCaptchaLoading ? '加载中…' : '重新加载'}</button>
                </div>
              </div>}
            </>}
            {error && <p id="rl-error" className="rl-error" role="alert">{error}</p>}
            <button className="rl-submit" type="submit" disabled={pending || (loginMethod === 'sms' ? (!isPhone(phone) || !smsAvailable || smsCode.trim().length !== 6) : (!account.trim() || !password || (passwordLoginIsPhone && (!loginCaptcha || loginCaptchaCode.trim().length !== 4))))}>{pending ? '正在登录…' : '登录'}<ArrowRight size={17} aria-hidden="true" /></button>
          </fieldset>
        </form>}

        <div className="rl-demo-mini">
          <Link to={`/login/demo${location.search}`}>使用演示账号体验 <ArrowRight size={14} aria-hidden="true" /></Link>
          <small>共享体验账号，请勿上传私人图纸或填写个人信息。</small>
        </div>
        <div className="rl-foot"><Link to="/admin/login">后台管理入口 <span aria-hidden="true">↗</span></Link></div>
      </div></section>
    </main>

    {captchaModalOpen && <div className="rl-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeCaptchaModal(); }}>
      <section className="rl-modal" role="dialog" aria-modal="true" aria-labelledby="rl-captcha-title">
        <header>
          <div><span className="rl-modal-kicker">SECURITY CHECK</span><h3 id="rl-captcha-title">安全验证</h3></div>
          <button type="button" className="rl-modal-close" onClick={closeCaptchaModal} aria-label="关闭安全验证" disabled={modalCaptchaSubmitting}>×</button>
        </header>
        <p>请输入图中 4 位字符，验证通过后将发送短信验证码。</p>
        <form onSubmit={confirmCaptcha}>
          <fieldset className="rl-modal-fields" disabled={modalCaptchaSubmitting}>
            <div className="rl-modal-captcha">
              <button type="button" className="rl-captcha-image" disabled={modalCaptchaLoading} aria-label="刷新图形验证码" onClick={() => { setModalCaptchaError(''); void loadModalCaptcha(); }}>{modalCaptcha ? <img src={modalCaptcha.image} alt="4 位图形验证码" /> : modalCaptchaLoading ? '加载中…' : '重新加载'}</button>
              <input aria-label="图形验证码" placeholder="请输入 4 位字符" autoComplete="off" autoFocus maxLength={4} value={modalCaptchaCode} onChange={(e) => setModalCaptchaCode(e.target.value.replace(/[^0-9A-Za-z]/g, '').slice(0, 4).toUpperCase())} required />
            </div>
            <small className="rl-modal-hint">看不清？点击上方图片换一张。</small>
            {modalCaptchaError && <p className="rl-error" role="alert">{modalCaptchaError}</p>}
            <div className="rl-modal-actions">
              <button type="button" className="rl-modal-secondary" disabled={modalCaptchaSubmitting} onClick={closeCaptchaModal}>取消</button>
              <button type="submit" className="rl-modal-primary" disabled={modalCaptchaSubmitting || modalCaptchaLoading || modalCaptchaCode.trim().length !== 4}>{modalCaptchaSubmitting ? '发送中…' : '确认并发送'}</button>
            </div>
          </fieldset>
        </form>
      </section>
    </div>}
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
