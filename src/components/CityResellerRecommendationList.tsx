import type { ReactNode } from 'react';
import { recommendationStatuses, type CityResellerRecommendation } from '../services/cityResellerRecommendations';
import './CityResellerRecommendationList.css';

const day = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'Asia/Shanghai' });

export default function CityResellerRecommendationList({ items, renderActions, showRecommender = false }: {
  items: CityResellerRecommendation[];
  renderActions?: (item: CityResellerRecommendation) => ReactNode;
  showRecommender?: boolean;
}) {
  if (!items.length) return <p className="city-recommendation-empty">暂无推荐记录。</p>;

  return <ul className="city-recommendation-list">{items.map((item) => <li key={item.id}>
    <article className="city-recommendation-record">
      <header>
        <div>
          <h3>{item.candidateName}</h3>
          <p>{item.province} · {item.city} · {day.format(new Date(item.submittedAt))}提交</p>
        </div>
        <span className="city-recommendation-status" data-status={item.status}>{recommendationStatuses[item.status]}</span>
      </header>
      <dl>
        {showRecommender && <div><dt>推荐代理</dt><dd>{item.recommenderName}</dd></div>}
        <div><dt>联系人</dt><dd>{item.contactName}</dd></div>
        <div><dt>联系方式</dt><dd>{item.contactInfo}</dd></div>
      </dl>
      {item.note && <p className="city-recommendation-note"><strong>推荐说明</strong>{item.note}</p>}
      {item.reviewNote && <p className="city-recommendation-note"><strong>总部意见</strong>{item.reviewNote}</p>}
      {item.activatedAt && <p>总部于 {day.format(new Date(item.activatedAt))} 开通账号。</p>}
      {renderActions?.(item)}
    </article>
  </li>)}</ul>;
}
