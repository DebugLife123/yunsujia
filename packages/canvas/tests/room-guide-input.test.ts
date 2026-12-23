import { expect, test } from "vitest";
import { rotateFurnitureQuarter, withFurnitureFront } from "../../../apps/canvas-demo/src/furniture-footprint";
import type { InteriorRoomFurniturePlan as Item, InteriorWorkflowRoom as Room } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { generationRoomFurniture, hasCurrentRoomLayout, layoutAfterCameraChange, roomFurnitureMarks, sameRoomGeometry } from "../../../apps/canvas-demo/src/interior-room-layout";
import {
    bitmapFrame, bitmapGuideGeometry, cameraAppearanceRole, framePlanMarks, guideFurnitureText, guidePromptInventory, ordinaryRoomReferenceIds,
    roomPerspectiveEnabled, selectedRoomReferences,
} from "../../../apps/canvas-demo/src/room-guide-input";
import { roomBoundaryText } from "../../../apps/canvas-demo/src/room-plan-relations";
import { mapPlanLabel, roomRectangle, type RoomCamera, type RoomLocation } from "../../../apps/canvas-demo/src/room-location";
import { roomPerspectiveVersion, type RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";
import { roomFurnitureGuideGeometry, splitWallsAtOpenings } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";

const rect = (x: number, y: number, right: number, bottom: number) => roomRectangle({ x, y }, { x: right, y: bottom });
const location: RoomLocation = { floorPlanId: "plan", origin: "manual", points: rect(0, 0, 1, 1) };
const camera: RoomCamera = { origin: "manual", start: { x: 0.5, y: 0.9 }, end: { x: 0.5, y: 0.1 } };
const room: Room = { id: "room", name: "客厅", type: "客厅", brief: "", referenceAssetIds: [], location, camera };
const image = { width: 1024, height: 768 };
const point = (category: string, x: number, y: number): Item => ({
    category, count: 1, relativePosition: "中心约在选区左起 " + x + "%、上起 " + y + "%",
});
const desk: NonNullable<Item["symbol"]> = { kind: "table", shape: "polygon", footprint: rect(0.4, 0.2, 0.6, 0.6) };
const table = { ...point("书桌", 50, 40), symbol: desk };
const wall = { kind: "wall", from: { x: 0, y: 0 }, to: { x: 1, y: 0 } } as const;
const layout: NonNullable<Room["layoutAnalysis"]> = {
    floorPlanId: "plan", roomName: room.name, roomType: room.type, camera, points: location.points,
    perspectiveVersion: roomPerspectiveVersion, perspective: { boundaries: [wall], furniture: [desk] },
};
const geometry = (items: Item[]) => roomFurnitureGuideGeometry(items, location, image, []);

test("a valid bitmap selection defaults to perspective without requiring a CAD plan or birdseye", () => {
    expect(roomPerspectiveEnabled(room, "plan", false)).toBe(true);
    const { kinds } = selectedRoomReferences(room, undefined, false, "plan");
    expect(kinds).toContain("perspective");
    expect(kinds).not.toContain("birdseye");
    expect(roomPerspectiveEnabled(room, "replaced-plan", false)).toBe(false);
    expect(roomPerspectiveEnabled({ ...room, location: { ...location, origin: "cad" } }, "plan", false)).toBe(false);
    expect(roomPerspectiveEnabled({ ...room, location: undefined }, "plan", true)).toBe(true);
});

test("explicit reference selections supersede legacy flags, including the empty selection", () => {
    expect(selectedRoomReferences({ ...room, useBirdseyeOnlyGeneration: true }, "bird", true, "plan").kinds).toEqual(["birdseye"]);
    expect(roomPerspectiveEnabled({ ...room, usePlanOnlyGeneration: true }, "plan", false)).toBe(false);
    expect(roomPerspectiveEnabled({ ...room, usePerspectiveDraft: false }, "plan", true)).toBe(false);
    expect(selectedRoomReferences({ ...room, usePerspectiveDraft: true, generationReferenceKinds: [] }, "bird", true, "plan").kinds).toEqual([]);
    expect(selectedRoomReferences({ ...room, useBirdseyeOnlyGeneration: true, generationReferenceKinds: ["perspective"] },
        "bird", false, "plan").kinds).toEqual(["perspective"]);
});

test("plan-only defaults keep explicitly bound products once and exclude unrelated or dropped assets", () => {
    const bound = { ...table, reference: { assetId: "product" } };
    const withAssets = { ...room, referenceAssetIds: ["product", "style"],
        furniturePlan: [bound, bound, { ...table, reference: { assetId: "removed" } }] };
    expect(selectedRoomReferences(withAssets, undefined, false, "plan").assetIds).toEqual(["product"]);
    expect(selectedRoomReferences({ ...withAssets, generationReferenceKinds: ["local-plan"] }, undefined, false, "plan").assetIds)
        .toEqual(["product", "style"]);
});

test("camera appearance references remain separate from layout and product references", () => {
    expect(ordinaryRoomReferenceIds(["style", "history", "style"], "history")).toEqual(["style"]);
    expect(selectedRoomReferences({ ...room, referenceAssetIds: ["style", "history"], cameraReferenceAssetId: "history",
        generationReferenceKinds: ["local-plan"] }, undefined, false, "plan").assetIds).toEqual(["style"]);
    const role = cameraAppearanceRole(2, 1, undefined);
    expect(role).toContain("仅参考本机位可见家具的外观");
    expect(role).toContain("当前指定款式和绑定商品优先");
    expect(role).toContain("未指定的墙地饰面、光泽和踢脚线");
    expect(role).toContain("不照搬旧图中的家具位置、数量、空间结构或镜头");
    expect(role).toContain("结构与家具摆位按第2张户型图");
    expect(role).toContain("构图和遮挡按第1张眼平底稿");
});

test("manual deletions, pending review and replacements cannot revive saved furniture", () => {
    const savedRoom = { ...room, layoutAnalysis: layout };
    expect(bitmapGuideGeometry(savedRoom, undefined, location, image)).toEqual(layout.perspective);
    expect(bitmapGuideGeometry({ ...savedRoom, furnitureNeedsReview: true }, undefined, location, image).furniture).toEqual([]);
    expect(bitmapGuideGeometry({ ...savedRoom, furniturePlan: [], furniturePlanSource: "manual" }, [], location, image))
        .toEqual({ boundaries: [wall], furniture: [] });
    const chair: Item = { ...table, edited: true, category: "椅子", orientation: "图纸右方" };
    expect(bitmapGuideGeometry({ ...savedRoom, furniturePlan: [chair] }, [chair], location, image).furniture)
        .toMatchObject([{ kind: "chair", footprint: desk.footprint, guideIndex: 0, backEdge: 3 }]);
});

test("invalidated layouts cannot turn the room selection into perimeter walls", () => {
    const stale = { ...room, layoutAnalysis: { ...layout, points: rect(0.1, 0, 1, 1), structureEdges: [wall] } };
    expect(bitmapGuideGeometry(stale, undefined, location, image)).toEqual({ boundaries: [], furniture: [] });
    const versioned = { ...room, layoutAnalysis: { ...layout, perspectiveVersion: roomPerspectiveVersion - 1,
        structureEdges: [{ ...wall, kind: "door" as const }] } };
    expect(bitmapGuideGeometry(versioned, undefined, location, image)).toEqual({ boundaries: [{ ...wall, kind: "door" }], furniture: [] });
});

test("unresolved, grouped, pin-only, degenerate and out-of-room items retain no inferred volumes", () => {
    const invalid = { ...table, symbol: { ...desk, footprint: rect(0.2, 0.2, 0.2, 0.3) } };
    const result = roomFurnitureGuideGeometry([
        { ...table, category: "待确认的书桌" }, { ...table, count: 2 }, point("椅子", 40, 20), invalid,
        { ...table, symbol: { ...desk, footprint: rect(0.8, 0.2, 0.9, 0.4) } }, table,
    ], { ...location, points: rect(0, 0, 0.7, 1) }, image, []);
    expect(result.furniture).toMatchObject([{ guideIndex: 5, footprint: desk.footprint }]);
});

test("legacy extents use room-relative percentages once and explicit footprints take priority", () => {
    const legacy = { ...point("长桌", 50, 50), appearance: "横向约占选区宽度 25%，纵向约占选区进深 50%", orientation: "图纸右方" };
    const crop = { ...location, points: rect(0, 0, 0.75, 1) };
    const { furniture } = roomFurnitureGuideGeometry([legacy, { ...legacy, symbol: desk }], crop, image, []);
    expect(furniture[0].footprint).toEqual(rect(0.28125, 0.25, 0.46875, 0.75));
    expect(furniture[1].footprint).toEqual(desk.footprint);
});

test("legacy seat outlines recover armrests while an AI style suggestion alone leaves them unknown", () => {
    const chair: Item = { ...point("椅子", 35, 35), orientation: "图纸右方",
        symbol: { kind: "chair", shape: "polygon", footprint: rect(0.3, 0.3, 0.4, 0.4) } };
    const { furniture } = geometry([
        { ...chair, appearance: "近方形，带扶手，正面待确认" },
        { ...chair, appearance: "近方形，无扶手", designDescription: "带扶手的木椅", designDescriptionSource: "ai" },
        { ...chair, designDescription: "带扶手的木椅", designDescriptionSource: "ai" },
    ]);
    expect(furniture.map((item) => item.armrests)).toEqual([true, false, undefined]);
});

test.each([true, false])("turning and redirecting a seat preserves its observed armrests (%s) over legacy text", (armrests) => {
    const chair = { ...point("椅子", 35, 35), edited: true, appearance: armrests ? "无扶手" : "带扶手",
        symbol: { kind: "chair" as const, shape: "polygon" as const, footprint: rect(0.3, 0.3, 0.4, 0.4), backEdge: 0, armrests } };
    const turned = rotateFurnitureQuarter(chair, image);
    expect(turned.orientation).toBe("图纸左方");
    expect(turned.symbol.armrests).toBe(armrests);
    const redirected = withFurnitureFront(turned.symbol, "上", image);
    expect(redirected).toMatchObject({ backEdge: 1, armrests });
    const [projected] = geometry([{ ...chair, symbol: redirected, orientation: "图纸右方" }]).furniture;
    expect(projected).toMatchObject({ backEdge: 2, armrests });
});

test("a lamp pin requires exactly one real supporting surface, including elliptical table edges", () => {
    const roundTable: Item = { ...table, category: "圆桌", symbol: { ...desk, shape: "ellipse" } };
    const lamp = point("台灯", 50, 40);
    expect(geometry([lamp]).furniture).toEqual([]);
    expect(geometry([roundTable, table, lamp]).furniture.map((item) => item.guideIndex)).toEqual([0, 1]);
    expect(geometry([roundTable, point("台灯", 41, 22)]).furniture).toHaveLength(1);
    const supported = geometry([roundTable, lamp]).furniture;
    expect(supported).toMatchObject([{ kind: "table" }, { kind: "other", guideIndex: 1, shape: "ellipse" }]);
    expect(supported[1].lampBase).toBeGreaterThan(0);
    const low = geometry([{ ...table, category: "茶几" }, lamp]).furniture;
    expect(low[1].lampBase).toBeLessThan(supported[1].lampBase!);
});

test("overlapping and reversed opening spans cut just their wall and preserve each opening", () => {
    const openings: RoomPerspective["boundaries"] = [
        { kind: "door", from: { x: 0.5, y: 0 }, to: { x: 0.25, y: 0 } },
        { kind: "open", from: { x: 0.375, y: 0 }, to: { x: 0.625, y: 0 } },
        { kind: "window", from: { x: 0.75, y: 0 }, to: { x: 0.875, y: 0 } },
        { kind: "glazing", from: { x: 0.875, y: 0 }, to: { x: 1, y: 0 } },
        { kind: "door", from: { x: 0, y: 0.2 }, to: { x: 0.1, y: 0.2 } },
    ];
    expect(splitWallsAtOpenings([wall, ...openings], image)).toEqual([
        { ...wall, to: { x: 0.25, y: 0 } },
        { ...wall, from: { x: 0.625, y: 0 }, to: { x: 0.75, y: 0 } },
        ...openings,
    ]);
});

test("tiny corner fragments retain their original labels and manual styles without asking for a full object", () => {
    const items: Item[] = [table,
        { ...table, designDescriptionSource: "ai", designDescription: "白色金属桌腿" },
        { ...table, designDescription: "橡木桌面", designDescriptionSource: "manual" }];
    const marks = roomFurnitureMarks(items, location, image);
    const view = bitmapFrame(geometry(items), { dataUrl: "", visibleStructure: true, visibleFurniture: new Map([
        [1, { left: 0.94, right: 1, pixels: 200, croppedEdges: ["下", "右"] }],
        [2, { left: 0, right: 0.07, pixels: 150, croppedEdges: ["左", "下"] }],
    ]) }, marks, items);
    expect(view.text).toContain("F02 书桌仅在右下角");
    expect(view.text).toContain("F03 书桌仅在左下角");
    expect(view.text).not.toContain("只呈现底稿中可见的2件");
    const prompt = guideFurnitureText(items, marks, 2, [], location, image, camera, image, view);
    expect(prompt).not.toMatch(/白色金属桌腿|F01/);
    expect(prompt).toContain("F03 书桌：橡木桌面");
});

test("visibility filters identical chairs by inventory index and preserves the original F numbers and relations", () => {
    const chair: Item = { ...point("椅子", 35, 35), designDescription: "白色椅背", orientation: "图纸右方",
        symbol: { kind: "chair", shape: "polygon", footprint: rect(0.3, 0.3, 0.4, 0.4) } };
    const items = [{ ...chair, designDescription: "红色椅背", symbol: { ...chair.symbol!, footprint: rect(0.4, 0.91, 0.5, 0.99) } }, chair, table];
    const marks = roomFurnitureMarks(items, location, image);
    const frame = bitmapFrame(geometry(items), { dataUrl: "", visibleStructure: true, visibleFurniture: new Map([
        [1, { left: 0.1, right: 0.3, pixels: 100, croppedEdges: ["下"] }], [2, { left: 0.3, right: 0.6, pixels: 200 }],
    ]) }, marks, items);
    expect([...frame.hidden]).toEqual([0]);
    expect(frame.text).toContain("F02");
    expect(frame.text).toContain("仅局部入画，触及画面下边缘");
    expect(frame.text).not.toContain("F01");
    expect(frame.text).toContain("可见的2件");
    expect(frame.complete).toBe(true);
    const filtered = guidePromptInventory(items, marks, frame.hidden);
    expect(filtered.marks).toMatchObject([{ id: "F02", index: 0 }, { id: "F03", index: 1 }]);
    const prompt = guideFurnitureText(items, marks, 2, [], location, image, camera, image, frame);
    expect(prompt).toContain("第2张");
    expect(prompt).toContain("仅渲染眼平底稿可见部分，不补全画外物品。");
    expect(prompt).toContain("F02 椅子");
    expect(prompt).toContain("白色椅背");
    expect(prompt).toContain("F03 书桌");
    expect(prompt).toContain("左侧");
    expect(prompt).not.toMatch(/F01|红色椅背/);
});

test("an unprojected fixture keeps its original mark without forcing it into view or excluding it", () => {
    const fixture: Item = { ...point("台盆", 75, 30), symbol: { kind: "other", shape: "ellipse",
        footprint: rect(0.70, 0.25, 0.8, 0.35) } };
    const items = [{ ...table, category: "长桌" }, fixture, table];
    const marks = roomFurnitureMarks(items, location, image);
    const frame = bitmapFrame(geometry(items), { dataUrl: "", visibleStructure: true, visibleFurniture: new Map([
        [2, { left: 0.3, right: 0.6, pixels: 200 }],
    ]) }, marks, items);
    expect(frame.complete).toBeFalsy();
    expect(frame.text).not.toContain("只呈现底稿");
    const remaining = framePlanMarks(marks, frame);
    expect(remaining.map(m => m.id)).toEqual(["F02", "F03"]);
    const prompt = guideFurnitureText(items, remaining, 2, [], location, image, camera, image, frame);
    expect(prompt).toContain("按户型标注和固定机位判断是否入画");
    expect(prompt).toContain("F02 台盆");
    expect(prompt).toContain("F03 书桌");
    expect(prompt).not.toMatch(/仅渲染眼平底稿|F01|长桌/);
});

test("legacy geometry without inventory indices cannot restrict visibility to the old drawing", () => {
    const items = [table];
    const marks = roomFurnitureMarks(items, location, image);
    const frame = bitmapFrame({ boundaries: [wall], furniture: [desk] }, {
        dataUrl: "", visibleStructure: true, visibleFurniture: new Map(),
    }, marks, items);
    expect(frame.hidden.size).toBe(0);
    const prompt = guideFurnitureText(items, marks, 2, [], location, image, camera, image, frame);
    expect(prompt).toContain("判断是否入画");
    expect(prompt).toContain("F01 书桌");
    expect(prompt).not.toContain("仅渲染眼平底稿");
});

test("the same seat changes sides on camera reversal and keeps plan directions only without the guide", () => {
    const chair: Item = { ...point("单人椅", 35, 35), orientation: "图纸上右方",
        symbol: { kind: "chair", shape: "polygon", footprint: rect(0.3, 0.3, 0.4, 0.4) } };
    const items = [table, chair];
    const marks = roomFurnitureMarks(items, location, image);
    const guide = { hidden: new Set<number>(), text: "", evidence: "" };
    const describe = (view: RoomCamera) => guideFurnitureText(items, marks, 2, [], location, image, view, image, guide);
    const reverse = { ...camera, start: camera.end, end: camera.start };
    expect(describe(camera)).toContain("位于F01 书桌的左侧，座面斜朝远处");
    expect(describe(reverse)).toContain("位于F01 书桌的右侧，座面斜朝镜头");
    expect(describe(reverse)).not.toContain("图纸左侧");
    expect(guideFurnitureText(items, marks, 2, [], location, image, reverse, image)).toContain("图纸左侧");
    const fromRight = { ...camera, start: { x: 0.92, y: 0.35 }, end: { x: 0.1, y: 0.35 } };
    expect(describe(fromRight)).not.toContain("位于F01");
    expect(describe(fromRight)).toContain("座面斜朝镜头");
});

test("a visible partition includes both floor gaps in the crop and prompt without adding a window", () => {
    const passages = [0.3, 0.7].map((x, i) => ({ kind: "open" as const, from: { x, y: 0.2 },
        to: { x: x + (i ? 0.2 : -0.2), y: 0.2 } }));
    const visible = { visibleStructure: true, dataUrl: "", visibleFurniture: new Map() };
    const guided = bitmapFrame(geometry([]), { ...visible, passages }, [], [], [wall]);
    expect(guided.passagePoints).toEqual(passages.flatMap(e => [e.from, e.to]));
    expect(guided.text).toContain("隔墙");
    expect(guided.text).not.toContain("外窗");
    expect(guided.adjacentWindowPoints).toBeUndefined();
    expect(bitmapFrame(geometry([]), visible, [], [], [wall]).text).not.toContain("隔墙");
});

test("a distant window can extend the reference without becoming a room opening or reviving hidden W marks", () => {
    const local = { ...wall, kind: "glazing" as const };
    const other = { ...wall, kind: "window" as const };
    const project = (visible: boolean) => bitmapFrame(geometry([]), {
        visibleStructure: true, dataUrl: "", visibleFurniture: new Map(),
        panes: [{ edge: local, visible: false }, { edge: other, visible, throughOpening: true }],
    }, [], [], [local]);
    const frame = project(true);
    expect(frame.adjacentWindowPoints).toEqual([other.from, other.to]);
    expect(frame.text).toContain("远端外窗");
    expect(frame.windows).toEqual({ allHidden: false, hidden: new Set([0]) });
    expect(project(false).windows?.allHidden).toBe(true);
    expect(project(false).adjacentWindowPoints).toBeUndefined();
    expect(project(false).text).not.toContain("远端外窗");
});

test("guided tables keep a short verified top shape without stale percentages or overriding designer choices", () => {
    const side = { ...table, category: "边几", symbol: { ...desk, kind: "side-table" as const },
        appearance: "近方形，横向约占选区宽度 15%" };
    const describe = (item: Item) => {
        const marks = roomFurnitureMarks([item], location, image);
        const view = bitmapFrame(geometry([item]), { visibleStructure: true, dataUrl: "",
            visibleFurniture: new Map([[0, { left: 0.6, right: 0.8, pixels: 120 }]]) }, marks, [item]);
        return guideFurnitureText([item], marks, 2, [], location, image, camera, image, view);
    };
    expect(describe(side)).toContain("F01 边几：近方形桌面");
    expect(describe(side)).not.toMatch(/选区|%/);
    expect(describe({ ...side, designDescription: "浅木色", designDescriptionSource: "ai" })).toContain("四边平直。款式建议为浅木色");
    expect(describe({ ...side, designDescription: "圆形桌面", designDescriptionSource: "manual" })).not.toContain("方形");
    expect(describe({ ...side, reference: { assetId: "product" } })).not.toContain("方形");
    expect(describe({ ...side, edited: true })).not.toContain("方形");
    const round = { ...side, symbol: { ...side.symbol, shape: "ellipse" as const } };
    expect(describe(round)).not.toContain("方形");
    expect(describe({ ...round, appearance: "近圆形，横向约占选区宽度 15%" })).toContain("近圆形桌面");
});

test("a fully hidden inventory keeps a nonempty crop instruction and no hidden styles", () => {
    const items = [{ ...table, designDescription: "浅橡木桌面" }];
    const marks = roomFurnitureMarks(items, location, image);
    const frame = bitmapFrame(geometry(items), { dataUrl: "", visibleStructure: true, visibleFurniture: new Map() }, marks, items);
    const prompt = guideFurnitureText(items, marks, 2, [], location, image, camera, image, frame);
    expect(prompt).toBeTruthy();
    expect(prompt).not.toMatch(/F01|书桌|浅橡木/);
});

test("turning the camera preserves corrected walls, clears old view hints and does not revive a cleared camera", () => {
    const edited = { ...room, layoutAnalysis: { ...layout, landmarks: { front: "旧窗" }, openingEdits: [{ replacement: wall }],
        views: [{ name: "旧视角", prompt: "" }, { name: "自拟", prompt: "保留", designerEdited: true }] } };
    const next = layoutAfterCameraChange(edited, "plan", { ...camera, start: camera.end, end: camera.start });
    expect(next?.openingEdits).toEqual(edited.layoutAnalysis.openingEdits);
    expect(next?.perspective).toEqual(layout.perspective);
    expect(next?.landmarks).toBeUndefined();
    expect(next?.views?.map((v) => v.name)).toEqual(["自拟"]);
    const cleared = { ...room, camera: undefined, layoutAnalysis: layoutAfterCameraChange(edited, "plan") };
    expect(hasCurrentRoomLayout(cleared, "plan")).toBe(false);
    expect(sameRoomGeometry(cleared, "plan")).toBe(true);
    expect(layoutAfterCameraChange(edited, "other", camera)).toBeUndefined();
});

test("only a clear automatic row of chairs receives inferred backs, without persisting the guess", () => {
    const chair = (y: number): Item => ({ ...point("椅子", 35, y * 100), symbol: { kind: "chair", shape: "polygon",
        footprint: rect(0.3, y, 0.4, y + 0.08) } });
    const seats = [chair(0.23), chair(0.4)];
    const generate = (items: Item[], source: Room["furniturePlanSource"] = "ai") =>
        generationRoomFurniture({ ...room, furniturePlan: items, furniturePlanSource: source }, image, true)!;
    expect(generate([...seats, table]).slice(0, 2).map((item) => item.symbol?.backEdge)).toEqual([3, 3]);
    expect(seats[0].symbol?.backEdge).toBeUndefined();
    const parallel = seats.map((seat) => ({ ...seat, orientation: "图纸下方", symbol: { ...seat.symbol!, backEdge: 0 } }));
    expect(generate([...parallel, table]).slice(0, 2).map((item) => item.symbol?.backEdge)).toEqual([3, 3]);
    expect(generate([...parallel, table], "manual")[0].symbol?.backEdge).toBe(0);
    expect(generate([parallel[0], table])[0].symbol?.backEdge).toBe(0);
    expect(generate([parallel[0], seats[1], table])[0].symbol?.backEdge).toBe(0);
    expect(generate([...seats, table], "manual")[0].orientation).toBeUndefined();
    expect(generate([seats[0], table])[0].orientation).toBeUndefined();
    expect(generate([...seats, table, table])[0].orientation).toBeUndefined();
    expect(generate([{ ...seats[0], edited: true }, seats[1], table])[0].orientation).toBeUndefined();
    expect(generate([{ ...seats[0], orientation: "图纸上方" }, seats[1], table])[0].orientation).toBe("图纸上方");
});

test("long cabinets retain their stored height category unless a specific kind is chosen", () => {
    const cabinet: Item = { ...table, category: "长柜", symbol: { ...desk, kind: "tall-cabinet" } };
    expect(geometry([cabinet]).furniture[0].kind).toBe("tall-cabinet");
    expect(geometry([{ ...cabinet, edited: true, category: "矮柜" }]).furniture[0].kind).toBe("low-cabinet");
});

test("a bedside cabinet never uses the bed volume and a wall can determine a wardrobe front across a narrow plan gap", () => {
    const bedside = { ...table, category: "床边矮柜", symbol: { ...desk, kind: "low-cabinet" as const } };
    expect(geometry([bedside, point("台灯", 50, 40)]).furniture[1]).toMatchObject({ guideIndex: 1, lampBase: 0.55 });
    expect(geometry([bedside, { ...bedside, category: "床头柜", symbol: undefined,
        appearance: "横向约占选区宽度 20%，纵向约占选区进深 10%" }]).furniture.map(item => item.kind))
        .toEqual(["low-cabinet", "low-cabinet"]);
    const wardrobe = { ...table, category: "衣柜", symbol: { ...desk, kind: "tall-cabinet" as const,
        footprint: rect(0.01, 0.024, 0.11, 0.6) } };
    const left = { ...wall, to: { x: 0, y: 1 } };
    const project = (x: number) => roomFurnitureGuideGeometry([wardrobe], location, image, [
        { ...left, from: { x, y: 0 }, to: { x, y: 1 } },
    ]).furniture[0];
    expect(project(0).cabinetFrontEdge).toBe(1);
    expect(project(0.17).cabinetFrontEdge).toBeUndefined();
});

test("a bed head requires exactly one short edge along a solid wall, respecting cutouts and saved directions", () => {
    const bed = { ...table, category: "双人床", symbol: { ...desk, kind: "bed" as const, footprint: rect(0.3, 0.025, 0.6, 0.7) } };
    const project = (edges: RoomPerspective["boundaries"]) => roomFurnitureGuideGeometry([bed], location, image, edges).furniture[0];
    expect(project([wall]).backEdge).toBe(0);
    expect(project([wall]).doubleBed).toBe(true);
    expect(roomFurnitureGuideGeometry([{ ...bed, category: "单人床", designDescription: "双人床" }], location, image,
        [wall]).furniture[0].doubleBed).toBeFalsy();
    expect(project([wall, { ...wall, from: { x: 0, y: 0.7 }, to: { x: 1, y: 0.7 } }]).backEdge).toBeUndefined();
    expect(project([wall, { ...wall, kind: "glazing", from: { x: 0.3, y: 0 }, to: { x: 0.6, y: 0 } }]).backEdge).toBeUndefined();
    expect(project([{ ...wall, from: { x: 0.3, y: 0 }, to: { x: 0.3, y: 1 } }]).backEdge).toBeUndefined();
    expect(roomFurnitureGuideGeometry([{ ...bed, symbol: { ...bed.symbol, backEdge: 2 } }], location, image, [wall])
        .furniture[0].backEdge).toBe(2);
    expect(bed.symbol).not.toHaveProperty("backEdge");
    const turned = { ...bed, edited: true as const, orientation: "图纸上方" };
    expect(roomFurnitureGuideGeometry([turned], location, image, [wall]).furniture[0].backEdge).toBe(2);
});

test("projected reference labels omit only hidden rows and keep inventory indices and numbering across cameras", () => {
    const marks = roomFurnitureMarks([table, point("椅子", 35, 50), point("椅子", 35, 25)], location, image);
    const first = framePlanMarks(marks, { hidden: new Set([1]) });
    const reverse = framePlanMarks(marks, { hidden: new Set([2]) });
    expect(first.map(({ id, index }) => [id, index])).toEqual([["F01", 0], ["F03", 2]]);
    expect(reverse.map(({ id, index }) => [id, index])).toEqual([["F01", 0], ["F02", 1]]);
    expect(framePlanMarks(marks)).toBe(marks);
    expect(marks).toHaveLength(3);
    expect(framePlanMarks(marks, { hidden: new Set([0, 1, 2]) })).toEqual([]);
});

test("the last unmarked item remains in the prompt when every marked item is hidden", () => {
    const items = [table, { ...point("衣柜", 20, 50), count: 2 }];
    const marks = roomFurnitureMarks(items, location, image);
    const frame = bitmapFrame(geometry(items), { dataUrl: "", visibleStructure: true, visibleFurniture: new Map() }, marks, items);
    const prompt = guideFurnitureText(items, marks, 2, [], location, image, camera, image, frame);
    expect(frame.text).not.toContain("只呈现底稿");
    expect(prompt).toContain("衣柜");
    expect(prompt).toContain("判断是否入画");
    expect(prompt).not.toContain("书桌");
});

test("a visible desk lamp is tied to the right depth on camera reversal, without ordering side-by-side tables", () => {
    const far = { ...table, symbol: { ...desk, footprint: rect(0.42, 0.23, 0.6, 0.35) } };
    const other = { ...table, category: "长桌", symbol: { ...desk, footprint: rect(0.34, 0.56, 0.48, 0.75) } };
    const describe = (second: Item, view = camera) => {
        const items = [far, second, point("台灯", 50, 29)];
        return guideFurnitureText(items, roomFurnitureMarks(items, location, image), 2, [], location, image, view, image,
            { hidden: new Set(), text: "", evidence: "" });
    };
    expect(describe(other)).toContain("台灯只放在远处的F01 书桌");
    expect(describe(other)).toContain("两张桌子分开摆放");
    expect(describe(other, { ...camera, start: camera.end, end: camera.start })).toContain("台灯只放在近处的F01 书桌");
    expect(describe({ ...other, symbol: { ...desk, footprint: rect(0.2, 0.22, 0.3, 0.42) } })).not.toMatch(/远处的|近处的/);
});

test("bedside storage and an end table retain the depth order without requesting two tables", () => {
    const items: Item[] = [
        { ...table, category: "床边矮柜", symbol: { ...desk, kind: "low-cabinet", footprint: rect(0.42, 0.23, 0.6, 0.35) } },
        { ...table, category: "方形边几", symbol: { ...desk, kind: "side-table", footprint: rect(0.34, 0.56, 0.48, 0.75) } },
    ];
    const prompt = guideFurnitureText(items, roomFurnitureMarks(items, location, image), 2, [], location, image,
        camera, image, { hidden: new Set(), text: "", evidence: "" });
    expect(prompt).toContain("先是F02 方形边几，再是F01 床边矮柜");
    expect(prompt).not.toContain("两张桌子");
});

test("round table corners cannot support a lamp in either the prompt or projection", () => {
    const round: Item = { ...table, category: "圆桌", symbol: { ...desk, shape: "ellipse" } };
    function describe(x: number, y: number) {
        const items = [round, point("台灯", x, y)];
        return guideFurnitureText(items, roomFurnitureMarks(items, location, image), 2, [], location, image, camera, image);
    }
    expect(describe(41, 22)).not.toContain("台面上");
    expect(describe(50, 40)).toContain("台面上");
});

test("the image reference transforms both the arrow and footprint into crop coordinates", () => {
    const [mark] = roomFurnitureMarks([{ ...table, category: "椅子", orientation: "图纸右方",
        symbol: { ...desk, kind: "chair" } }], location, image);
    const transform = ({ x, y }: { x: number; y: number }) => ({ x: x * 100 + 5, y: y * 50 + 10 });
    const label = mapPlanLabel(mark, transform);
    expect(label.outline).toEqual(desk.footprint.map(transform));
    expect(label.front).toBe("右");
    expect(label.point).toEqual(transform(mark.point));
});

test("separate parallel runs around an inside corner do not claim the same entire wall", () => {
    const points = [{ x: 0, y: 0.3 }, { x: 0.4, y: 0.3 }, { x: 0.4, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
    const text = roomBoundaryText({ ...room, location: { ...location, points }, layoutAnalysis: { ...layout, points,
        structureEdges: [{ kind: "open", from: points[0], to: points[1] }, { kind: "wall", from: points[2], to: points[3] }] } }, image, [], true);
    expect(text).toMatch(/上侧靠左.*开放口/);
    expect(text).toMatch(/上侧靠右.*墙体/);
});
