import { apiRequest, authApiBaseUrl } from './authSession';
import type { Brief, Message } from '../features/aiStudio/model';
import { toAiStudioChatHistory } from '../features/aiStudio/chatHistory';
import { readAiStudioChatImage } from '../features/aiStudio/chatReference';
import { resolveTemplateImage } from '../features/aiStudio/promptTemplates';

export type AiStudioChatResponse = { reply: string };

export async function sendAiStudioMessage(history: Message[], brief: Brief) {
  // Use the same snapshot for initial messages, follow-ups and explicit retries.
  const messages = await Promise.all(toAiStudioChatHistory(history).map(async (message) => ({
    ...message,
    ...(message.imageUrl !== undefined ? {
      imageUrl: await readAiStudioChatImage(resolveTemplateImage(message.imageUrl), window.location.origin, authApiBaseUrl),
    } : {}),
  })));
  return apiRequest<AiStudioChatResponse>('/api/v1/ai-studio/chat', {
    method: 'POST',
    body: JSON.stringify({ messages, brief }),
  });
}
