// Browser smoke. Local preview uses an in-memory demo session; live mode only opens existing pages.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.BRAND_BASE || 'http://127.0.0.1:5229';
(async () => {
  const browser = await chromium.launch({channel:'chrome'});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => {
      window.intros = 0;
      document.addEventListener('animationstart', e => { if (e.animationName === 'jy-screen') window.intros++; });
    });
    if (!process.env.BRAND_BASE) await page.route('**/api/**', r => r.fulfill({json:{code:'OK', data:
      r.request().url().endsWith('/auth/demo/login') ? {accessToken:'qa-only', expiresInSeconds:3600,user:{id:'qa-user',role:'USER',displayName:'验收',accountType:'personal'}} : []}}));
    let modelCalls = 0;
    page.on('request', r => {if(r.url().includes('/api/ai/')) modelCalls++;});
    const settled = async n => {
      await page.waitForFunction(n => window.intros === n && getComputedStyle(document.querySelector('#jyz-transition')).visibility === 'hidden', n);
    };
    await page.goto(base + '/login?next=/workspace');
    await settled(1);
    assert.equal(await page.locator('.rl-home .jyz-mark').count(),1);
    await page.getByRole('link',{name:'返回官网'}).click();
    await settled(2);
    await page.reload();
    await settled(1);
    await page.goto(base + '/login?next=/workspace');
    await settled(1);
    await page.locator('a[href*="/login/demo"]').click();
    await page.waitForURL('**/workspace');
    await settled(2);
    await page.getByRole('link',{name:'云速佳首页'}).click();
    await settled(3);
    const enter = async path => {
      await page.locator('.jyz-header button').filter({hasText:'AI创作'}).first().click();
      await page.locator(`.jyz-header a[href="${path}"]:visible`).first().click();
    };
    await enter('/designer-plan');
    await settled(4);
    await enter('/canvas');
    await settled(5);
    await page.locator('.canvas-page-mark .jyz-mark').waitFor();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.reload();
    await page.locator('.canvas-page-mark').waitFor();
    await page.waitForFunction(() => getComputedStyle(document.getElementById('jyz-transition')).visibility==='hidden');
    assert.equal(await page.evaluate(()=>window.intros),0);
    assert.equal(modelCalls,0);
    console.log('PASS: cold load, reload, return home, demo login to workspace once, workspace, canvas, reduced motion; no model requests');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
