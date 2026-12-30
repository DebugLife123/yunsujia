import { hostedCanvasGateway } from './hostedCanvas.ts';
import { designerPlanApi, readPrompt, sheetFrom } from './designerPlan.ts';
import { describeReviewReferences } from '../src/features/designQuality/reviewReferences.ts';
import { roomReferences } from './roomReferences.ts';
import { planRoutes } from '../src/features/conceptReport/planAnalysis.ts';
import { createHash } from 'node:crypto';
import { defaultRenderRooms } from '../src/features/conceptReport/scope.ts';
import { normalizeReview, unknownReview, isReviewAccepted, type StructureReview } from '../src/features/designQuality/structureReview.ts';
import { generateReviewedImage } from './qualityLoop.ts';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { catalogDirection } from '../src/features/styleLibrary/catalogDirections.ts';
import { getWholeHomeStyle, wholeHomePrompt } from '../src/features/styleLibrary/wholeHomeStyles.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { CREDIT_COSTS, databaseCredits } from './databaseCredits.ts';
import { fetchAiUpstream } from './aiTransport.ts';

function insufficient(res: ServerResponse, result: { required: number; balance: number }) {
  return sendJson(res, 402, { error: `积分不足：本次需要 ${result.required} 积分，当前余额 ${result.balance}。请联系管理员核对余额。`, code: 'INSUFFICIENT_CREDITS', required: result.required, balance: result.balance });
}

export type GatewayConfig = { baseUrl: string; apiKey: string; imageApiKey?: string; visionModel: string; imageModel: string; analysisTimeoutMs?: number; visionFallbackModels?: string[]; analysisTotalTimeoutMs?: number; reviewTimeoutMs?: number; imageTimeoutMs?: number };
type RoomBounds = { x: number; y: number; width: number; height: number };
type RoomEvidence = { type: string; detail: string };
type IdentifiedRoom = { id?: string; name: string; description: string; suggestedName?: string; confidence?: number | null; status?: 'confirmed' | 'identified' | 'unknown'; evidence?: RoomEvidence[]; adjacentTo?: string[]; bounds?: RoomBounds | null };
type PlanImageMeta = { sourceWidth: number; sourceHeight: number; sentWidth: number; sentHeight: number; sourceBytes: number };
type GenerateRequest = { mode: 'photo' | 'floorplan'; style: string; prompt?: string; photo?: string; floorPlan?: string; imageMeta?: PlanImageMeta; photos?: string[]; source?: 'cad' | 'floorplan'; analysis?: string; rooms?: IdentifiedRoom[]; selectedRooms?: string[]; roomReferenceImages?: { name: string; image: string }[]; taskId?: string; templateId?: string; styleReferenceImage?: string; referenceAssetId?: string };
type AnalyzeRequest = { floorPlan?: string; imageMeta?: PlanImageMeta; source?: 'cad' | 'floorplan' };
type RoomImageEditRequest = { editMode?: 'local' | 'advice'; image?: string; mask?: string; instruction?: string; roomName?: string; style?: string; floorPlan?: string; overview?: string; room?: IdentifiedRoom; roomCrop?: string };
type ImageResult = { imageUrl: string };
type AiCallContext = { requestId?: string; operation?: string; stage?: string; model?: string; inputImageBytes?: number; maxAttempts?: number };
type GenerationJob = {
  id: string;
  requestId: string;
  status: 'queued' | 'running' | 'completed' | 'partial' | 'failed';
  stage: string;
  message: string;
  completedRooms: number;
  totalRooms: number;
  analysis?: string;
  cover?: string;
  coverReview?: StructureReview;
  identifiedRooms?: IdentifiedRoom[];
  selectedRooms?: string[];
  rooms: (IdentifiedRoom & { imageUrl: string; review?: StructureReview })[];
  failedRooms?: string[];
  error?: string;
  updatedAt: string;
};

export function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export async function readBody<T = GenerateRequest>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
}

function baseUrl(value: string) { return value.replace(/\/+$/, '').replace(/\/v1$/, ''); }
const DEFAULT_ANALYSIS_TIMEOUT_MS = 120_000;
const DEFAULT_REVIEW_TIMEOUT_MS = 90_000;
const DEFAULT_IMAGE_TIMEOUT_MS = 180_000;
function imageByteLength(image: string) {
  const comma = image.indexOf(',');
  return comma >= 0 ? Math.floor((image.length - comma - 1) * 0.75) : 0;
}
function safeImageMeta(meta?: PlanImageMeta) {
  if (!meta) return undefined;
  return Object.fromEntries((['sourceWidth', 'sourceHeight', 'sentWidth', 'sentHeight', 'sourceBytes'] as const).map((key) => [key, Number.isFinite(meta[key]) && meta[key] >= 0 ? Math.floor(meta[key]) : 0]));
}
function logAiEvent(event: Record<string, unknown>) {
  console.info(JSON.stringify({ timestamp: new Date().toISOString(), component: 'ai-gateway', ...event }));
}
function networkErrorCode(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
function imageBlob(dataUrl: string) {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error('上传图片格式无效，请重新选择图片。');
  return new Blob([Buffer.from(match[2], 'base64')], { type: match[1] });
}
export function textFrom(payload: any): string {
  const content = payload?.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.map((item) => item?.text ?? '').join('') : typeof content === 'string' ? content : '';
}
export function imageFrom(payload: any): string | null {
  const item = payload?.data?.[0];
  if (typeof item?.b64_json === 'string' && item.b64_json.length > 0) {
    const mime = item.b64_json.startsWith('/9j/')
      ? 'image/jpeg'
      : item.b64_json.startsWith('iVBORw0KGgo')
        ? 'image/png'
        : item.b64_json.startsWith('UklGR')
          ? 'image/webp'
          : 'image/png';
    return `data:${mime};base64,${item.b64_json}`;
  }
  if (typeof item?.url === 'string') return item.url;
  return typeof payload?.image_url === 'string' ? payload.image_url : null;
}

// Never expose upstream HTML, credentials, or provider internals to the browser.
export function upstreamErrorMessage(status: number): string {
  if ([408, 504, 524].includes(status)) return `模型服务响应超时（${status}），本次识别未完成，请稍后重试。`;
  if ([401, 403].includes(status)) return '模型服务鉴权失败，请联系管理员检查服务端密钥或模型权限。';
  if (status === 429) return '模型服务当前繁忙，请稍后重试。';
  return `模型服务暂时不可用（${status}），请稍后重试。`;
}

export class UpstreamError extends Error {
  status: number;
  constructor(status: number) {
    super(upstreamErrorMessage(status));
    this.name = 'UpstreamError';
    this.status = status;
  }
}

export class AiConnectionError extends Error {}
export class AiDeadlineError extends Error {}
export class InvalidAnalysisError extends Error {}

export async function callApi(config: GatewayConfig, path: string, init: RequestInit, context: AiCallContext = {}) {
  const isImageRequest = path.startsWith('/images/');
  const timeoutMs = isImageRequest
    ? config.imageTimeoutMs || DEFAULT_IMAGE_TIMEOUT_MS
    : context.stage === 'room-review'
      ? config.reviewTimeoutMs || DEFAULT_REVIEW_TIMEOUT_MS
      : config.analysisTimeoutMs || DEFAULT_ANALYSIS_TIMEOUT_MS;
  const startedAt = Date.now();
  const requestId = context.requestId || crypto.randomUUID();
  const inputImageBytes = context.inputImageBytes ?? (typeof init.body === 'string' ? [...init.body.matchAll(/data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=]+)/gi)].reduce((sum, match) => sum + Math.floor(match[1].length * 0.75), 0) : undefined);
  const maxAttempts = context.maxAttempts ?? 2;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const attemptStartedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let status: number | undefined;
    let upstreamRequestId: string | undefined;
    let responseReceived = false;
    try {
      const apiKey = isImageRequest ? config.imageApiKey || config.apiKey : config.apiKey;
      const response = await fetchAiUpstream(`${baseUrl(config.baseUrl)}/v1${path}`, {
        ...init,
        signal: controller.signal,
        headers: { Authorization: `Bearer ${apiKey}`, ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...init.headers },
      });
      responseReceived = true;
      status = response.status;
      upstreamRequestId = response.headers.get('x-request-id') || response.headers.get('request-id') || undefined;
      if (!response.ok) {
        await response.body?.cancel();
        throw new UpstreamError(response.status);
      }
      const raw = await response.text();
      let payload: any;
      try { payload = raw ? JSON.parse(raw) : {}; } catch { payload = { raw }; }
      logAiEvent({ event: 'upstream_request', requestId, operation: context.operation || 'unspecified', stage: context.stage || path, path, model: context.model, inputImageBytes, attempt, status, upstreamRequestId, attemptDurationMs: Date.now() - attemptStartedAt, durationMs: Date.now() - startedAt, outcome: 'success' });
      return payload;
    } catch (error) {
      lastError = error;
      const retryableStatus = !isImageRequest && error instanceof UpstreamError && [408, 429, 502, 503, 504, 524].includes(error.status);
      const retryableNetwork = !responseReceived && !(error instanceof UpstreamError) && !(error instanceof Error && error.name === 'AbortError');
      if (attempt < maxAttempts && (retryableStatus || retryableNetwork)) {
        logAiEvent({ event: 'upstream_retry', requestId, operation: context.operation || 'unspecified', stage: context.stage || path, path, model: context.model, inputImageBytes, attempt, status, upstreamRequestId, networkErrorCode: retryableNetwork ? networkErrorCode(error) : undefined, attemptDurationMs: Date.now() - attemptStartedAt, durationMs: Date.now() - startedAt, reason: retryableStatus ? `http_${error instanceof UpstreamError ? error.status : 'error'}` : 'network_error' });
        await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
        continue;
      }
      logAiEvent({ event: 'upstream_request', requestId, operation: context.operation || 'unspecified', stage: context.stage || path, path, model: context.model, inputImageBytes, attempt, status, upstreamRequestId, networkErrorCode: !responseReceived ? networkErrorCode(error) : undefined, attemptDurationMs: Date.now() - attemptStartedAt, durationMs: Date.now() - startedAt, outcome: error instanceof Error && error.name === 'AbortError' ? 'local_timeout' : 'failure' });
      if (error instanceof Error && error.name === 'AbortError') throw new AiDeadlineError(`${context.stage === 'room-review' ? '效果图复核' : isImageRequest ? '图片生成' : 'AI 分析'}请求超过 ${timeoutMs / 1000} 秒，本次步骤未完成。`);
      if (error instanceof UpstreamError) throw error;
      throw Object.assign(new AiConnectionError(`上游接口连接失败：${error instanceof Error ? error.message : '未知网络错误'}`), { code: networkErrorCode(error) });
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError;
}

export async function analyze(config: GatewayConfig, image: string, mode: 'photo' | 'floorplan' | 'cad', context: AiCallContext = {}) {
  const instruction = '分析这张现场毛坯空间照片。用简洁中文描述空间类型、现有结构、采光、主要墙面地面和不可移动元素，供室内效果图生成使用。不要虚构看不见的结构。';
  const prompt = mode === 'photo' ? instruction : `${mode === 'cad' ? '分析这张 CAD 导出的住宅平面图' : '分析这张住宅户型图'}。识别图中全部文字标注的房间/区域，以及明显独立围合但未标注的房间；玄关、过道、阳台等标注区域即使开放连接也必须列出，不得遗漏或虚构。忽略图框，不猜测尺寸。只输出严格 JSON：{"rooms":[{"id":"r1","name":"原图标注名称或待确认房间（方位/特征）","description":"简短可见结构描述","confidence":0.0,"status":"confirmed|identified|unknown","evidence":[{"type":"label|fixture|adjacency|geometry","detail":"图上看到的依据"}],"adjacentTo":["r2"],"bounds":{"x":0.1,"y":0.2,"width":0.3,"height":0.4}}],"uncertainties":[]}。卧室主次只按原图标注或明确套卫/衣帽间关系确认；否则使用待确认名称并将候选写入 suggestedName。卫生间须有洁具或文字证据。bounds 必须按原图可见墙体/开放区域定位，返回相对于整张输入图片的归一化包围框 {x,y,width,height}，宽高必须大于0且不越界。图上定位不是推测实际尺寸；允许像素级近似，禁止套用示例坐标。只有确实不可定位才返回 null 并在 uncertainties 写明原因。adjacentTo 使用通过门洞或开放通道直接连通的房间 id，墙两侧相邻但不连通不算。最多20个空间，不要 Markdown。`;
  const stage = mode === 'photo' ? 'photo-analysis' : mode === 'cad' ? 'cad-plan-analysis' : 'floorplan-analysis';
  return routeVisionAnalysis(config, image, prompt, stage, context, (text) => {
    if (!text.trim() || (mode !== 'photo' && !hasRecognizedRooms(text))) {
      throw new InvalidAnalysisError('模型未返回有效的空间识别结果，本次识别未完成。');
    }
    return text;
  });
}

export function readDesignerSheet(config: GatewayConfig, image: string) {
  return routeVisionAnalysis(config, image, readPrompt, 'designer-analysis', { operation: 'designer-plan' }, (text) => {
    try { return sheetFrom(text); }
    catch (error) { throw new InvalidAnalysisError('未获得有效的设计师图纸识读结果。', { cause: error }); }
  });
}

async function routeVisionAnalysis<T>(config: GatewayConfig, image: string, prompt: string, stage: string, context: AiCallContext, parseResult: (text: string) => T): Promise<T> {
  const requestId = context.requestId || crypto.randomUUID();
  const models = [...new Set([config.visionModel, ...(config.visionFallbackModels || [])].map(m => m.trim()).filter(Boolean))].slice(0, 3);
  const startedAt = Date.now();
  const perModelTimeout = config.analysisTimeoutMs || DEFAULT_ANALYSIS_TIMEOUT_MS;
  const totalTimeout = config.analysisTotalTimeoutMs || 300_000;
  let lastError: unknown;
  for (let index = 0; index < models.length; index += 1) {
    const remaining = totalTimeout - (Date.now() - startedAt);
    if (remaining <= 0) throw new AiDeadlineError(`AI 分析总耗时超过 ${totalTimeout / 1000} 秒，本次步骤未完成。`);
    const model = models[index];
    try {
      const payload = await callApi({ ...config, analysisTimeoutMs: Math.min(perModelTimeout, remaining) }, '/chat/completions', {
        method: 'POST', body: JSON.stringify({ model, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: image, detail: 'high' } }] }] }),
      }, { ...context, requestId, operation: context.operation || 'analysis', stage, model, inputImageBytes: imageByteLength(image), maxAttempts: 1 });
      const result = parseResult(textFrom(payload));
      logAiEvent({ event: 'vision_route_success', requestId, stage, model, candidate: index + 1, durationMs: Date.now() - startedAt });
      return result;
    } catch (error) {
      lastError = error;
      const retryable = error instanceof AiConnectionError || error instanceof AiDeadlineError || error instanceof InvalidAnalysisError
        || (error instanceof UpstreamError && [403, 404, 408, 429, 500, 502, 503, 504, 524].includes(error.status));
      if (!retryable || index === models.length - 1) throw error;
      logAiEvent({ event: 'vision_route_fallback', requestId, stage, model, nextModel: models[index + 1], reason: error instanceof UpstreamError ? `http_${error.status}` : error instanceof AiDeadlineError ? 'timeout' : error instanceof InvalidAnalysisError ? 'invalid_result' : 'connection_failure', durationMs: Date.now() - startedAt });
    }
  }
  throw lastError;
}

function hasRecognizedRooms(text: string): boolean {
  try {
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed.rooms) && parsed.rooms.length > 0 && parsed.rooms.length <= 20
      && parsed.rooms.every((room: unknown) => room && typeof room === 'object' && typeof (room as { name?: unknown }).name === 'string' && (room as { name: string }).name.trim());
  } catch { return false; }

}

// 灵感广场发布门禁：判断图片是否为家居实景或户型图，拦截无关内容。
export type ShowcaseReview = { category: 'interior' | 'floorplan' | 'other'; reason: string };

const SHOWCASE_REVIEW_PROMPT = '你是家装平台的内容审核员。判断这张图片是否适合作为「装修方案分享」发布。只输出严格 JSON，不要 Markdown：{"category":"interior|floorplan|other","reason":"一句话中文理由"}。category 定义：interior=家居室内实景照片或装修效果图（能看到房间、家具、软装、门窗等室内环境）；floorplan=住宅户型图、CAD 平面图、手绘户型草图；other=人物、动漫、游戏、风景、动物、物品特写、软件截图、海报等与住宅装修无关的内容。以人物为主体或人物占画面显著位置的图片一律判 other。';

export async function classifyShowcaseImage(config: GatewayConfig, image: string, context: AiCallContext = {}): Promise<ShowcaseReview> {
  const payload = await callApi(config, '/chat/completions', { method: 'POST', body: JSON.stringify({ model: config.visionModel, temperature: 0, messages: [{ role: 'user', content: [{ type: 'text', text: SHOWCASE_REVIEW_PROMPT }, { type: 'image_url', image_url: { url: image, detail: 'low' } }] }] }) }, { ...context, operation: 'showcase-review', stage: 'showcase-review', model: config.visionModel, inputImageBytes: imageByteLength(image) });
  let parsed: any;
  try { parsed = JSON.parse(textFrom(payload).replace(/^```json\s*/i, '').replace(/```$/i, '').trim()); } catch { throw new Error('审查结果解析失败，请重试。'); }
  const category = String(parsed?.category || '');
  if (category !== 'interior' && category !== 'floorplan' && category !== 'other') throw new Error('审查结果异常，请重试。');
  return { category, reason: String(parsed?.reason || '').slice(0, 120) || '未提供理由' };
}

type RoomCategory = '卧室' | '卫生间' | '厨房' | '餐厅' | '客厅' | '阳台' | '玄关' | '过道' | '功能区';

const ROOM_CATEGORY_RULES: Array<{ category: RoomCategory; pattern: RegExp }> = [
  { category: '卫生间', pattern: /卫生间|洗手间|厕所|主卫|次卫|洁具|马桶|坐便|洗手盆|淋浴|地漏|排水/ },
  { category: '厨房', pattern: /厨房|灶具|灶台|操作台|水槽|橱柜/ },
  { category: '餐厅', pattern: /餐厅|餐桌|餐椅/ },
  { category: '客厅', pattern: /客厅|起居|沙发|电视|茶几/ },
  { category: '阳台', pattern: /阳台|露台|外接空间|临外墙/ },
  { category: '玄关', pattern: /玄关|入户/ },
  { category: '过道', pattern: /过道|走廊|通道/ },
  { category: '卧室', pattern: /卧室|床具|床头|床|衣柜/ },
];

function inferRoomCategory(candidate: string, description: string, evidence: RoomEvidence[]): RoomCategory {
  const named = ROOM_CATEGORY_RULES.find(rule => rule.pattern.test(candidate));
  if (named) return named.category;
  const source = [description, ...evidence.map((item) => item.detail)].join(' ');
  return ROOM_CATEGORY_RULES.find((rule) => rule.pattern.test(source))?.category || '功能区';
}

export function normalizedRoomBounds(raw: unknown): RoomBounds | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const number = (v: unknown) => typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  const b = { x: number(value.x), y: number(value.y), width: number(value.width), height: number(value.height) };
  return Object.values(b).every(Number.isFinite) && b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0 && b.x + b.width <= 1.001 && b.y + b.height <= 1.001 ? b : null;
}

export function roomsFrom(text: string): IdentifiedRoom[] {
  let parsed: any;
  try {
    parsed = JSON.parse(text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
  } catch { /* Fall through to an explicit model-output error. */ }
  if (Array.isArray(parsed?.rooms) && parsed.rooms.length > 0) {
    const categoryCounts = new Map<RoomCategory, number>();
    const usedNames = new Set<string>();
    const rooms: IdentifiedRoom[] = parsed.rooms.slice(0, 20).map((room: any, index: number) => {
      const candidate = String(room?.name || '').trim();
      const evidence: RoomEvidence[] = Array.isArray(room?.evidence) ? room.evidence.slice(0, 12).map((item: any) => ({ type: String(item?.type || 'geometry'), detail: String(item?.detail || '').trim() })).filter((item: RoomEvidence) => item.detail) : [];
      const labelEvidence = evidence.some((item) => item.type === 'label');
      const suiteEvidence = evidence.some((item) => item.type === 'adjacency' && /(套卫|主卫|衣帽间|套间)/.test(item.detail));
      const unsupportedBedroomRank = /^(主卧|次卧|主人房|主卧室|次卧室)$/.test(candidate) && !labelEvidence && !suiteEvidence;
      const unsupportedBathroom = /^(卫生间|主卫|次卫|公卫)$/.test(candidate) && !labelEvidence && !evidence.some((item) => item.type === 'fixture' && /(洁具|马桶|坐便|洗手盆|淋浴|地漏|排水)/.test(item.detail));
      const genericModelName = !candidate || /^(空间|房间|区域)\s*\d+$/.test(candidate) || /^待确认/.test(candidate);
      const uncertain = unsupportedBedroomRank || unsupportedBathroom || genericModelName;
      const bounds = normalizedRoomBounds(room?.bounds);
      const category = inferRoomCategory(candidate, String(room?.description || ''), evidence);
      let categoryIndex = (categoryCounts.get(category) || 0) + 1;
      categoryCounts.set(category, categoryIndex);
      let normalizedName = uncertain ? `${category}${categoryIndex}` : candidate;
      if (!uncertain && normalizedName === category && categoryIndex > 1) normalizedName = `${category}${categoryIndex}`;
      while (usedNames.has(normalizedName)) {
        categoryIndex += 1;
        categoryCounts.set(category, categoryIndex);
        normalizedName = `${category}${categoryIndex}`;
      }
      usedNames.add(normalizedName);
      return {
        id: String(room?.id || `room_${index + 1}`),
        name: normalizedName,
        ...(uncertain && candidate ? { suggestedName: candidate } : {}),
        description: String(room?.description || '根据户型图识别的空间'),
        confidence: Number.isFinite(room?.confidence) ? Math.max(0, Math.min(1, room.confidence)) : null,
        status: uncertain ? 'unknown' : room?.status === 'confirmed' ? 'confirmed' : 'identified',
        evidence,
        adjacentTo: Array.isArray(room?.adjacentTo) ? room.adjacentTo.slice(0, 12).map(String) : [],
        bounds,
      };
    });
    if (rooms.some((room) => !room.name)) throw new Error('户型识别没有返回可用的空间名称。请上传更清晰的图纸后重试。');
    return rooms;
  }
  throw new Error('户型识别模型未返回有效空间列表，请重试或更换清晰的户型图片。');
}

export async function generate(config: GatewayConfig, prompt: string, context: AiCallContext = {}): Promise<ImageResult> {
  const payload = await callApi(config, '/images/generations', { method: 'POST', body: JSON.stringify({ model: config.imageModel, prompt, n: 1, size: '1024x1024', response_format: 'b64_json' }) }, { ...context, model: config.imageModel });
  const imageUrl = imageFrom(payload);
  if (!imageUrl) throw new Error('生图接口没有返回图片，请检查当前生图模型配置。');
  return { imageUrl };
}
async function mapConcurrent<T, R>(items: T[], limit: number, mapper: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await mapper(items[index]);
    }
  }));
  return results;
}
async function edit(config: GatewayConfig, images: string | string[], prompt: string, context: AiCallContext = {}, styleReference?: Blob, sourceNames?: string[]): Promise<ImageResult> {
  const form = new FormData();
  const sources = Array.isArray(images) ? images : [images];
  if (!sources.length) throw new Error('图片编辑请求缺少结构参考图。');
  const inputImageBytes = sources.reduce((total, image) => total + imageByteLength(image), 0);
  form.append('model', config.imageModel); form.append('prompt', prompt); form.append('n', '1'); form.append('size', '1024x1024'); form.append('response_format', 'b64_json');
  sources.forEach((image, index) => {
    const source = imageBlob(image);
    const extension = source.type === 'image/jpeg' ? 'jpg' : source.type === 'image/webp' ? 'webp' : 'png';
    const filename = `${sourceNames?.[index] || (index === 0 ? 'floorplan' : `room-reference-${index}`)}.${extension}`;
    form.append(sources.length > 1 || styleReference ? 'image[]' : 'image', source, filename);
  });
  if (styleReference) form.append('image[]', styleReference, 'style-reference.jpg');
  const payload = await callApi(config, '/images/edits', { method: 'POST', body: form }, { ...context, model: config.imageModel, inputImageBytes });
  const imageUrl = imageFrom(payload);
  if (!imageUrl) throw new Error('图片编辑接口没有返回图片。');
  return { imageUrl };
}

export async function generatePublicSpaceAnalysis(config: GatewayConfig, image: string, roomName: string, style: string, context: AiCallContext = {}): Promise<ImageResult> {
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(image) || imageByteLength(image) > 24 * 1024 * 1024) throw new Error('公共区分析需要有效的空间效果图（不超过24MB）。');
  const prompt = `分析输入的住宅公共区效果图，生成一份住宅空间家居搭配分析图，以3D立体轴测角度的爆炸图展示，清晰标注每件家具的名称，同时给出配色参考。每个材质的纹理缩略图排列在右侧，各部分均配有清晰中英文标注，注明结构名称与功能说明，整体布局兼具专业性与视觉逻辑性，呈现清晰、整洁且具有科技感的解析示意图。纯白色背景。语言硬性要求：所有标题、家具名、材质名和功能说明仅使用简体中文与英文双语，简体中文在上、英文在下；禁止俄文、西里尔字母及其他语言，不要把中文翻译成俄文。标题使用“公共区空间爆炸分析 / Living Space Exploded Analysis”，固定标签使用“沙发 / Sofa”“茶几 / Coffee Table”“电视柜 / TV Cabinet”“吊顶 / Ceiling”“材质参考 / Material Reference”“配色参考 / Color Palette”。输出前逐项检查所有中文标签确实为简体汉字。空间：${roomName}；风格：${style}。必须以输入效果图为唯一设计依据，保留其家具种类、数量、形态、相对位置、材质、颜色及可见墙窗关系，禁止换成其他房间或添加输入图不可见的家具。仅为分析展示适度拆开天花、墙面及家具层次，使用细引线连接标注；不可把拆解示意当作实际拆墙方案。右侧材质缩略图应来自图中可见材质，底部为配色色卡及简短搭配说明。中英文文字清晰、避免遮挡主体，所有标注和色卡完整保留在画面内。未能判断的材质用“参考”措辞，不编造品牌、型号、精确尺寸或施工参数。`;
  return edit(config, image, prompt, { ...context, operation: 'public-space-analysis', stage: 'public-space-analysis' });
}

/** The report drawing is an image edit of the uploaded plan, independent of optional room bounds. */
export async function generatePlanAnnotation(config: GatewayConfig, floorPlan: string, rooms: IdentifiedRoom[], context: AiCallContext = {}): Promise<ImageResult> {
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(floorPlan) || imageByteLength(floorPlan) > 24 * 1024 * 1024) throw new Error('平面解析需要有效的原始户型图片（不超过24MB）。');
  const labels = rooms.slice(0, 20).map(r => ({ name: r.name, description: r.description, adjacentTo: r.adjacentTo }));
  const routes = planRoutes(rooms).filter(route => route.rooms.length > 1).map(route => ({ label: route.label, path: route.text }));
  const prompt = `在提供的原始住宅户型图上直接制作“功能分区与日常动线”分析图。只做二维平面标注，禁止生成鸟瞰、透视、装修效果图或更换户型。完整保留原图墙体轮廓、门窗开口、房间布局、文字尺寸与图片比例，不新增、不删除、不移动结构。原图是定位依据，不依赖外部坐标。可见空间参考：${JSON.stringify(labels)}。公共区（客厅、餐厅、玄关、过道、阳台）填半透明浅米色#E9DCC8；卧室填浅灰绿#D5DFD2；厨房、卫生间填浅蓝灰#D1DFE0，按照真实墙内边缘填色，不使用覆盖室外或跨墙的粗略矩形。保留黑色线稿可读。绘制清晰带箭头的日常通行动线：起居棕色#956C49、归寝绿色#687C64、备餐蓝灰色#4E7A83，分别连接实际可见的公共区、卧室、厨房，沿门洞和开放通道走，不穿墙。已有连接信息支持的动线必须与汇报文字一致：${JSON.stringify(routes)}；没有连接信息时仅依据原图可见通道绘制。未出现的空间不虚构。不在图外添加标题、说明栏、图例、水印，输出完整高质量原图标注图，供汇报左侧大图使用。`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await edit(config, floorPlan, prompt, { ...context, operation: 'plan-annotation', stage: 'plan-annotation-image', maxAttempts: 1 });
      if (result.imageUrl === floorPlan) throw new Error('图像模型返回了未标注的原图。');
      // The generated annotation is used directly; no vision review or review-driven regeneration.
      return result;
    } catch (error) {
      lastError = error;
      if (error instanceof UpstreamError && [400, 401, 403].includes(error.status)) throw error;
    }
    if (attempt === 0) logAiEvent({ event: 'plan_annotation_retry', requestId: context.requestId, operation: 'plan-annotation', attempt: 2 });
  }
  throw lastError instanceof Error ? lastError : new Error('平面解析暂未完成，已保留效果图。');
}

async function editRoomImageRequest(config: GatewayConfig, request: RoomImageEditRequest, context: AiCallContext = {}) {
  const { image, mask, instruction, roomName, style } = request;
  const adviceMode = request.editMode === 'advice';
  if (request.editMode && !['local', 'advice'].includes(request.editMode)) throw new Error('改图模式无效。');
  if (adviceMode && (!request.floorPlan || !request.overview)) throw new Error('按建议改图需要原始户型图和全屋鸟瞰，请重新打开完整方案后重试。');
  if (!image || (!adviceMode && !mask) || !instruction?.trim() || !roomName?.trim()) throw new Error('局部编辑请求缺少图片、选区或修改要求。');
  if (instruction.length > 600) throw new Error('修改要求不能超过 600 个字符。');
  if (!/^data:image\/(png|jpeg|webp);base64,/.test(image)) throw new Error('原图格式不支持，请使用 PNG、JPG 或 WEBP 图片。');
  if (!adviceMode && !/^data:image\/png;base64,/.test(mask || '')) throw new Error('选区遮罩格式无效，请重新涂抹选区。');
  const imageSize = Buffer.from(image.slice(image.indexOf(',') + 1), 'base64').byteLength;
  const maskSize = !adviceMode && mask ? Buffer.from(mask.slice(mask.indexOf(',') + 1), 'base64').byteLength : 0;
  if (imageSize > 12 * 1024 * 1024 || maskSize > 8 * 1024 * 1024) throw new Error('图片或选区过大，请缩小图片后重试。');
  const form = new FormData();
  form.append('model', config.imageModel);
  const references = request.floorPlan && request.overview ? roomReferences(request.floorPlan, request.overview, request.roomCrop, false, 1) : undefined;
  const referenceBytes = references?.images.reduce((total, source) => total + imageByteLength(source), 0) ?? 0;
  if (referenceBytes > 24 * 1024 * 1024) throw new Error('结构参考图片过大，请重新打开或缩小图片后重试。');
  const referencePrompt = references ? `图片1是被编辑的空间效果图。${adviceMode ? '本次按修改建议改图，不使用选区遮罩。' : '遮罩仅作用于图片1。'}其后的图片依次是参考图：\n${references.prompt}` : '';
  const localStructureRule = request.floorPlan
    ? '选区内只有在请求明确要求且有结构参考支持时才修正布局、墙体或门窗。'
    : '选区内按用户明确要求修改，未提及的结构沿用原图。如果用户要求把门补成墙，移除被选门扇、门框与把手，沿相邻墙面延续墙色、纹理、透视及可见踢脚线，填满原门洞，补墙与相邻墙面保持同一平面、同色同亮度，墙脚高度连续。保留门前被遮挡关系中的前景陈设、枝叶及其原位轮廓。';
  const editScope = adviceMode
    ? `根据修改要求修正“${roomName.trim()}”的当前效果图，允许调整与问题相关的结构及相邻区域，不受局部选区限制。保留无关区域的设计、材质和整体风格，尽量保持镜头视角与光照。先核对参考依据；参考冲突或证据不足时，不擅自新增门窗、拆墙或打通空间。只输出当前空间修改后的效果图。`
    : `仅修改“${roomName.trim()}”中用户遮罩选中的区域。严格保持未遮罩区域、镜头视角、透视和整体光照不变；${localStructureRule}遮罩轮廓仅界定编辑范围，不要把轮廓画入结果。仅允许选区边缘必要的自然融合。`;
  form.append('prompt', `${referencePrompt}\n${editScope}用户要求：${instruction.trim()}。整体设计风格：${style || '沿用原图'}。`);
  form.append('n', '1');
  form.append('size', '1024x1024');
  form.append('response_format', 'b64_json');
  const imageField = references ? 'image[]' : 'image';
  const appendSource = (source: string, name: string) => {
    const blob = imageBlob(source);
    const extension = blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png';
    form.append(imageField, blob, `${name}.${extension}`);
  };
  appendSource(image, 'room-image');
  references?.images.forEach((source, index) => appendSource(source, references.names[index]));
  if (!adviceMode && mask) form.append('mask', imageBlob(mask), 'mask.png');
  const basePrompt = String(form.get('prompt'));
  const result = await generateReviewedImage(async correction => {
    form.set('prompt', [basePrompt, correction].filter(Boolean).join('\n'));
    const payload = await callApi(config, '/images/edits', { method: 'POST', body: form }, { ...context, operation: 'room-image-edit', stage: adviceMode ? 'advice-image-edit' : 'local-image-edit', model: config.imageModel, inputImageBytes: imageSize + referenceBytes });
    const imageUrl = imageFrom(payload);
    if (!imageUrl) throw new Error('图片编辑接口没有返回图片。');
    return { imageUrl };
  }, candidate => reviewStructureImage(config, candidate, request.floorPlan, `目标空间：${roomName}。原始识别证据：${JSON.stringify(request.room || {})}`, { ...context, operation: 'room-image-edit' }, request.roomCrop, request.overview));
  return { ...result, model: config.imageModel };
}

export async function reviewStructureImage(config: GatewayConfig, image: string, floorPlan: string | undefined, subject: string, context: AiCallContext = {}, roomCrop?: string, overview?: string): Promise<StructureReview> {
  if (!floorPlan) return unknownReview('缺少原始户型依据，需人工对照确认。');
  try {
    const payload = await callApi(config, '/chat/completions', { method: 'POST', body: JSON.stringify({
      model: config.visionModel, temperature: 0, messages: [{ role: 'user', content: [
        { type: 'text', text: `你在核验概念设计的明显结构错误，不做施工精度验收，也不评价审美。图片1是待验收效果图；图片2是原始户型结构依据。${roomCrop ? '图片3是目标房间的原图裁剪。' : ''}${overview ? `图片${roomCrop ? 4 : 3}是本任务全屋鸟瞰，与原始户型是同等重要的空间布局结构依据，必须分别核对并同时满足；重点核对该房间在鸟瞰中的墙体布局、门洞通向哪个空间、邻接是否被错误打通或合并，不得把两图之间的结构冲突当通过。发现两份依据明确冲突时判对应项fail，source填both，并提出先统一依据的建议；不得自行选择一份来宣布另一份正确。鸟瞰的剖切、去顶仅是展示手段，不代表实际缺墙。` : ''}${subject}。逐项核对：space=目标空间、房间分隔是否明显错配或被合并；walls=可见墙体是否明显改变、是否凭空增加楼梯/夹层/高差；openings=可见门洞和门窗是否明显错位、增加或缺失；connections=主要空间连接是否明显与原图冲突（相邻不等于连通）。仅在参考依据有明确证据且对应结构可见时判fail，必须指出对应图片和具体位置的矛盾。视角外、遮挡、图纸模糊或证据不足判unknown，不能当作缺失或擅自判pass；轻微尺度、家具和装饰差异不判fail。证据、位置和建议中使用“当前效果图”“原始户型图”“目标房间户型裁剪图”“全屋鸟瞰”等实际提供的图片名称，不使用图1、图2等编号，不假设用户已圈选区域。只输出JSON：{"checks":[{"key":"space","status":"pass|fail|unknown","evidence":"户型/鸟瞰与效果图的具体对照依据","location":"图中可定位的问题区域","source":"floorplan|overview|both","suggestion":"具体修改动作；无法核验时给出补充查看或人工核对建议，不编造结构"},{"key":"walls","status":"pass|fail|unknown","evidence":"依据"},{"key":"openings","status":"pass|fail|unknown","evidence":"依据"},{"key":"connections","status":"pass|fail|unknown","evidence":"依据"}],"note":"简短总结"}。` },
        { type: 'image_url', image_url: { url: image, detail: 'high' } },
        { type: 'image_url', image_url: { url: floorPlan, detail: 'high' } },
        ...(roomCrop ? [{ type: 'image_url', image_url: { url: roomCrop, detail: 'high' } }] : []),
        ...(overview ? [{ type: 'image_url', image_url: { url: overview, detail: 'high' } }] : []),
      ] }] }),
    }, { ...context, operation: context.operation || 'whole-home-generation', stage: 'room-review', model: config.visionModel });
    return { ...normalizeReview(JSON.parse(textFrom(payload).replace(/^```json\s*/i, '').replace(/```$/i, '').trim(), (_key, value) => typeof value === 'string' ? describeReviewReferences(value, ['当前效果图', '原始户型图', ...(roomCrop ? ['目标房间户型裁剪图'] : []), ...(overview ? ['全屋鸟瞰'] : [])]) : value)),
      ...(overview ? { referenceOverviewHash: createHash('sha256').update(overview).digest('hex') } : {}), promptVersion: 'dual-reference-v1' };
  } catch { return unknownReview(); }
}

async function photoFlow(config: GatewayConfig, request: GenerateRequest, context: AiCallContext = {}) {
  const photo = request.photo || request.photos?.[0];
  if (!photo) throw new Error('请先上传一张现场毛坯照片。');
  const prompt = `将这张现场毛坯空间改造成${request.style}风格的室内设计效果图。保留原有墙体、门窗、空间比例和视角，不改变不可移动结构；补充合理的墙面、地面、吊顶、灯光、家具、软装和收纳。${request.prompt || ''}。输出真实室内设计渲染图，干净、自然、适合方案沟通。`;
  try { return { type: 'photo', analysis: await analyze(config, photo, 'photo', context), ...(await edit(config, photo, prompt, { ...context, operation: 'photo-generation', stage: 'photo-image-generation' })) }; }
  catch (editError) { const analysis = await analyze(config, photo, 'photo', context); return { type: 'photo', analysis, ...(await generate(config, `${prompt}\n现场照片分析：${analysis}`, { ...context, operation: 'photo-generation', stage: 'photo-image-generation' })), fallback: String(editError) }; }
}

function updateGenerationJob(job: GenerationJob, updates: Partial<GenerationJob>) {
  Object.assign(job, updates, { updatedAt: new Date().toISOString() });
}

function validateStyleReference(request: GenerateRequest) {
  if (request.styleReferenceImage !== undefined && (typeof request.styleReferenceImage !== 'string' || request.styleReferenceImage.length > 4 * 1024 * 1024 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(request.styleReferenceImage))) {
    throw new Error('灵感参考图格式或大小无效。');
  }
  const style = getWholeHomeStyle(request.style);
  if (style) {
    if (request.templateId !== undefined && request.templateId !== style.id) throw new Error('模板与当前风格不一致，请重新选择风格模板。');
    if (request.referenceAssetId !== undefined && request.referenceAssetId !== style.reference.id) throw new Error('参考图不属于当前全屋风格，请重新选择风格模板。');
  } else if (request.referenceAssetId || request.templateId?.startsWith('whole-home-')) {
    throw new Error('未找到该全屋风格模板，请重新选择。');
  }
  return style;
}

async function floorPlanFlow(config: GatewayConfig, request: GenerateRequest, job?: GenerationJob) {
  if (!request.floorPlan) throw new Error('请先上传户型图。');
  const context: AiCallContext = { requestId: job?.requestId, operation: 'whole-home-generation' };
  updateGenerationJobIfPresent(job, { stage: 'plan-analysis', message: '正在分析户型结构。' });
  const analysis = request.analysis || await analyze(config, request.floorPlan, request.source === 'cad' ? 'cad' : 'floorplan', context);
  const rooms: IdentifiedRoom[] = request.rooms?.length ? request.rooms.slice(0, 20) : roomsFrom(analysis);
  const selectedNames = new Set(request.selectedRooms ?? defaultRenderRooms(rooms));
  const selectedRooms = rooms.filter((room) => selectedNames.has(room.name));
  if (job && !job.identifiedRooms) { job.identifiedRooms = rooms; job.selectedRooms = selectedRooms.map(r => r.name); }
  if (selectedRooms.some((room) => /^(空间|房间|区域)\s*\d+$/.test(room.name.trim()))) throw new Error('当前方案包含无法对应到具体房间的编号空间，请先确认房间名称后再生成。');
  const stylePrompts: Record<string, string> = {
    modern: 'Contemporary Chinese modern minimalist interior, warm ivory and light greige palette, pale oak and restrained walnut veneer, clean geometric lines, concealed storage, airy circulation, soft daylight, integrated linear lighting, realistic premium materials. No clutter, ornate details or dramatic colors.',
    song: 'Contemporary Chinese interior inspired by Song dynasty aesthetics: refined restraint, deep walnut lattice screen, warm grey-beige textured walls, handmade ceramic vessels, subtle ink art, asymmetrical sparse styling, generous negative space, natural tactile materials, soft amber light. Livable modern home, not a historical set. No palace decor or clutter.',
    smallAmerican: 'Compact small American classic interior: creamy raised-panel cabinetry, warm ivory walls, olive green upholstery, dark walnut floor, discreet aged brass hardware, built-in storage, balanced classic trim and restrained vintage accessories, warm natural light. Keep furniture practical and scaled to a small home; no excessive ornament.',
  };
  const libraryStyle = validateStyleReference(request);
  const stylePrompt = libraryStyle ? wholeHomePrompt(libraryStyle) : catalogDirection(request.style)?.[1] || stylePrompts[request.style] || stylePrompts.modern;
  const styleReference = request.styleReferenceImage ? imageBlob(request.styleReferenceImage) : libraryStyle ? new Blob([await readFile(resolve(process.cwd(), 'public', `.${libraryStyle.reference.image}`))], { type: 'image/jpeg' }) : undefined;
  const common = `识别结构摘要：${analysis}\n基于同一套住宅户型，保持${request.style}风格并统一材质色彩。${stylePrompt}\n用户补充偏好：${request.prompt || '无'}。${libraryStyle ? libraryStyle.negativePrompt : ''}不得移动、增删或合并墙体、门窗和房间，不得改变空间比例及房间连接；家具只放在对应房间可用区域内，不遮挡门窗和主要动线；不确定结构不要擅自补造。这是室内设计效果图，不是施工图；画面真实、完整、适合方案沟通。不要文字、水印或人物。`;
  if (!job?.cover) updateGenerationJobIfPresent(job, { analysis, totalRooms: selectedRooms.length, stage: 'cover-generation', message: '正在生成全屋总览。' });
  const coverPrompt = `图片1是原始完整户型图，是鸟瞰生成的结构依据。${styleReference ? '图片2是风格参考，只提取材质、配色、家具与光线，不照搬其结构。' : ''}${common}基于第一张完整户型图生成严格对应原布局的全屋俯视轴测室内效果图，保持方位、房间分隔、门窗和主要连接，完整呈现所有房间，不裁掉边缘空间。`;
  const cover = job?.cover ? { imageUrl: job.cover, review: job.coverReview } : await generateReviewedImage(
    correction => edit(config, request.floorPlan!, [coverPrompt, correction].filter(Boolean).join('\n'), { ...context, stage: 'cover-generation' }, styleReference),
    candidate => reviewStructureImage(config, candidate, request.floorPlan, `这是全屋总览，重点检查房间分隔及主要连接。空间依据：${analysis}`, context),
    (stage, round) => updateGenerationJobIfPresent(job, { stage: stage === 'correct' ? 'cover-correction' : 'cover-review', message: stage === 'correct' ? `全屋总览发现明确结构错误，正在自动纠正（${round}/2）。` : `正在复核全屋总览的房间分隔和主要连接（${round}/3）。` }),
  );
  if (job) job.coverReview = cover.review;
  updateGenerationJobIfPresent(job, { cover: cover.imageUrl, stage: 'room-generation', message: `全屋总览已完成，正在生成空间效果图（${job?.completedRooms || 0}/${job?.totalRooms || selectedRooms.length}）。` });
  const failures: string[] = [];
  const generatedRooms = await mapConcurrent(selectedRooms, 2, async (room) => {
    updateGenerationJobIfPresent(job, { stage: 'room-generation', message: `正在生成${room.name}效果图（已完成 ${job?.completedRooms || 0}/${selectedRooms.length}）。` });
    const reference = request.roomReferenceImages?.find((item) => item.name === room.name)?.image;
    // Always use this task's final overview, regardless of its review status; retries reuse job.cover.
    const references = roomReferences(request.floorPlan!, cover.imageUrl, reference, !!styleReference);
    const evidence = [room.description, room.evidence?.map((item) => `${item.type}: ${item.detail}`).join('；'), room.adjacentTo?.length ? `相邻空间：${room.adjacentTo.join('、')}` : '', room.confidence !== null && room.confidence !== undefined ? `识别置信度：${Math.round(room.confidence * 100)}%` : ''].filter(Boolean).join('；');
    const roomPrompt = `${references.prompt}\n${common}本张只生成“${room.name}”这一个明确空间${room.suggestedName ? `（识别候选为${room.suggestedName}，功能尚未确认，按可见布局保守表达）` : ''}。按上述图片角色同时核对完整户型、目标房间局部结构和鸟瞰布局。不得生成全屋图、户型图、拼图或其他房间。不得新增、删除、移动或合并墙体、门窗和房间；不得生成楼梯、夹层、台阶、挑空、错层或高差；不得出现第二个目标空间、第二张床位区域、额外门洞或额外窗户；不得改变房间长宽比例和门窗开口位置。家具只能放入目标房间可用区域，不得穿过墙体、门洞或窗户。房间证据包：${evidence}。镜头为人在房间内部的室内摄影视角，视线高度约 1.5 米，自然广角不过度变形；清楚表现目标房间的墙面、地面、门窗、固定设施及合适家具。不得把相邻客餐厅合并；客厅突出沙发与电视主墙，餐厅突出餐桌椅，卧室突出床及床头背景，厨房突出橱柜与操作台，卫生间突出洁具与淋浴区。不得臆造证据包没有支持的门窗和固定结构。`;
    try {
      const generated = await generateReviewedImage(
        correction => edit(config, references.images, [roomPrompt, correction].filter(Boolean).join('\n'), { ...context, stage: 'room-image' }, styleReference, references.names),
        candidate => reviewStructureImage(config, candidate, request.floorPlan, `目标空间：${room.name}。证据：${evidence}`, context, reference, cover.imageUrl),
        (stage, round) => updateGenerationJobIfPresent(job, { stage: stage === 'correct' ? 'room-correction' : 'room-review', message: stage === 'correct' ? `正在纠正${room.name}的明显结构错误（${round}/2）。` : `正在复核${room.name}效果图（${round}/3）。` }),
      );
      const result = { ...room, ...generated };
      if (job) {
        job.rooms.push(result);
        updateGenerationJob(job, { completedRooms: job.rooms.length, message: `已完成 ${job.rooms.length}/${selectedRooms.length} 个空间效果图。` });
      }
      return result;
    } catch (error) {
      failures.push(`${room.name}：${error instanceof Error ? error.message : '生成失败'}`);
      if (job) job.failedRooms = [...(job.failedRooms || []), room.name];
      return null;
    }
  });
  const successfulRooms = generatedRooms.filter((room): room is NonNullable<typeof room> => room !== null);
  const allRooms = job?.rooms || successfulRooms;
  const pending = [...(!isReviewAccepted(cover.review) ? ['全屋总览'] : []), ...allRooms.filter(r => !isReviewAccepted(r.review)).map(r => r.name)];
  const warnings = [...failures, ...(pending.length ? [`${pending.join('、')}未通过结构验收，请在工作台处理`] : [])];
  if (job) updateGenerationJob(job, { status: warnings.length ? 'partial' : 'completed', stage: warnings.length ? 'partial' : 'completed', message: warnings.length ? '出图已结束，部分图片待确认或需修改。' : '全屋方案已通过结构复核。', error: warnings.length ? warnings.join('；') : undefined });
  return { type: 'floorplan', analysis, cover: cover.imageUrl, coverReview: cover.review, rooms: successfulRooms, identifiedRooms: job?.identifiedRooms || rooms, selectedRooms: job?.selectedRooms || selectedRooms.map(r => r.name), ...(warnings.length ? { warnings } : {}) };
}

function updateGenerationJobIfPresent(job: GenerationJob | undefined, updates: Partial<GenerationJob>) {
  if (job) updateGenerationJob(job, updates);
}

export async function analyzeFloorPlanRequest(config: GatewayConfig, request: AnalyzeRequest, requestId?: string) {
  if (!request.floorPlan) throw new Error('请先上传户型图。');
  const analysis = await analyze(config, request.floorPlan, request.source === 'cad' ? 'cad' : 'floorplan', { requestId, operation: 'floorplan-analysis' });
  const rooms = roomsFrom(analysis);
  // Keep normalized identities in both representations, including resume paths.
  const parsed = JSON.parse(analysis.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
  return { analysis: JSON.stringify({ ...parsed, rooms }), rooms };
}

export function createAiGatewayPlugin(env: Record<string, string>): Plugin {
  const { creditLedger, holdCredits, refundHold, resolveIdentity, settleHold } = databaseCredits(env);
  const owners = new WeakMap<GenerationJob, string>();
  const timeoutValue = (name: string, fallback: number) => {
    const parsed = Number(env[name]);
    return Number.isFinite(parsed) && parsed >= 10_000 && parsed <= 600_000 ? parsed : fallback;
  };
  const config: GatewayConfig = {
    baseUrl: env.AI_BASE_URL || 'https://codex2api.com', apiKey: env.CODEX2API_API_KEY || env.AI_API_KEY || '', imageApiKey: env.AI_IMAGE_API_KEY,
    visionModel: env.AI_VISION_MODEL || env.AI_MODEL || 'gpt-6.1-sol', imageModel: env.AI_IMAGE_MODEL || env.IMAGE_MODEL || 'gpt-image-1',
    visionFallbackModels: (env.AI_VISION_FALLBACK_MODELS || '').split(',').map(model => model.trim()).filter(Boolean),
    analysisTotalTimeoutMs: timeoutValue('AI_ANALYSIS_TOTAL_TIMEOUT_MS', 300_000),
    analysisTimeoutMs: timeoutValue('AI_ANALYSIS_TIMEOUT_MS', DEFAULT_ANALYSIS_TIMEOUT_MS),
    reviewTimeoutMs: timeoutValue('AI_REVIEW_TIMEOUT_MS', DEFAULT_REVIEW_TIMEOUT_MS),
    imageTimeoutMs: timeoutValue('AI_IMAGE_TIMEOUT_MS', DEFAULT_IMAGE_TIMEOUT_MS),
  };
  const reviewDesignerImage = async (prompt: string, images: string[]) => {
    const content = [{ type: 'text', text: prompt }, ...images.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } }))];
    const requestBody = (jsonMode: boolean) => JSON.stringify({
      model: config.visionModel,
      temperature: 0,
      max_tokens: 3200,
      ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      messages: [{ role: 'user', content }],
    });
    const context = { operation: 'designer-plan', stage: 'room-review', model: config.visionModel, maxAttempts: 1 };
    try {
      return textFrom(await callApi(config, '/chat/completions', { method: 'POST', body: requestBody(true) }, context));
    } catch (error) {
      if (!(error instanceof UpstreamError) || error.status !== 400) throw error;
      return textFrom(await callApi(config, '/chat/completions', { method: 'POST', body: requestBody(false) }, context));
    }
  };
  const designer = designerPlanApi(env, async (prompt, images) => {
    const content = [{type:'text',text:prompt}, ...images.map(url=>({type:'image_url',image_url:{url,detail:'high'}}))];
    let failure: unknown;
    for (const model of new Set([config.visionModel,...(config.visionFallbackModels||[])])) {
      try { return textFrom(await callApi(config,'/chat/completions',{method:'POST',body:JSON.stringify({model,messages:[{role:'user',content}]})},{operation:'designer-plan',stage:'room-review',model,maxAttempts:1})); }
      catch(e){failure=e;if(!(e instanceof UpstreamError && [403,404].includes(e.status))) throw e;}
    }
    throw failure;
  }, async(prompt,images)=>(await edit(config,images,prompt,{operation:'designer-plan',maxAttempts:1})).imageUrl, (image) => readDesignerSheet(config, image), reviewDesignerImage,
    input => editRoomImageRequest(config, input, { requestId: crypto.randomUUID() }),
  );
  const jobs = new Map<string, GenerationJob>();
  // Inputs are retained only while a partial job can be retried. Never return them from a status endpoint.
  const retryInputs = new Map<string, GenerateRequest>();
  const cleanup = () => {
    for (const [existingId, existing] of jobs) {
      if (existing.status !== 'running' && Date.now() - Date.parse(existing.updatedAt) > 60 * 60 * 1000) { jobs.delete(existingId); retryInputs.delete(existingId); }
    }
  };
  const cleanupTimer = setInterval(cleanup, 5 * 60 * 1000);
  cleanupTimer.unref();
  const gatewayMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'POST') return next();
    if (!config.apiKey) return sendJson(res, 500, { error: '未检测到 CODEX2API_API_KEY 或 AI_API_KEY。' });
    const identity = await resolveIdentity(req);
    if (!identity) return sendJson(res, 401, { error: '请先登录后再使用 AI 生成功能。' });
    try {
      const request = await readBody(req);
      try { validateStyleReference(request); } catch (error) {
        return sendJson(res, 400, { error: error instanceof Error ? error.message : '风格参考无效。' });
      }
      if (request.mode === 'photo') {
        const hold = await holdCredits(identity, CREDIT_COSTS.coverImage, '单张效果图生成');
        if (!hold.ok) return insufficient(res, hold);
        try {
          const result = await photoFlow(config, request, { requestId: crypto.randomUUID(), operation: 'photo-generation' });
          await settleHold(hold.holdId, CREDIT_COSTS.coverImage, '单张效果图生成');
          return sendJson(res, 200, result);
        } catch (error) {
          await refundHold(hold.holdId);
          throw error;
        }
      }
      cleanup();
      if ([...jobs.values()].filter((job) => job.status === 'running').length >= 2) return sendJson(res, 429, { error: '当前生成任务较多，请稍后重试。' });
      if (jobs.size >= 8) {
        const oldest = [...jobs.values()].filter((job) => job.status !== 'running').sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))[0];
        if (oldest) { jobs.delete(oldest.id); retryInputs.delete(oldest.id); }
      }
      const requestId = crypto.randomUUID();
      const id = typeof request.taskId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(request.taskId) ? request.taskId : crypto.randomUUID();
      const job: GenerationJob = { id, requestId, status: 'queued', stage: 'queued', message: '请求已进入生成队列。', completedRooms: 0, totalRooms: request.selectedRooms?.length || request.rooms?.length || 0, rooms: [], updatedAt: new Date().toISOString() };
      const roomCost = job.totalRooms * CREDIT_COSTS.roomImage;
      const hold = await holdCredits(identity, CREDIT_COSTS.coverImage + roomCost, `全屋方案生成（封面+${job.totalRooms}个空间）`, id);
      if (!hold.ok) return insufficient(res, hold);
      owners.set(job, identity.userId);
      jobs.set(id, job);
      logAiEvent({ event: 'workflow_started', requestId, jobId: id, operation: 'whole-home-generation', stage: 'queued', model: config.imageModel, inputImageBytes: request.floorPlan ? imageByteLength(request.floorPlan) : 0, imageMeta: safeImageMeta(request.imageMeta), roomCount: job.totalRooms });
      sendJson(res, 202, { jobId: id, requestId });
      job.status = 'running';
      void floorPlanFlow(config, request, job).then(async () => {
        if (job.status !== 'partial') retryInputs.delete(id);
        else retryInputs.set(id, request);
        const consumed = (job.cover ? CREDIT_COSTS.coverImage : 0) + job.completedRooms * CREDIT_COSTS.roomImage;
        await settleHold(hold.holdId, consumed, '全屋方案生成结算');
        logAiEvent({ event: 'workflow_finished', requestId, jobId: id, operation: 'whole-home-generation', status: job.status, completedRooms: job.completedRooms, totalRooms: job.totalRooms });
      }).catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : 'AI 生成失败，请稍后重试。';
        const failedStage = job.stage;
        await refundHold(hold.holdId);
        updateGenerationJob(job, { status: 'failed', stage: 'failed', message: job.cover ? '生成中断，已保留全屋总览和已完成空间。' : '生成失败。', error: message });
        logAiEvent({ event: 'workflow_finished', requestId, jobId: id, operation: 'whole-home-generation', status: 'failed', failedStage, completedRooms: job.completedRooms, totalRooms: job.totalRooms });
      });
    } catch (error) {
      sendJson(res, 502, { error: error instanceof Error ? error.message : 'AI 生成失败，请稍后重试。' });
    }
  };
  const jobMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'GET' && req.method !== 'POST') return next();
    const path = (req.url || '').split('?')[0].replace(/^\/+/, '');
    const isRetry = path.endsWith('/retry');
    const id = isRetry ? path.slice(0, -'/retry'.length) : path;
    const job = jobs.get(id);
    if (!job) return sendJson(res, 404, { error: '生成任务不存在或已过期。' });
    const viewer = await resolveIdentity(req);
    if (!viewer || owners.get(job) !== viewer.userId) return sendJson(res, 404, { error: '任务不存在' });
    if (isRetry && req.method === 'POST') {
      const identity = viewer;
      if (!identity) return sendJson(res, 401, { error: '请先登录后再使用 AI 生成功能。' });
      const original = retryInputs.get(id);
      if (job.status !== 'partial' || !original || !job.failedRooms?.length) return sendJson(res, 409, { error: '该任务没有可重试的失败空间。' });
      const failedRooms = job.failedRooms;
      const hold = await holdCredits(identity, failedRooms.length * CREDIT_COSTS.roomImage, `重试 ${failedRooms.length} 个失败空间`, `${id}:retry:${crypto.randomUUID()}`);
      if (!hold.ok) return insufficient(res, hold);
      retryInputs.delete(id);
      updateGenerationJob(job, { status: 'running', stage: 'room-generation', message: `正在重试 ${failedRooms.length} 个失败空间。`, failedRooms: [], error: undefined });
      sendJson(res, 202, { jobId: id, requestId: job.requestId });
      void floorPlanFlow(config, { ...original, analysis: job.analysis, selectedRooms: failedRooms }, job).then(async () => {
        if (job.status === 'partial') retryInputs.set(id, original);
        const succeeded = failedRooms.length - (job.failedRooms?.length ?? 0);
        await settleHold(hold.holdId, succeeded * CREDIT_COSTS.roomImage, '空间重试结算');
        logAiEvent({ event: 'workflow_retry_finished', requestId: job.requestId, jobId: id, status: job.status, completedRooms: job.completedRooms, totalRooms: job.totalRooms });
      }).catch(async (error: unknown) => {
        retryInputs.set(id, original);
        await refundHold(hold.holdId);
        updateGenerationJob(job, { status: 'partial', stage: 'partial', message: '重试失败，已完成结果仍可查看。', failedRooms, error: error instanceof Error ? error.message : '重试失败' });
      });
      return;
    }
    if (req.method !== 'GET' || isRetry) return next();
    const query = new URL(req.url || '/', 'http://localhost').searchParams;
    if (query.get('summary') === '1') {
      const afterRooms = Math.max(0, Number(query.get('afterRooms')) || 0);
      const includeCover = query.get('includeCover') === '1';
      return sendJson(res, 200, {
        id: job.id, requestId: job.requestId, status: job.status, stage: job.stage, message: job.message,
        completedRooms: job.completedRooms, totalRooms: job.totalRooms, coverReady: Boolean(job.cover), coverReview: job.coverReview, identifiedRooms: job.identifiedRooms, selectedRooms: job.selectedRooms,
        completedRoomNames: job.rooms.map((room) => room.name), failedRooms: job.failedRooms, cover: includeCover ? job.cover : undefined,
        rooms: job.rooms.slice(afterRooms), error: job.error, updatedAt: job.updatedAt,
      });
    }
    sendJson(res, 200, job);
  };
  const roomEditMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'POST') return next();
    if (!config.apiKey) return sendJson(res, 500, { error: '未检测到 CODEX2API_API_KEY 或 AI_API_KEY。' });
    const identity = await resolveIdentity(req);
    if (!identity) return sendJson(res, 401, { error: '请先登录后再使用 AI 生成功能。' });
    const requestId = crypto.randomUUID();
    const hold = await holdCredits(identity, CREDIT_COSTS.roomEdit, '方案图片编辑');
    if (!hold.ok) return insufficient(res, hold);
    try { sendJson(res, 200, await editRoomImageRequest(config, await readBody(req) as RoomImageEditRequest, { requestId })); await settleHold(hold.holdId, CREDIT_COSTS.roomEdit, '方案图片编辑'); }
    catch (error) {
      await refundHold(hold.holdId);
      console.error('Room image edit request failed:', error instanceof Error ? error.message : error);
      sendJson(res, 502, { error: error instanceof Error ? error.message : '局部编辑失败，请稍后重试。' });
    }
  };
  // Coalesce duplicate tabs and reconnects by account + original image + room context.
  const annotationJobs = new Map<string, { promise: Promise<ImageResult>; expires: number; settled: boolean }>();
  const annotationMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'POST') return next();
    const identity = await resolveIdentity(req);
    if (!identity) return sendJson(res, 401, { error: '请先登录后再使用平面解析。' });
    if (!config.apiKey) return sendJson(res, 503, { error: '平面解析服务未配置。' });
    const request = await readBody(req) as { floorPlan?: string; rooms?: IdentifiedRoom[] };
    if (typeof request.floorPlan !== 'string' || !Array.isArray(request.rooms) || request.rooms.length > 20 || request.rooms.some(r => !r || typeof r.name !== 'string' || typeof r.description !== 'string')) return sendJson(res, 400, { error: '平面解析输入无效。' });
    const key = createHash('sha256').update(JSON.stringify([identity.userId, request.floorPlan, request.rooms, config.imageModel])).digest('hex');
    for (const [id, job] of annotationJobs) if (job.settled && job.expires < Date.now()) annotationJobs.delete(id);
    let job = annotationJobs.get(key);
    if (!job) {
      if (annotationJobs.size >= 12) {
        const oldest = [...annotationJobs].find(([, entry]) => entry.settled);
        if (oldest) annotationJobs.delete(oldest[0]);
        else return sendJson(res, 503, { error: '平面解析服务繁忙，效果图已保留。' });
      }
      const entry = { promise: Promise.resolve({ imageUrl: '' }), expires: Date.now() + 30 * 60_000, settled: false };
      entry.promise = generatePlanAnnotation(config, request.floorPlan, request.rooms, { requestId: crypto.randomUUID() }).then(result => { entry.settled = true; entry.expires = Date.now() + 30 * 60_000; return result; }, error => { annotationJobs.delete(key); throw error; });
      annotationJobs.set(key, entry); job = entry;
    }
    try { sendJson(res, 200, await job.promise); }
    catch (error) { sendJson(res, 502, { error: error instanceof Error ? error.message : '平面解析暂未完成，效果图已保留。' }); }
  };
  // Coalesce duplicate tabs and reconnects by account + original image + room context.
  const publicAnalysisJobs = new Map<string, { promise: Promise<ImageResult>; expires: number; settled: boolean }>();
  const publicAnalysisMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'POST') return next();
    const identity = await resolveIdentity(req);
    if (!identity) return sendJson(res, 401, { error: '请先登录后再使用公共区爆炸分析。' });
    if (!config.apiKey) return sendJson(res, 503, { error: '公共区爆炸分析服务未配置。' });
    const request = await readBody(req) as { image?: string; roomName?: string; style?: string };
    if (typeof request.image !== 'string' || typeof request.roomName !== 'string' || !request.roomName.trim() || request.roomName.length > 100 || typeof request.style !== 'string' || request.style.length > 200) return sendJson(res, 400, { error: '公共区分析输入无效。' });
    const key = createHash('sha256').update(JSON.stringify([identity.userId, request.image, request.roomName, request.style, config.imageModel])).digest('hex');
    for (const [id, job] of publicAnalysisJobs) if (job.settled && job.expires < Date.now()) publicAnalysisJobs.delete(id);
    let job = publicAnalysisJobs.get(key);
    if (!job) {
      if (publicAnalysisJobs.size >= 12) {
        const oldest = [...publicAnalysisJobs].find(([, entry]) => entry.settled);
        if (oldest) publicAnalysisJobs.delete(oldest[0]);
        else return sendJson(res, 503, { error: '公共区爆炸分析服务繁忙，效果图已保留。' });
      }
      const entry = { promise: Promise.resolve({ imageUrl: '' }), expires: Date.now() + 30 * 60_000, settled: false };
      entry.promise = generatePublicSpaceAnalysis(config, request.image, request.roomName, request.style, { requestId: crypto.randomUUID() }).then(result => { entry.settled = true; entry.expires = Date.now() + 30 * 60_000; return result; }, error => { publicAnalysisJobs.delete(key); throw error; });
      publicAnalysisJobs.set(key, entry); job = entry;
    }
    try { sendJson(res, 200, await job.promise); }
    catch (error) { sendJson(res, 502, { error: error instanceof Error ? error.message : '公共区爆炸分析暂未完成，效果图已保留。' }); }
  };
  const analyzeMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'POST') return next();
    if (!config.apiKey) return sendJson(res, 500, { error: '未检测到 CODEX2API_API_KEY 或 AI_API_KEY。' });
    const identity = await resolveIdentity(req);
    if (!identity) return sendJson(res, 401, { error: '请先登录后再使用 AI 生成功能。' });
    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    const hold = await holdCredits(identity, CREDIT_COSTS.floorplanAnalysis, '户型图识别分析');
    if (!hold.ok) return insufficient(res, hold);
    try {
      const request = await readBody(req) as AnalyzeRequest;
      logAiEvent({ event: 'workflow_started', requestId, operation: 'floorplan-analysis', stage: 'plan-analysis', model: config.visionModel, inputImageBytes: request.floorPlan ? imageByteLength(request.floorPlan) : 0, imageMeta: safeImageMeta(request.imageMeta), source: request.source || 'floorplan' });
      const result = await analyzeFloorPlanRequest(config, request, requestId);
      await settleHold(hold.holdId, CREDIT_COSTS.floorplanAnalysis, '户型图识别分析');
      logAiEvent({ event: 'workflow_finished', requestId, operation: 'floorplan-analysis', status: 'completed', durationMs: Date.now() - startedAt, roomCount: result.rooms.length });
      sendJson(res, 200, result);
    } catch (error) {
      await refundHold(hold.holdId);
      logAiEvent({ event: 'workflow_finished', requestId, operation: 'floorplan-analysis', status: 'failed', durationMs: Date.now() - startedAt, error: error instanceof Error ? error.message : 'unknown' });
      sendJson(res, 502, { error: error instanceof Error ? error.message : '户型识别失败，请稍后重试。', requestId });
    }
  };
  // 发布门禁：免费审查，不消耗积分。未配置密钥时拒绝（宁缺勿滥）。
  const validateShowcaseMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== 'POST') return next();
    if (!config.apiKey) return sendJson(res, 503, { error: '内容审查服务未配置（缺少 CODEX2API_API_KEY），暂时无法发布方案。' });
    const identity = await resolveIdentity(req);
    if (!identity) return sendJson(res, 401, { error: '请先登录后再发布方案。' });
    const requestId = crypto.randomUUID();
    try {
      const body = await readBody<{ image?: string }>(req);
      if (!body.image || !body.image.startsWith('data:image/')) return sendJson(res, 400, { error: '缺少有效的方案图片。' });
      const review = await classifyShowcaseImage(config, body.image, { requestId });
      if (review.category === 'other') return sendJson(res, 422, { category: review.category, reason: review.reason, error: `图片未通过初审：${review.reason}。请上传家居实景图、装修效果图或户型图。` });
      sendJson(res, 200, review);
    } catch (error) {
      console.error('Showcase review failed:', error instanceof Error ? error.message : error);
      sendJson(res, 502, { error: error instanceof Error ? error.message : '图片审查失败，请稍后重试。', requestId });
    }
  };
  const creditsMiddleware = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url || '').split('?')[0].replace(/^\/+/, '');
    const identity = await resolveIdentity(req);
    if (!identity) return sendJson(res, 401, { error: '请先登录后查看积分信息。' });
    if (req.method === 'GET' && (path === 'summary' || path === 'ledger')) {
      const ledger = await creditLedger(identity);
      return sendJson(res, 200, path === 'summary' ? ledger.summary : ledger);
    }
    if (req.method === 'POST' && path === 'purchase') return sendJson(res, 409, { error: '尚未开通真实支付，不会扣款或发放积分。' });
    next();
  };
  const install = (server: { middlewares: { use: (path: string, handler: (...args: any[]) => void) => void } }) => {
    const safe = (fn: typeof gatewayMiddleware) => (req: IncomingMessage, res: ServerResponse, next: () => void) => { void fn(req, res, next).catch(() => { if (!res.headersSent) sendJson(res, 503, { error: '服务暂不可用，请稍后重试。' }); }); };
    server.middlewares.use('/api/canvas-workbench', hostedCanvasGateway(env, config));
    server.middlewares.use('/api/ai/generate', safe(gatewayMiddleware));
    server.middlewares.use('/api/ai/generation-jobs', safe(jobMiddleware));
    server.middlewares.use('/api/ai/edit-room-image', safe(roomEditMiddleware));
    server.middlewares.use('/api/ai/analyze-floorplan', safe(analyzeMiddleware));
    server.middlewares.use('/api/ai/annotate-floorplan', safe(annotationMiddleware));
    server.middlewares.use('/api/ai/public-space-analysis', safe(publicAnalysisMiddleware));
    server.middlewares.use('/api/ai/validate-showcase', safe(validateShowcaseMiddleware));
    server.middlewares.use('/api/designer-plans', safe(designer));
    server.middlewares.use('/api/credits', safe(creditsMiddleware));
  };
  return {
    name: 'ai-decoration-gateway',
    configureServer: install,
    configurePreviewServer: install,
  };
}
