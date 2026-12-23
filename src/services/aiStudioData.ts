import { apiRequest } from './authSession';
import { readAuthSession } from './authSession';
import type { Session } from '../features/aiStudio/model';

export function aiStudioBusinessEnabled() {
  return Boolean(readAuthSession()?.user.accountType === 'personal');
}

export function loadAiStudioSessions() {
  return apiRequest<Session[]>('/api/v1/ai-studio/sessions');
}

export function loadAiStudioSession(sessionId: string, signal?: AbortSignal) {
  return apiRequest<Session>(`/api/v1/ai-studio/sessions/${encodeURIComponent(sessionId)}`, { signal, cache: 'no-store' });
}

export function saveAiStudioSession(session: Session) {
  return apiRequest<Session>(`/api/v1/ai-studio/sessions/${encodeURIComponent(session.id)}`, {
    method: 'PUT',
    body: JSON.stringify(session),
  });
}

export function deleteAiStudioSession(sessionId: string) {
  return apiRequest<void>(`/api/v1/ai-studio/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
}

const draftStore = 'decoration-ai-studio-drafts-v1';

export function aiStudioOwner() {
  return readAuthSession()?.user.id;
}

function draftKey(owner: string) {
  return `${draftStore}:account:${encodeURIComponent(owner)}`;
}

export function readAiStudioDrafts(owner = aiStudioOwner()): Session[] {
  if (!owner) return [];
  try {
    const value: unknown = JSON.parse(localStorage.getItem(draftKey(owner)) || '[]');
    return Array.isArray(value) ? value.filter((item): item is Session => Boolean(item && typeof item.id === 'string' && item.brief && Array.isArray(item.messages) && Array.isArray(item.results))) : [];
  } catch { return []; }
}

export function cacheAiStudioDraft(session: Session, owner = aiStudioOwner()) {
  if (!owner) return;
  const pending = readAiStudioDrafts(owner);
  localStorage.setItem(draftKey(owner), JSON.stringify([session, ...pending.filter((item) => item.id !== session.id)]));
}

export async function syncAiStudioDraft(session: Session, owner: string) {
  if (aiStudioOwner() !== owner) throw new Error('登录账号已切换，请重新打开创作记录。');
  await saveAiStudioSession(session);
  // An older response must not erase a newer unsaved edit.
  const pending = readAiStudioDrafts(owner).filter((item) => item.id !== session.id || JSON.stringify(item) !== JSON.stringify(session));
  localStorage.setItem(draftKey(owner), JSON.stringify(pending));
}

export function mergeAiStudioDrafts(remote: Session[], drafts: Session[]) {
  const pendingIds = new Set(drafts.map((item) => item.id));
  const remoteById = new Map(remote.map((item) => [item.id, item]));
  const mergedDrafts = drafts.map((draft) => {
    const saved = remoteById.get(draft.id);
    if (!saved) return draft;
    const draftResults = new Set(draft.results.map((result) => result.id));
    return {
      ...draft,
      date: saved.date > draft.date ? saved.date : draft.date,
      results: [...draft.results, ...saved.results.filter((result) => result.generationJobId && !draftResults.has(result.id))],
    };
  });
  return [...mergedDrafts, ...remote.filter((item) => !pendingIds.has(item.id))];
}

export function removeAiStudioDraft(sessionId: string, owner = aiStudioOwner()) {
  if (owner) localStorage.setItem(draftKey(owner), JSON.stringify(readAiStudioDrafts(owner).filter(item => item.id !== sessionId)));
}
