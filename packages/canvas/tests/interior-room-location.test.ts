import { expect, test } from "vitest";
import { isRoomLocationValid, locateCadRoom, roomCameraCrop, roomRectangle } from "../../../apps/canvas-demo/src/room-location";
import { recognizedRoomSpaceForGeneration, reconcileRecognizedSofa, roomCameraPrompt, roomFurnitureInCameraText } from "../../../apps/canvas-demo/src/interior-room-layout";
import type { DxfFloorPlan, DxfOutline } from "../../../apps/canvas-demo/src/dxf-floor-plan";

const outline: DxfOutline = { id: "room", layer: "rooms", closed: true, area: 10000, points: [{ x: 100, y: 200 }, { x: 200, y: 200 }, { x: 200, y: 300 }, { x: 100, y: 300 }] };
const plan: DxfFloorPlan = { id: "cad", fileName: "plan.dxf", outlines: [outline], bounds: { x: 100, y: 200, width: 100, height: 100 }, skippedEntities: 0 };

test("CAD room coordinates align with the padded, centered raster and inverted Y axis", () => {
    const location = locateCadRoom(plan, outline, "floor", 212, 106);
    expect(isRoomLocationValid(location, "floor")).toBe(true);
    expect(location.points[0].x).toBeCloseTo(56 / 212);
    expect(location.points[0].y).toBeCloseTo(103 / 106);
    expect(location.points[2].x).toBeCloseTo(156 / 212);
    expect(location.points[2].y).toBeCloseTo(3 / 106);
});

test("a remote window expands only its side of the camera crop, clamped to the source image", () => {
    const room = { floorPlanId: "plan", origin: "manual" as const, points: roomRectangle({ x: 0.25, y: 0.25 }, { x: 0.5, y: 0.75 }) };
    const camera = { origin: "manual" as const, start: { x: 0.625, y: 0.5 }, end: { x: 0.25, y: 0.5 } };
    const crop = roomCameraCrop(room, camera, 1600, 800, 0.25);
    expect(crop).toEqual({ left: 300, right: 1100, top: 100, bottom: 700 });
    const points = [{ x: 0.125, y: 0.32 }, { x: 0.125, y: 0.7 }];
    expect(roomCameraCrop(room, camera, 1600, 800, 0.25, points)).toEqual({ ...crop, left: 156 });
    expect(roomCameraCrop(room, camera, 1600, 800, 0.25, [{ x: 1, y: 0 }])).toEqual({ ...crop, top: 0, right: 1600 });
    expect(roomCameraCrop(room, camera, 1600, 800, 0.16)).toEqual({ left: 336, right: 1064, top: 136, bottom: 664 });
});

test("manual drag direction does not change the selected room rectangle", () => {
    const forward = roomRectangle({ x: 0.1, y: 0.2 }, { x: 0.7, y: 0.8 });
    expect(roomRectangle({ x: 0.7, y: 0.8 }, { x: 0.1, y: 0.2 })).toEqual(forward);
    expect(isRoomLocationValid({ floorPlanId: "floor", origin: "manual", points: forward }, "floor")).toBe(true);
});

test("location saved for another floor plan, empty regions and out-of-image regions are rejected", () => {
    const location = locateCadRoom(plan, outline, "old-floor", 106, 106);
    expect(isRoomLocationValid(location, "new-floor")).toBe(false);
    expect(isRoomLocationValid({ ...location, points: roomRectangle({ x: 0.2, y: 0.3 }, { x: 0.2, y: 0.8 }) }, "old-floor")).toBe(false);
    expect(isRoomLocationValid({ ...location, points: roomRectangle({ x: -0.1, y: 0 }, { x: 1, y: 1 }) }, "old-floor")).toBe(false);
});

test("the manually selected left-facing view keeps a horizontal sofa on the left and shows it from one end", () => {
    const image = { width: 1600, height: 1300 };
    const camera = { start: { x: 0.72, y: 0.5 }, end: { x: 0.35, y: 0.5 }, origin: "manual" as const };
    const bounds = { left: 0.2, top: 0.38, right: 0.72, bottom: 0.68 };
    const furniture = [
        { category: "沙发", count: 1, relativePosition: "中心约在选区左起 45%、上起 80%", appearance: "双座直排沙发，沿图纸横向摆放" },
        { category: "茶几", count: 1, relativePosition: "中心约在选区左起 45%、上起 50%" },
        { category: "椅子", count: 2, relativePosition: "位于茶几与阳台之间" },
    ];
    const prompt = roomCameraPrompt(camera, image, { planNumber: 2 });
    expect(prompt).toContain("第2张图的红点");
    expect(prompt).toContain("朝图纸左方");
    expect(prompt).toContain("画面左侧对应图纸下方，画面右侧对应图纸上方");
    const composition = roomFurnitureInCameraText(furniture, camera, image, { width: 1, height: 1 }, bounds);
    expect(composition).toContain("沙发中心在画面左侧");
    expect(composition).toContain("从沙发一端看过去的侧向透视");
    expect(composition).toContain("茶几中心靠近拍摄中轴");
    expect(composition).not.toContain("椅子");
});

test("reversing the saved camera reverses the screen sides and reprojects the same plan furniture", () => {
    const image = { width: 1600, height: 1300 };
    const camera = { start: { x: 0.2, y: 0.5 }, end: { x: 0.72, y: 0.5 }, origin: "manual" as const };
    const bounds = { left: 0.2, top: 0.38, right: 0.72, bottom: 0.68 };
    const furniture = [{ category: "沙发", count: 1, relativePosition: "中心约在选区左起 45%、上起 80%" }];
    expect(roomCameraPrompt(camera, image)).toContain("画面左侧对应图纸上方，画面右侧对应图纸下方");
    expect(roomFurnitureInCameraText(furniture, camera, image, { width: 1, height: 1 }, bounds)).toContain("沙发中心在画面右侧");
});

test("an old layout made only of traced open sides stays unconfirmed in the generation prompt", () => {
    expect(recognizedRoomSpaceForGeneration("图纸上侧，沿边为开放口。\n图纸右侧，沿边为开放口。\n图纸下侧，沿边为开放口。\n图纸左侧，沿边为开放口。"))
        .toContain("结构未确认");
    const mixed = "图纸上侧，沿边为墙体。\n图纸左侧，沿边为开放口。";
    expect(recognizedRoomSpaceForGeneration(mixed)).toBe(mixed);
    expect(recognizedRoomSpaceForGeneration("图纸左侧，沿边为开放口。")).toBe("图纸左侧，沿边为开放口。");
});

test("contradictory sofa counts drop the seat numbers but retain plan geometry", () => {
    expect(reconcileRecognizedSofa({ category: "三人沙发", appearance: "双座直排沙发，沿图纸横向摆放，带扶手" }))
        .toEqual({ category: "沙发", appearance: "直排沙发，沿图纸横向摆放，带扶手" });
    const consistent = { category: "双人沙发", appearance: "两座直排沙发" };
    expect(reconcileRecognizedSofa(consistent)).toBe(consistent);
});
