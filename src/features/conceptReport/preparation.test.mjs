import test from 'node:test';
import assert from 'node:assert/strict';
import { reportPreparation } from './preparation.ts';
const base = { enabled: true, canStart: true, annotation: false, needsPublic: true, publicAnalysis: false, document: false };
test('完成出图仍需整理汇报，不提前显示完成', () => {
 const result=reportPreparation(base);assert.equal(result.status,'preparing');
 assert.deepEqual(result.steps.map(s=>s.status),['running','waiting','waiting']);
});
test('分析图和文档跟随真实结果依次完成', () => {
 assert.deepEqual(reportPreparation({...base,annotation:true}).steps.map(s=>s.status),['done','running','waiting']);
 assert.deepEqual(reportPreparation({...base,annotation:true,publicAnalysis:true}).steps.map(s=>s.status),['done','done','running']);
 assert.equal(reportPreparation({...base,annotation:true,publicAnalysis:true,document:true}).status,'ready');
});
test('上游失败不会被下游等待掩盖', () => {
 const result=reportPreparation({...base,annotationError:'解析失败'});assert.equal(result.status,'error');assert.equal(result.error,'解析失败');
 assert.deepEqual(result.steps.map(s=>s.status),['error','waiting','waiting']);
});
test('无公共区无需生成公共分析，仍需文档成功才可打开', () => {
 const state={...base,annotation:true,needsPublic:false};
 assert.equal(reportPreparation(state).status,'preparing');assert.equal(reportPreparation(state).steps[1].status,'skipped');
 assert.equal(reportPreparation({...state,document:true}).status,'ready');
});
test('保存等待与失败都不假装在生成分析图', () => {
 assert.deepEqual(reportPreparation({...base,canStart:false}).steps.map(s=>s.status),['waiting','waiting','waiting']);
 assert.equal(reportPreparation({...base,canStart:false,archiveError:'保存失败'}).status,'error');
});
test('文档素材失败可重试，旧结果不能覆盖错误', () => {
 assert.equal(reportPreparation({...base,annotation:true,publicAnalysis:true,documentError:'素材读取失败'}).status,'error');
 assert.equal(reportPreparation({...base,annotation:true,publicError:'分析失败',document:true}).status,'error');
 assert.equal(reportPreparation({...base,enabled:false,document:true}).status,'idle');
});
