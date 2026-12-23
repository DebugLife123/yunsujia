import type { Candidate, DesignerProject } from '../src/types/designerPlan.ts';

import { birdName, isCirculation } from '../src/features/designerPlan/spaces.ts';
export { birdName, isCirculation };
export type OutputEdit = { subject: string; base: string; image: string; instruction: string };
export function finalOutputs(p: DesignerProject, edits: OutputEdit[] = []) {
  const finals = new Map<string, Candidate>();
  for (const c of p.candidates) {
    if (isCirculation(c.subject)) continue;
    if (c.subject === birdName && !p.approved) continue;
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
