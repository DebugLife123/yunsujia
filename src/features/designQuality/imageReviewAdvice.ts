import { describeReviewReferences } from './reviewReferences.ts';
import { hasStructureError, isReviewAccepted, reviewLabels, type StructureReview } from './structureReview.ts';

const sources = { floorplan: '原始户型图', overview: '全屋鸟瞰', both: '原始户型图与全屋鸟瞰' };
const limit = 600; // Keep the copied prompt within the room editor's input limit.
const shorten = (text: string, size: number) => text.length > size ? `${text.slice(0, size - 1).trimEnd()}…` : text;

export function imageReviewAdvice(name: string, review?: StructureReview) {
  if (!review?.manualAttention || isReviewAccepted(review)) return undefined;
  const isOverview = name === '全屋总览';
  const checks = (review.checks ?? []).filter(check => check.status !== 'pass');
  const issues = checks.map(check => ({
    ...check,
    evidence: describeReviewReferences(check.evidence),
    title: describeReviewReferences(check.location?.trim() || reviewLabels[check.key]),
    reference: isOverview ? sources.floorplan : check.source ? sources[check.source] : undefined,
    suggestion: describeReviewReferences(check.suggestion?.trim() || (check.status === 'fail' ? '对照参考图调整此处，保留无关区域。' : '先对照原图核对，未确认前不增删墙体或门窗。')),
  }));
  const errors = issues.filter(check => check.status === 'fail');
  const structure = isOverview ? sources.floorplan : sources.both;
  const intro = `修正「${shorten(name, 50)}」的以下复核问题，先对照参考确认再修改：`;
  const conflictRule = isOverview ? '' : '如两份参考冲突，先统一依据，不擅自改动。';
  const safeguards = `。以${structure}为布局依据。${conflictRule}只修改有参考依据支持的问题，不新增无依据的门窗或通路；保留无关区域的设计、风格和材质，尽量保持视角。`;
  const budget = Math.floor((limit - intro.length - safeguards.length - Math.max(0, errors.length - 1)) / Math.max(1, errors.length));
  const prompt = errors.length ? intro + errors.map(check => {
    const label = shorten(check.title, Math.min(38, Math.floor(budget / 3)));
    return `${label}：${shorten(`${check.suggestion}；依据：${check.evidence.trim()}`, budget - label.length - 1)}`;
  }).join('；') + safeguards : `请对照${structure}核对「${shorten(name, 50)}」的墙体、门窗与空间连接。仅修正参考依据能够确认的问题；看不清或参考冲突时不臆造结构。保留无关区域的设计、风格和材质。`;
  // If the last inspection itself supplied no evidence, show one actionable tip, not four repeated placeholders.
  const genericUnknown = checks.length > 0 && checks.every(check => check.status === 'unknown' && !check.location && !check.source && !check.suggestion?.trim() && check.evidence === checks[0].evidence);
  return { issues: genericUnknown ? [] : issues, prompt, useFallback: genericUnknown || issues.length === 0, hasErrors: hasStructureError(review),
    inspectionCount: review.reviewAttempts ?? 0, correctionCount: review.correctionAttempts ?? 0 };
}
