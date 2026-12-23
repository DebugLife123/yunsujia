import type { StructureReview } from '../features/designQuality/structureReview';
import type { DesignStyle } from '../stores/appStore';
import { gatewayIdentityHeaders } from './credits';
import { reportMark } from './reportTiming';
export type DesignMode = 'photo' | 'floorplan';
export type PhotoGeneration = { type: 'photo'; imageUrl: string; analysis: string };
export type RoomGeneration = { name: string; description: string; imageUrl: string; review?: StructureReview };
export type IdentifiedRoom = {
  id?: string;
  name: string;
  description: string;
  suggestedName?: string;
  confidence?: number | null;
  status?: 'confirmed' | 'identified' | 'unknown';
  evidence?: { type: string; detail: string }[];
  adjacentTo?: string[];
  bounds?: { x: number; y: number; width: number; height: number } | null;
};
export type FloorPlanAnalysis = { analysis: string; rooms: IdentifiedRoom[] };
export type FloorPlanGeneration = { type: 'floorplan'; cover: string; coverReview?: StructureReview; identifiedRooms?: IdentifiedRoom[]; selectedRooms?: string[]; analysis: string; rooms: RoomGeneration[] };
export type GenerationResult = PhotoGeneration | FloorPlanGeneration;
export type PlanSource = 'cad' | 'floorplan';
export type PlanImageMeta = { sourceWidth: number; sourceHeight: number; sentWidth: number; sentHeight: number; sourceBytes: number };
export type GenerationJob = {
  updatedAt?: string;
  id: string;
  requestId: string;
  status: 'queued' | 'running' | 'completed' | 'partial' | 'failed';
  stage: string;
  message: string;
  completedRooms: number;
  totalRooms: number;
  coverReady?: boolean;
  completedRoomNames?: string[];
  cover?: string;
  coverReview?: StructureReview;
  identifiedRooms?: IdentifiedRoom[];
  selectedRooms?: string[];
  analysis?: string;
  rooms?: RoomGeneration[];
  failedRooms?: string[];
  error?: string;
};
const supportedImageMimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

export async function toSupportedImageDataUrl(image: string): Promise<string> {
  if (/^data:image\/(png|jpeg|webp);base64,/i.test(image)) return image;

  let blob: Blob;
  try {
    const response = await fetch(image);
    if (!response.ok) throw new Error(`图片读取失败（${response.status}）`);
    blob = await response.blob();
  } catch {
    throw new Error('原图无法读取，请重新打开方案后重试。');
  }

  const mimeType = blob.type.toLowerCase().split(';')[0];
  if (!supportedImageMimeTypes.has(mimeType)) {
    throw new Error('原图格式不支持，请使用 PNG、JPG 或 WEBP 图片。');
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!/^data:image\/(png|jpeg|webp);base64,/i.test(result)) {
        reject(new Error('原图转换失败，请重新打开方案后重试。'));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error('原图转换失败，请重新打开方案后重试。'));
    reader.readAsDataURL(blob);
  });
}

export async function editRoomImage(input: { image: string; mask?: string; editMode?: 'local' | 'advice'; instruction: string; roomName: string; style: string; floorPlan?: string; overview?: string; room?: IdentifiedRoom; roomCrop?: string }): Promise<{ imageUrl: string; model: string; review?: StructureReview }> {
  const [image, floorPlan, overview, roomCrop] = await Promise.all([
    toSupportedImageDataUrl(input.image),
    input.floorPlan ? toSupportedImageDataUrl(input.floorPlan) : undefined,
    input.overview ? toSupportedImageDataUrl(input.overview) : undefined,
    input.roomCrop ? toSupportedImageDataUrl(input.roomCrop) : undefined,
  ]);
  const response = await fetch('/api/ai/edit-room-image', { method: 'POST', headers: { 'Content-Type': 'application/json', ...gatewayIdentityHeaders() }, body: JSON.stringify({ ...input, image, floorPlan, overview, roomCrop }) });
  const payload = await response.json() as { imageUrl?: string; model?: string; review?: StructureReview; error?: string };
  if (!response.ok || !payload.imageUrl) throw new Error(payload.error || '图片修改失败，请稍后重试。');
  return { imageUrl: payload.imageUrl, model: payload.model || 'configured-image-model', review: payload.review };
}
export async function analyzeFloorPlan(floorPlan: string, source: PlanSource = 'floorplan', imageMeta?: PlanImageMeta): Promise<FloorPlanAnalysis> {
  const response = await fetch('/api/ai/analyze-floorplan', { method: 'POST', headers: { 'Content-Type': 'application/json', ...gatewayIdentityHeaders() }, body: JSON.stringify({ floorPlan, source, imageMeta }) });
  const payload = await response.json() as FloorPlanAnalysis & { error?: string; requestId?: string };
  if (!response.ok) throw new Error([payload.error || '户型识别失败，请检查接口配置。', payload.requestId ? `请求编号：${payload.requestId}` : ''].filter(Boolean).join(' '));
  return payload;
}
/** Included report preparation: the gateway automatically edits/reviews the original plan. */
export async function annotateFloorPlan(floorPlan: string, rooms: IdentifiedRoom[]): Promise<string> {
  const image = await toSupportedImageDataUrl(floorPlan);
  const response = await fetch('/api/ai/annotate-floorplan', { method: 'POST', headers: { 'Content-Type': 'application/json', ...gatewayIdentityHeaders() }, body: JSON.stringify({ floorPlan: image, rooms }) });
  const payload = await response.json() as { imageUrl?: string; error?: string };
  if (!response.ok || !payload.imageUrl) throw new Error(payload.error || '平面解析暂未完成，效果图已保留。');
  return toSupportedImageDataUrl(payload.imageUrl);
}
export async function generatePublicAnalysis(source: string, roomName: string, style: string): Promise<string> {
  const image = await toSupportedImageDataUrl(source);
  const response = await fetch('/api/ai/public-space-analysis', { method: 'POST', headers: { 'Content-Type': 'application/json', ...gatewayIdentityHeaders() }, body: JSON.stringify({ image, roomName, style }) });
  const payload = await response.json() as { imageUrl?: string; error?: string };
  if (!response.ok || !payload.imageUrl) throw new Error(payload.error || '公共区爆炸分析暂未完成。');
  return toSupportedImageDataUrl(payload.imageUrl);
}
type ReconnectWait = () => Promise<void>;
class JobUnavailable extends Error {}

export async function generateDesign(input: { mode: DesignMode; style: DesignStyle; prompt: string; templateId?: string; styleReferenceImage?: string; referenceAssetId?: string; photo?: string; photos?: string[]; floorPlan?: string; imageMeta?: PlanImageMeta; source?: PlanSource; analysis?: string; rooms?: IdentifiedRoom[]; selectedRooms?: string[]; roomReferenceImages?: { name: string; image: string }[]; taskId?: string }, onProgress?: (job: GenerationJob) => void, waitForReconnect?: ReconnectWait): Promise<GenerationResult & { warning?: string; jobId?: string }> {
  const response = await fetch('/api/ai/generate', { method: 'POST', headers: { 'Content-Type': 'application/json', ...gatewayIdentityHeaders() }, body: JSON.stringify(input) });
  const payload = await response.json() as GenerationResult & { error?: string; jobId?: string };
  if (!response.ok) throw new Error(payload.error || 'AI 生成失败，请检查接口配置。');
  if (!payload.jobId) return payload;
  return pollGenerationJob(payload.jobId, input.analysis || '', onProgress, [], '', waitForReconnect);
}

export async function retryGenerationRooms(jobId: string, previous: FloorPlanGeneration, onProgress?: (job: GenerationJob) => void, waitForReconnect?: ReconnectWait) {
  const response = await fetch(`/api/ai/generation-jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST', headers: gatewayIdentityHeaders() });
  const payload = await response.json() as { error?: string };
  if (!response.ok) throw new Error(payload.error || '空间重试暂不可用。');
  return pollGenerationJob(jobId, previous.analysis, onProgress, previous.rooms, previous.cover, waitForReconnect, previous);
}

export async function resumeGenerationJob(jobId: string, previous: Partial<FloorPlanGeneration> = {}, onProgress?: (job: GenerationJob) => void, waitForReconnect?: ReconnectWait) {
  return pollGenerationJob(jobId, previous.analysis || '', onProgress, previous.rooms || [], previous.cover || '', waitForReconnect, previous);
}

async function pollGenerationJob(jobId: string, initialAnalysis: string, onProgress?: (job: GenerationJob) => void, previousRooms: RoomGeneration[] = [], previousCover = '', waitForReconnect?: ReconnectWait, previous: Partial<FloorPlanGeneration> = {}): Promise<FloorPlanGeneration & { warning?: string; jobId: string }> {
  let reconnectNow = false;
  let consecutiveErrors = 0;
  let notFoundSince: number | null = null;
  let receivedRooms = previousRooms.length;
  let includeCover = !previousCover;
  let cover = previousCover;
  let coverReview = previous.coverReview;
  let identifiedRooms = previous.identifiedRooms;
  let selectedRooms = previous.selectedRooms;
  let analysis = initialAnalysis;
  const rooms: RoomGeneration[] = [...previousRooms];
  // Long-running jobs finish on gateway status, not a client-side elapsed-time limit.
  while (true) {
    if (!reconnectNow) await new Promise((resolve) => window.setTimeout(resolve, 2000));
    reconnectNow = false;
    let job: GenerationJob;
    try {
      const query = new URLSearchParams({ summary: '1', afterRooms: String(receivedRooms), includeCover: includeCover ? '1' : '0' });
      const statusResponse = await fetch(`/api/ai/generation-jobs/${encodeURIComponent(jobId)}?${query}`, { cache: 'no-store', headers: gatewayIdentityHeaders() });
      if (statusResponse.status === 404) {
        notFoundSince ??= Date.now();
        // Twenty seconds is enough for a fresh job to register; longer waits only make a
        // dead job (expired, or gateway restarted) look like a frozen page.
        if (Date.now() - notFoundSince < 20_000) continue;
        throw new JobUnavailable('生成任务已过期或服务已重启，本次进度无法继续，请重新发起生成。');
      }
      if (statusResponse.status === 401 || statusResponse.status === 403) throw new JobUnavailable('当前登录状态无法读取任务，请重新登录后从我的项目打开。');
      if (!statusResponse.ok) throw new Error('暂时无法获取生成进度。');
      notFoundSince = null;
      job = await statusResponse.json() as GenerationJob;
      consecutiveErrors = 0;
    } catch (error) {
      if (error instanceof JobUnavailable) throw error;
      if (++consecutiveErrors < 4) continue;
      if (!waitForReconnect) throw error;
      // Keep the cursor, partial images and original job id while the network recovers.
      await waitForReconnect();
      reconnectNow = true;
      continue;
    }
    if (job.cover) { cover = job.cover; includeCover = false; }
    if (job.coverReview) coverReview = job.coverReview;
    if (job.identifiedRooms) identifiedRooms = job.identifiedRooms;
    if (job.selectedRooms) selectedRooms = job.selectedRooms;
    if (job.analysis) analysis = job.analysis;
    if (job.rooms?.length) { rooms.push(...job.rooms); receivedRooms += job.rooms.length; }
    onProgress?.({ ...job, cover: cover || undefined, coverReview, identifiedRooms, selectedRooms, analysis, rooms: [...rooms] });
    if (job.status === 'completed' || job.status === 'partial' || job.status === 'failed') {
      if (cover && (job.status !== 'completed' || (rooms.length >= job.totalRooms && rooms.every(r => r.imageUrl)))) {
        if (job.updatedAt) reportMark(jobId, 'gateway-finished', Date.parse(job.updatedAt));
        reportMark(jobId, 'result-received');
        return { type: 'floorplan', cover, coverReview, identifiedRooms, selectedRooms, analysis, rooms, jobId, warning: job.error ? `${job.error}（请求编号：${job.requestId}）` : undefined };
      }
      throw new Error(`${job.error || '生成失败，请稍后重试。'}（任务编号：${job.requestId}）`);
    }
  }
}
