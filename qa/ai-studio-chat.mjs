// API-contract browser regression. Every API call is mocked: no real account,
// model invocation, image generation, credit charge, or production data write.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const root = process.env.APP_BASE_URL || 'http://127.0.0.1:5188';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvocAAAAASUVORK5CYII=', 'base64');
const firstImage = '/api/v1/ai-studio/templates/images/27a0f57b-f41c-4427-95c1-8a329a76e7b4';
const secondImage = '/api/v1/ai-studio/templates/images/4e4d5d9a-9d56-4a0f-a45c-685a2d2945e7';

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => sessionStorage.setItem('decoration-auth-session', JSON.stringify({
    accessToken: 'test-only', user: { id: 'chat-test-user', accountType: 'personal', role: 'PERSONAL_USER' },
  })));
  const sessions = new Map();
  const requests = [];
  let uploadCount = 0;
  let failNext = true;
  let replyCount = 0;
  let releaseUpload;
  let uploadStarted;
  const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
  const uploadPending = new Promise((resolve) => { uploadStarted = resolve; });
  const ok = (route, data) => route.fulfill({ json: { code: 'OK', data } });
  await page.route('**/test-chat-reference.png', (route) => route.fulfill({ contentType: 'image/png', body: png }));
  await page.route((url) => url.pathname.startsWith('/api/'), async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/v1/ai-studio/templates/images/')) return route.fulfill({ contentType: 'image/png', body: png });
    if (path === '/api/v1/ai-studio/images') {
      uploadCount++;
      if (uploadCount === 1) { uploadStarted(); await uploadGate; }
      return ok(route, { url: uploadCount === 1 ? firstImage : secondImage, fileName: `reference-${uploadCount}.png` });
    }
    if (path === '/api/v1/ai-studio/chat') {
      assert.equal(request.headers().authorization, 'Bearer test-only');
      requests.push(request.postDataJSON());
      if (failNext) {
        failNext = false;
        return route.fulfill({ status: 502, json: { code: 'AI_PROVIDER_ERROR', message: '测试用模型暂不可用' } });
      }
      return ok(route, { reply: `模型回复 ${++replyCount}` });
    }
    if (path === '/api/v1/ai-studio/models') return ok(route, { models: ['test-image-model'], defaultModel: 'test-image-model', generationCreditCost: 100 });
    if (path === '/api/v1/ai-studio/sessions') return ok(route, [...sessions.values()]);
    if (path.endsWith('/generation-jobs')) return ok(route, []);
    if (path.startsWith('/api/v1/ai-studio/sessions/')) {
      const id = path.split('/').at(-1);
      if (request.method() === 'PUT') sessions.set(id, request.postDataJSON());
      return ok(route, sessions.get(id));
    }
    return ok(route, []);
  });
  await page.goto(root + '/ai-studio', { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: '描述你的空间想法' }).fill('请分析第一张参考图的布局');
  await page.locator('input[type=file][aria-label="上传参考图片"]').setInputFiles({ name: 'reference.png', mimeType: 'image/png', buffer: png });
  await uploadPending;
  await expect(page.getByRole('button', { name: '发送对话', exact: true })).toBeDisabled();
  assert.equal(requests.length, 0);
  releaseUpload();
  await expect(page.getByRole('button', { name: '发送对话', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '发送对话', exact: true }).click();
  await page.getByRole('button', { name: '重试对话' }).click();
  await expect(page.getByRole('log')).toContainText('模型回复 1');
  assert.deepEqual(requests[0].messages, [{ role: 'user', content: '请分析第一张参考图的布局', imageUrl: firstImage }]);
  assert.deepEqual(requests[1], requests[0], 'first-turn retry sends the same image and question once');

  const send = async (text) => {
    await page.getByRole('textbox', { name: '补充描述' }).fill(text);
    await page.getByRole('button', { name: '发送对话', exact: true }).click();
  };
  await send('保留刚才的布局，风格选自然原木');
  await expect(page.getByRole('log')).toContainText('模型回复 2');
  assert.deepEqual(requests[2].messages, [
    ...requests[0].messages, { role: 'assistant', content: '模型回复 1' },
    { role: 'user', content: '保留刚才的布局，风格选自然原木' },
  ]);

  await page.locator('input[type=file][aria-label="上传参考图片"]').setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByRole('button', { name: '发送对话', exact: true })).toBeEnabled();
  failNext = true;
  await send('和第二张参考图对比');
  await page.getByRole('button', { name: '重试对话' }).click();
  await expect(page.getByRole('log')).toContainText('模型回复 3');
  assert.deepEqual(requests[3].messages, [
    ...requests[2].messages, { role: 'assistant', content: '模型回复 2' },
    { role: 'user', content: '和第二张参考图对比', imageUrl: secondImage },
  ]);
  assert.deepEqual(requests[4], requests[3], 'follow-up retry must not duplicate the latest message');
  await expect.poll(() => [...sessions.values()][0]?.messages.length).toBe(6);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('log')).toContainText('模型回复 3');
  await send('继续解释第一张图');
  await expect(page.getByRole('log')).toContainText('模型回复 4');
  assert.deepEqual(requests[5].messages, [...requests[4].messages,
    { role: 'assistant', content: '模型回复 3' }, { role: 'user', content: '继续解释第一张图' }]);

  // New sessions cannot inherit the prior session's conversation or reference.
  await page.goto(root + '/ai-studio', { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: '描述你的空间想法' }).fill('新的纯文字对话');
  await page.getByRole('button', { name: '发送对话', exact: true }).click();
  await expect(page.getByRole('log')).toContainText('模型回复 5');
  assert.deepEqual(requests[6].messages, [{ role: 'user', content: '新的纯文字对话' }]);

  // A restored/bundled template reference is sent as bytes, never a local URL.
  const saved = structuredClone([...sessions.values()][0]);
  saved.id = 'inline-reference-test';
  saved.messages = [{ who: 'user', text: '原参考图', referenceImage: { url: '/test-chat-reference.png', label: '内置图' } },
    { who: 'assistant', text: '已收到参考图' }];
  sessions.set(saved.id, saved);
  await page.goto(root + '/ai-studio/s/' + saved.id, { waitUntil: 'domcontentloaded' });
  await send('继续分析这张图');
  await expect(page.getByRole('log')).toContainText('模型回复 6');
  assert.equal(requests[7].messages[0].imageUrl, 'data:image/png;base64,' + png.toString('base64'));
  assert.deepEqual(requests[7].messages.slice(1), [{ role: 'assistant', content: '已收到参考图' }, { role: 'user', content: '继续分析这张图' }]);
  assert.deepEqual(errors, []);
  console.log('PASS: upload readiness, first-turn retry, multi-turn text/history images, second image, follow-up retry, reload, session isolation, template bytes; no page errors');
} finally {
  await browser.close();
}
