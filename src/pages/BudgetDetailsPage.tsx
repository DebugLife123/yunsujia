import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAppStore } from '../stores/appStore';
import { fallbackStyleProfiles, recommendStyles, type StyleRecommendationProfile } from '../services/styleRecommendation';
import { loadPlatformStyleProfiles } from '../services/styleProfileSource';
import { styleCatalogByKey } from '../services/styleCatalog';
import { estimateBudget, getSavedBudget, listBudgets, newBudgetSaveKey, saveBudget, type BudgetItem, type BudgetPackageProduct, type EstimateInput, type EstimateResult, type SavedBudget } from '../services/budgetApi';
import { loadStyleDirectory, type PlatformStyleCatalogItem } from '../services/styleDirectory';
import './BudgetDetailsPage.css';

const styleTemplateCodes = [
  ['modern-minimal', '现代简约', 1000, 1500],
  ['wood-cream', '原木奶油', 1000, 1500],
  ['mid-century', '中古风', 1200, 1700],
  ['bauhaus', '包豪斯', 1300, 1800],
  ['small-american', '小美风', 1500, 2000],
  ['french-natural', '轻法式', 1400, 2000],
  ['song', '宋式美学', 2000, 2500],
  ['italian-minimal', '意式极简', 1800, 2300],
  ['old-money', '高配老钱轻奢风', 3000, 3800],
] as const;

const stylePriceRanges = Object.fromEntries(styleTemplateCodes.map(([code, , low, high]) => [code, { low, high }]));
const budgetCodeByCatalogKey: Record<string, string> = {
  modern: 'modern-minimal',
  minimal: 'wood-cream',
  'smallAmerican': 'small-american',
  cream: 'french-natural',
  european: 'old-money',
};

function toBudgetStyleCode(styleCode: string) {
  return budgetCodeByCatalogKey[styleCode] ?? styleCode;
}

function findDirectoryStyle(directory: PlatformStyleCatalogItem[], styleCode: string) {
  return directory.find((item) => item.styleKey === styleCode || toBudgetStyleCode(item.styleKey) === styleCode);
}

function formatMoney(value: number) {
  return (value / 10000).toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
}

/** 单价是元/㎡，不能按「万元」缩写，否则 1180 元/㎡ 会显示成 0.1 万。 */
function formatYuan(value: number) {
  return value.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

function mapCatalogStyleToBudgetStyle(style: string | null): string {
  if (!style) return 'modern-minimal';
  const aliases: Record<string, string> = {
    modern: 'modern-minimal', minimal: 'wood-cream', chinese: 'chinese', cream: 'french-natural',
    european: 'old-money', wabi: 'wabi', song: 'song', smallAmerican: 'small-american',
  };
  const mapped = aliases[style] ?? style;
  return mapped;
}

export default function BudgetDetailsPage() {
  const [searchParams] = useSearchParams();
  const accountId = useAppStore((state) => state.authSession?.user.id);
  const budgetId = searchParams.get('budgetId');
  return budgetId
    ? <ArchivedBudgetTrial key={`${accountId}:${budgetId}`} budgetId={budgetId} />
    : <BudgetEstimator key={searchParams.toString()} searchParams={searchParams} />;
}

function ArchivedBudgetTrial({ budgetId }: { budgetId: string }) {
  const [snapshot, setSnapshot] = useState<SavedBudget | null>(null);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void getSavedBudget(budgetId, controller.signal)
      .then((saved) => { if (!controller.signal.aborted) setSnapshot(saved); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : '预算记录暂时无法读取。');
      });
    return () => controller.abort();
  }, [budgetId]);

  if (snapshot) return <BudgetEstimator snapshot={snapshot} />;
  return <main className="budget-detail-page budget-detail-page-loading">
    <aside className="budget-detail-sidebar">
      <header className="budget-detail-header"><h1>装修预算试算</h1><Link to="/projects">我的项目</Link></header>
      <p className="budget-detail-load-message" role={loadError ? 'alert' : 'status'}>{loadError || '正在读取历史预算…'}</p>
      {loadError && <Link className="budget-detail-start-new" to="/budget">开始新试算</Link>}
    </aside>
  </main>;
}

function BudgetEstimator({ searchParams, snapshot }: { searchParams?: URLSearchParams; snapshot?: SavedBudget }) {
  const projects = useAppStore((state) => state.projects);
  const authSession = useAppStore((state) => state.authSession);
  const projectsStatus = useAppStore((state) => state.projectsStatus);
  const fromCad = searchParams?.get('source') === 'cad';
  const cadProjectId = searchParams?.get('cadProjectId');
  const cadStyleKey = searchParams?.get('cadStyleKey');
  const savedInput = snapshot?.input;
  const savedStyleCode = savedInput?.styleCode ?? snapshot?.result?.styleCode ?? '';
  const savedTarget = savedInput?.targetBudget ?? snapshot?.result?.targetBudget;
  const pricingMode = savedInput?.pricingMode ?? (snapshot?.pricingMode === 'PACKAGE' || snapshot?.result?.pricingMode === 'PACKAGE' ? 'PACKAGE' : 'LIST');
  const packageId = savedInput?.packageId ?? snapshot?.result?.packageProduct?.id;
  const [projectId, setProjectId] = useState(() => snapshot?.projectId ?? searchParams?.get('projectId') ?? '');
  const [areaInput, setAreaInput] = useState(() => (savedInput?.area ?? snapshot?.result?.interiorArea)?.toString() ?? searchParams?.get('area') ?? '');
  const [region, setRegion] = useState(() => savedInput?.region ?? searchParams?.get('region') ?? '');
  const [budgetInput, setBudgetInput] = useState(() => savedTarget != null && savedTarget > 0 ? String(savedTarget / 10000) : '');
  const [styleCode, setStyleCode] = useState(() => snapshot ? savedStyleCode : mapCatalogStyleToBudgetStyle(cadStyleKey ?? null));
  const [platformProfiles, setPlatformProfiles] = useState<StyleRecommendationProfile[] | null>(null);
  const [styleDirectory, setStyleDirectory] = useState<PlatformStyleCatalogItem[]>([]);
  const [estimateResponse, setEstimateResponse] = useState<{ key: string; result?: EstimateResult; error?: string } | null>(null);
  const [estimateAttempt, setEstimateAttempt] = useState(0);
  const [savingBudget, setSavingBudget] = useState(false);
  const saveRequest = useRef<{ inputKey: string; idempotencyKey: string } | null>(null);
  const [budgetSaveFeedback, setBudgetSaveFeedback] = useState<{ inputKey: string; message?: string; error?: string } | null>(null);
  const [budgetHistory, setBudgetHistory] = useState<{ scope: string; items: SavedBudget[] } | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const historyScope = `${authSession?.user.id}:${projectId}`;
  useEffect(() => {
    let cancelled = false;
    loadPlatformStyleProfiles()
      .then((profiles) => { if (!cancelled) setPlatformProfiles(profiles); })
      .catch(() => { /* 回退到内置风格资料 */ });
    return () => { cancelled = true; };
  }, []);
  useEffect(() => { let cancelled = false; void loadStyleDirectory().then((items) => { if (!cancelled) setStyleDirectory(items); }).catch(() => undefined); return () => { cancelled = true; }; }, []);
  useEffect(() => {
    if (!authSession) return;
    let cancelled = false;
    listBudgets(projectId || null)
      .then((items) => { if (!cancelled) setBudgetHistory({ scope: historyScope, items }); })
      .catch(() => { if (!cancelled) setBudgetHistory({ scope: historyScope, items: [] }); });
    return () => { cancelled = true; };
  }, [authSession, historyRevision, historyScope, projectId]);
  const selectedProject = projects.find((project) => project.id === projectId);
  const area = Number(areaInput);
  const validArea = Number.isFinite(area) && area >= 1 && area <= 2000;
  const targetBudget = Math.round(Number(budgetInput) * 1_000_000) / 100;
  const estimateInput = useMemo<EstimateInput>(() => ({
    area,
    region: region.trim() || undefined,
    finishLevel: savedInput?.finishLevel ?? 'STANDARD',
    spaceType: savedInput?.spaceType,
    enabledItems: savedInput?.enabledItems,
    disabledItems: savedInput?.disabledItems,
    floorLevel: savedInput?.floorLevel,
    hasElevator: savedInput?.hasElevator,
    ceilingHeight: savedInput?.ceilingHeight,
    isCounty: savedInput?.isCounty,
    materialGrade: savedInput?.materialGrade,
    regionPriceTier: savedInput?.regionPriceTier,
    pricingMode,
    packageId: pricingMode === 'PACKAGE' ? packageId : undefined,
    projectId: projectId || null,
    targetBudget: Number.isFinite(targetBudget) && targetBudget > 0 ? targetBudget : null,
    styleCode: styleCode ? toBudgetStyleCode(styleCode) : undefined,
  }), [area, packageId, pricingMode, projectId, region, savedInput, styleCode, targetBudget]);
  const estimateInputKey = JSON.stringify(estimateInput);
  const requestKey = `${estimateAttempt}:${estimateInputKey}`;
  const currentEstimate = estimateResponse?.key === requestKey ? estimateResponse : null;
  const currentRemoteEstimate = currentEstimate?.result;
  const saveFeedback = budgetSaveFeedback?.inputKey === estimateInputKey ? budgetSaveFeedback : null;
  const missingArchiveProject = Boolean(snapshot && projectId && !selectedProject);

  /** 后端不可用时仍按同一风格单价区间提供参考。 */
  const localEstimate = useMemo(() => {
    if (snapshot || !validArea) return null;
    const platformRange = findDirectoryStyle(styleDirectory, styleCode);
    const range = platformRange?.priceLowPerSqm != null && platformRange.priceHighPerSqm != null
      ? { low: platformRange.priceLowPerSqm, high: platformRange.priceHighPerSqm }
      : stylePriceRanges[styleCode as keyof typeof stylePriceRanges] ?? stylePriceRanges['modern-minimal'];
    if (range.low <= 0 || range.high <= 0) return null;
    return { low: Math.round(area * range.low), high: Math.round(area * range.high), priceLow: range.low, priceHigh: range.high };
  }, [area, snapshot, styleCode, styleDirectory, validArea]);

  useEffect(() => {
    if (!validArea) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void estimateBudget(estimateInput, { throwOnError: !!snapshot }).then((result) => {
        if (!cancelled) setEstimateResponse({ key: requestKey, result: result ?? undefined, error: !result && snapshot ? '预算服务暂不可用。' : undefined });
      }).catch((error: Error) => {
        if (!cancelled) setEstimateResponse({ key: requestKey, error: error.message });
      });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [estimateInput, requestKey, snapshot, validArea]);

  const selectProject = (id: string) => {
    setProjectId(id);
    if (snapshot) return;
    const project = projects.find((item) => item.id === id);
    if (!project) return;
    setAreaInput(project.area?.toString() || '');
    setRegion(project.region || project.city || '');
    setBudgetInput(project.budget?.toString() || '');
  };

  const saveCurrentBudget = async () => {
    if (!currentRemoteEstimate || !authSession || savingBudget || missingArchiveProject) return;
    const pending = saveRequest.current?.inputKey === estimateInputKey
      ? saveRequest.current
      : { inputKey: estimateInputKey, idempotencyKey: newBudgetSaveKey() };
    saveRequest.current = pending;
    setSavingBudget(true);
    setBudgetSaveFeedback(null);
    try {
      const saved = await saveBudget(estimateInput, pending.idempotencyKey);
      if (!saved) throw new Error('预算服务暂不可用，请确认后端已启动。');
      saveRequest.current = null;
      setHistoryRevision((revision) => revision + 1);
      setBudgetSaveFeedback({ inputKey: estimateInputKey, message: projectId ? '已作为新预算保存到当前项目。' : '新预算记录已保存。' });
    } catch (error) {
      setBudgetSaveFeedback({ inputKey: estimateInputKey, error: error instanceof Error ? error.message : '预算保存失败，请重试。' });
    } finally {
      setSavingBudget(false);
    }
  };
  const recommendationBudget = Number.isFinite(Number(budgetInput)) && Number(budgetInput) > 0 ? Number(budgetInput) : null;

  // 企业资料优先，但不足 3 条时用内置风格补齐：
  // 消费者不该因为某家企业只录了 1 条资料，就只看到 1 个可选方向。
  const displayStyleProfiles = useMemo(() => {
    if (!recommendationBudget) return [];
    const platform = recommendStyles({ budgetWan: recommendationBudget, area, region }, platformProfiles ?? fallbackStyleProfiles);
    if (!platformProfiles) return platform;
    const usedStyles = new Set(platform.map((item) => item.style));
    const supplements = recommendStyles({ budgetWan: recommendationBudget, area, region }, fallbackStyleProfiles)
      .filter((item) => !usedStyles.has(item.style));
    return [...platform, ...supplements].slice(0, 3);
  }, [area, platformProfiles, recommendationBudget, region]);

  const cadReturnParams = new URLSearchParams({ cadProjectId: cadProjectId ?? '', cadStyleKey: cadStyleKey ?? '', area: areaInput, region });
  const display = currentRemoteEstimate
    ? { low: currentRemoteEstimate.contractTotalLow, high: currentRemoteEstimate.contractTotalHigh }
    : localEstimate ? { low: localEstimate.low, high: localEstimate.high } : null;
  const displayPriceLow = currentRemoteEstimate?.stylePriceLowPerSqm ?? localEstimate?.priceLow;
  const displayPriceHigh = currentRemoteEstimate?.stylePriceHighPerSqm ?? localEstimate?.priceHigh;
  const showStylePrice = pricingMode === 'LIST' && displayPriceLow != null && displayPriceHigh != null;
  const styleOptions = new Map<string, string>(styleTemplateCodes.map(([code, name]) => [code, name]));
  for (const item of styleDirectory) {
    const code = toBudgetStyleCode(item.styleKey);
    if (styleOptions.has(code) || (item.priceLowPerSqm != null && item.priceHighPerSqm != null)) styleOptions.set(code, item.styleName);
  }
  if (styleCode && !styleOptions.has(styleCode)) styleOptions.set(styleCode, snapshot?.result?.styleName || styleCode);

  const pricingLabel = pricingMode === 'PACKAGE' ? '套餐计价' : styleCode ? '风格全包估算' : '板块清单计价';
  const targetStatus = currentRemoteEstimate && display && targetBudget > 0
    ? targetBudget < display.low ? 'OVER' : targetBudget > display.high ? 'UNDER' : 'WITHIN'
    : null;
  const projectsUrl = projectId
    ? `/projects?${new URLSearchParams({ projectId, section: 'budget' })}`
    : '/projects';
  const restoreProjectOption = projectId && !selectedProject;
  const backLink = fromCad ? `/cad-workflow?${cadReturnParams.toString()}` : snapshot ? projectsUrl : '/projects';

  return <main className="budget-detail-page">
    <aside className="budget-detail-sidebar">
      <header className="budget-detail-header">
        <div><span className="budget-detail-eyebrow">EARLY PLANNING</span><h1>{fromCad ? 'CAD 方案预算试算' : '装修预算试算'}</h1></div>
        <Link to={backLink}>{fromCad ? '返回 CAD 项目' : snapshot && projectId ? '返回项目预算' : '我的项目'}</Link>
      </header>

      <section className="budget-detail-inputs" aria-label="试算条件">
        {snapshot && <div className="budget-detail-snapshot-context">
          <strong>根据历史预算重新试算</strong>
          <span>{pricingLabel}{pricingMode === 'PACKAGE' && snapshot.result?.packageProduct?.name ? ` · ${snapshot.result.packageProduct.name}` : ''}</span>
        </div>}
        <label className="budget-detail-field">
          <span>关联项目</span>
          <select value={projectId} onChange={(event) => selectProject(event.target.value)} disabled={savingBudget || (!projects.length && !restoreProjectOption)}>
            <option value="">不关联项目</option>
            {restoreProjectOption && <option value={projectId}>{projectsStatus === 'loading' ? '正在读取关联项目…' : '原关联项目暂不可用'}</option>}
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
        <div className="budget-detail-fields-row">
          <label className="budget-detail-field"><span>装修面积</span><div className="budget-detail-input"><input type="number" min="1" max="2000" step="any" value={areaInput} onChange={(event) => setAreaInput(event.target.value)} placeholder="例如 100" /><b>㎡</b></div></label>
          <label className="budget-detail-field"><span>所在地区</span><input value={region} onChange={(event) => setRegion(event.target.value)} maxLength={80} placeholder="例如：上海" /></label>
        </div>
        <label className="budget-detail-field">
          <span>硬装风格</span>
          <select value={styleCode} onChange={(event) => setStyleCode(event.target.value)}>
            {snapshot && <option value="">不指定风格</option>}
            {Array.from(styleOptions, ([code, name]) => <option value={code} key={code}>{name}</option>)}
          </select>
        </label>
        <label className="budget-detail-field"><span>计划总预算 <small>可选</small></span><div className="budget-detail-input"><input type="number" min="0" step="any" value={budgetInput} onChange={(event) => setBudgetInput(event.target.value)} placeholder="填写后可对照估算范围" /><b>万元</b></div></label>
        {!snapshot && selectedProject && <p className="project-budget-detail-note">数据来自项目“{selectedProject.name}”，可在此临时调整，不会覆盖项目资料。</p>}
      </section>
    </aside>

    <section className="budget-detail-result" aria-live="polite">
        {!display ? !validArea ? <div className="budget-detail-prompt">
          <strong>填写面积开始试算</strong><span>请输入 1 至 2000 ㎡之间的装修面积。</span>
        </div> : <div className="budget-detail-prompt">
          {currentEstimate?.error ? <>
            <strong role="alert">{currentEstimate.error}</strong>
            <button type="button" className="budget-detail-retry" onClick={() => setEstimateAttempt((attempt) => attempt + 1)}>重试试算</button>
            {pricingMode === 'PACKAGE' && <Link className="budget-detail-start-new" to={`/budget/details?${new URLSearchParams({ projectId, area: areaInput, region })}`}>开始新试算</Link>}
          </> : <strong role="status">正在按当前价格试算…</strong>}
        </div> : <>
          <div className="estimate-heading">
            <div>
              <span>{showStylePrice ? '硬装全包预计区间' : '合同估算'}</span>
              <strong>¥{formatMoney(display.low)}–¥{formatMoney(display.high)}<small>万</small></strong>
              {showStylePrice && <p>{styleOptions.get(styleCode) ?? '所选风格'} · 约 ¥{formatYuan(displayPriceLow)}–¥{formatYuan(displayPriceHigh)} /㎡</p>}
            </div>
            <span className="estimate-area">{area.toLocaleString('zh-CN')} ㎡{region.trim() ? ` · ${region.trim()}` : ''}</span>
          </div>
          {targetStatus && <div className={`budget-detail-comparison ${targetStatus === 'OVER' ? 'low' : targetStatus === 'UNDER' ? 'high' : ''}`} role="status">
            {targetStatus === 'OVER' && `估算下限比计划预算高 ¥${formatYuan(display.low - targetBudget)} 元。`}
            {targetStatus === 'UNDER' && '估算区间低于计划预算。'}
            {targetStatus === 'WITHIN' && '计划预算位于估算区间内。'}
          </div>}
          {currentRemoteEstimate && <div className="budget-detail-actions">
            <button type="button" className="primary-button" onClick={() => void saveCurrentBudget()} disabled={!authSession || savingBudget || missingArchiveProject}>
              {savingBudget ? '正在保存…' : snapshot ? '保存为新预算' : projectId ? '保存到当前项目' : '保存预算记录'}
            </button>
            {!authSession && <span>登录后可保存预算历史</span>}
            {missingArchiveProject && projectsStatus !== 'loading' && <span>请选择可用项目，或选择不关联项目后保存。</span>}
            {saveFeedback?.message && <span className="success" role="status">{saveFeedback.message}</span>}
            {saveFeedback?.error && <span className="error" role="alert">{saveFeedback.error}</span>}
          </div>}
          <div className="style-recommendations">
            <div className="style-recommendations-heading"><div><h2>按预算推荐风格</h2><p>{recommendationBudget ? `根据 ${recommendationBudget} 万元计划预算，优先考虑这些方向。` : '填写计划总预算后，可查看更匹配的风格方向。'}</p></div>{recommendationBudget && <span>{recommendationBudget < 10 ? '预算较紧' : recommendationBudget < 25 ? '舒适区间' : '品质空间'}</span>}</div>
            {recommendationBudget ? <div className="style-recommendation-list">{displayStyleProfiles.map((style, index) => {
              // 工作台通过 query 参数接收风格与提示词（它只读 useSearchParams），
              // 所以这里必须落到 URL 上，不能用 state —— 否则点击后风格不会切换。
              const styleName = styleCatalogByKey.get(style.style)?.name ?? style.name;
              const workspaceParams = new URLSearchParams({ style: style.style, prompt: `预算约 ${recommendationBudget} 万元，倾向${styleName}风格。` });
              if (area > 0) workspaceParams.set('area', String(area));
              if (region.trim()) workspaceParams.set('region', region.trim());
              workspaceParams.set('budget', String(recommendationBudget));
              return <article className={`style-recommendation ${index === 0 ? 'primary' : ''}`} key={`${style.style}-${style.companyName ?? 'platform'}`}><div className="style-recommendation-copy"><div><strong>{styleName}</strong>{index === 0 && <em>{style.companyName ? '企业优先' : '优先推荐'}</em>}{style.companyName && <i className="style-recommendation-source">合作企业 · {style.companyName}</i>}</div><span>{style.note}</span><p>{style.reason}</p></div><Link to={`/workspace?${workspaceParams.toString()}`}>采用此风格</Link></article>;
            })}</div> : <div className="style-recommendation-empty">先填写预算金额，再查看风格建议。</div>}
          </div>
          <details className="estimate-details">
            <summary>查看估算依据</summary>
            {currentRemoteEstimate ? <CostSummary estimate={currentRemoteEstimate} /> : showStylePrice && <div className="cost-summary"><div className="estimate-row total"><span>硬装全包区间</span><strong>¥{formatMoney(display.low)}–¥{formatMoney(display.high)} 万</strong></div><div className="estimate-row"><span>参考单价</span><strong>¥{formatYuan(displayPriceLow)}–¥{formatYuan(displayPriceHigh)} /㎡</strong></div></div>}
            {currentRemoteEstimate?.pricingMode === 'PACKAGE' && currentRemoteEstimate.packageProduct && <PackageSummary product={currentRemoteEstimate.packageProduct} />}
            {currentRemoteEstimate?.pricingMode === 'PACKAGE' && <PackageBreakdown estimate={currentRemoteEstimate} />}
            {currentRemoteEstimate && currentRemoteEstimate.items.length > 0 && <BudgetItemsTable items={currentRemoteEstimate.items} />}
            {currentRemoteEstimate && currentRemoteEstimate.warnings.length > 0 && <section className="budget-detail-warnings"><h3>估算提示</h3><ul>{currentRemoteEstimate.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></section>}
            {authSession && <BudgetHistory items={budgetHistory?.scope === historyScope ? budgetHistory.items : []} />}
            {showStylePrice && currentRemoteEstimate?.styleName && <section className="style-material-reference"><h3>{currentRemoteEstimate.styleName} · 材料参考</h3><p>材料报价已经包含在上方硬装区间的参考口径中，不再重复相加；仅用于前期选材比较。</p><div>{currentRemoteEstimate.styleMaterials.map((material) => <article key={`${material.category}-${material.materialName}`}><span>{material.category}</span><strong>{material.materialName}</strong><small>{material.specification}</small><b>¥{formatYuan(material.priceLow)}–{formatYuan(material.priceHigh)} / {material.unit.replace('元/', '')}</b></article>)}</div>{currentRemoteEstimate.styleMaterials.length === 0 && <small>该风格暂未配置材料估算条目。</small>}</section>}
            {showStylePrice && <div className="estimate-breakdown">
              <h2>估算说明</h2>
              <p className="cost-summary-note">本预算按面积乘以所选风格的硬装全包单价区间估算。</p>
            </div>}
          </details>
          <p className="estimate-disclaimer">
            以上为前期参考金额，实际费用会受现场测量、施工范围和材料选择影响。不含软装、窗帘、家具家电、封窗、灯具、装饰挂画配饰及合同外项目。
          </p>
        </>}
    </section>
  </main>;
}

// 保留旧预算明细渲染器，方便已有快照页面继续复用；当前入口采用风格全包区间。
void PackageSummary;
void PackageBreakdown;
void CostSummary;
void LocalCostSummary;
void renderBreakdown;

/**
 * 套餐口径的计价过程。
 *
 * 用户最容易误解的是「为什么 60㎡ 和 90㎡ 报一样的价」——那是套餐的最低价兜底，
 * 所以把实测框架面积、计价面积、单价都摊开写，并把兜底这件事单独标出来。
 */
function PackageSummary({ product }: { product: BudgetPackageProduct }) {
  return <div className="package-summary">
    <div className="package-summary-head">
      <strong>{product.name}</strong>
      {product.companyName
        ? <span className="package-summary-source">合作企业 · {product.companyName}</span>
        : <span className="package-summary-source">平台通用套餐</span>}
    </div>
    <p className="package-summary-price">¥{formatYuan(product.pricePerSqm)} / ㎡ × {product.billableArea.toLocaleString('zh-CN')} ㎡</p>
    <p className="package-summary-note">
      实测框架面积 {product.measuredArea.toLocaleString('zh-CN')} ㎡（套内 + 外墙 240mm × 约 {product.perimeterEstimate.toLocaleString('zh-CN')} m）
      {product.minAreaApplied && <>，低于最低计价面积 {product.minArea.toLocaleString('zh-CN')} ㎡，按 {product.minArea.toLocaleString('zh-CN')} ㎡ 计</>}
    </p>
  </div>;
}

/** 套餐模式的两段清单：套餐已含什么、套餐外还加了什么。两者分开，绝不合并成一个总额。 */
function PackageBreakdown({ estimate }: { estimate: EstimateResult }) {
  return <>
    <div className="estimate-row">
      <span>{estimate.packageProduct?.name ?? '套餐'} 基础价
        {estimate.packageProduct?.minAreaApplied && <em className="estimate-row-flag" title={`实测框架面积不足 ${estimate.packageProduct.minArea} ㎡，按最低计价面积收取`}>按最低面积计</em>}
      </span>
      <strong>¥{formatMoney(estimate.packageProduct?.baseCostLow ?? 0)} 万</strong>
    </div>
    <p className="package-included">
      已含 {estimate.packageItems.length} 项：{estimate.packageItems.map((item) => item.label).join('、')}
    </p>
    {estimate.addonItems.length > 0 && <>
      <h3 className="package-addon-title">套餐外增项</h3>
      {estimate.addonItems.map((item) => (
        <div className="estimate-row" key={item.itemKey}>
          <span>{item.label}{item.appliedMinQty && <em className="estimate-row-flag" title={item.appliedMinQtyRule ?? ''}>按最低量计</em>}
            {item.source === 'QUOTED' && <em className="estimate-row-flag quoted">企业报价</em>}
            {item.source === 'PARTIAL' && <em className="estimate-row-flag partial">部分报价</em>}
          </span>
          <strong>¥{formatMoney(item.costLow)}{item.costLow !== item.costHigh && <> - ¥{formatMoney(item.costHigh)}</>} 万</strong>
        </div>
      ))}
    </>}
  </>;
}

function CostSummary({ estimate }: { estimate: EstimateResult }) {
  return <div className="cost-summary">
    <div className="estimate-row"><span>直接费</span><strong>¥{formatMoney(estimate.directCostLow)}–{formatMoney(estimate.directCostHigh)} 万</strong></div>
    <div className="estimate-row"><span>管理费（10%）</span><strong>¥{formatMoney(estimate.managementFeeLow)}–{formatMoney(estimate.managementFeeHigh)} 万</strong></div>
    <div className="estimate-row total"><span>合同总造价</span><strong>¥{formatMoney(estimate.contractTotalLow)}–{formatMoney(estimate.contractTotalHigh)} 万</strong></div>
    <div className="estimate-row"><span>税金（5.36%，合同外）</span><strong>¥{formatMoney(estimate.taxLow)}–{formatMoney(estimate.taxHigh)} 万</strong></div>
    <div className="estimate-row"><span>远程费（{(estimate.remoteFeeRate * 100).toLocaleString('zh-CN')}%，合同外）</span><strong>¥{formatMoney(estimate.remoteFeeLow)}–{formatMoney(estimate.remoteFeeHigh)} 万</strong></div>
    <div className="estimate-row"><span>材料上楼费（合同外）</span><strong>¥{formatYuan(estimate.floorSurchargeLow)}</strong></div>
    <div className="estimate-row"><span>超高施工费（合同外）</span><strong>¥{formatYuan(estimate.highCeilingFeeLow)}</strong></div>
    <div className="estimate-row payable"><span>预计应付总额</span><strong>¥{formatMoney(estimate.payableTotalLow)}–{formatMoney(estimate.payableTotalHigh)} 万</strong></div>
  </div>;
}

const unitLabels: Record<string, string> = { SQM: '㎡', LM: 'm', LM_PER_LEVEL: 'm/级', SET: '套', ROOM: '间', HOUSEHOLD: '户', UNKNOWN: '未识别' };
const sourceLabels: Record<string, string> = { QUOTED: '企业报价', PARTIAL: '部分报价', REFERENCE: '行业参考', DISABLED: '未计入' };

function BudgetItemsTable({ items }: { items: BudgetItem[] }) {
  return <section className="budget-detail-items"><div className="budget-detail-items-heading"><div><h3>预算板块明细</h3><p>企业报价和行业参考分开显示，不会重复计入总价。</p></div><span>{items.filter((item) => !item.disabled).length} 个计价板块</span></div><div className="budget-detail-item-list">{items.map((item) => <details className="budget-detail-item" key={item.itemKey}>
    <summary><span className="budget-detail-item-label"><strong>{item.label}</strong><small>{item.quantity == null ? '数量待补充' : `${item.quantity.toLocaleString('zh-CN')} ${unitLabels[item.unitKind] ?? item.unitKind}`}{item.appliedMinQty ? ' · 按最低计量' : ''}</small></span><span className="budget-detail-item-total"><em className={`budget-detail-source ${item.source.toLowerCase()}`}>{sourceLabels[item.source] ?? item.source}</em><b>¥{formatMoney(item.costLow)}–{formatMoney(item.costHigh)} 万</b></span></summary>
    <div className="budget-detail-item-body"><div className="budget-detail-item-prices"><span>材料 {sourceLabels[item.materialSource]}：¥{formatYuan(item.materialPriceLow ?? 0)}–{formatYuan(item.materialPriceHigh ?? 0)} /{unitLabels[item.unitKind] ?? '单位'}</span><span>人工 {sourceLabels[item.laborSource]}：¥{formatYuan(item.laborPriceLow ?? 0)}–{formatYuan(item.laborPriceHigh ?? 0)} /{unitLabels[item.unitKind] ?? '单位'}</span></div>{item.quoteSamples.length > 0 ? <div className="quote-samples"><strong>企业报价样本</strong>{item.quoteSamples.map((quote) => <div key={quote.quoteId}><span>{quote.companyName}</span><b>{quote.name}</b><small>¥{formatYuan(quote.price)} / {quote.unit}</small></div>)}</div> : <p className="budget-detail-item-muted">当前板块使用平台行业参考区间。</p>}{item.skippedReasons.length > 0 && <p className="budget-detail-item-muted">{item.skippedReasons.join('；')}</p>}</div>
  </details>)}</div></section>;
}

function BudgetHistory({ items }: { items: SavedBudget[] }) {
  return <section className="budget-detail-history"><div className="budget-detail-items-heading"><div><h3>预算历史</h3><p>历史快照不会随企业报价变化而改变。</p></div><span>{items.length} 条</span></div>{items.length === 0 ? <p className="budget-detail-item-muted">还没有保存的预算记录。</p> : <div className="budget-detail-history-list">{items.slice(0, 8).map((item) => { const result = item.result as Partial<SavedBudget['result']> | null | undefined; const createdAt = new Date(item.createdAt); return <article key={item.id}><div><strong>{result?.styleName || '硬装预算'} · {Number(result?.interiorArea || 0).toLocaleString('zh-CN')} ㎡</strong><small>{Number.isFinite(createdAt.getTime()) ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(createdAt) : '时间未知'} · {item.modelVersion || '预算记录'}</small></div><b>¥{formatMoney(Number(item.totalLow) || 0)}–{formatMoney(Number(item.totalHigh) || 0)} 万</b></article>; })}</div>}</section>;
}

function LocalCostSummary({ estimate }: { estimate: { directLow: number; directHigh: number; managementLow: number; managementHigh: number; low: number; high: number } }) {
  return <div className="cost-summary">
    <div className="estimate-row"><span>直接费</span><strong>¥{formatMoney(estimate.directLow)}–¥{formatMoney(estimate.directHigh)} 万</strong></div>
    <div className="estimate-row"><span>管理费（10%）</span><strong>¥{formatMoney(estimate.managementLow)}–¥{formatMoney(estimate.managementHigh)} 万</strong></div>
    <div className="estimate-row total"><span>合同总价</span><strong>¥{formatMoney(estimate.low)}–¥{formatMoney(estimate.high)} 万</strong></div>
    <p className="cost-summary-note">离线参考未计入税金、远程费、材料上楼费和超高施工费。</p>
  </div>;
}

/** 分项模式的 9 板块明细：显示材料/人工拆分、来源标记与最低计量提示；兜底时使用同口径本地区间。 */
function renderBreakdown(items: BudgetItem[] | null, localBreakdown: { label: string; low: number; high: number; minQtyApplied?: boolean }[] | undefined) {
  if (!items) {
    return (localBreakdown ?? []).map((item) => (
      <div className="estimate-row" key={item.label}><span>{item.label}{item.minQtyApplied && <em className="estimate-row-flag" title="水电改造面积不足 85㎡ 按 85㎡ 计算">按最低量计</em>}</span><strong>¥{formatMoney(item.low)} - ¥{formatMoney(item.high)} 万</strong></div>
    ));
  }
  return items.map((item) => (
    <div className="estimate-row" key={item.itemKey}>
      <span>{item.label}{item.disabled && <em className="estimate-row-flag">未包含</em>}
        {item.appliedMinQty && <em className="estimate-row-flag" title={item.appliedMinQtyRule ?? ''}>按最低量计</em>}
        {item.source === 'QUOTED' && <em className="estimate-row-flag quoted">企业报价</em>}
        {item.source === 'PARTIAL' && (
          <em
            className="estimate-row-flag partial"
            title={`材料参考 ${item.materialSource === 'QUOTED' ? '企业报价' : '行业基准'}，人工参考 ${item.laborSource === 'QUOTED' ? '企业报价' : '行业基准'}`}
          >
            部分报价
          </em>
        )}
      </span>
      <strong>
        {item.disabled
          ? '—'
          : <>¥{formatMoney(item.costLow)}{item.costLow !== item.costHigh && <> - ¥{formatMoney(item.costHigh)}</>} 万
            <small className="estimate-row-split">材料 {formatMoney(item.materialCostLow)}–{formatMoney(item.materialCostHigh)} · 人工 {formatMoney(item.laborCostLow)}–{formatMoney(item.laborCostHigh)}</small>
            {(item.materialPriceLow != null || item.laborPriceLow != null) && (
              <small className="estimate-row-unit-price">
                {item.materialPriceLow != null && <>材料单价 ¥{formatYuan(item.materialPriceLow)}</>}
                {item.materialPriceLow != null && item.laborPriceLow != null && ' · '}
                {item.laborPriceLow != null && <>人工单价 ¥{formatYuan(item.laborPriceLow)}</>}
                {item.materialPriceHigh != null && item.materialPriceHigh !== item.materialPriceLow && <>–{formatYuan(item.materialPriceHigh)}</>}
                {item.laborPriceHigh != null && item.laborPriceHigh !== item.laborPriceLow && <>–{formatYuan(item.laborPriceHigh)}</>}
                {' /'} {item.unitKind}
              </small>
            )}
          </>}
      </strong>
    </div>
  ));
}
