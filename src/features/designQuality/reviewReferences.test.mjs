import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeReviewReferences } from './reviewReferences.ts';
test('review-time roles resolve optional crop numbering without guessing', () => {
  assert.equal(describeReviewReferences('图1对照图片2与图3', ['当前效果图', '原始户型图', '全屋鸟瞰']), '当前效果图对照原始户型图与全屋鸟瞰');
  assert.equal(describeReviewReferences('图3及图4', ['当前效果图', '原始户型图', '目标房间户型裁剪图', '全屋鸟瞰']), '目标房间户型裁剪图及全屋鸟瞰');
  assert.match(describeReviewReferences('图3'), /请对照户型局部与全屋鸟瞰确认/);
});
