import type { StructureReview } from '../designQuality/structureReview';
import { isReviewAccepted, reviewLabel } from '../designQuality/structureReview.ts';

/** Concept reports show returned images without turning review warnings into approvals. */
export function reportAvailability<T extends { name: string; imageUrl: string; review?: StructureReview }>(results: T[], selectedRooms: string[]) {
  const cover = results.find(r => r.name === '全屋总览' && r.imageUrl);
  const rooms = results.filter(r => r.name !== '全屋总览' && r.imageUrl && selectedRooms.includes(r.name));
  const missing = [...(!cover ? ['全屋总览'] : []), ...selectedRooms.filter(name => !rooms.some(r => r.name === name))];
  const warnings = [...(cover ? [cover] : []), ...rooms].filter(r => !isReviewAccepted(r.review)).map(r => `${r.name}：${reviewLabel(r.review)}${r.review?.note ? `，${r.review.note}` : ''}`);
  return { cover, rooms, missing, warnings, canReport: !!cover || rooms.length > 0, complete: missing.length === 0 };
}
