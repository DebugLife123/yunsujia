import { apiRequest, currentAccessToken } from './authSession';
import { apiUrl } from './apiBase';

export type ManagedPromptTemplate = { id: string; name: string; category: string; prompt: string; preview: string };
export type AiStudioChatProtocol = 'UNCONFIGURED' | 'OPENAI_CHAT_COMPLETIONS' | 'ANTHROPIC_MESSAGES' | 'OPENAI_RESPONSES';
export type AiStudioSettings = { provider: string; baseUrl: string; model: string; allowedModels: string[]; chatProtocol: AiStudioChatProtocol; chatModel: string; apiKeyConfigured: boolean; chatApiKeyConfigured: boolean; apiKeyMask: string; templates: ManagedPromptTemplate[]; generationCreditCost: number; updatedAt: string };
export type AiStudioSettingsDraft = { provider: string; baseUrl: string; model: string; allowedModels: string[]; chatProtocol: AiStudioChatProtocol; chatModel: string; apiKey: string; clearApiKey: boolean; chatApiKey: string; clearChatApiKey: boolean; templates: ManagedPromptTemplate[] };
export type AiStudioModel = { id: string };

export function getAiStudioSettings() { return apiRequest<AiStudioSettings>('/api/v1/admin/ai-studio'); }
export function saveAiStudioCreditCost(generationCreditCost: number) {
  return apiRequest<{ generationCreditCost: number }>('/api/v1/admin/ai-studio/credit-cost', {
    method: 'PUT', body: JSON.stringify({ generationCreditCost }),
  });
}

export type AiStudioGenerationLimits = { dailyLimit: number; concurrentLimit: number };
export function getAiStudioGenerationLimits() {
  return apiRequest<AiStudioGenerationLimits>('/api/v1/admin/ai-studio/limits');
}
export function saveAiStudioGenerationLimits(limits: AiStudioGenerationLimits) {
  return apiRequest<AiStudioGenerationLimits>('/api/v1/admin/ai-studio/limits', {
    method: 'PUT', body: JSON.stringify(limits),
  });
}
export function saveAiStudioSettings(draft: AiStudioSettingsDraft) {
  return apiRequest<AiStudioSettings>('/api/v1/admin/ai-studio', { method: 'PUT', body: JSON.stringify(draft) });
}
export function saveAiStudioTemplates(templates: ManagedPromptTemplate[]) {
  return apiRequest<ManagedPromptTemplate[]>('/api/v1/admin/ai-studio/templates', { method: 'PUT', body: JSON.stringify({ templates }) });
}
export function readAiStudioModels(input: { baseUrl: string; apiKey: string }) {
  return apiRequest<AiStudioModel[]>('/api/v1/admin/ai-studio/models', { method: 'POST', body: JSON.stringify(input) });
}
export async function uploadAiStudioImage(file: File) {
  const form = new FormData(); form.set('file', file);
  const response = await fetch(apiUrl('/api/v1/admin/ai-studio/images'), { method: 'POST', headers: { Authorization: `Bearer ${currentAccessToken()}` }, body: form });
  const payload = await response.json() as { message?: string; data?: { url: string } };
  if (!response.ok || !payload.data?.url) throw new Error(payload.message || '参考图上传失败');
  return apiUrl(payload.data.url);
}
