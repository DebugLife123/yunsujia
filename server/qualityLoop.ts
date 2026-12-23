import { hasStructureError, isReviewAccepted, unknownReview, type StructureReview } from '../src/features/designQuality/structureReview.ts';
/** At most three inspections and two corrections. Uncertainty rechecks the same image, never invents repairs. */
export async function generateReviewedImage(
  generate: (correction?: string) => Promise<{ imageUrl: string }>,
  review: (image: string) => Promise<StructureReview>,
  onStage?: (stage: 'review' | 'correct', round: number) => void,
) {
  let current = await generate();
  let checked: StructureReview = unknownReview();
  let correctionAttempts = 0;
  const history: NonNullable<StructureReview['attemptHistory']> = [];
  const originalIssues: string[] = [];
  const finish = (reason?: string) => ({ ...current, review: { ...checked, correctionAttempts,
    reviewAttempts: history.length, attemptHistory: history, originalIssues,
    manualAttention: !isReviewAccepted(checked), ...(reason ? { stopReason: reason } : {}) } });
  for (let round = 1; round <= 3; round++) {
    onStage?.('review', round);
    checked = await review(current.imageUrl).catch(() => unknownReview());
    history.push({ round, status: checked.status, checks: checked.checks, note: checked.note, checkedAt: checked.checkedAt });
    if (isReviewAccepted(checked)) return finish();
    if (round === 3) return finish('已完成三次复核，需设计师核对处理。');
    if (!hasStructureError(checked)) continue;
    const issues = checked.checks?.filter(c => c.status === 'fail').map(c =>
      `${c.key}${c.location ? `（${c.location}）` : ''}：${c.evidence}${c.suggestion ? `；修改建议：${c.suggestion}` : ''}`) || [];
    if (!issues.length) issues.push(checked.note);
    if (!originalIssues.length) originalIssues.push(...issues);
    correctionAttempts++;
    onStage?.('correct', correctionAttempts);
    try {
      current = await generate(`上次候选存在以下明确结构错误：${issues.join('；')}。请同时依据本次输入的原始户型与鸟瞰（如有）修正，二者是同等重要的布局结构依据。不得擅自改变门洞通向、打通相邻空间或合并房间；保持无关区域、风格和视角不变。不可见或无法判断的位置不要凭空增加门窗。`);
    } catch {
      return finish('自动纠正请求未完成，保留最近一次成功生成的图片及其复核意见。');
    }
  }
  return finish();
}
