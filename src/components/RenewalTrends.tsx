import { useEffect, useState } from 'react';
import { apiRequest } from '../services/authSession';
import './RenewalTrends.css';

type Row = {
  month: string; due: number; renewed: number; lost: number; upcoming: number;
  newSubscriptions: number; reactivated: number; registrations: number; payingCompanies: number;
};
type Report = {
  scope: 'HQ' | 'PROVINCE' | 'CITY' | 'NONE'; dualRole: boolean;
  trackedFrom: string; asOf: string; months: Row[];
};
type Props = { month: string; attempt: number; region?: string; regionLabel?: string };
const labels = { due: '到期与续费', registrations: '新增注册', payingCompanies: '付费企业' };
type Metric = keyof typeof labels;
const rate = (value: number, due: number) => due ? (100 * value / due).toFixed(1) + '%' : '—';

function Chart({ report }: { report: Report }) {
  const [index, setIndex] = useState(0);
  const [metric, setMetric] = useState<Metric>('due');
  const rows = report.months.slice(0, 12);
  const current = rows[index];
  const partial = (row: Row) => row.month <= report.trackedFrom.slice(0, 7);
  const live = current.month === report.asOf.slice(0, 7);
  const peak = Math.max(1, ...rows.map(row => row[metric]));
  const incomplete = current.month < report.trackedFrom.slice(0, 7);
  const comparison = (previous: Row) => {
    if (live || !previous) return '—';
    if (metric === 'due') {
      if (partial(current) || partial(previous) || !previous.due || !current.due) return '—';
      const delta = 100 * (current.renewed / current.due - previous.renewed / previous.due);
      return (delta > 0 ? '+' : '') + delta.toFixed(1) + ' 个百分点';
    }
    const delta = current[metric] - previous[metric];
    return (delta > 0 ? '+' : '') + delta + ' 家';
  };
  return <>
    <div className="rt-line">
      <div className="rt-options" role="group" aria-label="趋势指标">
        {(Object.keys(labels) as Metric[]).map(key => <button key={key} type="button" aria-pressed={key === metric}
          onClick={() => setMetric(key)}>{labels[key]}</button>)}
      </div>
      <div className="rt-key">{metric === 'due' && <><span>按期续费</span><span>到期未续</span></>}单位 · 家</div>
    </div>
    <div className="rt-plot" role="group" aria-label="最近十二个月，选择月份查看明细">
      {rows.slice().reverse().map((row, i) => {
        const count = row[metric];
        const earlier = metric === 'due' && partial(row);
        const description = row.month + ' · ' + (metric === 'due' ?
          '到期 ' + count + ' 家，按期续费 ' + row.renewed + ' 家，到期未续 ' + row.lost + ' 家' : labels[metric] + ' ' + count + ' 家');
        return <button type="button" key={row.month} aria-pressed={row.month === current.month}
          aria-label={description} title={description} onClick={() => setIndex(rows.length - i - 1)}>
          <span className="rt-track">
            <b>{!count && earlier ? '—' : count}</b>
            {metric === 'due' && row.lost>0 && <i className="rt-loss" style={{ height: row.lost / peak * 100 + '%' }} />}
            {(metric === 'due' ? row.renewed : count)>0 &&
              <i style={{ height: (metric === 'due' ? row.renewed : count) / peak * 100 + '%' }} />}
          </span>
          <span>{row.month.slice(5)}{earlier ? '*' : ''}</span>
        </button>;
      })}
    </div>
    <div className="rt-axis"><span>{rows[rows.length-1].month}</span><span>选择月份查看明细</span><span>{rows[0].month}</span></div>
    <div className="rt-feature" aria-live="polite">
      <div><strong>{current.month}</strong>{live && ' · 截至 '+report.asOf}{partial(current) && ' · 订阅记录不完整'}</div>
      <div>{metric === 'due' ? '续费率' : labels[metric]}环比 {comparison(report.months[index+1])}　同比 {comparison(report.months[index+12])}</div>
    </div>
    <dl className="rt-results">
      <div><dt>到期企业</dt><dd>{!current.due && partial(current) ? '—' : current.due + ' 家'}</dd></div>
      <div><dt>按期续费率</dt><dd>{rate(current.renewed,current.due)} {!incomplete && <small>{current.renewed} 家</small>}</dd></div>
      <div><dt>到期流失率</dt><dd>{rate(current.lost,current.due)} {!incomplete && <small>{current.lost} 家</small>}</dd></div>
      <div><dt>逾期后恢复</dt><dd>{partial(current) && !current.reactivated ? '—' : current.reactivated + ' 家'}</dd></div>
      <div><dt>首次开通</dt><dd>{partial(current) && !current.newSubscriptions ? '—' : current.newSubscriptions + ' 家'}</dd></div>
      <div><dt>新增注册</dt><dd>{current.registrations} 家</dd></div>
      <div><dt>付费企业</dt><dd>{current.payingCompanies} 家</dd></div>
      {live && <div><dt>本月待到期未续</dt><dd>{current.upcoming} 家</dd></div>}
    </dl>
    {!current.due && <p>所选月份暂无可核实的到期企业，续费率和流失率暂不计算。</p>}
    {partial(rows[rows.length-1]) && <p className="rt-coverage">* 从 {report.trackedFrom} 开始逐期记录。标记月份的订阅数据不完整，缺失记录不计入流失。注册和付费按原始记录统计。</p>}
    <details><summary>查看统计口径</summary>
      <p>按北京时间自然月统计当前服务范围内的企业。交接后按当前归属查看历史趋势，不改变历史订单分成。排除演示企业、试用期和沙箱订阅。</p>
      <p>每家企业取当月最后一次已到期的正式套餐。到期时已延长服务计入续费，其余计入到期流失。两项比例均以已到期企业为分母。升级补差不算续费。</p>
      <p>逾期后恢复按重新开通月份统计，保留原到期月的流失记录。首次开通和续费按套餐生效统计，包含人工审核开通。付费企业按订阅实收或企业算力充值到账去重。</p>
      <p>环比和同比使用上月及去年同月。未结束月份、缺少可比数据的续费率均不比较。</p>
    </details>
  </>;
}

export default function RenewalTrends({ month, attempt, region, regionLabel }: Props) {
  const [own,setOwn] = useState(false);
  const [result,setResult] = useState<{ key: string; data?: Report; error?: string }>();
  const admin = region !== undefined;
  const url = admin ? '/api/v1/admin/resellers/renewal-trends?month='+month+'&'+region :
    '/api/v1/reseller/renewal-trends?month='+month+'&own='+own;
  const key = url+'#'+attempt;
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Report>(url,{signal:controller.signal,cache:'no-store'}).then(data => {
      if (!controller.signal.aborted) setResult({key,data});
    }).catch((e: unknown) => {
      if (!controller.signal.aborted) setResult({key,error:e instanceof Error ? e.message : '读取失败，请刷新数据。'});
    });
    return () => controller.abort();
  },[key,url]);
  const ready = result?.key === key ? result : undefined;
  const data = ready?.data;
  return <section className={admin ? 'rt-report' : 'rt-report reseller-panel'} aria-label="续费与流失趋势">
    <div className="rt-line">
      <h2>续费与流失趋势</h2>
      {data && (data.dualRole || own) ? <div className="rt-options" role="group" aria-label="统计范围">
        <button type="button" aria-pressed={!own} onClick={()=>setOwn(false)}>省内汇总</button>
        <button type="button" aria-pressed={own} onClick={()=>setOwn(true)}>名下企业</button>
      </div> : data && <span>{{HQ:regionLabel||'全国企业',PROVINCE:'省内企业汇总',CITY:'当前名下企业',NONE:'暂无授权'}[data.scope]}</span>}
    </div>
    {!ready && <p role="status">正在读取企业订阅记录…</p>}
    {ready?.error && <p role="alert">{ready.error}</p>}
    {data?.scope==='NONE' && <p>当前没有生效的省市授权，请在「我的合同」中核对有效期。</p>}
    {data && data.months.length>0 && <Chart key={key} report={data} />}
  </section>;
}
