import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const root = process.env.APP_BASE_URL || 'http://127.0.0.1:5188';
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'});
try {
  for (const width of [1280,390]) {
    const page = await browser.newPage({ viewport:{width,height:850} });
    await page.goto(root, {waitUntil:'domcontentloaded'});
    if (width < 600) await page.getByRole('button',{name:'打开导航'}).click();
    await page.locator('#jyz-trigger-creation').click();
    const menu = page.locator('#jyz-panel-creation');
    assert.deepEqual(await menu.locator('a').evaluateAll(items => items.map(a => a.pathname)), ['/designer-plan','/canvas','/ai-studio']);
    assert.deepEqual(await menu.locator('strong').allTextContents(), ['设计方案工作台HOT','画布','AI对话创作台']);
    assert(await menu.locator('.nav-hot').isVisible());
    await page.close();
  }
  console.log('PASS: desktop and mobile creation menu, routes, labels and HOT');
} finally { await browser.close(); }
