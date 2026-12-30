import type { Candidate, DesignerProject } from '../src/types/designerPlan.ts';

import { birdName, isCirculation } from '../src/features/designerPlan/spaces.ts';
export { birdName, isCirculation };
export type OutputEdit = { subject: string; base: string; image: string; instruction: string };
export function finalOutputs(p: DesignerProject & { deliveryBilling?: { deliveredSubjects: string[] } }, edits: OutputEdit[] = []) {
  const finals = new Map<string, Candidate>();
  for (const c of p.candidates) {
    // Checkpoints are private until the project publishes its selected image, including while blocked.
    if (p.deliveryBilling && !p.deliveryBilling.deliveredSubjects.includes(c.subject)) continue;
    if (isCirculation(c.subject) || (c.note === '等待复核' && p.phase !== 'blocked')) continue;
    if (c.subject === birdName) {
      if (!['decision', 'rooms', 'done', 'manual', 'approve'].includes(p.phase) && !p.approved)
        continue;
    } else if (c.status === 'fail' && !c.final && c.attempt < 2 && !['done', 'blocked'].includes(p.phase)) continue;
    finals.set(c.subject, c);
  }
  // Legacy projects created before the review gate was removed may still point at a manually uploaded bird image.
  if (p.manualReview && finals.has(birdName))
    finals.set(birdName, {
      ...finals.get(birdName)!,
      image: p.manualReview.image,
      note: p.manualReview.note,
      adopted: true,
    });
  for (const edit of edits) {
    const current = finals.get(edit.subject);
    if (current?.image === edit.base)
      finals.set(edit.subject, {
        ...current,
        image: edit.image,
        note: edit.instruction,
        adopted: true,
      });
  }
  return [...finals.values()];
}
