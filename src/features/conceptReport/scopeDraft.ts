import { createId } from '../../utils/id.ts';
import type { IdentifiedRoom, PlanSource } from '../../services/aiClient';
import type { PlanImageMeta } from '../../services/inspirationPlan';
import type { DesignStyle } from '../../stores/appStore';

export type ScopeDraft = {
  projectName: string; floorPlan: string; imageMeta: PlanImageMeta | null;
  file: { name: string; size: string; preview: string } | null;
  analysis: { analysis: string; rooms: IdentifiedRoom[]; selectedRooms: string[] } | null;
  selectedRooms: string[]; style: DesignStyle; source: PlanSource;
  matched: boolean; reference?: string;
};

// Keep large image data out of sessionStorage. The session key isolates tabs and users.
export function scopeDraftKey(userId: string, route: string): string {
  let tab = sessionStorage.getItem('concept-scope-tab');
  if (!tab) { tab = createId(); sessionStorage.setItem('concept-scope-tab', tab); }
  return `${userId}:${tab}:${route}`;
}
function openDrafts(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('jianyi-concept-drafts', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('无法打开出图范围草稿库'));
  });
}
let pending: Promise<unknown> = Promise.resolve();
function transaction<T>(key: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const result = pending.catch(() => undefined).then(async () => {
    const db = await openDrafts();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('drafts', mode);
      const request = operation(tx.objectStore('drafts'));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error ?? new Error(`草稿保存失败：${key}`)); };
    });
  });
  pending = result;
  return result;
}
export const loadScopeDraft = (key: string): Promise<ScopeDraft | undefined> => transaction(key, 'readonly', store => store.get(key));
export const saveScopeDraft = (key: string, draft: ScopeDraft) => transaction(key, 'readwrite', store => store.put(draft, key));
export const clearScopeDraft = (key: string) => transaction(key, 'readwrite', store => store.delete(key));
