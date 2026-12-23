import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, request } from 'node:http';
import { generatePlanAnnotation, createAiGatewayPlugin } from './aiGateway.ts';
const config={baseUrl:'http://model.invalid',apiKey:'vision-key',imageApiKey:'image-key',visionModel:'vision',imageModel:'image',imageTimeoutMs:1000,reviewTimeoutMs:1000};
const floorPlan='data:image/png;base64,YQ==';
const rooms=[{id:'r1',name:'客厅',description:'原图客厅',bounds:null},{id:'r2',name:'卧室',description:'原图卧室',bounds:null}];
const rendered=()=>new Response(JSON.stringify({data:[{b64_json:'YW5ub3RhdGVk'}]}));
async function mocked(fetcher,work){const original=globalThis.fetch;globalThis.fetch=fetcher;try{await work();}finally{globalThis.fetch=original;}}
test('平面解析只调用生图接口，直接使用结果，不调用视觉复核或自动纠图',async()=>{
 const paths=[];
 await mocked(async(url,init)=>{
  paths.push(url);assert.ok(url.endsWith('/images/edits'),'不得调用视觉复核接口');
  assert.equal(init.headers.Authorization,'Bearer image-key');assert.equal(init.body.get('model'),'image');
  assert.ok(init.body.get('image') instanceof Blob);assert.match(init.body.get('prompt'),/不依赖外部坐标/);assert.match(init.body.get('prompt'),/E9DCC8/);
  return rendered();
 },async()=>{assert.equal((await generatePlanAnnotation(config,floorPlan,rooms)).imageUrl,'data:image/png;base64,YW5ub3RhdGVk');assert.equal(paths.length,1);});
});
test('图片接口持续失败最多尝试两次，不伪造成功结果',async()=>{
 let calls=0;await mocked(async url=>{assert.ok(url.endsWith('/images/edits'));calls++;return new Response('',{status:503});},async()=>{await assert.rejects(generatePlanAnnotation(config,floorPlan,rooms));assert.equal(calls,2);});
});
test('临时图片接口故障自动恢复；鉴权失败不重复调用',async()=>{
 let images=0;await mocked(async url=>{assert.ok(url.endsWith('/images/edits'));return ++images===1?new Response('',{status:503}):rendered();},async()=>{await generatePlanAnnotation(config,floorPlan,rooms);assert.equal(images,2);});
 let calls=0;await mocked(async()=>{calls++;return new Response('',{status:401});},async()=>{await assert.rejects(generatePlanAnnotation(config,floorPlan,rooms));assert.equal(calls,1);});
});
test('非法输入不调用模型',async()=>{await mocked(()=>{throw new Error('should not call');},async()=>{await assert.rejects(generatePlanAnnotation(config,'http://other.invalid',rooms),/有效/);});});
function post(port,token,body){return new Promise((resolve,reject)=>{const req=request({host:'127.0.0.1',port,path:'/api/ai/annotate-floorplan',method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})}},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks).toString())}));});req.on('error',reject);req.end(JSON.stringify(body));});}
test('自动标注端点需要登录，合并重复请求，跨账号隔离且没有额外积分操作',async()=>{
 let images=0,wallet=0;const routes=[];
 createAiGatewayPlugin({BACKEND_URL:'http://backend.invalid',AI_BASE_URL:config.baseUrl,CODEX2API_API_KEY:config.apiKey,AI_IMAGE_API_KEY:config.imageApiKey,AI_IMAGE_MODEL:'image',AI_VISION_MODEL:'vision'}).configureServer({middlewares:{use:(path,handler)=>routes.push([path,handler])}});
 const server=createServer((req,res)=>{const route=routes.find(([path])=>path===req.url);route[1](req,res,()=>res.writeHead(404).end());});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{await mocked(async(url,init)=>{if(url.includes('/internal/wallet/')){wallet++;throw new Error('unexpected charge');}if(url.endsWith('/auth/me'))return new Response(JSON.stringify({data:{id:init.headers.Authorization,displayName:'user',role:'PERSONAL_USER'}}));if(url.endsWith('/images/edits')){images++;return rendered();}throw new Error(`unexpected model request: ${url}`);},async()=>{
 const port=server.address().port;const input={floorPlan,rooms};assert.equal((await post(port,null,input)).status,401);assert.equal(images,0);
 const results=await Promise.all([post(port,'a',input),post(port,'a',input)]);assert.ok(results.every(r=>r.status===200),JSON.stringify(results));assert.equal(images,1);await post(port,'a',input);assert.equal(images,1);await post(port,'b',input);assert.equal(images,2);assert.equal(wallet,0);
 });}finally{await new Promise(resolve=>server.close(resolve));}
});

test('上游返回同一张原图也不能通过，自动尝试后明确失败',async()=>{let calls=0;await mocked(async()=>{calls++;return new Response(JSON.stringify({data:[{b64_json:'YQ=='}]}));},async()=>{await assert.rejects(generatePlanAnnotation(config,floorPlan,rooms),/未标注的原图/);assert.equal(calls,2);});});
