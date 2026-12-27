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

for (const mode of ['manual', 'retry', 'incomplete', 'recompose', 'blocked-passage'])
  test(
    mode === 'blocked-passage'
      ? 'a wall blocking a passage regenerates from original crops and delivers the last image even with incomplete camera evidence'
      : mode === 'recompose'
        ? 'wrong room camera regenerates from crops only and delivers the final reviewed version'
        : mode === 'incomplete'
          ? 'incomplete first bird review allows continuing without a replacement or a rerender'
          : mode === 'retry'
            ? 'timeout retries resume the interrupted step and a designer can use the final bird unchanged'
            : 'two failed repairs allow a manual replacement',
    async (t) => {
      const direct = mode === 'retry';
      const root = await mkdtemp(join(tmpdir(), 'designer-plan-test-'));
      t.after(() => rm(root, { recursive: true, force: true }));
      const wallet = await listen(t, (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            data:
              req.url === '/api/v1/auth/me'
                ? { id: 'designer', displayName: '设计师', role: 'PERSONAL_USER' }
                : { id: 'test-hold' },
          }),
        );
      });
      const renders = [];
      const shot = {
        cadBox: [0.1, 0.2, 0.8, 0.7],
        birdBox: [0.05, 0.1, 0.75, 0.8],
        passages: [],
        station: '客厅垭口',
        toward: '茶台',
        visible: '左侧茶凳',
      };
      const png = async (color) =>
        'data:image/png;base64,' +
        (
          await sharp({ create: { width: 80, height: 64, channels: 3, background: color } })
            .png()
            .toBuffer()
        ).toString('base64');
      const versions = [];
      let reviews = 0;
      const interrupted = new Set();
      function timeoutOnce(step) {
        if (direct && !interrupted.has(step)) {
          interrupted.add(step);
          throw Object.assign(new Error('deadline'), { status: 504 });
        }
      }
      const vision = async (_prompt, images) => {
        if (_prompt.includes('取景工单')) return mode === 'blocked-passage' ? 'null' : JSON.stringify(shot);
        if (images.length === 1) {
          timeoutOnce('read');
          return JSON.stringify({
            rooms: (direct
              ? ['客厅', '主卧', '北侧走廊', '入户玄关']
              : ['客厅', '过道', '玄关区']
            ).map((label) => ({
              label,
              fact: '入口',
              x: 0.5,
              y: 0.5,
            })),
            questions: [],
          });
        }
        if (images.length === 2 && renders.length === 3) timeoutOnce('bird-review');
        if (images.length === 3 && renders.length === 5) timeoutOnce('room-review');
        reviews++;
        if (mode === 'incomplete' && images.length === 2) return '{}';
        return JSON.stringify(
          images.length === 2
            ? { ...review, apertures: [aperture('open', 'closed')] }
            : {
                ...review,
                openings:
                  mode === 'blocked-passage'
                    ? {
                        status: 'fail',
                        location: '单椅后方',
                        observed: '通往品茶区的地面被新增实墙封堵',
                      }
                    : check,
                frame: {
                  kind: mode === 'recompose' ? 'overhead' : 'eye_level',
                  observed: '所见机位与范围',
                },
              },
        );
      };
      const source = await png('white'),
        replacement = await png('red');
      const render = async (prompt, images) => {
        if (renders.length === 1) timeoutOnce('render-repair');
        renders.push({ prompt, images });
        versions.push(await png({ r: 20 * renders.length, g: 50, b: 60 }));
        return versions.at(-1);
      };
      const base = await listen(
        t,
        designerPlanApi(
          { BACKEND_URL: wallet, CREDIT_GATEWAY_SECRET: 'x'.repeat(32), DESIGNER_PLAN_DIR: root },
          vision,
          render,
          async (image) => sheetFrom(await vision(readPrompt, [image])),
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
      async function waitFor(phase) {
        for (let i = 0; i < 150; i++) {
          const state = await (
            await fetch(`${base}/${id}`, { headers: { authorization: 'Bearer test' } })
          ).json();
          if (state.phase === phase) return state;
          assert.notEqual(state.phase, 'blocked', state.message);
          await delay(20);
        }
        assert.fail(`Did not reach ${phase}`);
      }
      // Recreate exactly what a fresh process sees after losing its in-memory worker.
      async function simulateRestart(phase) {
        const path = join(root, createHash('sha256').update('designer').digest('hex'), id, 'project.json');
        const disk = JSON.parse(await readFile(path, 'utf8'));
        delete disk.retryPhase;
        disk.phase = phase;
        await writeFile(path, JSON.stringify(disk));
        const state = await waitFor('blocked');
        assert.equal(state.retryPhase, phase);
        assert.match(state.message, /从断点继续/);
        assert.equal(JSON.parse(await readFile(path, 'utf8')).phase, phase, 'GET must not mutate disk');
      }
      async function retry(phase, expectedImages) {
        const state = await waitFor('blocked');
        assert.equal(state.retryPhase, phase);
        assert.equal(state.candidates.length, expectedImages);
        assert.equal((await post(`/${id}/retry`, { revision: state.revision })).status, 202);
      }
      if (direct) { await waitFor('blocked'); await simulateRestart('reading'); await retry('reading', 0); }
      const { revision } = await waitFor('confirm');
      assert.equal((await post(`/${id}/retry`, { revision })).status, 409);
      assert.equal((await post(`/${id}/confirm`, { revision, answers: {} })).status, 202);
      if (direct) {
        await waitFor('blocked'); await simulateRestart('bird');
        await retry('bird', 0);
        await retry('bird', 0);
      }
      const manual = await waitFor('decision');
      await delay(40);
      if (mode === 'incomplete') {
        assert.equal(manual.candidates.length, 1);
        const [bird] = manual.candidates;
        assert.equal(bird.status, 'unknown');
        assert.equal(
          (
            await post(`/${id}/adopt-edit`, {
              revision,
              image: bird.image,
              replacement,
              instruction: '换木色',
            })
          ).status,
          202,
        );
        const updated = await waitFor('decision');
        assert.equal(updated.candidates.length, 1);
        const adopted = updated.candidates[0].image;
        assert.notEqual(bird.image, adopted);
        assert.equal((await post(`/${id}/approve`, { revision, image: adopted })).status, 202);
        const done = await waitFor('done');
        assert.equal(done.approved, adopted);
        assert.equal(renders.length, 2);
        assert.deepEqual(renders[1].images, [
          await cropReference(source, shot.cadBox),
          await cropReference(replacement, shot.birdBox),
        ]);
        return;
      }
      assert.deepEqual(
        manual.candidates.map((c) => [c.attempt, c.status]),
        [[3, 'fail']],
      );
      assert.equal(renders.length, 3);
      for (const r of renders) assert.match(r.prompt, /可开启窗扇关闭/);
      assert.match(renders[2].prompt, /应为 open，实见 closed/);
      const image = manual.candidates.at(-1).image;
      assert.equal(
        (await post(`/${id}/manual`, { revision, image: 'stale-version', replacement })).status,
        409,
      );
      assert.equal(
        (
          await post(`/${id}/manual`, {
            revision,
            image,
            replacement: 'data:image/png;base64,c291cmNl',
          })
        ).status,
        400,
      );
      if (direct) {
        assert.equal(
          (await post(`/${id}/approve`, { revision, image: 'stale-version' })).status,
          409,
        );
        assert.equal((await post(`/${id}/approve`, { revision, image })).status, 202);
        const done = await waitFor('done');
        await simulateRestart('rooms');
        await retry('rooms', 3);
        assert.deepEqual((await waitFor('done')).candidates, done.candidates);
        assert.equal(done.approved, image);
        assert.equal(renders.length, 5);
        assert.equal(reviews, 4);
        assert.deepEqual(
          done.candidates.map((c) => c.subject),
          ['全屋鸟瞰', '客厅', '主卧'],
        );
        assert.deepEqual(renders[4].images, [
          await cropReference(source, shot.cadBox),
          await cropReference(versions[2], shot.birdBox),
        ]);
        return;
      }
      assert.equal((await post(`/${id}/manual`, { revision, image, replacement })).status, 202);
      if (mode === 'recompose' || mode === 'blocked-passage') {
        const delivered = await waitFor('done');
        assert.deepEqual(delivered.candidates.map(c => c.subject), ['全屋鸟瞰', '客厅']);
        const room = delivered.candidates[1];
        assert.equal(room.attempt, 2);
        assert.equal(room.status, 'fail');
        const response = await fetch(`${base}/${id}/image/${room.image}`, { headers: { authorization: 'Bearer test' } });
        assert.equal(response.status, 200);
        assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'), versions[4].split(',')[1]);
        if (mode === 'blocked-passage') assert.deepEqual(renders[3].images.slice(1), [source, replacement]);
        assert.equal(renders.length, 5);
        assert.match(renders[4].prompt, /全新构图/);
        assert.deepEqual(renders[4].images, renders[3].images);
        assert.ok(!renders[4].images.includes(versions[3]));
        return;
      }
      const done = await waitFor('done');
      assert.equal(done.approved, done.candidates[0].image);
      assert.equal(done.manualReview, undefined);
      assert.deepEqual(
        done.candidates.map((c) => c.subject),
        ['全屋鸟瞰', '客厅'],
      );
      const old = done.candidates[1].image;
      const edit = { revision, image: old, replacement, instruction: '只修改茶台' };
      assert.equal((await post(`/${id}/adopt-edit`, edit)).status, 202);
      assert.equal((await post(`/${id}/adopt-edit`, edit)).status, 409);
      assert.equal(
        (await fetch(`${base}/${id}/image/${old}`, { headers: { authorization: 'Bearer test' } }))
          .ok,
        false,
      );
      const edited = await waitFor('done');
      assert.equal(edited.candidates.length, 2);
      assert.equal(edited.candidates[1].adopted, true);
      assert.equal(edited.outputEdits, undefined);
      assert.notEqual(edited.candidates[1].image, old);
      assert.equal(reviews, 4);
      assert.deepEqual(renders[3].images, [
        await cropReference(source, shot.cadBox),
        await cropReference(replacement, shot.birdBox),
      ]);
      assert.match(renders[3].prompt, /客厅垭口.*茶台/);
      assert.equal((await post(`/${id}/manual`, { revision, image, replacement })).status, 409);
    },
  );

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
