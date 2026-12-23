import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { BudgetItem, SavedBudget } from '../../services/budgetApi';
import './ProjectBudgetHistory.css';

const priceSources: Record<string, string> = {
  QUOTED: '企业报价',
  PARTIAL: '部分企业报价',
  REFERENCE: '行业参考',
  DISABLED: '未计入',
  PACKAGE: '套餐报价',
};

const materialGrades: Record<string, string> = { ECONOMY: '经济', STANDARD: '标准', PREMIUM: '高端' };
const numberFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

type Amount = number | null | undefined;

function hasNumber(value: Amount): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function range(low: Amount, high: Amount, divisor = 1) {
  if (!hasNumber(low)) return hasNumber(high) ? numberFormat.format(high / divisor) : null;
  const start = numberFormat.format(low / divisor);
  if (!hasNumber(high)) return start;
  const end = numberFormat.format(high / divisor);
  return start === end ? start : `${start}–${end}`;
}

function formatAmount(low: Amount, high: Amount, unit: string, divisor = 1) {
  const value = range(low, high, divisor);
  return value == null ? '未记录' : `${value} ${unit}`;
}

function sourceLabel(source?: string | null) {
  return (source && priceSources[source]) || '来源未记录';
}

function AmountRow({ label, source, amount }: { label: string; source?: string | null; amount: string }) {
  return (
    <div className="project-budget-amount-row">
      <dt>{label}{source && <small>{source}</small>}</dt>
      <dd>{amount}</dd>
    </div>
  );
}

function BudgetItemRows({ items }: { items: BudgetItem[] }) {
  return (
    <dl className="project-budget-amount-list">
      {items.map((item) => {
        const excluded = item.disabled || item.source === 'DISABLED';
        return <AmountRow key={item.itemKey} label={item.label} source={excluded ? null : sourceLabel(item.source)}
          amount={excluded ? '未计入' : formatAmount(item.costLow, item.costHigh, '元')} />;
      })}
    </dl>
  );
}

function budgetFacts(budget: SavedBudget) {
  const { result, input } = budget;
  const area = input?.area ?? result?.interiorArea;
  const areaLabel = hasNumber(area) && area > 0 ? `${numberFormat.format(area)} ㎡` : '未记录';
  const style = result?.styleName?.trim() || input?.styleCode || null;
  const target = input?.targetBudget ?? result?.targetBudget;
  const isPackage = (result?.pricingMode || budget.pricingMode || input?.pricingMode) === 'PACKAGE';
  const styleUnitPrice = range(result?.stylePriceLowPerSqm, result?.stylePriceHighPerSqm);
  const isStylePrice = !isPackage && styleUnitPrice != null;
  const product = isPackage ? result?.packageProduct : null;
  const priceSource = isStylePrice ? '平台风格参考价' : product
    ? product.companyName?.trim() || '平台通用套餐'
    : sourceLabel(budget.dataQuality || result?.dataQuality);
  const pricingLabel = isPackage ? '套餐计价' : isStylePrice ? '风格全包估算' : '板块清单计价';
  const date = new Date(budget.createdAt);
  const dateLabel = Number.isFinite(date.getTime()) ? dateFormat.format(date) : '时间未知';
  const title = style || (isPackage ? '套餐预算' : '硬装预算');
  const region = input?.region?.trim() || (input ? '未填写' : '未记录');
  const targetLabel = hasNumber(target) && target > 0 ? formatAmount(target, target, '元') : '未填写';
  return { areaLabel, style, isPackage, styleUnitPrice, isStylePrice, product, priceSource, pricingLabel, dateLabel, title, region, targetLabel };
}

function BudgetRecord({ budget, focused }: { budget: SavedBudget; focused: boolean }) {
  const { result, input } = budget;
  const { areaLabel, style, isPackage, styleUnitPrice, isStylePrice, product, priceSource, pricingLabel, dateLabel, title, region, targetLabel } = budgetFacts(budget);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focused) return;
    const frame = window.requestAnimationFrame(() => {
      summary.current?.scrollIntoView({ block: 'center', inline: 'nearest' });
      summary.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focused]);
  const grade = result?.materialGrade ?? input?.materialGrade;
  const managementFee = (result?.managementFeeLow ?? 0) > 0 || (result?.managementFeeHigh ?? 0) > 0;
  const surcharges = [
    { label: '税费', low: result?.taxLow, high: result?.taxHigh },
    { label: '远程费', low: result?.remoteFeeLow, high: result?.remoteFeeHigh },
    { label: '楼层加收', low: result?.floorSurchargeLow, high: result?.floorSurchargeHigh },
    { label: '超高费', low: result?.highCeilingFeeLow, high: result?.highCeilingFeeHigh },
  ].filter(({ low, high }) => (low ?? 0) > 0 || (high ?? 0) > 0);
  const hasPayable = hasNumber(result?.payableTotalLow) || hasNumber(result?.payableTotalHigh);

  return (
    <details className="project-budget-record" open={focused || undefined}>
      <summary ref={summary}>
        <span className="project-budget-record-title">
          <strong>{title} · {areaLabel === '未记录' ? '面积未记录' : areaLabel}</strong>
          <small><time dateTime={budget.createdAt}>{dateLabel}</time><span>{priceSource}</span></small>
        </span>
        <b>{formatAmount(budget.totalLow, budget.totalHigh, '万元', 10000)}</b>
        <span className="project-budget-chevron" aria-hidden="true" />
      </summary>
      <div className="project-budget-detail">
        <section>
          <h4>试算条件</h4>
          <dl className="project-budget-facts">
            <div><dt>套内面积</dt><dd>{areaLabel}</dd></div>
            <div><dt>地区</dt><dd>{region}</dd></div>
            <div><dt>风格</dt><dd>{style ?? '未指定'}</dd></div>
            <div><dt>目标预算</dt><dd>{targetLabel}</dd></div>
            <div><dt>计价方式</dt><dd>{pricingLabel}</dd></div>
            <div><dt>价格来源</dt><dd>{priceSource}</dd></div>
            {grade && materialGrades[grade] && <div><dt>材料档次</dt><dd>{materialGrades[grade]}</dd></div>}
            {hasNumber(input?.floorLevel) && <div><dt>楼层</dt><dd>{input.floorLevel} 层</dd></div>}
            {typeof input?.hasElevator === 'boolean' && <div><dt>电梯</dt><dd>{input.hasElevator ? '有电梯' : '无电梯'}</dd></div>}
            {hasNumber(input?.ceilingHeight) && <div><dt>层高</dt><dd>{input.ceilingHeight} mm</dd></div>}
          </dl>
        </section>

        <section>
          <h4>金额明细</h4>
          {isStylePrice && (
            <dl className="project-budget-amount-list">
              <AmountRow label="风格参考单价" amount={`${styleUnitPrice} 元/㎡`} />
            </dl>
          )}
          {product && (
            <dl className="project-budget-amount-list">
              <AmountRow label={product.name} source="套餐基础价" amount={formatAmount(product.baseCostLow, product.baseCostHigh, '元')} />
              <AmountRow label="套餐单价" amount={formatAmount(product.pricePerSqm, product.pricePerSqm, '元/㎡')} />
              <AmountRow label="套餐计价面积" source={product.minAreaApplied ? '按最低面积计价' : null}
                amount={formatAmount(product.billableArea, product.billableArea, '㎡')} />
            </dl>
          )}
          {!isPackage && !isStylePrice && !!result?.items?.length && <BudgetItemRows items={result.items} />}
          {isPackage && !!result?.packageItems?.length && (
            <div className="project-budget-package-section">
              <h5>套餐内含</h5>
              <ul>{result.packageItems.map((item) => <li key={item.itemKey}>{item.label}</li>)}</ul>
            </div>
          )}
          {isPackage && !!result?.addonItems?.length && (
            <div className="project-budget-package-section">
              <h5>套餐外增项</h5>
              <BudgetItemRows items={result.addonItems} />
            </div>
          )}
          <dl className="project-budget-totals">
            {managementFee && <AmountRow label="管理费" amount={formatAmount(result?.managementFeeLow, result?.managementFeeHigh, '元')} />}
            <AmountRow label="合同估算" amount={formatAmount(result?.contractTotalLow ?? budget.totalLow, result?.contractTotalHigh ?? budget.totalHigh, '元')} />
            {surcharges.map(({ label, low, high }) => (
              <AmountRow key={label} label={label} amount={formatAmount(low, high, '元')} />
            ))}
            {hasPayable && <AmountRow label="应付估算" amount={formatAmount(result?.payableTotalLow, result?.payableTotalHigh, '元')} />}
          </dl>
        </section>

        {!!result?.styleMaterials?.length && (
          <section>
            <h4>选材参考单价</h4>
            <dl className="project-budget-amount-list">
              {result.styleMaterials.map((material) => {
                const unit = material.unit?.trim();
                const priceUnit = !unit || unit.startsWith('元') ? unit || '元' : `元/${unit}`;
                return <AmountRow key={`${material.category}-${material.materialName}-${material.specification}`}
                  label={material.materialName} source={material.specification || material.category}
                  amount={formatAmount(material.priceLow, material.priceHigh, priceUnit)} />;
              })}
            </dl>
          </section>
        )}
        <footer className="project-budget-actions">
          <Link className="detail-button" to={`/budget/details?budgetId=${encodeURIComponent(budget.id)}`}>
            以此重新试算
          </Link>
        </footer>
      </div>
    </details>
  );
}

type PriceRange = [Amount, Amount];

function contractRange(budget: SavedBudget): PriceRange {
  return [budget.result?.contractTotalLow ?? budget.totalLow, budget.result?.contractTotalHigh ?? budget.totalHigh];
}

function payableRange(budget: SavedBudget): PriceRange {
  return [budget.result?.payableTotalLow, budget.result?.payableTotalHigh];
}

function priceDelta(before: Amount, after: Amount) {
  if (!hasNumber(before) || !hasNumber(after)) return null;
  const delta = (Math.round(after * 100) - Math.round(before * 100)) / 100;
  return `${delta > 0 ? '+' : ''}${numberFormat.format(delta)} 元`;
}

function BudgetComparisonDialog({ before, after, close }: { before: SavedBudget; after: SavedBudget; close: () => void }) {
  const headingId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const earlier = budgetFacts(before);
  const later = budgetFacts(after);
  const amounts = [
    { label: '合同估算', before: contractRange(before), after: contractRange(after) },
    { label: '应付估算', before: payableRange(before), after: payableRange(after) },
  ];
  const conditions = [
    ['目标预算', earlier.targetLabel, later.targetLabel],
    ['套内面积', earlier.areaLabel, later.areaLabel],
    ['地区', earlier.region, later.region],
    ['风格', earlier.style ?? '未指定', later.style ?? '未指定'],
    ['计价方式', earlier.pricingLabel, later.pricingLabel],
    ['价格来源', earlier.priceSource, later.priceSource],
  ];
  if (earlier.isPackage || later.isPackage) {
    conditions.push(['套餐', earlier.product?.name ?? '—', later.product?.name ?? '—']);
  }

  return <dialog ref={dialog} className="project-budget-comparison" aria-labelledby={headingId} onCancel={(event) => {
    event.preventDefault();
    close();
  }}>
    <header>
      <h2 id={headingId}>预算对比</h2>
      <button className="detail-button" type="button" autoFocus onClick={close}>关闭</button>
    </header>
    <div className="project-budget-comparison-content">
      <table>
        <thead>
          <tr>
            <th scope="col">对比项目</th>
            <th scope="col">较早预算<small>{earlier.title}<br /><time dateTime={before.createdAt}>{earlier.dateLabel}</time></small></th>
            <th scope="col">较新预算<small>{later.title}<br /><time dateTime={after.createdAt}>{later.dateLabel}</time></small></th>
          </tr>
        </thead>
        <tbody>
          {amounts.map((amount) => {
            const low = priceDelta(amount.before[0], amount.after[0]);
            const high = priceDelta(amount.before[1], amount.after[1]);
            return <tr key={amount.label} className="project-budget-comparison-amount">
              <th scope="row">{amount.label}</th>
              <td>{formatAmount(...amount.before, '元')}</td>
              <td>{formatAmount(...amount.after, '元')}
                {(low || high) && <small className="project-budget-comparison-delta">
                  <span>下限差额 {low ?? '—'}</span><span>上限差额 {high ?? '—'}</span>
                </small>}
              </td>
            </tr>;
          })}
          {conditions.map(([label, previous, current]) => <tr key={label}>
            <th scope="row">{label}</th>
            <td>{previous}</td>
            <td className={previous === current ? undefined : 'project-budget-condition-changed'}>{current}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </dialog>;
}

export default function ProjectBudgetHistory({ budgets, focusedId, focusedBudget }: {
  budgets: SavedBudget[];
  focusedId?: string | null;
  focusedBudget?: SavedBudget;
}) {
  const [choosing, setChoosing] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const selected = budgets.filter(({ id }) => selection.includes(id));
  const records = focusedBudget ? [...budgets, focusedBudget] : budgets;
  // History arrives newest first, so differences are always the newer budget minus the earlier one.
  const [after, before] = selected;
  const toggle = (id: string) => setSelection((previous) => {
    const stillAvailable = previous.filter((value) => budgets.some((budget) => budget.id === value));
    return stillAvailable.includes(id) ? stillAvailable.filter((value) => value !== id) : [...stillAvailable, id].slice(0, 2);
  });

  return <div className="project-budget-history">
    {budgets.length >= 2 && <div className="project-budget-toolbar">
      {choosing && <span role="status">已选 {selected.length}/2</span>}
      {choosing && <button className="detail-button" type="button" onClick={() => {
        setChoosing(false);
        setSelection([]);
      }}>取消选择</button>}
      {choosing
        ? <button className="detail-button primary" type="button" disabled={selected.length !== 2} onClick={() => setComparing(true)}>查看对比</button>
        : <button className="detail-button" type="button" onClick={() => setChoosing(true)}>对比预算</button>}
    </div>}
    {records.map((budget) => {
      const checked = selection.includes(budget.id);
      const selectable = choosing && budget !== focusedBudget && budgets.length >= 2;
      const { title, dateLabel } = budgetFacts(budget);
      return <div className="project-budget-list-row" key={budget.id}>
        {selectable && <label className="project-budget-select">
          <input type="checkbox" checked={checked} disabled={!checked && selected.length >= 2}
            aria-label={`选择 ${title} ${dateLabel} ${formatAmount(budget.totalLow, budget.totalHigh, '万元', 10000)}`}
            onChange={() => toggle(budget.id)} />
        </label>}
        <BudgetRecord budget={budget} focused={budget.id === focusedId} />
      </div>;
    })}
    {comparing && before && after && <BudgetComparisonDialog before={before} after={after} close={() => setComparing(false)} />}
  </div>;
}
