import { expect, test } from "vitest";
import { guideFinish, withMatchedFinishes } from "../../../apps/canvas-demo/src/room-guide-finish";
import { drawGuideFixture } from "../../../apps/canvas-demo/src/room-guide-fixtures";
import { roomRectangle, type RoomPoint } from "../../../apps/canvas-demo/src/room-location";
import type { RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import type { InteriorRoomFurniturePlan as Item } from "../../../apps/canvas-demo/src/interior-workflow-persistence";

const item = (category: string, designDescription?: string): Item =>
    ({ category, count: 1, relativePosition: "", designDescription });
const finish = (category: string, description?: string) =>
    guideFinish(item(category, description), category.includes("冰箱") ? "tall-cabinet" : "other");
type Part = RoomPerspective["furniture"][number];
const outline = roomRectangle({ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.7 });
const fixture = (fixture: Part["fixture"], backEdge?: number): Part => ({
    kind: fixture === "fridge" ? "tall-cabinet" : "other", fixture, shape: "polygon", footprint: outline, backEdge,
});
function draw(part: Part) {
    const parts: { points: RoomPoint[]; lo: number; hi: number; cap?: RoomPoint[] }[] = [];
    const solid = (points: RoomPoint[], lo: number, hi: number, _fill: string, _side: string, cap?: RoomPoint[]) => {
        parts.push({ points, lo, hi, cap });
    };
    drawGuideFixture(part, fixture(part.fixture === "basin" ? "vanity" : "counter"), {
        solid, cushion: (base, lo, hi, fill, side, _radius, cap) => solid(base, lo, hi, fill, side, cap),
        contact() {}, glass() {}, length: (a,b) => Math.hypot(a.x-b.x,a.y-b.y), unit: 1,
    });
    for (const { points, cap } of parts) for (const p of points.concat(cap ?? [])) {
        expect(p.x >= 0.09999 && p.x <= 0.80001 && p.y >= 0.19999 && p.y <= 0.70001).toBe(true);
    }
    return parts;
}

test("only explicit unambiguous appliance details become temporary shape hints", () => {
    expect(finish("冰箱", "银灰色对开门冰箱")).toEqual({ fridgeDoors: "side-by-side" });
    expect(finish("冰箱", "上下分层双门冰箱")).toEqual({ fridgeDoors: "stacked" });
    expect(finish("对开门冰箱")).toEqual({ fridgeDoors: "side-by-side" });
    expect(finish("冰箱", "双门冰箱")).toBeUndefined();
    expect(finish("冰箱", "上冷藏下冷冻")).toBeUndefined();
    expect(finish("冰箱", "上冷藏下冷冻的双门冰箱")).toEqual({ fridgeDoors: "stacked" });
    expect(finish("冰箱", "双门冰箱，左右对开")).toEqual({ fridgeDoors: "side-by-side" });
    expect(finish("冰箱", "法式多门，上部对开门")).toBeUndefined();
    expect(finish("冰箱", "对开门或上下门")).toBeUndefined();
    expect(finish("灶台", "双眼嵌入式燃气灶")).toEqual({ hobRings: 2 });
    expect(finish("灶台", "单头灶")).toEqual({ hobRings: 1 });
    expect(finish("灶台", "不要双眼")).toBeUndefined();
    expect(finish("灶台", "单眼、双眼")).toBeUndefined();
    expect(finish("灶台", "双眼灶待确认")).toBeUndefined();
    expect(finish("灶台", "12头")).toBeUndefined();
    expect(finish("台盆", "台上盆")).toEqual({ basinMount: "above" });
    expect(finish("台盆", "台下盆和台上盆")).toBeUndefined();
    expect(finish("水槽", "不锈钢台下式安装")).toEqual({ basinMount: "under" });
    expect(guideFinish({ ...item("台盆", "台上盆"), reference: { assetId: "product" } }, "other")).toBeUndefined();
    expect(finish("洗手台柜", "另配台上盆")).toBeUndefined();
});

test("two bowls share the same sink rim, contradictory or generic labels do not add a divider", () => {
    const sink = fixture("sink",0);
    const pair = finish("双槽水槽","拉丝不锈钢双槽");
    expect(pair).toEqual({twinSink:true});
    expect(draw({...sink,finish:pair})).toHaveLength(draw(sink).length+3);
    expect(finish("水槽","可选单槽或双槽")).toBeUndefined();
    expect(finish("双槽水槽","单槽")).toBeUndefined();
    expect(finish("水槽","不锈钢水槽")).toBeUndefined();
});

test("the door seam follows the actual refrigerator front, with no split when uncertain", () => {
    const pair = finish("冰箱", "双开门"), stacked = finish("冰箱", "上下双门");
    const fridge = fixture("fridge", 0);
    const vertical = draw({ ...fridge, finish: pair });
    const horizontal = draw({ ...fridge, finish: stacked });
    const faces = (parts: ReturnType<typeof draw>) => parts.slice(2,4);
    expect(faces(vertical)[0].hi).toBe(faces(vertical)[1].hi);
    expect(faces(vertical)[0].points[1].x).toBeLessThan(faces(vertical)[1].points[0].x);
    expect(faces(horizontal)[0].hi).toBeLessThan(faces(horizontal)[1].lo);
    expect(faces(horizontal)[0].points).toEqual(faces(horizontal)[1].points);
    expect(draw(fridge)).toHaveLength(3);
    expect(draw({ ...fixture("fridge"), finish: pair })).toHaveLength(2);
    expect(draw({ ...fixture("fridge", 1), finish: pair })[2].points.every(p => p.x < 0.15)).toBe(true);
});

test("single and double hobs keep rings on the long axis and unconfirmed hobs omit rings", () => {
    const hob = fixture("hob", 1);
    expect(draw(hob)).toHaveLength(1);
    const center = (points: RoomPoint[], axis: "x"|"y") => points.reduce((sum,p) => sum+p[axis],0)/points.length;
    const one = draw({ ...hob, finish: finish("灶台", "单眼燃气灶") });
    expect(one).toHaveLength(3);
    expect(center(one[1].points,"x")).toBeCloseTo(0.45);
    const two = draw({ ...hob, finish: finish("灶台", "双眼灶") });
    expect(two).toHaveLength(5);
    expect(center(two[1].points,"x")).not.toBeCloseTo(center(two[3].points,"x"));
    expect(center(two[1].points,"y")).toBeCloseTo(center(two[3].points,"y"));
});

test("basin rims and tap stems share one counter regardless of installation", () => {
    const basin = fixture("basin", 2);
    const under = draw({ ...basin, finish: finish("台盆", "台下盆") });
    const raised = draw({ ...basin, finish: finish("台盆", "台上盆") });
    expect(raised[0].lo).toBe(under[0].lo);
    expect(raised[0].hi).toBeGreaterThan(under[0].hi + 0.1);
    expect(raised[4].lo).toBe(raised[0].lo);
    expect(under[4].lo).toBe(under[0].lo);
});

test("late appliance descriptions use the same F number and never overwrite a bound product", () => {
    const geometry = { boundaries: [], furniture: [{ ...fixture("hob", 1), guideIndex: 0 }] };
    const items = [item("灶台")], marks = [{ index: 0, id: "F04" }];
    const draft = { category: "灶台", count: 1, relativePosition: "", designDescription: "双眼灶", planMark: "F04" };
    const updated = withMatchedFinishes(geometry, items, marks, [draft])!;
    expect(updated.furniture[0].finish).toEqual({ hobRings: 2 });
    const bound = { ...draft, reference: { assetId: "a", name: "燃气灶", source: "catalog" as const } };
    expect(withMatchedFinishes(updated, items, marks, [bound])?.furniture[0].finish).toBeUndefined();
});

test("a double hob in an AI draft changes only the supported appliance on the local guide", () => {
    const hob = { ...item("灶台", "建议为深灰玻璃面板双灶，黑色炉架，边缘窄金属收边，与浅色台面形成清晰对比。"),
        designDescriptionSource: "ai" as const, symbol: fixture("hob", 0) };
    const counter = { ...item("厨房地柜"), symbol: fixture("counter", 0) };
    const room = { origin: "manual" as const, floorPlanId: "kitchen", points: roomRectangle({ x: 0, y: 0 }, { x: 1, y: 1 }) };
    const project = (rows: Item[]) => roomFurnitureGuideGeometry(rows, room, { width: 800, height: 600 }, []).furniture;
    expect(project([hob])).toHaveLength(0);
    const [insert, base] = project([hob, counter]);
    expect(insert).toMatchObject({ guideIndex: 0, supportIndex: 1, finish: { hobRings: 2 }, footprint: outline });
    expect(base.finish).toBeUndefined();
    expect(hob.symbol.finish).toBeUndefined();
    expect(draw(insert)).toHaveLength(5);
});
