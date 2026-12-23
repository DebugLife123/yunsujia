import { useEffect, useState } from 'react';
import { apiRequest } from '../services/authSession';
import { loadAdminRechargeRate, saveAdminRechargeRate } from '../services/creditRecharge';
import AdminPaymentSettings from './AdminPaymentSettings';
type Preferences = { reviews: boolean; inquiries: boolean; subscriptions: boolean };
export default function AdminCommerceSettings() {
  const [rate, setRate] = useState<number | null>(null);
  const [notifications, setNotifications] = useState<Preferences | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    void Promise.all([loadAdminRechargeRate(), apiRequest<Preferences>('/api/v1/admin/platform-notifications')])
      .then(([price, settings])=>{if(current){setRate(price.creditsPerYuan);setNotifications(settings);}})
      .catch(reason=>{if(current)setError(reason instanceof Error ? reason.message : '配置读取失败');});
    return ()=>{current=false;};
  }, []);
  async function save(kind: 'rate' | 'notifications') {
    if (busy || rate == null || !notifications) return;
    setBusy(true);setError('');setNotice('');
    try {
      if(kind === 'rate') await saveAdminRechargeRate(rate);
      else await apiRequest('/api/v1/admin/platform-notifications',{method:'PUT',body:JSON.stringify(notifications)});
      setNotice(kind === 'rate' ? '充值比例已保存，仅影响新订单。' : '通知设置已保存。');
    } catch(reason) {setError(reason instanceof Error ? reason.message : '保存失败');}
    finally{setBusy(false);}
  }
  return <>
    {error && <p className="admin-error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <section className="admin-contact-panel"><header><h2>积分充值比例</h2></header><form onSubmit={e=>{e.preventDefault();void save('rate');}}><div className="admin-contact-form"><label>每 1 元可充值积分<input type="number" min={1} max={10000} step={1} required value={rate ?? ''} onChange={e=>setRate(Number(e.target.value))} disabled={busy || rate == null} /></label></div><footer><p>历史订单按下单时价格结算。</p><button type="submit" disabled={busy || rate == null}>保存充值比例</button></footer></form></section>
    <section className="admin-contact-panel"><header><h2>站内通知</h2></header><form onSubmit={e=>{e.preventDefault();void save('notifications');}}><div className="admin-contact-form admin-notification-options">{([['reviews','认证与材料审核'],['inquiries','客户咨询'],['subscriptions','企业订阅']] as const).map(([key,label])=><label key={key}><input type="checkbox" checked={notifications?.[key] ?? true} disabled={!notifications || busy} onChange={e=>setNotifications(current=>current ? {...current,[key]:e.target.checked}:null)} />{label}</label>)}</div><footer><button type="submit" disabled={!notifications || busy}>保存通知设置</button></footer></form></section>
    <AdminPaymentSettings />
  </>;
}
