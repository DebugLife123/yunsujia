import { generatePublicAnalysis } from '../../services/aiClient';
import { readGenerationImage } from '../../services/workspaceData';
const pending = new Map<string, Promise<string>>();
export function prepareAutomaticPublicAnalysis(key: string, source: string, roomName: string, style: string, save: (image: string) => Promise<string>): Promise<string> {
  const existing = pending.get(key);
  if (existing) return existing;
  const work = (async () => {
    const resolved = await readGenerationImage(source);
    let image: string;
    try { image = await generatePublicAnalysis(resolved, roomName, style); }
    finally { if (resolved !== source && resolved.startsWith('blob:')) URL.revokeObjectURL(resolved); }
    return save(image);
  })();
  pending.set(key, work);
  void work.finally(() => { if (pending.get(key) === work) pending.delete(key); }).catch(() => {});
  return work;
}
