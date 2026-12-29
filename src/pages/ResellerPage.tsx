import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../services/authSession';
import { resellerLevelLabels, type ResellerLevel } from '../services/saasRevenue';
import { contactDue, contactFilterLabels, followUpStatusLabels, shanghaiDay, type ContactFilter, type FollowUpSummary } from '../services/resellerFollowUp';
import { MonthlyPerformance } from '../components/MonthlyPerformance';
import ResellerPromotion, { type Promotion } from './ResellerPromotion';
import ResellerCompanyFollowUps from './ResellerCompanyFollowUps';
import ResellerCompanyRenewals from './ResellerCompanyRenewals';
import './ResellerPage.css';
import '../components/CityResellerRecommendationList.css';

interface ResellerCompany {
  companyId: string;
  companyName: string;
  accountEmail: string | null;
  certificationStatus: string;
  planName: string | null;
  subscriptionStatus: string | null;
  expiresAt: string | null;
  materialCount: number;
  materialLimit: number;
  caseCount: number;
  caseLimit: number;
  generationUsed: number;
  generationQuota: number;
  assignedAt: string;
  custodyUntil?: string | null;
  requested?: boolean;
  successor?: string | null;
  revision: number;
  followUp: FollowUpSummary | null;
  pendingSubscriptionReview?: 'RENEWAL' | 'SUBSCRIPTION' | null;
}

interface CitySummary {
  province: string; city: string; resellerName: string | null; effectiveUntil: string | null;
  companies: number; assigned: number; subscribed: number; newCompanies: number;
}

interface ResellerDashboard {
  cities: CitySummary[];
  leadTasks?: { fresh: number; due: number; unassigned: number };
  promotion: Promotion;
  reseller: { code: string; name: string; loginEmail: string | null; level: ResellerLevel };
  companyCount: number;
  activeSubscriptionCount: number;
  companies: ResellerCompany[];
}

type View = 'overview' | 'companies' | 'subscriptions';
type CompanyFilter = typeof filters[number]['value'];
type DirectoryState = { search: string; page: number };
type ResellerLocationState = { directory?: DirectoryState };
type DirectoryPosition = DirectoryState & { path: string; scrollTop: number };
type Portfolio = { dashboard: ResellerDashboard; loadedAt: number; attempt: number };
type LoadState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; data: Portfolio };

const PAGE_SIZE = 12;
const RENEWAL_DAYS = 30;
const DAY_MS = 86_400_000;
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });
const numberFormat = new Intl.NumberFormat('zh-CN');
const certificationLabels: Record<string, string> = {
  APPROVED: '已认证', PENDING: '审核中', REJECTED: '未通过', NOT_SUBMITTED: '未提交',
};
const subscriptionLabels: Record<string, string> = {
  ACTIVE: '有效', TRIALING: '试用中', GRACE_PERIOD: '宽限期', PAST_DUE: '待续费', EXPIRED: '已过期', CANCELLED: '已取消',
};
const filters = [
  { value: 'all', label: '全部状态' },
  { value: 'active', label: '有效 / 试用' },
  { value: 'follow-up', label: '需跟进' },
  { value: 'certification', label: '未完成认证' },
  { value: 'trial', label: '试用中' },
  { value: 'custody', label: '临时代管' },
  { value: 'handover', label: '代管待移交' },
] as const;

function portalUrl(view: View, options: { companyId?: string; filter?: CompanyFilter; contact?: ContactFilter | null } = {}) {
  const query = new URLSearchParams();
  if (view !== 'overview') query.set('view', view);
  if (options.companyId) query.set('company', options.companyId);
  if (options.filter && options.filter !== 'all') query.set('status', options.filter);
  if (options.contact) query.set('contact', options.contact);
  return query.size ? '/reseller?' + query : '/reseller';
}

function formatDate(value: string | null) {
  const timestamp = value ? Date.parse(value) : NaN;
  return Number.isFinite(timestamp) ? dateFormat.format(timestamp) : '—';
}

function subscriptionInfo(company: ResellerCompany, now: number) {
  const status = company.subscriptionStatus;
  const expiry = company.expiresAt ? Date.parse(company.expiresAt) : NaN;
  const days = Number.isFinite(expiry) ? Math.ceil((expiry - now) / DAY_MS) : null;

  if (status === 'ACTIVE' || status === 'TRIALING') {
    if (expiry <= now) return { label: '已过期', tone: 'danger', followUp: true, priority: 0 };
    if (days !== null && days <= RENEWAL_DAYS) {
      return { label: '即将到期', tone: 'warning', followUp: true, priority: 1 };
    }
    return { label: subscriptionLabels[status], tone: 'good', followUp: false, priority: 3 };
  }
  if (status === 'PAST_DUE' || status === 'GRACE_PERIOD' || status === 'EXPIRED') {
    return { label: subscriptionLabels[status], tone: 'danger', followUp: true, priority: 0 };
  }
  return { label: status ? subscriptionLabels[status] ?? status : '未开通', tone: 'neutral', followUp: true, priority: 2 };
}

function sortByRenewal(left: ResellerCompany, right: ResellerCompany, now: number) {
  const priority = subscriptionInfo(left, now).priority - subscriptionInfo(right, now).priority;
  const leftExpiry = Date.parse(left.expiresAt ?? '') || Infinity;
  const rightExpiry = Date.parse(right.expiresAt ?? '') || Infinity;
  return priority || (leftExpiry === rightExpiry ? left.companyName.localeCompare(right.companyName, 'zh-CN') : leftExpiry - rightExpiry);
}

function SubscriptionBadge({ company, now }: { company: ResellerCompany; now: number }) {
  const { label, tone } = subscriptionInfo(company, now);
  return <span className="reseller-pill" data-tone={tone}>{label}</span>;
}

function CertificationBadge({ status }: { status: string }) {
  const tone = status === 'APPROVED' ? 'good' : status === 'PENDING' ? 'warning' : 'neutral';
  return <span className="reseller-pill" data-tone={tone}>{certificationLabels[status] ?? status}</span>;
}

function CompanyTable({ companies, now, today, view, filter, contact, directory, onOpenCompany }: {
  companies: ResellerCompany[]; now: number; today: string; view: View; filter: CompanyFilter; contact?: ContactFilter | null;
  directory?: DirectoryState; onOpenCompany?: () => void;
}) {
  const showFollowUp = view === 'subscriptions';
  return (
    <div className="reseller-table-scroll" role="region" aria-label="企业订阅列表" tabIndex={0}>
      <table className={'reseller-table' + (showFollowUp ? ' reseller-table-with-follow-up' : '')} role="table">
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">企业</th>
          <th scope="col" role="columnheader">认证</th>
          <th scope="col" role="columnheader">订阅方案</th>
          <th scope="col" role="columnheader">订阅状态</th>
          <th scope="col" role="columnheader">到期日</th>
          {showFollowUp && <th scope="col" role="columnheader">客户跟进</th>}
        </tr></thead>
        <tbody role="rowgroup">{companies.map((company) => {
          const due = contactDue(company.followUp?.nextContactOn, today);
          return (
          <tr key={company.companyId} role="row">
            <th scope="row" role="rowheader">
              <Link className="reseller-company-link" to={portalUrl(view, { companyId: company.companyId, filter, contact })}
                state={directory && { directory }} onClick={(event) => {
                  if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onOpenCompany?.();
                }}>
                {company.companyName}<span aria-hidden="true">→</span>
              </Link>
              {company.custodyUntil && <small>代管至 {company.custodyUntil}{company.requested ? ' · 已申请移交' : company.successor ? ' · 待移交' : ''}</small>}
              {company.accountEmail && <small>{company.accountEmail}</small>}
            </th>
            <td role="cell"><span className="reseller-cell-label" aria-hidden="true">认证</span><CertificationBadge status={company.certificationStatus} /></td>
            <td role="cell"><span className="reseller-cell-label" aria-hidden="true">订阅方案</span><span>{company.planName ?? '未开通'}</span></td>
            <td role="cell"><span className="reseller-cell-label" aria-hidden="true">订阅状态</span>
              <div className="reseller-subscription-badges">
                <SubscriptionBadge company={company} now={now} />
                {showFollowUp && company.pendingSubscriptionReview && <span className="reseller-pill" data-tone="review">
                  {company.pendingSubscriptionReview === 'RENEWAL' ? '续费待审核' : '订阅待审核'}
                </span>}
              </div>
            </td>
            <td role="cell"><span className="reseller-cell-label" aria-hidden="true">到期日</span>
              {company.expiresAt ? <time dateTime={company.expiresAt}>{formatDate(company.expiresAt)}</time> : <span>—</span>}
            </td>
            {showFollowUp && <td role="cell" className="reseller-table-follow-up">
              <span className="reseller-cell-label" aria-hidden="true">客户跟进</span>
              {company.followUp ? <div>
                <span>{followUpStatusLabels[company.followUp.status]}</span>
                <small>
                  {company.followUp.nextContactOn ? <span>下次联系 <time dateTime={company.followUp.nextContactOn}>
                    {formatDate(company.followUp.nextContactOn)}</time></span> : <span>未安排下次联系</span>}
                  {due && <span className="reseller-pill" data-tone={due === 'overdue' ? 'danger' : 'warning'}>{contactFilterLabels[due]}</span>}
                </small>
              </div> : <span>未记录</span>}
            </td>}
          </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

function ContactReminders({ companies, today, active, showAll }: {
  companies: ResellerCompany[]; today: string; active: ContactFilter | null; showAll: boolean;
}) {
  const counts = { today: 0, overdue: 0 };
  for (const company of companies) {
    const due = contactDue(company.followUp?.nextContactOn, today);
    if (due) counts[due]++;
  }

  return <nav className={showAll ? 'reseller-contact-tabs' : 'reseller-contact-agenda'} aria-label="联系待办">
    {showAll && <Link to={portalUrl('subscriptions')} aria-current={active === null ? 'page' : undefined}>不限联系状态</Link>}
    {(['today', 'overdue'] as const).map((contact) => (
      <Link key={contact} to={portalUrl('subscriptions', { contact })} data-contact={contact} data-has-items={counts[contact] > 0 || undefined}
        aria-current={active === contact ? 'page' : undefined}>
        <span>{contactFilterLabels[contact]}</span> <strong>{numberFormat.format(counts[contact])}</strong>
        {!showAll && <span className="reseller-agenda-arrow" aria-hidden="true">→</span>}
      </Link>
    ))}
  </nav>;
}

function ProvinceSummary({ cities }: { cities: CitySummary[] }) {
  const [vacant, setVacant] = useState(false);
  const open = cities.filter((item) => !item.resellerName);
  const rows = vacant ? open : cities;
  const total = (field: 'companies' | 'assigned' | 'subscribed' | 'newCompanies') =>
    cities.reduce((sum, item) => sum + item[field], 0);
  return <section className="reseller-panel">
    <div className="reseller-panel-header"><div><h2>省内辖区汇总</h2>
      <p>共 {cities.length} 个城市 · 已覆盖 {cities.length - open.length} 个 · 待覆盖 {open.length} 个</p></div>
      <Link className="reseller-button" to="/reseller/city-management">市代经营管理</Link>
      <button className="reseller-button" type="button" onClick={() => setVacant(!vacant)} aria-pressed={vacant}>
        {vacant ? '全部城市' : '仅看待覆盖'}</button></div>
    {rows.length ? <div className="reseller-table-scroll" tabIndex={0}>
      <table className="reseller-region-table"><thead><tr>
        {['省市', '市级代理', '合同截止日', '在册企业', '已分配', '有效订阅', '本月新增'].map((name) => <th key={name}>{name}</th>)}
      </tr></thead><tbody>{rows.map((item) => <tr key={item.province + item.city}>
        <th scope="row">{item.province} · {item.city}</th><td>{item.resellerName || '待覆盖'}</td>
        <td>{item.resellerName ? item.effectiveUntil || '长期' : '—'}</td>
        <td>{item.companies}</td><td>{item.assigned}</td><td>{item.subscribed}</td><td>{item.newCompanies}</td>
      </tr>)}</tbody><tfoot><tr><th colSpan={3}>辖区合计（全部城市）</th>
        <td>{total('companies')}</td><td>{total('assigned')}</td><td>{total('subscribed')}</td><td>{total('newCompanies')}</td>
      </tr></tfoot></table></div> : <p className="reseller-empty">{vacant ? '辖区内所有城市均已覆盖。' : '暂无有效省级辖区。'}</p>}
  </section>;
}

function WorkPriorities({ dashboard, today }: { dashboard: ResellerDashboard; today: string }) {
  const { reseller, companies, cities = [], leadTasks, promotion } = dashboard;
  const provincial = reseller.level.startsWith('PROVINCE');
  const city = reseller.level === 'CITY' || reseller.level === 'PROVINCE_WITH_CITY';
  if (!provincial && !city) return null;
  const managed = companies.filter(c => c.custodyUntil);
  const expiry = new Date(Date.parse(today) + RENEWAL_DAYS * DAY_MS).toISOString().slice(0,10);
  const covered = cities.filter(c => c.resellerName);
  const amount = promotion?.monthlyEarningsCents;
  return <section className="reseller-panel reseller-priorities">
    <div className="reseller-panel-header">
      <div><h2>{provincial ? '省内经营' : '今日待办'}</h2>
        <p>{provincial ? '辖区企业 ' + cities.reduce((sum,c) => sum + c.companies,0) + ' 家 · 有效订阅 ' +
          cities.reduce((sum,c) => sum + c.subscribed,0) + ' 家' : today + ' · 企业联系与销售线索分别统计'}</p></div>
      <Link className="reseller-text-link" to="/reseller/revenue">我的本月分成 {typeof amount === 'number'
        ? (amount / 100).toLocaleString('zh-CN',{style:'currency',currency:'CNY'}) : '查看明细'} →</Link>
    </div>
    {provincial && <div className="reseller-actions-grid">
      <Link to="/reseller/city-management"><span>已覆盖城市</span><b>{covered.length} / {cities.length}</b></Link>
      <Link to="/reseller/city-recommendations"><span>待招商城市</span><b>{cities.length - covered.length}</b></Link>
      <Link to="/reseller/city-management"><span>30 天内合同到期</span><b>{covered.filter(c => c.effectiveUntil && c.effectiveUntil <= expiry).length}</b></Link>
      <Link to="/reseller/leads?due=unassigned"><span>自录待派发</span><b>{leadTasks?.unassigned ?? '—'}</b></Link>
    </div>}
    {city && <>
      {provincial && <h3>市级服务企业</h3>}
      <div className="reseller-actions-grid">
        <Link to="/reseller/leads?due=mine&stage=NEW"><span>新线索</span><b>{leadTasks?.fresh ?? '—'}</b></Link>
        <Link to="/reseller/leads?due=due"><span>今日及逾期线索</span><b>{leadTasks?.due ?? '—'}</b></Link>
        <Link to={portalUrl('companies',{filter:'certification'})}><span>未完成认证</span><b>{companies.filter(c => c.certificationStatus !== 'APPROVED').length}</b></Link>
        <Link to={portalUrl('subscriptions',{filter:'trial'})}><span>试用中</span><b>{companies.filter(c => c.subscriptionStatus === 'TRIALING').length}</b></Link>
      </div>
    </>}
    {!!managed.length && <div className="reseller-custody-actions">
      <Link className="reseller-text-link" to={portalUrl('companies',{filter:'custody'})}>临时代管 {managed.length} 家 →</Link>
      <Link className="reseller-text-link" to={portalUrl('companies',{filter:'handover'})}>待移交 {managed.filter(c => c.successor || c.requested).length} 家 →</Link>
      <span>总部限期授权，代管不产生市代分成。</span>
    </div>}
  </section>;
}

function Overview({ portfolio, today, refreshing, refresh }: {
  portfolio: Portfolio; today: string; refreshing: boolean; refresh: () => void;
}) {
  const { dashboard, loadedAt } = portfolio;
  const followUps = dashboard.companies
    .filter((company) => subscriptionInfo(company, loadedAt).followUp)
    .sort((left, right) => sortByRenewal(left, right, loadedAt));
  const followUpUrl = portalUrl('subscriptions', { filter: 'follow-up' });

  return (
    <>
      <header className="reseller-page-heading">
        <div>
          <h1>{dashboard.reseller.name}</h1>
          <dl className="reseller-overview-meta"><div><dt>代理编码</dt><dd>{dashboard.reseller.code}</dd></div>
            <div><dt>代理级别</dt><dd>{resellerLevelLabels[dashboard.reseller.level]}</dd></div>
            {dashboard.reseller.loginEmail && <div><dt>登录邮箱</dt><dd>{dashboard.reseller.loginEmail}</dd></div>}
            <div><dt>数据更新于</dt><dd>{new Intl.DateTimeFormat('zh-CN', {
              hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Shanghai',
            }).format(loadedAt)}</dd></div>
          </dl>
        </div>
        <div className="city-recommendation-actions">
          {(dashboard.reseller.level === 'PROVINCE' || dashboard.reseller.level === 'PROVINCE_WITH_CITY') &&
            <Link className="reseller-button" to="/reseller/city-recommendations">市级代理推荐</Link>}
          <button className="reseller-button" type="button" disabled={refreshing} onClick={refresh}>{refreshing ? '刷新中…' : '刷新数据'}</button>
        </div>
      </header>
      <WorkPriorities dashboard={dashboard} today={today} />
      {(dashboard.reseller.level === 'PENDING' || dashboard.reseller.level === 'UNASSIGNED') &&
        <p className="reseller-panel reseller-empty">当前没有生效的服务辖区，请联系总部核对合同。</p>}
      {(dashboard.reseller.level === 'CITY' || dashboard.reseller.level === 'PROVINCE_WITH_CITY' || dashboard.companies.some(c => c.custodyUntil)) && <>
      <div className="reseller-overview-stats">
        <Link className="reseller-panel" to={portalUrl('companies')}>
          <span>{dashboard.companies.some(c => c.custodyUntil) ? '服务企业（含代管）' : '名下企业'}</span><strong>{numberFormat.format(dashboard.companyCount)}</strong>
          <span className="reseller-stat-arrow" aria-hidden="true">→</span>
        </Link>
        <Link className="reseller-panel" to={portalUrl('subscriptions', { filter: 'active' })}>
          <span>有效 / 试用订阅</span><strong>{numberFormat.format(dashboard.activeSubscriptionCount)}</strong>
          <span className="reseller-stat-arrow" aria-hidden="true">→</span>
        </Link>
        <Link className="reseller-panel reseller-follow-up-stat" to={followUpUrl}>
          <span>需跟进的企业</span><strong>{numberFormat.format(followUps.length)}</strong>
          <span className="reseller-stat-arrow" aria-hidden="true">→</span>
        </Link>
      </div>
      <div className="reseller-overview-grid">
        <section className="reseller-panel" aria-labelledby="reseller-contact-title">
          <div className="reseller-panel-header"><h2 id="reseller-contact-title">联系待办</h2></div>
          <ContactReminders companies={dashboard.companies} today={today} active={null} showAll={false} />
        </section>
        <section className="reseller-panel" aria-labelledby="reseller-follow-up-title">
          <div className="reseller-panel-header">
            <div><h2 id="reseller-follow-up-title">优先跟进</h2><p>30 天内到期以及需处理的订阅</p></div>
            {followUps.length > 0 && <Link className="reseller-text-link" to={followUpUrl}>查看全部 <span aria-hidden="true">→</span></Link>}
          </div>
          {followUps.length ? (
            <CompanyTable companies={followUps.slice(0, 5)} now={loadedAt} today={today} view="overview" filter="all" />
          ) : (
            <p className="reseller-empty">{dashboard.companyCount ? '目前没有需要跟进的企业。' : '平台分配企业后，订阅状态会显示在这里。'}</p>
          )}
        </section>
      </div>
      </>}
      {dashboard.reseller.level.startsWith('PROVINCE') && <ProvinceSummary cities={dashboard.cities ?? []} />}
      {dashboard.promotion && <ResellerPromotion promotion={dashboard.promotion} />}
      <MonthlyPerformance month={today.slice(0, 7)} attempt={portfolio.attempt} />
    </>
  );
}

function CompanyDirectory({ portfolio, view, filter, contact, today, refreshing, refresh, rememberPosition, takePosition }: {
  portfolio: Portfolio; view: 'companies' | 'subscriptions'; filter: CompanyFilter; contact: ContactFilter | null;
  today: string; refreshing: boolean; refresh: () => void;
  rememberPosition: (position: DirectoryPosition) => void; takePosition: () => DirectoryPosition | null;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { search = '', page = 1 } = (location.state as ResellerLocationState | null)?.directory ?? {};
  const section = useRef<HTMLElement>(null);
  const listPath = portalUrl(view, { filter, contact });
  const { dashboard, loadedAt } = portfolio;
  const query = search.trim().toLocaleLowerCase('zh-CN');
  const companies = dashboard.companies.filter((company) => {
    const matchesSearch = [company.companyName, company.accountEmail].some((value) => value?.toLocaleLowerCase('zh-CN').includes(query));
    if (!matchesSearch || (contact && contactDue(company.followUp?.nextContactOn, today) !== contact)) return false;
    if (filter === 'follow-up') return subscriptionInfo(company, loadedAt).followUp;
    if (filter === 'trial') return company.subscriptionStatus === 'TRIALING';
    if (filter === 'certification') return company.certificationStatus !== 'APPROVED';
    if (filter === 'custody') return !!company.custodyUntil;
    if (filter === 'handover') return !!company.custodyUntil && (company.requested || !!company.successor);
    if (filter === 'active') return ['ACTIVE', 'TRIALING'].includes(company.subscriptionStatus ?? '');
    return true;
  });
  if (view === 'subscriptions') companies.sort((left, right) => {
    if (contact === 'overdue') {
      const order = (left.followUp?.nextContactOn ?? '').localeCompare(right.followUp?.nextContactOn ?? '');
      if (order) return order;
    }
    return sortByRenewal(left, right, loadedAt);
  });
  const totalPages = Math.max(1, Math.ceil(companies.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const title = view === 'subscriptions' ? '订阅跟进' : dashboard.reseller.level === 'PROVINCE' ? '代管企业' : '名下企业';

  useLayoutEffect(() => {
    const position = takePosition();
    if (position?.path === listPath && position.search === search && position.page === page) {
      section.current?.closest('main')?.scrollTo({ top: position.scrollTop, behavior: 'instant' });
    }
  }, [listPath, search, page, takePosition]);

  function updateDirectory(directory: DirectoryState, nextFilter = filter) {
    void navigate(portalUrl(view, { filter: nextFilter, contact }), { replace: true, state: { directory } });
  }

  return (
    <>
      <div className="reseller-page-heading">
        <h1>{title}</h1>
        <button className="reseller-button" type="button" onClick={refresh} disabled={refreshing}>{refreshing ? '刷新中…' : '刷新数据'}</button>
      </div>
      <section ref={section} className="reseller-panel" aria-label={title}>
        {view === 'subscriptions' && <ContactReminders companies={dashboard.companies} today={today} active={contact} showAll />}
        <div className="reseller-toolbar">
          <label className="reseller-search">
            <span>搜索企业</span>
            <input type="search" placeholder="企业名称或账号邮箱" value={search}
              onChange={(event) => updateDirectory({ search: event.target.value, page: 1 })} />
          </label>
          <label className="reseller-filter">
            <span>企业筛选</span>
            <select value={filter} onChange={(event) => updateDirectory({ search, page: 1 }, event.target.value as CompanyFilter)}>
              {filters.filter(item => !['custody','handover'].includes(item.value) || dashboard.reseller.level.startsWith('PROVINCE')).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <p className="reseller-result-count" role="status">共 {numberFormat.format(companies.length)} 家</p>
        </div>
        {companies.length ? (
          <CompanyTable
            companies={companies.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)}
            now={loadedAt} today={today} view={view} filter={filter} contact={contact}
            directory={{ search, page }} onOpenCompany={() => rememberPosition({
              path: listPath, search, page, scrollTop: section.current?.closest('main')?.scrollTop ?? 0,
            })}
          />
        ) : (
          <p className="reseller-empty">{!dashboard.companyCount ? '暂未分配企业。'
            : !query && filter === 'all' && contact ? (contact === 'today' ? '今天没有待联系的企业。' : '没有逾期的联系待办。')
            : '没有符合条件的企业，可调整搜索或筛选。'}</p>
        )}
        {totalPages > 1 && <nav className="reseller-pagination" aria-label="企业分页">
          <span>第 {currentPage} / {totalPages} 页</span>
          <div><button className="reseller-button" type="button" disabled={currentPage === 1}
            onClick={() => updateDirectory({ search, page: currentPage - 1 })}>上一页</button>
            <button className="reseller-button" type="button" disabled={currentPage === totalPages}
              onClick={() => updateDirectory({ search, page: currentPage + 1 })}>下一页</button></div>
        </nav>}
      </section>
    </>
  );
}

function CustodyActions({ company, refresh }: { company: ResellerCompany; refresh: () => void }) {
  const [state, setState] = useState<'ready' | 'saving' | 'sent'>('ready');
  const [error, setError] = useState('');
  async function send() {
    setState('saving');
    setError('');
    try {
      await apiRequest('/api/v1/reseller/companies/' + company.companyId + '/handover-request', {
        method: 'POST', body: JSON.stringify({ revision: company.revision }),
      });
      setState('sent');
      refresh();
    } catch (e) {
      setState('ready');
      setError(e instanceof Error ? e.message : '申请未提交，请刷新后重试');
    }
  }
  return <div className="reseller-panel reseller-custody-actions">
    <strong>省代代管至 {company.custodyUntil}</strong>
    <span>{company.successor ? '可承接市代 · ' + company.successor : '暂无有效市代，可申请交回总部'}</span>
    {company.requested || state === 'sent' ? <span role="status">已申请移交，等待总部确认</span>
      : <button className="reseller-button" disabled={state === 'saving'} onClick={() => void send()}>申请移交总部处理</button>}
    {error && <span role="alert">{error}</span>}
  </div>;
}

function CompanyDetail({ company, now, returnTo, returnState, refresh }: {
  company: ResellerCompany | undefined; now: number; returnTo: string; returnState: ResellerLocationState | null; refresh: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [directoryState] = useState(returnState);
  useLayoutEffect(() => {
    heading.current?.closest('main')?.scrollTo({ top: 0, behavior: 'instant' });
    heading.current?.focus({ preventScroll: true });
  }, [company?.companyId]);

  return (
    <>
      <header className="reseller-detail-header">
        <Link className="reseller-text-link reseller-back" to={returnTo} state={directoryState}><span aria-hidden="true">←</span> 返回列表</Link>
        <div className="reseller-page-heading">
          <div>
            <h1 ref={heading} tabIndex={-1}>{company?.companyName ?? '企业暂不可查看'}</h1>
            {company && <dl className="reseller-overview-meta">
              <div><dt>管理员邮箱</dt><dd>{company.accountEmail ?? '未登记'}</dd></div>
              <div><dt>分配日期</dt><dd>{formatDate(company.assignedAt)}</dd></div>
            </dl>}
          </div>
          {company && <div className="reseller-detail-actions">
            <a className="reseller-button" href="#reseller-follow-ups">客户跟进</a>
            <a className="reseller-button reseller-button-primary" href="#reseller-renewal">代办续费 <span aria-hidden="true">↓</span></a>
          </div>}
        </div>
        {company?.custodyUntil && <CustodyActions company={company} refresh={refresh} />}
        {company && <dl className="reseller-panel reseller-detail-summary">
          <div><dt>订阅方案</dt><dd>{company.planName ?? '未开通'}</dd></div>
          <div><dt>订阅状态</dt><dd><SubscriptionBadge company={company} now={now} /></dd></div>
          <div><dt>到期日</dt><dd>{formatDate(company.expiresAt)}</dd></div>
          <div><dt>企业认证</dt><dd><CertificationBadge status={company.certificationStatus} /></dd></div>
        </dl>}
      </header>
      {company ? (
        <div className="reseller-detail-grid">
          <div className="reseller-detail-work">
            <ResellerCompanyRenewals companyId={company.companyId} onRefreshCompany={refresh} />
            <ResellerCompanyFollowUps companyId={company.companyId} onSaved={refresh} />
          </div>
          <section className="reseller-panel" aria-labelledby="reseller-company-usage">
            <div className="reseller-panel-header"><h2 id="reseller-company-usage">套餐用量</h2></div>
            <div className="reseller-detail-usage">
              {[
                { label: '材料', used: company.materialCount, limit: company.materialLimit, unlimited: true },
                { label: '案例', used: company.caseCount, limit: company.caseLimit, unlimited: true },
                { label: '本周期 AI 生成', used: company.generationUsed, limit: company.generationQuota, unlimited: false },
              ].map(({ label, used, limit, unlimited }) => (
                <div key={label} className="reseller-usage-item">
                  <div><span>{label}</span><strong>{numberFormat.format(used)}
                    <small> / {limit > 0 ? numberFormat.format(limit) : !company.planName ? '未开通' : unlimited ? '不限' : '0'}</small>
                  </strong></div>
                  {limit > 0 && <progress aria-label={label} value={Math.min(used, limit)} max={limit} />}
                </div>
              ))}
            </div>
          </section>
        </div>
      ) : (
        <p className="reseller-panel reseller-empty" role="status">请返回列表查看当前分配给你的企业。</p>
      )}
    </>
  );
}

export default function ResellerPage() {
  const location = useLocation();
  const [params] = useSearchParams();
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [today, setToday] = useState(() => shanghaiDay.format());
  const request = useRef<AbortController>(null);
  const returnPosition = useRef<DirectoryPosition>(null);
  const rememberPosition = useCallback((position: DirectoryPosition) => { returnPosition.current = position; }, []);
  const takePosition = useCallback(() => {
    const position = returnPosition.current;
    returnPosition.current = null;
    return position;
  }, []);
  const rawView = params.get('view');
  const view = rawView === 'companies' || rawView === 'subscriptions' ? rawView : 'overview';
  const rawFilter = params.get('status');
  const filter = filters.find(item => item.value === rawFilter)?.value ?? 'all';
  const rawContact = params.get('contact');
  const contact = view === 'subscriptions' && (rawContact === 'today' || rawContact === 'overdue') ? rawContact : null;
  const companyId = params.get('company');
  const portfolio = state.kind === 'ready' ? state.data : null;
  const refreshing = portfolio !== null && portfolio.attempt !== attempt;

  useEffect(() => {
    const updateDay = () => setToday(shanghaiDay.format());
    const interval = window.setInterval(updateDay, 30_000);
    document.addEventListener('visibilitychange', updateDay);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', updateDay);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    void apiRequest<ResellerDashboard>('/api/v1/reseller/dashboard', { signal: controller.signal, cache: 'no-store' })
      .then((dashboard) => {
        if (!controller.signal.aborted) setState({ kind: 'ready', data: { dashboard, loadedAt: Date.now(), attempt } });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setState({ kind: 'error', message: error instanceof Error ? error.message : '代理数据暂时无法读取。' });
        }
      });
    return () => controller.abort();
  }, [attempt]);

  function refresh() {
    request.current?.abort();
    setToday(shanghaiDay.format());
    if (state.kind === 'error') setState({ kind: 'loading' });
    setAttempt((current) => current + 1);
  }

  const level = portfolio?.dashboard.reseller.level;
  if (level && level !== 'CITY' && level !== 'PROVINCE_WITH_CITY' &&
      !portfolio?.dashboard.companies.some(c => c.custodyUntil) && (companyId || view !== 'overview'))
    return <Navigate to="/reseller" replace />;

  return (
    <div className="reseller-content" aria-busy={refreshing}>
      {state.kind === 'loading' && <p className="reseller-panel reseller-empty" role="status">正在读取代理工作台…</p>}
      {state.kind === 'error' && <section className="reseller-panel reseller-empty">
        <p role="alert">{state.message}</p>
        <button className="reseller-button" type="button" onClick={refresh}>重新加载</button>
      </section>}
      {portfolio && (companyId
        ? <CompanyDetail key={companyId} company={portfolio.dashboard.companies.find((company) => company.companyId === companyId)}
            now={portfolio.loadedAt} returnTo={portalUrl(view, { filter, contact })}
            returnState={location.state as ResellerLocationState | null} refresh={refresh} />
        : view === 'overview'
          ? <Overview portfolio={portfolio} today={today} refreshing={refreshing} refresh={refresh} />
          : <CompanyDirectory key={view + ':' + (contact ?? 'all')} portfolio={portfolio} view={view} filter={filter}
              contact={contact} today={today} refreshing={refreshing} refresh={refresh}
              rememberPosition={rememberPosition} takePosition={takePosition} />)}
    </div>
  );
}
