export type StudioChatTurn = { who: 'user' | 'assistant'; text: string; referenceImage?: { url: string } };
export type AiStudioChatTurn = { role: 'user' | 'assistant'; content: string; imageUrl?: string };

const assistantExcerptNote = '\n[历史回复过长，以上为截取内容]';

// The API caps each message at 4000 characters. Compatible providers may
// exceed their requested output budget; preserve saved replies but send an
// explicitly marked excerpt so one long reply cannot break every later turn.
function historyContent(message: StudioChatTurn) {
  return message.who === 'assistant' && message.text.length > 4000
    ? message.text.slice(0, 4000 - assistantExcerptNote.length) + assistantExcerptNote
    : message.text;
}

// Match the API's 30-message limit. Never start the retained history with an
// orphaned assistant reply, and keep the newest user turn exactly once.
export function toAiStudioChatHistory(messages: StudioChatTurn[]): AiStudioChatTurn[] {
  const recent = messages.slice(-30);
  const firstUser = recent.findIndex((message) => message.who === 'user');
  if (firstUser < 0) return [];
  return recent.slice(firstUser).map((message) => ({
    role: message.who,
    content: historyContent(message),
    ...(message.who === 'user' && message.referenceImage ? { imageUrl: message.referenceImage.url } : {}),
  }));
}
