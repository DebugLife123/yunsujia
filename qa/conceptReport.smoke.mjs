import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium, expect } from '@playwright/test';
import { normalizeReview } from '../src/features/designQuality/structureReview.ts';
const out=resolve('test-output/concept-report');await mkdir(out,{recursive:true});
await writeFile(resolve(out,'index.html'),'<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="root"></div><script type="module" src="/test-output/concept-report/entry.tsx"></script></body></html>');
await writeFile(resolve(out,'entry.tsx'),`import '../../src/index.css';import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import WorkspacePage from '../../src/pages/WorkspacePage';import{useAppStore}from'../../src/stores/appStore';await useAppStore.getState().loadProjects();createRoot(document.getElementById('root')!).render(<React.StrictMode><MemoryRouter initialEntries={[sessionStorage.getItem('qa-route')||'/workspace']}><WorkspacePage/></MemoryRouter></React.StrictMode>);`);
const vite=await createServer({configFile:false,root:process.cwd(),plugins:[react()],define:{'import.meta.env.VITE_BUSINESS_API_URL':JSON.stringify('/mock-backend')},server:{host:'127.0.0.1',port:0}});await vite.listen();
const url=`http://127.0.0.1:${vite.httpServer.address().port}/test-output/concept-report/index.html`;
let publicAnalysisCalls=0, failPublicAnalysis=false, releasePublicAnalysis;
let publicAnalysisGate=new Promise(resolve=>{releasePublicAnalysis=resolve});
let annotationCalls=0, failAnnotation=false, releaseAnnotation;
let annotationGate=new Promise(resolve=>{releaseAnnotation=resolve});
let failArchiveOnce=true;
let browser,project,analysisCalls=0,generationCalls=0,request,remoteTask,taskCreates=0,failAsset=false;const errors=[],assets=new Map();const checks=normalizeReview({checks:['space','walls','openings','connections'].map(key=>({key,status:'pass',evidence:'测试结构证据'}))});
// Geometry and ids correspond to the supplied 1024px review plan, not a different apartment.
const specs=[
 ['r1','客厅',579,505,305,297,['r5','r10','r9']],
 ['r2','主卧',111,505,261,335,['r5']],
 ['r3','次卧1',111,190,248,234,['r5']],
 ['r4','次卧2',381,502,192,296,['r5']],
 ['r5','餐厅',360,246,318,259,['r1','r2','r3','r4','r6','r7','r8','r9']],
 ['r6','厨房',688,190,194,188,['r5']],
 ['r7','卫生间1',370,190,136,228,['r5']],
 ['r8','卫生间2',111,435,162,145,['r5']],
 ['r9','玄关',678,390,206,115,['r1','r5']],
 ['r10','阳台',580,807,302,88,['r1']],
];
const rooms=specs.map(([id,name,x,y,width,height,adjacentTo])=>({id,name,bounds:{x:x/1024,y:y/1024,width:width/1024,height:height/1024},adjacentTo,status:'identified',description:'按原图中的位置和门窗关系保留格局，配色与材质延续全屋。'}));

const fallback=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=','base64');
async function asset(name){try{return await readFile(resolve('test-output/report-ppt-review-20261130/assets',name));}catch{return fallback;}}
const plan=await asset('floorplan-original.png');const data=async name=>'data:image/'+(name.endsWith('png')?'png':'jpeg')+';base64,'+(await asset(name)).toString('base64');
const annotatedPlan=await data('floorplan-zones.png');
const imageByRoom={'餐厅':annotatedPlan,'厨房':annotatedPlan,'卫生间1':annotatedPlan,'卫生间2':annotatedPlan,'阳台':annotatedPlan,'客厅':await data('living.jpg'),'主卧':await data('master.jpg'),'次卧1':await data('bedroom-north.jpg'),'次卧2':await data('bedroom-south.jpg')};const cover=await data('whole-home-birdseye-v1.png');
async function newPage(route='/workspace'){
 const context=await browser.newContext({viewport:{width:1500,height:1050},acceptDownloads:true});
 await context.addInitScript(({route})=>{Object.defineProperty(globalThis.crypto,'randomUUID',{value:undefined,configurable:true});sessionStorage.setItem('qa-route',route);sessionStorage.setItem('decoration-auth-session',JSON.stringify({accessToken:'test',issuedAt:Date.now(),expiresInSeconds:3600,user:{id:'concept-user',role:'PERSONAL_USER',accountType:'personal'}}));},{route});
 await context.route('**/mock-backend/**',async r=>{
  const path=new URL(r.request().url()).pathname;const method=r.request().method();
  if(path.endsWith('/assets')&&method==='POST'){
   const body=r.request().postDataBuffer();const boundary=r.request().headers()['content-type'].split('boundary=')[1];const begin=body.indexOf(Buffer.from('\r\n\r\n'))+4;const end=body.lastIndexOf(Buffer.from('\r\n--'+boundary));const id=crypto.randomUUID();assets.set(id,body.subarray(begin,end));return r.fulfill({json:{data:{id}}});
  }
  if(path.endsWith('/content')){assert.equal(r.request().headers().authorization,'Bearer test');if(failAsset)return r.fulfill({status:503});const id=path.split('/').at(-2);const bytes=assets.get(id)||plan;return r.fulfill({contentType:bytes[0]===255?'image/jpeg':'image/png',body:bytes});}
  if(/\/projects\/[^/]+$/.test(path)&&method==='PUT'){const next=r.request().postDataJSON();if(failArchiveOnce&&next.versions?.length){failArchiveOnce=false;return r.fulfill({status:503,json:{message:'测试项目保存失败'}});}project=next;return r.fulfill({json:{data:project}});}
  if(path.endsWith('/projects'))return r.fulfill({json:{data:project?[project]:[]}});
  if(path.endsWith('/renders')){taskCreates++;return r.fulfill({json:{data:{id:'concept-task'}}});}
  if(path.includes('/tasks/')&&method==='GET')return r.fulfill({json:{data:remoteTask||{}}});
  if(path.endsWith('/progress')){const update=r.request().postDataJSON();remoteTask={...remoteTask,stage:update.stage,totalRooms:update.totalRooms,...(update.partialResult?{result:update.partialResult}:{})};return r.fulfill({json:{data:{}}});} 
  return r.fulfill({json:{data:{}}});
 });
 await context.route('**/api/ai/analyze-floorplan',r=>{analysisCalls++;assert.equal(r.request().postDataJSON().localizeRooms,undefined);return r.fulfill({json:{analysis:'原图三间卧室、客餐厅及厨卫。',rooms}})});
 await context.route('**/api/ai/public-space-analysis',async r=>{publicAnalysisCalls++;await publicAnalysisGate;const input=r.request().postDataJSON();assert.ok(input.image.startsWith('data:image/'));assert.equal(input.roomName,'客厅');return failPublicAnalysis?r.fulfill({status:502,json:{error:'公共区分析服务暂不可用'}}):r.fulfill({json:{imageUrl:annotatedPlan}})});
 await context.route('**/api/ai/annotate-floorplan',async r=>{annotationCalls++;assert.ok(r.request().postDataJSON().floorPlan.startsWith('data:image/'));await annotationGate;return failAnnotation?r.fulfill({status:502,json:{error:'平面解析模型暂不可用'}}):r.fulfill({json:{imageUrl:annotatedPlan}})});
 await context.route('**/api/ai/generate',r=>{generationCalls++;request=r.request().postDataJSON();return r.fulfill({json:{type:'floorplan',analysis:'全屋概念',cover,coverReview:checks,identifiedRooms:rooms,selectedRooms:request.selectedRooms,rooms:request.selectedRooms.map(name=>({name,description:'概念效果',imageUrl:imageByRoom[name]||imageByRoom['客厅'],review:checks}))}})});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(20000);return page;
}
try{
 browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'});
 let page=await newPage();await page.goto(url);
 const dialog=page.getByRole('dialog');
 await page.getByRole('heading',{name:'设计工作台',exact:true}).waitFor();
 await expect(dialog).toBeHidden();assert.equal(analysisCalls,0);assert.equal(generationCalls,0);
 await page.reload();await page.getByRole('heading',{name:'设计工作台',exact:true}).waitFor();await expect(dialog).toBeHidden();
 const advice=page.getByRole('complementary',{name:'户型图纸上传建议'});
 await expect(advice).toBeVisible();
 await expect(advice.getByRole('heading',{name:'原始户型结构图',exact:true})).toBeVisible();
 await expect(advice.getByRole('heading',{name:'平面家具布置图',exact:true})).toBeVisible();
 await expect(advice).toContainText('房间名称、墙体轮廓和门窗位置');
 await page.screenshot({path:resolve(out,'workspace-upload-guidance-desktop.png')});
 await page.setViewportSize({width:390,height:844});
 await expect(advice).toBeVisible();await expect(dialog).toBeHidden();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
 await page.screenshot({path:resolve(out,'workspace-upload-guidance-mobile.png')});
 await page.setViewportSize({width:1440,height:1000});
 await page.getByRole('button',{name:'上传户型图',exact:true}).first().click();await dialog.waitFor();
 await page.getByRole('button',{name:'关闭上传引导'}).click();await expect(dialog).toBeHidden();
 await page.locator('.card.board').getByRole('button',{name:'上传户型图',exact:true}).click();await dialog.waitFor();
 const centered=async()=>{await dialog.evaluate(e=>Promise.all(e.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))));const b=await dialog.boundingBox(), v=page.viewportSize();assert.ok(Math.abs(b.x+b.width/2-v.width/2)<2);assert.ok(Math.abs(b.y+b.height/2-v.height/2)<2);assert.ok(b.height<=v.height-30);};
 await centered();await page.screenshot({path:resolve(out,'upload-centered.png')});
 await page.setViewportSize({width:390,height:844});await centered();await page.screenshot({path:resolve(out,'upload-mobile.png')});
 await page.setViewportSize({width:1440,height:1000});
 await page.locator('input[type=file]').first().setInputFiles({name:'户型.png',mimeType:'image/png',buffer:plan});
 const start=page.getByRole('button',{name:'确认并分析户型',exact:true});await start.waitFor();assert.equal(await start.isEnabled(),false);
 assert.equal(analysisCalls,0);assert.equal(generationCalls,0);
 await page.getByRole('textbox',{name:'本次方案名称',exact:true}).fill('滨江壹号·王先生新居');
 await centered();await page.screenshot({path:resolve(out,'setup-desktop.png')});
 await page.setViewportSize({width:390,height:844});await centered();assert.equal(await dialog.evaluate(e=>e.scrollWidth>e.clientWidth),false);await page.screenshot({path:resolve(out,'setup-mobile.png')});
 await page.setViewportSize({width:1440,height:1000});
 // Closing and reopening setup must not analyze; confirmation is the only start point.
 await page.getByRole('button',{name:'关闭上传引导'}).click();assert.equal(analysisCalls,0);
 await page.getByRole('button',{name:'生成全屋方案',exact:true}).first().click();
 await start.click();
 assert.equal(await page.getByRole('checkbox').count(),0);
 await page.getByRole('button',{name:'重试整理汇报',exact:true}).first().waitFor();
 assert.equal(annotationCalls,0);assert.equal(generationCalls,1);
 assert.equal(await page.getByRole('button',{name:'查看汇报方案',exact:true}).count(),0);
 await page.getByRole('button',{name:'重试整理汇报',exact:true}).first().click();
 await page.waitForFunction(()=>document.body.textContent.includes('已保存到我的项目'));
 await page.getByText('效果图已生成，正在整理汇报方案',{exact:true}).waitFor();
 await expect(page.getByRole('button',{name:'正在整理汇报方案…',exact:true}).first()).toBeDisabled();
 const preparation=page.getByRole('region',{name:'汇报准备进度'});
 await expect(preparation.locator('[data-state="running"]')).toContainText('平面分区与动线解析');
 await page.screenshot({path:resolve(out,'report-preparing-desktop.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 const prepBox=await preparation.boundingBox(),canvasBox=await page.locator('.card.board').boundingBox();assert.ok(prepBox.y+prepBox.height<=canvasBox.y);
 await page.screenshot({path:resolve(out,'report-preparing-mobile.png'),fullPage:true});
 await page.setViewportSize({width:1440,height:1000});
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await preparation.locator('.report-spin').evaluate(el=>getComputedStyle(el).animationName),'none');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.getByRole('button',{name:'主卧 · 已出图',exact:true}).click();
 assert.equal(await page.locator('.concept-report').count(),0);
 assert.equal(await page.getByRole('button',{name:'查看汇报方案',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:/补充.*动线/}).count(),0);
 await expect.poll(()=>annotationCalls,{timeout:20000}).toBe(1);releaseAnnotation();annotationGate=Promise.resolve();
 await expect.poll(()=>publicAnalysisCalls).toBe(1);
 await expect(preparation.locator('[data-state="running"]')).toContainText('公共空间分析');
 await expect(preparation.locator('[data-state="done"]')).toContainText('平面分区与动线解析');
 await page.evaluate(()=>{
  window.__reportFetch=window.fetch;
  const gate=new Promise(resolve=>{window.__releaseReportAssets=resolve;});
  window.fetch=async(input,init)=>{if(String(input).startsWith('blob:'))await gate;return window.__reportFetch(input,init);};
 });
 releasePublicAnalysis();publicAnalysisGate=Promise.resolve();
 await expect(preparation.locator('[data-state="running"]')).toContainText('汇报素材与页面准备');
 await expect(page.getByRole('button',{name:'正在整理汇报方案…',exact:true}).first()).toBeDisabled();
 assert.equal(await preparation.locator('[data-state="done"]').count(),2);
 await page.evaluate(()=>{window.__releaseReportAssets();window.fetch=window.__reportFetch;});
 await page.getByText('汇报方案已就绪',{exact:true}).waitFor();
 await page.getByText('汇报准备完成，可以查看了',{exact:true}).waitFor();
 assert.equal(await page.locator('.concept-report').count(),0);
 assert.equal(await preparation.locator('[data-state="done"]').count(),3);
 assert.equal(await page.getByRole('button',{name:'导出 PPT',exact:true}).count(),0);
 await page.screenshot({path:resolve(out,'generation-ready.png')});
 await page.getByRole('button',{name:/查看.*汇报/}).first().click();
 await page.getByRole('button',{name:'导出 PPT',exact:true}).waitFor();
 assert.deepEqual(request.selectedRooms,['客厅','主卧','次卧1','次卧2','餐厅','厨房','卫生间1','卫生间2','阳台']);assert.equal(analysisCalls,1);assert.equal(generationCalls,1);assert.equal(project.name,'滨江壹号·王先生新居');assert.equal(project.versions[0].selectedRooms.length,9);assert.equal(project.versions[0].identifiedRooms.length,rooms.length);assert.ok(project.versions[0].planAnnotationUrl.startsWith('/api/v1/projects/'));assert.equal(annotationCalls,1);
 const id=project.id;
 await page.context().close();page=await newPage('/workspace?projectId='+id);await page.goto(url);
 await page.waitForFunction(()=>document.querySelector('input[aria-label="项目名称"]')?.value==='滨江壹号·王先生新居');
 assert.equal(await page.getByRole('textbox',{name:'项目名称',exact:true}).inputValue(),'滨江壹号·王先生新居');
 await page.getByRole('textbox',{name:'项目名称',exact:true}).fill('滨江壹号·评审定稿');await page.getByRole('button',{name:'保存项目名称',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('input[aria-label="项目名称"]').disabled);assert.equal(project.name,'滨江壹号·评审定稿');
 await page.getByRole('button',{name:/查看.*汇报/}).first().click();await page.getByRole('button',{name:'导出 PPT',exact:true}).waitFor();await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='导出 PPT')?.disabled);
 assert.equal(await page.locator('.concept-pages article').count(),15);
 assert.equal(await page.getByText('本页文字与说明',{exact:true}).count(),0);assert.equal(publicAnalysisCalls,1);assert.ok(project.versions[0].publicAnalysis.imageUrl.startsWith('/api/v1/projects/'));
 const slideText=async n=>page.locator(`#concept-page-${n} img`).evaluate(im=>{const svg=new DOMParser().parseFromString(decodeURIComponent(im.src.split(',').slice(1).join(',')),'image/svg+xml');return [...svg.querySelectorAll('text')].map(e=>e.textContent).join(' ')});
 assert.ok((await slideText(11)).includes('公共区空间爆炸分析'));assert.ok(!(await slideText(11)).includes('云速佳 / 全屋概念设计'));
 const planText=await slideText(3);assert.ok(planText.includes('日常动线'));assert.ok(planText.includes('厨卫区'));assert.ok(planText.includes('起居'));assert.ok(!/\br\d+\b/.test(planText));
 assert.ok(!(await slideText(13)).includes('暂无色卡'));
 assert.ok((await slideText(13)).includes('浅木色'));
 await page.locator('#concept-page-3').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'report-plan.png')});
 await page.locator('#concept-page-11').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'report-public-analysis.png')});
 await page.locator('#concept-page-12').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'report-bedrooms.png')});
 for(const [button,ext] of [['导出 PPT','pptx'],['导出 PDF','pdf']]){
  const download=page.waitForEvent('download',{timeout:90000});await page.getByRole('button',{name:button,exact:true}).click();const d=await download;assert.ok(d.suggestedFilename().startsWith('滨江壹号·评审定稿'));await d.saveAs(resolve(out,'workflow-report.'+ext));
 }
 const browserDoc=await page.evaluate(async()=>{
  const images=[...document.querySelectorAll('.concept-pages article > img')];
  return Promise.all(images.map(async im=>{const svg=decodeURIComponent(im.src.split(',').slice(1).join(','));const image=new Image();await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)});const c=document.createElement('canvas');c.width=1600;c.height=900;c.getContext('2d').drawImage(image,0,0);return c.toDataURL('image/png')}));
 });
 for(let i=0;i<browserDoc.length;i++)await writeFile(resolve(out,`page-${String(i+1).padStart(2,'0')}.png`),Buffer.from(browserDoc[i].split(',')[1],'base64'));
 await page.setViewportSize({width:390,height:844});await page.locator('#concept-page-11').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(out,'report-mobile.png')});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.getByRole('button',{name:'返回工作台',exact:true}).click();
 // Preparation now checks assets on the workbench; failed assets never unlock the report.
 await page.context().close();failAsset=true;page=await newPage('/workspace?projectId='+id);await page.goto(url);
 await page.getByRole('button',{name:'重试整理汇报',exact:true}).first().waitFor();
 assert.equal(await page.getByRole('button',{name:'查看汇报方案',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'导出 PPT',exact:true}).count(),0);
 failAsset=false;await page.getByRole('button',{name:'重试整理汇报',exact:true}).first().click();
 await page.getByRole('heading',{name:'汇报方案已就绪',exact:true}).waitFor();
 assert.equal(generationCalls,1);assert.equal(annotationCalls,1);assert.equal(publicAnalysisCalls,1);
 await page.getByRole('button',{name:'查看汇报方案',exact:true}).first().click();
 await expect(page.getByRole('button',{name:'导出 PPT',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'返回工作台',exact:true}).click();await page.context().close();
 page=await newPage('/workspace?projectId='+id);await page.goto(url);await page.getByRole('textbox',{name:'项目名称',exact:true}).waitFor();assert.equal(await page.getByRole('textbox',{name:'项目名称',exact:true}).inputValue(),'滨江壹号·评审定稿');assert.equal(analysisCalls,1);assert.equal(generationCalls,1);
 await page.context().close();
 // Failure/retry preserves existing images, then reopen reuses the saved analysis.
 project={...project,versions:project.versions.map(v=>({...v,publicAnalysis:undefined}))};failPublicAnalysis=true;
 page=await newPage('/workspace?projectId='+id);await page.goto(url);
 await page.getByRole('button',{name:'重试整理汇报',exact:true}).first().waitFor();
 assert.equal(await page.getByRole('button',{name:'查看汇报方案',exact:true}).count(),0);assert.equal(publicAnalysisCalls,2);
 failPublicAnalysis=false;await page.getByRole('button',{name:'重试整理汇报',exact:true}).first().click();
 await page.getByText('汇报方案已就绪',{exact:true}).waitFor();assert.equal(publicAnalysisCalls,3);assert.ok(project.versions[0].publicAnalysis);
 await page.context().close();page=await newPage('/workspace?projectId='+id);await page.goto(url);
 await page.getByText('汇报方案已就绪',{exact:true}).waitFor();assert.equal(publicAnalysisCalls,3);await page.context().close();
 // Legacy versions have no annotated image: automatically prepare even when every bounds is null.
 project={...project,versions:project.versions.map(v=>({...v,planAnnotationUrl:undefined,identifiedRooms:rooms.map(r=>({...r,bounds:null}))}))};
 failAnnotation=true;
 page=await newPage('/workspace?projectId='+id);await page.goto(url);
 await page.getByText('汇报整理暂未完成',{exact:true}).first().waitFor();
 assert.equal(await page.getByRole('button',{name:'查看汇报方案',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:/补充.*动线/}).count(),0);
 assert.equal(project.versions[0].planAnnotationUrl,undefined);assert.equal(generationCalls,1);assert.equal(analysisCalls,1);
 failAnnotation=false;await page.getByRole('button',{name:'重试整理汇报',exact:true}).first().click();
 await page.getByText('汇报方案已就绪',{exact:true}).waitFor();
 assert.equal(annotationCalls,3);assert.equal(generationCalls,1);assert.equal(analysisCalls,1);
 assert.ok(project.versions[0].planAnnotationUrl);assert.ok(project.versions[0].identifiedRooms.every(r=>r.bounds===null));
 await page.getByRole('button',{name:/查看.*汇报/}).first().click();await page.locator('#concept-page-3').waitFor();
 assert.ok(!(await page.locator('.concept-report').textContent()).includes('缺少位置坐标'));
 await page.context().close();page=await newPage('/workspace?projectId='+id);await page.goto(url);
 await page.getByRole('button',{name:/查看.*汇报/}).first().click();await page.locator('#concept-page-3').waitFor();
 assert.equal(annotationCalls,3);assert.equal(analysisCalls,1);assert.equal(generationCalls,1);
 await page.context().close();
 // Old tasks paused at the removed scope step resume using the automatic policy.
 project={...project,id:'recovered-project',versions:[],tasks:[{id:'recovered-task',mode:'floorplan',style:'modern',prompt:'floor plan recognition',status:'generating',stage:'recognizing',startedAt:new Date().toISOString()}]};
 remoteTask={status:'RUNNING',stage:'recognizing',result:{analysis:'已识别八个空间',rooms,selectedRooms:['厨房'],scopeConfirmed:false}};
 page=await newPage('/workspace?projectId=recovered-project&taskId=recovered-task');await page.goto(url);
 await page.getByText('汇报方案已就绪',{exact:true}).waitFor();
 assert.equal(await page.locator('.concept-report').count(),0);
 await page.getByRole('button',{name:/查看.*汇报/}).first().click();
 await page.getByRole('button',{name:'导出 PPT',exact:true}).waitFor();
 await page.waitForFunction(()=>document.body.textContent.includes('已保存到我的项目'));
 assert.deepEqual(request.selectedRooms,['客厅','主卧','次卧1','次卧2','餐厅','厨房','卫生间1','卫生间2','阳台']);assert.equal(request.taskId,'recovered-task');
 assert.equal(generationCalls,2);assert.equal(analysisCalls,1);assert.equal(taskCreates,1);
 await page.context().close();
 // No cached recognition: one explicit retry, then straight through generation to report.
 project={...project,id:'unrecognized-project',versions:[],tasks:[{...project.tasks[0],id:'unrecognized-task',status:'generating',stage:'recognizing'}]};
 remoteTask={status:'RUNNING',stage:'recognizing',result:{}};
 page=await newPage('/workspace?projectId=unrecognized-project&taskId=unrecognized-task');await page.goto(url);
 await page.getByRole('button',{name:'继续生成方案',exact:true}).click();
 await page.getByText('汇报方案已就绪',{exact:true}).waitFor();
 assert.equal(await page.locator('.concept-report').count(),0);
 await page.getByRole('button',{name:/查看.*汇报/}).first().click();
 await page.getByRole('button',{name:'导出 PPT',exact:true}).waitFor();
 await page.waitForFunction(()=>document.body.textContent.includes('已保存到我的项目'));
 assert.deepEqual(request.selectedRooms,['客厅','主卧','次卧1','次卧2','餐厅','厨房','卫生间1','卫生间2','阳台']);assert.equal(request.taskId,'unrecognized-task');
 assert.equal(taskCreates,1);assert.equal(analysisCalls,2);assert.equal(generationCalls,3);
 // Uploading a new plan from a completed project remounts the setup board; the second step must survive it.
 await page.getByRole('button',{name:'返回工作台',exact:true}).click();
 await page.locator('input[type=file]').first().setInputFiles({name:'新户型.png',mimeType:'image/png',buffer:plan});
 await page.getByRole('textbox',{name:'本次方案名称',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'确认并分析户型',exact:true}).isEnabled(),false);
 assert.equal(analysisCalls,2);assert.equal(generationCalls,3);
 assert.deepEqual(errors,[]);console.log('PASS: no automatic upload dialog on entry or reload, both upload buttons open guide, centered upload/setup wizard, explicit confirmation, no auto-navigation, automatic image-model plan annotation with null bounds, pending/failure gates, persistence and no separate charge or manual repair, name required, all identified spaces except entrances, no room selection or image approval, real style palettes, asset failure/retry, no duplicate recognition, selective generation, persistence/reopen, rename, fifteen pages, public-space analysis input/persistence/retry/cache, PPT/PDF download, responsive preview, interrupted task automatic scope without a duplicate task.');
}finally{await browser?.close();await vite.close()}

