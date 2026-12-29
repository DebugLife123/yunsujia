import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { apiRequest } from '../services/authSession';
import { formatSaasAmount as money } from '../services/saasRevenue';
import { useAppStore } from '../stores/appStore';
import AdminResellerSettlements from './AdminResellerSettlements';
import './AdminPage.css';
import './AdminResellersPage.css';
import './ResellerPage.css';
import './ResellerContractsPage.css';
import './ResellerExitPage.css';

const base = '/api/v1/admin/resellers/exits';
const portal = '/api/v1/reseller/exit';
const states = { PENDING:'待总部审核', REJECTED:'已驳回', APPROVED:'待交接', SETTLING:'结算中', CLOSED:'已归档' };
const origins = { AGENT:'代理申请', HQ:'总部发起', EXPIRY:'合同到期' };
const actions = { REQUEST:'发起退出', APPROVE:'批准退出', REJECT:'驳回申请', TRANSFER:'按城市交接', HOLD:'全部交总部暂管',
  STATEMENT:'生成结算单', CLOSE:'完成退出并停用账号' };
const labels = {
  territories:'当前及未来辖区', contracts:'已签合同（含历史）', drafts:'草稿及待签合同', reminders:'未回复提醒与建议',
  companies:'待交接企业', leads:'待交接线索', renewals:'代理待审续费', orders:'订阅待处理或待收款',
  recharges:'待支付充值', unallocated:'实收待分账', withdrawals:'处理中提现', bills:'未结清账单',
  disputes:'未结异议', receipts:'退出期间待补回单',
};
type Action = keyof typeof actions;
type Partner = {id:string; name:string; code:string};
type Entry = {id:string; resellerId:string; state:keyof typeof states; origin:keyof typeof origins; revision:number; supplement:boolean};
type Item = {kind:string; id:string; name:string; city:string|null; revision:number; targetId:string|null; targetName:string|null};
type Log = {exitId:string; revision:number; action:Action; reason:string; companies:number; leads:number;
  earnedCents:number; paidCents:number; happenedAt:string};
type Data = {current:Entry|null; counts:Record<keyof typeof labels,number>; preview:Item[]; history:Log[];
  earnedCents:number; paidCents:number; balanceCents:number; availableCents:number; month:string};
const msg = (e:unknown) => e instanceof Error ? e.message : '请求失败，请刷新后重试';
const status = (entry?:Entry|null) => entry?.supplement ? '待补结算' : entry ? states[entry.state] : '未申请';

function CaseView({admin,partner,refresh}: {admin:boolean;partner?:Partner;refresh:()=>void}) {
  const url = admin ? base + '/partner/' + partner!.id : portal;
  const [data,setData] = useState<Data>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [intent,setIntent] = useState<Action>();
  const [reason,setReason] = useState('');
  const [expiry,setExpiry] = useState(false);
  const [finance,setFinance] = useState(false);
  const [financeRevision,setFinanceRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    apiRequest<Data>(url,{signal:abort.signal,cache:'no-store'}).then(setData)
      .catch(e => { if (!abort.signal.aborted) setError(msg(e)); });
    return () => abort.abort();
  },[url,financeRevision]);
  if (!data) return error ? <p role="alert">{error}</p> : <p role="status">正在核对业务和分成…</p>;
  const {current,counts:c,history,preview} = data;
  const state = current?.state;
  const statement = history.find(e => e.action==='STATEMENT' && e.exitId===current?.id);
  const changed = statement && statement.earnedCents!==data.earnedCents;
  const waiting = c.territories+c.drafts+c.renewals>0;
  const pending = c.orders+c.recharges+c.unallocated>0;
  const unpaid = data.balanceCents!==0 || c.withdrawals+c.bills+c.disputes+c.receipts>0;
  const batch = intent==='HOLD' || intent==='TRANSFER';
  const button = (action:Action,disabled=false) => <button key={action} type="button" disabled={busy||disabled}
    className={['REJECT','HOLD'].includes(action)?'':'rc-primary'}
    onClick={() => {setIntent(action); setReason(''); setError(''); setExpiry(false);}}>
    {action==='STATEMENT' && statement ? '生成补充结算单' : actions[action]}</button>;
  async function send() {
    if (busy || !intent || !reason.trim()) return;
    setBusy(true);
    setError('');
    try {
      const request = intent==='REQUEST';
      await apiRequest(request ? url : base+'/'+current!.id+'/actions',{method:'POST',
        body:JSON.stringify(request ? {reason,expiry} : {reason,action:intent,revision:current!.revision,preview:batch?preview:[]})});
      refresh();
    } catch (e) {setError(msg(e)); setBusy(false);}
  }
  return <div className="exit-case">
    <section className="rc-detail">
      <header><h2>{partner?.name || '我的退出申请'}</h2><strong>{status(current)}</strong></header>
      <p>{current && origins[current.origin]+' · '}整户退出涉及全部省市辖区。交接只改变服务关系，历史订单分成仍归原代理。</p>
      <div className="exit-ledger">
        {([['累计分成',data.earnedCents],['成功汇款',data.paidCents],['尚未支付',data.balanceCents],['可申请提现',data.availableCents]] as const)
          .map(([label,value])=><div key={label}>{label}<strong>{money(value)}</strong></div>)}
      </div>
      <div className="rc-tools">
        <Link to={admin?'/admin/resellers/contracts?partner='+partner!.id:'/reseller/contracts'}>核对合同</Link>
        <Link to={admin?'/admin/saas-settlements':'/reseller/revenue?view=settlements'}>{admin?'月结对账与回单':'查看结算与回单'}</Link>
        {admin && <Link to="/admin/subscription-orders">核对订阅订单</Link>}
        {admin && <Link to="/admin/recharge-orders">核对充值订单</Link>}
      </div>
      <h3>退出清单</h3>
      <dl className="exit-counts">{(Object.keys(labels) as (keyof typeof labels)[]).map(key=>
        <div key={key}><dt>{labels[key]}</dt><dd>{c[key]}</dd></div>)}</dl>
      {state==='PENDING' && <p className="rc-period">{waiting?'请先处理待签合同、草稿及代理续费，并等全部辖区最后有效日结束。':'等待总部审核。批准后，不再允许新增合同和辖区。'}</p>}
      {state==='APPROVED' && <p className="rc-period">{preview.length || c.companies+c.leads ? '待总部交接企业和线索。无唯一有效市代的记录由总部暂管。' :
        pending ? '请先处理未完订单和待分账实收，再生成结算单。' : '业务交接已完成，待总部生成最终结算单。'}</p>}
      {(state==='SETTLING'||changed) && <p className="rc-period">{changed ? '历史订单新增收益，请生成补充结算单。' :
        pending || unpaid ? '请核清订单、分成、提现、账单、异议和回单。未到结算日的收益保留至月结。' : '清单已核清，等待总部确认归档。'}</p>}
      {admin && state==='APPROVED' && preview.length>0 && <div className="exit-preview">
        <h3>交接预览 · {preview.length} 条</h3>
        {preview.map(item=><div key={item.kind+item.id}>
          <span>{item.kind==='COMPANY'?'企业':'线索'} · {item.city || '地区待核对'} · {item.name}</span>
          <strong>→ {intent==='HOLD'?'总部暂管':item.targetName||'总部暂管'}</strong>
        </div>)}
      </div>}
      <div className="rc-tools">
        {(!state || state==='REJECTED') && button('REQUEST')}
        {admin && state==='PENDING' && <>{button('APPROVE',waiting)}{button('REJECT')}</>}
        {admin && state==='APPROVED' && (preview.length ? <>{button('TRANSFER',!preview.some(i=>i.targetId))}{button('HOLD')}</> : button('STATEMENT',pending))}
        {admin && changed && button('STATEMENT',pending)}
        {admin && state==='SETTLING' && !changed && button('CLOSE',pending||unpaid)}
      </div>
      {intent && <form onSubmit={e=>{e.preventDefault(); void send();}}>
        <h3 className="rc-wide">{actions[intent]}</h3>
        {admin && intent==='REQUEST' && c.contracts>0 && !c.territories && <label className="rc-wide">
          <select aria-label="发起方式" value={expiry?'EXPIRY':'HQ'} onChange={e=>setExpiry(e.target.value==='EXPIRY')}>
            <option value="HQ">总部发起</option><option value="EXPIRY">合同到期退出</option>
          </select></label>}
        {batch && <p className="rc-wide">本次将交接 {c.companies} 家企业和 {c.leads} 条线索，请确认上方接收方。</p>}
        {intent==='CLOSE' && <p className="rc-wide">确认后将停用代理账号并结束登录，历史合同、账单和交接记录保留。</p>}
        {intent==='STATEMENT' && <p className="rc-wide">本次核对未付 {money(data.balanceCents)}。总部仍须按月结审批并线下汇款。</p>}
        <label className="rc-wide">处理说明<textarea required maxLength={300} value={reason} onChange={e=>setReason(e.target.value)} /></label>
        <button type="button" disabled={busy} onClick={()=>{setIntent(undefined);setError('');}}>取消</button>
        <button type="submit" className="rc-primary" disabled={busy||!reason.trim()}>{busy?'提交中…':'确认'+actions[intent]}</button>
      </form>}
      {error && <p role="alert">{error}</p>}
    </section>
    {admin && state==='SETTLING' && <section className="rc-detail">
      <button onClick={()=>setFinance(!finance)} aria-expanded={finance}>{finance?'收起':'办理'}月结 · {data.month}</button>
      {finance && <AdminResellerSettlements resellerId={partner!.id} initialMonth={data.month} onChange={()=>setFinanceRevision(n=>n+1)} />}
    </section>}
    {history.length>0 && <section className="rc-detail"><h3>处理记录与结算单</h3>
      {history.map(event=><article key={event.exitId+event.revision}>
        <header><strong>{actions[event.action]}</strong><time>{new Date(event.happenedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}</time></header>
        {event.action==='STATEMENT' && <p className="rc-period">第 {event.revision} 版 · 累计分成 {money(event.earnedCents)} · 已汇 {money(event.paidCents)} · 出单时未付 {money(event.earnedCents-event.paidCents)}</p>}
        {['HOLD','TRANSFER'].includes(event.action) && <span>企业 {event.companies} 家 · 线索 {event.leads} 条 · </span>}
        {event.reason}
      </article>)}
    </section>}
  </div>;
}

function Workspace({admin}: {admin:boolean}) {
  const [params,setParams] = useSearchParams();
  const [attempt,setAttempt] = useState(0);
  const [error,setError] = useState('');
  const [partners,setPartners] = useState<Partner[]>([]);
  const [entries,setEntries] = useState<Entry[]>([]);
  const [search,setSearch] = useState('');
  const refresh = () => setAttempt(n=>n+1);
  useEffect(()=>{
    if (!admin) return;
    const ac=new AbortController();
    const options={signal:ac.signal,cache:'no-store'} as const;
    Promise.all([apiRequest<Partner[]>('/api/v1/admin/resellers',options),apiRequest<Entry[]>(base,options)])
      .then(([people,rows])=>{if (!ac.signal.aborted) {setPartners(people);setEntries(rows);setError('');}})
      .catch(e=>{if (!ac.signal.aborted) setError(msg(e));});
    return ()=>ac.abort();
  },[attempt,admin]);
  const latest=new Map(entries.slice().reverse().map(e=>[e.resellerId,e]));
  const task=(id:string)=>{
    const e=latest.get(id);
    return e && (e.supplement || !['CLOSED','REJECTED'].includes(e.state)) ? 1 : 0;
  };
  const rows=partners.filter(p=>(p.name+p.code+status(latest.get(p.id))).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>task(b.id)-task(a.id));
  const focus=params.get('partner');
  const selected=focus && !search ? rows.find(p=>p.id===focus) : rows.find(p=>p.id===focus) || rows[0];
  function saved() {
    if (selected) {setParams({partner:selected.id},{replace:true}); setSearch('');}
    refresh();
  }
  return <div className="rc-page">
    <header><h1>退出交接</h1><button onClick={refresh}>刷新清单</button></header>
    {error && <p role="alert">{error}</p>}
    {admin ? <>
      <div className="rc-tools"><input type="search" aria-label="筛选代理" placeholder="代理名称、编号或处理状态" value={search}
        onChange={e=>setSearch(e.target.value)} /><span>待处理 {partners.filter(p=>task(p.id)).length} 家</span></div>
      <div className="rc-archive">
        <nav aria-label="代理清单">{rows.map(p=><button key={p.id} aria-pressed={p===selected} onClick={()=>setParams({partner:p.id})}>
          <span>{p.code}<b>{status(latest.get(p.id))}</b></span><strong>{p.name}</strong>
        </button>)}</nav>
        {selected ? <CaseView key={selected.id+attempt} admin partner={selected} refresh={saved} /> : <p>暂无匹配代理。</p>}
      </div></> : <CaseView key={attempt} admin={false} refresh={refresh} />}
  </div>;
}

export default function ResellerExitPage({admin=false}:{admin?:boolean}) {
  const navigate=useNavigate();
  const signOut=useAppStore(state=>state.signOut);
  if (!admin) return <div className="reseller-content"><Workspace admin={false} /></div>;
  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="退出交接" onLogout={()=>{signOut();navigate('/admin/login',{replace:true});}} />
    <main><AdminWorkspaceTabs group="saas" /><Workspace admin /></main>
  </div></div>;
}
