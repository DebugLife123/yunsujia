import type { SettlementDispute } from '../services/saasRevenue';
import './SettlementDisputes.css';

export default function SettlementDisputes({ items }: { items: SettlementDispute[] }) {
  return items.map((item) => <article key={item.id} className="saas-dispute" data-held={!item.decision}>
    <strong>第 {item.revision} 版 · {item.decision === 'ACCEPTED' ? '异议已接受' : item.decision === 'REJECTED' ? '异议已驳回' : '异议处理中，暂停汇款'}</strong>
    <p>{new Date(item.submittedAt).toLocaleString('zh-CN')} · {item.reason}</p>
    {item.evidenceNote && <p>凭证备注　{item.evidenceNote}</p>}
    {item.reply && <p>总部回复　{item.reply}</p>}
  </article>);
}
