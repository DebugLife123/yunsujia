import { expect, test } from "vitest";
import { estimatedGuideScale } from "../../../apps/canvas-demo/src/room-guide-scale";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { normalizeRoomPerspective, type RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";
import { roomRectangle, type RoomLocation } from "../../../apps/canvas-demo/src/room-location";

const image = { width: 1000, height: 500 };
const location: RoomLocation = { floorPlanId: "any", origin: "manual", points: roomRectangle({ x: 0, y: 0 }, { x: 0.4, y: 0.6 }) };
const door = { kind: "door", from: { x: 0, y: 0.1 }, to: { x: 0, y: 0.28 } } as const;
const bed = { kind: "bed", shape: "polygon", guideIndex: 0,
    footprint: roomRectangle({ x: 0.02, y: 0.1 }, { x: 0.17, y: 0.52 }) } as const;
const cabinet = { kind: "tall-cabinet", shape: "polygon", guideIndex: 1,
    footprint: roomRectangle({ x: 0.22, y: 0.1 }, { x: 0.28, y: 0.50 }) } as const;
const estimate = (edges: RoomPerspective["boundaries"], furniture: RoomPerspective["furniture"], scale = 75) =>
    estimatedGuideScale(scale, image, edges, furniture, [{ category: "双人床" }, { category: "衣柜" }]);

test("guide scale agrees across independent anchors, duplicate copies get one vote", () => {
    const scale = estimate([door, door], [bed, cabinet]);
    expect(scale?.sources).toEqual(["门洞", "床", "衣柜"]);
    expect(scale?.unit).toBeCloseTo(100);
    expect(estimate([door, door], [])).toBeUndefined();
    expect(estimate([], [bed, bed])).toBeUndefined();
    expect(estimate([], [bed, cabinet])?.unit).toBeCloseTo(100);
    expect(estimate([door], [bed], 40)).toBeUndefined();
    expect(estimate([door], [bed], 98)).toBeUndefined();
});

test("ambiguous door spans, a conflicting wardrobe, and a child's bed cannot change scale", () => {
    const wide = { ...door, to: { x: 0, y: 0.41 } };
    expect(estimate([wide], [bed])).toBeUndefined();
    expect(estimate([door, wide], [bed])).toBeUndefined();
    const deep = { ...cabinet, footprint: roomRectangle({ x: 0.22, y: 0.1 }, { x: 0.31, y: 0.50 }) };
    expect(estimate([door], [bed, deep])).toBeUndefined();
    expect(estimatedGuideScale(75, image, [door], [bed], [{ category: "儿童床" }])).toBeUndefined();
});

test("use plan pixels and true rotated edges, rather than the enclosing rectangle", () => {
    const rotated = { ...bed, footprint: bed.footprint.map(p => ({
        x: 0.2 + (p.x - p.y / 2) / Math.SQRT2, y: (2 * p.x + p.y) / Math.SQRT2,
    })) };
    expect(estimate([door], [rotated])?.unit).toBeCloseTo(100);
    expect(estimatedGuideScale(150, { width: 2000, height: 1000 }, [door], [rotated], [{ category: "床" }])?.unit).toBeCloseTo(200);
});

test("only valid mapped items affect the transient estimate and the saved footprint is unchanged", () => {
    const item = { category: "双人床", count: 1, symbol: bed };
    const before = JSON.stringify(item);
    const geometry = roomFurnitureGuideGeometry([item], location, image, [door]);
    expect(geometry.guideScale?.unit).toBeCloseTo(100);
    expect(normalizeRoomPerspective(geometry)?.guideScale).toBeUndefined();
    expect(JSON.stringify(item)).toBe(before);
    const wall = { kind: "wall", from: { x: 0.1, y: 0 }, to: { x: 0.1, y: 0.6 } } as const;
    expect(roomFurnitureGuideGeometry([item], location, image, [door, wall]).guideScale).toBeUndefined();
});

test("only concordant kitchen inserts can outweigh an impossibly short apparent door at a column", () => {
    const sink = { kind:"other", shape:"polygon", fixture:"sink", guideIndex:0, supportIndex:2,
        footprint:roomRectangle({x:0.11,y:0.15},{x:0.188,y:0.24}) } as const;
    const hob = { kind:"other", shape:"polygon", fixture:"hob", guideIndex:1, supportIndex:2,
        footprint:roomRectangle({x:0.22,y:0.15},{x:0.296,y:0.24}) } as const;
    const corner = { ...door, to:{x:0,y:0.15} };
    expect(estimate([corner],[sink,hob],42)?.unit).toBeCloseTo(100);
    expect(estimate([corner],[sink],42)).toBeUndefined();
    expect(estimate([{...door,to:{x:0,y:0.228}}],[sink,hob],42)).toBeUndefined();
    expect(estimate([],[sink,{...hob,supportIndex:undefined}],42)).toBeUndefined();
});

test("an unreliable door does not double the size of a small bathroom with three compatible fixture outlines", () => {
    const vanity = { kind:"low-cabinet",shape:"polygon",fixture:"vanity",guideIndex:0,
        footprint:roomRectangle({x:0.1,y:0.2},{x:0.16,y:0.44}) } as const;
    const basin = { kind:"other", shape:"ellipse",fixture:"basin",guideIndex:1,supportIndex:0,
        footprint:roomRectangle({x:0.11,y:0.25},{x:0.15,y:0.33}) } as const;
    const wc = { kind:"other",shape:"polygon",fixture:"wc",guideIndex:2,
        footprint:roomRectangle({x:0.3,y:0.3},{x:0.34,y:0.44}) } as const;
    const screen = { kind:"other" as const,shape:"polygon" as const,fixture:"screen" as const,guideIndex:3,
        footprint:[[100,0],[100,60],[60,100],[0,100],[0,96],[58,96],[96,58],[96,0]].map(([x,y])=>({x:x/1000,y:y/500})),
        screenPanels: [[],[],[]] };
    const partial = { ...door, to:{x:0,y:0.16} };
    expect(estimate([partial],[vanity,basin,wc,screen],44)?.unit).toBeCloseTo(100);
    expect(estimate([partial],[vanity,basin,wc],44)).toBeUndefined();
    expect(estimate([partial],[vanity,{...basin,supportIndex:1},wc,screen],44)).toBeUndefined();
    expect(estimate([partial],[vanity,basin,wc,{...screen,footprint:screen.footprint.map(p=>({...p,x:p.x*2}))}],44)).toBeUndefined();
});
