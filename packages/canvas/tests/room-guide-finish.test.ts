import { expect, test } from "vitest";
import { guideFinish, withMatchedFinishes } from "../../../apps/canvas-demo/src/room-guide-finish";
import { bitmapFrame } from "../../../apps/canvas-demo/src/room-guide-input";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { normalizeRoomGeometry, type RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";
import type { InteriorRoomFurniturePlan as Item } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { roomRectangle } from "../../../apps/canvas-demo/src/room-location";

const rect = (x: number, y: number, right: number, bottom: number) => roomRectangle({ x, y }, { x: right, y: bottom });
const room = { floorPlanId: "plan", origin: "manual" as const, points: rect(0, 0, 1, 1) };
const image = { width: 1200, height: 1000 };
const table: Item = { category: "茶几", count: 1, relativePosition: "中部",
    symbol: { kind: "coffee-table", shape: "polygon", footprint: rect(0.4, 0.4, 0.6, 0.6) } };
const description = "白色岩板台面，黑色金属细腿";
const arms = "浅灰色布艺面料，低靠背设计，搭配深色木质扶手";
const project = (item: Item, boundaries: RoomPerspective["boundaries"] = []) => roomFurnitureGuideGeometry([item], room, image, boundaries);

test("style cues do not supply missing armrests, a seat count or saved geometry", () => {
    const item: Item = { ...table, category: "沙发", designDescription: arms, designDescriptionSource: "ai",
        symbol: { ...table.symbol!, kind: "sofa", backEdge: 0 } };
    const [part] = project(item).furniture;
    expect(part.finish).toEqual({ paleUpholstery: true, woodArms: "dark" });
    expect(part.footprint).toEqual(item.symbol!.footprint);
    expect(part.armrests).toBeUndefined();
    expect(part.cushionCount).toBeUndefined();
    expect(item.symbol).not.toHaveProperty("finish");
    expect(normalizeRoomGeometry({ boundaries: [], furniture: [part] }, "recognition")?.furniture[0]).not.toHaveProperty("finish");
});

test("seat trim stays local to the named part and cannot override an attached product", () => {
    const sofa = (designDescription: string) => guideFinish({ ...table, designDescription }, "sofa");
    const chair = (designDescription: string) => guideFinish({ ...table, designDescription }, "chair");
    expect(sofa("浅灰色布艺，深色木质扶手，浅色实木底座")).toEqual({
        paleUpholstery: true, woodArms: "dark", woodSofaBase: "light",
    });
    expect(sofa("深色木质扶手")).toEqual({ woodArms: "dark" });
    expect(sofa("深色木质底座，金属底座")).toBeUndefined();
    expect(sofa("浅色实木底座，四条金属腿")).toBeUndefined();
    expect(sofa("浅灰色布艺，金属高脚")).toEqual({ paleUpholstery: true, keepSofaClearance: true });
    expect(sofa("深色木质框架")).toBeUndefined();
    const designDescription = "建议采用米色皮质软包，搭配深色木质框架，造型圆润。";
    expect(chair(designDescription)).toEqual({ beigeUpholstery: true, woodChairFrame: "dark" });
    expect(chair("深木色框架，黑色金属腿")).toBeUndefined();
    expect(chair("浅灰色布艺，米色皮质")).toBeUndefined();
    expect(guideFinish({ ...table, designDescription, reference: { assetId: "chair" } }, "chair")).toBeUndefined();
});

test("table legs, floating consoles and door tones require relevant unambiguous descriptions", () => {
    const finish = (designDescription: string, kind: NonNullable<Item["symbol"]>["kind"] = "coffee-table") =>
        guideFinish({ ...table, designDescription }, kind);
    expect(finish(description)).toEqual({ lightTop: true, slimLegs: true, darkLegs: true });
    expect(finish("细金属桌腿")).toEqual({ slimLegs: true });
    expect(finish("悬空式设计，白色烤漆柜体", "tv-console")).toEqual({ floating: true, lightDoors: true });
    expect(finish("壁挂式电视配矮柜", "tv-console")).toBeUndefined();
    expect(finish("悬空式设计", "table")).toBeUndefined();
    expect(finish("不要细金属腿")).toBeUndefined();
    expect(finish("细金属腿或底座")).toBeUndefined();
    expect(finish("中央单柱底座，黑色金属细腿")).toBeUndefined();
    expect(finish("深色木质扶手", "chair")).toEqual({ woodArms: "dark" });
    expect(guideFinish({ ...table, designDescription: description, reference: { assetId: "ref" } }, "coffee-table")).toBeUndefined();
});

test("tabletop and lamp tones follow their own explicit finishes without supplying an unsupported lamp", () => {
    expect(guideFinish({ ...table, designDescription: "浅色木纹桌面与细金属桌腿" }, "table"))
        .toEqual({ woodTop: "light", slimLegs: true });
    expect(guideFinish({ ...table, designDescription: "深色实木几面" }, "side-table")).toEqual({ woodTop: "dark" });
    expect(guideFinish({ ...table, designDescription: "白色桌面，深木色桌面" }, "side-table")).toBeUndefined();
    const lamp: Item = { category: "台灯", count: 1, relativePosition: "中部", designDescription: "白色磨砂灯罩与金属灯座",
        symbol: { kind: "other", shape: "ellipse", footprint: rect(0.47, 0.47, 0.53, 0.53) } };
    expect(guideFinish(lamp, "other")).toEqual({ whiteShade: true, metalLampBase: true });
    expect(guideFinish({ ...lamp, category: "吊灯" }, "other")).toBeUndefined();
    expect(guideFinish({ ...lamp, reference: { assetId: "a" } }, "other")).toBeUndefined();
    expect(guideFinish({ ...lamp, designDescription: "白色灯罩或深色灯罩" }, "other")).toBeUndefined();
    expect(project(lamp).furniture).toHaveLength(0);
    const side: Item = { ...table, category: "边几", symbol: { ...table.symbol!, kind: "side-table" } };
    const result = roomFurnitureGuideGeometry([side, lamp], room, image, []);
    expect(result.furniture[1]).toMatchObject({ lampBase: 0.53, guideIndex: 1, finish: { whiteShade: true, metalLampBase: true } });
});

test("late finishes follow the F number and category across filtered marks and preserve manual choices", () => {
    const items = [{ ...table, count: 3 }, table];
    const geometry = roomFurnitureGuideGeometry(items, room, image, []);
    const marks = [{ id: "F02", index: 1 }];
    const match = { category: "茶几", relativePosition: "", count: 1, planMark: "F02", designDescription: description };
    const update = withMatchedFinishes(geometry, items, marks, [{ ...match, planMark: "F01", designDescription: "深木" }, match])!;
    expect(update.furniture[0]).toMatchObject({ guideIndex: 1, finish: { lightTop: true, slimLegs: true } });
    expect(geometry.furniture[0].finish).toBeUndefined();
    expect(withMatchedFinishes(update, items, marks, [match])).toBeUndefined();
    expect(withMatchedFinishes(geometry, items, marks, [{ ...match, category: "书桌" }])).toBeUndefined();
    expect(withMatchedFinishes(geometry, [table, { ...table, designDescription: "深木色" }], marks, [match])).toBeUndefined();
    const product = { ...match, reference: { assetId: "a", name: "茶几", source: "catalog" as const } };
    expect(withMatchedFinishes(update, items, marks, [product])?.furniture[0].finish).toBeUndefined();
});

test("a round top can clear a wall that intersects its bounding rectangle, and actual conflicts are explained", () => {
    const wall = { kind: "wall" as const, from: { x: 0.38, y: 0.41 }, to: { x: 0.42, y: 0.41 } };
    const geometry = project(table, [wall]);
    expect(geometry.wallConflicts).toEqual([0]);
    const frame = bitmapFrame(geometry, { visibleFurniture: new Map(), visibleStructure: true, dataUrl: "" }, [], [table]);
    expect(frame.evidence).toContain("茶几的占地与实墙相交");
    expect(frame.hidden.size).toBe(0);
    const round = project({ ...table, symbol: { ...table.symbol!, shape: "ellipse" } }, [wall]);
    expect(round.furniture).toHaveLength(1);
    expect(round.wallConflicts).toBeUndefined();
});
