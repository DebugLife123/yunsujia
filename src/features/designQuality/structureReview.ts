/** Review belongs to one immutable image/version. Missing and legacy reviews fail closed. */
export const reviewKeys = ['space', 'walls', 'openings', 'connections'] as const;
export type ReviewKey = typeof reviewKeys[number];
export type StructureCheck = { key: ReviewKey; status: 'pass' | 'fail' | 'unknown'; evidence: string; location?: string; suggestion?: string; source?: 'floorplan' | 'overview' | 'both' };
export type StructureReview = {
  status: 'pass' | 'check' | 'unverified';
  note: string;
  schemaVersion?: 1;
  checks?: StructureCheck[];
  checkedAt?: string;
  correctionAttempts?: number;
  reviewAttempts?: number;
  manualAttention?: boolean;
  stopReason?: string;
  attemptHistory?: { round: number; status: StructureReview['status']; checks?: StructureCheck[]; note: string; checkedAt?: string }[];
  originalIssues?: string[];
  confirmedAt?: string;
  referenceOverviewHash?: string;
  promptVersion?: string;
};
export const reviewLabels: Record<ReviewKey, string> = { space: '目标空间与房间分隔', walls: '可见墙体与新增结构', openings: '可见门洞与门窗', connections: '主要空间连接' };
export function unknownReview(note = '复核不可用，请对照原图确认。'): StructureReview {
  return { schemaVersion: 1, status: 'unverified', note, checkedAt: new Date().toISOString(), correctionAttempts: 0,
    checks: reviewKeys.map(key => ({ key, status: 'unknown', evidence: note })) };
}
export function normalizeReview(value: unknown): StructureReview {
  if (!value || typeof value !== 'object') return unknownReview();
  const raw = value as { checks?: unknown; note?: unknown };
  const checks = reviewKeys.map(key => {
    const matches = Array.isArray(raw.checks) ? raw.checks.filter(c => c && c.key === key) : [];
    const item = matches.length === 1 ? matches[0] : null;
    const valid = item && ['pass', 'fail', 'unknown'].includes(item.status) && typeof item.evidence === 'string' && item.evidence.trim();
    return { key, status: valid ? item.status : 'unknown', evidence: valid ? item.evidence.slice(0, 600) : '缺少可核验的结论或证据。',
      ...(valid ? { location: typeof item.location === 'string' ? item.location.slice(0, 180) : undefined,
        suggestion: typeof item.suggestion === 'string' ? item.suggestion.slice(0, 400) : undefined,
        source: ['floorplan', 'overview', 'both'].includes(item.source) ? item.source : undefined } : {}) } as StructureCheck;
  });
  const status = checks.some(c => c.status === 'fail') ? 'check' : checks.some(c => c.status === 'unknown') ? 'unverified' : 'pass';
  return { schemaVersion: 1, status, checks, checkedAt: new Date().toISOString(), correctionAttempts: 0,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 1000) : status === 'pass' ? '未发现明显结构错误。' : '请查看各项结构复核意见。' };
}
export function hasStructureError(review?: StructureReview): boolean {
  return review?.status === 'check' || !!review?.checks?.some(c => c.status === 'fail');
}
export function isReviewAccepted(review?: StructureReview): boolean {
  if (!review || hasStructureError(review)) return false;
  if (review.confirmedAt) return true;
  return review.schemaVersion === 1 && review.status === 'pass' && reviewKeys.every(key => review.checks?.some(c => c.key === key && c.status === 'pass'));
}
export function confirmReview(review?: StructureReview): StructureReview {
  if (hasStructureError(review)) throw new Error('图片存在明确结构错误，不能直接纳入汇报，请先修改。');
  return { ...(review?.schemaVersion === 1 ? review : unknownReview(review?.note || '历史图片没有完整复核记录。')), confirmedAt: new Date().toISOString() };
}
export function reviewLabel(review?: StructureReview): string {
  if (isReviewAccepted(review)) return review?.confirmedAt ? '已人工确认' : '结构复核通过';
  return hasStructureError(review) ? '结构不合格' : '待确认';
}
export function reportQuality<T extends { name: string; imageUrl: string; review?: StructureReview }>(results: T[], selectedRooms: string[]) {
  const cover = results[0]?.name === '全屋总览' && !!results[0].imageUrl && isReviewAccepted(results[0].review) ? results[0] : undefined;
  const rooms = results.slice(1).filter(r => !!r.imageUrl && isReviewAccepted(r.review));
  const missing = selectedRooms.filter(name => !rooms.some(r => r.name === name));
  const complete = !!cover && selectedRooms.length > 0 && missing.length === 0;
  return { cover, rooms, missing, complete, canReport: !!cover && rooms.length > 0 };
}
