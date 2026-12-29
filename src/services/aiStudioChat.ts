import { apiRequest } from './authSession';
import { inlineReferenceImage } from './aiStudioGeneration';
import type { Brief, Message } from '../features/aiStudio/model';

export type AiStudioChatMessage = { role: 'user' | 'assistant'; content: string; image?: string };
export type AiStudioChatResponse = { reply: string };

export async function sendAiStudioMessage(messages: Message[], brief: Brief) {
  const history = messages.slice(-30);
  let imageBudget = 8;
  const imageIndexes = new Set<number>();
  for (let index = history.length - 1; index >= 0 && imageBudget > 0; index -= 1) {
    if (history[index].who === 'user' && history[index].referenceImage) {
      imageIndexes.add(index);
      imageBudget -= 1;
    }
  }
  const payload: AiStudioChatMessage[] = await Promise.all(history.map(async (message, index) => {
    const content = message.text.slice(0, 4000);
    if (!imageIndexes.has(index) || !message.referenceImage) return { role: message.who, content };
    const image = await inlineReferenceImage(message.referenceImage);
    return image ? { role: message.who, content, image } : { role: message.who, content };
  }));
  return apiRequest<AiStudioChatResponse>('/api/v1/ai-studio/chat', {
    method: 'POST',
    body: JSON.stringify({ messages: payload, brief }),
  });
}
