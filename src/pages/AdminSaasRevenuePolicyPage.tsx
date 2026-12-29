import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminSidebar from '../components/AdminSidebar';
import AdminTopbar from '../components/AdminTopbar';
import AdminWorkspaceTabs from '../components/AdminWorkspaceTabs';
import {
  loadRevenuePolicyWorkspace, publishRevenuePolicy, saveRevenuePolicy,
  type RevenuePolicyInput, type RevenuePolicyWorkspace,
} from '../services/saasRevenue';
import { useAppStore } from '../stores/appStore';
import './AdminPage.css';
import './AdminSaasRevenuePolicyPage.css';

const rateFields = [
  { key: 'provinceOnlyRate', label: '仅有省级代理 · 省级比例' },
  { key: 'provinceWithCityRate', label: '设有市级代理 · 省级比例' },
  { key: 'cityRate', label: '设有市级代理 · 市级比例' },
] as const;

type RateKey = typeof rateFields[number]['key'];
type Rates = Pick<RevenuePolicyInput, RateKey>;
type PolicyForm = Record<RateKey, string> & Pick<RevenuePolicyInput, 'decisionStatus' | 'decisionNote'>;

function policyForm(workspace: RevenuePolicyWorkspace): PolicyForm {
  const basis = workspace.draft ?? workspace.active;
  return {
    provinceOnlyRate: String(basis?.provinceOnlyRate ?? 10),
    provinceWithCityRate: String(basis?.provinceWithCityRate ?? 10),
    cityRate: String(basis?.cityRate ?? 38),
    decisionStatus: workspace.draft?.decisionStatus ?? 'PENDING_CONFIRMATION',
    decisionNote: workspace.draft?.decisionNote ?? '',
  };
}

function Distribution({ rates }: { rates: Rates }) {
  const scenarios = [
    { name: '无匹配的省、市级代理', province: 0, city: null },
    { name: '仅有市级代理', province: 0, city: rates.cityRate },
    { name: '仅有省级代理', province: rates.provinceOnlyRate, city: null },
    { name: '同一区域有省、市级代理', province: rates.provinceWithCityRate, city: rates.cityRate },
  ];

  return <div className="revenue-policy-distribution">
    {scenarios.map(({ name, province, city }) => {
      const headquarters = 100 - province - (city ?? 0);
      return <div key={name}>
        <h3>{name}</h3>
        <div className="revenue-policy-bar" aria-hidden="true">
          <span className="headquarters" style={{ flexGrow: headquarters }} />
          {province > 0 && <span className="province" style={{ flexGrow: province }} />}
          {city !== null && city > 0 && <span className="city" style={{ flexGrow: city }} />}
        </div>
        <dl className="revenue-policy-legend">
          <div className="headquarters"><dt>总部</dt><dd>{headquarters}%</dd></div>
          {province > 0 && <div className="province"><dt>省级</dt><dd>{province}%</dd></div>}
          {city !== null && <div className="city"><dt>市级</dt><dd>{city}%</dd></div>}
        </dl>
      </div>;
    })}
  </div>;
}

const activatedDate = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short',
});

export default function AdminSaasRevenuePolicyPage() {
  const navigate = useNavigate();
  const signOut = useAppStore((state) => state.signOut);
  const [workspace, setWorkspace] = useState<RevenuePolicyWorkspace | null>(null);
  const [form, setForm] = useState<PolicyForm | null>(null);
  const [busy, setBusy] = useState<'loading' | 'saving' | 'publishing' | null>('loading');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function applyWorkspace(next: RevenuePolicyWorkspace) {
    setWorkspace(next);
    setForm(policyForm(next));
  }

  async function load(signal?: AbortSignal) {
    try {
      const result = await loadRevenuePolicyWorkspace(signal);
      if (!signal?.aborted) applyWorkspace(result);
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : '分益方案加载失败。');
    } finally {
      if (!signal?.aborted) setBusy(null);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return load(controller.signal);
    });
    return () => controller.abort();
  }, []);

  function refresh() {
    setBusy('loading');
    setError('');
    setNotice('');
    void load();
  }

  const draft = workspace?.draft ?? null;
  const dirty = form && workspace && Object.entries(policyForm(workspace))
    .some(([key, value]) => form[key as keyof PolicyForm] !== value);
  const rates = form && rateFields.every(({ key }) => /^\d{1,3}$/.test(form[key]) && Number(form[key]) <= 100)
    ? { provinceOnlyRate: Number(form.provinceOnlyRate), provinceWithCityRate: Number(form.provinceWithCityRate),
        cityRate: Number(form.cityRate) }
    : null;
  const valid = rates && rates.provinceWithCityRate + rates.cityRate <= 100;
  const canPublish = draft?.decisionStatus === 'CONFIRMED' && !dirty && !busy;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form || !rates || !valid || !workspace || busy) return;
    setBusy('saving');
    setError('');
    setNotice('');
    try {
      const saved = await saveRevenuePolicy({
        ...rates, decisionStatus: form.decisionStatus, decisionNote: form.decisionNote.trim(),
      }, draft);
      applyWorkspace({ ...workspace, draft: saved });
      setNotice(`第 ${saved.version} 版草稿已保存。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '分益草稿保存失败。');
    } finally {
      setBusy(null);
    }
  }

  async function publish() {
    if (!draft || !workspace || !canPublish
      || !window.confirm(`发布第 ${draft.version} 版？发布后，新生成的分益账目将使用这版规则。`)) return;
    setBusy('publishing');
    setError('');
    setNotice('');
    try {
      const active = await publishRevenuePolicy(draft);
      const history = workspace.history.map((item) =>
        item.status === 'ACTIVE' ? { ...item, status: 'ARCHIVED' as const } : item);
      applyWorkspace({ active, draft: null, history: [active, ...history] });
      setNotice(`第 ${active.version} 版已发布。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '分益方案发布失败。');
    } finally {
      setBusy(null);
    }
  }

  return <div className="admin-page"><AdminSidebar /><div className="admin-stage">
    <AdminTopbar title="分益方案" onLogout={() => { signOut(); navigate('/admin/login', { replace: true }); }} />
    <main className="admin-content revenue-policy-page">
      <div className="admin-heading">
        <div><h1>分益方案</h1><p>管理总部、省级和市级代理的 SaaS 实收分益规则。</p></div>
        <button className="admin-refresh" type="button" disabled={Boolean(busy) || Boolean(dirty)}
          onClick={refresh}>刷新</button>
      </div>
      <AdminWorkspaceTabs group="saas" />
      {error && <div className="admin-error" role="alert">{error}</div>}
      {notice && <p className="revenue-policy-notice" role="status">{notice}</p>}
      {!workspace && busy === 'loading' && <p className="admin-empty" role="status">正在加载分益方案…</p>}
      {workspace && form && <>
        <div className="revenue-policy-columns">
          <section className="revenue-policy-panel" aria-labelledby="active-revenue-policy">
            <header><h2 id="active-revenue-policy">当前执行方案</h2>
              {workspace.active && <span className="admin-status approved">第 {workspace.active.version} 版</span>}
            </header>
            {workspace.active ? <>
              <p>{workspace.active.decisionStatus === 'CONFIRMED' ? '甲方已确认基础分益比例' : '沿用现行口径，待甲方确认'}</p>
              <Distribution rates={workspace.active} />
            </> : <p>暂无生效方案。草稿确认并发布后开始计算分益。</p>}
            <div className="revenue-policy-baseline">
              <h3>当前讨论口径</h3>
              <dl>
                <div><dt>收入范围</dt><dd>SaaS 首购、续费、升级、个人积分充值及企业算力充值</dd></div>
                <div><dt>计提基数</dt><dd>按每笔扣税后实收分账，税率暂按 0%。退款由总部单独处理</dd></div>
                <div><dt>订单归属</dt><dd>按下单操作者注册地区，并在注册时锁定</dd></div>
                <div><dt>代理生效</dt><dd>以合同指定日期为准，已下单订单仍按下单日期归属</dd></div>
                <div><dt>升级保留</dt><dd>升任省代后长期保留原市级权益</dd></div>
                <div><dt>结算周期</dt><dd>北京时间每月 26 日核对上月 26 日至本月 25 日</dd></div>
                <div><dt>打款流程</dt><dd>财务复核、总经理确认后，由总部线下汇款并登记回单</dd></div>
                <div><dt>加盟及委员会</dt><dd>线下独立结算，不进入 SaaS 分账</dd></div>
              </dl>
            </div>
          </section>
          <section className="revenue-policy-panel" aria-labelledby="draft-revenue-policy">
            <header><h2 id="draft-revenue-policy">{draft ? `第 ${draft.version} 版草稿` : '新建分益草稿'}</h2></header>
            <p>当前基础比例已经确认。后续甲方确认结算细则后，可另建版本；发布仅影响新生成的分益账目。</p>
            <form onSubmit={(event) => void save(event)}>
              <fieldset disabled={Boolean(busy)}>
                <legend>代理分益比例</legend>
                <div className="revenue-policy-fields">
                  {rateFields.map(({ key, label }) => <label key={key}>{label}
                    <span><input required type="number" inputMode="numeric" min="0" max="100" step="1" value={form[key]}
                      onChange={(event) => setForm({ ...form, [key]: event.target.value, decisionStatus: 'PENDING_CONFIRMATION' })} />%</span>
                  </label>)}
                </div>
                {rates && !valid && <p className="revenue-policy-validation" role="status">省级和市级比例合计不能超过 100%。</p>}
                {rates && valid && <div className="revenue-policy-preview">
                  <h3>草稿预览</h3>
                  <Distribution rates={rates} />
                </div>}
                <label className="revenue-policy-note">待议事项和确认记录
                  <textarea maxLength={500} rows={4} value={form.decisionNote}
                    placeholder="记录甲方待确认的规则、调整意见和结论"
                    onChange={(event) => setForm({ ...form, decisionNote: event.target.value })} />
                </label>
                <label className="revenue-policy-confirm">
                  <input type="checkbox" checked={form.decisionStatus === 'CONFIRMED'}
                    onChange={(event) => setForm({ ...form, decisionStatus: event.target.checked ? 'CONFIRMED' : 'PENDING_CONFIRMATION' })} />
                  甲方已确认本版规则
                </label>
                <div className="revenue-policy-actions">
                  {dirty && <button type="button" className="admin-refresh" onClick={() => setForm(policyForm(workspace))}>撤销未保存修改</button>}
                  <button type="submit" className="admin-refresh" disabled={!valid || Boolean(draft && !dirty)}>
                    {busy === 'saving' ? '保存中…' : '保存草稿'}
                  </button>
                  <button type="button" className="revenue-policy-publish" disabled={!canPublish}
                    onClick={() => void publish()}>{busy === 'publishing' ? '发布中…' : '发布方案'}</button>
                </div>
              </fieldset>
            </form>
          </section>
        </div>
        <section className="revenue-policy-panel revenue-policy-plan" aria-labelledby="revenue-policy-plan">
          <header><h2 id="revenue-policy-plan">后续实施安排</h2></header>
          <ol>
            <li><strong>订单归属和代理关系</strong><span>以会员注册地区锁定订单，支持合同生效日期、原市级权益长期保留和多城市辖区。</span></li>
            <li><strong>实收流水</strong><span>按税后实收分账，补齐企业算力充值入口。</span></li>
            <li><strong>月度结算</strong><span>按每月 26 日至次月 25 日归集，完成财务与总经理复核及 30 日打款流程。</span></li>
            <li><strong>账单与代理端</strong><span>按代理层级展示本人收益，配置辖区导出、整月异议暂缓和相关事件通知。</span></li>
          </ol>
          <div className="revenue-policy-open-items"><h3>上线前待补充</h3><p>渠道及到账凭证、正式税率、拒付和退出处理规则、县区归属表。</p></div>
        </section>
        <section className="revenue-policy-panel revenue-policy-history" aria-labelledby="revenue-policy-history">
          <header><h2 id="revenue-policy-history">版本记录</h2></header>
          {workspace.history.length === 0 ? <p>暂无已生效的版本。</p> : <ul>
            {workspace.history.map((item) => <li key={item.id}>
              <details>
                <summary><strong>第 {item.version} 版</strong>
                  <span className={`admin-status ${item.status === 'ACTIVE' ? 'approved' : ''}`}>
                    {item.status === 'ACTIVE' ? '执行中' : '已归档'}
                  </span>
                  {item.activatedAt && <time dateTime={item.activatedAt}>{activatedDate.format(new Date(item.activatedAt))}</time>}
                </summary>
                <Distribution rates={item} />
                <p>{item.decisionStatus === 'CONFIRMED' ? '甲方已确认' : '待甲方确认'}</p>
                {item.decisionNote && <p className="revenue-policy-history-note">{item.decisionNote}</p>}
              </details>
            </li>)}
          </ul>}
        </section>
      </>}
    </main>
  </div></div>;
}
