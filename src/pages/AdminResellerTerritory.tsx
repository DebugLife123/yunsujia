import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/authSession';
import { shanghaiDay } from '../services/resellerFollowUp';
import SaasRegionFields, { emptyRegion } from '../components/SaasRegionFields';
import ProvinceAffiliationPreview from '../components/ProvinceAffiliationPreview';
import { useProvinceAffiliation, type CityAffiliation } from '../services/resellerAffiliation';

interface Territory { contractId?: string | null; id: string; province: string; city: string | null; receivesProvinceShare: boolean; effectiveFrom: string; effectiveUntil: string | null; regionConfirmed: boolean; }

export default function AdminResellerTerritory({ resellerId, onChange }: { resellerId: string; onChange: () => void }) {
  const [schedule, setSchedule] = useState<{ territories: Territory[]; affiliations: CityAffiliation[] }>();
  const territories = schedule?.territories;
  const [region, setRegion] = useState(emptyRegion);
  const { province, city } = region;
  const [level, setLevel] = useState<'PROVINCE' | 'CITY' | ''>('');
  const today = shanghaiDay.format();
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [endingId, setEndingId] = useState<string>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const saving = useRef(false);
  const resellerPath = '/api/v1/admin/resellers/' + resellerId;
  const endpoint = resellerPath + '/territories';
  const provincePreview = useProvinceAffiliation(level === 'CITY' ? province : '', city, effectiveFrom);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal, cache: 'no-store' as const };
    void Promise.all([
      apiRequest<Territory[]>(endpoint, options),
      apiRequest<CityAffiliation[]>(resellerPath + '/city-affiliations', options),
    ]).then(([territories, affiliations]) => {
      if (!controller.signal.aborted) setSchedule({ territories, affiliations });
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : '分益辖区加载失败。');
    });
    return () => controller.abort();
  }, [endpoint, resellerPath, attempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!level || (level === 'CITY' && !provincePreview.data)) return;
    if (await update(endpoint, 'POST', {
      province, city: level === 'CITY' ? city : null, receivesProvinceShare: level === 'PROVINCE', effectiveFrom,
      ...(provincePreview.data && { provinceConfirmation: { territoryId: provincePreview.data.provinceTerritoryId } }),
    }, '辖区记录已保存。')) {
      setRegion(emptyRegion);
    }
  }

  async function update(path: string, method: 'POST' | 'PUT', body: object, success: string) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await apiRequest(path, { method, body: JSON.stringify(body) });
      setAttempt((value) => value + 1);
      onChange();
      setNotice(success);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '分益辖区保存失败。');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function submitEnd(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await update(`${endpoint}/${id}/end`, 'PUT', { effectiveUntil: form.get('effectiveUntil') }, '辖区结束日期已保存。')) {
      setEndingId(undefined);
    }
  }

  return <section className="admin-reseller-territory">
    <h3>代理级别与分益辖区</h3>
    {error && <p className="admin-error" role="alert">{error}</p>}
    {!territories ? error ? <button type="button" onClick={() => { setError(''); setAttempt((value) => value + 1); }}>重新加载</button>
      : <p role="status">正在读取分益辖区…</p>
      : <>
        <form className="admin-reseller-form" onSubmit={submit}>
          <label>新增辖区级别<select aria-label="新增辖区级别" value={level} required disabled={busy} onChange={(event) => { setLevel(event.target.value as typeof level); setRegion(emptyRegion); }}>
            <option value="">请选择代理级别</option><option value="PROVINCE">省级代理</option><option value="CITY">市级代理</option>
          </select></label>
          <SaasRegionFields value={region} onChange={setRegion} cityRequired={level === 'CITY'} disabled={busy} />
          <label>合同生效日期<input type="date" value={effectiveFrom} disabled={busy} required
            min="2000-01-01" max="9999-12-31" onChange={(event) => setEffectiveFrom(event.target.value)} /></label>
          {level === 'CITY' && <ProvinceAffiliationPreview preview={provincePreview} disabled={busy} />}
          <button type="submit" disabled={busy || (level === 'CITY' && !provincePreview.data)}>{busy ? '保存中…' : '添加辖区记录'}</button>
        </form>
        <div className="admin-reseller-territory-list"><h4>辖区和生效记录</h4>
          {territories.length === 0 ? <p>暂未配置分益辖区。</p> : <ul>{territories.map((item) => {
            const ended = item.effectiveUntil !== null && item.effectiveUntil < today;
            const status = ended ? '已结束' : item.effectiveFrom > today ? '待生效' : '生效中';
            const heading = item.city ? `${item.province} / ${item.city}` : `${item.province} / 省级权益`;
            const affiliation = schedule?.affiliations.find((entry) => entry.cityTerritoryId === item.id);
            return <li key={item.id}>
              <div><strong>{heading}</strong><span>{status} · {item.effectiveFrom} 至 {item.effectiveUntil ?? '长期'}</span>
                {item.regionConfirmed && <p>{item.contractId
                  ? <Link to={'/admin/resellers/contracts?id=' + item.contractId}>查看关联合同</Link>
                  : <Link to={'/admin/resellers/contracts?partner=' + resellerId + '&territory=' + item.id}>按该辖区补录合同</Link>}</p>}
                {!item.regionConfirmed && <p className="admin-error">历史地区待核对。<Link to="/admin/resellers/territory-reviews">前往辖区待核对</Link></p>}
                {affiliation && item.regionConfirmed && <details className="admin-reseller-affiliation-history">
                  <summary>查看省代归属记录</summary>
                  <p>{affiliation.recordedAt
                    ? '登记时的省代归属为' + (affiliation.provinceAtRegistration
                      ? ' ' + affiliation.provinceAtRegistration.name + '（' + affiliation.provinceAtRegistration.code + '）'
                      : '总部直接管理')
                    : '早期合同，未保存登记时的省代归属。'}</p>
                  <dl>{affiliation.periods.map((period) => <div key={period.effectiveFrom}>
                    <dt>{period.effectiveFrom} 至 {period.effectiveUntil ?? '长期'}</dt>
                    <dd>{period.provincePartner
                      ? period.provincePartner.name + '（' + period.provincePartner.code + '）'
                      : '总部直接管理'}</dd>
                  </div>)}</dl>
                </details>}
              </div>
              {item.contractId ? null : endingId === item.id ? <form className="admin-reseller-territory-end" onSubmit={(event) => void submitEnd(event, item.id)}>
                <label>最后有效日期<input type="date" name="effectiveUntil" required disabled={busy}
                  min={item.effectiveFrom} max={item.effectiveUntil ?? '9999-12-31'}
                  defaultValue={today < item.effectiveFrom ? item.effectiveFrom : today} /></label>
                <button type="submit" disabled={busy}>保存</button>
                <button type="button" disabled={busy} onClick={() => setEndingId(undefined)}>取消</button>
              </form> : !ended && <button type="button" disabled={busy} aria-label={`设置 ${heading} 的结束日期`}
                onClick={() => setEndingId(item.id)}>设置结束日期</button>}
            </li>;
          })}</ul>}
        </div>
      </>}
    <p>升任省代后，保留原市级辖区权益。新增辖区按合同生效日参与此后下单的订单。</p>
    {notice && <p role="status">{notice}</p>}
  </section>;
}
