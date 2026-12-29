import { NavLink } from 'react-router-dom';
import './AdminWorkspaceTabs.css';

type WorkspaceGroup = 'content' | 'saas';

const tabs: Record<WorkspaceGroup, { path: string; label: string }[]> = {
  content: [
    { path: '/admin/marketplace', label: '企业与材料' },
    { path: '/admin/assets', label: '未关联图片' },
    { path: '/admin/style-materials', label: '风格素材' },
  ],
  saas: [
    { path: '/admin/resellers', label: '代理管理' },
    { path: '/admin/resellers/leads', label: '客户线索' },
    { path: '/admin/resellers/contracts', label: '代理合同' },
    { path: '/admin/saas-settlements', label: '代理结算' },
    { path: '/admin/saas-finance', label: '财务总览' },
    { path: '/admin/saas-revenue-policy', label: '收益政策' },
    { path: '/admin/saas-finance-checks', label: '财务核对' },
    { path: '/admin/saas-finance-exceptions', label: '财务异常' },
    { path: '/admin/resellers/operations', label: '代理运营' },
    { path: '/admin/resellers/territory-reviews', label: '区域审核' },
    { path: '/admin/saas-city-recommendations', label: '城市推荐' },
    { path: '/admin/subscription-orders', label: '订阅订单' },
    { path: '/admin/saas-plans', label: '套餐管理' },
  ],
};

export default function AdminWorkspaceTabs({ group }: { group: WorkspaceGroup }) {
  return <nav className="admin-workspace-tabs" aria-label={group === 'content' ? '企业内容管理' : 'SaaS运营管理'}>
    {tabs[group].map((tab) => <NavLink key={tab.path} to={tab.path} className={({ isActive }) => isActive ? 'active' : undefined}>{tab.label}</NavLink>)}
  </nav>;
}
