import { expect, test } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import { normalizeRoomLayout, roomFurnitureMarks } from "../../../apps/canvas-demo/src/interior-room-layout";
import { roomRectangle, type RoomCamera, type RoomLayoutEdgeSample } from "../../../apps/canvas-demo/src/room-location";
import { footprintFront, rotateFurnitureQuarter, withFurnitureFront } from "../../../apps/canvas-demo/src/furniture-footprint";

const rect = (x: number, y: number, right: number, bottom: number) => roomRectangle({ x, y }, { x: right, y: bottom });
const room = rect(0, 0, 1, 1);
const camera: RoomCamera = { origin: "manual", start: { x: 0.5, y: 0.95 }, end: { x: 0.5, y: 0.1 } };
const fixture = (visibleName: string, footprint: typeof room, kind = "other", backEdge?: number) =>
    ({ kind, visibleName, footprint, shape: "polygon", backEdge });
const read = (furniture: unknown[], samples: RoomLayoutEdgeSample[] = []) => describeRoomLayoutGeometry(
    { boundaries: [], furniture }, room, camera, 1, samples);

test("kitchen cabinet and its inset remain distinct; labels and back edges survive normalization", () => {
    const left = rect(0.03, 0.05, 0.43, 0.26);
    const parsed = read([
        fixture("厨房地柜", left, "other", 0),
        fixture("水槽", left, "sink", 0),
        fixture("灶台", rect(0.5, 0.07, 0.65, 0.22), "table"),
        fixture("冰箱", rect(0.76, 0.05, 0.97, 0.32), "other", 1),
        fixture("厨房地柜", left, "low-cabinet"),
    ], [{ kind: "casework", from: { x: 0.04, y: 0.07 }, to: { x: 0.45, y: 0.25 } }]);
    const { furniturePlan } = normalizeRoomLayout({ ...parsed, camera });
    expect(furniturePlan.map(f => [f.category, f.symbol?.kind, f.symbol?.backEdge])).toEqual([
        ["厨房地柜", "low-cabinet", 0], ["水槽", "other", 0], ["灶台", "other", undefined], ["冰箱", "tall-cabinet", 1],
    ]);
    expect(furniturePlan[0].symbol?.footprint).toEqual(left);
    const marks = roomFurnitureMarks(furniturePlan, { origin: "manual", floorPlanId: "any", points: room }, { width: 900, height: 900 });
    expect(marks.map(m => [m.id, m.name, m.front])).toEqual([
        ["F01", "厨房地柜", "下"], ["F02", "水槽", "下"], ["F03", "灶台", undefined], ["F04", "冰箱", "左"],
    ]);
});

test("only a separate tank label contained within one WC is subsumed", () => {
    const wc = fixture("马桶", rect(0.1, 0.1, 0.4, 0.6), "other", 0);
    const tank = fixture("水箱", rect(0.12, 0.1, 0.38, 0.19));
    const separate = fixture("水箱", rect(0.65, 0.1, 0.87, 0.24));
    for (const input of [[wc, tank, separate], [tank, wc, separate]]) {
        const result = read(input);
        expect(result.furniturePlan.map(item => item.category)).toEqual(["马桶", "水箱"]);
        expect(result.perspective.furniture[0].backEdge).toBe(0);
        expect(result.perspective.furniture[1].footprint).toEqual(separate.footprint);
    }
    expect(read([tank]).furniturePlan[0].category).toBe("水箱");
});

test("a uniquely adjacent, named tank sets the back of a horizontal bowl in a tall image", () => {
    const wc = { ...fixture("马桶", rect(0.682, 0.348, 0.815, 0.417)), shape: "ellipse", appearanceSuggestion: "白色陶瓷" };
    const tank = fixture("马桶水箱", rect(0.819, 0.340, 0.862, 0.411));
    const prior = JSON.stringify([wc, tank]);
    for (const furniture of [[wc, tank], [tank, wc]]) {
        const parsed = describeRoomLayoutGeometry({ boundaries: [], furniture }, room, camera, 0.75);
        expect(parsed.furniturePlan).toHaveLength(1);
        expect(parsed.furniturePlan[0]).toMatchObject({ category: "马桶", designDescription: "白色陶瓷",
            orientation: "图纸左方", symbol: { kind: "other", shape: "polygon", backEdge: 1,
                footprint: rect(0.682, 0.340, 0.862, 0.417) } });
        expect(parsed.perspective.furniture[0].backEdge).toBe(1);
    }
    expect(JSON.stringify([wc, tank])).toBe(prior);
});

test("a vertical bowl can only merge one matching tank at an unambiguous short end", () => {
    const wc = fixture("坐便器", rect(0.4, 0.3, 0.6, 0.6));
    const tank = fixture("坐便器水箱", rect(0.4, 0.22, 0.6, 0.3));
    const below = fixture("坐便器水箱", rect(0.4, 0.6, 0.6, 0.68));
    expect(read([wc, tank]).furniturePlan[0].symbol?.backEdge).toBe(0);
    expect(read([wc, below]).furniturePlan[0].symbol?.backEdge).toBe(2);
    expect(read([wc, tank, below]).furniturePlan).toHaveLength(3);
    for (const other of [
        { ...tank, visibleName: "水箱" },
        { ...tank, footprint: rect(0.3, 0.22, 0.5, 0.3) },
        { ...tank, footprint: rect(0.4, 0.1, 0.6, 0.18) },
        { ...tank, footprint: rect(0.4, 0.07, 0.6, 0.3) },
        { ...tank, footprint: rect(0.6, 0.35, 0.68, 0.55) },
    ]) expect(read([wc, other]).furniturePlan).toHaveLength(2);
    expect(read([{ ...wc, backEdge: 2 }, tank]).furniturePlan).toHaveLength(2);
    expect(read([wc, below, fixture("马桶", rect(0.4, 0.68, 0.6, 0.98))]).furniturePlan).toHaveLength(3);
});

test("bathroom inset, vanity, bath and narrow glass partition have independent labels and no invented wall", () => {
    const box = rect(0.1, 0.1, 0.4, 0.4);
    const screen = rect(0.56, 0.2, 0.568, 0.65);
    const result = read([fixture("洗手台柜", box), fixture("台盆", box, "low-cabinet"),
        fixture("淋浴玻璃隔断", screen, "screen", 3), fixture("浴缸", rect(0.68, 0.05, 0.98, 0.89), "bathtub", 5)]);
    expect(result.furniturePlan.map(f => f.symbol?.kind)).toEqual(["low-cabinet", "other", "other", "other"]);
    expect(result.furniturePlan[2].symbol?.footprint).toEqual(screen);
    expect(result.furniturePlan[2].orientation).toBeUndefined();
    expect(result.furniturePlan[3].symbol?.backEdge).toBeUndefined();
    expect(result.structureEdges).toEqual([]);
});

test("unconfirmed furniture, invalid outlines and objects outside the selected room are not promoted", () => {
    const box = rect(0.1, 0.1, 0.4, 0.4);
    const result = read([fixture("冰箱预留位", box), fixture("疑似台盆", box, "basin"),
        fixture("浴缸", [box[1], box[2]], "tub"), fixture("冰箱", rect(1.1, 0.1, 1.6, 0.5), "fridge")]);
    expect(result.furniturePlan.map(f => [f.category, f.symbol?.kind])).toEqual([["冰箱预留位", "other"]]);
});

test("manual WC front survives a quarter turn without assigning a back to generic objects", () => {
    const image = { width: 1200, height: 800 };
    const [item] = read([fixture("马桶", rect(0.3, 0.35, 0.5, 0.7))]).furniturePlan;
    const symbol = withFurnitureFront(item.symbol!, "下", image, item.category);
    expect(symbol.backEdge).toBe(0);
    const turned = rotateFurnitureQuarter({ ...item, symbol }, image);
    const next = withFurnitureFront(turned.symbol, turned.orientation!, image, item.category);
    expect(footprintFront({ ...item, symbol: next }, image)).toBe("左");
    const [persisted] = normalizeRoomLayout({ furniturePlan: [{ ...item, ...turned, symbol: next }], camera }).furniturePlan;
    expect(persisted.symbol?.backEdge).toBe(0);
    expect(withFurnitureFront(next, "", image, "马桶").backEdge).toBeUndefined();
    expect(withFurnitureFront(next, "左", image, "淋浴玻璃隔断").backEdge).toBeUndefined();
    expect(withFurnitureFront(next, "左", image, "台灯").backEdge).toBeUndefined();
});
