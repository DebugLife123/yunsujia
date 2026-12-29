import { useState } from 'react';
import { portalLoginUrl } from '../services/portalLinks';

import { PromotionPerformance, type Promotion } from './PromotionPerformance';
export type { Promotion } from './PromotionPerformance';

function CopyField({ value, label }: { value: string; label: string }) {
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage(label + '已复制');
    } catch {
      setMessage('请选中上方内容手动复制');
    }
  }
  return <div className="reseller-copy">
    <input readOnly aria-label={label} value={value} onFocus={(event) => event.currentTarget.select()} />
    <button type="button" className="reseller-button" onClick={() => void copy()}>复制{label}</button>
    {message && <small role="status">{message}</small>}
  </div>;
}

export default function ResellerPromotion({ promotion }: { promotion: Promotion }) {
  const url = new URL(portalLoginUrl('user'), window.location.origin);
  url.searchParams.set('promo', promotion.code);
  return <section className="reseller-panel" aria-label="企业推广">
    <div className="reseller-panel-header">
      <div><h2>企业推广</h2>
        <p>{promotion.enabled ? '推广链接会自动填入推广码。企业可选择你有效辖区所在省份的全部城市，服务归属和分成仍按原规则确定。' : '暂无有效辖区，推广码已停用。'}</p>
      </div>
      <strong className="reseller-promo-count">已推广注册 {promotion.registeredCompanies} 家</strong>
    </div>
    {promotion.enabled && <div className="reseller-promo-fields">
      <CopyField value={promotion.code} label="推广码" />
      <CopyField value={url.href} label="推广链接" />
    </div>}
    <PromotionPerformance data={promotion} />
  </section>;
}
