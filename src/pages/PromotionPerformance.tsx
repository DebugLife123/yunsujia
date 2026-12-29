import { useEffect, useState } from 'react';
import { apiRequest } from '../services/authSession';
import './PromotionPerformance.css';

export interface Promotion {
  code: string; enabled: boolean; registeredCompanies: number; monthlyRegistrations: number;
  certifiedCompanies: number; subscribedCompanies: number; paidCompanies: number; monthlyFirstPayments: number;
  receiptsCents: number; monthlyEarningsCents: number; totalEarningsCents: number;
}

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });

export function PromotionPerformance({ data }: { data: Promotion }) {
  const rate = data.registeredCompanies ? (100 * data.paidCompanies / data.registeredCompanies).toFixed(1) + '%' : '—';
  const metrics = [
    ['本月推广注册', data.monthlyRegistrations + ' 家'],
    ['已通过认证', data.certifiedCompanies + ' 家'],
    ['已购买订阅', data.subscribedCompanies + ' 家'],
    ['累计付费企业', data.paidCompanies + ' 家'],
    ['本月首次付费', data.monthlyFirstPayments + ' 家'],
    ['付费转化率', rate],
  ];
  return <div className="promotion-performance">
    <dl>{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <dl className="promotion-money">
      <div><dt>推广企业累计实收</dt><dd>{currency.format(data.receiptsCents / 100)}</dd></div>
      <div><dt>代理本月分成</dt><dd>{currency.format(data.monthlyEarningsCents / 100)}</dd></div>
      <div><dt>代理累计分成</dt><dd>{currency.format(data.totalEarningsCents / 100)}</dd></div>
    </dl>
    <details><summary>统计说明</summary>
      <p>按北京时间自然月统计。推广企业购买订阅或企业算力实际到账即计为付费，同一企业只计一次。付费转化率为累计付费企业数除以累计推广注册数。</p>
      <p>推广实收按收款总额统计。代理分成按订单受益人汇总，包含其他来源的订单，已汇款部分仍计入累计分成。</p>
    </details>
  </div>;
}

export function AdminPromotion({ resellerId }: { resellerId: string }) {
  const [data, setData] = useState<Promotion>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Promotion>('/api/v1/admin/resellers/' + resellerId + '/promotion', { signal: controller.signal, cache: 'no-store' })
      .then(setData).catch((err) => { if (!controller.signal.aborted) setError(err.message || '推广业绩加载失败'); });
    return () => controller.abort();
  }, [resellerId]);
  return <section className="admin-promotion">
    <h3>推广业绩</h3>
    {error ? <p role="alert">{error}</p> : data ? <>
      <p>{data.code} · 累计推广注册 {data.registeredCompanies} 家</p>
      <PromotionPerformance data={data} />
    </> : <p>正在读取推广业绩…</p>}
  </section>;
}
