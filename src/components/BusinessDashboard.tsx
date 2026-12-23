import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { CompanyProfileRecord, BusinessCaseRecord } from '../services/businessData';
import type { MaterialRecord } from '../services/dataContracts';
import { sortInquiries, type CompanyInquiry } from '../services/inquiries';
import { listBusinessStyleSubmissions, type InspirationSubmission } from '../services/inspirationSubmissions';
import type { CompanySubscription } from '../services/subscription';
import './BusinessDashboard.css';

type Props = {
  profile: CompanyProfileRecord;
  materials: MaterialRecord[];
  cases: BusinessCaseRecord[];
  inquiries: CompanyInquiry[];
  certificationStatus: string;
  certificationNote?: string | null;
  subscription: CompanySubscription | null;
  expiredQuotes: number;
  expiringQuotes: number;
  remote: boolean;
  onOpenInquiry: (inquiry: CompanyInquiry) => void;
};

const dateLabel = (value: string) => value ? new Date(value).toLocaleDateString('zh-CN') : '未设置';
const inquiryLabels = { NEW: '待跟进', CONTACTED: '沟通中', QUOTED: '已报价', CLOSED: '已完成' };
const subscriptionLabels = { TRIALING: '试用中', ACTIVE: '生效中', PAST_DUE: '已逾期', GRACE_PERIOD: '宽限期', EXPIRED: '已到期', CANCELLED: '已取消' };

export default function BusinessDashboard({ profile, materials, cases, inquiries, certificationStatus, certificationNote, subscription, expiredQuotes, expiringQuotes, remote, onOpenInquiry }: Props) {
  const [submissions, setSubmissions] = useState<InspirationSubmission[] | null>(remote ? null : []);
  const [submissionError, setSubmissionError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!remote) return;
    let active = true;
    void listBusinessStyleSubmissions().then((items) => { if (active) setSubmissions(items); })
      .catch(() => { if (active) setSubmissionError('投稿数据加载失败'); });
    return () => { active = false; };
  }, [remote, attempt]);

  const unread = inquiries.filter((item) => item.unread).length;
  const newInquiries = inquiries.filter((item) => item.status === 'NEW').length;
  const recentInquiries = sortInquiries(inquiries).slice(0, 5);
  const pendingMaterials = materials.filter((item) => item.reviewStatus === 'PENDING').length;
  const rejectedMaterials = materials.filter((item) => item.reviewStatus === 'REJECTED').length;
  const pendingSubmissions = submissions?.filter((item) => item.status === 'PENDING').length;
  const rejectedSubmissions = submissions?.filter((item) => item.status === 'REJECTED').length;
  const certLabel = certificationStatus === 'APPROVED' ? '已认证' : certificationStatus === 'PENDING' ? '审核中' : certificationStatus === 'REJECTED' ? '未通过' : '未认证';

  return <div className="business-dashboard">
    <header className="bd-heading"><div><span>企业工作台</span><h1>首页</h1><p>{profile.name || '我的企业'}</p></div><Link className="bd-profile-link" to="/business?tab=overview">管理企业资料 <span aria-hidden="true">↗</span></Link></header>

    <div className="bd-stats">
      <Link className="bd-stat bd-stat-primary" to="/business?tab=inquiries"><span>客户咨询</span><strong>{inquiries.length}</strong><small>{unread} 条未读 · {newInquiries} 条待跟进</small></Link>
      <Link className="bd-stat" to="/business?tab=materials"><span>材料报价</span><strong>{materials.length}</strong><small>{pendingMaterials} 条待审核</small></Link>
      <Link className="bd-stat" to="/business?tab=cases"><span>企业案例</span><strong>{cases.length}</strong><small>{cases.filter((item) => item.status === 'published').length} 条已发布</small></Link>
      <Link className="bd-stat" to="/business/styles?view=submissions"><span>风格模板投稿</span><strong>{submissions?.length ?? '—'}</strong><small>{submissions ? `${submissions.filter((item) => item.status === 'APPROVED').length} 条已通过` : submissionError ? '加载失败' : '读取中…'}</small></Link>
    </div>

    <div className="bd-columns">
      <div className="bd-main-column">
        <section className="bd-panel">
          <header className="bd-panel-heading"><h2>待办事项</h2><span>业务跟进</span></header>
          <div className="bd-tasks">
            <Link className="bd-task" to="/business?tab=inquiries"><span className="bd-task-icon" aria-hidden="true">↗</span><span><strong>客户消息</strong><small>{unread ? `${unread} 条未读咨询` : '暂无未读咨询'}{newInquiries > 0 && ` · ${newInquiries} 条待跟进`}</small></span><span className="bd-task-action">去回复 →</span></Link>
            <Link className="bd-task" to="/business?tab=materials"><span className="bd-task-icon" aria-hidden="true">≡</span><span><strong>材料审核</strong><small>{pendingMaterials} 条待审核 · {rejectedMaterials} 条需修改</small></span><span className="bd-task-action">查看材料 →</span></Link>
            <Link className="bd-task" to="/business?tab=materials"><span className="bd-task-icon" aria-hidden="true">◷</span><span><strong>报价有效期</strong><small>{expiredQuotes} 条已过期 · {expiringQuotes} 条将在 30 天内到期</small></span><span className="bd-task-action">更新报价 →</span></Link>
            <div className="bd-task"><span className="bd-task-icon" aria-hidden="true">▧</span><span><strong>风格模板审核</strong><small>{submissions ? `${pendingSubmissions} 条待审核 · ${rejectedSubmissions} 条需修改` : submissionError || '读取中…'}</small></span>{submissionError ? <button type="button" className="bd-task-action" onClick={() => { setSubmissionError(''); setAttempt((value) => value + 1); }}>重新加载</button> : <Link className="bd-task-action" to="/business/styles?view=submissions">查看投稿 →</Link>}</div>
          </div>
        </section>

        <section className="bd-panel">
          <header className="bd-panel-heading"><h2>客户会话</h2><Link to="/business?tab=inquiries">全部咨询 →</Link></header>
          {recentInquiries.length ? <div className="bd-conversations">{recentInquiries.map((item) => {
            const lastReply = [...item.events].reverse().find((event) => ['REPLY', 'MATERIAL', 'CASE', 'STYLE_TEMPLATE'].includes(event.eventType));
            return <button className="bd-conversation" type="button" key={item.id} onClick={() => onOpenInquiry(item)}>
              <span className="bd-avatar" aria-hidden="true">{(item.contactName || '客').slice(0, 1)}{item.unread && <i />}</span>
              <span className="bd-conversation-copy"><strong>{item.contactName || '客户'}<small>{item.materialName || '企业咨询'}</small></strong><span>{lastReply?.content || item.message}</span></span>
              <span className="bd-conversation-meta"><time>{dateLabel(item.updatedAt || item.createdAt)}</time><span>{item.unread ? '未读' : inquiryLabels[item.status]}</span></span>
            </button>;
          })}</div> : <div className="bd-empty">暂无客户咨询</div>}
        </section>
      </div>

      <aside className="bd-side-column">
        <section className="bd-panel bd-account"><header className="bd-panel-heading"><h2>企业认证</h2><span className={`bd-status ${certificationStatus === 'APPROVED' ? 'is-success' : ''}`}>{certLabel}</span></header>
          <strong>{profile.name || '尚未填写企业名称'}</strong><p>{certificationStatus === 'REJECTED' ? certificationNote || '请修改认证资料后重新提交' : certificationStatus === 'PENDING' ? '认证资料正在审核' : certificationStatus === 'APPROVED' ? '企业认证已通过' : '尚未提交企业认证'}</p>
          <Link to="/business?tab=certification">{certificationStatus === 'APPROVED' ? '查看认证资料' : certificationStatus === 'REJECTED' ? '修改认证资料' : certificationStatus === 'PENDING' ? '查看审核进度' : '去认证'} →</Link>
        </section>
        <section className="bd-panel bd-account"><header className="bd-panel-heading"><h2>订阅与权益</h2><span className="bd-status">{subscription ? subscriptionLabels[subscription.status] : '未开通'}</span></header>
          <strong>{subscription?.planName || '暂无订阅套餐'}</strong>{subscription && <dl><div><dt>到期时间</dt><dd>{dateLabel(subscription.expiresAt)}</dd></div><div><dt>生图用量</dt><dd>{subscription.generationUsed} / {subscription.generationQuota}</dd></div></dl>}
          <Link to="/business?tab=subscription">管理订阅 →</Link>
        </section>
        <section className="bd-panel bd-shortcuts"><header className="bd-panel-heading"><h2>常用入口</h2></header><Link to="/business?tab=materials">材料报价 <span>↗</span></Link><Link to="/business/styles">风格管理 <span>↗</span></Link><Link to="/business?tab=workers">人工报价 <span>↗</span></Link><Link to="/business/notifications">通知中心 <span>↗</span></Link></section>
      </aside>
    </div>
  </div>;
}
