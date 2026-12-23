import { planConnections, planRoutes, zoneDescription, traceGridPath } from './planAnalysis.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultRenderRooms, validProjectName, safeReportFilename } from './scope.ts';
import { buildConceptDocument, normalizedBounds, wrapText } from './document.ts';
import { normalizeReview, unknownReview } from '../designQuality/structureReview.ts';
const pass = normalizeReview({ checks: ['space','walls','openings','connections'].map(key=>({key,status:'pass',evidence:'原图对应结构'})) });
const names=['客厅','餐厅','主卧','次卧1','次卧2','厨房','卫生间','玄关','阳台'];
const rooms=names.map(name=>({name,description:'对应原始户型的房间',status:'identified',bounds:{x:.1,y:.1,width:.2,height:.2}}));
const fixture=()=>({projectName:'滨江壹号·王先生新居',floorPlan:'plan',planAnnotationUrl:'annotated-plan',rooms:rooms.map(r=>({...r})),selectedRooms:['客厅','主卧','次卧1','次卧2'],results:[{name:'全屋总览',imageUrl:'cover',review:pass},...rooms.map(r=>({name:r.name,imageUrl:r.name,review:pass}))],style:{name:'现代自然',palette:['#F4F2ED','#C6A884'],materials:['浅橡木','亚麻'],analysis:'自然质感'}});
test('所有已识别空间默认出图，仅排除独立玄关与未识别空间',()=>{
 assert.deepEqual(defaultRenderRooms(rooms),names.filter(name=>name!=='玄关'));
 assert.deepEqual(defaultRenderRooms([{name:'厨房'},{name:'卫生间'},{name:'阳台'},{name:'餐厅'},{name:'书房'},{name:'走廊'},{name:'玄关'},{name:'入户玄关'},{name:'玄关2'},{name:'玄关区'},{name:'foyer'},{name:'entryway'},{name:'客厅/玄关'},{name:'未知空间',status:'unknown'},{name:'厨房'},{name:'  '}]),['厨房','卫生间','阳台','餐厅','书房','走廊','客厅/玄关']);
 assert.deepEqual(defaultRenderRooms([{name:'厨房'},{name:'玄关'}]),['厨房']);
 assert.deepEqual(defaultRenderRooms([{name:'玄关'},{name:'未知',status:'unknown'}]),[]);
});
test('全空间汇报覆盖餐厅厨卫阳台，每个空间效果图只展示一次，玄关不出独立图',()=>{
 const input=fixture();input.selectedRooms=defaultRenderRooms(input.rooms);
 const doc=buildConceptDocument(input);assert.equal(doc.complete,true);
 for(const name of input.selectedRooms) assert.equal(doc.slides.flatMap(s=>s.elements).filter(e=>e.kind==='image'&&e.src===name).length,1,name);
 assert.ok(!doc.slides.flatMap(s=>s.elements).some(e=>e.kind==='image'&&e.src==='玄关'));
 assert.deepEqual(doc.omitted,['玄关']);
});
test('项目名校验与安全导出文件名',()=>{assert.throws(()=>validProjectName('   '));assert.throws(()=>validProjectName('字'.repeat(61)));assert.equal(validProjectName('  自定义项目  '),'自定义项目');assert.equal(safeReportFilename('王/先生:家'),'王_先生_家_概念汇报');});
test('历史精选三卧室范围仍为九页、封面姓名不被风格替代、鸟瞰复用',()=>{
 const doc=buildConceptDocument(fixture());assert.equal(doc.slides.length,9);assert.equal(doc.complete,true);
 assert.ok(doc.slides[0].elements.some(e=>e.kind==='text'&&e.text.replaceAll('\n','').includes('王先生')));
 assert.equal(doc.slides.flatMap(s=>s.elements).filter(e=>e.kind==='image'&&e.src==='cover').length,2);
 assert.equal(doc.slides.flatMap(s=>s.elements).filter(e=>e.kind==='image'&&e.src==='玄关').length,0);
 for(const slide of doc.slides) assert.ok(slide.elements.some(e=>e.kind==='text'&&e.text.includes('概念示意，非施工依据')));
});
test('已返回图片直接进入概念汇报，保留复核意见，不伪造人工确认',()=>{
 const input=fixture();input.results.find(r=>r.name==='主卧').review=unknownReview();input.results[0].review=unknownReview();
 const doc=buildConceptDocument(input);assert.equal(doc.complete,true);assert.deepEqual(doc.missing,[]);
 assert.ok(doc.slides.flatMap(s=>s.elements).some(e=>e.kind==='image'&&e.src==='主卧'));assert.equal(doc.warnings.length,2);
 assert.equal(input.results[0].review.confirmedAt,undefined);
 input.results[0].imageUrl='';const partial=buildConceptDocument(input);assert.equal(partial.complete,false);assert.ok(partial.missing.includes('全屋总览'));
});
test('四卧室不丢图，追加卧室续页；手动选厨房有自己的页',()=>{
 const input=fixture();input.rooms.push({name:'卧室4',description:'另一卧室'});input.results.push({name:'卧室4',imageUrl:'bed4',review:pass});input.selectedRooms.push('卧室4','厨房');
 const doc=buildConceptDocument(input);assert.equal(doc.slides.length,11);assert.ok(doc.slides.some(s=>s.title.includes('续页')));assert.ok(doc.slides.flatMap(s=>s.elements).some(e=>e.kind==='image'&&e.src==='bed4'));
});
test('没有卧室和公共区时给出说明，不伪造空间图',()=>{
 const input=fixture();input.selectedRooms=['厨房'];const doc=buildConceptDocument(input);assert.equal(doc.slides.length,9);assert.ok(doc.slides[5].elements.some(e=>e.kind==='text'&&e.text.includes('暂无卧室')));
});
test('没有可靠边界不造裁切，非法坐标忽略',()=>{
 assert.equal(normalizedBounds({x:-.2,y:0,width:1,height:1}),undefined);assert.equal(normalizedBounds({x:0,y:0,width:NaN,height:1}),undefined);assert.equal(normalizedBounds(null),undefined);
 const input=fixture();input.rooms=input.rooms.map(r=>({...r,bounds:null}));const doc=buildConceptDocument(input);assert.ok(doc.slides[2].elements.some(e=>e.kind==='image'&&e.src==='annotated-plan'));assert.ok(!doc.slides[2].elements.some(e=>e.kind==='image'&&e.src==='plan'));
});
test('最大长度项目名称与常规内容不越出页面',()=>{
 const input=fixture();input.projectName='项目'.repeat(30);input.style.materials=['材料'.repeat(60)];
 for(const slide of buildConceptDocument(input).slides)for(const e of slide.elements)assert.ok(e.x>=0&&e.y>=0&&e.x+e.w<=1600&&e.y+e.h<=900,`${slide.title} ${e.kind} ${e.y+e.h}`);
});


test('色卡读取风格库的真实颜色值，并保留色彩名称',()=>{
 const input=fixture();input.style.palette=['暖白','橄榄绿'];input.style.paletteColors=['#F1E8D5','#788064'];
 const slide=buildConceptDocument(input).slides.find(s=>s.title.startsWith('材质与家具'));
 assert.ok(slide.elements.some(e=>e.kind==='rect'&&e.color==='#788064'));
 assert.ok(slide.elements.some(e=>e.kind==='text'&&e.text==='橄榄绿'));
 assert.ok(!slide.elements.some(e=>e.kind==='text'&&e.text.includes('暂无色卡')));
});
test('窄栏不把中文句号孤立在下一行',()=>{
 const lines=wrapText('保留原图空间和门窗。',180,20);
 assert.ok(lines.length>1);assert.ok(!lines.some(line=>/^[，。；：！？、]/.test(line)));
 assert.equal(lines.join(''),'保留原图空间和门窗。');
});


test('解析页把内部ID解析为房间名称，过滤不存在的连接，不复制样稿动线',()=>{
 const known=[{id:'r1',name:'玄关',adjacentTo:['r2','r404']},{id:'r2',name:'客厅',adjacentTo:['r3','r4']},{id:'r3',name:'主卧',adjacentTo:[]},{id:'r4',name:'阳台',adjacentTo:[]},{id:'r5',name:'厨房',adjacentTo:['missing']}];
 const graph=planConnections(known);assert.equal(graph.get(known[0]).size,1);
 const routes=planRoutes(known);assert.equal(routes[0].text,'玄关 → 客厅 → 阳台');assert.equal(routes[1].text,'客厅 → 主卧');assert.equal(routes[2].rooms.length,0);
 const input=fixture();input.rooms=known;const doc=buildConceptDocument(input);const text=doc.slides[2].elements.filter(e=>e.kind==='text').map(e=>e.text).join('');
 assert.ok(text.includes('日常动线'));assert.ok(text.includes('厨卫区'));assert.ok(!/\br\d+\b/.test(text));
 assert.ok(!zoneDescription(known,'bedroom').includes('西南'));
});
test('示意路径不能穿过封闭墙线，可经可见开口通行',()=>{
 const blocked=new Uint8Array(49);for(let y=0;y<7;y++)blocked[y*7+3]=1;
 assert.deepEqual(traceGridPath(blocked,7,7,22,26),[]);
 blocked[10]=0;const path=traceGridPath(blocked,7,7,22,26);assert.ok(path.length>0);assert.ok(path.includes(10));assert.ok(path.every(n=>blocked[n]===0));
});

test('缺少解析图时不能用原始黑白图冒充已标注图',()=>{const input=fixture();delete input.planAnnotationUrl;const slide=buildConceptDocument(input).slides[2];assert.ok(!slide.elements.some(e=>e.kind==='image'&&e.src==='plan'));assert.ok(slide.elements.some(e=>e.kind==='text'&&e.text.includes('自动准备')));});

test('公共区爆炸分析紧跟效果页，目录和页码自动更新，不改变原图',()=>{
 const input=fixture();input.publicAnalysisUrl='exploded-public';const doc=buildConceptDocument(input);
 assert.equal(doc.slides.length,10);assert.equal(doc.slides[5].title,'公共区空间爆炸分析');assert.match(doc.slides[6].title,/卧室/);
 assert.ok(doc.slides[5].elements.some(e=>e.kind==='image'&&e.src==='exploded-public'));
 assert.ok(doc.slides[1].elements.some(e=>e.kind==='text'&&e.text.includes('公共区空间爆炸分析')));
 assert.ok(!doc.slides.some(s=>s.elements.some(e=>e.kind==='text'&&e.text==='云速佳 / 全屋概念设计')));
 input.results=input.results.filter(r=>!['客厅','餐厅'].includes(r.name));
 assert.ok(!buildConceptDocument(input).slides.some(s=>s.title==='公共区空间爆炸分析'));
});


test('汇报页面不展示复核状态和待确认文案，但保留内部复核记录',()=>{
 for (const review of [pass, unknownReview('待确认：内部复核长文'), normalizeReview({checks:['space','walls','openings','connections'].map(key=>({key,status:'fail',evidence:'结构复核失败'}))})]) {
  const input=fixture();input.style.materials=[];input.results.forEach(r=>{r.review=review;});
  const doc=buildConceptDocument(input);
  const text=doc.slides.flatMap(s=>s.elements).filter(e=>e.kind==='text').map(e=>e.text).join('\n');
  assert.doesNotMatch(text,/待确认|结构复核|结构不合格|已人工确认|内部复核长文/);
  assert.equal(input.results[0].review,review);
  assert.equal(input.results[0].review.confirmedAt,undefined);
 }
});
