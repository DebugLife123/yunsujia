import { annotateFloorPlan, type IdentifiedRoom } from '../../services/aiClient';
import { readGenerationImage } from '../../services/workspaceData';

// StrictMode, tab revisits and save-triggered renders share the same preparation.
const pending = new Map<string, Promise<string>>();
export function prepareAutomaticPlanAnnotation(key: string, floorPlan: string, rooms: IdentifiedRoom[], save: (image: string) => Promise<string>): Promise<string> {
  const existing = pending.get(key);
  if (existing) return existing;
  const work = (async () => {
    const resolved = await readGenerationImage(floorPlan);
    let image: string;
    try { image = await annotateFloorPlan(resolved, rooms); }
    finally { if (resolved !== floorPlan && resolved.startsWith('blob:')) URL.revokeObjectURL(resolved); }
    return save(image);
  })();
  pending.set(key, work);
  // Durable version metadata is the cache after completion. Keep only in-flight work.
  void work.finally(() => { if (pending.get(key) === work) pending.delete(key); }).catch(() => undefined);
  return work;
}
