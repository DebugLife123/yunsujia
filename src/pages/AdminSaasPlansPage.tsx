import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import { apiRequest } from '../services/authSession';
import type { SubscriptionPlan } from '../services/subscription';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './AdminResellersPage.css';
import './AdminSaasPlansPage.css';

type Draft = Omit<SubscriptionPlan, 'storageLimitBytes'> & { storageLimitMb: number };
const toDraft = (plan: SubscriptionPlan): Draft => ({ ...plan, storageLimitMb: Math.round(plan.storageLimitBytes / 1024 ** 2) });

export default function AdminSaasPlansPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [editing, setEditing] = useState<SubscriptionPlan | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    setError('');
    try { setPlans(await apiRequest<SubscriptionPlan[]>('/api/v1/admin/saas/plans')); }
    catch (reason) { setError(reason instanceof Error ? reason.message : '套餐列表加载失败。'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void Promise.resolve().then(load); }, []);

  function openEditor(plan: SubscriptionPlan) {
    setEditing(plan);
    setDraft(toDraft(plan));
    setError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || !draft) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const updated = await apiRequest<SubscriptionPlan>(`/api/v1/admin/saas/plans/${encodeURIComponent(editing.code)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: draft.name.trim(), trialDays: draft.trialDays, generationQuota: draft.generationQuota,
          storageLimitBytes: draft.storageLimitMb * 1024 ** 2, materialLimit: draft.materialLimit,
          caseLimit: draft.caseLimit, monthlyPriceCents: draft.monthlyPriceCents, active: draft.active,
        }),
      });
      setPlans((items) => items.map((item) => item.code === updated.code ? updated : item));
      setEditing(null); setDraft(null); setNotice(`${updated.name} 套餐已更新。`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '套餐保存失败。'); }
    finally { setSaving(false); }
  }

  function logout() { signOut(); navigate('/admin/login', { replace: true }); }

  return <div className="admin-page admin-resellers-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="套餐管理" onLogout={logout} />
    <main className="admin-reseller-content admin-saas-plans-content">
      <div className="admin-heading"><div><span className="admin-kicker">SAAS PLAN OPERATIONS</span><h1>套餐管理</h1></div><button className="admin-refresh" type="button" disabled={loading} onClick={() => { setLoading(true); void load(); }}>{loading ? '同步中…' : '刷新'}</button></div>
      <AdminWorkspaceTabs group="saas" />
      {error && !editing && <div className="admin-error" role="alert">{error}</div>}{notice && <div className="admin-reseller-notice" role="status">{notice}</div>}
      <section className="admin-reseller-list admin-saas-plan-panel"><header><div><span className="admin-kicker">AVAILABLE PLANS</span><h2>订阅套餐</h2></div><span>{plans.length} 个套餐</span></header>
        {loading ? <div className="admin-empty">正在加载套餐…</div> : plans.length === 0 ? <div className="admin-empty">暂无套餐</div> : <div className="admin-reseller-table-scroll"><table className="admin-reseller-table admin-saas-plan-table"><thead><tr><th scope="col">套餐</th><th scope="col">试用</th><th scope="col">AI 生图</th><th scope="col">材料 / 案例</th><th scope="col">存储</th><th scope="col">月价</th><th scope="col">状态</th><th scope="col">操作</th></tr></thead><tbody>{plans.map((plan) => <tr key={plan.code}>
          <td><strong>{plan.name}</strong><small>{plan.code}</small></td><td>{plan.trialDays} 天</td><td>{plan.generationQuota.toLocaleString()} 次</td><td>{plan.materialLimit} 条 / {plan.caseLimit} 个</td><td>{Math.round(plan.storageLimitBytes / 1024 ** 2).toLocaleString()} MB</td><td>¥{(plan.monthlyPriceCents / 100).toFixed(2)}</td><td><span className={`admin-status ${plan.active ? 'approved' : 'rejected'}`}>{plan.active ? '启用中' : '已停用'}</span></td><td><button className="admin-reseller-detail-trigger" type="button" onClick={() => openEditor(plan)}>编辑</button></td>
        </tr>)}</tbody></table></div>}
      </section>
    </main>
    {editing && draft && <div className="admin-saas-plan-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) { setEditing(null); setDraft(null); } }}><section className="admin-saas-plan-dialog" role="dialog" aria-modal="true" aria-labelledby="saas-plan-dialog-title">
      <header><div><span className="admin-kicker">EDIT PLAN · {editing.code}</span><h2 id="saas-plan-dialog-title">编辑套餐</h2></div><button type="button" aria-label="关闭套餐编辑" disabled={saving} onClick={() => { setEditing(null); setDraft(null); }}>×</button></header>
      {error && <div className="admin-error" role="alert">{error}</div>}
      <form onSubmit={(event) => void save(event)}><label>套餐名称<input required maxLength={80} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
        <div className="admin-saas-plan-fields"><label>试用天数<input type="number" min="0" value={draft.trialDays} onChange={(event) => setDraft({ ...draft, trialDays: Number(event.target.value) })} /></label><label>月价（元）<input type="number" min="0" step="0.01" value={(draft.monthlyPriceCents / 100).toFixed(2)} onChange={(event) => setDraft({ ...draft, monthlyPriceCents: Math.round(Number(event.target.value) * 100) })} /></label><label>AI 生图次数<input type="number" min="0" value={draft.generationQuota} onChange={(event) => setDraft({ ...draft, generationQuota: Number(event.target.value) })} /></label><label>存储空间（MB）<input type="number" min="0" value={draft.storageLimitMb} onChange={(event) => setDraft({ ...draft, storageLimitMb: Number(event.target.value) })} /></label><label>材料数量上限<input type="number" min="0" value={draft.materialLimit} onChange={(event) => setDraft({ ...draft, materialLimit: Number(event.target.value) })} /></label><label>案例数量上限<input type="number" min="0" value={draft.caseLimit} onChange={(event) => setDraft({ ...draft, caseLimit: Number(event.target.value) })} /></label></div>
        <label className="admin-saas-plan-active"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} />{editing.code === 'TRIAL' ? '启用试用套餐' : '允许企业申请'}</label>
        <footer><button type="button" disabled={saving} onClick={() => { setEditing(null); setDraft(null); }}>取消</button><button className="primary" type="submit" disabled={saving}>{saving ? '保存中…' : '保存套餐'}</button></footer>
      </form>
    </section></div>}
  </div></div>;
}
