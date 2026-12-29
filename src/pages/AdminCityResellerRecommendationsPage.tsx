import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import CityResellerRecommendationList from '../components/CityResellerRecommendationList';
import ProvinceAffiliationPreview from '../components/ProvinceAffiliationPreview';
import { useProvinceAffiliation } from '../services/resellerAffiliation';
import { apiRequest } from '../services/authSession';
import { adminRecommendationPath, recommendationStatuses, type CityResellerRecommendation, type RecommendationPage,
  type RecommendationStatus } from '../services/cityResellerRecommendations';
import { shanghaiDay } from '../services/resellerFollowUp';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';

export default function AdminCityResellerRecommendationsPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [status, setStatus] = useState<RecommendationStatus | ''>('PENDING');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ query: string; attempt: number; data?: RecommendationPage; error?: string }>();
  const [selected, setSelected] = useState<string>();
  const [effectiveFrom, setEffectiveFrom] = useState(() => shanghaiDay.format());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const saving = useRef(false);
  const query = '?' + new URLSearchParams({ page: String(page), ...(status ? { status } : {}) }).toString();
  const current = response?.query === query && response.attempt === attempt ? response : undefined;
  const activating = current?.data?.items.find((item) => item.id === selected && item.status === 'APPROVED');
  const provincePreview = useProvinceAffiliation(activating?.province ?? '', activating?.city ?? '', effectiveFrom);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<RecommendationPage>(adminRecommendationPath + query, { signal: controller.signal, cache: 'no-store' })
      .then((data) => { if (!controller.signal.aborted) setResponse({ query, attempt, data }); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResponse({ query, attempt, error: error instanceof Error ? error.message : '推荐列表加载失败。' });
      });
    return () => controller.abort();
  }, [query, attempt]);

  async function save(event: FormEvent<HTMLFormElement>, item: CityResellerRecommendation, action: 'review' | 'activate') {
    event.preventDefault();
    if (saving.current || (action === 'activate' && !provincePreview.data)) return;
    const form = new FormData(event.currentTarget);
    if (action === 'review' && form.get('decision') === 'REJECT' && !String(form.get('note') ?? '').trim()) {
      setActionError('请填写驳回原因。');
      return;
    }
    saving.current = true;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const updated = await apiRequest<CityResellerRecommendation>(adminRecommendationPath + '/' + item.id + '/' + action, {
        method: 'POST', body: JSON.stringify({
          ...Object.fromEntries(form),
          ...(action === 'activate' && provincePreview.data &&
            { provinceConfirmation: { territoryId: provincePreview.data.provinceTerritoryId } }),
        }),
      });
      const feedback = { APPROVED: '推荐已通过，可登记合同日期并开通账号。', REJECTED: '已驳回，推荐方可查看总部意见。',
        ACTIVATED: '市级代理账号已开通，辖区按合同日期生效。', PENDING: '' };
      setNotice(feedback[updated.status]);
      setSelected(undefined);
      if (status && status !== updated.status) {
        setStatus(updated.status);
        setPage(1);
      }
      setAttempt((value) => value + 1);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '操作失败，请重试。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function actions(item: CityResellerRecommendation) {
    if (item.status !== 'PENDING' && item.status !== 'APPROVED') return null;
    const reviewing = item.status === 'PENDING';
    const label = reviewing ? '审核推荐' : '开通市代账号';
    if (selected !== item.id) return <div className="city-recommendation-actions">
      <button className="admin-refresh" type="button" disabled={busy} onClick={() => {
        setActionError('');
        setEffectiveFrom(shanghaiDay.format());
        setSelected(item.id);
      }}>{label}</button>
    </div>;

    return <form className="city-recommendation-form" onSubmit={(event) => void save(event, item, reviewing ? 'review' : 'activate')}>
      {reviewing ? <>
        <label><span id="recommendation-decision-label">审核结果</span><select name="decision" aria-labelledby="recommendation-decision-label" defaultValue="" required disabled={busy}>
          <option value="">请选择</option><option value="APPROVE">通过推荐</option><option value="REJECT">驳回推荐</option>
        </select></label>
        <label className="city-recommendation-wide">总部意见（驳回时必填）<textarea name="note" maxLength={500} disabled={busy} /></label>
      </> : <>
        <label>代理编码<input name="code" maxLength={64} required disabled={busy} /></label>
        <label>登录邮箱<input name="loginEmail" type="email" maxLength={320} required disabled={busy} /></label>
        <label>初始密码<input name="initialPassword" type="password" minLength={8} maxLength={72} autoComplete="new-password" required disabled={busy} /></label>
        <label>合同生效日期<input name="effectiveFrom" type="date" min="2000-01-01" max="9999-12-31"
          value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} required disabled={busy} /></label>
        <ProvinceAffiliationPreview preview={provincePreview} disabled={busy} />
      </>}
      {actionError && <p className="city-recommendation-wide city-recommendation-error" role="alert">{actionError}</p>}
      <div className="city-recommendation-actions">
        <button className="admin-refresh" type="submit" disabled={busy || (!reviewing && !provincePreview.data)}>{busy ? '保存中…' : reviewing ? '保存审核结果' : '确认开通'}</button>
        <button className="admin-refresh" type="button" disabled={busy} onClick={() => setSelected(undefined)}>取消</button>
      </div>
    </form>;
  }

  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="市代推荐审批" onLogout={() => { signOut(); navigate('/admin/login', { replace: true }); }} />
    <main className="city-recommendation-layout">
      <AdminWorkspaceTabs group="saas" />
      <h1>市代推荐审批</h1>
      <p>核对签约主体、城市归属和现有辖区合同。审批通过后，登记合同生效日并开通市代账号。</p>
      <div className="city-recommendation-filter">
        <label htmlFor="city-recommendation-status">审核状态</label>
        <select id="city-recommendation-status" value={status} disabled={busy} onChange={(event) => {
          setStatus(event.target.value as RecommendationStatus | '');
          setPage(1);
          setSelected(undefined);
        }}>
          <option value="">全部状态</option>
          {Object.entries(recommendationStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button className="admin-refresh" type="button" disabled={busy || !current} onClick={() => {
          setSelected(undefined);
          setAttempt((value) => value + 1);
        }}>刷新</button>
        <Link to="/admin/resellers">代理管理</Link>
      </div>
      {notice && <p role="status">{notice}</p>}
      {current?.error && <p className="admin-error" role="alert">{current.error}</p>}
      {!current && <p role="status">正在读取推荐记录…</p>}
      {current?.data && <>
        <CityResellerRecommendationList items={current.data.items} renderActions={actions} showRecommender />
        {(page > 1 || current.data.hasNext) && <div className="city-recommendation-pagination">
          <button className="admin-refresh" type="button" disabled={busy || page === 1}
            onClick={() => { setSelected(undefined); setPage(page - 1); }}>上一页</button>
          <span>第 {page} 页</span>
          <button className="admin-refresh" type="button" disabled={busy || !current.data.hasNext}
            onClick={() => { setSelected(undefined); setPage(page + 1); }}>下一页</button>
        </div>}
      </>}
    </main>
  </div></div>;
}
