import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import SaasRegionFields from '../components/SaasRegionFields';
import { apiRequest } from '../services/authSession';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './AdminTerritoryReviewPage.css';

const endpoint = '/api/v1/admin/resellers/territory-reviews';

type Contract = {
  province: string;
  city: string | null;
  effectiveFrom: string;
  effectiveUntil: string | null;
};
type ReviewItem = {
  id: string;
  resellerName: string;
  resellerCode: string;
  original: Contract;
  receivesProvinceShare: boolean;
  provinceCode: string | null;
  cityCode: string | null;
  regionConfirmed: boolean;
  conflict: {
    resellerName: string;
    resellerCode: string;
    effectiveFrom: string;
    effectiveUntil: string | null;
  } | null;
};
type ReviewPage = { items: ReviewItem[]; hasNext: boolean };
type LoadState = { page: number; attempt: number; data?: ReviewPage; error?: string };

function dateRange(from: string, until: string | null) {
  return from + ' 至 ' + (until ?? '长期');
}

function ReviewForm({ item, busy, onBusy, onClose, onSaved }: {
  item: ReviewItem;
  busy: boolean;
  onBusy: (busy: boolean) => void;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [region, setRegion] = useState({ province: item.provinceCode ?? '', city: item.cityCode ?? '' });
  const [effectiveFrom, setEffectiveFrom] = useState(item.original.effectiveFrom);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const cityRequired = !item.receivesProvinceShare;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current || !region.province || (cityRequired && !region.city)) return;
    const values = new FormData(event.currentTarget);
    const reason = String(values.get('reason') ?? '').trim();
    if (!reason) {
      setError('请填写处理原因。');
      return;
    }
    saving.current = true;
    onBusy(true);
    setError('');
    try {
      await apiRequest(endpoint + '/' + item.id, {
        method: 'PUT',
        body: JSON.stringify({
          original: item.original, province: region.province, city: cityRequired ? region.city : null,
          effectiveFrom, effectiveUntil: values.get('effectiveUntil') || null, reason,
        }),
      });
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : '辖区核对保存失败。');
    } finally {
      saving.current = false;
      onBusy(false);
    }
  }

  return <form id={'territory-review-' + item.id} className="territory-review-form" onSubmit={(event) => void submit(event)}>
    <SaasRegionFields value={region} onChange={setRegion} cityRequired={cityRequired} disabled={busy} />
    <label>合同生效日期<input type="date" min="2000-01-01" max="9999-12-31" value={effectiveFrom} required disabled={busy}
      onChange={(event) => setEffectiveFrom(event.target.value)} /></label>
    <label>最后有效日期（长期可留空）<input name="effectiveUntil" type="date" min={effectiveFrom || '2000-01-01'} max="9999-12-31"
      defaultValue={item.original.effectiveUntil ?? ''} disabled={busy} /></label>
    <label className="territory-review-wide">处理原因<textarea name="reason" required maxLength={180} rows={3} disabled={busy}
      placeholder="填写核对依据，例如合同编号或日期调整原因" /></label>
    {error && <p className="admin-error territory-review-wide" role="alert">{error}</p>}
    <div className="territory-review-actions territory-review-wide">
      <button className="admin-refresh territory-review-save" type="submit"
        disabled={busy || !region.province || (cityRequired && !region.city)}>{busy ? '保存中…' : '保存核对结果'}</button>
      <button className="admin-refresh" type="button" disabled={busy} onClick={onClose}>取消</button>
    </div>
  </form>;
}

export default function AdminTerritoryReviewPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<LoadState>();
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const current = response?.page === page && response.attempt === attempt ? response : undefined;
  const data = current?.data;

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<ReviewPage>(endpoint + '?page=' + page, { signal: controller.signal, cache: 'no-store' })
      .then((data) => { if (!controller.signal.aborted) setResponse({ page, attempt, data }); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResponse({ page, attempt, error: error instanceof Error ? error.message : '辖区清单加载失败。' });
      });
    return () => controller.abort();
  }, [page, attempt]);

  function reload(nextPage = page) {
    setEditing(undefined);
    setPage(nextPage);
    setAttempt((value) => value + 1);
  }

  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="辖区待核对" onLogout={() => { signOut(); navigate('/admin/login', { replace: true }); }} />
    <main className="territory-review-layout">
      <AdminWorkspaceTabs group="saas" />
      <header className="admin-heading territory-review-heading">
        <div><h1>辖区待核对</h1><p>依据原合同核对省市和有效期。已锁定订单继续按原归属结算。</p></div>
        <button className="admin-refresh" type="button" disabled={busy || !current} onClick={() => reload()}>刷新清单</button>
      </header>
      {notice && <p className="territory-review-notice" role="status">{notice}</p>}
      {!current && <p role="status">正在读取待核对辖区…</p>}
      {current?.error && <p className="admin-error" role="alert">{current.error}</p>}
      {data && (data.items.length ? <ul className="territory-review-list">{data.items.map((item) => (
        <li key={item.id}>
          <article className="territory-review-card">
            <header>
              <div><h2>{item.resellerName}</h2><p>{item.resellerCode} · {item.receivesProvinceShare ? '省级辖区' : '市级辖区'}</p></div>
              <div className="territory-review-reasons">
                {!item.regionConfirmed && <span>地区无法匹配</span>}
                {item.conflict && <span>合同有效期重叠</span>}
              </div>
            </header>
            <dl>
              <div><dt>原合同辖区</dt><dd>{[item.original.province, item.original.city].filter(Boolean).join(' / ')}</dd></div>
              <div><dt>原合同有效期</dt><dd>{dateRange(item.original.effectiveFrom, item.original.effectiveUntil)}</dd></div>
              {item.conflict && <div><dt>重叠合同</dt><dd>
                {item.conflict.resellerName}（{item.conflict.resellerCode}） · {dateRange(item.conflict.effectiveFrom, item.conflict.effectiveUntil)}
              </dd></div>}
            </dl>
            {editing === item.id ? <ReviewForm key={item.id} item={item} busy={busy} onBusy={setBusy} onClose={() => setEditing(undefined)}
              onSaved={() => { setNotice(item.resellerName + '的辖区核对结果已保存。'); reload(1); }} />
              : <button className="admin-refresh" type="button" disabled={busy} onClick={() => { setNotice(''); setEditing(item.id); }}>
                核对辖区
              </button>}
          </article>
        </li>
      ))}</ul> : <p className="territory-review-card">{page === 1 ? '当前没有待核对的辖区。' : '当前页没有待核对的辖区。'}</p>)}
      {data && (page > 1 || data.hasNext) && <nav className="territory-review-actions" aria-label="待核对辖区分页">
        <button className="admin-refresh" type="button" disabled={busy || page === 1} onClick={() => reload(page - 1)}>上一页</button>
        <span>第 {page} 页</span>
        <button className="admin-refresh" type="button" disabled={busy || !data.hasNext} onClick={() => reload(page + 1)}>下一页</button>
      </nav>}
    </main>
  </div></div>;
}
