import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/authSession';
import { useAppStore } from '../stores/appStore';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import './AdminPage.css';
import './AdminResellersPage.css';

interface Reseller { id: string; code: string; name: string; contactName: string | null; contactInfo: string | null; status: string; loginEmail: string | null; companyCount: number; createdAt: string; updatedAt: string; }
interface AdminCompany { companyId: string; companyName: string; }
interface CompanyDetailSummary {
  companyId: string;
  registeredName: string;
  accountEmails: string[];
  certification: null | { companyName: string; contactName: string; contactInfo: string; serviceAreas: string[]; status: string };
  profile: null | { name: string; city: string; services: string; intro: string; publicContactName: string; publicContactInfo: string };
  styleProfile: { profiles: { name: string; style: string; minBudgetWan: number; maxBudgetWan: number | null; regions: string[] }[] };
  cases: { id: string; title: string; area: number | null; style: string | null; status: string }[];
  materialQuotes: { id: string; name: string; brand: string | null; specification: string; category: string; region: string; unit: string; price: number; validUntil: string; hidden: boolean }[];
  laborQuotes: { type: string; unit: string; price: number; region: string; validUntil: string }[];
}
const emptyForm = { code: '', name: '', contactName: '', contactInfo: '', loginEmail: '', initialPassword: '' };

export default function AdminResellersPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [items, setItems] = useState<Reseller[]>([]);
  const [companies, setCompanies] = useState<AdminCompany[]>([]);
  const [assignmentDrafts, setAssignmentDrafts] = useState<Record<string, string>>({});
  const [assigningId, setAssigningId] = useState('');
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedReseller, setSelectedReseller] = useState<Reseller | null>(null);
  const [assignedCompanies, setAssignedCompanies] = useState<AdminCompany[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [selectedCompany, setSelectedCompany] = useState<AdminCompany | null>(null);
  const [companyDetail, setCompanyDetail] = useState<CompanyDetailSummary | null>(null);
  const [companyDetailLoading, setCompanyDetailLoading] = useState(false);
  const [companyDetailError, setCompanyDetailError] = useState('');

  async function load(refresh = false) {
    if (refresh) setLoading(true);
    try {
      const [resellers, availableCompanies] = await Promise.all([
        apiRequest<Reseller[]>('/api/v1/admin/resellers'),
        apiRequest<AdminCompany[]>('/api/v1/admin/resellers/companies'),
      ]);
      setItems(resellers);
      setCompanies(availableCompanies);
    }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : '代理列表加载失败。'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void Promise.resolve().then(() => load()); }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(''); setNotice('');
    try {
      await apiRequest<Reseller>('/api/v1/admin/resellers', { method: 'POST', body: JSON.stringify(form) });
      setForm(emptyForm); setCreateOpen(false); setNotice('代理账号已创建，可以将登录邮箱和初始密码交付给代理。'); await load();
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : '代理创建失败。'); }
    finally { setSaving(false); }
  }

  useEffect(() => {
    if (!createOpen && !selectedReseller && !selectedCompany) return undefined;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        if (selectedCompany) setSelectedCompany(null);
        else {
          setCreateOpen(false);
          setSelectedReseller(null);
        }
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [createOpen, selectedReseller, selectedCompany, saving]);

  async function openDetails(item: Reseller) {
    setSelectedReseller(item);
    setAssignedCompanies([]);
    setDetailLoading(true);
    setDetailError('');
    try {
      setAssignedCompanies(await apiRequest<AdminCompany[]>(`/api/v1/admin/resellers/${item.id}/companies`));
    } catch (requestError) {
      setDetailError(requestError instanceof Error ? requestError.message : '代理详情加载失败。');
    } finally {
      setDetailLoading(false);
    }
  }

  async function openCompanyDetails(company: AdminCompany) {
    setSelectedCompany(company);
    setCompanyDetail(null);
    setCompanyDetailLoading(true);
    setCompanyDetailError('');
    try {
      setCompanyDetail(await apiRequest<CompanyDetailSummary>(`/api/v1/admin/marketplace/companies/${company.companyId}`));
    } catch (requestError) {
      setCompanyDetailError(requestError instanceof Error ? requestError.message : '企业详情加载失败。');
    } finally {
      setCompanyDetailLoading(false);
    }
  }

  async function assignCompany(resellerId: string) {
    const companyId = assignmentDrafts[resellerId];
    if (!companyId) return;
    setAssigningId(resellerId); setError(''); setNotice('');
    try {
      await apiRequest(`/api/v1/admin/resellers/${resellerId}/companies/${companyId}`, { method: 'PUT' });
      setNotice('企业已分配给该代理。');
      setAssignmentDrafts((current) => ({ ...current, [resellerId]: '' }));
      await load();
    } catch (requestError) { setError(requestError instanceof Error ? requestError.message : '企业分配失败。'); }
    finally { setAssigningId(''); }
  }

  function logout() { signOut(); navigate('/admin/login', { replace: true }); }

  return <div className="admin-page admin-resellers-page">
    <AdminSidebar />
    <div className="admin-stage"><AdminTopbar title="代理管理" onLogout={logout} />
      <main className="admin-reseller-content"><div className="admin-heading"><div><span className="admin-kicker">PARTNER OPERATIONS</span><h1>代理管理</h1></div><div className="admin-reseller-heading-actions"><button className="admin-refresh" type="button" onClick={() => void load(true)} disabled={loading}>{loading ? '同步中…' : '刷新'}</button><button className="admin-reseller-create" type="button" onClick={() => { setError(''); setCreateOpen(true); }}>创建代理账号</button></div></div><AdminWorkspaceTabs group="saas" />
        {error && !createOpen && <div className="admin-error" role="alert">{error}</div>}{notice && <div className="admin-reseller-notice" role="status">{notice}</div>}
        <section className="admin-reseller-layout"><section className="admin-reseller-list"><header><div><span className="admin-kicker">REGISTERED PARTNERS</span><h2>代理列表</h2></div><span>{items.length} 个代理</span></header>
          {loading ? <div className="admin-empty">正在加载代理列表…</div> : !items.length ? <div className="admin-empty">尚未创建代理账号</div> : <div className="admin-reseller-table-scroll"><table className="admin-reseller-table"><thead><tr><th scope="col">代理信息</th><th scope="col">状态</th><th scope="col">分配企业</th><th scope="col">已分配企业</th><th scope="col" className="admin-reseller-action-heading">操作</th></tr></thead><tbody>{items.map((item) => <tr className="admin-reseller-row" key={item.id} tabIndex={0} onClick={() => void openDetails(item)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); void openDetails(item); } }}>
            <td><div className="admin-reseller-identity"><strong>{item.name}</strong><small>{item.code} · {item.loginEmail || '未绑定登录账号'}</small></div></td>
            <td><span className={`admin-status ${item.status === 'ACTIVE' ? 'approved' : 'rejected'}`}>{item.status === 'ACTIVE' ? '正常' : '已暂停'}</span></td>
            <td><div className="admin-reseller-assign"><select aria-label={`选择分配给${item.name}的企业`} value={assignmentDrafts[item.id] || ''} onClick={(event) => event.stopPropagation()} onChange={(event) => setAssignmentDrafts((current) => ({ ...current, [item.id]: event.target.value }))}><option value="">选择企业进行分配</option>{companies.map((company) => <option key={company.companyId} value={company.companyId}>{company.companyName}</option>)}</select><button type="button" disabled={!assignmentDrafts[item.id] || assigningId === item.id} onClick={(event) => { event.stopPropagation(); void assignCompany(item.id); }}>{assigningId === item.id ? '分配中…' : '分配'}</button></div></td>
            <td><span className="admin-reseller-company-count">{item.companyCount} 家企业</span></td>
            <td className="admin-reseller-action-cell"><button className="admin-reseller-detail-trigger" type="button" onClick={(event) => { event.stopPropagation(); void openDetails(item); }}>查看详情</button></td>
          </tr>)}</tbody></table></div>}
        </section></section>
        {createOpen && <div className="admin-reseller-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target && !saving) setCreateOpen(false); }}><div className="admin-reseller-modal" role="dialog" aria-modal="true" aria-labelledby="create-reseller-title">
          <header><div><span className="admin-kicker">NEW PARTNER</span><h2 id="create-reseller-title">创建代理账号</h2><p>登录账号只允许一个代理管理员使用。</p></div><button className="admin-reseller-modal-close" type="button" aria-label="关闭创建代理账号弹窗" onClick={() => setCreateOpen(false)} disabled={saving}>×</button></header>
          {error && <div className="admin-error" role="alert">{error}</div>}
          <form className="admin-reseller-form" onSubmit={create}>
            <label>代理编码<input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} maxLength={64} required /></label>
            <label>代理名称<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={160} required /></label>
            <label>联系人<input value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} maxLength={120} /></label>
            <label>联系方式<input value={form.contactInfo} onChange={(e) => setForm({ ...form, contactInfo: e.target.value })} maxLength={200} /></label>
            <label>登录邮箱<input type="email" value={form.loginEmail} onChange={(e) => setForm({ ...form, loginEmail: e.target.value })} maxLength={320} required /></label>
            <label>初始密码<input type="password" value={form.initialPassword} onChange={(e) => setForm({ ...form, initialPassword: e.target.value })} minLength={8} maxLength={72} autoComplete="new-password" required /></label>
            <footer><button className="admin-reseller-modal-cancel" type="button" onClick={() => setCreateOpen(false)} disabled={saving}>取消</button><button type="submit" disabled={saving}>{saving ? '创建中…' : '创建代理账号'}</button></footer>
          </form>
        </div></div>}
        {selectedReseller && <div className="admin-reseller-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setSelectedReseller(null); }}><div className="admin-reseller-modal admin-reseller-detail-modal" role="dialog" aria-modal="true" aria-labelledby="reseller-detail-title">
          <header><div><span className="admin-kicker">PARTNER DETAILS</span><h2 id="reseller-detail-title">{selectedReseller.name}</h2><p>代理账号与企业关联信息</p></div><button className="admin-reseller-modal-close" type="button" aria-label="关闭代理详情" onClick={() => setSelectedReseller(null)}>×</button></header>
          <div className="admin-reseller-detail-grid">
            <div><span>代理编码</span><strong>{selectedReseller.code}</strong></div>
            <div><span>账号状态</span><strong><span className={`admin-status ${selectedReseller.status === 'ACTIVE' ? 'approved' : 'rejected'}`}>{selectedReseller.status === 'ACTIVE' ? '正常' : '已暂停'}</span></strong></div>
            <div><span>登录邮箱</span><strong>{selectedReseller.loginEmail || '未绑定登录账号'}</strong></div>
            <div><span>联系人</span><strong>{selectedReseller.contactName || '未填写'}</strong></div>
            <div><span>联系方式</span><strong>{selectedReseller.contactInfo || '未填写'}</strong></div>
            <div><span>已分配企业</span><strong>{selectedReseller.companyCount} 家</strong></div>
            <div><span>创建时间</span><strong>{new Date(selectedReseller.createdAt).toLocaleString('zh-CN', { hour12: false })}</strong></div>
            <div><span>最近更新</span><strong>{new Date(selectedReseller.updatedAt).toLocaleString('zh-CN', { hour12: false })}</strong></div>
          </div>
          <section className="admin-reseller-assigned-list"><h3>关联企业</h3>{detailLoading ? <p>正在加载企业列表…</p> : detailError ? <p className="admin-reseller-detail-error" role="alert">{detailError}</p> : assignedCompanies.length ? <ul>{assignedCompanies.map((company) => <li key={company.companyId}><button type="button" onClick={() => void openCompanyDetails(company)}><span>{company.companyName}</span><span aria-hidden="true">查看详情 →</span></button></li>)}</ul> : <p>暂未分配企业</p>}</section>
        </div></div>}
        {selectedCompany && <div className="admin-reseller-modal-backdrop admin-reseller-company-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) setSelectedCompany(null); }}><section className="admin-reseller-modal admin-reseller-company-modal" role="dialog" aria-modal="true" aria-labelledby="reseller-company-title">
          <header><div><span className="admin-kicker">COMPANY DETAILS</span><h2 id="reseller-company-title">{companyDetail?.profile?.name || companyDetail?.certification?.companyName || selectedCompany.companyName}</h2><p>{companyDetail?.registeredName || '企业认证、档案与经营资料'}</p></div><button className="admin-reseller-modal-close" type="button" aria-label="关闭企业详情" onClick={() => setSelectedCompany(null)}>×</button></header>
          {companyDetailLoading ? <div className="admin-empty">正在读取企业详情…</div> : companyDetailError ? <div className="admin-error" role="alert">{companyDetailError}</div> : companyDetail && <>
            <section className="admin-reseller-company-section"><h3>企业与认证</h3><dl><div><dt>认证状态</dt><dd>{companyDetail.certification?.status === 'APPROVED' ? '已认证' : companyDetail.certification?.status === 'PENDING' ? '待审核' : companyDetail.certification?.status === 'REJECTED' ? '未通过' : '未提交'}</dd></div><div><dt>登录账号</dt><dd>{companyDetail.accountEmails.join('、') || '—'}</dd></div><div><dt>认证联系人</dt><dd>{companyDetail.certification?.contactName || '—'}</dd></div><div><dt>认证联系方式</dt><dd>{companyDetail.certification?.contactInfo || '—'}</dd></div><div><dt>服务地区</dt><dd>{companyDetail.certification?.serviceAreas.join('、') || '—'}</dd></div><div><dt>所在城市</dt><dd>{companyDetail.profile?.city || '—'}</dd></div><div><dt>业务联系人</dt><dd>{companyDetail.profile?.publicContactName || '—'}</dd></div><div><dt>业务联系方式</dt><dd>{companyDetail.profile?.publicContactInfo || '—'}</dd></div></dl>{companyDetail.profile?.intro && <p className="admin-reseller-company-intro">{companyDetail.profile.intro}</p>}</section>
            <section className="admin-reseller-company-section"><h3>经营资料</h3><div className="admin-reseller-company-stats"><div><strong>{companyDetail.cases.length}</strong><span>企业案例</span></div><div><strong>{companyDetail.materialQuotes.length}</strong><span>材料报价</span></div><div><strong>{companyDetail.styleProfile.profiles.length}</strong><span>风格资料</span></div><div><strong>{companyDetail.laborQuotes.length}</strong><span>人工报价</span></div></div>
              {companyDetail.cases.length > 0 && <div className="admin-reseller-company-records"><h4>案例</h4>{companyDetail.cases.slice(0, 4).map((item) => <p key={item.id}><strong>{item.title}</strong><span>{item.style || '未填写风格'}{item.area ? ` · ${item.area}㎡` : ''}</span></p>)}</div>}
              {companyDetail.materialQuotes.length > 0 && <div className="admin-reseller-company-records"><h4>材料报价</h4>{companyDetail.materialQuotes.slice(0, 5).map((item) => <p key={item.id}><strong>{item.name}</strong><span>{item.brand || item.specification} · ¥{item.price.toLocaleString('zh-CN')} / {item.unit} · 有效至 {item.validUntil}{item.hidden ? ' · 已下架' : ''}</span></p>)}</div>}
              {companyDetail.styleProfile.profiles.length > 0 && <div className="admin-reseller-company-records"><h4>擅长风格</h4>{companyDetail.styleProfile.profiles.map((item) => <p key={item.style}><strong>{item.name}</strong><span>{item.regions.join('、') || '未限定地区'} · ¥{item.minBudgetWan}万{item.maxBudgetWan == null ? '起' : ` - ¥${item.maxBudgetWan}万`}</span></p>)}</div>}
            </section>
            <footer className="admin-reseller-company-footer"><button type="button" onClick={() => navigate(`/admin/marketplace/companies/${selectedCompany.companyId}`)}>打开完整企业档案</button></footer>
          </>}
        </section></div>}
      </main>
    </div></div>;
}
