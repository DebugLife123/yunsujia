import { readDesignerImage, readProjectImage } from './designerImages';
import { localWorkspaceDataAdapter } from './localDataAdapter';
import { businessApiConfig } from './businessData';
import { loadCatalogMaterials } from './materialCatalog';
import { authApiBaseUrl, currentAccessToken, isLocalDemoSession, readAuthSession } from './authSession';
import type { Project, WorkspaceDataAdapter } from './dataContracts';

type ApiEnvelope<T> = { code: string; message: string; data: T; timestamp: string };
const canonicalAssetUrls = new Map<string, string>();

export async function readGenerationImage(url: string) {
  if (/^\/api\/designer-plans\/[a-f0-9-]+\/image\/[\w.-]+$/.test(url)) {
    return URL.createObjectURL(await readDesignerImage(url));
  }
  if (!url.startsWith('/api/v1/projects/')) return url;
  const local = URL.createObjectURL(await readProjectImage(url));
  canonicalAssetUrls.set(local, url);
  return local;
}

export function releaseProjectImage(local: string) {
  canonicalAssetUrls.delete(local);
  URL.revokeObjectURL(local);
}

export function generationAssetStore(projectId: string) {
  const saved = new Map<string, Promise<string>>();
  return function store(image: string, name: string): Promise<string> {
    const value = canonicalAssetUrl(image);
    if (!value.startsWith('data:') || !hasPersistentWorkspaceSession()) return Promise.resolve(value);
    const previous = saved.get(value);
    if (previous) return previous;
    const pending = (async () => {
      const body = new FormData();
      body.append('file', await (await fetch(value)).blob(), name);
      const { id } = await projectApiRequest<{ id: string }>(`/api/v1/projects/${projectId}/assets`, { method: 'POST', body });
      const url = `/api/v1/projects/${projectId}/assets/${id}/content`;
      canonicalAssetUrls.set(value, url);
      return url;
    })().catch(error => { saved.delete(value); throw error; });
    saved.set(value, pending);
    return pending;
  };
}

export function canonicalAssetUrl(value: string): string {
  return canonicalAssetUrls.get(value) || value;
}

function canonicalizeProject(project: Project): Project {
  const stored = structuredClone(project);
  if (stored.floorPlanUrl) stored.floorPlanUrl = canonicalAssetUrl(stored.floorPlanUrl);
  if (stored.thumbnail) stored.thumbnail = canonicalAssetUrl(stored.thumbnail);
  for (const version of stored.versions) {
    version.coverImageUrl = canonicalAssetUrl(version.coverImageUrl);
    if (version.planAnnotationUrl) version.planAnnotationUrl = canonicalAssetUrl(version.planAnnotationUrl);
    if (version.publicAnalysis) version.publicAnalysis = { ...version.publicAnalysis, imageUrl: canonicalAssetUrl(version.publicAnalysis.imageUrl), sourceImage: canonicalAssetUrl(version.publicAnalysis.sourceImage) };
    for (const image of version.images) {
      image.imageUrl = canonicalAssetUrl(image.imageUrl);
      for (const edit of image.versions || []) edit.imageUrl = canonicalAssetUrl(edit.imageUrl);
    }
  }
  return stored;
}

async function projectApiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${currentAccessToken()}`, ...init?.headers as Record<string, string> };
  if (!(init?.body instanceof FormData)) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${businessApiConfig.baseUrl}${path}`, {
    ...init,
    headers,
  });
  if (response.status === 204) return undefined as T;
  const payload = await response.json() as ApiEnvelope<T>;
  if (!response.ok) throw new Error(payload.message || `项目请求失败（${response.status}）`);
  return payload.data;
}

const projectApiAdapter: WorkspaceDataAdapter = {
  // List readiness depends on the snapshot response, not the image collection.
  loadProjects: () => projectApiRequest<Project[]>('/api/v1/projects'),
  async saveProjects(projects) {
    await projectApiRequest<Project[]>('/api/v1/projects', {
      method: 'PUT',
      body: JSON.stringify({ projects }),
    });
    return true;
  },
  async saveProject(project) {
    await projectApiRequest<Project>(`/api/v1/projects/${project.id}`, {
      method: 'PUT',
      body: JSON.stringify(canonicalizeProject(project)),
    });
  },
  async deleteProject(id) {
    await projectApiRequest<void>(`/api/v1/projects/${id}`, { method: 'DELETE' });
  },
  loadMaterials: () => loadMaterialsForConsumer(),
};

function activeWorkspaceAdapter(): WorkspaceDataAdapter {
  const session = readAuthSession();
  if (isLocalDemoSession(session)) return localWorkspaceDataAdapter;
  return businessApiConfig.enabled && (Boolean(session) || Boolean(currentAccessToken()))
    ? projectApiAdapter
    : localWorkspaceDataAdapter;
}

/**
 * 消费端（含个人账号）读的是平台材料目录：已认证企业录入、未过期的报价。
 * 访客与登录用户使用同一公开目录，不回退到企业私有报价或本地草稿。
 */
async function loadMaterialsForConsumer() {
  return loadCatalogMaterials();
}

export const workspaceDataAdapter: WorkspaceDataAdapter = {
  loadProjects: () => activeWorkspaceAdapter().loadProjects(),
  saveProjects: (projects) => activeWorkspaceAdapter().saveProjects(projects),
  saveProject: (project) => activeWorkspaceAdapter().saveProject!(project),
  deleteProject: (id) => activeWorkspaceAdapter().deleteProject!(id),
  loadMaterials: () => loadMaterialsForConsumer(),
};

export async function persistWorkspaceProject(project: Project): Promise<Project> {
  if (!businessApiConfig.enabled || !currentAccessToken()) {
    await localWorkspaceDataAdapter.saveProject!(project);
    return project;
  }
  const stored = canonicalizeProject(project);
  const pending: { target: (url: string) => void; value: string; name: string }[] = [];
  const queueUpload = (value: string, name: string, target: (url: string) => void) => {
    if (value.startsWith('data:')) pending.push({ value, name, target });
  };
  if (stored.floorPlanUrl) queueUpload(stored.floorPlanUrl, 'floor-plan.jpg', (url) => { stored.floorPlanUrl = url; });
  if (stored.thumbnail) queueUpload(stored.thumbnail, 'project-cover.jpg', (url) => { stored.thumbnail = url; });
  for (const version of stored.versions) {
    if (version.planAnnotationUrl) queueUpload(version.planAnnotationUrl, `version-${version.id}-plan-analysis.png`, url => { version.planAnnotationUrl = url; });
    if (version.publicAnalysis) queueUpload(version.publicAnalysis.imageUrl, `version-${version.id}-public-analysis.png`, url => { version.publicAnalysis!.imageUrl = url; });
    queueUpload(version.coverImageUrl, `version-${version.id}-cover.jpg`, (url) => { version.coverImageUrl = url; });
    version.images.forEach((image, index) => queueUpload(image.imageUrl, `version-${version.id}-room-${index + 1}.jpg`, (url) => { image.imageUrl = url; }));
    for (const image of version.images) for (const edit of image.versions || []) queueUpload(edit.imageUrl, `edit-${edit.id}.jpg`, url => { edit.imageUrl = url; });
  }
  // Existing versions must survive an asset upload failure during local editing.
  if (pending.length && !stored.versions.length) {
    const shell: Project = { ...stored, floorPlanUrl: undefined, thumbnail: undefined, versions: [] };
    await projectApiAdapter.saveProject!(shell);
  }
  const upload = async (value: string, name: string): Promise<string> => {
    if (!value.startsWith('data:')) return value;
    const response = await fetch(value);
    const blob = await response.blob();
    const form = new FormData();
    form.append('file', blob, name);
    const result = await projectApiRequest<{ id: string }>(`/api/v1/projects/${project.id}/assets`, {
      method: 'POST', headers: { Authorization: `Bearer ${currentAccessToken()}` }, body: form,
    });
    return `/api/v1/projects/${project.id}/assets/${result.id}/content`;
  };
  const uploaded = new Map<string, string>();
  for (const item of pending) {
    const url = uploaded.get(item.value) || await upload(item.value, item.name);
    uploaded.set(item.value, url);
    canonicalAssetUrls.set(item.value, url);
    item.target(url);
  }
  await projectApiAdapter.saveProject!(stored);
  return stored;
}

export function hasPersistentWorkspaceSession(): boolean {
  return Boolean(businessApiConfig.enabled && currentAccessToken());
}

export async function createPersistentGenerationTask(projectId: string, input: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  if (!hasPersistentWorkspaceSession()) return null;
  return projectApiRequest<Record<string, unknown>>(`/api/v1/projects/${projectId}/renders`, { method: 'POST', body: JSON.stringify(input) });
}

export async function getPersistentGenerationTask(taskId: string): Promise<Record<string, unknown>> {
  return projectApiRequest<Record<string, unknown>>(`/api/v1/tasks/${encodeURIComponent(taskId)}`);
}

export async function startPersistentGenerationTask(taskId: string): Promise<void> {
  if (hasPersistentWorkspaceSession()) await projectApiRequest(`/api/v1/tasks/${taskId}/start`, { method: 'POST', body: '{}' });
}

export async function updatePersistentGenerationTask(taskId: string, input: { stage: string; progress: number; message: string; completedRooms: number; totalRooms: number; partialResult?: unknown }): Promise<void> {
  if (hasPersistentWorkspaceSession()) await projectApiRequest(`/api/v1/tasks/${taskId}/progress`, { method: 'POST', body: JSON.stringify(input) });
}

export async function finishPersistentGenerationTask(taskId: string, result: unknown, snapshot: unknown): Promise<void> {
  if (hasPersistentWorkspaceSession()) await projectApiRequest(`/api/v1/tasks/${taskId}/finish`, { method: 'POST', body: JSON.stringify({ result, snapshot }) });
}

export async function failPersistentGenerationTask(taskId: string, error: string, partialResult?: unknown, snapshot?: unknown): Promise<void> {
  if (hasPersistentWorkspaceSession()) await projectApiRequest(`/api/v1/tasks/${taskId}/failure`, { method: 'POST', body: JSON.stringify({ error, retryable: false, partialResult, snapshot }) });
}

/** A task as the backend reports it; used by the project list to show live progress. */
export interface RemoteGenerationTask {
  id: string;
  projectId: string;
  status: string;
  stage?: string;
  progress?: number;
  progressMessage?: string;
  completedRooms?: number;
  totalRooms?: number;
  error?: string;
  startedAt?: string;
  completedAt?: string;
  heartbeatAt?: string;
}

function normalizeRemoteTask(value: unknown): RemoteGenerationTask {
  const task = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const numberOrUndefined = (input: unknown) => typeof input === 'number' && Number.isFinite(input) ? input : undefined;
  const stringOrUndefined = (input: unknown) => typeof input === 'string' && input ? input : undefined;
  return {
    id: String(task.id ?? ''),
    projectId: String(task.projectId ?? ''),
    status: String(task.status ?? '').toUpperCase(),
    stage: stringOrUndefined(task.stage),
    progress: numberOrUndefined(task.progress),
    progressMessage: stringOrUndefined(task.progressMessage),
    completedRooms: numberOrUndefined(task.completedRooms),
    totalRooms: numberOrUndefined(task.totalRooms),
    error: stringOrUndefined(task.error),
    startedAt: stringOrUndefined(task.startedAt),
    completedAt: stringOrUndefined(task.completedAt),
    heartbeatAt: stringOrUndefined(task.heartbeatAt),
  };
}

/** Tasks that are still queued or running for the signed-in account. */
export async function listActiveGenerationTasks(): Promise<RemoteGenerationTask[]> {
  if (!hasPersistentWorkspaceSession()) return [];
  const tasks = await projectApiRequest<unknown[]>('/api/v1/tasks/active');
  return Array.isArray(tasks) ? tasks.map(normalizeRemoteTask) : [];
}

/** Every task the backend recorded for one project, newest first. */
export async function listProjectGenerationTasks(projectId: string): Promise<RemoteGenerationTask[]> {
  if (!hasPersistentWorkspaceSession()) return [];
  const tasks = await projectApiRequest<unknown[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/tasks`);
  return Array.isArray(tasks) ? tasks.map(normalizeRemoteTask) : [];
}

export function workspaceAssetUrl(url: string): string {
  if (!url.startsWith('/api/v1/projects/') || !currentAccessToken()) return url;
  return `${authApiBaseUrl}${url}`;
}
