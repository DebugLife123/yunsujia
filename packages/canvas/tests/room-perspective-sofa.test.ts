import { expect, test } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import { reconcileRecognizedSofa } from "../../../apps/canvas-demo/src/interior-room-layout";
import type { InteriorRoomFurniturePlan as Item } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { roomRectangle, type RoomCamera, type RoomLocation } from "../../../apps/canvas-demo/src/room-location";
import { normalizeRoomGeometry } from "../../../apps/canvas-demo/src/room-perspective";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";

const image = { width: 1200, height: 800 };
const location: RoomLocation = { floorPlanId: "plan", origin: "manual", points: roomRectangle({ x: 0, y: 0 }, { x: 1, y: 1 }) };
const camera: RoomCamera = { origin: "manual", start: { x: 0.5, y: 0.9 }, end: { x: 0.5, y: 0.1 } };
const sofa: NonNullable<Item["symbol"]> = {
    kind: "sofa", shape: "polygon", footprint: roomRectangle({ x: 0.2, y: 0.2 }, { x: 0.8, y: 0.5 }), backEdge: 0,
};
const item: Item = { category: "沙发", count: 1, relativePosition: "房间中部", symbol: sofa };
const project = (patch: Partial<Item>) => roomFurnitureGuideGeometry([{ ...item, ...patch }], location, image, []).furniture[0];

test("a validated seat row adds cushions without changing the number or footprint of sofas", () => {
    const source = { ...sofa, seatCenters: [0.3, 0.5, 0.7].map(x => ({ x, y: 0.35 })) };
    const result = describeRoomLayoutGeometry({ boundaries: [], furniture: [source] }, location.points, camera, 1.5);
    const [entry] = result.furniturePlan;
    expect(entry.appearance).toContain("三座直排沙发");
    expect(project(entry)).toMatchObject({ kind: "sofa", guideIndex: 0, backEdge: 0, footprint: sofa.footprint, cushionCount: 3 });
    expect(entry.symbol).not.toHaveProperty("cushionCount");
    const invalid = { ...source, seatCenters: [0.28, 0.3, 0.31].map(x => ({ x, y: 0.35 })) };
    const rejected = describeRoomLayoutGeometry({ boundaries: [], furniture: [invalid] }, location.points, camera, 1.5);
    expect(project(rejected.furniturePlan[0]).cushionCount).toBeUndefined();
});

test("explicit counts agree across variants and survive a manually specified front", () => {
    for (const label of ["二人沙发", "两人位沙发", "双座沙发", "２位沙发", "直排双人沙发"]) {
        expect(project({ category: label, appearance: "双座直排沙发，带扶手" }).cushionCount).toBe(2);
    }
    for (let n = 2; n <= 8; n++) expect(project({ category: n + "人沙发" }).cushionCount).toBe(n);
    expect(project({ category: "三人沙发", orientation: "图纸上方", edited: true })).toMatchObject({ backEdge: 2, cushionCount: 3 });
});

test("ambiguous, conflicting or nonstraight seating labels cannot create a row", () => {
    const mixed = { category: "三人沙发", appearance: "双座直排沙发，带扶手" };
    expect(project(mixed).cushionCount).toBeUndefined();
    expect(project(reconcileRecognizedSofa(mixed)).cushionCount).toBeUndefined();
    for (const category of ["沙发", "三人/四人沙发", "九人沙发", "1座沙发", "八座转角沙发", "三人L型沙发", "三人组合沙发"]) {
        expect(project({ category }).cushionCount).toBeUndefined();
    }
    for (const appearance of ["L 形转角沙发轮廓", "疑似三人沙发", "四座直排沙发", "9座直排沙发"]) {
        expect(project({ category: "三人沙发", appearance }).cushionCount).toBeUndefined();
    }
});

test("seat division requires the long back of a convex four-corner plan footprint", () => {
    const [a, b, c, d] = sofa.footprint;
    const invalid: Array<Partial<typeof sofa>> = [
        { backEdge: undefined }, { backEdge: 1 }, { backEdge: 4 }, { shape: "ellipse" },
        { footprint: [a, b, { x: 0.45, y: 0.28 }, d] },
        { footprint: [a, b, c, { x: 0.4, y: 0.5 }, { x: 0.4, y: 0.35 }, { x: 0.2, y: 0.35 }] },
    ];
    for (const patch of invalid) {
        const part = project({ category: "三人沙发", symbol: { ...sofa, ...patch } });
        expect(part.kind).toBe("sofa");
        expect(part.cushionCount).toBeUndefined();
    }
    expect(project({ category: "三人沙发", symbol: { ...sofa, footprint: [d, c, b, a] } }).cushionCount).toBe(3);
});

test("inventory totals, suggested styling and external projection flags provide no seating evidence", () => {
    expect(project({ count: 3 })).toBeUndefined();
    expect(project({ designDescription: "三座直排沙发", designDescriptionSource: "ai" }).cushionCount).toBeUndefined();
    const fake = { ...sofa, cushionCount: 4, doubleBed: true, appearanceSuggestion: "三人沙发" };
    expect(project({ symbol: fake })).not.toHaveProperty("cushionCount");
    const normalized = normalizeRoomGeometry({ furniture: [fake], boundaries: [] }, "recognition")!.furniture[0];
    expect(normalized).not.toHaveProperty("cushionCount");
    expect(normalized).not.toHaveProperty("doubleBed");
});
