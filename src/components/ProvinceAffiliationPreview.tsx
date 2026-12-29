import type { useProvinceAffiliation } from '../services/resellerAffiliation';
import './ProvinceAffiliationPreview.css';

export default function ProvinceAffiliationPreview({ preview, disabled }: {
  preview: ReturnType<typeof useProvinceAffiliation>;
  disabled: boolean;
}) {
  const { data, error, loading, refresh } = preview;
  return <div className="province-affiliation-preview city-recommendation-wide">
    <div aria-live="polite" aria-atomic="true">
      <strong>合同生效日的省代归属</strong>
      {loading ? <span>正在查询省代归属…</span>
        : error ? <span role="alert">{error}</span>
        : data ? <span>{data.province} · {data.city} · {data.effectiveFrom} · {data.provincePartner
          ? data.provincePartner.name + '（' + data.provincePartner.code + '）'
          : '该日期无有效省代，由总部直接管理'}</span>
        : <span>填写省份、城市和合同生效日期后查询。</span>}
    </div>
    {(data || error) && <button className="admin-refresh" type="button" disabled={disabled} onClick={refresh}>刷新归属</button>}
  </div>;
}
