import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import SaasRegionFields from '../components/SaasRegionFields';
import { apiDownload, apiRequest, currentAccessToken } from '../services/authSession';
import { apiUrl } from '../services/apiBase';
import { shanghaiDay } from '../services/resellerFollowUp';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './ResellerPage.css';
import './ResellerContractsPage.css';

const adminPath = '/api/v1/admin/resellers/contracts';
const portalPath = '/api/v1/reseller/contracts';
const statuses = {
  DRAFT: '草稿', PENDING: '待签署', SCHEDULED: '待生效', ACTIVE: '生效中',
  EXPIRING: '即将到期', EXPIRED: '已到期', ENDING: '即将提前终止', TERMINATED: '已提前终止', VOID: '已作废',
};
const kinds = { STAMPED: '盖章合同', LICENSE: '营业执照', AUTHORIZATION: '授权书', SUPPLEMENT: '补充协议' };
const actions = { CREATE: '新建合同', EDIT: '修改草稿', RENEW: '续签合同', SUBMIT: '提交待签署', RETURN: '退回草稿',
  SIGN: '登记签约', VOID: '作废草稿', TERMINATE: '提前终止', UPLOAD: '上传附件' };
type Operation = keyof typeof actions;
type Partner = { id: string; name: string; code: string };
type Agreement = {
  id: string; resellerId: string; resellerCode: string; resellerName: string; number: string; subject: string;
  legalName: string; contact: string; phone: string; creditCode: string; province: string; provinceCode: string;
  city: string | null; cityCode: string | null; startsOn: string; endsOn: string; signedOn: string | null;
  status: keyof typeof statuses; reason: string | null; terminatedOn: string | null; previousId: string | null;
  previousNumber: string | null; renewalNumber: string | null; revision: number; reminder: string | null;
  payoutHolder: string | null; payoutBank: string | null; payoutTail: string | null; payoutReference: string | null;
};
type Attachment = { id: string; contractId: string; kind: keyof typeof kinds; version: number; name: string; uploadedAt: string };
type Archive = { contracts: Agreement[]; files: Attachment[] };
type Territory = { id: string; provinceCode: string; cityCode: string | null; effectiveFrom: string; effectiveUntil: string | null; contractId: string | null; regionConfirmed: boolean };
type Intent = { op: Operation; row?: Agreement; territory?: Territory };
const message = (err: unknown) => err instanceof Error ? err.message : '操作失败，请重试。';
const regionName = (row: Agreement) => row.province + (row.city ? ' / ' + row.city + ' · 市级' : ' · 省级');
function shift(date: string, days: number) {
  const day = new Date(date + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0,10);
}

function DraftFields({ row, op, partners, initial, territory }: Intent & { partners: Partner[]; initial: string }) {
  const renew = op === 'RENEW';
  const fixed = renew || !!row?.previousId;
  const [level, setLevel] = useState((row || territory) && !(row?.cityCode || territory?.cityCode) ? 'PROVINCE' : 'CITY');
  const [region, setRegion] = useState({ province: row?.provinceCode || territory?.provinceCode || '', city: row?.cityCode || territory?.cityCode || '' });
  const start = renew && row ? shift(row.endsOn,1) : row?.startsOn || territory?.effectiveFrom || shanghaiDay.format();
  return <>
    {renew && row && <p className="rc-wide">续签自 {start} 起。请填写新编号和截止日，原合同及其附件继续保留。</p>}
    <label className="rc-wide">签约代理{row ? <strong>{row.resellerName} · {row.resellerCode}</strong> :
      <select name="resellerId" required defaultValue={initial}><option value="">选择代理</option>
        {partners.map(p => <option key={p.id} value={p.id}>{p.name} · {p.code}</option>)}</select>}</label>
    <label>合同编号<input name="number" required maxLength={80} defaultValue={renew ? '' : row?.number} /></label>
    <label>代理主体全称<input name="subject" required maxLength={160} defaultValue={row?.subject} /></label>
    <label>统一社会信用代码<input name="creditCode" required pattern="[A-Za-z0-9]{18}" maxLength={18} placeholder="18 位字母及数字" defaultValue={row?.creditCode} /></label>
    <label>法定代表人<input name="legalName" required maxLength={60} defaultValue={row?.legalName} /></label>
    <label>联系人<input name="contact" required maxLength={60} defaultValue={row?.contact} /></label>
    <label>联系方式<input name="phone" required maxLength={60} defaultValue={row?.phone} /></label>
    {fixed && row ? <strong className="rc-wide">{regionName(row)}</strong> : <>
      <label className="rc-wide">授权级别<select value={level} onChange={e => { setLevel(e.target.value); setRegion({ ...region, city:'' }); }}>
        <option value="CITY">市级代理</option><option value="PROVINCE">省级代理</option></select></label>
      <SaasRegionFields value={region} onChange={setRegion} cityRequired={level === 'CITY'} />
    </>}
    <label>生效日期<input name="startsOn" type="date" min="2000-01-01" max="9999-12-31" required readOnly={fixed} defaultValue={start} /></label>
    <label>截止日期（含当天）<input name="endsOn" type="date" min={fixed ? start : '2000-01-01'} max="9999-12-31" required defaultValue={renew ? '' : row?.endsOn || territory?.effectiveUntil || ''} /></label>
    <p className="rc-wide">保存草稿不会新增授权。补录已有辖区时，填写原代理、辖区、生效日和已设置的截止日。原辖区未设截止日时，签约登记会按本合同设置。</p>
  </>;
}

function Editor({ intent, partners, initial, close, saved }: {
  intent: Intent; partners: Partner[]; initial: string; close: () => void; saved: (id: string) => void;
}) {
  const { row, op } = intent;
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  const editing = ['CREATE','EDIT','RENEW'].includes(op);
  const today = shanghaiDay.format();
  useEffect(() => {
    const modal = ref.current!;
    modal.showModal();
    return () => modal.close();
  },[]);
  async function submit(form: HTMLFormElement) {
    if (busy) return;
    setBusy(true);
    setError('');
    const fields = new FormData(form);
    const base = adminPath + '/' + row?.id;
    try {
      if (editing) {
        const fixed = op === 'RENEW' || !!row?.previousId;
        const request = {
          number: fields.get('number'), subject: fields.get('subject'), legalName: fields.get('legalName'),
          contact: fields.get('contact'), phone: fields.get('phone'), creditCode: fields.get('creditCode'),
          startsOn: fields.get('startsOn'), endsOn: fields.get('endsOn'), resellerId: row?.resellerId || fields.get('resellerId'),
          provinceCode: fixed ? row?.provinceCode : fields.get('province'),
          cityCode: fixed ? row?.cityCode : fields.get('city') || null,
          previousId: op === 'RENEW' ? row?.id : row?.previousId, revision: row?.revision || 0,
        };
        saved(await apiRequest<string>(op === 'EDIT' ? base : adminPath, {
          method: op === 'EDIT' ? 'PUT' : 'POST', body: JSON.stringify(request),
        }));
      } else if (op === 'UPLOAD' && row) {
        fields.set('revision',String(row.revision));
        const response = await fetch(apiUrl(base + '/files'), { method:'POST', body: fields,
          headers: { Authorization: 'Bearer ' + currentAccessToken() } });
        if (!response.ok) throw new Error((await response.json()).message || '上传失败');
        saved(row.id);
      } else if (row) {
        saved(await apiRequest<string>(base + '/actions', { method:'POST',body:JSON.stringify({
          ...Object.fromEntries(fields),action:op,revision:row.revision,
        }) }));
      }
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <dialog ref={ref} aria-labelledby="rc-heading" onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header><h2 id="rc-heading">{actions[op]}</h2><button disabled={busy} onClick={close}>关闭</button></header>
    {row && <p>{row.number} · {row.resellerName} · {regionName(row)}<br />{row.startsOn} 至 {row.endsOn}</p>}
    <form onSubmit={e => { e.preventDefault(); void submit(e.currentTarget); }}>
      {editing && <DraftFields {...intent} partners={partners} initial={initial} />}
      {op === 'SIGN' && row && <>
        <label className="rc-wide">实际签订日期<input type="date" name="date" required min="2000-01-01" max={today < row.endsOn ? today : row.endsOn} /></label>
        <p className="rc-wide">请核对已签署原件。确认后将按合同日期启用或绑定辖区，保存当前财务收款资料快照。该代理可以下载本合同全部附件版本。</p>
      </>}
      {op === 'TERMINATE' && row && <>
        <label className="rc-wide">最后有效日<input type="date" name="date" required min={today} max={shift(row.endsOn,-1)} /></label>
        <p className="rc-wide">次日起停止该辖区的新授权。历史订单归属和已入账收益保留。请核实生效日期，提交后不能直接撤回。</p>
      </>}
      {(op === 'VOID' || op === 'TERMINATE') && <label className="rc-wide">办理原因<textarea name="reason" rows={3} maxLength={400} required /></label>}
      {op === 'UPLOAD' && <>
        <label className="rc-wide">资料类型<select name="kind">{Object.entries(kinds).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="rc-wide">PDF、JPG 或 PNG<input name="file" type="file" accept="application/pdf,image/jpeg,image/png" required /></label>
        <p className="rc-wide">上传后保留历史版本。签约代理可下载已签合同的每个版本，请核对文件和签约主体。</p>
      </>}
      {error && <p className="rc-wide" role="alert">{error}</p>}
      <button disabled={busy} className="rc-primary rc-wide">{busy ? '保存中…' : editing ? '保存草稿' : '确认' + actions[op]}</button>
    </form>
  </dialog>;
}

function Details({ row, admin, files, edit }: { row: Agreement; admin: boolean; files: Attachment[]; edit: (intent: Intent) => void }) {
  const [error,setError] = useState('');
  const [reading,setReading] = useState(false);
  const today = shanghaiDay.format();
  async function download(file: Attachment) {
    setReading(true);
    setError('');
    try {
      const blob = await apiDownload((admin ? adminPath : portalPath) + '/files/' + file.id);
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = file.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href),1000);
    } catch (e) { setError(message(e)); } finally { setReading(false); }
  }
  const operations: Operation[] = [];
  if (row.status === 'DRAFT') operations.push('EDIT','SUBMIT','VOID');
  if (row.status === 'PENDING') operations.push('SIGN','RETURN','VOID');
  if (['ACTIVE','EXPIRING','EXPIRED'].includes(row.status) && !row.renewalNumber && row.endsOn < '9999-12-31' && shift(row.endsOn,1) >= today) operations.push('RENEW');
  if (['ACTIVE','EXPIRING'].includes(row.status) && !row.renewalNumber && row.endsOn > today) operations.push('TERMINATE');
  return <section className="rc-detail">
    <header><h2>{row.number}</h2><strong>{statuses[row.status]}</strong></header>
    <p>{row.resellerName} · {row.resellerCode} · {regionName(row)}</p>
    <div className="rc-period"><span>合同有效期</span><b>{row.startsOn} 至 {row.endsOn}</b>
      {row.terminatedOn && <strong>提前终止，最后有效日 {row.terminatedOn}</strong>}</div>
    {row.reason && <p>办理原因　{row.reason}</p>}
    {row.previousNumber && <p>原合同　{row.previousNumber}</p>}
    {row.renewalNumber && <p>续签单　{row.renewalNumber}</p>}
    {row.status === 'EXPIRED' && admin && !row.renewalNumber && shift(row.endsOn,1)<today && <p>已错过无缝续签日期。请新建合同，从实际重新授权日开始。</p>}
    <dl>{[['签约主体',row.subject],['统一社会信用代码',row.creditCode],['法定代表人',row.legalName],
      ['联系人',row.contact],['联系方式',row.phone],['签订日期',row.signedOn || '未登记']].map(([label,value]) =>
        <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {row.signedOn && <p>签约收款资料　{row.payoutTail ? [row.payoutHolder,row.payoutBank,'尾号 '+row.payoutTail,row.payoutReference].join(' · ') : '登记签约时尚未配置'}</p>}
    {admin && <div className="rc-tools">{operations.map(op => <button key={op} className={op === 'SIGN' || op === 'RENEW' ? 'rc-primary' : ''}
      onClick={() => edit({op,row})}>{actions[op]}</button>)}</div>}
    <header className="rc-files"><h3>合同附件 · {files.length}</h3>
      {admin && row.status !== 'VOID' && <button onClick={() => edit({op:'UPLOAD',row})}>上传附件</button>}</header>
    {!files.length && <p>暂无附件</p>}
    {files.map(file => <div className="rc-file" key={file.id}><div><b>{kinds[file.kind]} · V{file.version}</b>
      <small>{file.name} · {shanghaiDay.format(new Date(file.uploadedAt))}</small></div>
      <button disabled={reading} onClick={() => void download(file)}>下载</button></div>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}

function ArchiveView({ admin }: { admin: boolean }) {
  const [params,setParams] = useSearchParams();
  const partner = params.get('partner') || '';
  const focus = params.get('id');
  const territoryId = params.get('territory');
  useEffect(() => {
    if (!admin || !partner || !territoryId) return;
    const controller = new AbortController();
    void apiRequest<Territory[]>('/api/v1/admin/resellers/' + encodeURIComponent(partner) + '/territories', {signal:controller.signal})
      .then(rows => {
        if (controller.signal.aborted) return;
        const item = rows.find(t => t.id === territoryId);
        if (item?.contractId) setParams({id:item.contractId}, {replace:true});
        else if (item?.regionConfirmed) setIntent({op:'CREATE',territory:item});
        else setError('原辖区已变化，请返回代理管理核对。');
      }).catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => controller.abort();
  },[admin,partner,territoryId,setParams]);
  const [data,setData] = useState<Archive>();
  const [partners,setPartners] = useState<Partner[]>([]);
  const [intent,setIntent] = useState<Intent>();
  const [error,setError] = useState('');
  const [attempt,setAttempt] = useState(0);
  const [search,setSearch] = useState('');
  const [filter,setFilter] = useState('');
  const [notice,setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const options = {signal:controller.signal,cache:'no-store'} as const;
    Promise.all([apiRequest<Archive>(admin ? adminPath : portalPath,options),
      admin ? apiRequest<Partner[]>('/api/v1/admin/resellers',options) : Promise.resolve([])]).then(([archive,people]) => {
        if (!controller.signal.aborted) {setData(archive); setPartners(people);}
      }).catch(e => {if (!controller.signal.aborted) setError(message(e));});
    return () => controller.abort();
  },[admin,attempt]);
  function refresh() { setError(''); setData(undefined); setAttempt(v => v+1); }
  const items = data?.contracts.filter(c => (!partner || c.resellerId === partner) &&
    (!filter || (filter === 'DUE' ? ['90','30','7'].includes(c.reminder || '') : c.status === filter)) &&
    [c.subject,c.resellerName,c.number,c.resellerCode,c.city,c.province].join(' ').toLowerCase().includes(search.trim().toLowerCase())) || [];
  const current = items.find(c => c.id === focus) || items[0];
  function saved(id: string) {
    setSearch(''); setFilter(''); setParams({id}); setIntent(undefined); setNotice('合同档案已更新。'); refresh();
  }
  return <div className="rc-page">
    <header><h1>{admin ? '代理合同' : '我的合同'}</h1><button onClick={refresh}>刷新</button>
      {admin && <button className="rc-primary" disabled={!data} onClick={() => setIntent({op:'CREATE'})}>新建合同</button>}</header>
    {error && <p role="alert">{error}</p>}
    {!data && !error && <p role="status">正在读取合同…</p>}
    {data && <>
      {notice && <p role="status">{notice}</p>}
      {admin && partner && <p>已筛选代理　{partners.find(p => p.id===partner)?.name}　<button onClick={() => setParams({})}>显示全部代理</button></p>}
      <div className="rc-tools">
        <input aria-label="搜索合同" type="search" placeholder="合同编号、代理、主体或地区" value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="合同状态" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">全部状态</option><option value="DUE">到期提醒</option>
          {Object.entries(statuses).filter(([k]) => admin || !['DRAFT','PENDING','VOID'].includes(k)).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
        </select><span>共 {items.length} 份</span>
      </div>
      {items.length && current ? <div className="rc-archive">
        <nav aria-label="合同列表">{items.map(row => <button key={row.id} aria-pressed={row.id === current.id}
          onClick={() => {setParams({id:row.id,...(partner && {partner})}); setNotice('');}}>
          <span>{row.number} <b>{statuses[row.status]}</b></span>
          <strong>{row.resellerName}</strong><small>{regionName(row)} · 截至 {row.terminatedOn || row.endsOn}</small>
          {['90','30','7'].includes(row.reminder || '') && <em>{row.reminder} 天内到期</em>}
        </button>)}</nav>
        <Details key={current.id} row={current} admin={admin} files={data.files.filter(f => f.contractId===current.id)} edit={setIntent} />
      </div> : <p>当前范围没有合同。{admin ? '可调整筛选条件或新建合同。' : '总部登记签约后，合同将在这里显示。'}</p>}
    </>}
    {intent && data && <Editor intent={intent} partners={partners} initial={partner} close={() => { setIntent(undefined); if (territoryId) setParams({partner},{replace:true}); }} saved={saved} />}
  </div>;
}

export default function ResellerContractsPage({admin=false}: {admin?:boolean}) {
  const navigate = useNavigate();
  const signOut = useAppStore(state => state.signOut);
  if (!admin) return <div className="reseller-content"><ArchiveView admin={false} /></div>;
  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="代理合同" onLogout={() => {signOut(); navigate('/admin/login',{replace:true});}} />
    <main><AdminWorkspaceTabs group="saas" /><ArchiveView admin /></main>
  </div></div>;
}
