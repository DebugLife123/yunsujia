import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from '@playwright/test';
import { normalizeReview, unknownReview } from '../src/features/designQuality/structureReview.ts';
const out=resolve('test-output/design-quality');await mkdir(out,{recursive:true});
await writeFile(resolve(out,'index.html'),'<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}</style></head><body><div id="root"></div><script type="module" src="/test-output/design-quality/entry.tsx"></script></body></html>');
await writeFile(resolve(out,'entry.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import WorkspacePage from '../../src/pages/WorkspacePage';import {useAppStore} from '../../src/stores/appStore';await useAppStore.getState().loadProjects();createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/workspace?projectId=quality-project']}><WorkspacePage/></MemoryRouter>);`);
const vite=await createServer({configFile:false,root:process.cwd(),cacheDir:resolve(out,'vite-cache'),plugins:[react()],define:{'import.meta.env.VITE_BUSINESS_API_URL':JSON.stringify('/mock-backend')},server:{host:'127.0.0.1',port:0}});await vite.listen();
let browser;let project;let png;let candidateImage;let editReview;let rejectUpload=false;const errors=[];
const review=status=>normalizeReview({checks:['space','walls','openings','connections'].map(key=>({key,status,evidence:status==='fail'?'原图实墙处出现额外门洞':'图纸中的对应结构'})),note:status==='fail'?'有明确门洞错误':status==='unknown'?'门窗受遮挡，请人工对照':'未发现明显结构错误'});
const url=`http://127.0.0.1:${vite.httpServer.address().port}/test-output/design-quality/index.html`;
async function newPage(){
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addInitScript(()=>sessionStorage.setItem('decoration-auth-session',JSON.stringify({accessToken:'test',expiresInSeconds:3600,issuedAt:Date.now(),user:{id:'alice',displayName:'测试',role:'PERSONAL_USER',accountType:'personal'}})));
 await context.route('**/mock-backend/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/content'))return route.fulfill({contentType:'image/png',body:png});
  if(path.endsWith('/assets')&&route.request().method()==='POST'){
   if(rejectUpload){rejectUpload=false;return route.fulfill({status:503,json:{message:'测试：资产上传失败'}});}
   return route.fulfill({json:{data:{id:crypto.randomUUID()}}});
  }
  if(path.endsWith('/projects/quality-project')&&route.request().method()==='PUT'){
   const next=route.request().postDataJSON();assert.ok(next.versions.length,'asset updates must not wipe existing versions');project=next;return route.fulfill({json:{data:project}});
  }
  if(path.endsWith('/projects'))return route.fulfill({json:{data:[project]}});
  return route.fulfill({json:{data:[]}});
 });
 await context.route('**/api/ai/public-space-analysis',route=>route.fulfill({json:{imageUrl:'data:image/png;base64,'+Buffer.concat([png,Buffer.from('analysis')]).toString('base64')}}));
 await context.route('**/api/ai/annotate-floorplan',route=>route.fulfill({json:{imageUrl:candidateImage}}));
 await context.route('**/api/ai/edit-room-image',async route=>{const body=route.request().postDataJSON();assert.ok(body.floorPlan?.startsWith('data:image/'),'edit includes original floorplan');assert.equal(body.room.name,body.roomName);if(body.editMode==='advice')assert.equal(body.mask,undefined);else assert.ok(body.mask);assert.ok(body.overview?.startsWith('data:image/'),'edit includes this project’s overview');return route.fulfill({json:{imageUrl:candidateImage,model:'mock',review:editReview}});});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));return page;
}
async function selectRoom(page,name){await page.getByRole('button',{name:`${name} · 已出图`,exact:true}).click();}
async function edit(page){
 await selectRoom(page,'客厅');await page.getByRole('button',{name:'局部编辑',exact:true}).click();
 const canvas=page.getByLabel('涂抹需要修改的区域');await canvas.waitFor();
 const box=await canvas.boundingBox();await page.mouse.move(box.x+box.width*.4,box.y+box.height*.4);await page.mouse.down();await page.mouse.move(box.x+box.width*.5,box.y+box.height*.5);await page.mouse.up();
 await page.getByRole('textbox',{name:'修改要求'}).fill('墙面改为暖白');await page.getByRole('button',{name:'生成编辑候选'}).click();await page.getByRole('button',{name:'采用此版本',exact:true}).waitFor();
}
try {
 browser=await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'});
 const setup=await browser.newPage();const fixture=await setup.evaluate(()=>{const c=document.createElement('canvas');c.width=800;c.height=600;const ctx=c.getContext('2d');ctx.fillStyle='#f3f5fb';ctx.fillRect(0,0,800,600);ctx.strokeStyle='#56687f';ctx.lineWidth=10;ctx.strokeRect(50,50,700,500);ctx.fillStyle='#283b58';ctx.font='30px sans-serif';ctx.fillText('结构验收测试图',240,300);return c.toDataURL('image/png');});await setup.close();png=Buffer.from(fixture.split(',')[1],'base64');candidateImage=fixture;
 project={id:'quality-project',name:'结构质量测试',spaceType:'户型图全屋设计',style:'modern',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),status:'failed',floorPlanUrl:'/api/v1/projects/quality-project/assets/plan/content',photoUrls:[],materialIds:[],tasks:[],versions:[{id:'quality-version',mode:'floorplan',style:'modern',prompt:'test',createdAt:new Date().toISOString(),analysis:'测试户型',warning:'部分效果图未完成：待确认的复核长文',planAnnotationUrl:'/api/v1/projects/quality-project/assets/annotation/content',coverImageUrl:'/api/v1/projects/quality-project/assets/cover/content',coverReview:review('pass'),identifiedRooms:['客厅','卧室','厨房'].map(name=>({name,description:'原图可见结构'})),selectedRooms:['客厅','卧室','厨房'],images:[['客厅','pass'],['卧室','fail'],['厨房','unknown']].map(([title,status],index)=>({id:`i${index}`,title,imageUrl:`/api/v1/projects/quality-project/assets/room${index}/content`,review:status==='pass'?review(status):{...review(status),manualAttention:true,reviewAttempts:3,correctionAttempts:status==='fail'?2:0,checks:review(status).checks.map(c=>({...c,location:c.key==='connections'?'走廊侧门洞':undefined,source:'both',suggestion:status==='fail'?'移除误开的门洞，恢复实墙':'从门洞正面核对，不补造结构'}))}}))}]};
 let page=await newPage();await page.goto(url);await page.getByRole('button',{name:'查看汇报方案'}).first().waitFor();
 await page.context().grantPermissions(['clipboard-read','clipboard-write']);
 const advice=page.locator('.desk-image-advice');assert.equal(await advice.count(),0,'legacy overview does not acquire new advice');
 await selectRoom(page,'卧室');await advice.getByText('卧室 · 改图建议',{exact:true}).click();
 await advice.locator('li strong').filter({hasText:'走廊侧门洞'}).waitFor();assert.match(await advice.innerText(),/明确不符/);assert.match(await advice.innerText(),/原始户型图与全屋鸟瞰/);
 const prompt=await advice.getByRole('textbox',{name:'修改建议'}).inputValue();assert.ok(prompt.length<=600);assert.match(prompt,/移除误开的门洞/);
 await advice.getByRole('button',{name:'复制修改建议'}).click();await advice.getByText('已复制',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),prompt);
 await advice.getByRole('button',{name:'按建议改图'}).click();assert.equal(await page.locator('.room-editor canvas').count(),0);assert.equal(await page.getByRole('button',{name:'画笔',exact:true}).count(),0);editReview=review('pass');await page.getByRole('button',{name:'按建议生成候选'}).click();await page.getByRole('button',{name:'采用此版本',exact:true}).waitFor();assert.equal(project.versions[0].images.find(i=>i.title==='卧室').review.status,'check');await page.screenshot({path:resolve(out,'advice-candidate.png')});await page.getByRole('button',{name:'调整要求重试',exact:true}).click();await page.screenshot({path:resolve(out,'advice-editor.png')});assert.equal(await page.getByRole('textbox',{name:'修改要求'}).inputValue(),prompt);
 await page.getByRole('button',{name:'关闭编辑器'}).click();
 await selectRoom(page,'厨房');await advice.getByText('厨房 · 改图建议',{exact:true}).click();assert.match(await advice.innerText(),/无法核验/);
 assert.equal(await advice.getByRole('textbox',{name:'修改建议'}).count(),1);
 assert.equal(await page.getByRole('button',{name:'确认并允许纳入汇报'}).count(),0);
 assert.equal(await page.getByRole('checkbox',{name:'我已对照原图核对以上问题，确认没有明显结构错误'}).count(),0);
 await page.getByRole('button',{name:'查看汇报方案'}).first().click();await page.getByRole('heading',{name:'全屋空间概念方案',exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelectorAll('.concept-pages article').length>0);assert.equal(await page.locator('.concept-pages article').count(),11);
 assert.doesNotMatch(await page.locator('.concept-report').innerText(),/结构复核|结构不合格|待确认|自动复核意见/);
 assert.equal(project.versions[0].images.find(i=>i.title==='厨房').review.confirmedAt,undefined);
 await page.getByRole('button',{name:'返回工作台'}).click();
 editReview=review('fail');await edit(page);assert.equal(await page.getByRole('button',{name:'采用此版本',exact:true}).isEnabled(),true);assert.equal(await page.locator('.room-editor-error').count(),0);await page.getByText('AI 复核仍有修改建议，可查看后决定是否采用。',{exact:true}).waitFor();await page.getByRole('button',{name:'关闭编辑器'}).click();
 editReview=unknownReview('编辑后需重新确认');await edit(page);rejectUpload=true;await page.getByRole('button',{name:'采用此版本',exact:true}).click();await page.getByText('测试：资产上传失败',{exact:true}).waitFor();assert.equal(project.versions[0].images.find(i=>i.title==='客厅').review.status,'pass');
 await page.getByRole('button',{name:'采用此版本',exact:true}).click();await page.getByRole('button',{name:'生成编辑候选'}).waitFor();await page.getByRole('button',{name:'关闭编辑器'}).click();
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').review.status,'unverified');assert.equal(project.versions[0].images.find(i=>i.title==='客厅').versions.length,2);
 await page.context().close();page=await newPage();await page.goto(url);await selectRoom(page,'客厅');assert.doesNotMatch(await page.locator('.residential-desk').innerText(),/结构复核|结构不合格|待确认|部分效果图未完成/);await page.getByRole('button',{name:'局部编辑',exact:true}).click();await page.getByRole('button',{name:'恢复',exact:true}).click();await page.getByText('当前采用版本',{exact:true}).waitFor();await page.getByRole('button',{name:'关闭编辑器'}).click();assert.equal(await page.locator('.desk-image-advice').count(),0);assert.doesNotMatch(await page.locator('.residential-desk').innerText(),/待确认|部分效果图未完成|仅包含已验收/);
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').review.status,'pass');
 await selectRoom(page,'卧室');await page.getByText('卧室 · 改图建议',{exact:true}).click();await page.setViewportSize({width:390,height:844});await page.screenshot({path:resolve(out,'rejected-mobile.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.route('**/api/ai/generation-jobs/resume-quality*',async route=>{
  const query=new URL(route.request().url()).searchParams;assert.equal(query.get('afterRooms'),'1');assert.equal(query.get('includeCover'),'0');
  await route.fulfill({json:{id:'resume-quality',requestId:'resume-test',status:'partial',stage:'partial',message:'待确认',completedRooms:2,totalRooms:3,coverReview:unknownReview('总览待确认'),identifiedRooms:project.versions[0].identifiedRooms,selectedRooms:['客厅','卧室','厨房'],rooms:[{name:'卧室',description:'test',imageUrl:'candidate',review:review('fail')}],error:'部分图片未验收'}});
 });
 const resumed=await page.evaluate(async()=>{const {resumeGenerationJob}=await import('/src/services/aiClient.ts');return resumeGenerationJob('resume-quality',{type:'floorplan',cover:'saved-cover',analysis:'saved-analysis',rooms:[{name:'客厅',description:'saved',imageUrl:'saved-room'}]});});
 assert.equal(resumed.cover,'saved-cover');assert.equal(resumed.coverReview.status,'unverified');assert.equal(resumed.rooms[1].review.status,'check');assert.equal(resumed.selectedRooms.length,3);
 await page.setViewportSize({width:1440,height:1000});await selectRoom(page,'卧室');
 const currentAdvice=page.locator('.desk-image-advice');
 if (!(await currentAdvice.evaluate(el=>el.open))) await currentAdvice.locator('summary').click();
 await currentAdvice.getByRole('button',{name:'按建议改图'}).click();await page.setViewportSize({width:390,height:844});await page.screenshot({path:resolve(out,'advice-editor-mobile.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);editReview=review('pass');
 await page.getByRole('button',{name:'按建议生成候选'}).click();await page.getByRole('button',{name:'采用此版本',exact:true}).click();
 await page.getByRole('button',{name:'按建议生成候选'}).waitFor();await page.getByRole('button',{name:'关闭编辑器'}).click();
 assert.equal(project.versions[0].images.find(i=>i.title==='卧室').review.status,'pass');
 assert.equal(project.versions[0].images.find(i=>i.title==='卧室').versions.length,2);
 await page.context().close();page=await newPage();await page.goto(url);await selectRoom(page,'卧室');
 assert.equal(await page.locator('.desk-image-advice').count(),0);
 // A rejected review must not block adoption, restoration, or cross-session persistence.
 editReview={...review('fail'),manualAttention:true,reviewAttempts:3,correctionAttempts:2};
 await edit(page);await page.getByRole('button',{name:'采用此版本',exact:true}).click();
 await page.getByRole('button',{name:'生成编辑候选'}).waitFor();
 const adopted=project.versions[0].images.find(i=>i.title==='客厅');
 assert.equal(adopted.review.status,'check');assert.equal(adopted.review.confirmedAt,undefined);assert.equal(adopted.versions.length,3);
 const adoptedId=adopted.currentVersionId;
 await page.locator('.room-editor-history article').last().getByRole('button',{name:'恢复',exact:true}).click();
 await page.waitForFunction(()=>!document.querySelector('.room-editor-error') && document.querySelectorAll('.room-editor-history button:disabled').length===0);
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').review.status,'pass');
 await page.locator('.room-editor-history article').first().getByRole('button',{name:'恢复',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.room-editor-history article strong')?.textContent==='当前采用版本');
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').currentVersionId,adoptedId);
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').review.status,'check');
 await page.context().close();page=await newPage();await page.goto(url);await selectRoom(page,'客厅');
 await page.getByRole('button',{name:'局部编辑',exact:true}).click();
 assert.equal(await page.locator('.room-editor-history article').count(),3);
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').review.status,'check');
 await page.getByRole('button',{name:'关闭编辑器'}).click();
 await page.locator('.desk-image-advice summary').click();await page.getByRole('button',{name:'按建议改图'}).click();
 await page.getByRole('button',{name:'按建议生成候选'}).click();await page.getByRole('button',{name:'采用此版本',exact:true}).click();
 await page.getByRole('button',{name:'按建议生成候选'}).waitFor();
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').review.status,'check');
 assert.equal(project.versions[0].images.find(i=>i.title==='客厅').versions.length,4);
 assert.deepEqual(errors,[]);console.log('PASS: unmasked advice generation, manual adoption, cross-session advice version history, mobile advice editor, concept report without confirmation, internal reviews preserved without visible review labels, cross-session persistence, non-blocking failed-review adoption and restoration, failed upload safety, edit review invalidation, version restore, mobile layout, incremental task recovery.');
} catch (error) { console.error('Browser errors:',errors); for (const context of browser?.contexts() || []) for (const page of context.pages()) { await page.screenshot({path:resolve(out,'failure.png'),fullPage:true}).catch(()=>{}); console.error((await page.locator('body').innerText()).slice(0,2000)); } throw error; } finally {await browser?.close();await vite.close();}
