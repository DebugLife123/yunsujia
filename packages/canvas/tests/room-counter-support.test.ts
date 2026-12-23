import { expect, test } from "vitest";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { roomRectangle, type RoomLocation, type RoomPoint } from "../../../apps/canvas-demo/src/room-location";
import { roomFurnitureMarks } from "../../../apps/canvas-demo/src/interior-room-layout";
import type { InteriorRoomFurniturePlan as Item } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { bitmapFrame } from "../../../apps/canvas-demo/src/room-guide-input";

const rect = (x: number, y: number, r: number, b: number) => roomRectangle({ x, y }, { x: r, y: b });
const location: RoomLocation = { origin: "manual", floorPlanId: "test", points: rect(0, 0, 1, 1) };
const image = { width: 1000, height: 800 };
const item = (category: string, footprint: RoomPoint[], backEdge?: number): Item => ({
    category, count: 1, symbol: { kind: /柜$/.test(category) ? "low-cabinet" : "other", shape: "polygon", footprint, backEdge },
});
const geometry = (items: Item[]) => roomFurnitureGuideGeometry(items, location, image, []);
const left = item("地柜", rect(0.1, 0.1, 0.5, 0.32), 0);
const right = item("地柜", rect(0.5, 0.1, 0.9, 0.32), 0);
const sink = item("水槽", rect(0.4, 0.13, 0.6, 0.27));

test("a sink can span two adjacent base cabinets without merging their inventory rows", () => {
    const items = [left, right, sink], original = structuredClone(items);
    expect(geometry(items).furniture).toMatchObject([
        { guideIndex: 0, fixture: "counter" }, { guideIndex: 1, fixture: "counter" },
        { guideIndex: 2, fixture: "sink", supportIndex: 0, supportIndices: [0, 1], backEdge: 0 },
    ]);
    expect(items).toEqual(original);
});

test("a generic low 橱柜 is promoted only by a confirmed kitchen insert", () => {
    const base = item("橱柜", rect(0.1, 0.1, 0.9, 0.32));
    expect(geometry([base]).furniture[0].fixture).toBeUndefined();
    expect(geometry([base, sink]).furniture).toMatchObject([{ fixture: "counter" }, { fixture: "sink", supportIndex: 0 }]);
    const tall: Item = { ...base, symbol: { ...base.symbol!, kind: "tall-cabinet" } };
    expect(geometry([tall, sink]).furniture.map(p => p.fixture)).toEqual([undefined]);
});

test("a hob may precede all three supports in the inventory or lie between them", () => {
    const hob = { ...sink, category: "灶台" };
    const bases = [item("厨房地柜", rect(0.54, 0.1, 0.9, 0.32)), item("地柜", rect(0.1, 0.1, 0.46, 0.32)),
        item("厨房地柜", rect(0.46, 0.1, 0.54, 0.32))];
    for (const i of [0, 1, 3]) {
        const items = [...bases];
        items.splice(i, 0, hob);
        const indices = bases.map(b => items.indexOf(b));
        expect(geometry(items).furniture[i]).toMatchObject({ fixture: "hob", supportIndex: indices[0], supportIndices: indices });
    }
});

test("round basins only use compatible vanity cabinets", () => {
    const basin: Item = { ...sink, category: "台盆", symbol: { ...sink.symbol!, shape: "ellipse" } };
    const vanity = [left, right].map(base => ({ ...base, category: "洗手台柜" }));
    expect(geometry([basin, ...vanity]).furniture[0]).toMatchObject({ fixture: "basin", supportIndices: [1, 2] });
    expect(geometry([basin, left, vanity[1]]).furniture.map(p => p.fixture)).toEqual([undefined, "vanity"]);
    expect(geometry([sink, ...vanity]).furniture.map(p => p.fixture)).toEqual(["vanity", "vanity"]);
});

test("a gap, overlapping cabinets or a duplicate row cannot support an insert", () => {
    for (const bases of [
        [left, item("地柜", rect(0.501, 0.1, 0.9, 0.32))],
        [left, item("地柜", rect(0.49, 0.1, 0.9, 0.32))],
        [left, right, right],
    ]) {
        const { furniture } = geometry([sink, ...bases]);
        expect(furniture).toHaveLength(bases.length);
        expect(furniture.every(p => p.fixture === undefined)).toBe(true);
    }
});

test("a diagonal seam uses actual footprints, and conflicting cabinet backs do not select a tap direction", () => {
    const rotate = ({ x, y }: RoomPoint) => ({
        x: 0.5 + 0.8 * (x - 0.5) - 0.48 * (y - 0.2),
        y: 0.5 + 0.75 * (x - 0.5) + 0.8 * (y - 0.2),
    });
    const rotated = [left, right, sink].map((base, i) =>
        item(base.category, base.symbol!.footprint.map(rotate), i === 1 ? 2 : base.symbol!.backEdge));
    const insert = geometry(rotated).furniture[2];
    expect(insert.supportIndices).toEqual([0, 1]);
    expect(insert.backEdge).toBeUndefined();
});

test("an enclosed hole in the worktop cannot be masked by a high area coverage", () => {
    const frames = [left, item("地柜", rect(0.52, 0.1, 0.9, 0.32)), item("地柜", rect(0.5, 0.1, 0.52, 0.18)),
        item("地柜", rect(0.5, 0.2, 0.52, 0.32))];
    expect(geometry([sink, ...frames]).furniture).toHaveLength(frames.length);
});

test("a U-shaped counter leaves its cutout empty and places the tap along the nearest wall of each return", () => {
    const counter = item("厨房地柜", [
        { x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.7, y: 0.9 },
        { x: 0.7, y: 0.3 }, { x: 0.3, y: 0.3 }, { x: 0.3, y: 0.9 }, { x: 0.1, y: 0.9 },
    ]);
    const walls = [0.1, 0.9].map(x => ({ kind: "wall" as const, from: { x, y: 0.1 }, to: { x, y: 0.9 } }));
    const items = [counter, item("水槽", rect(0.12, 0.45, 0.28, 0.7)), item("灶台", rect(0.72, 0.55, 0.88, 0.8)),
        item("水槽", rect(0.4, 0.45, 0.6, 0.7)), item("水槽", rect(0.72, 0.32, 0.88, 0.51), 2)];
    const { furniture } = roomFurnitureGuideGeometry(items, location, image, walls);
    expect(furniture).toMatchObject([{ guideIndex: 0 }, { guideIndex: 1, backEdge: 3, supportIndex: 0 },
        { guideIndex: 2, backEdge: 1, supportIndex: 0 }, { guideIndex: 4, backEdge: 2, supportIndex: 0 }]);
});

test("a corner cabinet entirely inside an L-shaped room need not contain the centre of its bounding box", () => {
    const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 0.3 }, { x: 0.3, y: 0.3 }, { x: 0.3, y: 1 }, { x: 0, y: 1 }];
    const cabinet = item("厨房地柜", points);
    const room = { ...location, points };
    expect(roomFurnitureGuideGeometry([cabinet, sink], room, image, []).furniture).toMatchObject([
        { fixture: "counter" }, { fixture: "sink", supportIndex: 0 },
    ]);
    const outside = item("厨房地柜", points.map(p => ({ ...p, y: p.y === 0.3 ? 0.45 : p.y })));
    expect(roomFurnitureGuideGeometry([outside, sink], room, image, []).furniture).toEqual([]);
});

test("prompt names every visible supporting cabinet with its original F number and never reintroduces a hidden one", () => {
    const items = [left, right, sink], marks = roomFurnitureMarks(items, location, image);
    const text = (ids: number[]) => bitmapFrame(geometry(items), {
        visibleStructure: true, dataUrl: "",
        visibleFurniture: new Map(ids.map(i => [i, { left: 0.2, right: 0.7, pixels: 90 }])),
    }, marks, items).text;
    expect(text([0, 1, 2])).toContain("F03 水槽位于F01 地柜、F02 地柜共用的连续台面上。");
    expect(text([0, 2])).not.toMatch(/F02|连续台面/);
    expect(text([0, 1])).not.toMatch(/F03|连续台面/);
});
