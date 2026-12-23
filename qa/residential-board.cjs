// Offline browser acceptance: run against this app's Vite preview. Every API stays in memory.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs'),
  path = require('node:path');
const base = process.env.QA_BOARD_BASE || 'http://127.0.0.1:5229';
const fixture = path.join(__dirname, '../public/reference-design/floorplan-original.webp');
const raw = fs.readFileSync(fixture);
const fixtureImage = (n) =>
  'data:image/webp;base64,' + fs.readFileSync(path.join(path.dirname(fixture), n + '.webp')).toString('base64');
const cover = fixtureImage('floorplan-ai-render-aligned');
const shot = async (page, name) => {
  if (process.env.QA_SCREENSHOTS) {
    fs.mkdirSync(process.env.QA_SCREENSHOTS, { recursive: true });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.screenshot({ path: path.join(process.env.QA_SCREENSHOTS, name + '.png') });
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function run(browser, flow) {
  const ctx = await browser.newContext({
    viewport: flow === 'match' ? { width: 390, height: 844 } : { width: 1440, height: 900 },
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(13000);
  await page.addInitScript(() =>
    sessionStorage.setItem(
      'decoration-auth-session',
      JSON.stringify({
        accessToken: 'qa-only',
        expiresInSeconds: 3600,
        user: { id: 'qa-user', role: 'USER', displayName: '验收', accountType: 'personal' },
      }),
    ),
  );
  const projects = new Map(),
    assets = new Map(),
    rooms = ['客厅', '主卧'].map((name, i) => ({
      name,
      description: name,
      status: 'identified',
      imageUrl: fixtureImage(i ? 'bedroom' : 'hero-interior'),
    }));
  let submits = 0,
    recognitions = 0,
    polls = 0,
    retries = 0,
    job = '',
    allowFinish = false,
    disconnect = false,
    failSave = flow === 'direct',
    body,
    writeCount = 0,
    partial = flow === 'partial';
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (r) => {
    const q = r.request(),
      url = new URL(q.url()),
      u = url.pathname,
      m = q.method();
    if (url.protocol === 'data:' || url.protocol === 'blob:') return r.continue();
    if (url.origin !== base) return r.abort();
    if (!u.startsWith('/api/')) return r.continue();
    if (u.startsWith('/api/ai/')) {
      let json;
      if (u.endsWith('/analyze-floorplan')) {
        recognitions++;
        await sleep(650);
        json = {
          analysis: '空间识别验收',
          rooms: rooms.map(({ name, description, status }) => ({ name, description, status })),
        };
      } else if (u.endsWith('/generate')) {
        body = q.postDataJSON();
        job = body.taskId;
        submits++;
        json = { jobId: job };
      } else if (u.endsWith('/retry')) {
        retries++;
        partial = false;
        json = {};
      } else if (u.includes('/generation-jobs/')) {
        polls++;
        if (disconnect) return r.fulfill({ status: 503, json: { message: 'fixture outage' } });
        const final = allowFinish;
        const n = final && !partial ? 2 : 1;
        json = {
          id: job,
          requestId: job,
          status: final ? (partial ? 'partial' : 'completed') : 'running',
          stage: final ? 'completed' : 'room-generation',
          message: 'fixture',
          completedRooms: n,
          totalRooms: 2,
          rooms: rooms.slice(+(url.searchParams.get('afterRooms') || 0), n),
          cover: (final || flow === 'direct') && url.searchParams.get('includeCover') === '1' ? cover : undefined,
          failedRooms: partial && final ? ['主卧'] : [],
          error: partial && final ? '主卧未返回' : undefined,
          updatedAt: new Date().toISOString(),
        };
      } else throw Error(u);
      return r.fulfill({ json });
    }
    let data = [];
    if (u.endsWith('/submissions/public'))
      data = [
        {
          id: 'qa',
          title: '测试中古住宅',
          description: '验收',
          submitterType: 'BUSINESS',
          style: 'mid-century',
          images: [{ id: 'ref', position: 0 }],
          materials: [],
        },
      ];
    else if (u.includes('/images/ref'))
      return r.fulfill({
        contentType: 'image/webp',
        body: fs.readFileSync(path.join(path.dirname(fixture), 'hero-interior.webp')),
      });
    else if (u.endsWith('/projects') && m === 'GET') data = [...projects.values()];
    else if (/\/projects\/[^/]+$/.test(u) && m === 'PUT') {
      data = q.postDataJSON();
      projects.set(data.id, data);
    } else if (u.endsWith('/renders')) data = { id: require('node:crypto').randomUUID() };
    else if (u.endsWith('/assets') && m === 'POST') {
      data = { id: 'asset' + assets.size };
      assets.set(data.id, raw);
    } else if (u.endsWith('/content')) return r.fulfill({ contentType: 'image/webp', body: raw });
    else if (/\/(finish|failure)$/.test(u)) {
      writeCount++;
      await sleep(900);
      if (failSave) {
        failSave = false;
        return r.fulfill({ status: 503, json: { message: '验收：模拟保存失败' } });
      }
    } else if (u.includes('/tasks/') && m === 'GET') data = { status: 'RUNNING', stage: 'room-generation', result: {} };
    return r.fulfill({ json: { code: 'OK', data } });
  });
  try {
    await page.goto(base + (flow === 'match' ? '/inspiration' : '/workspace'));
    if (flow === 'match') {
      const c = page.locator('.ig-card').filter({ hasText: '测试中古住宅' });
      const chooser = page.waitForEvent('filechooser');
      await c.getByRole('button', { name: '生同款' }).click();
      await (await chooser).setFiles(fixture);
    } else {
      await page.getByRole('button', { name: '更换风格' }).waitFor();
      if (flow === 'direct') await shot(page, 'desktop-upload');
      await page.getByRole('button', { name: /^选择风格 ·/ }).click();
      const choice = page.locator('dialog .styles button[aria-pressed="false"]').last();
      const label = await choice.locator('span').innerText();
      await choice.click();
      await page.getByRole('button', { name: `选择风格 · ${label}` }).waitFor();
      await page.getByRole('button', { name: '更换风格' }).click();
      assert((await page.locator('dialog [aria-pressed="true"]').innerText()).includes('已选'));
      await page.keyboard.press('Escape');
      await page.locator('input[type=file]').setInputFiles(fixture);
      await page.getByRole('button', { name: '开始生成' }).first().click();
    }
    const slider = page.getByRole('slider');
    if (flow === 'direct') {
      await page.locator('.scanning').waitFor();
      await slider.waitFor();
      assert.equal(await slider.getAttribute('aria-valuenow'), '50');
      await slider.press('ArrowRight');
      assert.equal(await slider.getAttribute('aria-valuenow'), '52');
      assert.equal(await page.locator('.scanning').count(), 0);
      assert.equal(await page.locator('.timeline .current').count(), 1);
    } else {
      await page.locator('.desk-sheet.room').waitFor();
      assert.equal(await page.locator('.desk-sheet.room').getAttribute('alt'), '客厅');
    }
    assert(!(await page.getByRole('button', { name: '查看完整汇报' }).count()));
    if (flow === 'resume') {
      await page.reload();
      await page.locator('.desk-sheet.room').waitFor();
    }
    if (flow === 'direct') await shot(page, 'desktop-generating');
    if (flow !== 'direct') await page.getByRole('button', { name: '客厅 · 已出图' }).click();
    if (flow === 'reconnect') {
      disconnect = true;
      const reconnect = page.getByRole('button', { name: '重新连接' });
      await reconnect.waitFor();
      assert.equal(await page.locator('.desk-sheet.room').getAttribute('alt'), '客厅');
      disconnect = false;
      await reconnect.click();
    }
    allowFinish = true;
    const view = page.getByRole('button', { name: '查看完整汇报' }).first();
    await view.waitFor();
    assert(await view.isEnabled());
    if (flow === 'direct') assert.equal(await slider.getAttribute('aria-valuenow'), '52');
    else assert.equal(await page.locator('.desk-sheet.room').getAttribute('alt'), '客厅');
    assert.equal(await page.locator('.timeline .done').count(), flow === 'partial' ? 2 : 4);
    await page.getByRole('button', { name: '全屋总览 · 已出图' }).click();
    await slider.waitFor();
    await page.getByRole('button', { name: '上一张', exact:true }).click();
    assert.equal(await page.locator('.desk-sheet.room').getAttribute('alt'), flow === 'partial' ? '客厅' : '主卧');
    await page.getByRole('button', { name: '下一张', exact:true }).click();
    await slider.waitFor();
    const effect = page.getByRole('button', { name: '效果', exact: true });
    await effect.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await effect.click();
    assert.equal(await page.locator('.desk-sheet.cover').getAttribute('alt'), '全屋总览');
    await page.getByRole('button', { name: '对照', exact: true }).click();
    await page.getByRole('slider').waitFor();
    await page.getByRole('button', { name: '视图复位' }).click();
    assert.equal(await slider.getAttribute('aria-valuenow'), '50');
    if (flow === 'direct') {
      await page.getByRole('button', { name: '客厅 · 已出图' }).click();
      await shot(page, 'desktop-complete');
    }
    const timing = await page.evaluate((id) => {
      const t = (k) => performance.getEntriesByName(`report:${id}:${k}`).at(-1)?.detail.timestamp;
      return t('preview-interactive') - t('result-received');
    }, job);
    assert(timing >= 0 && timing < 2000);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (flow === 'match') await shot(page, 'mobile-complete');
    await view.click();
    await page.locator('#report-overview').waitFor();
    if (flow === 'direct') {
      await page.getByRole('button', { name: '重试保存' }).click();
    }
    await page.getByText('已保存到我的项目', { exact: true }).waitFor();
    await page.getByRole('button', { name: '返回工作台' }).click();
    if (flow === 'partial') {
      await page.getByRole('button', { name: '仅重试主卧' }).click();
      await page.getByRole('button', { name: '主卧 · 已出图' }).waitFor();
      assert.equal(retries, 1);
    }
    if (flow === 'match') {
      assert.equal(body.style, 'mid-century');
      assert(body.styleReferenceImage.startsWith('data:image/'));
    }
    assert.equal(submits, 1);
    assert.equal(recognitions, 1);
    if (flow === 'direct') {
      await page.reload();
      await view.waitFor();
      await page.getByRole('button', { name: '客厅 · 已出图' }).click();
      await page.getByRole('button', { name: '局部编辑' }).click();
      await page.getByRole('dialog').waitFor();
    }
    assert.deepEqual(errors, []);
    console.log(flow, 'PASS', timing + 'ms', { submits, recognitions, polls, retries, writeCount });
  } catch (e) {
    console.error(flow, page.url(), (await page.locator('body').innerText()).slice(-1700));
    throw e;
  } finally {
    await ctx.close();
  }
}
(async () => {
  const b = await chromium.launch({ channel: 'chrome' });
  try {
    for (const f of process.argv.slice(2).length
      ? process.argv.slice(2)
      : ['direct', 'match', 'resume', 'partial', 'reconnect'])
      await run(b, f);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
