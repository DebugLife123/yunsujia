import type { ReactNode } from 'react';
import './AdminStatCard.css';

interface AdminStatCardProps {
  label: string;
  value: string;
  change?: number;
  changeLabel?: string;
  color: 'blue' | 'green' | 'orange' | 'violet';
  icon: ReactNode;
  trendValues?: number[];
  loading?: boolean;
}

export default function AdminStatCard({ label, value, change, changeLabel, color, icon, trendValues = [], loading = false }: AdminStatCardProps) {
  const max = Math.max(1, ...trendValues);
  const points = trendValues.map((item, index) => {
    const x = trendValues.length <= 1 ? 0 : index * 88 / (trendValues.length - 1);
    const y = 36 - item / max * 30;
    return { x, y };
  });
  const path = points.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
  const area = points.length > 1 ? `${path} L 88 40 L 0 40 Z` : '';

  return <article className={`admin-stat-card is-${color}`}>
    <span className="admin-stat-card-icon">{icon}</span>
    <div className="admin-stat-card-copy">
      <span className="admin-stat-card-label">{label}</span>
      {loading ? <span className="admin-stat-card-skeleton" aria-label="正在加载" /> : <strong>{value}</strong>}
      {!loading && typeof change === 'number' && <small className={change >= 0 ? 'is-up' : 'is-down'}><b>{change >= 0 ? '↑' : '↓'} {Math.abs(change)}%</b><span>{changeLabel || '较上期'}</span></small>}
    </div>
    {points.length > 1 && <svg className="admin-stat-card-trend" viewBox="0 0 88 42" aria-hidden="true"><defs><linearGradient id={`stat-fill-${color}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".18" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs><path d={area} fill={`url(#stat-fill-${color})`} /><path d={path} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
  </article>;
}
