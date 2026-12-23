import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeFloorPlanRequest, normalizedRoomBounds, roomsFrom } from './aiGateway.ts';
const config = {baseUrl:'https://test.invalid', apiKey:'test', visionModel:'vision', imageModel:'image', analysisTimeoutMs:1000};
const box = {x:.1,y:.2,width:.3,height:.4};
const sample = ['阳台','客厅','卧室','厨房','餐厅','卫生间'].map((name,i)=>({id:`r${i+1}`,name,description:`${name}位于客厅附近`,status:'confirmed',evidence:[{type:'label',detail:name}],bounds:null,adjacentTo:[`r${(i+1)%6+1}`]}));
const response = rooms => new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({rooms})}}]}));
async function mocked(fetcher, work) { const old=globalThis.fetch; globalThis.fetch=fetcher; try { await work(); } finally { globalThis.fetch=old; } }
test('normalized coordinates accept numeric strings but reject missing, zero, pixel units and overflow',()=>{
 assert.deepEqual(normalizedRoomBounds({x:'0.1',y:'0.2',width:'0.3',height:'0.4'}),box);
 for(const raw of [null,{},[],{...box,x:''},{...box,x:true},{...box,width:0},{...box,x:.9},{x:10,y:20,width:30,height:40}]) assert.equal(normalizedRoomBounds(raw),null);
});
test('neighbor names in descriptions never steal a room category or produce 客厅2',()=>{
 assert.deepEqual(roomsFrom(JSON.stringify({rooms:sample})).map(r=>r.name),sample.map(r=>r.name));
});
test('房间坐标缺失不再触发额外付费定位请求，标注由独立自动图生图流程完成',async()=>{
 let calls=0;await mocked(async()=>{calls++;return response(sample);},async()=>{const result=await analyzeFloorPlanRequest(config,{floorPlan:'x'});assert.equal(calls,1);assert.ok(result.rooms.every(r=>r.bounds===null));});
});
