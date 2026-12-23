import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
const origin=process.env.CANVAS_BASE || 'http://127.0.0.1:5188';
const browser=await chromium.launch({channel:'msedge',args:['--no-proxy-server']});
try {
 const page=await browser.newPage({viewport:{width:1440,height:1000}}), errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 if (origin.includes('127.0.0.1')) {
   await page.route('**/api/v1/auth/demo/login',r=>r.fulfill({json:{code:'OK',data:{accessToken:'test',user:{id:'qa',accountType:'personal',role:'PERSONAL_USER'}}}}));
 }
 await page.goto(origin+'/login/demo?next=%2Fcanvas',{waitUntil:'domcontentloaded'});
 const frame=page.frameLocator('iframe[title="全屋设计画布工作台"]');
 const cad=frame.getByRole('button',{name:'CAD 平面编辑',exact:true});
 await cad.waitFor({timeout:40000}); await cad.click();
 const inner=frame.frameLocator('iframe[title="CAD 平面编辑"]');
 await inner.getByText('返回项目画布',{exact:true}).first().waitFor({timeout:25000}).catch(async e=>{console.log((await inner.locator('body').innerText()).slice(0,1200),errors);throw e});
 await inner.getByText('返回项目画布',{exact:true}).first().click();
 await cad.waitFor(); await frame.getByRole('button',{name:'新建方案'}).click();
 await page.waitForURL(/\/canvas\/[\w-]+$/); await page.waitForTimeout(400);
 const link=page.url();await page.reload();await cad.waitFor(); assert.equal(page.url(),link);assert.deepEqual(errors,[]);
 console.log('PASS: canvas opens hosted workbench, CAD loads and returns; new project deep link survives reload');
} finally {await browser.close()}
