import { expect, test } from "vitest";
import { refineCornerCounter } from "../../../apps/canvas-demo/src/room-counter-traces";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { roomFurnitureMarks, roomFurniturePlanValidationError, type InteriorRoomLayoutResult } from "../../../apps/canvas-demo/src/interior-room-layout";
import { roomRectangle, type RoomLayoutEdgeSample, type RoomPoint } from "../../../apps/canvas-demo/src/room-location";
import { pointInPlanPolygon } from "../../../apps/canvas-demo/src/floor-plan-editor/layout";
import { joinShortWallReturns } from "../../../apps/canvas-demo/src/room-wall-returns";
import { refineFixtureTraces } from "../../../apps/canvas-demo/src/room-fixture-traces";

const image = { width: 220, height: 280 };
const pt = (x: number, y: number) => ({ x:x/image.width, y:y/image.height });
const rect = (x: number,y: number,r: number,b: number) => roomRectangle(pt(x,y),pt(r,b));
const room = rect(20,20,200,260);
const location = { floorPlanId:"plan", origin:"manual" as const, points:room };
const hints: RoomLayoutEdgeSample[] = [
    {kind:"box",from:pt(152,98),to:pt(192,166)},
    {kind:"box",from:pt(40,211),to:pt(108,251)},
    {kind:"box",from:pt(40,217),to:pt(108,251)},
    {kind:"round",from:pt(49,223),to:pt(65,239)},
    {kind:"round",from:pt(80,223),to:pt(96,239)},
    {kind:"box",from:pt(46,30),to:pt(88,60)},
    {kind:"box",from:pt(70,32),to:pt(110,62)},
];
const item = (category: string, footprint: RoomPoint[], kind: "low-cabinet"|"table"|"other"="other") => ({
    category, relativePosition:"原图", count:1, symbol: {kind,shape:"polygon" as const,footprint},
});
function scan(): InteriorRoomLayoutResult {
    const furniturePlan = [item("橱柜",room,"low-cabinet"),item("水槽",rect(150,94,193,172)),
        item("灶台",rect(37,206,116,262)),item("餐桌",rect(46,30,90,60),"table")];
    return { camera:{origin:"manual",start:pt(24,137),end:pt(155,137)},space:"",landmarks:{},
        furniturePlan,perspective:{boundaries:[],furniture:furniturePlan.map(i=>i.symbol)} };
}
function raster(style = "U") {
    const data = new Uint8ClampedArray(image.width*image.height*4).fill(255);
    const dark = (x:number,y:number) => data.fill(60,4*(y*image.width+x),4*(y*image.width+x)+3);
    for (let y=style==="L"?20:74;y<=206;y++) if (style!=="broken" || y<92 || y>132) dark(146,y);
    for (let x=20;x<=146;x++) {
        if (style!=="L") dark(x,74);
        dark(x,206);
    }
    if (style==="wall") for (let x=177;x<=201;x++) {dark(x,20);dark(x,19);}
    return {canvas:image,getImageData:()=>({data})} as unknown as CanvasRenderingContext2D;
}

test("verified U returns leave the walkway clear and keep both inserts attached to a single cabinet",()=>{
    const original = scan(), before = structuredClone(original);
    const result = refineCornerCounter(original,raster(),room,hints);
    expect(original).toEqual(before);
    expect(result.furniturePlan.map(i=>i.category)).toEqual(["橱柜","水槽","灶台"]);
    expect(roomFurniturePlanValidationError(result.furniturePlan)).toBeFalsy();
    const outline = result.furniturePlan[0].symbol!.footprint;
    expect(outline).toHaveLength(8);
    expect(pointInPlanPolygon(pt(80,145),outline,0)).toBe(false);
    expect(result.furniturePlan[2].symbol!.footprint).toEqual(rect(40,211,108,251));
    expect(result.perspective?.furniture).toEqual(result.furniturePlan.map(i=>i.symbol));
    expect(roomFurnitureMarks(result.furniturePlan,location,image).map(m=>m.id)).toEqual(["F01","F02","F03"]);
    const wall = (x:number) => ({kind:"wall" as const,from:pt(x,20),to:pt(x,52)});
    const geometry = roomFurnitureGuideGeometry(result.furniturePlan,location,image,[
        wall(199),{kind:"window",from:pt(200,60),to:pt(200,175)},
    ]);
    expect(geometry.wallConflicts).toBeUndefined();
    expect(geometry.furniture.map(p=>p.fixture)).toEqual(["counter","sink","hob"]);
    expect(geometry.furniture[1]).toMatchObject({backEdge:1,supportIndex:0});
    expect(geometry.guideScale?.unit).toBeGreaterThan(85);
    expect(roomFurnitureGuideGeometry(result.furniturePlan,location,image,[wall(195)]).wallConflicts).toEqual([0]);
});

test("a duplicate worktop is removed only when both overlapping outlines lie on a verified cabinet",()=>{
    const source=scan();
    const worktop=item("橱柜/操作台",rect(46,30,90,60),"low-cabinet");
    source.furniturePlan[3]=worktop;
    source.perspective!.furniture[3]=worktop.symbol;
    expect(refineCornerCounter(source,raster(),room,hints).furniturePlan).toHaveLength(3);
    expect(refineCornerCounter(source,raster("L"),room,hints).furniturePlan).toHaveLength(4);
    source.furniturePlan.push(item("餐椅",rect(53,70,81,93)));
    expect(refineCornerCounter(source,raster(),room,hints).furniturePlan).toHaveLength(5);
});

test("a measured L keeps the opposite area and a freestanding dining table",()=>{
    const result = refineCornerCounter(scan(),raster("L"),room,hints);
    const outline = result.furniturePlan[0].symbol!.footprint;
    expect(outline).toHaveLength(6);
    expect(pointInPlanPolygon(pt(55,50),outline,0)).toBe(false);
    expect(result.furniturePlan.at(-1)?.category).toBe("餐桌");
});

test("broken edges, an unverified hob, edited items and separate cabinets do not yield a replacement",()=>{
    const source = scan();
    expect(refineCornerCounter(source,raster("broken"),room,hints)).toBe(source);
    expect(refineCornerCounter(source,raster(),room,hints.filter(h=>h.kind!=="round"))).toBe(source);
    const cabinet = source.furniturePlan[0];
    for (const row of [{...cabinet,edited:true as const},item("地柜",rect(60,30,130,60),"low-cabinet")]) {
        const copy = {...source,furniturePlan:[...source.furniturePlan,row]};
        expect(refineCornerCounter(copy,raster(),room,hints)).toBe(copy);
    }
    source.furniturePlan[1].edited=true;
    expect(refineCornerCounter(source,raster(),room,hints)).toBe(source);
});

test("a locked unrelated chair does not block correction of the recognized cabinet and appliances",()=>{
    const source=scan();
    const chair={...item("餐椅",rect(46,30,90,60)),edited:true as const};
    source.furniturePlan.push(chair);
    source.perspective!.furniture.push(chair.symbol!);
    const result=refineFixtureTraces(source,raster(),room,hints);
    expect(result).not.toBe(source);
    expect(result.furniturePlan[0].symbol!.footprint).toHaveLength(8);
    expect(result.furniturePlan.at(-1)).toEqual(chair);
    expect(result.perspective!.furniture.at(-1)).toEqual(chair.symbol);
});

test("short wall returns require two wall ends and raster support, protecting confirmed openings",()=>{
    const input=scan();
    input.structureEdges=[{kind:"wall",from:pt(20,20),to:pt(180,20)},{kind:"wall",from:pt(200,20),to:pt(200,180)}];
    input.perspective!.boundaries=input.structureEdges;
    expect(joinShortWallReturns(input,raster(),room)).toBe(input);
    const joined=joinShortWallReturns(input,raster("wall"),room);
    expect(joined.structureEdges).toHaveLength(3);
    expect(joined.perspective?.boundaries).toEqual(joined.structureEdges);
    expect(joinShortWallReturns(joined,raster("wall"),room)).toBe(joined);
    input.structureEdges.push({kind:"open",from:pt(180,20),to:pt(200,20)});
    expect(joinShortWallReturns(input,raster("wall"),room)).toBe(input);
});
