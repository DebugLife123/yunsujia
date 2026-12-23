// Slow-asset regression: no real credentials, project writes or model calls.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
const base = process.env.APP_BASE_URL || 'http://127.0.0.1:5188';
const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || 'msedge'});
try {
  const page = await browser.newPage({viewport:{width:1280,height:900}});
  const id = '00000000-0000-4000-8000-000000000001';
  const asset = name => `/api/v1/projects/${id}/assets/${name}/content`;
  const now = new Date().toISOString();
  const project = {id, name:'慢图测试', spaceType:'住宅', style:'modern', createdAt:now, updatedAt:now,
    tasks:[], materialIds:[], thumbnail:asset('cover'), floorPlanUrl:asset('plan'), versions:[{id:'v1', mode:'photo', createdAt:now, style:'modern', coverImageUrl:asset('cover'), images:[{id:'a',title:'书房',imageUrl:asset('room'),versions:[{id:'edit', imageUrl:asset('edit')}]}]}]};
  await page.addInitScript(() => sessionStorage.setItem('decoration-auth-session', JSON.stringify({accessToken:'test-only', user:{id:'test',accountType:'personal',role:'PERSONAL_USER'}})));
  let releaseCover;
  const gate = new Promise(r => {releaseCover = r});
  const requests = [];
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path.includes('/assets/')) {
      assert.equal(route.request().headers().authorization, 'Bearer test-only');
      if (path === asset('cover')) await gate;
      return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvocAAAAASUVORK5CYII=','base64')});
    }
    return route.fulfill({json:{code:'OK',data:path === '/api/v1/projects' ? [project] : []}});
  });
  await page.goto(base + '/projects',{waitUntil:'domcontentloaded'});
  const tile = page.getByRole('button',{name:'查看项目 慢图测试'});
  await tile.waitFor({timeout:8000}).catch(async error => {console.error(requests, await page.locator('body').innerText()); throw error;});
  await tile.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.project-tile img'));
  await tile.click();
  await page.getByRole('dialog',{name:'慢图测试 项目详情'}).waitFor();
  assert(!requests.includes(asset('edit')) && !requests.includes(asset('plan')));
  assert(!requests.some(p => /material/.test(p)));
  releaseCover();
  await page.waitForFunction(() => document.querySelector('.project-tile img')?.naturalWidth > 0);
  const editLoaded = page.waitForResponse(response => new URL(response.url()).pathname === asset('edit'));
  await page.getByRole('dialog').getByRole('link',{name:'继续编辑',exact:true}).click();
  await page.waitForURL('**/workspace?**');
  await editLoaded;
  await page.waitForFunction(() => [...document.images].some(img => img.src.startsWith('blob:') && img.naturalWidth));
  assert(requests.includes(asset('edit')) && requests.includes(asset('plan')));
  assert.equal(requests.filter(p => p === asset('cover')).length,1);
  console.log('PASS: drawer usable with cover blocked; no eager history/materials; authenticated legacy editor loads selected images and reuses cover');
} finally { await browser.close(); }
