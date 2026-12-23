import { expect, test } from "vitest";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { roomFurnitureMarks } from "../../../apps/canvas-demo/src/interior-room-layout";
import { roomRectangle, type RoomLocation, type RoomPoint } from "../../../apps/canvas-demo/src/room-location";
import type { InteriorRoomFurniturePlan as Item } from "../../../apps/canvas-demo/src/interior-workflow-persistence";

const image = { width: 1200, height: 800 };
const location: RoomLocation = { origin: "manual", floorPlanId: "plan",
    points: roomRectangle({ x: 0, y: 0 }, { x: 1, y: 1 }) };
const item = (footprint: RoomPoint[], backEdge?: number): Item => ({
    category: "马桶（含水箱）", count: 1, relativePosition: "靠墙",
    symbol: { kind: "other", shape: "polygon", footprint, backEdge },
});
const bowl = [[0, 0], [60, 0], [60, 72], [46, 93], [26, 100], [7, 90], [0, 67]];
const footprint = bowl.map(([x, y]) => ({ x: 0.35 + x / image.width, y: 0.3 + y / image.height }));

test("a rounded WC uses an oriented box only in the guide, preserving inventory and plan marks", () => {
    const input = item(footprint, 0);
    const before = JSON.stringify(input);
    const guide = roomFurnitureGuideGeometry([input], location, image, []);
    expect(guide.furniture).toHaveLength(1);
    const [wc] = guide.furniture;
    expect(wc).toMatchObject({ fixture: "wc", guideIndex: 0, backEdge: 0 });
    expect(wc.footprint).toHaveLength(4);
    expect(wc.footprint[0].y).toBeCloseTo(0.3);
    expect(wc.footprint[2].y).toBeCloseTo(0.425);
    expect(wc.footprint[2].x).toBeCloseTo(0.4);
    expect(JSON.stringify(input)).toBe(before);
    expect(roomFurnitureMarks([input], location, image)[0]).toMatchObject({ id: "F01", outline: footprint, front: "下" });
});

test("an oblique tank remains at the back for either winding on a non-square image", () => {
    const angled = bowl.map(([x, y]) => ({
        x: 0.5 + (0.8 * x - 0.6 * y) / image.width, y: 0.4 + (0.6 * x + 0.8 * y) / image.height,
    }));
    for (const input of [item(angled, 0), item([...angled].reverse(), angled.length - 2)]) {
        const [wc] = roomFurnitureGuideGeometry([input], location, image, []).furniture;
        const [a, b, , d] = wc.footprint;
        expect(wc.backEdge).toBe(0);
        expect(Math.abs(a.x - b.x) * image.width).toBeCloseTo(48);
        expect(Math.abs(a.y - b.y) * image.height).toBeCloseTo(36);
        expect((d.x - a.x) * image.width).toBeCloseTo(-60);
        expect((d.y - a.y) * image.height).toBeCloseTo(80);
    }
});

test("unverified backs and invalid notches do not invent a tank, and existing quads pass through", () => {
    for (const entry of [item(footprint), item(footprint, 99), item(footprint, 3)]) {
        expect(roomFurnitureGuideGeometry([entry], location, image, []).furniture).toHaveLength(0);
    }
    const four = roomRectangle({ x: 0.1, y: 0.1 }, { x: 0.18, y: 0.27 });
    const [wc] = roomFurnitureGuideGeometry([item(four)], location, image, []).furniture;
    expect(wc.footprint).toEqual(four);
    expect(wc.backEdge).toBeUndefined();
});
