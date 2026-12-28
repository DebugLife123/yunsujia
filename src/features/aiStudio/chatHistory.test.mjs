import test from 'node:test';
import assert from 'node:assert/strict';
import { toAiStudioChatHistory } from './chatHistory.ts';

test('first turn sends its text and reference image without adding a reply', () => {
  assert.deepEqual(toAiStudioChatHistory([{ who: 'user', text: '这张图是什么风格？', referenceImage: { url: '/uploaded.png' } }]),
    [{ role: 'user', content: '这张图是什么风格？', imageUrl: '/uploaded.png' }]);
});

test('follow-ups preserve ordered user/assistant history and earlier reference images', () => {
  const messages = [
    { who: 'user', text: '做一个客厅', referenceImage: { url: '/room.png' } },
    { who: 'assistant', text: '喜欢什么风格？' },
    { who: 'user', text: '对比第二张图', referenceImage: { url: '/detail.jpg' } },
    { who: 'assistant', text: '第二张色彩更温暖。' },
    { who: 'user', text: '那保留第一张的布局' },
  ];
  const snapshot = structuredClone(messages);
  const expected = [
    { role: 'user', content: '做一个客厅', imageUrl: '/room.png' },
    { role: 'assistant', content: '喜欢什么风格？' },
    { role: 'user', content: '对比第二张图', imageUrl: '/detail.jpg' },
    { role: 'assistant', content: '第二张色彩更温暖。' },
    { role: 'user', content: '那保留第一张的布局' },
  ];
  assert.deepEqual(toAiStudioChatHistory(messages), expected);
  assert.deepEqual(toAiStudioChatHistory(messages), expected, 'retry must not duplicate the newest turn');
  assert.deepEqual(messages, snapshot, 'building requests must not mutate the saved conversation');
});

test('bounds long history to the newest complete turns within the API limit', () => {
  const messages = Array.from({ length: 41 }, (_, index) => ({
    who: index % 2 ? 'assistant' : 'user', text: `turn-${index}`, referenceImage: { url: `/image-${index}.png` },
  }));
  const history = toAiStudioChatHistory(messages);
  assert.equal(history.length, 29);
  assert.equal(history[0].content, 'turn-12');
  assert.equal(history.at(-1).content, 'turn-40');
  assert.equal(history[0].imageUrl, '/image-12.png');
  assert.equal(history[1].imageUrl, undefined, 'assistant messages stay text-only');
  assert(!JSON.stringify(history).includes('image-0.png'));
});

test('oversized saved model replies cannot break follow-ups or retries', () => {
  const messages = [{ who: 'user', text: '历史问题' },
    { who: 'assistant', text: '答'.repeat(4001) }, { who: 'user', text: '继续讲' }];
  const history = toAiStudioChatHistory(messages);
  assert.equal(history[1].content.length, 4000);
  assert(history[1].content.endsWith('[历史回复过长，以上为截取内容]'));
  assert.equal(messages[1].text.length, 4001, 'stored replies are not modified');
  assert.deepEqual(toAiStudioChatHistory(messages), history, 'retry preserves the same bounded context');
  const boundary = [{ who: 'user', text: '问题' }, { who: 'assistant', text: '答'.repeat(4000) }];
  assert.equal(toAiStudioChatHistory(boundary)[1].content, boundary[1].text);
});

test('retains text-only conversations and handles empty history', () => {
  assert.deepEqual(toAiStudioChatHistory([]), []);
  assert.deepEqual(toAiStudioChatHistory([{ who: 'assistant', text: 'orphan' }]), []);
  assert.deepEqual(toAiStudioChatHistory([{ who: 'user', text: '你好' }]), [{ role: 'user', content: '你好' }]);
});
