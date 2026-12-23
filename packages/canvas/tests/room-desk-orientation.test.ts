import { expect, test } from "vitest";
import { generationRoomFurniture, roomFurnitureMarks } from "../../../apps/canvas-demo/src/interior-room-layout";
import type { InteriorRoomFurniturePlan as Item, InteriorWorkflowRoom as Room } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { roomRectangle } from "../../../apps/canvas-demo/src/room-location";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { markedFurnitureRelations } from "../../../apps/canvas-demo/src/room-plan-relations";
import { birdseyeFurnitureInputs } from "../../../apps/canvas-demo/src/whole-home-birdseye";

const image = { width: 1263, height: 1311 };
const rect = (x: number, y: number, right: number, bottom: number) => roomRectangle(
    { x: x / image.width, y: y / image.height }, { x: right / image.width, y: bottom / image.height });
const location = { floorPlanId: "plan", origin: "manual" as const, points: rect(635, 580, 978, 1101) };
const camera = { origin: "manual" as const, start: { x: 0.55, y: 0.52 }, end: { x: 0.55, y: 0.72 } };
const room: Room = { name: "客厅", type: "客厅", id: "living", brief: "", location, camera, referenceAssetIds: [], furniturePlanSource: "ai",
    layoutAnalysis: { floorPlanId: "plan", roomName: "客厅", roomType: "客厅", camera, points: location.points } };
const generate = (items: Item[], source: Room["furniturePlanSource"] = "ai") =>
    generationRoomFurniture({ ...room, furniturePlan: items, furniturePlanSource: source }, image, true)!;
const relations = (items: Item[]) => markedFurnitureRelations(items, roomFurnitureMarks(items, location, image), location, image);

// Room 40, rounded to plan pixels. The automatic chair only covers the exposed
// outer portion of the symbol to the left of the writing desk.
const chair: Item = { category: "椅子", count: 1, relativePosition: "左下侧", orientation: "图纸下方",
    symbol: { kind: "chair", shape: "polygon", footprint: rect(681, 1013, 709, 1073), backEdge: 0 } };
const desk: Item = { category: "书桌", count: 1, relativePosition: "下侧",
    symbol: { kind: "table", shape: "polygon", footprint: rect(733, 964, 802, 1093) } };
const lamp: Item = { category: "台灯", count: 1, relativePosition: "桌面上",
    symbol: { kind: "other", shape: "ellipse", footprint: rect(752, 1063, 782, 1093) } };

test("a narrow desk chair faces the lamp desk consistently in both plans, the prompt and the guide", () => {
    const furniturePlan = [chair, lamp, desk];
    const items = generate(furniturePlan);
    expect(roomFurnitureMarks(items, location, image)[0]).toMatchObject({ id: "F01", front: "右", outline: chair.symbol!.footprint });
    expect(birdseyeFurnitureInputs([{ ...room, furniturePlan }], "plan", image, new Set()).marks[0])
        .toMatchObject({ id: "客厅 F01", front: "右", sourceIndex: 0 });
    expect(roomFurnitureGuideGeometry(items, location, image, []).furniture[0])
        .toMatchObject({ guideIndex: 0, backEdge: 3, footprint: chair.symbol!.footprint });
    expect(relations(items)).toContain("F01 椅子位于F03 书桌的图纸左侧，推定座面朝图纸右方，面向桌面");
    expect(relations([items[0]])).toContain("推定座面朝图纸右方");
    expect(chair.symbol!.backEdge).toBe(0);
    expect(chair.orientation).toBe("图纸下方");
});

test("a singleton requires geometric evidence, independently of AI style, with no override of a clear front or manual choice", () => {
    for (const items of [
        [chair, desk], [chair, desk, desk, lamp], [chair, { ...desk, category: "长桌" }, lamp],
        [chair, desk, { ...lamp, symbol: { ...lamp.symbol!, footprint: rect(840, 970, 862, 992) } }],
        [{ ...chair, edited: true as const }, desk, lamp],
        [{ ...chair, reference: { assetId: "chair" } }, desk, lamp],
        [chair, { ...desk, edited: true as const }, lamp],
        [{ ...chair, category: "休闲椅" }, desk, lamp],
        [{ ...chair, symbol: { ...chair.symbol!, footprint: rect(677, 1013, 733, 1073) } }, desk, lamp],
        [{ ...chair, designDescription: "面对右侧书桌上的台灯", designDescriptionSource: "ai" as const }, desk],
    ]) expect(generate(items)[0].symbol!.backEdge).toBe(0);
    expect(generate([chair, desk, lamp], "manual")[0].orientation).toBe("图纸下方");
    const turned = { ...chair, orientation: "图纸左方", symbol: { ...chair.symbol!, backEdge: 1 } };
    expect(generate([turned, desk, lamp])[0].symbol!.backEdge).toBe(1);
});

test("a chair below a horizontal desk uses the same evidence after changing axes", () => {
    const horizontalDesk = { ...desk, symbol: { ...desk.symbol!, footprint: rect(715, 920, 844, 989) } };
    const light = { ...lamp, symbol: { ...lamp.symbol!, footprint: rect(718, 932, 748, 962) } };
    const seat = { ...chair, orientation: "图纸右方", symbol: { ...chair.symbol!, footprint: rect(738, 1013, 798, 1041), backEdge: 3 } };
    const items = generate([seat, horizontalDesk, light]);
    expect(items[0].symbol!.backEdge).toBe(2);
    expect(relations(items)).toContain("图纸下侧，推定座面朝图纸上方，面向桌面");
});

// Bedroom replay on the 1617 x 1310 source. The only chair was detected
// below the desk, with the back edge accidentally placed against the desk.
const bedroomImage = { width: 1617, height: 1310 };
const bedroomRect = (x: number, y: number, right: number, bottom: number) => roomRectangle(
    { x: x / bedroomImage.width, y: y / bedroomImage.height }, { x: right / bedroomImage.width, y: bottom / bedroomImage.height });
const bedroomLocation = { ...location, points: bedroomRect(1035, 256, 1394, 507) };
const studyDesk = { ...desk, symbol: { ...desk.symbol!, footprint: bedroomRect(1285.8, 265, 1380.8, 331.55) } };
const studyChair = { ...chair, symbol: { ...chair.symbol!, footprint: bedroomRect(1300, 341.55, 1347.5, 374.85), armrests: false } };
const bedroom = (furniturePlan: Item[], source: Room["furniturePlanSource"] = "ai") => generationRoomFurniture({
    ...room, name: "女孩房", type: "卧室", furniturePlan, location: bedroomLocation, furniturePlanSource: source,
}, bedroomImage, true)!;

test("a single reversed chair immediately below a writing desk keeps its original outline and turns toward the desk", () => {
    const items = bedroom([studyDesk, studyChair]);
    const marks = roomFurnitureMarks(items, bedroomLocation, bedroomImage);
    expect(marks[1]).toMatchObject({ front: "上", outline: studyChair.symbol.footprint });
    expect(markedFurnitureRelations(items, marks, bedroomLocation, bedroomImage)).toContain("图纸下侧，推定座面朝图纸上方，面向桌面");
    expect(roomFurnitureGuideGeometry(items, bedroomLocation, bedroomImage, []).furniture[1])
        .toMatchObject({ guideIndex: 1, backEdge: 2, armrests: false, footprint: studyChair.symbol.footprint });
    expect(studyChair.symbol.backEdge).toBe(0);
});

test("a reversed chair remains unchanged when manual, angled, loosely placed, or shared with other seats", () => {
    const skew = studyChair.symbol.footprint.map(({ x, y }, i) => ({ x, y: y + (i === 1 || i === 2 ? 0.006 : 0) }));
    for (const items of [
        [{ ...studyChair, edited: true as const }, studyDesk],
        [studyChair, { ...studyDesk, category: "双人书桌" }],
        [studyChair, { ...studyDesk, category: "餐桌" }],
        [studyChair, studyDesk, { ...chair, symbol: { ...studyChair.symbol, footprint: bedroomRect(1348, 339, 1381, 372) } }],
        [{ ...studyChair, symbol: { ...studyChair.symbol, footprint: skew } }, studyDesk],
        [{ ...studyChair, symbol: { ...studyChair.symbol, footprint: bedroomRect(1300, 355, 1347, 388) } }, studyDesk],
    ]) expect(bedroom(items)[0].symbol!.backEdge).toBe(0);
    expect(bedroom([studyChair, studyDesk], "manual")[0].symbol!.backEdge).toBe(0);
});

test("a bedside cabinet supports a lamp but is not assigned a neighboring chair", () => {
    const cabinet = { ...desk, category: "床边矮柜", symbol: { ...desk.symbol!, kind: "low-cabinet" as const } };
    const seat = { ...chair, orientation: "图纸右方", symbol: { ...chair.symbol!, backEdge: 3 } };
    const text = relations([seat, cabinet, lamp]);
    expect(text).toContain("F03 台灯只放在F02 床边矮柜的台面上");
    expect(text).not.toMatch(/面向桌面|椅子位于F02/);
    expect(text).toContain("座面朝图纸右方");
});

test("stored back and direction cannot diverge between labels and geometry on a stale record", () => {
    const stale = { ...chair, orientation: "图纸右方" };
    const automatic = generate([stale]);
    expect(roomFurnitureMarks(automatic, location, image)[0].front).toBe("下");
    expect(relations(automatic)).toContain("座面朝图纸下方");
    const manual = generate([stale], "manual");
    expect(roomFurnitureMarks(manual, location, image)[0].front).toBe("右");
    expect(roomFurnitureGuideGeometry(manual, location, image, []).furniture[0].backEdge).toBe(3);
    expect(stale.symbol!.backEdge).toBe(0);
});
