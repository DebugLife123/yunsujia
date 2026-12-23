import { readAuthSession, sessionAuthorizationHeaders } from './authSession';
import { readImage } from './inspirationPlan';

export const endpoint = '/api/designer-plans';
const sessionKey = () => `designer-plan:${readAuthSession()?.user.id || ''}`;
export async function request(path: string, data?: unknown, signal?: AbortSignal) {
  const r = await fetch(endpoint + path, {
    signal,
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...sessionAuthorizationHeaders(), 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!r.ok) {
    const v = await r.json().catch(() => null);
    throw Object.assign(new Error(v?.error || `请求失败（${r.status}）`), { status: r.status });
  }
  return r.json();
}
export async function createDesignerProject(file: File, style: string, styleNote: string) {
  const { data } = await readImage(file);
  const { id } = await request('', { source: data, style, styleNote });
  sessionStorage.setItem(sessionKey(), id);
  return id as string;
}
export const rememberedDesignerProject = () => {
  const linked = new URLSearchParams(location.search).get('project');
  return linked && /^[a-f0-9-]{36}$/.test(linked) ? linked : sessionStorage.getItem(sessionKey());
};
export const forgetDesignerProject = () => {
  sessionStorage.removeItem(sessionKey());
  const url = new URL(location.href);
  url.searchParams.delete('project');
  history.replaceState(history.state, '', url);
};
