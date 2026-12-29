import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { apiRequest } from '../services/authSession';
import { shanghaiDay } from '../services/resellerFollowUp';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './ResellerPage.css';
import './SalesLeadsPage.css';

const path = '/api/v1/saas/leads';
const stages: Record<string, string> = {
  NEW: '新线索', CONTACTED: '已联系', INTERESTED: '有意向', DEMO: '已演示', QUOTE: '待报价',
  WAITING: '待注册', LOST: '无意向', CLOSED: '已关闭',
};
const progress: Record<string, string> = { ...stages, REGISTERED: '已注册', CERTIFIED: '已认证', PAID: '已付费' };
const sources: Record<string, string> = { DIRECT: '自主拓展', REFERRAL: '推广码或链接', HQ: '总部分配', RECOMMENDATION: '市代推荐', OTHER: '其他' };
const actions: Record<string, string> = { PHONE: '电话', WECHAT: '微信', VISIT: '拜访', ONLINE: '线上演示', OTHER: '其他', LINK: '关联注册企业', ASSIGN: '派给当地市代', RELEASE: '收回总部', CREATE: '新建线索' };
type City = { code: string; province: string; city: string; owner: string | null; provincial?: boolean };
type Counts = { total: number; overdue: number; registered: number; paid: number };
type Lead = {
  id: string; revision: number; name: string; contact: string; phone: string; wechat?: string; companySize?: string;
  source: string; plan?: string; expectedOn?: string; note?: string; progress: string; ownerName?: string;
  province: string; city: string; cityCode: string; nextOn?: string; convertedAt?: string; activeOwner: boolean; progressOnly?: boolean;
};
type Board = Counts & { cities: City[]; summaries: (Counts & { province: string; city: string })[]; items: Lead[]; today: number };
type HistoryItem = { action: string; stage: string; note: string; nextOn?: string; happenedAt: string; owner?: string };
const message = (e: unknown) => e instanceof Error ? e.message : '操作未完成，请重试';
const options = (data: Record<string, string>) => Object.entries(data).map(([v, label]) => <option key={v} value={v}>{label}</option>);
const rate = (row: Counts) => row.total ? (100 * row.paid / row.total).toFixed(1) + '%' : '—';

function LeadDialog({ lead, cities, admin, close, saved }: {
  lead: Lead | null; cities: City[]; admin: boolean; close: () => void; saved: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [action, setAction] = useState(lead?.progressOnly ? 'ASSIGN' : 'PHONE');
  const [stage, setStage] = useState(lead?.progress === 'NEW' ? 'CONTACTED' : lead?.progress || 'NEW');
  const [city, setCity] = useState(lead?.cityCode || (cities.length === 1 ? cities[0].code : ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const destination = cities.find(c => c.code === city);
  const owner = destination?.owner;
  const dispatch = lead?.progressOnly && !lead.ownerName && owner && !['CLOSED','LOST'].includes(lead.progress);
  const following = !['ASSIGN', 'RELEASE', 'LINK'].includes(action);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const controller = new AbortController();
    if (lead) void apiRequest<HistoryItem[]>(path + '/' + lead.id + '/history', { signal: controller.signal })
      .then(setHistory).catch(e => { if (!controller.signal.aborted) setError(message(e)); });
    return () => { controller.abort(); dialog.close(); };
  }, [lead]);

  async function submit(form: HTMLFormElement) {
    const fields = new FormData(form);
    const input = Object.fromEntries([...fields].map(([key, value]) => [key, String(value).trim() || null]));
    const body = lead ? { ...input, revision: lead.revision } : { ...input, assign: fields.has('assign') };
    setBusy(true);
    setError('');
    try {
      await apiRequest(lead ? path + '/' + lead.id + '/events' : path, { method: 'POST', body: JSON.stringify(body) });
      saved();
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  }

  return <dialog ref={ref} className="lead-dialog" aria-labelledby="lead-title" onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <header><h2 id="lead-title">{lead?.name || '新增客户线索'}</h2><button disabled={busy} onClick={close}>关闭</button></header>
    {lead && <div className="lead-detail">
      <strong>{progress[lead.progress]} · {lead.province} / {lead.city} · {lead.ownerName || '总部待派发'}</strong>
      <p>{lead.contact}　{lead.phone}　{lead.wechat && '微信 ' + lead.wechat}</p>
      <p>{[sources[lead.source], lead.companySize, lead.plan, lead.expectedOn && '预计成交 ' + lead.expectedOn].filter(Boolean).join(' · ')}</p>
      {lead.note && <p>{lead.note}</p>}
    </div>}
    {lead?.progressOnly && <p>省代自录线索 · {lead.ownerName ? '可查看跟进时间与转化阶段，跟进内容由负责人保管。' : owner ? '可派给本市负责人。' : '暂无唯一有效市代，待市代生效后再派发。'}</p>}
    {!lead?.convertedAt && (!lead?.progressOnly || dispatch) && <form onSubmit={e => { e.preventDefault(); void submit(e.currentTarget); }}>
      {!lead ? <>
        <label className="lead-wide">企业全称<input required name="name" maxLength={120} placeholder="请按预计注册名称填写" /></label>
        <label>联系人<input required name="contact" maxLength={60} /></label>
        <label>联系电话<input required type="tel" name="phone" maxLength={30} /></label>
        <label>所在城市<select required name="cityCode" value={city} onChange={e => setCity(e.target.value)}>
          <option value="">选择城市</option>{cities.map(c => <option key={c.code} value={c.code}>{c.province} / {c.city}</option>)}
        </select></label>
        <label>来源<select name="source">{options(Object.fromEntries(Object.entries(sources).filter(([k]) => admin || k !== 'HQ')))}</select></label>
        {(admin || destination?.provincial) && city && <label key={city} className="lead-wide lead-assign"><input type="checkbox" name="assign" disabled={!owner} />
          {owner ? '派给当地市代 · ' + owner : '暂无唯一有效市代，留在总部待分配'}</label>}
        <label>微信（选填）<input name="wechat" maxLength={80} /></label>
        <label>企业规模（选填）<input name="companySize" maxLength={40} /></label>
        <label>意向套餐（选填）<input name="plan" maxLength={60} /></label>
        <label>预计成交日（选填）<input type="date" name="expectedOn" /></label>
      </> : <>
        <label>跟进方式或操作<select name="action" value={action} onChange={e => setAction(e.target.value)}>
          {Object.entries(actions).filter(([k]) => lead.progressOnly ? k === 'ASSIGN' : k !== 'CREATE' && (k !== 'ASSIGN' || (admin && !lead.activeOwner && owner))
            && (k !== 'RELEASE' || (admin && lead.ownerName))).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
        {following && <label>销售阶段<select name="stage" value={stage} onChange={e => setStage(e.target.value)}>{options(stages)}</select></label>}
        {!following && <p className="lead-wide">{action === 'LINK' ? '核对同城同名企业后关联，关联后请在企业管理中跟进。此操作不改变服务归属和分成。'
          : action === 'ASSIGN' ? '将线索和跟进记录交给 ' + owner : '收回后，原市代将无法查看该线索。'}</p>}
      </>}
      {following && !['LOST', 'CLOSED'].includes(stage) && <label>下次联系日（选填）<input type="date" name="nextOn" defaultValue={lead?.nextOn || ''} /></label>}
      <label className="lead-wide">{lead ? following ? '跟进内容及客户反馈' : '操作说明' : '客户需求（选填）'}
        <textarea required={!!lead} name="note" maxLength={600} rows={3} /></label>
      <button disabled={busy} className="lead-primary">{busy ? '保存中…' : lead ? following ? '保存跟进' : actions[action] : '保存线索'}</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {lead && <section><h3>跟进记录</h3>
      <ol>{history.map((event, index) => <li key={index}>
        <small>{new Date(event.happenedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })} · {event.owner || '总部'}</small>
        <p><b>{actions[event.action]} · {progress[event.stage]}</b>　{event.note}</p>
        {event.nextOn && <small>下次联系 {event.nextOn}</small>}
      </li>)}</ol>
    </section>}
  </dialog>;
}

function LeadBoard({ admin }: { admin: boolean }) {
  const [board, setBoard] = useState<Board>();
  const [selected, setSelected] = useState<Lead | null | undefined>();
  const [filter, setFilter] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    return { search: '', stage: query.get('stage') === 'NEW' ? 'NEW' : '',
      due: ['today', 'overdue', 'unassigned', 'mine', 'due'].includes(query.get('due') || '') ? query.get('due')! : '', page: 1 };
  });
  const [refresh, setRefresh] = useState(0);
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(true);
  const today = shanghaiDay.format(new Date());
  const query = new URLSearchParams({ ...filter, page: String(filter.page) }).toString();
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setFailed('');
    void apiRequest<Board>(path + '?' + query, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setBoard(data);
    }).catch(e => {
      if (!controller.signal.aborted) { setBoard(undefined); setFailed(message(e)); }
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [query, refresh]);
  const change = (f: Partial<typeof filter>) => setFilter(previous => ({ ...previous, page: 1, ...f }));
  const provincial = board?.cities.some(c => c.provincial) || board?.items.some(l => l.progressOnly);
  const detail = admin || !!board?.cities.length;
  return <div className="lead-board" aria-busy={busy}>
    <header><h1>客户线索</h1><button disabled={busy} onClick={() => setRefresh(refresh + 1)}>刷新</button>
      {board && detail && <button className="lead-primary" disabled={busy} onClick={() => setSelected(null)}>新增线索</button>}</header>
    {failed && <p role="alert">{failed}</p>}
    {!!board?.summaries.length && <section>
      <h2>辖区拓展汇总</h2>
      <div className="lead-scroll"><table><thead><tr>{['城市','线索','逾期','已注册','已付费','付费转化率'].map(h => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{board.summaries.map(row => <tr key={row.province + row.city}><td>{row.province} / {row.city}</td>
          <td>{row.total}</td><td>{row.overdue}</td><td>{row.registered}</td><td>{row.paid}</td><td>{rate(row)}</td></tr>)}</tbody></table></div>
    </section>}
    {board && !detail && !board.summaries.length && <p>暂无可录入线索的有效辖区，请联系总部核对合同。</p>}
    {board && detail && <section>
      <h2>{admin ? '全国线索' : provincial ? '我提供或负责的线索' : '我负责的线索'}</h2>
      <form className="lead-filter" onSubmit={e => { e.preventDefault(); change({ search: String(new FormData(e.currentTarget).get('search') || '') }); }}>
        <input aria-label="搜索线索" name="search" maxLength={120} placeholder="企业、联系人、电话或地区" />
        <button>搜索</button>
        <select aria-label="销售阶段" value={filter.stage} onChange={e => change({ stage: e.target.value })}><option value="">全部阶段</option>{options(progress)}</select>
        <select aria-label="联系日期" value={filter.due} onChange={e => change({ due: e.target.value })}>
          <option value="">全部线索</option><option value="overdue">已逾期</option><option value="today">今天待联系</option>
          <option value="week">七天内（含今天）</option>{(admin || provincial) && <option value="unassigned">待分配</option>}
          {!admin && <><option value="mine">由我跟进</option><option value="due">我今天及逾期待联系</option></>}
        </select>
      </form>
      <p className="lead-summary" role="status">{busy ? '正在更新…' : `共 ${board.total} 条　逾期 ${board.overdue}　今天待联系 ${board.today}　已注册 ${board.registered}　已付费 ${board.paid}　付费转化率 ${rate(board)}`}</p>
      {board.items.map(row => <article key={row.id} data-due={row.nextOn && row.nextOn <= today ? row.nextOn === today ? 'today' : 'overdue' : undefined}>
        <div><b>{row.name}</b><small>{row.city} · {sources[row.source]}{(admin || row.progressOnly) && ' · ' + (row.ownerName ? row.ownerName + (row.activeOwner ? '' : '（辖区已变更）') : '待分配')}</small></div>
        <div>{row.contact}<small>{row.phone}</small></div>
        <div>{progress[row.progress]}<small>{row.plan || '未定套餐'}</small></div>
        <time>{row.nextOn ? (row.nextOn < today ? '逾期 · ' : row.nextOn === today ? '今天 · ' : '') + row.nextOn : row.convertedAt ? '已转化' : '未约时间'}</time>
        <button disabled={busy} onClick={() => setSelected(row)}>{row.convertedAt ? '查看记录' : row.progressOnly ? row.ownerName ? '查看进度' : '查看与派发' : '跟进'}</button>
      </article>)}
      {!busy && !board.items.length && <p>当前范围没有线索，可调整筛选条件或新增线索。</p>}
      {(board.total > 20 || filter.page > 1) && <footer><button disabled={filter.page === 1 || busy} onClick={() => change({page: filter.page - 1})}>上一页</button>
        <span>第 {filter.page} 页</span><button disabled={filter.page * 20 >= board.total || busy} onClick={() => change({page: filter.page + 1})}>下一页</button></footer>}
    </section>}
    {selected !== undefined && board && <LeadDialog lead={selected} cities={board.cities} admin={admin} close={() => setSelected(undefined)}
      saved={() => { setSelected(undefined); setRefresh(n => n + 1); }} />}
  </div>;
}

export default function SalesLeadsPage({ admin = false }: { admin?: boolean }) {
  const navigate = useNavigate();
  const signOut = useAppStore(state => state.signOut);
  if (!admin) return <div className="reseller-content"><LeadBoard admin={false} /></div>;
  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="客户线索" onLogout={() => { signOut(); navigate('/admin/login', { replace: true }); }} />
    <main><AdminWorkspaceTabs group="saas" /><LeadBoard admin /></main>
  </div></div>;
}
