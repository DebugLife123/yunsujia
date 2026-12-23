import { test, expect } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import { outlinedBoxes } from "../../../apps/canvas-demo/src/room-outlined-boxes";
import { roomRectangle, type RoomLayoutEdgeSample as Hint } from "../../../apps/canvas-demo/src/room-location";

const point = (x: number, y: number) => ({ x, y });
const rect = (x: number, y: number, u: number, v: number) => roomRectangle(point(x, y), point(u, v));
const outline = rect(0.1, 0.1, 0.9, 0.9);
const camera = { origin: "manual", start: point(0.5, 0.7), end: point(0.5, 0.3) } as const;
const align = (furniture: unknown[], samples: Hint[], boundaries: unknown[] = []) =>
    describeRoomLayoutGeometry({ furniture, boundaries }, outline, camera, 1, samples);
const item = (kind: string, footprint: typeof outline) => ({ kind, shape: "polygon", footprint });
const box = (kind: Hint["kind"], x: number, y: number, u: number, v: number): Hint =>
    ({ kind, from: point(x, y), to: point(u, v) });

test("an omitted door needs the detected leaf and arc, two measured jambs and a clear crossing", () => {
    const swing = box("swing", 0.1, 0.84, 0.1, 0.6);
    const samples = [swing, box("continuous-floor", 0.1, 0.81, 0.1, 0.65),
        box("solid", 0.1, 0.9, 0.1, 0.84), box("solid", 0.1, 0.6, 0.1, 0.1)];
    const door = { ...swing, kind: "door" };
    expect(align([], samples).structureEdges).toContainEqual(door);
    for (const s of samples) expect(align([], samples.filter(it => it !== s)).structureEdges).not.toContainEqual(door);
    expect(align([], [...samples, swing]).structureEdges).not.toContainEqual(door);
    expect(align([], samples, [{ ...swing, kind: "window" }]).structureEdges).not.toContainEqual(door);
});

test("a corner window needs two perpendicular tracks ending at measured walls", () => {
    const samples = [box("solid", 0.1, 0.1, 0.72, 0.1), box("rails", 0.73, 0.1, 0.9, 0.1),
        box("rails", 0.9, 0.1, 0.9, 0.6), box("solid", 0.9, 0.61, 0.9, 0.9)];
    const windows = (hints: Hint[], edges: unknown[] = []) => align([], hints, edges).structureEdges.filter(e => e.kind === "window");
    expect(windows(samples)).toEqual([{ kind: "window", from: samples[0].to, to: outline[1] },
        { kind: "window", from: outline[1], to: samples[3].from }]);
    for (const s of samples) expect(windows(samples.filter(it => it !== s))).toHaveLength(0);
    expect(windows(samples, [{ ...samples[2], kind: "door" }])).toHaveLength(0);
    expect(windows(samples, [{ ...samples[1], kind: "window" }])).toHaveLength(2);
});

test("a measured short span nested inside an accepted wall does not double the wall", () => {
    const wall = { kind: "wall", from: outline[0], to: outline[1] };
    const hints = [box("solid", 0.1, 0.1, 0.24, 0.1), box("solid", 0.36, 0.106, 0.83, 0.106)];
    expect(align([], hints, [wall]).structureEdges.filter(e => e.kind === "wall")).toHaveLength(1);
});

test("a closed table frame refines a matching item but cannot create one", () => {
    const w = 400, data = new Uint8ClampedArray(4 * w * w).fill(255);
    const fill = (x: number, y: number) => data.fill(80, (y * w + x) * 4, (y * w + x) * 4 + 3);
    const read = () => outlinedBoxes(data, w, w, rect(40, 40, 360, 360), 320);
    for (let x = 140; x <= 260; x++) { fill(x, 150); fill(x, 210); }
    for (let y = 150; y <= 210; y++) fill(140, y);
    expect(read()).toHaveLength(0);
    for (let y = 150; y <= 210; y++) fill(260, y);
    const hints = read();
    expect(hints).toEqual([box("box", 0.35, 0.375, 0.65, 0.525)]);
    expect(align([], hints).furniturePlan).toHaveLength(0);
    const table = item("coffee-table", rect(0.34, 0.36, 0.64, 0.49));
    const output = align([table], hints);
    expect(output.furniturePlan[0].symbol.footprint).toEqual(rect(0.35, 0.375, 0.65, 0.525));
    expect(output.perspective.furniture[0].footprint).toEqual(output.furniturePlan[0].symbol.footprint);
    expect(align([table], [...hints, ...hints]).furniturePlan[0].symbol.footprint).toEqual(table.footprint);
    expect(align([{ ...table, shape: "ellipse" }], hints).furniturePlan[0].symbol.footprint).toEqual(table.footprint);
});

test("a rotated armchair matches a unique nearby chair, never a distant one", () => {
    const footprint = [point(0.3, 0.38), point(0.42, 0.5), point(0.3, 0.62), point(0.18, 0.5)];
    const chair = item("chair", rect(0.2, 0.39, 0.35, 0.54));
    const distant = item("chair", rect(0.6, 0.4, 0.75, 0.55));
    const hint: Hint = { kind: "angled-chair", footprint, from: footprint[0], to: footprint[2], backEdge: 2 };
    const result = align([chair, distant], [hint]);
    expect(result.furniturePlan[0].symbol).toMatchObject({ footprint, backEdge: 2, armrests: true });
    expect(result.furniturePlan[1].symbol.footprint).toEqual(distant.footprint);
    expect(align([chair, chair], [hint]).furniturePlan[0].symbol.footprint).toEqual(chair.footprint);
    expect(align([chair], [{ ...hint, footprint: [] }]).furniturePlan[0].symbol.footprint).toEqual(chair.footprint);
});

test("a thin screen requires an enclosing console and does not create a table or a TV", () => {
    const screen = box("screen-strip", 0.35, 0.11, 0.65, 0.12);
    const cabinet = box("casework", 0.1, 0.1, 0.9, 0.16);
    const tv = item("tv", rect(0.36, 0.109, 0.61, 0.122));
    const console = item("tv-console", rect(0.23, 0.105, 0.78, 0.145));
    const table = { ...tv, kind: "coffee-table" };
    expect(align([table], [screen, cabinet]).furniturePlan).toEqual([]);
    expect(align([table], [screen]).furniturePlan).toHaveLength(1);
    const rows = align([tv, console], [screen, cabinet]).furniturePlan;
    expect(rows[0].symbol.footprint).toEqual(roomRectangle(screen.from, screen.to));
    expect(rows[1].symbol.footprint).toEqual(roomRectangle(cabinet.from, cabinet.to));
});

test("a wardrobe needs a backing wall to use the measured depth", () => {
    const hints = [box("box", 0.1, 0.1, 0.22, 0.48), box("solid", 0.1, 0.1, 0.1, 0.52)];
    const wardrobe = item("tall-cabinet", rect(0.11, 0.14, 0.22, 0.55));
    expect(align([wardrobe], hints.slice(0, 1)).furniturePlan[0].symbol.footprint).toEqual(wardrobe.footprint);
    expect(align([wardrobe], hints).furniturePlan[0].symbol.footprint).toEqual(rect(0.1, 0.1, 0.22, 0.48));
});

test("chair and desk snap together only at an isolated work position", () => {
    const table = { ...item("table", rect(0.43, 0.2, 0.71, 0.35)), visibleName: "书桌" };
    const seat = { ...item("chair", rect(0.48, 0.39, 0.62, 0.49)), backEdge: 0 };
    const hints = [box("box", 0.41, 0.15, 0.69, 0.3), box("box", 0.49, 0.32, 0.61, 0.44)];
    const result = align([table, seat], hints);
    expect(result.furniturePlan[1].symbol).toMatchObject({ footprint: rect(0.49, 0.32, 0.61, 0.44), backEdge: 0 });
    expect(align([{ ...table, visibleName: "餐桌" }, seat], hints).furniturePlan[1].symbol.footprint).toEqual(seat.footprint);
});
