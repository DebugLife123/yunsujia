import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import RenewalTrends from '../components/RenewalTrends';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { apiRequest } from '../services/authSession';
import { shanghaiDay } from '../services/resellerFollowUp';
import { EditTarget, ExcelButton } from '../components/MonthlyPerformance';
import { completion, goals, type Agent, type Target } from '../services/resellerPerformance';
import { resellerLevelLabels } from '../services/saasRevenue';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './AdminResellerOperationsPage.css';

type Region = { name: string; code: string };
type Province = Region & { cities: Region[] };
const metrics = { earningsCents: '分成收益', rechargeCents: '关联充值', payingCompanies: '付费企业', certified: '认证通过', registrations: '新增注册' };
type Metric = keyof typeof metrics;
const risks = { total: '全部预警', expired: '已过期或欠费', expiring: '30 天内到期', overdue: '联系逾期', stale: '长期未跟进', unassigned: '待分配' };
type Risk = keyof typeof risks;
type Alert = {
  companyId: string; companyName: string; province: string | null; city: string | null;
  resellerName: string | null; resellerCode: string | null; plan: string | null; expiresAt: string | null;
  subscription: string | null; lastFollowUp: string | null; nextContact: string | null; stale: boolean; overdue: boolean;
};
type Alerts = Record<Risk, number> & { items: Alert[] };
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const size = 20;

function useReport<T>(url: string, attempt: number) {
  const [response, setResponse] = useState<{ url: string; attempt: number; data?: T; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<T>(url, { signal: controller.signal, cache: 'no-store' }).then((data) => {
      if (!controller.signal.aborted) setResponse({ url, attempt, data });
    }).catch((e: unknown) => {
      if (!controller.signal.aborted) setResponse({ url, attempt, error: e instanceof Error ? e.message : '数据加载失败，请刷新重试' });
    });
    return () => controller.abort();
  }, [url, attempt]);
  return response?.url === url && response.attempt === attempt ? response : undefined;
}

function Pages({ page, total, change }: { page: number; total: number; change: (value: number) => void }) {
  if (total <= size && page === 1) return null;
  return <div className="ops-pages">
    <button disabled={page <= 1} onClick={() => change(page - 1)}>上一页</button>
    <span>第 {page} / {Math.max(1, Math.ceil(total / size))} 页</span>
    <button disabled={page * size >= total} onClick={() => change(page + 1)}>下一页</button>
  </div>;
}

function Ranking({ rows, inspect, month, regionLabel }: {
  rows: Agent[]; inspect: (agent: Agent) => void; month: string; regionLabel: string;
}) {
  const [editing, setEditing] = useState<Agent | null>(null);
  const [updates, setUpdates] = useState<Record<string, Target>>({});
  const [notice, setNotice] = useState('');
  const [metric, setMetric] = useState<Metric>('earningsCents');
  const [level, setLevel] = useState('');
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');
  const agents = rows.map((row) => updates[row.resellerId] ? { ...row, target: updates[row.resellerId] } : row).filter((row) => (!level || row.level === level || row.level === 'PROVINCE_WITH_CITY')
    && (row.name + ' ' + row.code).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b[metric] - a[metric] || a.code.localeCompare(b.code));
  const max = agents[0]?.[metric] || 1;
  const start = (page - 1) * size;
  return <>
    <div className="ops-controls">
      <select aria-label="代理级别" value={level} onChange={(e) => { setLevel(e.target.value); setPage(1); }}>
        <option value="">全部级别</option><option value="PROVINCE">省级代理</option><option value="CITY">市级代理</option>
      </select>
      <input type="search" placeholder="搜索代理名称或编码" aria-label="搜索代理名称或编码" value={query}
        onChange={(e) => { setQuery(e.target.value); setPage(1); }} />
      <label>排名依据<select value={metric} onChange={(e) => { setMetric(e.target.value as Metric); setPage(1); }}>
        {Object.entries(metrics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
    </div>
    <div className="ops-export">
      <span>{regionLabel ? '地区业绩不拆分月目标和提现，请选择全部省份查看完整月报。' : '目标按代理整月考核。月报包含筛选结果的全部页和对应账单月的提现记录。'}</span>
      <ExcelButton admin agents={agents} month={month} region={regionLabel} filtered={!!level || !!query.trim()} />
    </div>
    {notice && <p role="status">{notice}</p>}
    {editing && <EditTarget agent={editing} month={month} cancel={() => setEditing(null)} saved={(target) => {
      setUpdates((current) => ({ ...current, [editing.resellerId]: target }));
      setNotice(editing.name + ' 的 ' + month + ' 目标已更新');
      setEditing(null);
    }} />}
    <p className="ops-note">共 {agents.length} 家代理 · 按{metrics[metric]}从高到低排列。兼任代理可在省级、市级中分别查到。</p>
    <div className="ops-scroll"><table>
      <thead><tr><th>排名</th><th>代理 / 级别</th>
        {Object.entries(metrics).map(([key, label]) => <th key={key} aria-sort={metric === key ? 'descending' : undefined}>
          <button onClick={() => { setMetric(key as Metric); setPage(1); }}>{label}{metric === key && ' ↓'}</button>
        </th>)}<th>操作</th></tr></thead>
      <tbody>{agents.slice(start, start + size).map((agent, index) =>
        <tr key={agent.resellerId}>
          <td className="ops-rank">{start + index + 1}</td>
          <td><strong>{agent.name}</strong><small>{agent.code} · {agent.level === 'PROVINCE_WITH_CITY' ? '省市兼任' : agent.level === 'UNASSIGNED' ? '当月无辖区' : resellerLevelLabels[agent.level]}{agent.status === 'SUSPENDED' && ' · 已暂停'}</small></td>
          {(Object.keys(metrics) as Metric[]).map((key) => <td data-label={metrics[key]} key={key} className={metric === key ? 'ops-leading' : undefined}>
            {key.endsWith('Cents') ? currency.format(agent[key] / 100) : agent[key]}
            {!regionLabel && goals.map(([field]) => {
              const target = agent.target?.[field];
              return key === field && target ? <small key={field} className="goal-caption" data-done={agent[field] >= target}>
                目标 {target} · {completion(agent[field], target)}
              </small> : null;
            })}
            {metric === key && <span className="ops-scale"><i style={{ width: (100 * agent[key] / max) + '%' }} /></span>}
          </td>)}
          <td><div className="ops-action">
            {!regionLabel && <button className="ops-link" onClick={() => setEditing(agent)}>
              {goals.some(([field]) => agent.target?.[field]) ? '调整目标' : '设置目标'}
            </button>}
            {agent.level === 'CITY' || agent.level === 'PROVINCE_WITH_CITY'
            ? <button className="ops-link" onClick={() => inspect(agent)}>查看预警</button> : regionLabel ? '—' : null}</div></td>
        </tr>)}</tbody>
    </table></div>
    {!agents.length && <p className="ops-empty">没有符合条件的代理，请调整月份、地区或搜索条件。</p>}
    <Pages page={page} total={agents.length} change={setPage} />
    <details className="ops-guide"><summary>统计口径与地区归属</summary>
      <p>按北京时间自然月统计。新增、认证和付费按推广来源及企业注册地统计，分别取注册时间、当前通过认证的审核时间和实际收款日期。同一家企业当月订阅或充值多次只计一家。</p>
      <p>关联充值为该代理参与分成的个人、企业算力充值实收。省市代理可能关联同一笔充值，跨代理不能相加，兼任者同单只计一次。分成收益合并订阅与充值的实际分成，按订单地区和原收益人统计，不扣除提现。沙箱订单不计入。</p>
    </details>
  </>;
}

function WarningList({ region, agent, clearAgent, attempt }: {
  region: string; agent: Agent | null; clearAgent: () => void; attempt: number;
}) {
  const [risk, setRisk] = useState<Risk>('total');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [q, setQuery] = useState('');
  const params = new URLSearchParams(region);
  if (agent) params.set('agent', agent.resellerId);
  params.set('risk', risk === 'total' ? 'ALL' : risk.toUpperCase());
  params.set('page', String(page));
  params.set('q', q);
  const result = useReport<Alerts>('/api/v1/admin/resellers/renewal-alerts?' + params, attempt);
  const data = result?.data;
  return <>
    <form className="ops-controls" onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(search.trim()); }}>
      {agent && <button type="button" onClick={clearAgent}>{agent.name} · 清除 ×</button>}
      <input aria-label="搜索企业、代理或编码" type="search" value={search} placeholder="搜索企业、代理或编码" maxLength={100}
        onChange={(e) => { setSearch(e.target.value); if (!e.target.value) { setQuery(''); setPage(1); } }} />
      <button type="submit">查询</button>
    </form>
    <div className="ops-risks">{(Object.keys(risks) as Risk[]).map((key) =>
      <button key={key} aria-pressed={key === risk} onClick={() => { setRisk(key); setPage(1); }}>
        {risks[key]} <b>{data?.[key] ?? '–'}</b>
      </button>)}</div>
    <p className="ops-note">每家企业只列一次，可同时触发多项预警。本次分配后连续 30 天没有跟进记录，记为长期未跟进。待分配表示当前没有有效服务市代。</p>
    {!result && <p className="ops-empty" role="status">正在读取预警…</p>}
    {result?.error && <p className="ops-empty" role="alert">{result.error}</p>}
    {data && <>
      {data.items.length ? <div className="ops-scroll"><table className="ops-alert-table">
        <thead><tr><th>企业 / 所在地</th><th>负责市代</th><th>套餐 / 到期日</th><th>当前预警</th><th>最近跟进</th><th>下次联系</th></tr></thead>
        <tbody>{data.items.map((item) => <tr key={item.companyId}>
          <td><Link to={'/admin/marketplace/companies/' + item.companyId}>{item.companyName}</Link>
            <small>{[item.province, item.city].filter(Boolean).join(' · ') || '地区未登记'}</small></td>
          <td data-label="负责市代">{item.resellerName ? <>{item.resellerName}<small>{item.resellerCode}</small></> : <Link to="/admin/resellers">前往分配</Link>}</td>
          <td data-label="套餐 / 到期日">{item.plan || '未开通'}<small>{item.expiresAt ? shanghaiDay.format(new Date(item.expiresAt)) : '—'}</small></td>
          <td className="ops-tags">
            {item.subscription === 'EXPIRED' && <span>已过期</span>}
            {item.subscription === 'DUE' && <span>欠费或宽限期</span>}
            {item.subscription === 'EXPIRING' && <span className="ops-soon">即将到期</span>}
            {item.overdue && <span>联系逾期</span>}{item.stale && <span className="ops-soon">长期未跟进</span>}
          </td>
          <td data-label="最近跟进">{item.lastFollowUp || '暂无记录'}</td><td data-label="下次联系">{item.nextContact || '未安排'}</td>
        </tr>)}</tbody>
      </table></div> : <p className="ops-empty">当前条件下没有预警企业。</p>}
      <Pages page={page} total={data[risk]} change={setPage} />
    </>}
  </>;
}

function Monthly({ month, region, regionLabel, attempt, inspect }: {
  regionLabel: string;
  month: string; region: string; attempt: number; inspect: (agent: Agent) => void;
}) {
  const result = useReport<Agent[]>('/api/v1/admin/resellers/ranking?month=' + month + '&' + region, attempt);
  if (!result) return <p className="ops-empty" role="status">正在汇总代理业绩…</p>;
  if (!result.data) return <p className="ops-empty" role="alert">{result.error}</p>;
  return <Ranking rows={result.data} inspect={inspect} month={month} regionLabel={regionLabel} />;
}

export default function AdminResellerOperationsPage() {
  const signOut = useAppStore((state) => state.signOut);
  const navigate = useNavigate();
  const latest = shanghaiDay.format().slice(0, 7);
  const [month, setMonth] = useState(latest);
  const [province, setProvince] = useState('');
  const [city, setCity] = useState('');
  const [view, setView] = useState<'ranking' | 'trends' | 'warnings'>('ranking');
  const warnings = view === 'warnings';
  const [agent, setAgent] = useState<Agent | null>(null);
  const [attempt, setAttempt] = useState(0);
  const catalog = useReport<Province[]>('/api/v1/regions/provinces', attempt);
  const cities = catalog?.data?.find((row) => row.code === province)?.cities ?? [];
  const regionLabel = [catalog?.data?.find((row) => row.code === province)?.name || province,
    cities.find((row) => row.code === city)?.name || city].filter(Boolean).join(' · ');
  const region = new URLSearchParams({ province, city }).toString();
  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="经营与续费" onLogout={() => { signOut(); navigate('/admin/login', { replace: true }); }} />
    <main className="ops-layout">
      <AdminWorkspaceTabs group="saas" />
      <header className="admin-heading"><h1>经营与续费</h1>
        <button className="admin-refresh" onClick={() => setAttempt((n) => n + 1)}>刷新数据</button>
      </header>
      <section className="ops-sheet">
        <div className="ops-switch">
          <button aria-pressed={view === 'ranking'} onClick={() => setView('ranking')}>代理经营排行榜</button>
          <button aria-pressed={view === 'trends'} onClick={() => setView('trends')}>续费与流失趋势</button>
          <button aria-pressed={warnings} onClick={() => { setView('warnings'); setAgent(null); }}>企业续费预警</button>
        </div>
        <div className="ops-controls">
          {warnings ? <strong>截至 {shanghaiDay.format()}</strong> :
            <input type="month" aria-label="统计月份" min="2000-01" max={latest} value={month}
              onChange={(e) => setMonth(e.target.value)} />}
          <select value={province} aria-label="筛选省份" onChange={(e) => { setProvince(e.target.value); setCity(''); }}>
            <option value="">全部省份</option>
            {catalog?.data?.map((row) => <option key={row.code} value={row.code}>{row.name}</option>)}
          </select>
          <select value={city} disabled={!province} aria-label="筛选城市" onChange={(e) => setCity(e.target.value)}>
            <option value="">全部城市</option>
            {cities.map((row) => <option key={row.code} value={row.code}>{row.name}</option>)}
          </select>
          {catalog?.error && <span role="alert">地区加载失败，请刷新数据</span>}
        </div>
        {warnings ? <WarningList key={region + agent?.resellerId} region={region} agent={agent}
          clearAgent={() => setAgent(null)} attempt={attempt} />
          : month < '2000-01' || month > latest ? <p className="ops-empty" role="alert">请选择 2000 年 1 月至本月之间的月份。</p>
          : view === 'trends' ? <RenewalTrends month={month} region={region} regionLabel={regionLabel} attempt={attempt} />
          : <Monthly month={month} region={region} regionLabel={regionLabel} attempt={attempt} inspect={(row) => { setAgent(row); setView('warnings'); }} />}
      </section>
    </main>
  </div></div>;
}
