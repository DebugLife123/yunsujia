import { isCirculation, finalOutputs } from './designerOutputs.ts';
import sharp from 'sharp';
import { cropReference, parseShot, roomPrompt } from './designerRoomShot.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readPrompt, sheetFrom, designerReviewFrom, designerPlanApi } from './designerPlan.ts';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

test('recognition requires positioned evidence, not a room guess', () => {
  const room = { label: '主卫', fact: '坐便紧邻主卫外窗', x: 0.4, y: 0.6 };
  assert.equal(sheetFrom(JSON.stringify({ rooms: [room], questions: [] })).rooms[0].id, 'R1');
  assert.throws(() => sheetFrom(JSON.stringify({ rooms: [{ ...room, x: 2 }], questions: [] })));
  assert.throws(() => sheetFrom('{"rooms":[],"questions":[]}'));
});

test('review parser accepts fenced or prose-wrapped JSON and rejects malformed severity', () => {
  const parsed = designerReviewFrom('说明文字\n```json\n{"status":"fail","severity":"major","view":"overhead","orientation":"mirrored","confidence":0.99,"issues":[{"type":"structure","location":"客厅","evidence":"墙体被移除","fix":"恢复墙体"}]}\n```');
  assert.equal(parsed.status, 'fail');
  assert.equal(parsed.severity, 'major');
  assert.equal(parsed.view, 'overhead');
  assert.equal(parsed.orientation, 'mirrored');
  assert.equal(parsed.issues[0].fix, '恢复墙体');
  const prose = designerReviewFrom('下面给出结果：{"status":"pass","severity":"none","view":"eye_level","confidence":0.95,"issues":[]}。');
  assert.equal(prose.status, 'pass');
  assert.equal(prose.view, 'eye_level');
  assert.throws(() => designerReviewFrom('{"status":"fail","severity":"catastrophic"}'));
});

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function planFixture(t, mode = 'plain', reviewMode = 'pass') {
  const renders = [];
  const visionCalls = [];
  const reviewPrompts = [];
  let reviewCalls = 0;
  const review = async (prompt) => {
    reviewCalls += 1;
    reviewPrompts.push(prompt);
    if (reviewMode === 'error') throw new Error('review unavailable');
    if (reviewMode === 'mirror') {
      if (/单空间效果图/.test(prompt)) return JSON.stringify({
        status: 'fail', severity: 'major', confidence: 0.99, view: 'eye_level', orientation: 'mirrored',
        issues: [{ type: 'orientation', location: '整张候选图', evidence: '床和门左右镜像，与原户型相反', fix: '按原户型纠正左右关系' }],
      });
      return JSON.stringify({ status: 'pass', severity: 'none', confidence: 0.95, view: 'overhead', orientation: 'ok', issues: [] });
    }
    if (reviewMode === 'view') {
      if (/单空间效果图/.test(prompt)) return JSON.stringify({
        status: 'fail', severity: 'major', confidence: 0.99, view: 'overhead', orientation: 'ok',
        issues: [{ type: 'structure', location: '整张候选图', evidence: '画面为俯视视角，不是室内平视照片', fix: '重新构图为人眼平视室内照片' }],
      });
      return JSON.stringify({ status: 'pass', severity: 'none', confidence: 0.95, view: 'overhead', orientation: 'ok', issues: [] });
    }
    if (reviewMode === 'major') return JSON.stringify({
      status: 'fail', severity: 'major', confidence: 0.99, view: 'eye_level', orientation: 'ok',
      issues: [{ type: 'structure', location: '测试位置', evidence: '测试严重结构问题', fix: '按原始户型修正结构' }],
    });
    return JSON.stringify({ status: 'pass', severity: 'none', confidence: 0.95, view: 'eye_level', orientation: 'ok', issues: [] });
  };
  const shot = {
    cadBox: [0.1, 0.2, 0.8, 0.7],
    birdBox: [0.05, 0.1, 0.75, 0.8],
    passages: [],
    station: '客厅垭口',
    toward: '茶台',
    visible: '左侧茶凳',
    frame: { left: '左侧茶凳与墙面', right: '右侧茶台与沙发', ahead: '正前方窗户', behind: '入口门洞' },
    stationPoint: [0.45, 0.45],
    towardPoint: [0.45, 0.55],
    anchors: [
      { name: '茶凳', x: 0.57, y: 0.55 },
      { name: '茶台', x: 0.33, y: 0.55 },
      { name: '沙发', x: 0.33, y: 0.5 },
      { name: '正前方窗户', x: 0.45, y: 0.65 },
    ],
  };
  const png = async (color) =>
    'data:image/png;base64,' +
    (
      await sharp({ create: { width: 80, height: 64, channels: 3, background: color } })
        .png()
        .toBuffer()
    ).toString('base64');
  let failFirstRender = mode === 'retry';
  const vision = async (prompt, images) => {
    visionCalls.push({ prompt, images });
    if (prompt.includes('取景工单')) return mode === 'blocked-passage' ? 'null' : JSON.stringify(shot);
    if (prompt === readPrompt && images.length === 1) {
      return JSON.stringify({
        rooms: ['客厅', '主卧', '北侧走廊', '入户玄关'].map((label) => ({
          label,
          fact: '入口',
          x: 0.5,
          y: 0.5,
        })),
        questions: [],
      });
    }
    throw new Error('unexpected vision call');
  };
  const render = async (prompt, images) => {
    if (failFirstRender) {
      failFirstRender = false;
      throw Object.assign(new Error('模型响应超时'), { status: 504 });
    }
    renders.push({ prompt, images });
    return png({ r: 20 * renders.length, g: 50, b: 60 });
  };
  return { renders, visionCalls, reviewPrompts, shot, png, vision, render, review, get reviewCalls() { return reviewCalls; } };
}

async function startPlan(t, fixture, source) {
  const root = await mkdtemp(join(tmpdir(), 'designer-plan-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const wallet = await listen(t, (req, res) => {
    const otherAccount = req.headers.authorization === 'Bearer other';
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        data:
          req.url === '/api/v1/auth/me'
            ? { id: otherAccount ? 'other-user' : 'designer', displayName: '设计师', role: 'PERSONAL_USER' }
            : { id: 'test-hold' },
      }),
    );
  });
  const base = await listen(
    t,
    designerPlanApi(
      { BACKEND_URL: wallet, CREDIT_GATEWAY_SECRET: 'x'.repeat(32), DESIGNER_PLAN_DIR: root },
      fixture.vision,
      fixture.render,
      async (image) => sheetFrom(await fixture.vision(readPrompt, [image])),
      fixture.review,
    ),
  );
  const post = (path, data) =>
    fetch(base + path, {
      method: 'POST',
      headers: { authorization: 'Bearer test' },
      body: JSON.stringify(data),
    });
  const created = await post('/', { source, style: '现代', styleNote: '木色' });
  assert.equal(created.status, 202);
  const { id } = await created.json();
  const state = async () =>
    (await fetch(`${base}/${id}`, { headers: { authorization: 'Bearer test' } })).json();
  async function waitState(predicate) {
    for (let i = 0; i < 150; i++) {
      const value = await state();
      if (predicate(value)) return value;
      await delay(20);
    }
    assert.fail('Did not reach expected state');
  }
  async function waitFor(phase) {
    return waitState((value) => {
      assert.notEqual(value.phase, 'blocked', value.message);
      return value.phase === phase;
    });
  }
  async function waitUntil(predicate) {
    return waitState((value) => {
      assert.notEqual(value.phase, 'blocked', value.message);
      return predicate(value);
    });
  }
  return { root, base, id, post, state, waitFor, waitUntil, waitState };
}

test('workflow renders bird and rooms once with one passing review and no repair calls', async (t) => {
  const fixture = planFixture(t);
  const source = await fixture.png('white');
  const replacement = await fixture.png('red');
  const { id, base, post, waitFor, waitUntil } = await startPlan(t, fixture, source);
  const confirm = await waitFor('confirm');
  assert.equal(confirm.candidates.length, 0);
  const { revision } = confirm;
  assert.equal((await post(`/${id}/retry`, { revision })).status, 409);
  assert.equal((await post(`/${id}/confirm`, { revision, answers: {}, roomNames: {} })).status, 202);

  const done = await waitFor('done');
  const bird = await fixture.png({ r: 20, g: 50, b: 60 });
  assert.equal(done.approved, done.candidates[0].image);
  assert.deepEqual(done.candidates.map((c) => c.subject), ['全屋鸟瞰', '客厅', '主卧']);
  for (const candidate of done.candidates) {
    assert.equal(candidate.status, 'pass');
    assert.match(candidate.note, /自动复核通过/);
    assert.equal(candidate.review?.status, 'pass');
    assert.equal(candidate.review?.repaired, false);
    assert.equal(candidate.attempt, 1);
    assert.equal(candidate.final, true);
  }
  assert.equal(fixture.reviewCalls, 3);
  assert.equal(fixture.renders.length, 3);
  assert.deepEqual(fixture.renders[0].images, [source]);
  assert.match(fixture.renders[0].prompt, /鸟瞰门扇绘制规范/);
  const roomRefs = [
    await cropReference(source, fixture.shot.cadBox),
    await cropReference(bird, fixture.shot.birdBox),
  ];
  assert.deepEqual(fixture.renders[1].images, roomRefs);
  assert.deepEqual(fixture.renders[2].images, roomRefs);
  assert.match(fixture.renders[1].prompt, /客厅垭口.*茶台/);
  assert.match(fixture.renders[1].prompt, /画面左侧必须是：茶凳/);
  assert.match(fixture.renders[1].prompt, /画面右侧必须是：茶台、沙发/);
  assert.match(fixture.renders[1].prompt, /严禁水平镜像/);
  assert.match(fixture.reviewPrompts[1], /画面左侧=茶凳；画面右侧=茶台、沙发；正前方=正前方窗户/);
  assert.match(fixture.reviewPrompts[1], /orientation/);
  assert.equal(fixture.visionCalls.length, 3);
  assert.equal(fixture.visionCalls[0].prompt, readPrompt);
  assert.ok(fixture.visionCalls.slice(1).every((call) => call.prompt.includes('取景工单')));
  assert.ok(fixture.visionCalls.every((call) => !/apertures|leafGeometry|返修/.test(call.prompt)));

  const listedResponse = await fetch(`${base}/`, { headers: { authorization: 'Bearer test' } });
  assert.equal(listedResponse.status, 200);
  const listed = await listedResponse.json();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, id);
  assert.equal(listed[0].style, '现代');
  assert.equal(listed[0].phase, 'done');
  assert.equal(listed[0].approved, true);
  assert.equal(listed[0].totalRooms, 2);
  assert.equal(listed[0].completedRooms, 2);
  assert.equal(listed[0].cover, `/api/designer-plans/${id}/image/${done.candidates[0].image}`);
  assert.ok(!Number.isNaN(Date.parse(listed[0].updatedAt)));
  const otherList = await (await fetch(`${base}/`, { headers: { authorization: 'Bearer other' } })).json();
  assert.deepEqual(otherList, []);

  const old = done.candidates[1].image;
  const edit = { revision, image: old, replacement, instruction: '只修改茶台' };
  assert.equal((await post(`/${id}/adopt-edit`, edit)).status, 202);
  assert.equal((await post(`/${id}/adopt-edit`, edit)).status, 409);
  const edited = await waitUntil((value) => value.candidates[1].image !== old);
  assert.equal(edited.candidates.length, 3);
  assert.equal(edited.candidates[1].adopted, true);
  assert.equal(edited.candidates[1].note, '只修改茶台');
  assert.equal(fixture.renders.length, 3);
  assert.equal(
    (await fetch(`${base}/${id}/image/${old}`, { headers: { authorization: 'Bearer test' } })).ok,
    false,
  );
  const replaced = await fetch(`${base}/${id}/image/${edited.candidates[1].image}`, {
    headers: { authorization: 'Bearer test' },
  });
  assert.equal(Buffer.from(await replaced.arrayBuffer()).toString('base64'), replacement.split(',')[1]);

  const otherDelete = await fetch(`${base}/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer other' } });
  assert.equal(otherDelete.status, 404);
  assert.equal((await (await fetch(`${base}/`, { headers: { authorization: 'Bearer test' } })).json()).length, 1);
  const deleted = await fetch(`${base}/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer test' } });
  assert.equal(deleted.status, 204);
  assert.equal((await fetch(`${base}/${id}`, { headers: { authorization: 'Bearer test' } })).status, 404);
  assert.deepEqual(await (await fetch(`${base}/`, { headers: { authorization: 'Bearer test' } })).json(), []);
});

test('one serious review triggers exactly one repair and is not reviewed again', async (t) => {
  const fixture = planFixture(t, 'plain', 'major');
  const source = await fixture.png('white');
  const { id, base, post, waitFor } = await startPlan(t, fixture, source);
  const confirm = await waitFor('confirm');
  assert.equal((await post(`/${id}/confirm`, { revision: confirm.revision, answers: {}, roomNames: {} })).status, 202);
  const done = await waitFor('done');
  assert.equal(fixture.reviewCalls, 3, 'one review per generated view');
  assert.equal(fixture.renders.length, 6, 'three initial renders plus one repair each');
  assert.equal(done.phase, 'done');
  assert.equal(done.candidates.length, 3);
  assert.ok(done.candidates.every((candidate) => candidate.attempt === 2 && candidate.review?.repaired === true
    && candidate.review?.status === 'fail' && candidate.review?.severity === 'major'));
  assert.ok(done.candidates.every((candidate) => candidate.review?.issues?.[0]?.fix === '按原始户型修正结构'));
});

test('a top-down room review triggers one recomposed repair with the bad candidate excluded from the edit base', async (t) => {
  const fixture = planFixture(t, 'plain', 'view');
  const source = await fixture.png('white');
  const { id, base, post, waitFor } = await startPlan(t, fixture, source);
  const confirm = await waitFor('confirm');
  assert.equal((await post(`/${id}/confirm`, { revision: confirm.revision, answers: {}, roomNames: {} })).status, 202);
  const done = await waitFor('done');
  assert.equal(fixture.reviewCalls, 3);
  assert.equal(fixture.renders.length, 5, 'bird once, each room initial plus one recomposed repair');
  const recomposed = fixture.renders.filter((entry) => /重新构图/.test(entry.prompt));
  assert.equal(recomposed.length, 2);
  assert.ok(recomposed.every((entry) => /眼高约1.55米/.test(entry.prompt)));
  assert.ok(recomposed.every((entry) => entry.images.length === 2), 'recompose uses the room reference crops, not the wrong candidate');
  const rooms = done.candidates.filter((candidate) => candidate.subject !== '全屋鸟瞰');
  assert.ok(rooms.every((candidate) => candidate.attempt === 2 && candidate.review?.recomposed === true
    && candidate.review?.view === 'overhead' && candidate.review?.repaired === true));
  assert.notEqual(done.candidates.find((candidate) => candidate.subject === '全屋鸟瞰')?.review?.repaired, true);
});

test('a mirrored room review triggers one recomposed repair with the correct left-right constraints', async (t) => {
  const fixture = planFixture(t, 'plain', 'mirror');
  const source = await fixture.png('white');
  const { id, base, post, waitFor } = await startPlan(t, fixture, source);
  const confirm = await waitFor('confirm');
  assert.equal((await post(`/${id}/confirm`, { revision: confirm.revision, answers: {}, roomNames: {} })).status, 202);
  const done = await waitFor('done');
  assert.equal(fixture.reviewCalls, 3);
  assert.equal(fixture.renders.length, 5, 'bird once, each room initial plus one recomposed repair');
  const recomposed = fixture.renders.filter((entry) => /重新构图/.test(entry.prompt));
  assert.equal(recomposed.length, 2);
  assert.ok(recomposed.every((entry) => /严禁水平镜像/.test(entry.prompt)));
  assert.ok(recomposed.every((entry) => /画面右侧必须是：茶台、沙发/.test(entry.prompt)));
  assert.ok(recomposed.every((entry) => entry.images.length === 2), 'recompose uses reference crops, not the mirrored candidate');
  const rooms = done.candidates.filter((candidate) => candidate.subject !== '全屋鸟瞰');
  assert.ok(rooms.every((candidate) => candidate.attempt === 2 && candidate.review?.recomposed === true
    && candidate.review?.orientation === 'mirrored' && candidate.review?.view === 'eye_level'
    && candidate.review?.repaired === true));
  assert.match(rooms[0].note, /左右镜像问题/);
});

test('review timeout or malformed result keeps the initial image and never repairs', async (t) => {
  const fixture = planFixture(t, 'plain', 'error');
  const source = await fixture.png('white');
  const { id, base, post, waitFor } = await startPlan(t, fixture, source);
  const confirm = await waitFor('confirm');
  assert.equal((await post(`/${id}/confirm`, { revision: confirm.revision, answers: {}, roomNames: {} })).status, 202);
  const done = await waitFor('done');
  assert.equal(fixture.reviewCalls, 3);
  assert.equal(fixture.renders.length, 3);
  assert.equal(done.candidates.length, 3);
  assert.ok(done.candidates.every((candidate) => candidate.attempt === 1 && candidate.review?.skipped === true && candidate.review?.repaired !== true));
});

test('a failed render or an interrupted run resumes without duplicating images and charges', async (t) => {
  const fixture = planFixture(t, 'retry');
  const source = await fixture.png('white');
  const { id, root, base, post, state, waitFor, waitState } = await startPlan(t, fixture, source);
  const confirm = await waitFor('confirm');
  const { revision } = confirm;
  assert.equal((await post(`/${id}/confirm`, { revision, answers: {}, roomNames: {} })).status, 202);
  const blocked = await waitState((value) => value.phase === 'blocked');
  assert.equal(blocked.retryPhase, 'bird');
  assert.match(blocked.message, /模型响应超时/);
  assert.equal(blocked.candidates.length, 0);
  assert.equal(fixture.renders.length, 0);
  const blockedList = await (await fetch(`${base}/`, { headers: { authorization: 'Bearer test' } })).json();
  assert.equal(blockedList.length, 1);
  assert.equal(blockedList[0].phase, 'blocked');
  assert.equal(blockedList[0].retryPhase, 'bird');
  assert.equal(blockedList[0].completedRooms, 0);
  assert.equal((await post(`/${id}/retry`, { revision })).status, 202);
  const done = await waitFor('done');
  assert.deepEqual(done.candidates.map((c) => c.subject), ['全屋鸟瞰', '客厅', '主卧']);
  assert.equal(fixture.renders.length, 3);

  // Simulate a process restart that left the project on disk mid room queue.
  const path = join(root, createHash('sha256').update('designer').digest('hex'), id, 'project.json');
  const disk = JSON.parse(await readFile(path, 'utf8'));
  delete disk.retryPhase;
  disk.phase = 'rooms';
  await writeFile(path, JSON.stringify(disk));
  const interrupted = await waitState((value) => value.phase === 'blocked');
  assert.equal(interrupted.retryPhase, 'rooms');
  assert.match(interrupted.message, /从断点继续/);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).phase, 'rooms', 'GET must not mutate disk');
  assert.equal((await post(`/${id}/retry`, { revision })).status, 202);
  assert.deepEqual((await waitFor('done')).candidates, done.candidates);
  assert.equal(fixture.renders.length, 3);
});

test('a failed localizer falls back to the positioned original crop without extra vision work', async (t) => {
  const fixture = planFixture(t, 'blocked-passage');
  const source = await fixture.png('white');
  const { id, base, post, waitFor } = await startPlan(t, fixture, source);
  const { revision } = await waitFor('confirm');
  assert.equal((await post(`/${id}/confirm`, { revision, answers: {}, roomNames: {} })).status, 202);
  const done = await waitFor('done');
  const birdImage = await fixture.png({ r: 20, g: 50, b: 60 });
  assert.equal(done.candidates.length, 3);
  assert.equal(fixture.renders.length, 3);
  assert.deepEqual(fixture.renders[1].images, [
    await cropReference(source, [0.25, 0.25, 0.75, 0.75]),
    source,
    birdImage,
  ]);
  const response = await fetch(`${base}/${id}/image/${done.candidates[0].image}`, {
    headers: { authorization: 'Bearer test' },
  });
  assert.equal(response.status, 200);
  assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'), birdImage.split(',')[1]);
});

test('shot cannot silently use a whole sheet, crop another room or omit its camera', () => {
  const room = { x: 0.4, y: 0.6 },
    good = {
      cadBox: [0.1, 0.2, 0.7, 0.8],
      birdBox: [0.2, 0.2, 0.8, 0.8],
      station: '入口',
      toward: '茶台',
      visible: '窗',
      frame: { left: '左侧墙面', right: '右侧茶台', ahead: '窗', behind: '入口' },
      stationPoint: [0.4, 0.5],
      towardPoint: [0.4, 0.6],
      anchors: [{ name: '茶台', x: 0.5, y: 0.6 }, { name: '窗', x: 0.4, y: 0.7 }],
    };
  for (const bad of [{ cadBox: [0, 0, 1, 1] }, { cadBox: [0.6, 0.6, 0.8, 0.7] }, { station: '' }, { frame: undefined }, { frame: { left: '', right: '右', ahead: '前', behind: '后' } }, { stationPoint: [2, 2] }, { anchors: [{ name: '床', x: 0.5, y: 0.5 }] }])
    assert.throws(() => parseShot(JSON.stringify({ ...good, ...bad }), room));
});

test('a doorway shot looks into room depth and derives bed side from plan anchor points', () => {
  const room = { label: '主卧', fact: '门洞在北侧偏东', x: 0.24, y: 0.7 };
  const shot = parseShot(JSON.stringify({
    cadBox: [0.1, 0.49, 0.44, 0.83],
    birdBox: [0.04, 0.46, 0.38, 0.87],
    passages: [],
    station: '站在主卧门洞内侧，面向双人床',
    toward: '朝双人床中心看',
    visible: '床、床头柜、南墙窗、北侧衣柜',
    frame: { left: '双人床及床头', right: '南墙窗', ahead: '南墙窗', behind: '门洞' },
    stationPoint: [0.35, 0.55],
    towardPoint: [0.23, 0.7],
    anchors: [
      { name: '双人床', x: 0.2, y: 0.7 },
      { name: '北侧衣柜', x: 0.19, y: 0.59 },
      { name: '南墙窗', x: 0.25, y: 0.82 },
      { name: '门洞', x: 0.35, y: 0.55 },
    ],
  }), room);
  assert.match(shot.toward, /房间内部纵深/);
  assert.equal(shot.station, '站在主卧门洞内侧');
  assert.match(shot.frame.right, /双人床/);
  assert.match(shot.frame.right, /北侧衣柜/);
  assert.match(shot.frame.right, /南墙窗/);
  assert.equal(shot.frame.left, '');
  assert.match(shot.frame.behind, /门洞/);
});

test('only final results and independently renderable spaces are published', () => {
  for (const n of ['过道', '一层北侧走廊', '玄关（入户）', 'Hallway 2', '入户玄关及走廊'])
    assert.equal(isCirculation(n), true, n);
  for (const n of ['客厅', '走廊尽头卧室', '玄关与客厅', '书房'])
    assert.equal(isCirculation(n), false, n);
  const candidate = (subject, image) => ({
    subject,
    image,
    attempt: 1,
    status: 'unknown',
    note: '已生成（未复核）',
    final: true,
  });
  const list = [
    candidate('全屋鸟瞰', 'b'),
    candidate('主卧', 'v1'),
    candidate('走廊', 'c'),
  ];
  assert.deepEqual(
    finalOutputs({ candidates: list, phase: 'rooms', approved: 'b' }).map((c) => c.image),
    ['b', 'v1'],
  );
  assert.deepEqual(
    finalOutputs({ candidates: list, phase: 'rooms' }).map((c) => c.image),
    ['v1'],
  );
});

test('public room crops include near and far evidence independently in each reference', () => {
  const room = { label: '会客厅', fact: '上通品茶区，下通门厅', x: 0.6, y: 0.4 };
  const passage = {
    sightline: '从门厅看过去，单椅后方可见连续地面与茶桌',
    cad: [
      [0.6, 0.3],
      [0.65, 0.15],
    ],
    bird: [
      [0.5, 0.25],
      [0.55, 0.1],
    ],
  };
  const draft = {
    station: '门厅侧入口',
    toward: '茶几',
    visible: '沙发',
    cadBox: [0.5, 0.22, 0.76, 0.52],
    birdBox: [0.48, 0.16, 0.79, 0.49],
    passages: [passage],
    frame: { left: '左侧墙面', right: '右侧沙发', ahead: '茶几', behind: '门厅' },
    stationPoint: [0.5, 0.25],
    towardPoint: [0.5, 0.4],
    anchors: [{ name: '沙发', x: 0.65, y: 0.35 }, { name: '茶几', x: 0.5, y: 0.45 }],
  };
  const shot = parseShot(JSON.stringify(draft), room);
  assert.ok(shot.cadBox[1] < 0.15 && shot.birdBox[1] < 0.1);
  assert.match(roomPrompt(shot), /单椅后方可见连续地面与茶桌/);
  for (const passages of [
    [],
    [
      {
        ...passage,
        cad: [
          [0.6, 0.3],
          [0.6, 0.3],
        ],
      },
    ],
    [
      {
        ...passage,
        bird: [
          [0.5, 0.25],
          [2, 1],
        ],
      },
    ],
  ])
    assert.throws(() => parseShot(JSON.stringify({ ...draft, passages }), room));
});
import { inwardEntryReference } from './designerEntryDetail.ts';
test('entry guide requires a matching CAD swing and relocates its leaf to the inside', async () => {
  const png = async svg => 'data:image/png;base64,' + (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
  const entry = { label: '门厅', fact: '东侧入户门向户外开启', x: 0.7, y: 0.5 };
  const source = await png('<svg width="400" height="400"><rect width="400" height="400" fill="white"/><path d="M300 200h30" stroke="cyan" stroke-width="2"/><path d="M330 200a30 30 0 0 1 -30 30" stroke="black" fill="none"/></svg>');
  const result = await inwardEntryReference(source, entry);
  assert.ok(result);
  const {data,info} = await sharp(Buffer.from(result.split(',')[1], 'base64')).raw().toBuffer({resolveWithObject:true});
  const pixel=(x,y)=>data[(y*info.width+x)*info.channels];
  assert.ok(pixel(285,206)<180);
  assert.ok(pixel(320,200)>245);
  assert.equal(await inwardEntryReference(source,{ ...entry, fact:'东侧入户门内开' }), undefined);
  assert.equal(await inwardEntryReference(await png('<svg width="400" height="400"><rect width="400" height="400" fill="white"/></svg>'), entry), undefined);
});
