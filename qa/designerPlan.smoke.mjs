// Start the local app. Login, designer projects and model responses are fixtures.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
const root = process.env.APP_BASE_URL || 'http://127.0.0.1:5173';
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } }),
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const png = async (color) =>
    sharp({ create: { width: 200, height: 200, channels: 3, background: color } })
      .png()
      .toBuffer();
  const white = await png('white'),
    red = await png('red');
  await page.route('**/api/v1/auth/demo/login', (r) =>
    r.fulfill({
      json: {
        code: 'OK',
        data: {
          accessToken: 'designer-qa',
          expiresInSeconds: 3600,
          user: {
            id: 'designer-qa',
            displayName: '设计者',
            accountType: 'personal',
            role: 'PERSONAL_USER',
          },
        },
      },
    }),
  );
  await page.goto(root + '/login/demo?next=%2Fdesigner-plan');
  await page.getByRole('heading', { name: '户型设计图板' }).waitFor();
  const uploadSettings = page.locator('aside.right');
  assert.equal(await page.locator('.hero').getByRole('button', { name: '上传户型图' }).count(), 0);
  assert.equal(
    await page.locator('.hero').getByRole('button', { name: '开始识读图纸' }).count(),
    0,
  );
  assert.equal(await uploadSettings.getByRole('button', { name: '体验示例流程' }).count(), 0);
  assert.equal(await page.getByText('走廊和玄关保留在鸟瞰中，不单独出图。').count(), 0);
  assert.equal(await page.getByText('识图 1 积分，效果图每次生成 1 积分。').count(), 0);
  await page.getByRole('button', { name: /选择风格 ·/ }).click();
  const dlg = page.getByRole('dialog', { name: '选择空间风格' });
  await dlg.getByRole('button').nth(2).click();
  await page
    .getByLabel('选择户型图', { exact: true })
    .setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: white });
  await page.getByAltText('本地方案图预览').waitFor();
  const startReading = uploadSettings.getByRole('button', { name: '开始识读图纸' });
  assert.ok(await startReading.isEnabled());
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.setViewportSize({ width: 1280, height: 850 });
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    endpoint = `/api/designer-plans/${id}`;
  let offlineStatus = false, statusReads = 0, retryPosts = 0;
  const imageReads = new Map();
  let accepted,
    mask,
    uploaded = white;
  const p = {
    id,
    revision: 'r',
    source: 'source',
    style: '现代',
    phase: 'reading',
    message: '正在识读',
    answers: {},
    candidates: [],
    sheet: {
      rooms: [
        { id: 'r1', label: '客厅', fact: '原图客厅', x: 0.3, y: 0.4 },
        { id: 'r2', label: '走廊', fact: '走廊', x: 0.5, y: 0.4 },
      ],
      questions: [
        {
          id: 'A',
          label: '厨房开口？',
          fact: '核对门洞',
          x: 0.2,
          y: 0.2,
          choices: ['推拉门', '敞口'],
        },
        {
          id: 'B',
          label: '客厅隔断？',
          fact: '核对隔断',
          x: 0.6,
          y: 0.7,
          choices: ['玻璃', '无隔断'],
        },
      ],
    },
  };
  const bird = { subject: '全屋鸟瞰', image: 'bird', attempt: 2, status: 'pass', note: '通过' };
  const room = { subject: '客厅', image: 'room', attempt: 1, status: 'pass', note: '通过' };
  let submitted,
    publicAnalyses = 0,
    annotations = 0;
  await page.route('**/api/designer-plans', (r) => r.fulfill({ json: { id } }));
  for (const path of ['annotate-floorplan', 'public-space-analysis'])
    await page.route('**/api/ai/' + path, (r) => {
      if (path === 'annotate-floorplan') annotations++;
      else if (++publicAnalyses === 1)
        return r.fulfill({ status: 503, json: { error: '分析超时，请重试。' } });
      return r.fulfill({ json: { imageUrl: 'data:image/png;base64,' + white.toString('base64') } });
    });
  await page.route(`**${endpoint}**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/image/')) {
      imageReads.set(path, (imageReads.get(path) || 0) + 1);
      assert.equal(route.request().headers().authorization, 'Bearer designer-qa');
      return route.fulfill({
        contentType: 'image/png',
        body: path.endsWith('/adopted') ? uploaded : white,
      });
    }
    if (path.endsWith('/confirm')) {
      submitted = route.request().postDataJSON();
      p.phase = 'bird';
      p.message = '正在生成鸟瞰';
      return route.fulfill({ json: { id } });
    }
    if (path.endsWith('/retry')) {
      retryPosts++;
      assert.equal(p.retryPhase, 'rooms');
      delete p.retryPhase;
      p.phase = 'rooms';
      p.message = '恢复逐房队列';
      return route.fulfill({ json: { id } });
    }
    if (path.endsWith('/approve')) {
      p.approved = 'bird';
      p.phase = 'rooms';
      p.message = '逐房出图中';
      return route.fulfill({ json: { id } });
    }
    if (path.endsWith('/adopt-edit')) {
      accepted = route.request().postDataJSON();
      uploaded = Buffer.from(accepted.replacement.split(',')[1], 'base64');
      p.candidates[1].image = 'adopted';
      return route.fulfill({ json: { id } });
    }
    statusReads++;
    if (offlineStatus) return route.abort('internetdisconnected');
    return route.fulfill({ json: p });
  });
  await page.route('**/api/ai/edit-room-image', (r) => {
    mask = r.request().postDataJSON().mask;
    return r.fulfill({
      json: { imageUrl: 'data:image/png;base64,' + red.toString('base64'), model: 'fixture' },
    });
  });
  await startReading.click();
  await page.getByAltText('当前版本平面方案图').waitFor();
  await page.getByRole('status', { name: '正在识别图纸' }).waitFor();
  offlineStatus = true;
  await page.getByText(/状态同步暂时中断/).waitFor();
  offlineStatus = false; // No online event: the backoff timer must recover on its own.
  p.phase = 'confirm';
  const right = page.locator('aside.right');
  await right.getByRole('heading', { name: '核对布局疑点' }).waitFor();
  assert.equal(await page.locator('.scanning').count(), 0);
  assert.equal(await right.getByRole('button', { name: '下一题' }).isEnabled(), false);
  await right.getByRole('button', { name: '推拉门' }).click();
  await right.getByRole('button', { name: '下一题' }).click();
  await right.getByLabel('客厅隔断？').fill('实墙');
  await right.getByRole('button', { name: '上一题' }).click();
  assert.equal(await right.getByLabel('厨房开口？').inputValue(), '推拉门');
  await right.getByRole('button', { name: '下一题' }).click();
  await right.getByRole('button', { name: '确认布局并生成鸟瞰' }).click();
  await right.getByText('正在生成鸟瞰').waitFor();
  assert.deepEqual(submitted.answers, { A: '推拉门', B: '实墙' });
  p.candidates.push(bird);
  p.phase = 'decision';
  const strip = page.getByRole('region', { name: '方案预览' });
  await strip.getByRole('button', { name: '全屋鸟瞰 · 已出图' }).click();
  const board = page.locator('.board');
  await board.getByRole('img', {name: '全屋鸟瞰', exact: true}).waitFor();
  await board.getByRole('button', {name:'原图 / 鸟瞰对比'}).click();
  const slider = board.getByRole('slider');
  await slider.focus(); await slider.press('End'); assert.equal(await slider.getAttribute('aria-valuenow'), '100');
  await board.getByRole('button', {name:'原始图纸'}).click();
  await board.getByAltText('当前版本平面方案图').waitFor();
  await strip.getByRole('button', {name:'全屋鸟瞰 · 已出图'}).click();
  await board.getByAltText('全屋鸟瞰', {exact:true}).waitFor();
  assert.equal(imageReads.get(`${endpoint}/image/bird`), 1);
  assert.equal(await strip.getByRole('button', { name: '客厅 · 待返回' }).isEnabled(), false);
  assert.equal(await strip.getByRole('button', { name: /走廊/ }).count(), 0);
  await strip.getByRole('button', { name: '使用这版鸟瞰，进入逐房出图' }).click();
  await right.getByText('逐房出图中').waitFor();
  offlineStatus = true;
  await page.getByText(/状态同步暂时中断/).waitFor();
  offlineStatus = false;
  p.phase = 'blocked';
  p.retryPhase = 'rooms';
  p.message = '模型服务响应超时';
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await right.getByRole('button', { name: '重试当前步骤' }).waitFor();
  assert.equal(retryPosts, 0);
  const stoppedAt = statusReads;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  assert.equal(statusReads, stoppedAt);
  await right.getByRole('button', { name: '重试当前步骤' }).click();
  assert.equal(await page.getByRole('region', { name: '全屋汇报' }).count(), 0);
  await right.getByText('恢复逐房队列').waitFor();
  p.candidates.push(room);
  p.phase = 'done';
  p.message = '逐房队列已完成。';
  await strip.getByRole('button', { name: '客厅 · 已出图' }).waitFor();
  const reportProgress = page.getByRole('region', { name: '汇报准备进度' });
  await reportProgress.waitFor();
  assert.equal(
    await page
      .locator('.dp-report-progress-slot')
      .getByRole('region', { name: '汇报准备进度' })
      .count(),
    1,
  );
  assert.equal(
    await page.locator('.dp-report-area').getByRole('region', { name: '汇报准备进度' }).count(),
    0,
  );
  assert.ok(
    await page
      .locator('.dp-report-progress-slot')
      .evaluate(
        (el) =>
          el.compareDocumentPosition(document.querySelector('.board')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ),
  );
  assert.equal(
    await strip.getByRole('button', { name: '全屋鸟瞰 · 已出图' }).getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(await page.locator('.dp-shell').count(), 0);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'mobile results overflow',
  );
  await page.setViewportSize({ width: 1280, height: 850 });
  await strip.getByRole('button', { name: '客厅 · 已出图' }).click();
  await page.getByRole('button', { name: '重试整理汇报' }).click();
  await page.getByRole('button', { name: '查看汇报方案' }).waitFor();
  await page.getByRole('button', { name: '局部修改' }).click();
  assert.equal(await page.getByRole('button', { name: '圈选', exact: true }).getAttribute('aria-pressed'), 'true');
  const canvas = page.getByLabel('涂抹需要修改的区域');
  await page.waitForFunction(
    () => document.querySelector('.room-editor-image-stack canvas')?.width === 200,
  );
  const rect = await canvas.boundingBox();
  for (const [i, [x, y]] of [
    [0.25, 0.25],
    [0.75, 0.25],
    [0.75, 0.75],
    [0.25, 0.75],
    [0.25, 0.25],
  ].entries()) {
    await page.mouse.move(rect.x + rect.width * x, rect.y + rect.height * y);
    if (i === 0) await page.mouse.down();
  }
  await page.mouse.up();
  await page.getByLabel('修改要求').fill('只将圈中的部分改成红色');
  await page.getByRole('button', { name: '生成编辑候选' }).click();
  await page.getByRole('button', { name: '采用此版本' }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(accepted.image, 'room');
  assert.ok(mask.startsWith('data:image/png;'));
  const raw = await sharp(uploaded).removeAlpha().raw().toBuffer();
  assert.deepEqual([...raw.subarray(0, 3)], [255, 255, 255]);
  const i = (100 * 200 + 100) * 3;
  assert.deepEqual([...raw.subarray(i, i + 3)], [255, 0, 0]);
  await page.waitForFunction(
    () =>
      document.querySelector('.dp-frame img')?.complete &&
      !document.querySelector('.room-editor-image-stack'),
  );
  await page.getByRole('button', { name: '查看汇报方案' }).click();
  const report = page.getByRole('region', { name: '全屋空间概念汇报' });
  await report.getByRole('navigation', { name: '汇报章节' }).waitFor();
  assert.equal(annotations, 1);
  assert.equal(publicAnalyses, 3);
  for (const [name, magic] of [
    ['导出 PPT', 'PK'],
    ['导出 PDF', '%PDF'],
  ]) {
    const dl = page.waitForEvent('download', { timeout: 90000 });
    await report.getByRole('button', { name }).click();
    const file = await dl;
    assert.equal(await file.failure(), null);
    const content = await readFile(await file.path());
    assert.equal(content.subarray(0, magic.length).toString(), magic);
  }
  assert.equal(imageReads.get(`${endpoint}/image/room`), 1);
  await page.reload();
  await board.getByAltText('客厅', {exact:true}).waitFor();
  await page.getByRole('button', { name: '查看汇报方案' }).waitFor();
  assert.equal(annotations, 1);
  assert.equal(publicAnalyses, 3);
  assert.deepEqual(errors, []);
  console.log(
    'PASS: board scan, paged questions, stable filmstrip, mobile width, lasso and adoption, report cache, PPT and PDF',
  );
} finally {
  await browser.close();
}
