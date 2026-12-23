import { expect, test } from "vitest";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { roomRectangle, type RoomLocation } from "../../../apps/canvas-demo/src/room-location";
import { refineFixtureTraces } from "../../../apps/canvas-demo/src/room-fixture-traces";
import type { InteriorRoomFurniturePlan as Item } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import type { InteriorRoomLayoutResult } from "../../../apps/canvas-demo/src/interior-room-layout";
import { drawGuideFixture } from "../../../apps/canvas-demo/src/room-guide-fixtures";
import { fixtureKind } from "../../../apps/canvas-demo/src/room-fixture-kind";

const rect = (x: number, y: number, r: number, b: number) => roomRectangle({x,y},{x:r,y:b});
const location: RoomLocation = { origin: "manual", floorPlanId: "test", points: rect(0,0,1,1) };
const image = { width: 600, height: 1000 };
const item = (category: string, footprint: ReturnType<typeof rect>, backEdge?: number): Item => ({
    category, count: 1, symbol: { kind: "other", shape: "polygon", footprint, backEdge },
});
const geom = (items: Item[]) => roomFurnitureGuideGeometry(items, location, image, []);
const counter = item("厨房地柜",rect(0.1,0.1,0.38,0.85),3);
const sink = item("水槽",rect(0.15,0.2,0.34,0.35));
const hob = item("灶台",rect(0.15,0.5,0.34,0.65));

test("inserts share the same cabinet height and original support ID regardless of order", () => {
    for (const items of [[sink, counter, hob], [counter, hob, sink]]) {
        const { furniture } = geom(items);
        expect(furniture.map(f=>f.guideIndex)).toEqual([0,1,2]);
        for (const f of furniture.filter(f=>f.fixture !== "counter")) {
            expect(f.supportIndex).toBe(items.indexOf(counter));
            expect(f.backEdge).toBe(3);
        }
    }
    expect(geom([counter, counter, sink]).furniture.map(f=>f.fixture)).toEqual(["counter","counter"]);
    expect(geom([sink,hob]).furniture).toEqual([]);
    expect(geom([item("地柜",rect(0.5,0.2,0.8,0.5)),sink]).furniture[0].fixture).toBeUndefined();
    expect(geom([item("洗手台柜",counter.symbol!.footprint),hob]).furniture.map(f=>f.fixture)).toEqual(["vanity"]);
});

test("bathroom fixtures do not turn a shower area into a wall", () => {
    const glass = item("淋浴玻璃隔断",rect(0.1,0.6,0.6,0.61));
    const wide = item("玻璃淋浴隔断",rect(0.1,0.6,0.6,0.9));
    const items = [item("洗手台柜",counter.symbol!.footprint,3),item("台盆",sink.symbol!.footprint),glass,wide,
        item("马桶",rect(0.65,0.4,0.9,0.53),1),item("浴缸",rect(0.01,0.01,0.8,0.12))];
    const { furniture, boundaries } = geom(items);
    expect(furniture.map(f=>f.fixture)).toEqual(["vanity","basin","screen","wc","tub"]);
    expect(boundaries).toEqual([]);
    expect(furniture[1].supportIndex).toBe(0);
    const panes: number[] = [];
    for (const f of furniture) drawGuideFixture(f, undefined, { solid() {}, cushion() {}, contact() {},
        glass: (_a,_b,h) => panes.push(h), unit: 100, length: () => 50 });
    expect(panes).toHaveLength(1);
    expect(fixtureKind("淋浴区")).toBeUndefined();
    expect(fixtureKind("马桶水箱")).toBeUndefined();
});

test("manual WC orientation changes which end receives the tank", () => {
    const wc = item("马桶",rect(0.4,0.3,0.7,0.45),1);
    expect(geom([{...wc,edited:true,orientation:"图纸右方"}]).furniture[0].backEdge).toBe(3);
    expect(geom([wc]).furniture[0].backEdge).toBe(1);
});

function trace(items: Item[], columns: number[]) {
    const pixels = new Uint8ClampedArray(400 * 400 * 4).fill(255);
    for (const x of columns) for (let y=40; y<340; y++) pixels.fill(0,4*(y*400+x),4*(y*400+x)+3);
    const ctx = { canvas: {width:400,height:400}, getImageData:()=>({data:pixels}) } as unknown as CanvasRenderingContext2D;
    const layout = {furniturePlan:items} as InteriorRoomLayoutResult;
    return refineFixtureTraces(layout,ctx,location.points).furniturePlan;
}
test("a strip can be restored only by two independent inserts and one matching continuous edge", () => {
    const strip = item("地柜",rect(0.1,0.1,0.14,0.85));
    const items=[strip,sink,hob];
    expect(trace(items,[152])[0].symbol!.footprint).toEqual(counter.symbol!.footprint);
    expect(trace(items,[])).toEqual(items);
    expect(trace(items,[139,152])).toEqual(items);
    expect(trace([strip,sink],[152])[0]).toEqual(strip);
    expect(trace([{...strip,edited:true},sink,hob],[152])[0].symbol).toEqual(strip.symbol);
});
test("a shower screen is shifted only onto a unique parallel trace, never created from it", () => {
    const pane = item("淋浴玻璃隔断",rect(0.4,0.1,0.41,0.85));
    expect(trace([pane],[120])[0].symbol!.footprint[0].x).toBeCloseTo(0.295);
    expect(trace([pane],[120,155])[0]).toEqual(pane);
    expect(trace([],[120])).toEqual([]);
});
