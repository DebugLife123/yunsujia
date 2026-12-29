import { useEffect, useEffectEvent, useId, useState } from 'react';
import { apiRequest } from '../services/authSession';
import './SaasRegionFields.css';

type Location = { code: string; name: string };
type Province = Location & { cities: Location[] };
export type RegionSelection = { province: string; city: string };
export const emptyRegion: RegionSelection = { province: '', city: '' };

let catalogRequest: Promise<Province[]> | undefined;
function loadCatalog() {
  catalogRequest ??= apiRequest<Province[]>('/api/v1/regions/provinces').catch((error: unknown) => {
    catalogRequest = undefined;
    throw error;
  });
  return catalogRequest;
}

export default function SaasRegionFields({
  value, onChange, cityRequired = true, provinceCodes, disabled, registered = false, promotionCode = '',
}: {
  value: RegionSelection;
  onChange: (region: RegionSelection) => void;
  cityRequired?: boolean;
  provinceCodes?: string[];
  promotionCode?: string;
  disabled?: boolean;
  registered?: boolean;
}) {
  const provinceId = useId();
  const cityId = useId();
  const [catalog, setCatalog] = useState<Province[]>();
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const applyPromotion = useEffectEvent((options: Province[]) => {
    if (options.length !== 1) return;
    const province = options[0];
    onChange({ province: province.code, city: province.cities.length === 1 ? province.cities[0].code : '' });
  });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const options = promotionCode
          ? await apiRequest<Province[]>('/api/v1/regions/provinces?promotionCode=' + encodeURIComponent(promotionCode),
              { signal, cache: 'no-store' })
          : await loadCatalog();
        if (signal.aborted) return;
        setCatalog(options);
        if (promotionCode) applyPromotion(options);
      } catch (error) {
        if (!signal.aborted) setFailure(error instanceof Error && error.message.includes('推广码')
          ? error.message : '地区目录加载失败，请重试。');
      }
    }
    const timer = promotionCode ? window.setTimeout(load, 300) : undefined;
    if (!promotionCode) void load();
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [attempt, promotionCode]);

  const provinces = catalog?.filter((province) => !provinceCodes || provinceCodes.includes(province.code));
  const locked = !!promotionCode && provinces?.length === 1;
  const selected = provinces?.find((province) => province.code === value.province);
  const cities = selected?.cities ?? [];
  const provinceLabel = registered ? '注册所属省／直辖市' : '所属省／直辖市';
  const cityLabel = registered ? '注册所属市' : '所属城市';

  return <>
    <label className="saas-region-field" htmlFor={provinceId}>{provinceLabel}
      <select id={provinceId} aria-label={provinceLabel} name="province" value={selected?.code ?? ''}
        disabled={disabled || locked || !catalog} aria-busy={!catalog && !failure} required onChange={(event) => {
          const province = provinces?.find((option) => option.code === event.target.value);
          onChange({ province: province?.code ?? '', city: cityRequired && province?.cities.length === 1 ? province.cities[0].code : '' });
        }}>
        {!locked && <option value="">{catalog ? '请选择省份' : failure ? '暂无可选地区' : promotionCode ? '正在核对推广码…' : '正在加载地区…'}</option>}
        {provinces?.map((option) => <option key={option.code} value={option.code}>{option.name}</option>)}
      </select>
    </label>
    {cityRequired && <label className="saas-region-field" htmlFor={cityId}>{cityLabel}
      <select id={cityId} aria-label={cityLabel} name="city" value={cities.some((option) => option.code === value.city) ? value.city : ''}
        required disabled={disabled || !selected} onChange={(event) => onChange({ province: value.province, city: event.target.value })}>
        <option value="">{selected ? '请选择城市' : '请先选择省份'}</option>
        {cities.map((option) => <option key={option.code} value={option.code}>{option.name}</option>)}
      </select>
    </label>}
    {promotionCode && catalog && <div className="saas-region-status" role="status">
      {locked ? '该推广码仅适用于' + provinces[0].name + '。' : '仅显示该推广码适用的省份。'}如需选择其他地区，请清空推广码。
    </div>}
    {failure && <div className="saas-region-status">
      <span role="alert">{failure}</span>
      <button type="button" disabled={disabled} onClick={() => { setFailure(''); setAttempt((count) => count + 1); }}>重试加载地区</button>
    </div>}
  </>;
}
