import { apiRequest } from './authSession';
import type { Generation } from '../features/aiStudio/generation';
import type { Brief, ReferenceImage, Scene } from '../features/aiStudio/model';
import { resolveTemplateImage } from '../features/aiStudio/promptTemplates';

export type AiStudioPublicModels = { models: string[]; defaultModel: string; generationCreditCost: number };
export type AiStudioGenerationJob = {
  id: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  version: number;
  messageIndex: number;
  updatedAt: string;
  error: string | null;
};

export type AiStudioGenerationSubmission = {
  id: string;
  brief: Brief;
  editPrompt?: string;
  generation: Generation;
  scenes: Scene[];
  referenceImage?: ReferenceImage;
  parentId?: string;
  messageIndex: number;
};

let displayedCreditCost: number | null = null;

export async function getAiStudioPublicModels() {
  const result = await apiRequest<AiStudioPublicModels>('/api/v1/ai-studio/models');
  displayedCreditCost = result.generationCreditCost;
  return result;
}

export async function inlineReferenceImage(referenceImage?: ReferenceImage) {
  if (!referenceImage) return null;
  if (referenceImage.url.startsWith('data:image/')) return referenceImage.url;

  const url = new URL(resolveTemplateImage(referenceImage.url), window.location.origin);
  if (/^\/api\/v1\/ai-studio\/templates\/images\/[\da-f-]+$/i.test(url.pathname)) return url.pathname;
  const response = await fetch(url, { headers: { Accept: 'image/png, image/jpeg, image/webp' } })
    .catch(() => { throw new Error('读取参考图片失败，请重新选择提示词模板。'); });
  if (!response.ok) throw new Error('读取参考图片失败，请重新选择提示词模板。');
  const image = await response.blob();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.type) || !image.size || image.size > 10 * 1024 * 1024) {
    throw new Error('参考图必须是 PNG、JPG 或 WebP，且不超过 10 MB。');
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('参考图片读取失败，请重试。'));
    reader.readAsDataURL(image);
  });
}

function generationJobsPath(sessionId: string) {
  return `/api/v1/ai-studio/sessions/${encodeURIComponent(sessionId)}/generation-jobs`;
}

export function listAiStudioGenerationJobs(sessionId: string, signal?: AbortSignal) {
  return apiRequest<AiStudioGenerationJob[]>(generationJobsPath(sessionId), { signal, cache: 'no-store' });
}

export async function enqueueAiStudioGeneration(sessionId: string, submission: AiStudioGenerationSubmission) {
  const { generation, brief, editPrompt, referenceImage, ...turn } = submission;
  const prompt = editPrompt ?? [brief.space, brief.style, brief.mood, brief.notes].filter(Boolean).join('；');
  const referenceImageUrl = await inlineReferenceImage(referenceImage);
  return apiRequest<AiStudioGenerationJob>(generationJobsPath(sessionId), {
    method: 'POST',
    body: JSON.stringify({
      ...turn, brief, expectedCreditCost: displayedCreditCost,
      referenceImage: referenceImageUrl ? { url: referenceImageUrl, label: referenceImage?.label } : undefined,
      request: { ...generation, prompt, referenceImageUrl },
    }),
  });
}

export function retryAiStudioGeneration(sessionId: string, job: AiStudioGenerationJob) {
  return apiRequest<AiStudioGenerationJob>(`${generationJobsPath(sessionId)}/${encodeURIComponent(job.id)}/retry`, {
    method: 'POST',
    body: JSON.stringify({ version: job.version, expectedCreditCost: displayedCreditCost }),
  });
}
