import { expect, test, vi } from 'vitest';
import { createDecorationCanvasImages } from './decorationImages';
import type { CanvasImageRequest } from '@infinite-canvas/core/image-generation';

const source = { id: 'a', name: 'source', type: 'image/png', dataUrl: 'data:image/png;base64,AAAA' };
const mask = { ...source, id: 'mask', dataUrl: 'data:image/png;base64,BBBB' };
const request: CanvasImageRequest = { projectId: 'local', operation: 'edit', prompt: '调整视角', settings: { model: 'gateway', size: 'auto', quality: 'auto', background: 'auto' }, references: [source] };
const signal = new AbortController().signal;

test('routes edits with and without a mask and reads the current session for each request', async () => {
  const send = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ imageUrl: 'result' }));
  let token = 'first';
  const adapter = createDecorationCanvasImages(() => ({ Authorization: `Bearer ${token}` }), send);
  expect(await adapter.execute(request, signal)).toEqual({ dataUrl: 'result' });
  token = 'second';
  await adapter.execute({ ...request, mask }, signal);
  expect(send.mock.calls.map(([url, init]) => [url, init?.headers, JSON.parse(String(init?.body))])).toMatchObject([
    ['/api/ai/generate', { Authorization: 'Bearer first' }, { mode: 'photo', photo: source.dataUrl, prompt: request.prompt }],
    ['/api/ai/edit-room-image', { Authorization: 'Bearer second' }, { image: source.dataUrl, mask: mask.dataUrl, instruction: request.prompt }],
  ]);
});

test('refuses unsupported reference combinations before sending a billable request', async () => {
  const send = vi.fn<typeof fetch>();
  const adapter = createDecorationCanvasImages(() => ({}), send);
  await expect(adapter.execute({ ...request, references: [] }, signal)).rejects.toThrow('请先添加');
  await expect(adapter.execute({ ...request, references: [source, source] }, signal)).rejects.toThrow('仅支持一张');
  expect(send).not.toHaveBeenCalled();
});
