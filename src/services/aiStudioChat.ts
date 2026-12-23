import { apiRequest } from './authSession';
import type { Brief } from '../features/aiStudio/model';

export type AiStudioChatMessage = { role: 'user' | 'assistant'; content: string };
export type AiStudioChatResponse = { reply: string };

export function sendAiStudioMessage(messages: AiStudioChatMessage[], brief: Brief) {
  return apiRequest<AiStudioChatResponse>('/api/v1/ai-studio/chat', {
    method: 'POST',
    body: JSON.stringify({ messages, brief }),
  });
}
