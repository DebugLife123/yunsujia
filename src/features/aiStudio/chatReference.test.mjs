import test from 'node:test';
import assert from 'node:assert/strict';
import { readAiStudioChatImage } from './chatReference.ts';

const path = '/api/v1/ai-studio/templates/images/27a0f57b-f41c-4427-95c1-8a329a76e7b4';
const origin = 'https://studio.example';

test('stored upload and restored image URLs become local asset paths without downloading', async (t) => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('stored assets must be read by the backend'); });
  for (const url of [path, origin + path]) assert.equal(await readAiStudioChatImage(url, origin, ''), path);
  assert.equal(await readAiStudioChatImage('http://localhost:8091' + path, origin, 'http://localhost:8091'), path);
  assert.equal(await readAiStudioChatImage(path, origin, 'http://localhost:8091'), path);
  assert.equal(await readAiStudioChatImage('data:image/png;base64,AQID', origin, ''), 'data:image/png;base64,AQID');
});

test('bundled template images and browser blobs are sent as actual image data', async (t) => {
  const urls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    urls.push(url.toString());
    return new Response(new Blob(['test-image'], { type: 'image/webp' }));
  });
  const original = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: class {
    async readAsDataURL(blob) {
      this.result = `data:${blob.type};base64,${Buffer.from(await blob.arrayBuffer()).toString('base64')}`;
      this.onload();
    }
  } });
  try {
    for (const url of ['/assets/template.webp', 'blob:https://studio.example/image']) {
      assert.equal(await readAiStudioChatImage(url, origin, ''), 'data:image/webp;base64,dGVzdC1pbWFnZQ==');
    }
    assert.deepEqual(urls, [origin + '/assets/template.webp', 'blob:https://studio.example/image']);
  } finally {
    if (original) Object.defineProperty(globalThis, 'FileReader', original);
    else delete globalThis.FileReader;
  }
});

test('failed or invalid reference images reject rather than silently send text only', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('missing', { status: 404 }));
  await assert.rejects(readAiStudioChatImage('/missing.webp', origin, ''), /读取对话参考图片失败/);
  await assert.rejects(readAiStudioChatImage('', origin, ''), /读取对话参考图片失败/);
  globalThis.fetch = async () => new Response('not an image', { headers: { 'Content-Type': 'text/plain' } });
  await assert.rejects(readAiStudioChatImage('/wrong.png', origin, ''), /PNG、JPG 或 WebP/);
  globalThis.fetch = async () => new Response(new Blob([], { type: 'image/png' }));
  await assert.rejects(readAiStudioChatImage('/empty.png', origin, ''), /PNG、JPG 或 WebP/);
  globalThis.fetch = async () => new Response(new Blob([new Uint8Array(10 * 1024 * 1024 + 1)], { type: 'image/png' }));
  await assert.rejects(readAiStudioChatImage('/large.png', origin, ''), /不超过 10 MB/);
});

test('an unrelated origin is never mistaken for an application asset', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('not an image'));
  await assert.rejects(readAiStudioChatImage('https://other.example' + path, origin, ''), /PNG、JPG 或 WebP/);
  assert.equal(fetch.mock.callCount(), 1);
});
