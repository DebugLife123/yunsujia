import assert from 'node:assert/strict';
import {test} from 'node:test';
import {roomReferences} from './roomReferences.ts';
for(const crop of [undefined,'crop']) for(const style of [false,true]) test(`图片角色与顺序一致：裁剪${!!crop}，风格${style}`,()=>{
 const r=roomReferences('plan','overview',crop,style);
 assert.deepEqual(r.images,crop?['plan','crop','overview']:['plan','overview']);
 assert.equal(r.names.at(-1),'overview');assert.match(r.prompt,new RegExp(`图片${crop?3:2}（overview）`));
 if(style)assert.match(r.prompt,new RegExp(`图片${crop?4:3}（style-reference）`));
 else assert.ok(!r.prompt.includes('style-reference'));
 assert.match(r.prompt,/同等重要、必须同时满足/);assert.match(r.prompt,/隐藏墙体或剖切/);
 assert.equal(r.prompt.includes('room-crop'),!!crop);
});
