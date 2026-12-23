import { expect, test } from "vitest";
import type { InteriorRoomLayoutResult } from "../../../apps/canvas-demo/src/interior-room-layout";
import { chooseFirstRoomCamera } from "../../../apps/canvas-demo/src/room-auto-camera";
import { roomRectangle, type RoomLocation } from "../../../apps/canvas-demo/src/room-location";
import { measureRoomView } from "../../../apps/canvas-demo/src/room-perspective";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { roomBoundaryText } from "../../../apps/canvas-demo/src/room-plan-relations";

const square = { width: 1024, height: 1024 };
const landscape = { width: 1536, height: 1024 };

// The AI selection stops 64 pixels before a wall on a 480-pixel room span.
// Both chairs are already visible, but the original view faces away from the wall.
function scene(transpose = false) {
    const image = transpose ? { width: 640, height: 1000 } : { width: 1000, height: 640 };
    const p = (x: number, y: number) => transpose ? { x: y / 640, y: x / 1000 } : { x: x / 1000, y: y / 640 };
    const location: RoomLocation = { floorPlanId: "paper", origin: "ai", points: roomRectangle(p(130, 80), p(770, 560)) };
    const wall = { kind: "wall" as const, from: p(834, 110), to: p(834, 530) };
    const layout: InteriorRoomLayoutResult = {
        camera: { origin: "ai", start: p(718, 320), end: p(180, 320) },
        landmarks: { front: "原镜头正前方" }, space: "", structureEdges: [wall],
        perspective: { boundaries: [wall], furniture: [] },
        furniturePlan: [240, 400].map(y => ({
            category: "椅子", count: 1, relativePosition: "", reference: { assetId: "model-" + y },
            symbol: { kind: "chair", shape: "polygon", footprint: roomRectangle(p(435, y - 31), p(497, y + 31)) },
        })),
    };
    const choose = (clear = true) => chooseFirstRoomCamera(layout, location, image, square, () => clear);
    return { image, location, layout, p, wall, choose };
}

test.each([false, true])("the first AI view retains furniture and reveals the measured wall (transposed=%s)", transpose => {
    const { image, location, layout, wall } = scene(transpose);
    const geometry = roomFurnitureGuideGeometry(layout.furniturePlan, location, image, [wall]);
    const before = structuredClone(layout);
    for (const frame of [square, landscape]) {
        const initial = measureRoomView(location, layout.camera, geometry, image, frame);
        expect(initial?.visibleStructure).toBe(false);
        expect(initial?.visibleFurniture.size).toBe(2);
        const selected = chooseFirstRoomCamera(layout, location, image, frame, () => true);
        const { start, end, origin } = selected.camera;
        expect(origin).toBe("ai");
        expect(transpose ? end.y > start.y : end.x > start.x).toBe(true);
        expect(transpose ? end.x : end.y).toBe(transpose ? start.x : start.y);
        const view = measureRoomView(location, selected.camera, geometry, image, frame);
        expect(view?.visibleStructure).toBe(true);
        expect(view?.structureShare).toBeGreaterThanOrEqual(0.05);
        expect(view?.visibleFurniture.size).toBe(2);
        expect(selected.landmarks).toEqual({});
        expect(selected.furniturePlan).toBe(layout.furniturePlan);
        expect(selected.perspective).toBe(layout.perspective);
        expect(layout).toEqual(before);
    }
    const room = { id: "r", name: "书房", type: "书房", brief: "", referenceAssetIds: [], location, layoutAnalysis: {
        floorPlanId: location.floorPlanId, points: location.points, roomName: "书房", roomType: "书房", structureEdges: [wall],
    } };
    expect(roomBoundaryText(room, image, [], true)).toContain(transpose ? "图纸下侧的实墙" : "图纸右侧的实墙");
});

test("reversing a measured wall leaves the camera selection unchanged", () => {
    const { wall, layout, location, image } = scene();
    // Only the two symmetric off-center views have clear floor.
    const choose = () => chooseFirstRoomCamera(layout, location, image, square, point => Math.abs(point.y - 320) > 20);
    const first = choose();
    expect(first).not.toBe(layout);
    [wall.from, wall.to] = [wall.to, wall.from];
    expect(choose().camera).toEqual(first.camera);
});

test("the camera and landmarks survive an already usable view or a lack of clear floor", () => {
    const { choose, layout } = scene();
    expect(choose(false)).toBe(layout);
    [layout.camera.start, layout.camera.end] = [layout.camera.end, layout.camera.start];
    expect(choose()).toBe(layout);
    expect(layout.landmarks.front).toBe("原镜头正前方");
});

test.each(["manual", "plan"] as const)("a %s arrow always takes precedence", origin => {
    const { choose, layout } = scene();
    layout.camera.origin = origin;
    expect(choose()).toBe(layout);
});

test.each(["manual", "cad"] as const)("a %s selection keeps its original view", origin => {
    const { choose, layout, location } = scene();
    location.origin = origin;
    expect(choose()).toBe(layout);
});

test.each(["door", "window", "glazing", "open"] as const)("a known %s prevents retargeting even outside the initial frame", kind => {
    const { choose, layout, p } = scene();
    const edge = { kind, from: p(770, 80), to: p(770, 155) };
    layout.perspective!.boundaries.push(edge);
    layout.structureEdges!.push(edge);
    expect(choose()).toBe(layout);
});

test("missing structure or an incomplete inventory does not justify a change", () => {
    const { choose, layout, wall } = scene();
    layout.structureEdges = [];
    expect(choose()).toBe(layout);
    layout.structureEdges = [wall];
    layout.furniturePlan.push({ category: "待确认", count: 1, relativePosition: "" });
    expect(choose()).toBe(layout);
    layout.furniturePlan = [];
    expect(choose()).toBe(layout);
});

test("a notch crossing the viewing axis prevents a camera on the far side", () => {
    const { choose, location, layout, p } = scene();
    location.points.splice(1, 0, p(570, 80), p(570, 465), p(620, 465), p(620, 80));
    expect(choose()).toBe(layout);
});

test("empty plan pixels inside a chair footprint are not clear floor", () => {
    const { location, layout, image } = scene();
    const insideChair = ({ x, y }: { x: number; y: number }) => x > 435 && x < 497 && y > 209 && y < 271;
    expect(chooseFirstRoomCamera(layout, location, image, square, insideChair)).toBe(layout);
});

test("a shorter partition between the arrow tip and target wall blocks that aim", () => {
    const { choose, layout, p } = scene();
    const partition = { kind: "wall" as const, from: p(754, 215), to: p(754, 425) };
    layout.structureEdges!.push(partition);
    layout.perspective!.boundaries.push(partition);
    expect(choose()).toBe(layout);
});

test("bringing a wall into view cannot trade away the chairs behind a tall cabinet", () => {
    const { choose, location, layout, image, p, wall } = scene();
    layout.furniturePlan.push({ category: "高柜", count: 1, relativePosition: "", symbol: {
        kind: "tall-cabinet", shape: "polygon", footprint: roomRectangle(p(312, 136), p(380, 510)),
    } });
    const geometry = roomFurnitureGuideGeometry(layout.furniturePlan, location, image, [wall]);
    const facingWall = { ...layout.camera, start: layout.camera.end, end: layout.camera.start };
    expect(measureRoomView(location, layout.camera, geometry, image, square)?.visibleFurniture.size).toBe(3);
    expect(measureRoomView(location, facingWall, geometry, image, square)?.visibleFurniture.size).toBe(1);
    expect(choose()).toBe(layout);
});

test("the preview depth buffer rejects chairs occluded by a nearer partition", () => {
    const { location, layout, image, p, wall } = scene();
    const partition = { kind: "wall" as const, from: p(590, 80), to: p(590, 560) };
    const geometry = roomFurnitureGuideGeometry(layout.furniturePlan, location, image, [wall, partition]);
    const measured = measureRoomView(location, layout.camera, geometry, image, landscape);
    expect(measured?.visibleStructure).toBe(true);
    expect(measured?.visibleFurniture.size).toBe(0);
});
