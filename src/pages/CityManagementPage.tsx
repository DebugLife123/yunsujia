import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { apiRequest } from '../services/authSession';
import { formatSaasAmount } from '../services/saasRevenue';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './ResellerPage.css';
import './CityManagementPage.css';

const portal = '/api/v1/reseller/city-management';
const headquarters = '/api/v1/admin/resellers/city-proposals';
const kinds = { REMINDER: '经营提醒', NOTE: '管理记录', PROPOSAL: '调整建议' };
const decisions = { FEEDBACK: '已反馈', ACCEPT: '已采纳', DECLINE: '未采纳' };
const warnings = {
  idle: '7 天无新增线索', inactive: '15 天无推广注册', unpaid: '本月无首次付费企业',
  overdue: '跟进逾期', slow: '目标进度偏低', expiry: '30 天内到期', vacant: '待覆盖',
};
type Risk = keyof typeof warnings;
type City = {
  city: string; province: string; cityCode: string; contract: string | null; agent: string | null; code: string | null;
  own: boolean; effectiveFrom: string; effectiveUntil: string | null; services: number; leads: number;
  converted: number; overdue: number; registrations: number; certified: number; paying: number; firstPaying: number; cashCents: number;
  registrationGoal: number | null; certificationGoal: number | null; payingGoal: number | null; multipleCities: boolean;
  quietLeads: boolean; quietRegistrations: boolean; expiring: boolean;
};
type Entry = {
  id: string; province: string; city: string; cityCode: string; sender: string; recipient: string;
  kind: keyof typeof kinds; body: string; createdAt: string; reply: string | null; repliedAt: string | null;
  decision: keyof typeof decisions | null; incoming: boolean; current: boolean;
};
type Board = { month: string; today: string; cities: City[]; entries: Entry[] };
const targets = (city: City) => [
  { name: '注册', count: city.registrations, goal: city.registrationGoal },
  { name: '认证', count: city.certified, goal: city.certificationGoal },
  { name: '付费', count: city.paying, goal: city.payingGoal },
];
function risks(city: City, today: string) {
  const flags: Risk[] = [];
  if (!city.contract) return ['vacant'] as Risk[];
  if (city.quietLeads) flags.push('idle');
  if (city.quietRegistrations) flags.push('inactive');
  if (!city.firstPaying) flags.push('unpaid');
  if (city.overdue) flags.push('overdue');
  const [year, month, day] = today.split('-').map(Number);
  const elapsed = (day - 1) / new Date(year, month, 0).getDate();
  if (!city.multipleCities && targets(city).some(t => t.goal && t.count / t.goal < elapsed)) flags.push('slow');
  if (city.expiring) flags.push('expiry');
  return flags;
}

const stamp = (value: string) => new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
const message = (e: unknown) => e instanceof Error ? e.message : '操作失败，请刷新后重试。';
type Editor = { city: City } | { entry: Entry };

function ManagementDialog({ editor, admin, close, done }: {
  editor: Editor; admin: boolean; close: () => void; done: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const city = 'city' in editor ? editor.city : null;
  const entry = 'entry' in editor ? editor.entry : null;
  const [kind, setKind] = useState<keyof typeof kinds>(city?.own ? 'NOTE' : 'REMINDER');
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  async function submit(form: HTMLFormElement) {
    if (busy) return;
    const data = new FormData(form);
    const body = String(data.get('body')).trim();
    if (!body) { setError('请填写内容。'); return; }
    setBusy(true);
    setError('');
    try {
      const url = entry ? admin ? headquarters + '/' + entry.id + '/review' : portal + '/' + entry.id + '/feedback' : portal;
      const payload = city ? { body, contract: city.contract, kind } : { body, decision: admin ? data.get('decision') : 'FEEDBACK' };
      const id = await apiRequest<string>(url, { method: 'POST', body: JSON.stringify(payload) });
      done(id);
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <dialog ref={dialog} aria-labelledby="cm-dialog-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <header><h2 id="cm-dialog-title">{city ? city.city + ' · ' + city.agent : admin ? '处理调整建议' : '反馈工作进展'}</h2>
      <button type="button" disabled={busy} onClick={close}>关闭</button></header>
    {entry && <blockquote>{entry.province} / {entry.city} · {entry.sender} → {entry.recipient}<p>{entry.body}</p></blockquote>}
    <form onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
      {city && <>
        <label>操作<select value={kind} onChange={event => setKind(event.target.value as keyof typeof kinds)}>
          {!city.own && <option value="REMINDER">向市代发送提醒</option>}
          <option value="NOTE">记录管理意见</option>
          {!city.own && <option value="PROPOSAL">向总部提交调整建议</option>}
        </select></label>
        <p>{kind === 'REMINDER' ? '市代将在消息中心收到提醒，可以反馈一次。' : kind === 'NOTE'
          ? '仅保存在当前省代的管理记录中。' : '建议只提交给总部。采纳后由总部另行办理辖区或账号变更。'}</p>
      </>}
      {admin && <label>审核结果<select name="decision" required defaultValue="">
        <option disabled value="">选择结果</option>{entry?.current && <option value="ACCEPT">采纳</option>}
        <option value="DECLINE">不采纳</option>
      </select></label>}
      {admin && <p>{entry?.current ? '采纳不会自动更换市代或修改权限。' : '原辖区关系已失效，仅可按不采纳结案。'}</p>}
      <label>{city ? kinds[kind] : admin ? '处理意见' : '工作反馈'}
        <textarea required name="body" maxLength={600} rows={5} placeholder="请填写具体事项，勿包含客户电话等个人信息" />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="cm-primary" disabled={busy}>{busy ? '提交中…' : city ? kind === 'NOTE' ? '保存记录' : kind === 'REMINDER' ? '发送提醒' : '提交建议' : admin ? '确认处理' : '提交反馈'}</button>
    </form>
  </dialog>;
}

function CityList({ data, edit, history }: { data: Board; edit: (editor: Editor) => void; history: (code: string) => void }) {
  const [search, setSearch] = useState('');
  const [risk, setRisk] = useState('');
  const rows = data.cities.map(city => ({ city, flags: risks(city, data.today) }));
  const visible = rows.filter(({ city, flags }) => (!risk || flags.includes(risk as Risk)) &&
    [city.city, city.province, city.agent, city.code].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="cm-sheet">
    <div className="cm-filter">
      <h2>{data.month} 辖区经营</h2>
      <input type="search" aria-label="搜索城市或市代" placeholder="城市、代理名称或编码" value={search} onChange={e => setSearch(e.target.value)} />
      <select aria-label="经营预警" value={risk} onChange={e => setRisk(e.target.value)}>
        <option value="">全部城市（{rows.length}）</option>
        {Object.entries(warnings).map(([key, label]) => <option key={key} value={key}>{label}（{rows.filter(r => r.flags.includes(key as Risk)).length}）</option>)}
      </select>
    </div>
    <details className="cm-help"><summary>查看指标口径和预警规则</summary>
      <p>按北京时间统计。本月新增线索中已付费的比例为线索转化率。逾期包含此前月份仍待联系的线索。在服企业按当前服务归属统计。</p>
      <p>注册、认证、付费和实收按当地市代推广的本市企业统计。付费企业去重，首次付费排除往月已付费的企业。实收累计订阅和企业算力款，排除沙箱。目标由总部按账号设置，进度为本市贡献，占比低于本月已过完整天数比例时提示。多市账号仅显示本市贡献，不触发目标预警。</p>
      <p>连续 7 天无新增线索、15 天无推广注册的预警含今天，合同生效不足对应天数时不提示。待覆盖包括暂无唯一有效市代的城市。</p>
    </details>
    {!visible.length && <p>没有符合条件的城市，请调整搜索或预警条件。</p>}
    {visible.map(({ city, flags }) => <article className="cm-city" key={city.cityCode}>
      <div className="cm-profile">
        <small>{city.province}</small><h3>{city.city}</h3>
        {city.contract ? <><b>{city.agent}{city.own && '（本人兼任）'}</b><small>{city.code}</small>
          <small>{city.effectiveFrom} 至 {city.effectiveUntil || '长期有效'} · 在服 {city.services} 家</small></> : <small>暂无唯一有效市代</small>}
      </div>
      {city.contract ? <>
        <div className="cm-progress">
          <div className="cm-stats">
            <span>新增线索 <b>{city.leads}</b></span>
            <span>线索转化率 <b>{city.leads ? (100 * city.converted / city.leads).toFixed(1) + '%' : '—'}</b></span>
            <span>首次付费 <b>{city.firstPaying} 家</b></span>
            <span>推广实收 <b>{formatSaasAmount(city.cashCents)}</b></span>
          </div>
          <div className="cm-targets">{targets(city).map(t => <div key={t.name}>
            <span>{t.name} <b>{t.count}</b> / {t.goal || '未设目标'}</span>
            {t.goal && <><progress aria-label={city.city + t.name + '目标进度'} value={Math.min(t.count,t.goal)} max={t.goal} />
              <small>{(100*t.count/t.goal).toFixed(1)}%</small></>}
          </div>)}</div>
          {city.multipleCities && <small>多市账号 · 仅统计本市对账号目标的贡献</small>}
          {!!flags.length && <div className="cm-flags">{flags.map(f => <span key={f}>{warnings[f]}{f === 'overdue' && ' ' + city.overdue + ' 条'}</span>)}</div>}
        </div>
        <div className="cm-actions"><button className="cm-primary" onClick={() => edit({city})}>{city.own ? '记录意见' : '经营沟通'}</button>
          <button onClick={() => history(city.cityCode)}>查看记录</button></div>
      </> : <Link to="/reseller/city-recommendations">推荐市代</Link>}
    </article>)}
  </section>;
}

function Workspace({ admin }: { admin: boolean }) {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<Board>();
  const [attempt, setAttempt] = useState(0);
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const focus = params.get('entry');
  const cityCode = params.get('city');
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' } as const;
    const request = admin ? apiRequest<Entry[]>(headquarters, options).then(entries => ({ entries, cities: [], month: '', today: '' }))
      : apiRequest<Board>(portal, options);
    request.then(value => { if (!controller.signal.aborted) { setError(''); setData(value); } })
      .catch(e => { if (!controller.signal.aborted) { setError(message(e)); setData(undefined); } });
    return () => controller.abort();
  }, [attempt,admin]);
  const province = !!data?.cities.length;
  const view = admin ? 'admin' : params.get('view') || (focus || !province ? 'records' : 'cities');
  const entries = (data?.entries || []).filter(e => (!focus || e.id === focus) && (!cityCode || (!e.incoming && e.cityCode === cityCode)) &&
    (!pending || (e.kind !== 'NOTE' && !e.decision)));
  function navigate(next: Record<string,string>) { setParams(next); setPending(false); setNotice(''); }
  function refresh() { setData(undefined); setError(''); setAttempt(n => n+1); }
  return <div className="cm-workspace">
    <header><h1>{admin ? '市代调整建议' : province ? '市代经营管理' : data ? '经营提醒' : '经营管理'}</h1>
      <button disabled={!data && !error} onClick={refresh}>刷新</button></header>
    {error && <p role="alert">{error}</p>}
    {!error && !data && <p role="status">正在加载…</p>}
    {notice && <p role="status">{notice}</p>}
    {data && <>
      {province && <nav aria-label="市代经营视图">
        <button aria-pressed={view === 'cities'} onClick={() => navigate({})}>辖区经营</button>
        <button aria-pressed={view === 'records'} onClick={() => navigate({view: 'records'})}>沟通与建议</button>
      </nav>}
      {view === 'cities' && province ? <CityList data={data} edit={setEditor} history={city => navigate({view: 'records',city})} /> :
      <section className="cm-sheet">
        <div className="cm-filter"><h2>{admin ? '总部办理' : cityCode ? data.cities.find(c => c.cityCode === cityCode)?.city + '管理记录' : '沟通记录'}</h2>
          {(cityCode || focus) ? <button onClick={() => navigate({view:'records'})}>查看全部记录</button>
            : <button aria-pressed={pending} onClick={() => setPending(!pending)}>{pending ? '显示全部' : '只看待处理'}</button>}
        </div>
        {!entries.length && <p>{focus ? '记录已失效或超出当前辖区。' : '暂无相关记录。'}</p>}
        {entries.map(e => <article key={e.id} className="cm-entry">
          <div className="cm-filter"><h3>{e.province} / {e.city} · {e.incoming ? '收到提醒' : kinds[e.kind]}</h3>
            <strong>{e.decision ? decisions[e.decision] : e.kind === 'NOTE' ? '仅省代可见' : e.kind === 'PROPOSAL' ? '待总部办理' : '待市代反馈'}</strong>
          </div>
          <small>{stamp(e.createdAt)} · 省代 {e.sender} · 市代 {e.recipient}{!e.current && ' · 原辖区关系已失效'}</small>
          <p>{e.body}</p>
          {e.reply && <blockquote>{e.kind === 'PROPOSAL' ? '总部意见' : '市代反馈'} · {stamp(e.repliedAt!)}<p>{e.reply}</p></blockquote>}
          {!e.decision && (admin || e.incoming) && <button className="cm-primary" onClick={() => setEditor({entry:e})}>{admin ? '处理建议' : '反馈进展'}</button>}
        </article>)}
      </section>}
    </>}
    {editor && <ManagementDialog editor={editor} admin={admin} close={() => setEditor(undefined)}
      done={entry => { setEditor(undefined); navigate({entry}); setNotice(admin ? '处理结果已保存。' : '已保存，可在沟通记录中查看。'); refresh(); }} />}
  </div>;
}

export default function CityManagementPage({ admin = false }: { admin?: boolean }) {
  const navigate = useNavigate();
  const signOut = useAppStore(state => state.signOut);
  if (!admin) return <div className="reseller-content"><Workspace admin={false} /></div>;
  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="市代调整建议" onLogout={() => { signOut(); navigate('/admin/login', {replace:true}); }} />
    <main><AdminWorkspaceTabs group="saas" /><Workspace admin /></main>
  </div></div>;
}
