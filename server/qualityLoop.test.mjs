import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateReviewedImage } from './qualityLoop.ts';
import { normalizeReview, unknownReview, confirmReview, isReviewAccepted, reportQuality, reviewKeys } from '../src/features/designQuality/structureReview.ts';
const review = status => normalizeReview({checks: reviewKeys.map(key => ({key,status,evidence:'对照原图的可见结构'}))});

test('malformed, incomplete, duplicate and legacy reviews cannot silently pass', () => {
  assert.equal(normalizeReview({status:'pass'}).status,'unverified');
  assert.equal(normalizeReview({checks:[{key:'space',status:'pass',evidence:'yes'}]}).status,'unverified');
  assert.equal(normalizeReview({checks:[...review('pass').checks,{key:'walls',status:'pass',evidence:'duplicate'}]}).status,'unverified');
  assert.equal(isReviewAccepted({status:'pass',note:'legacy'}),false);
  assert.equal(isReviewAccepted(review('pass')),true);
  assert.equal(isReviewAccepted(confirmReview(unknownReview())),true);
  assert.throws(()=>confirmReview(review('fail')));
  assert.equal(isReviewAccepted({...review('fail'),confirmedAt:'2026-11-30'}),false);
});
test('unknown and unavailable reviews never redraw', async () => {
  for (const inspect of [async()=>review('unknown'),async()=>{throw Error('offline');}]) {
    let calls=0;
    const result=await generateReviewedImage(async()=>({imageUrl:`image-${++calls}`}),inspect);
    assert.equal(calls,1); assert.equal(result.review.status,'unverified');
  }
});
test('最多两次纠正、三次复核，保留最新证据与逐轮历史', async () => {
 for (const finalStatus of ['pass','fail','unknown']) {
  const prompts=[];let checks=0;
  const result=await generateReviewedImage(async prompt=>{prompts.push(prompt);return {imageUrl:`image-${prompts.length}`};},async()=>review(++checks<3?'fail':finalStatus));
  assert.equal(prompts.length,3);assert.match(prompts[1],/walls/);assert.match(prompts[2],/同等重要/);
  assert.equal(checks,3);assert.equal(result.review.correctionAttempts,2);assert.equal(result.review.reviewAttempts,3);
  assert.equal(result.review.attemptHistory.length,3);assert.equal(result.review.manualAttention,finalStatus!=='pass');
  assert.equal(result.imageUrl,'image-3');
 }
});
test('第一轮或第二轮通过立即结束',async()=>{
 for(const stop of [1,2]){let images=0,checks=0;const result=await generateReviewedImage(async()=>({imageUrl:`i-${++images}`}),async()=>review(++checks===stop?'pass':'fail'));
 assert.equal(images,stop);assert.equal(checks,stop);assert.equal(result.review.manualAttention,false);}
});
test('连续不可核验只复核同一张图三次，不盲目重绘',async()=>{
 let images=0,checks=0;const result=await generateReviewedImage(async()=>({imageUrl:`i-${++images}`}),async()=>{checks++;return unknownReview();});
 assert.equal(images,1);assert.equal(checks,3);assert.equal(result.review.correctionAttempts,0);assert.equal(result.review.manualAttention,true);
});
test('第二次纠正接口失败保留上一张图和对应意见，不错配证据',async()=>{
 let images=0,checks=0;const result=await generateReviewedImage(async()=>{if(++images===3)throw Error('offline');return{imageUrl:`i-${images}`};},async()=>{checks++;return review('fail');});
 assert.equal(result.imageUrl,'i-2');assert.equal(checks,2);assert.equal(result.review.correctionAttempts,2);assert.match(result.review.stopReason,/最近一次/);
});
test('correction failure keeps original rejected candidate and does not retry again',async()=>{
  let calls=0;
  const result=await generateReviewedImage(async()=>{if(++calls===2)throw Error('failed');return{imageUrl:'original'};},async()=>review('fail'));
  assert.equal(calls,2);assert.equal(result.imageUrl,'original');assert.equal(isReviewAccepted(result.review),false);
});
test('report excludes rejected and unknown rooms, preserves missing scope, and requires accepted cover',()=>{
  const results=[{name:'全屋总览',imageUrl:'c',review:review('pass')},{name:'客厅',imageUrl:'l',review:review('pass')},{name:'卧室',imageUrl:'b',review:review('fail')},{name:'厨房',imageUrl:'k',review:unknownReview()}];
  const quality=reportQuality(results,['客厅','卧室','厨房','阳台']);
  assert.equal(quality.canReport,true);assert.equal(quality.complete,false);
  assert.deepEqual(quality.rooms.map(r=>r.name),['客厅']);assert.deepEqual(quality.missing,['卧室','厨房','阳台']);
  assert.equal(reportQuality([{...results[0],review:unknownReview()},...results.slice(1)],['客厅']).canReport,false);
  assert.equal(reportQuality(results.slice(0,2),['客厅']).complete,true);
  assert.equal(reportQuality(JSON.parse(JSON.stringify(results)),['客厅','卧室','厨房']).complete,false);
});

test('project list does not treat the existence of a version as whole-home completion',async()=>{
  const {deriveProjectStatus}=await import('../src/utils/projectStatus.ts');
  const version={mode:'floorplan',coverImageUrl:'cover',coverReview:review('pass'),images:[{title:'客厅',imageUrl:'room',review:unknownReview()}],selectedRooms:['客厅']};
  assert.equal(deriveProjectStatus({tasks:[],versions:[version]}),'failed');
  version.images[0].review=confirmReview(version.images[0].review);
  assert.equal(deriveProjectStatus({tasks:[],versions:[version]}),'completed');
  version.selectedRooms.push('卧室');
  assert.equal(deriveProjectStatus({tasks:[],versions:[version]}),'failed');
});
