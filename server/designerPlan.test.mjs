import { isCirculation, finalOutputs } from './designerOutputs.ts';
import sharp from 'sharp';
import { cropReference, parseShot, roomPrompt } from './designerRoomShot.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readPrompt, sheetFrom, designerStructuredReviewFrom } from './designerPlan.ts';
test('recognition requires positioned evidence, not a room guess', () => {
  const room = { label: '主卫', fact: '坐便紧邻主卫外窗', x: 0.4, y: 0.6 };
  assert.equal(sheetFrom(JSON.stringify({ rooms: [room], questions: [] })).rooms[0].id, 'R1');
  assert.throws(() => sheetFrom(JSON.stringify({ rooms: [{ ...room, x: 2 }], questions: [] })));
  assert.throws(() => sheetFrom('{"rooms":[],"questions":[]}'));
});
test('known deviations can be repaired, unknown observations cannot authorize edits', () => {
  const room = { label: '主卫', fact: '门洞在南侧', x: 0.4, y: 0.6 };
  const val = (s) => ({ status: s, location: '主卫', observed: '记录实际设备及开口' });
  const obj = {
    structure: val('pass'),
    openings: val('unknown'),
    furniture: val('fail'),
    style: val('pass'),
    frame: { kind: 'eye_level', observed: '室内平视' },
  };
  const review = designerStructuredReviewFrom(JSON.stringify(obj), room);
  assert.equal(review.status, 'fail');
  assert.ok(review.fix);
  obj.furniture = val('pass');
  assert.equal(designerStructuredReviewFrom(JSON.stringify(obj), room).status, 'unknown');
  assert.equal(designerStructuredReviewFrom(JSON.stringify(obj), room).fix, '');
  delete obj.style;
  assert.throws(() => designerStructuredReviewFrom(JSON.stringify(obj), room));
});
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { designerPlanApi } from './designerPlan.ts';

const check = { status: 'pass', location: '客厅入口', observed: '符合原图' };
const review = { structure: check, openings: check, furniture: check, style: check };
const aperture = (expected, actual) => ({
  location: '客厅入口',
  expected,
  actual,
  leafGeometry: 'straight',
  handing: 'match',
  observed: '门框与门板上沿可见',
});

test('bird review distinguishes closed leaves, fixed glass, leafless passages and uncertainty', () => {
  for (const state of ['closed', 'open', 'fixed', 'leafless']) {
    assert.equal(
      designerStructuredReviewFrom(JSON.stringify({ ...review, apertures: [aperture(state, state)] })).status,
      'pass',
    );
  }
  for (const defect of [{ leafGeometry: 'deformed' }, { handing: 'reversed' }]) {
    const row = { ...aperture('open', 'open'), ...defect };
    const result = designerStructuredReviewFrom(JSON.stringify({ ...review, apertures: [row] }));
    assert.equal(result.status, 'fail');
    assert.match(result.fix, /客厅入口/);
  }
  const unknown = designerStructuredReviewFrom(
    JSON.stringify({ ...review, apertures: [aperture('closed', 'unknown')] }),
  );
  assert.equal(unknown.status, 'unknown');
  assert.equal(unknown.fix, '');
  assert.throws(() => designerStructuredReviewFrom(JSON.stringify(review)));
});

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function strictTestApi(t) {
  const root = await mkdtemp(join(tmpdir(), 'designer-plan-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const walletOps = [];
  const account = { balance: 100 };
  const wallet = await listen(t, async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/v1/auth/me') {
      res.end(JSON.stringify({ data: { id: 'designer', displayName: '设计师', role: 'PERSONAL_USER' } }));
      return;
    }
    if (req.url === '/internal/wallet/designer') {
      res.end(JSON.stringify({ data: { summary: { balance: account.balance } } }));
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    if (req.url.endsWith('/reserve')) {
      if (account.balance < payload.units / 100) {
        res.writeHead(402).end(JSON.stringify({ code: 'INSUFFICIENT_CREDITS' }));
        return;
      }
      account.balance -= payload.units / 100;
    } else if (req.url.endsWith('/settle') && payload.consumed === 0) account.balance++;
    walletOps.push({ path: req.url, body: payload });
    res.end(JSON.stringify({ data: { id: `test-hold-${walletOps.length}` } }));
  });
  const shot = { cadBox: [0.1, 0.2, 0.8, 0.7], birdBox: [0.05, 0.2, 0.75, 0.7], passages: [], station: '客厅垭口', toward: '茶台', visible: '窗' };
  const png = async (color) => 'data:image/png;base64,' + (await sharp({ create: { width: 80, height: 64, channels: 3, background: color } }).png().toBuffer()).toString('base64');
  const charges = () => walletOps.filter(op => op.path.endsWith('/settle')).map(op => op.body.consumed);
  return { root, wallet, walletOps, charges, account, shot, png };
}
async function createStrictPlan(t, fixture, vision, render) {
  const base = await listen(t, designerPlanApi(
    { BACKEND_URL: fixture.wallet, CREDIT_GATEWAY_SECRET: 'x'.repeat(32), DESIGNER_PLAN_DIR: fixture.root, DESIGNER_REVIEW_ENABLED: fixture.reviewEnabled },
    vision,
    render,
    async (image) => sheetFrom(await vision(readPrompt, [image])),
    undefined, fixture.editPreview,
  ));
  const post = (path, data) => fetch(base + path, { method: 'POST', headers: { authorization: 'Bearer test' }, body: JSON.stringify(data) });
  const source = await fixture.png('white');
  const created = await post('/', { source, style: '现代', styleNote: '木色' });
  assert.equal(created.status, 202);
  const { id } = await created.json();
  const state = async () => (await fetch(`${base}/${id}`, { headers: { authorization: 'Bearer test' } })).json();
  const wait = async (predicate) => {
    for (let i = 0; i < 600; i++) {
      const value = await state();
      if (predicate(value)) return value;
      if (value.phase === 'blocked') assert.fail(value.message);
      await delay(20);
    }
    assert.fail('Did not reach expected state');
  };
  const confirm = await wait((value) => value.phase === 'confirm');
  assert.deepEqual(fixture.walletOps, [], 'recognition is free');
  assert.equal((await post(`/${id}/confirm`, { revision: confirm.revision, answers: {}, roomNames: {} })).status, 202);
  return { base, id, post, state, wait, source };
}
const strictCheck = { status: 'pass', location: '测试位置', observed: '符合原图' };
const strictAperture = (expected, actual) => ({ location: '测试门', expected, actual, leafGeometry: 'straight', handing: 'match', observed: '测试门板' });

test('strict review auto-continues after failed bird review and keeps final candidates', async (t) => {
  const fixture = await strictTestApi(t);
  const renders = [];
  let reviews = 0;
  const vision = async (prompt, images) => {
    if (prompt.includes('取景工单')) return JSON.stringify(fixture.shot);
    if (images.length === 1) return JSON.stringify({ rooms: [{ label: '客厅', fact: '入口', x: 0.5, y: 0.5 }], questions: [] });
    reviews += 1;
    if (images.length === 2) return JSON.stringify({ structure: strictCheck, openings: strictCheck, furniture: strictCheck, style: strictCheck, apertures: [strictAperture('open', 'closed')] });
    return JSON.stringify({ structure: strictCheck, openings: strictCheck, furniture: strictCheck, style: strictCheck, frame: { kind: 'eye_level', observed: '室内平视' } });
  };
  const render = async (prompt, images) => {
    renders.push({ prompt, images });
    return fixture.png({ r: 20 * renders.length, g: 50, b: 60 });
  };
  const { wait } = await createStrictPlan(t, fixture, vision, render);
  const done = await wait((value) => value.phase === 'done');
  assert.equal(done.candidates.length, 2);
  const bird = done.candidates.find((c) => c.subject === '全屋鸟瞰');
  assert.equal(bird.attempt, 3);
  assert.equal(bird.status, 'fail');
  assert.ok(bird.review.issues.some((issue) => issue.type === 'openings' && /closed/.test(issue.evidence)));
  assert.equal(bird.review.apertures.length, 1);
  const room = done.candidates.find((c) => c.subject === '客厅');
  assert.equal(room.status, 'pass');
  assert.equal(room.attempt, 1);
  assert.equal(done.approved, bird.image);
  assert.equal(renders.length, 4, 'bird three attempts plus one room');
  assert.equal(reviews, 4, 'every bird attempt and the room are reviewed');
  const reserves = fixture.walletOps.filter(op => op.path === '/internal/wallet/reserve');
  assert.equal(reserves.length, 2, 'only the delivered bird and room are charged, not failed attempts');
  assert.deepEqual(reserves.map(op => op.body.units), [100, 100]);
});

test('strict review recomposes a wrong camera room with the full prompt and skips final room review', async (t) => {
  const fixture = await strictTestApi(t);
  const renders = [];
  let roomReviews = 0;
  let reviews = 0;
  const vision = async (prompt, images) => {
    if (prompt.includes('取景工单')) return JSON.stringify(fixture.shot);
    if (images.length === 1) return JSON.stringify({ rooms: [{ label: '客厅', fact: '入口', x: 0.5, y: 0.5 }], questions: [] });
    reviews += 1;
    if (images.length === 2) return JSON.stringify({ structure: strictCheck, openings: strictCheck, furniture: strictCheck, style: strictCheck, apertures: [strictAperture('open', 'open')] });
    roomReviews += 1;
    return JSON.stringify({
      structure: strictCheck, openings: strictCheck, furniture: strictCheck, style: strictCheck,
      frame: roomReviews === 1 ? { kind: 'overhead', observed: '俯视候选' } : { kind: 'eye_level', observed: '室内平视' },
    });
  };
  const render = async (prompt, images) => {
    renders.push({ prompt, images });
    return fixture.png({ r: 20 * renders.length, g: 50, b: 60 });
  };
  const { wait } = await createStrictPlan(t, fixture, vision, render);
  const done = await wait((value) => value.phase === 'done');
  assert.equal(renders.length, 3, 'bird once and room twice');
  const room = done.candidates.find((c) => c.subject === '客厅');
  assert.equal(room.attempt, 2);
  assert.equal(room.status, 'unknown');
  assert.equal(room.review.skipped, true);
  assert.equal(room.review.reviewedAt, undefined);
  assert.equal(room.review.recomposed, true);
  assert.match(renders[2].prompt, /客厅垭口.*茶台/);
  assert.match(renders[2].prompt, /从局部参考全新构图/);
  assert.equal(renders[2].images.length, 2, 'recompose uses the room reference crops');
  assert.deepEqual(renders[2].images, renders[1].images);
  assert.equal(reviews, 2, 'bird once and initial room once');
  const reserves = fixture.walletOps.filter(op => op.path === '/internal/wallet/reserve');
  assert.equal(reserves.length, 2, 'automatic recompose does not create a second charge');
  assert.deepEqual(reserves.map(op => op.body.units), [100, 100]);
});
test('shot cannot silently use a whole sheet, crop another room or omit its camera', () => {
  const room = { x: 0.4, y: 0.6 },
    good = {
      cadBox: [0.1, 0.2, 0.7, 0.8],
      birdBox: [0.2, 0.2, 0.8, 0.8],
      station: '入口',
      toward: '茶台',
      visible: '窗',
    };
  for (const bad of [{ cadBox: [0, 0, 1, 1] }, { cadBox: [0.6, 0.6, 0.8, 0.8] }, { station: '' }])
    assert.throws(() => parseShot(JSON.stringify({ ...good, ...bad }), room));
  const roomForReview = { label: '客厅', fact: '门洞在南侧', x: 0.5, y: 0.5 };
  assert.equal(
    designerStructuredReviewFrom(
      JSON.stringify({ ...review, frame: { kind: 'unknown', observed: '模糊' } }),
      roomForReview,
    ).status,
    'unknown',
  );
  assert.throws(() => designerStructuredReviewFrom(JSON.stringify(review), roomForReview));
});

test('only final results and independently renderable spaces are published', () => {
  for (const n of ['过道', '一层北侧走廊', '玄关（入户）', 'Hallway 2', '入户玄关及走廊'])
    assert.equal(isCirculation(n), true, n);
  for (const n of ['客厅', '走廊尽头卧室', '玄关与客厅', '书房'])
    assert.equal(isCirculation(n), false, n);
  const candidate = (subject, image, attempt, status, note) => ({
    subject,
    image,
    attempt,
    status,
    note,
  });
  const list = [
    candidate('全屋鸟瞰', 'b', 1, 'pass', '完成'),
    candidate('主卧', 'v1', 1, 'fail', '返修'),
    candidate('主卧', 'v2', 2, 'unknown', '等待复核'),
    candidate('走廊', 'c', 1, 'pass', '完成'),
  ];
  assert.deepEqual(
    finalOutputs({ candidates: list, phase: 'rooms' }).map((c) => c.image),
    ['b'],
  );
  list[2].note = '已复核';
  assert.deepEqual(
    finalOutputs({ candidates: list, phase: 'rooms' }).map((c) => c.image),
    ['b', 'v2'],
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

test('layout review records separate fixes without inferring defects from unknown observations', () => {
  const repairs = ['衣柜换墙', '床头反向', '床旋转或镜像', '枕区上方新增吊柜'].map(error => ({
    error, fix: '柜子归北墙，床头归西墙', preserve: '南窗及床尾通道', verify: '床头顶面留空',
  }));
  const input = { ...review, furniture: { ...check, status: 'fail', repairs }, frame: { kind: 'eye_level', observed: '平视' } };
  const result = designerStructuredReviewFrom(JSON.stringify(input), { label: '卧室' });
  assert.equal(result.recompose, true);
  assert.deepEqual(result.issues.map(({ evidence, fix, preserve, verify }) => ({ error: evidence, fix, preserve, verify })), repairs);
  assert.match(result.fix, /哪里错.*应当怎样.*不能动.*修完验证/);
  input.furniture.repairs = [null];
  const fallback = designerStructuredReviewFrom(JSON.stringify(input), { label: '卧室' });
  assert.equal(fallback.recompose, true);
  assert.ok(fallback.issues[0].fix);
  input.furniture.status = 'unknown';
  assert.equal(designerStructuredReviewFrom(JSON.stringify(input), { label: '卧室' }).issues.length, 0);
});

for (const birdStatus of ['pass', 'unknown']) {
  test(`furniture-only failure redraws without the wrong photo; ${birdStatus} bird; redraw delivered without another review`, async t => {
    const fixture = await strictTestApi(t);
    const renders = [], prompts = [];
    const vision = async (prompt, images) => {
      if (prompt.includes('取景工单')) return JSON.stringify(fixture.shot);
      if (images.length === 1) return JSON.stringify({ rooms: [{ label: '小孩房', fact: '床头靠西', x: 0.5, y: 0.5 }], questions: [] });
      if (images.length === 2) return JSON.stringify({ ...review, openings: { ...check, status: birdStatus }, apertures: [aperture('open', 'open')] });
      prompts.push(prompt);
      return JSON.stringify({ ...review, frame: { kind: 'eye_level', observed: '室内平视' },
        furniture: { ...check, status: 'fail', repairs: [{ error: '错误画面描述', fix: '复位', preserve: '窗不变', verify: '床头净空核验' }] },
        targetView: '床头靠西，南窗在左，背景墙留白',
      });
    };
    const render = async (prompt, images) => {
      renders.push({ prompt, images });
      return fixture.png({ r: renders.length * 50, g: 70, b: 80 });
    };
    const { wait } = await createStrictPlan(t, fixture, vision, render);
    const done = await wait(value => value.phase === 'done');
    assert.equal(renders.length, 3);
    assert.deepEqual(renders[2].images, renders[1].images.slice(0, birdStatus === 'pass' ? 2 : 1));
    assert.match(renders[2].prompt, /床头靠西，南窗在左/);
    assert.doesNotMatch(renders[2].prompt, /错误画面描述|返修底图/);
    assert.equal(prompts.length, 1);
    const last = done.candidates.find(c => c.subject === '小孩房');
    assert.equal(last.status, 'unknown');
    assert.equal(last.final, true);
    assert.equal(last.review.skipped, true);
    assert.equal(last.attempt, 2);
    assert.equal(last.review.recomposed, true);
  });
}


test('local repair is readable while the next room is rendering, without another review', async t => {
  const fixture = await strictTestApi(t);
  const repaired = await fixture.png('green');
  const nextRoom = Promise.withResolvers();
  let renders = 0, roomReviews = 0, nextStarted = false;
  const vision = async (prompt, images) => {
    if (prompt.includes('取景工单')) return JSON.stringify(fixture.shot);
    if (images.length === 1) return JSON.stringify({
      rooms: ['卧室', '书房'].map(label => ({ label, fact: '入口', x: 0.5, y: 0.5 })), questions: [],
    });
    if (images.length === 2) return JSON.stringify({ ...review, apertures: [aperture('open', 'open')] });
    roomReviews++;
    return JSON.stringify({
      ...review, frame: { kind: 'eye_level', observed: '平视' },
      style: roomReviews === 1 ? { ...check, status: 'fail', observed: '修正饰面' } : check,
    });
  };
  const render = async (prompt, images) => {
    renders++;
    if (renders === 3) {
      assert.match(prompt, /返修底图/);
      assert.equal(images.length, 3);
      return repaired;
    }
    if (renders === 4) {
      nextStarted = true;
      await nextRoom.promise;
    }
    return fixture.png('blue');
  };
  const { base, id, wait } = await createStrictPlan(t, fixture, vision, render);
  try {
    const running = await wait(v => nextStarted && v.phase === 'rooms');
    const first = running.candidates.find(c => c.subject === '卧室');
    assert.equal(first.final, true);
    assert.equal(first.review.repaired, true);
    assert.equal(first.review.recomposed, false);
    assert.equal(first.review.skipped, true);
    assert.equal(roomReviews, 1);
    const res = await fetch(`${base}/${id}/image/${first.image}`, { headers: { authorization: 'Bearer test' } });
    assert.equal(res.status, 200);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(repaired.split(',')[1], 'base64'));
  } finally {
    nextRoom.resolve();
  }
  const done = await wait(v => v.phase === 'done');
  assert.equal(done.candidates.find(c => c.subject === '书房').status, 'pass');
  assert.equal(roomReviews, 2);
  assert.equal(renders, 4);
});

function billingVision(fixture, labels) {
  return async (prompt, images) => {
    if (prompt.includes('取景工单')) return JSON.stringify(fixture.shot);
    if (images.length === 1) return JSON.stringify({
      rooms: labels.map(label => ({ label, fact: '入口', x: 0.5, y: 0.5 })), questions: [],
    });
    if (images.length === 2) return JSON.stringify({ ...review, apertures: [aperture('open', 'open')] });
    return JSON.stringify({ ...review, frame: { kind: 'eye_level', observed: '平视' } });
  };
}

test('nine rooms plus bird cost ten credits; excluded circulation and repeat reads are free', async t => {
  const f = await strictTestApi(t);
  const labels = ['客厅', '餐厅', '厨房', '主卧', '次卧', '长辈房', '书房', '主卫', '阳台', '走廊', '玄关'];
  f.account.balance = 10;
  const { wait, state } = await createStrictPlan(t, f, billingVision(f, labels), () => f.png('green'));
  const done = await wait(p => p.phase === 'done');
  assert.equal(done.candidates.length, 10);
  assert.equal(done.candidates[0].subject, '全屋鸟瞰');
  assert.ok(!('deliveryBilling' in done));
  await state();
  assert.deepEqual(f.charges(), Array(10).fill(100));
  assert.equal(f.account.balance, 0);
});

for (const reviewEnabled of ['true', 'false']) {
  test(`insufficient credit hides unpaid room; resume publishes without rerender or double charge (review=${reviewEnabled})`, async t => {
    const f = await strictTestApi(t);
    f.reviewEnabled = reviewEnabled;
    f.account.balance = 2;
    let renders = 0;
    const { id, base, wait, post } = await createStrictPlan(t, f, billingVision(f, ['客厅', '次卧']), () => {
      renders++;
      return f.png('green');
    });
    const paused = await wait(p => p.phase === 'blocked');
    assert.match(paused.message, /积分不足/);
    assert.deepEqual(paused.candidates.map(c => c.subject), ['全屋鸟瞰', '客厅']);
    const path = join(f.root, createHash('sha256').update('designer').digest('hex'), id, 'project.json');
    const saved = JSON.parse(await readFile(path, 'utf8'));
    const last = saved.candidates.at(-1);
    assert.equal(last.subject, '次卧');
    const headers = { authorization: 'Bearer test' };
    assert.equal((await fetch(`${base}/${id}/image/${last.image}`, { headers })).status, 404);
    assert.deepEqual(f.charges(), [100, 100]);
    f.account.balance = 1;
    assert.equal((await post(`/${id}/retry`, { revision: paused.revision })).status, 202);
    const done = await wait(p => p.phase === 'done');
    assert.equal(done.candidates.at(-1).image, last.image);
    assert.equal(renders, 3);
    assert.deepEqual(f.charges(), [100, 100, 100]);
  });
}

test('bird review timeout, failed room and invalid image do not charge until delivered', async t => {
  const f = await strictTestApi(t);
  const vision = billingVision(f, ['客厅']);
  let timeout = true, renders = 0;
  const { id, wait, post } = await createStrictPlan(t, f, (prompt, images) => {
    if (timeout && images.length === 2) { timeout = false; throw Error('timeout'); }
    return vision(prompt, images);
  }, () => {
    renders++;
    if (renders === 2) throw Error('timeout');
    if (renders === 3) return 'data:image/png;base64,ZmFrZQ==';
    return f.png('green');
  });
  for (const n of [0, 1, 1]) {
    const paused = await wait(p => p.phase === 'blocked');
    assert.equal(paused.candidates.length, n);
    assert.deepEqual(f.charges(), Array(n).fill(100));
    assert.equal((await post(`/${id}/retry`, { revision: paused.revision })).status, 202);
  }
  await wait(p => p.phase === 'done');
  assert.deepEqual(f.charges(), [100, 100]);
  assert.equal(renders, 4);
});

test('workbench manual edit costs one per successful preview, not adoption; failures refunded', async t => {
  const f = await strictTestApi(t);
  const source = await f.png('green'), edited = await f.png('blue');
  const wrongRatio = 'data:image/png;base64,' + (await sharp(Buffer.from(edited.split(',')[1], 'base64')).resize(50, 50).png().toBuffer()).toString('base64');
  f.editPreview = async input => {
    assert.equal(input.image, source);
    assert.equal(input.roomName, '客厅');
    if (input.instruction === '失败') throw Error('timeout');
    return { imageUrl: input.instruction === '画幅' ? wrongRatio : edited, model: 'test' };
  };
  const { id, wait, post } = await createStrictPlan(t, f, billingVision(f, ['客厅']), () => source);
  const done = await wait(p => p.phase === 'done');
  const payload = { revision: done.revision, image: done.candidates[1].image, mask: source, instruction: '重绘' };
  const preview = extra => post(`/${id}/edit-preview`, { ...payload, ...extra });
  assert.equal((await preview({ image: 'source' })).status, 409);
  assert.equal((await preview({ instruction: '失败' })).ok, false);
  assert.equal((await preview({ instruction: '画幅' })).ok, false);
  assert.equal((await preview()).status, 200);
  const result = await (await preview()).json();
  assert.equal(result.imageUrl, edited);
  assert.equal((await post(`/${id}/adopt-edit`, { ...payload, replacement: result.imageUrl })).status, 202);
  assert.equal((await preview()).status, 409);
  assert.deepEqual(f.charges(), [100, 100, 0, 0, 100, 100]);
  assert.equal(f.account.balance, 96);
});

test('legacy checkpoint retains previously charged rooms and bills only a new output', async t => {
  const f = await strictTestApi(t);
  let renders = 0;
  const { id, wait, post } = await createStrictPlan(t, f, billingVision(f, ['客厅', '次卧']), () => {
    if (++renders === 3) throw Error('timeout');
    return f.png('green');
  });
  const paused = await wait(p => p.phase === 'blocked');
  const path = join(f.root, createHash('sha256').update('designer').digest('hex'), id, 'project.json');
  const old = JSON.parse(await readFile(path, 'utf8'));
  delete old.deliveryBilling;
  await writeFile(path, JSON.stringify(old));
  assert.equal((await post(`/${id}/retry`, { revision: paused.revision })).status, 202);
  const done = await wait(p => p.phase === 'done');
  assert.deepEqual(done.candidates.map(c => c.subject), ['全屋鸟瞰', '客厅', '次卧']);
  assert.deepEqual(f.charges(), [100, 100, 100]);
});

test('automatic repair failure bills only the delivered original', async t => {
  const f = await strictTestApi(t);
  const vision = billingVision(f, ['客厅']);
  let renders = 0;
  const { wait } = await createStrictPlan(t, f, (prompt, images) => images.length === 3
    ? JSON.stringify({ ...review, frame: { kind: 'overhead', observed: '俯视' } })
    : vision(prompt, images), () => {
    if (++renders === 3) throw Error('timeout');
    return f.png('green');
  });
  const done = await wait(p => p.phase === 'done');
  assert.equal(renders, 3);
  assert.equal(done.candidates[1].attempt, 1);
  assert.deepEqual(f.charges(), [100, 100]);
});
