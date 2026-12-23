import { expect, test } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import { sampleRoomEdges, type RoomCamera, type RoomLayoutEdgeSample } from "../../../apps/canvas-demo/src/room-location";

const point = (x: number, y: number) => ({ x, y });
const room = [point(0.2, 0.2), point(0.8, 0.2), point(0.8, 0.8), point(0.2, 0.8)];
const camera: RoomCamera = { origin: "manual", start: point(0.5, 0.6), end: point(0.5, 0.4) };
const testPlan = (ink: (x: number, y: number) => boolean, size = 500) => {
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (ink(x, y)) data.fill(32, (size * y + x) * 4, (size * y + x) * 4 + 3);
    }
    return { canvas: { width: size, height: size }, getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D;
};
const outline = (kind: "wall" | "open") => room.map((from, i) => ({ kind, from, to: room[(i + 1) % room.length] }));
const nested = [point(0.2, 0.36), point(0.45, 0.36), point(0.45, 0.2), ...room.slice(1)];
const layout = (boundaries: unknown[], samples: RoomLayoutEdgeSample[] = [], points = room) =>
    describeRoomLayoutGeometry({ boundaries, furniture: [] }, points, camera, 1, samples);

test("paired thin lines recover an interior wall face regardless of polygon winding", () => {
    const plan = testPlan((x, y) => (y === 100 || y === 82) && x >= 100 && x <= 400);
    for (const points of [room, room.slice().reverse()]) {
        const samples = sampleRoomEdges(plan, points);
        const solids = samples.filter(({ kind }) => kind === "solid");
        expect(solids).toHaveLength(1);
        expect(solids[0].from.y).toBeCloseTo(0.2);
        expect(layout([], samples, points).structureEdges.map((edge) => edge.kind)).toEqual(["wall"]);
    }
});

test("white paper, single lines, furniture inside the room and repeated window rails never create walls", () => {
    for (const ys of [[], [100], [100, 122], [100, 94, 88, 82]]) {
        expect(sampleRoomEdges(testPlan((x, y) => ys.includes(y)), room)).toEqual([]);
    }
});

test("a filled wall remains valid and a coincident hallucinated door is discarded", () => {
    const samples = sampleRoomEdges(testPlan((x, y) => y >= 90 && y <= 100), room);
    const data = layout([{ kind: "door", from: point(0.35, 0.2), to: point(0.6, 0.2) }], samples);
    expect(data.structureEdges.map(({ kind }) => kind)).toEqual(["wall"]);
    expect(data.landmarks.front).toBe("墙体");
});

test("crossing strokes cannot split the inner face of an outlined wall", () => {
    const samples = sampleRoomEdges(testPlan((x, y) => y === 82 || y === 100 || x >= 210 && x <= 221 && y < 85), room);
    const solids = samples.filter(({ kind }) => kind === "solid");
    expect(solids).toHaveLength(1);
    expect(solids[0]).toMatchObject({ from: room[0], to: room[1] });
});

test("a clear passage through a pair of lines stays open when the model returns a full wall", () => {
    const samples = sampleRoomEdges(testPlan((x, y) => (y === 82 || y === 100) && (x < 210 || x > 300)), room);
    const gap = { kind: "open", from: point(0.42, 0.2), to: point(0.6, 0.2) };
    const data = layout([outline("wall")[0], gap], samples);
    expect(data.structureEdges.map(({ kind }) => kind)).toEqual(["wall", "wall", "open"]);
    expect(data.landmarks.front).toBe("开放口");
});

test("a re-entrant corner bounded by two outlined walls retains both open sides", () => {
    const plan = testPlan((x, y) => (x >= 225 && x <= 400 && (y === 100 || y === 83))
        || (y >= 180 && y <= 400 && (x === 100 || x === 83)));
    const samples = sampleRoomEdges(plan, nested);
    const data = layout([], samples, nested);
    expect(data.structureEdges.filter(({ kind }) => kind === "wall")).toHaveLength(2);
    expect(data.structureEdges.filter(({ kind }) => kind === "open")).toHaveLength(2);
});

test("without samples a traced selection cannot become a four-sided enclosure", () => {
    for (const kind of ["wall", "open"] as const) {
        const data = layout(outline(kind));
        expect(data.structureEdges).toEqual([]);
        expect(data.perspective.boundaries).toEqual([]);
        expect(data.landmarks).toEqual({});
        expect(data.space).toBe("");
    }
});

test("without samples a window and a passage split a wall for both plan and perspective", () => {
    for (const kind of ["window", "open"] as const) {
        const data = layout([outline("wall")[0], { kind, from: point(0.35, 0.2), to: point(0.55, 0.2) }]);
        expect(data.structureEdges.map((edge) => edge.kind)).toEqual(["wall", "wall", kind]);
        expect(data.perspective.boundaries).toEqual(data.structureEdges);
        expect(data.landmarks.front).toBe(kind === "window" ? "窗" : "开放口");
    }
});

test("four rails need end caps and a model identification before a window is accepted", () => {
    const frame = testPlan((x, y) => (x >= 100 && x <= 400 && [100, 94, 88, 82].includes(y))
        || (y <= 100 && y >= 82 && [100, 400].includes(x)));
    const samples = sampleRoomEdges(frame, room);
    expect(samples.map(({ kind }) => kind)).toEqual(["rails"]);
    expect(layout([], samples).structureEdges).toEqual([]);
    expect(layout([{ kind: "window", from: point(0.22, 0.2), to: point(0.78, 0.2) }], samples).structureEdges)
        .toEqual([{ kind: "window", from: room[0], to: room[1] }]);
});

test("a segmented band proposes a cabinet but cannot create an inventory entry or a wall by itself", () => {
    const panel = testPlan((x, y) => x >= 100 && x <= 400 && ([100, 120, 145].includes(y) || (x % 30 === 0 && y > 100 && y < 145)));
    const samples = sampleRoomEdges(panel, room);
    expect(samples.some(({ kind }) => kind === "casework")).toBe(true);
    expect(layout([], samples).furniturePlan).toEqual([]);
    expect(layout([], samples).structureEdges).toEqual([]);
    const plain = testPlan((x, y) => [100, 145].includes(y));
    expect(sampleRoomEdges(plain, room).some(({ kind }) => kind === "casework")).toBe(false);
});

test("a ring can refine a recognized lamp within its desktop only", () => {
    const plan = testPlan((x, y) => {
        const radius = Math.hypot(x - 250, y - 250);
        return Math.abs(radius - 14) <= 0.7 || Math.abs(radius - 6) <= 0.7;
    });
    const samples = sampleRoomEdges(plan, room);
    expect(samples.some(({ kind }) => kind === "round")).toBe(true);
    const lamp = { kind: "other", visibleName: "台灯", shape: "polygon", footprint: [
        point(0.47, 0.44), point(0.53, 0.44), point(0.53, 0.49), point(0.47, 0.49)] };
    const table = { kind: "table", shape: "polygon", footprint: [
        point(0.35, 0.35), point(0.65, 0.35), point(0.65, 0.65), point(0.35, 0.65)] };
    const refine = (furniture: unknown[]) => describeRoomLayoutGeometry({ boundaries: [], furniture }, room, camera, 1, samples);
    expect(refine([table]).furniturePlan).toHaveLength(1);
    expect(refine([lamp]).furniturePlan[0].symbol.footprint).toEqual(lamp.footprint);
    const result = refine([lamp, table]);
    const symbol = result.furniturePlan[0].symbol;
    expect(symbol.shape).toBe("ellipse");
    expect((symbol.footprint[0].y + symbol.footprint[2].y) / 2).toBeCloseTo(0.5, 2);
    expect(result.perspective.furniture[0].footprint).toEqual(symbol.footprint);
});

const rectangle = (x: number, y: number, w: number, h: number) =>
    [point(x, y), point(x + w, y), point(x + w, y + h), point(x, y + h)];

test("recognition preserves explicit armrests in both the inventory symbol and the perspective", () => {
    const furniture = [
        { kind: "chair", shape: "polygon", footprint: rectangle(0.3, 0.3, 0.08, 0.1), armrests: true },
        { kind: "sofa", shape: "polygon", footprint: rectangle(0.3, 0.55, 0.32, 0.1), armrests: false },
        { kind: "chair", shape: "polygon", footprint: rectangle(0.55, 0.3, 0.08, 0.1), appearanceSuggestion: "带扶手的木椅" },
    ];
    const result = describeRoomLayoutGeometry({ boundaries: [], furniture }, room, camera, 1, []);
    expect(result.furniturePlan.map(({ symbol }) => symbol.armrests)).toEqual([true, false, undefined]);
    expect(result.perspective.furniture.map((item) => item.armrests)).toEqual([true, false, undefined]);
});

test("a window over a solid wall and a confirmed long cabinet needs one framed alternative", () => {
    const wall: RoomLayoutEdgeSample = { from: room[1], to: room[2], kind: "solid" };
    const side: RoomLayoutEdgeSample = { from: room[3], to: room[0], kind: "solid" };
    const rail: RoomLayoutEdgeSample = { from: room[2], to: room[3], kind: "rails" };
    const cabinet: RoomLayoutEdgeSample = { from: room[1], to: point(0.71, 0.77), kind: "casework" };
    const source = { boundaries: [{ ...wall, kind: "window" }], furniture: [
        { kind: "tall-cabinet", shape: "polygon", footprint: rectangle(0.72, 0.22, 0.08, 0.51) }] };
    const run = (extra: RoomLayoutEdgeSample[]) => describeRoomLayoutGeometry(source, room, camera, 1, [wall, side, cabinet, ...extra]);
    const data = run([rail]);
    expect(data.structureEdges).toContainEqual({ ...wall, kind: "wall" });
    expect(data.structureEdges).toContainEqual({ ...rail, kind: "window" });
    expect(data.furniturePlan).toHaveLength(1);
    expect(data.furniturePlan[0].symbol.footprint).toEqual([point(0.71, 0.2), room[1], point(0.8, 0.77), point(0.71, 0.77)]);
    expect(run([]).structureEdges.some(({ kind }) => kind === "window")).toBe(false);
    expect(run([rail, { kind: "rails", from: room[0], to: room[1] }]).structureEdges.some(({ kind }) => kind === "window")).toBe(false);
    const missing = describeRoomLayoutGeometry({ ...source, furniture: [] }, room, camera, 1, [wall, side, cabinet, rail]);
    expect(missing.furniturePlan).toEqual([]);
    expect(missing.structureEdges).toContainEqual({ ...rail, kind: "window" });
});

test("a lamp merged with its desk is separated only with a unique inner circle and a nearby chair", () => {
    const circle: RoomLayoutEdgeSample = { from: point(0.48, 0.56), to: point(0.52, 0.6), kind: "round" };
    const merged = { kind: "other", visibleName: "台灯", shape: "polygon", footprint: rectangle(0.44, 0.4, 0.12, 0.24) };
    const seat = { kind: "chair", shape: "polygon", footprint: rectangle(0.34, 0.45, 0.08, 0.1) };
    const run = (furniture: unknown[], samples: RoomLayoutEdgeSample[]) => describeRoomLayoutGeometry({ boundaries: [], furniture }, room, camera, 1, samples);
    const split = run([merged, seat], [circle]);
    expect(split.furniturePlan.map(({ category }) => category)).toEqual(["台灯", "椅子", "书桌"]);
    expect(split.furniturePlan[0].symbol.footprint[0]).toEqual(circle.from);
    expect(split.furniturePlan[2].symbol.footprint).toEqual(merged.footprint);
    expect(split.perspective.furniture[2].footprint).toEqual(merged.footprint);
    expect(run([merged, seat], []).furniturePlan).toHaveLength(2);
    expect(run([merged], [circle]).furniturePlan).toHaveLength(1);
    expect(run([merged, seat], [circle, circle]).furniturePlan).toHaveLength(2);
    const smallTable = { ...merged, visibleName: "边几" };
    const lamp = { ...merged, footprint: rectangle(0.48, 0.56, 0.04, 0.04) };
    expect(run([smallTable, seat, lamp], [circle]).furniturePlan[0].category).toBe("书桌");
    expect(run([smallTable, seat], [circle]).furniturePlan[0].category).toBe("边几");
});
