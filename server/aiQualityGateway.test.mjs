import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createAiGatewayPlugin } from './aiGateway.ts';
const image='data:image/png;base64,aGVsbG8=';
const rooms=[{id:'living',name:'客厅',description:'右侧客厅，有门连接走廊',evidence:[{type:'label',detail:'客厅'}],adjacentTo:['走廊']}];
function json(url,body){return new Promise((resolve,reject)=>{const req=request(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer test-user','Content-Type':'application/json'}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString())}));});req.on('error',reject);if(body)req.write(JSON.stringify(body));req.end();});}
async function scenario(statuses, work){
 const oldFetch=globalThis.fetch;const routes=[];const calls=[];const reviews=[];const settlements=[];const assets=new Map();const counters={};
 globalThis.fetch=async(url,init)=>{
  const path=String(url);
  const response=body=>new Response(JSON.stringify(body),{status:200});
  if(path.endsWith('/auth/me'))return response({data:{id:'alice',displayName:'test',role:'PERSONAL_USER'}});
  if(path.endsWith('/reserve'))return response({data:{id:crypto.randomUUID()}});
  if(path.endsWith('/settle')){settlements.push(JSON.parse(init.body));return response({data:{}});}
  if(path.endsWith('/images/edits')){
   const prompt=String(init.body.get('prompt'));
   const kind=init.body.has('mask') || prompt.includes('本次按修改建议改图')?'edit':prompt.includes('本张只生成“客厅”')?'room':'cover';
   const index=counters[kind]=(counters[kind]||0)+1;
   calls.push({kind,prompt,hasMask:init.body.has('mask'),images:await Promise.all(init.body.getAll('image[]').map(async file=>({name:file.name,text:await file.text()})))});const b64=Buffer.from(`${kind}-${index}`).toString('base64');assets.set(`data:image/png;base64,${b64}`,kind);
   return response({data:[{b64_json:b64}]});
  }
  if(path.endsWith('/chat/completions')){
   const body=JSON.parse(init.body);const content=body.messages[0].content;const kind=assets.get(content[1].image_url.url);
   assert.ok(kind,'review first image is the generated candidate');assert.equal(content[2].image_url.url,image);
   assert.equal(content[1].image_url.detail,'high');assert.match(content[0].text,/图片1是待验收效果图/);
   if(kind==='room'){assert.ok(content.at(-1).image_url.url.includes('base64,'));assert.equal(assets.get(content.at(-1).image_url.url),'cover');assert.match(content[0].text,/同等重要/);assert.match(content[0].text,/先统一依据/);}
   if(kind==='edit' && content.length>3){assert.equal(content.at(-1).image_url.url,'data:image/png;base64,b3ZlcnZpZXc=');assert.match(content[0].text,/同等重要/);}
   const n=reviews.filter(r=>r===kind).length;reviews.push(kind);const status=statuses[kind]?.[n]||statuses[kind]?.at(-1)||'pass';
   const result=status==='malformed'?{status:'pass'}:{checks:['space','walls','openings','connections'].map(key=>({key,status,evidence:`${kind} 图1对照图2${content.length > 3 ? "及图3" : ""}的${key}依据`,location:'右侧门洞',source:'both',suggestion:'核对门洞与走廊的连通，保留其他墙面'})),note:'test review'};
   return response({choices:[{message:{content:JSON.stringify(result)}}]});
  }
  throw Error(`Unexpected request: ${path}`);
 };
 createAiGatewayPlugin({AI_BASE_URL:'http://model.invalid',CODEX2API_API_KEY:'mock',BACKEND_URL:'http://wallet.invalid',CREDIT_GATEWAY_SECRET:'a'.repeat(32)}).configureServer({middlewares:{use(path,handler){routes.push([path,handler]);}}});
 const server=createServer((req,res)=>{const route=routes.find(([path])=>req.url.split('?')[0]===path||req.url.startsWith(path+'/'));if(!route)return res.writeHead(404).end();req.url=req.url.slice(route[0].length)||'/';Promise.resolve(route[1](req,res,()=>res.writeHead(404).end())).catch(e=>res.writeHead(500).end(JSON.stringify({error:String(e)})));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try {await work({base:`http://127.0.0.1:${server.address().port}`,calls,reviews,settlements});}
 finally {await new Promise(resolve=>server.close(resolve));globalThis.fetch=oldFetch;}
}
async function generate(base){
 const start=await json(base+'/api/ai/generate',{mode:'floorplan',style:'modern',floorPlan:image,analysis:'原图结构',rooms,selectedRooms:['客厅']});assert.equal(start.status,202);
 for(let i=0;i<80;i++){await delay(10);const job=await json(`${base}/api/ai/generation-jobs/${start.body.jobId}?summary=1&includeCover=1`);if(['completed','partial','failed'].includes(job.body.status))return job.body;}
 throw Error('job did not finish');
}
test('cover and room each correct once; only final outputs are billed and checkpoint includes evidence',async()=>{
 await scenario({cover:['fail','pass'],room:['fail','pass']},async({base,calls,reviews,settlements})=>{
  const job=await generate(base);assert.equal(job.status,'completed');assert.equal(job.coverReview.correctionAttempts,1);assert.equal(job.rooms[0].review.correctionAttempts,1);
  assert.deepEqual(calls.map(c=>c.kind),['cover','cover','room','room']);assert.equal(reviews.length,4);
  assert.match(job.rooms[0].review.referenceOverviewHash,/^[a-f0-9]{64}$/);assert.equal(job.rooms[0].review.checks[0].location,'右侧门洞');assert.equal(job.rooms[0].review.checks[0].source,'both');
  assert.deepEqual(job.identifiedRooms,rooms);assert.deepEqual(job.selectedRooms,['客厅']);
  await delay(20);assert.equal(settlements.length,1);assert.equal(settlements[0].consumed,200);
 });
});
test('unknown cover and persistently rejected room remain partial; quality rejection is not a network retry',async()=>{
 await scenario({cover:['unknown'],room:['fail','fail','fail']},async({base,calls})=>{
  const job=await generate(base);assert.equal(job.status,'partial');assert.equal(job.coverReview.status,'unverified');assert.equal(job.rooms[0].review.status,'check');
  assert.equal(calls.filter(c=>c.kind==='cover').length,1);assert.equal(calls.filter(c=>c.kind==='room').length,3);
  const retry=await json(`${base}/api/ai/generation-jobs/${job.id}/retry`,{});assert.equal(retry.status,409);
 });
});
test('malformed review never marks a job completed or causes blind image regeneration',async()=>{
 await scenario({cover:['malformed'],room:['malformed']},async({base,calls})=>{const job=await generate(base);assert.equal(job.status,'partial');assert.equal(calls.length,2);assert.equal(job.rooms[0].review.status,'unverified');});
});
test('local edit uses floorplan and overview as references and charges once despite an automatic correction',async()=>{
 await scenario({edit:['fail','pass']},async({base,calls,settlements})=>{
  const result=await json(base+'/api/ai/edit-room-image',{image,mask:image,instruction:'修改墙面颜色',roomName:'客厅',style:'modern',floorPlan:image,overview:'data:image/png;base64,b3ZlcnZpZXc=',room:rooms[0]});
  assert.equal(result.status,200);assert.ok(result.body.review.referenceOverviewHash);
  for(const call of calls){assert.deepEqual(call.images.map(i=>i.name),['room-image.png','floorplan.png','overview.png']);assert.match(call.prompt,/图片2（floorplan）/);assert.match(call.prompt,/图片3（overview）/);}assert.equal(result.body.review.status,'pass');assert.equal(result.body.review.correctionAttempts,1);assert.equal(calls.length,2);
  await delay(20);assert.equal(settlements.length,1);assert.equal(settlements[0].consumed,50);
 });
});
test('local edit without original plan remains pending and never inherits old acceptance',async()=>{
 await scenario({},async({base,calls,reviews})=>{const result=await json(base+'/api/ai/edit-room-image',{image,mask:image,instruction:'将圈选的门补成墙面与周围连接',roomName:'客厅'});assert.equal(result.status,200);assert.match(calls[0].prompt,/填满原门洞/);assert.doesNotMatch(calls[0].prompt,/有结构参考支持/);assert.equal(result.body.review.status,'unverified');assert.equal(calls.length,1);assert.equal(reviews.length,0);});
});

test('explicit empty scope generates only overview and never falls back to kitchen renders',async()=>{
 await scenario({},async({base,calls})=>{
  const start=await json(base+'/api/ai/generate',{mode:'floorplan',style:'modern',floorPlan:image,analysis:'仅厨卫',rooms:[{name:'厨房',description:'厨房'}],selectedRooms:[]});
  assert.equal(start.status,202);
  let job;for(let i=0;i<100;i++){job=(await json(`${base}/api/ai/generation-jobs/${start.body.jobId}`)).body;if(['completed','partial','failed'].includes(job.status))break;await delay(10);}
  assert.equal(job.status,'completed');assert.deepEqual(job.selectedRooms,[]);assert.deepEqual(job.rooms,[]);assert.equal(calls.length,1);assert.equal(calls[0].kind,'cover');
 });
});

test('public analysis edits the supplied room, deduplicates requests and does not bill twice',async()=>{
 await scenario({},async({base,calls,settlements})=>{
  const body={image,roomName:'客厅',style:'现代简约'};
  const responses=await Promise.all([json(base+'/api/ai/public-space-analysis',body),json(base+'/api/ai/public-space-analysis',body)]);
  assert.deepEqual(responses.map(r=>r.status),[200,200]);assert.equal(calls.length,1);assert.equal(settlements.length,0);
  assert.match(calls[0].prompt,/3D立体轴测/);assert.match(calls[0].prompt,/中英文标注/);assert.match(calls[0].prompt,/唯一设计依据/);
  assert.equal((await json(base+'/api/ai/public-space-analysis',{...body,image:'bad'})).status,502);
  assert.equal((await json(base+'/api/ai/public-space-analysis',{...body,roomName:null})).status,400);
 });
});


test('默认按已识别空间逐一出图，包含厨卫餐厅阳台，不生成独立玄关',async()=>{
 await scenario({},async({base,calls})=>{
  const names=['客厅','餐厅','厨房','卫生间','阳台','书房','走廊','主卧','玄关'];
  const start=await json(base+'/api/ai/generate',{mode:'floorplan',style:'modern',floorPlan:image,analysis:'完整户型',rooms:names.map(name=>({name,description:name,status:'identified'}))});
  assert.equal(start.status,202);
  let job;
  for(let i=0;i<100;i++){await delay(10);job=(await json(`${base}/api/ai/generation-jobs/${start.body.jobId}?summary=1&includeCover=1`)).body;if(['completed','partial','failed'].includes(job.status))break;}
  assert.equal(job.status,'completed');assert.deepEqual(job.selectedRooms,names.filter(name=>name!=='玄关'));
  assert.deepEqual(job.rooms.map(room=>room.name).sort(),names.filter(name=>name!=='玄关').sort());
  assert.equal(calls.length,9);
  for(const name of names.filter(name=>name!=='玄关'))assert.equal(calls.filter(call=>call.prompt.includes(`本张只生成“${name}”`)).length,1,name);
  assert.ok(!calls.some(call=>call.prompt.includes('本张只生成“玄关”')));
 });
});

test('房间图始终携带本任务鸟瞰，不以复核状态决定是否采用',async()=>{
 for(const state of ['pass','unknown','fail']) await scenario({cover:[state,state,state]},async({base,calls})=>{
  const job=await generate(base);const overview=Buffer.from(job.cover.split(',')[1],'base64').toString();
  for(const call of calls.filter(c=>c.kind==='room')) {
   assert.equal(call.images[0].text,'hello');assert.equal(call.images.filter(i=>i.name!=='style-reference.jpg').at(-1).text,overview);
  }
  assert.ok(calls.some(c=>c.kind==='room'));
 });
});


test('advice edit sends reference images without a mask, reviews and settles once', async () => {
 await scenario({edit:['fail','pass']}, async ({base,calls,settlements}) => {
  const result = await json(base+'/api/ai/edit-room-image', {editMode:'advice',image,instruction:'依据原始户型修正阳台长度',roomName:'阳台2',floorPlan:image,overview:'data:image/png;base64,b3ZlcnZpZXc=',roomCrop:image});
  assert.equal(result.status,200);
  assert.equal(result.body.review.status,'pass');
  assert.match(result.body.review.checks[0].evidence,/当前效果图对照原始户型图及目标房间户型裁剪图/);
  assert.equal(calls.length,2);
  for (const call of calls) {
   assert.equal(call.hasMask,false);
   assert.deepEqual(call.images.map(i=>i.name),['room-image.png','floorplan.png','room-crop.png','overview.png']);
   assert.match(call.prompt,/不受局部选区限制/);
   assert.doesNotMatch(call.prompt,/严格保持未遮罩区域/);
  }
  await delay(20);assert.equal(settlements.length,1);assert.equal(settlements[0].consumed,50);
 });
});
test('advice edit with missing references and local edit without mask do not call the model', async () => {
 await scenario({}, async ({base,calls}) => {
  for (const editMode of ['advice','local']) {
   const result = await json(base+'/api/ai/edit-room-image',{editMode,image,instruction:'修改结构',roomName:'客厅'});
   assert.notEqual(result.status,200);
  }
  assert.equal(calls.length,0);
 });
});
