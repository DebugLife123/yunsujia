import { expect, test } from "vitest";
import { refineShowerTraces, showerPanels } from "../../../apps/canvas-demo/src/room-shower-traces";
import { roomFurnitureMarks, type InteriorRoomLayoutResult } from "../../../apps/canvas-demo/src/interior-room-layout";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { drawGuideFixture } from "../../../apps/canvas-demo/src/room-guide-fixtures";
import { refineFixtureTraces } from "../../../apps/canvas-demo/src/room-fixture-traces";
import { pointInPlanPolygon } from "../../../apps/canvas-demo/src/floor-plan-editor/layout";
import type { InteriorRoomFurniturePlan as Item } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { roomRectangle } from "../../../apps/canvas-demo/src/room-location";

const image = { width: 272, height: 252 };
const pt = (x: number, y: number) => ({ x: x / image.width, y: y / image.height });
const outline = roomRectangle(pt(16,16), pt(256,236));
const corner = (u: number, v: number, sx: number, sy: number) => pt((sx > 0 ? 16 : 256) + sx*u, (sy > 0 ? 16 : 236) + sy*v);
const zone = (sx = 1, sy = 1, thin = false): Item => ({
    category: thin ? "淋浴玻璃隔断" : "淋浴区", count: 1, relativePosition: "原位置",
    symbol: { kind: "other", shape: "polygon", footprint: roomRectangle(
        corner(thin ? 18 : 0, thin ? 44 : 0, sx, sy), corner(thin ? 24 : 92, 112, sx, sy)) },
});
const layout = (item: Item): InteriorRoomLayoutResult => ({
    furniturePlan: [item], space: "", landmarks: {}, camera: { origin: "manual", start: pt(20,200), end: pt(20,80) },
    perspective: { boundaries: [], furniture: [item.symbol!] },
});

// Draw an independent pair of 1–2px CAD strokes, not the implementation's
// polygon. The distance between their centres is 6px along all three runs.
function raster(sx = 1, sy = 1, variant = "") {
    const data = new Uint8ClampedArray(image.width * image.height * 4).fill(255);
    const near = (distance: number) => Math.abs(distance) <= 0.82;
    for (let u = 0; u < 146; u++) for (let v = 0; v < 146; v++) {
        const stroke = (side: number) => (near(u-92-side) && (v <= 75 || variant === "continuous"))
            || (near(v-112-side) && (u <= 55 || variant === "continuous"))
            || (variant !== "missing bevel" && near((u+v-166)*Math.SQRT1_2-side) && u >= 52 && v >= 72);
        if (!stroke(3) && (variant === "single stroke" || !stroke(-3))
            && !(variant === "ambiguous" && Math.abs(Math.abs(u-80)-3) <= 0.8 && v < 80)) continue;
        const p = corner(u,v,sx,sy);
        const i = (Math.round(p.y*image.height)*image.width + Math.round(p.x*image.width))*4;
        data.fill(65, i, i+3);
    }
    return { canvas: image, getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D;
}

test.each([[1,1], [-1,1], [1,-1], [-1,-1]])("a verified bevel at a mirrored corner stays one inventory row (%i,%i)", (sx,sy) => {
    const source = layout(zone(sx,sy)), before = structuredClone(source);
    const context = raster(sx,sy);
    const result = refineShowerTraces(source, context, outline);
    expect(source).toEqual(before);
    expect(result.furniturePlan).toHaveLength(1);
    expect(result.furniturePlan[0].category).toBe("淋浴玻璃隔断");
    const footprint = result.furniturePlan[0].symbol!.footprint;
    expect(footprint).toHaveLength(8);
    expect(footprint[0]).toEqual(corner(95,0,sx,sy));
    expect(footprint[3]).toEqual(corner(0,115,sx,sy));
    expect(result.perspective?.furniture[0].footprint).toEqual(footprint);
    expect(result.perspective?.boundaries).toEqual([]);
    const panels = showerPanels(footprint,image)!;
    expect(panels).toHaveLength(3);
    expect(panels[0].slice(1,3)).toEqual([panels[1][0],panels[1][3]]);
    expect(refineShowerTraces(result, context, outline)).toBe(result);
    const fromStrip = refineShowerTraces(layout(zone(sx,sy,true)),context,outline);
    expect(fromStrip.furniturePlan[0].symbol!.footprint).toEqual(footprint);
});

test.each(["single stroke","missing bevel","continuous","ambiguous"])("inconclusive linework leaves the layout untouched (%s)", variant => {
    const source = layout(zone());
    expect(refineShowerTraces(source,raster(1,1,variant),outline)).toBe(source);
});

test("a five-sided shower floor is replaced by the observed thin rails, keeping one inventory index", () => {
    const item = zone();
    item.category = "淋浴区玻璃隔断";
    item.symbol!.footprint = [pt(16,16), pt(106,16), pt(106,94), pt(68,126), pt(16,126)];
    const result = refineFixtureTraces(layout(item),raster(),outline);
    expect(result.furniturePlan).toHaveLength(1);
    const panels = showerPanels(result.furniturePlan[0].symbol!.footprint,image)!;
    expect(panels).toHaveLength(3);
    const location = { floorPlanId: "test", origin: "manual" as const, points: outline };
    const marks = roomFurnitureMarks(result.furniturePlan,location,image);
    expect(marks).toHaveLength(1);
    expect(pointInPlanPolygon(marks[0].point, panels[1], 0)).toBe(true);
    const { furniture, boundaries } = roomFurnitureGuideGeometry(result.furniturePlan, location, image, []);
    expect(boundaries).toEqual([]);
    expect(furniture).toMatchObject([{ guideIndex: marks[0].index, fixture: "screen", screenPanels: panels }]);
    const glass: number[] = [];
    drawGuideFixture(furniture[0], undefined, { solid() {}, cushion() {}, contact() {}, length: () => 40,
        unit: 90, glass: (_a,_b,height) => glass.push(height) });
    expect(glass).toHaveLength(3);
});

test("an invalid glass strip crossing the room wall can recover only from paired rails and the bevel",()=>{
    const original = zone();
    original.category = "淋浴玻璃隔断";
    original.symbol!.footprint = [pt(26,23),pt(112,23),pt(112,71),pt(53,120),pt(5,120),pt(5,116),pt(26,92)];
    const input = layout(original);
    expect(refineShowerTraces(input,raster(),outline).furniturePlan[0].symbol!.footprint).toHaveLength(8);
    expect(refineShowerTraces(input,raster(1,1,"missing bevel"),outline)).toBe(input);
});

test("a vanity meeting the glass return stops at the outer edge and a conflicting AI corner description is discarded", () => {
    const item = zone();
    item.designDescription = "透明玻璃，转角处做直角收边。";
    item.designDescriptionSource = "ai";
    const source = layout(item);
    const vanity: Item = { category:"洗手台柜", count:1, relativePosition:"左侧", symbol:{
        kind:"low-cabinet",shape:"polygon",footprint:roomRectangle(pt(16,124),pt(68,224)) } };
    source.furniturePlan.push(vanity);
    source.perspective!.furniture.push(vanity.symbol!);
    const result = refineFixtureTraces(source,raster(),outline);
    expect(result.furniturePlan[0].designDescription).toBe("透明玻璃");
    expect(result.furniturePlan[1].symbol!.footprint[0]).toEqual(pt(16,131));
    expect(result.perspective!.furniture[1]).toEqual(result.furniturePlan[1].symbol);
    expect(vanity.symbol!.footprint[0]).toEqual(pt(16,124));
});

test("a bathroom, a style suggestion or a second candidate cannot create another glass panel", () => {
    const item = zone(), source = layout(item);
    const ctx = { canvas: image, getImageData() { throw Error("do not sample without a unique eligible shower"); } } as unknown as CanvasRenderingContext2D;
    for (const furniturePlan of [[], [item,item], [{ ...item, edited: true as const }], [{ ...item, count: 2 }],
        [{ ...item, designDescriptionSource: "manual" as const }], [{ ...item, category: "浴缸", designDescription: "透明玻璃隔断" }],
        [{ ...item, category: "疑似淋浴玻璃隔断" }]]) {
        const original = { ...source, furniturePlan };
        expect(refineShowerTraces(original,ctx,outline)).toBe(original);
    }
});

test("a room notch through the middle of a rail invalidates the trace even when the endpoints lie inside", () => {
    const notched = [pt(16,16), pt(256,16), pt(256,46), pt(97,46), pt(97,60), pt(256,60), pt(256,236), pt(16,236)];
    const source = layout(zone());
    expect(refineShowerTraces(source,raster(),notched)).toBe(source);
});

test("neither an arbitrary octagon nor a broad enclosure can be split into glass panels", () => {
    const polygon = Array.from({ length: 8 }, (_, i) => pt(122 + 68 * Math.cos(i*Math.PI/4), 125 + 68 * Math.sin(i*Math.PI/4)));
    expect(showerPanels(polygon,image)).toBeUndefined();
    expect(showerPanels(outline,image)).toBeUndefined();
    const result = refineShowerTraces(layout(zone()),raster(),outline);
    const p = [...result.furniturePlan[0].symbol!.footprint];
    p[5] = pt(20,30);
    expect(showerPanels(p,image)).toBeUndefined();
});
