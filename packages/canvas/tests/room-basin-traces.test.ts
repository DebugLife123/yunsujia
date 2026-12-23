import { expect, test } from "vitest";
import { refineBasinTraces } from "../../../apps/canvas-demo/src/room-basin-traces";
import type { InteriorRoomLayoutResult } from "../../../apps/canvas-demo/src/interior-room-layout";
import { roomRectangle } from "../../../apps/canvas-demo/src/room-location";

const outline = roomRectangle({ x: 0, y: 0 }, { x: 1, y: 1 });
const cabinet = {
    category: "洗手台柜", count: 1, relativePosition: "右侧",
    symbol: { kind: "low-cabinet" as const, shape: "polygon" as const,
        footprint: roomRectangle({ x: 0.5, y: 0.2 }, { x: 0.75, y: 0.8 }) },
};
const layout: InteriorRoomLayoutResult = {
    camera: { origin: "manual", start: { x: 0.1, y: 0.5 }, end: { x: 0.75, y: 0.5 } },
    landmarks: {}, space: "", furniturePlan: [cabinet], perspective: { boundaries: [], furniture: [cabinet.symbol] },
};

function context(options: { noDrain?: boolean; noRim?: boolean; broken?: boolean; offset?: number; double?: boolean } = {}) {
    const canvas = { width: 240, height: 200 };
    return { canvas, getImageData(left: number, top: number, w: number, h: number) {
        const data = new Uint8ClampedArray(w * h * 4).fill(255);
        const rows = options.double ? [75, 125] : [100];
        for (let i = 0; i < w * h; i++) {
            const x = i % w + left - 150, y = Math.floor(i / w) + top;
            for (const cy of rows) {
                const r = Math.hypot(x, y - cy);
                const rim = !options.noRim && Math.abs(r - 21) < 1.1 && (!options.broken || x < 6);
                const drain = !options.noDrain && Math.hypot(x - (options.offset ?? 0), y - cy) <= 2;
                if (rim || drain) data.fill(drain ? 175 : 90, 4 * i, 4 * i + 3);
            }
        }
        return { data };
    } } as unknown as CanvasRenderingContext2D;
}

test("recover a round basin with a central drain, once, without changing the cabinet", () => {
    const result = refineBasinTraces(layout, context(), outline);
    expect(layout.furniturePlan).toHaveLength(1);
    expect(result.furniturePlan).toHaveLength(2);
    expect(result.furniturePlan[0]).toBe(cabinet);
    const basin = result.furniturePlan[1];
    expect(basin).toMatchObject({ category: "台盆", count: 1, symbol: { kind: "other", shape: "ellipse" } });
    const [a, , c] = basin.symbol!.footprint;
    expect((a.x + c.x) * 120).toBeCloseTo(150.5);
    expect((a.y + c.y) * 100).toBeCloseTo(100.5);
    expect((c.x - a.x) * 240).toBeCloseTo((c.y - a.y) * 200);
    expect(result.perspective?.furniture).toEqual([cabinet.symbol, basin.symbol]);
    expect(refineBasinTraces(result, context(), outline)).toBe(result);
});

test("ignore circles, broken rims, off-center ink, and competing basins", () => {
    for (const options of [{ noDrain: true }, { noRim: true }, { broken: true }, { offset: 7 }, { double: true }]) {
        expect(refineBasinTraces(layout, context(options), outline)).toBe(layout);
    }
});

test("avoid edited inventories, unrelated cabinets, preexisting basins and clipped rooms", () => {
    for (const changes of [{ edited: true as const }, { category: "地柜" }, { category: "普通柜" }, { count: 2 }]) {
        const source = { ...layout, furniturePlan: [{ ...cabinet, ...changes }] };
        expect(refineBasinTraces(source, context(), outline)).toBe(source);
    }
    const existing = { ...layout, furniturePlan: [cabinet, { category: "洗脸盆", count: 1, relativePosition: "原位" }] };
    expect(refineBasinTraces(existing, context(), outline)).toBe(existing);
    expect(refineBasinTraces(layout, context(), roomRectangle({ x: 0, y: 0 }, { x: 0.65, y: 1 }))).toBe(layout);
});

test("a regular rectangular bathroom with an ordinary cabinet does not infer a basin from room type", () => {
    const ordinaryCabinet = { ...cabinet, category: "普通柜" };
    const straightScreen = {
        category: "淋浴玻璃隔断", count: 1, relativePosition: "靠墙",
        symbol: { kind: "other" as const, shape: "polygon" as const,
            footprint: roomRectangle({ x: 0.2, y: 0.1 }, { x: 0.21, y: 0.72 }) },
    };
    const rectangular = { ...layout, furniturePlan: [ordinaryCabinet, straightScreen],
        structureEdges: [
            { kind: "wall" as const, from: { x: 0.2, y: 0.1 }, to: { x: 0.8, y: 0.1 } },
            { kind: "wall" as const, from: { x: 0.8, y: 0.1 }, to: { x: 0.8, y: 0.9 } },
        ],
        perspective: { boundaries: [], furniture: [ordinaryCabinet.symbol, straightScreen.symbol] },
    };
    const before = JSON.stringify(rectangular);
    expect(refineBasinTraces(rectangular, context(), outline)).toBe(rectangular);
    expect(JSON.stringify(rectangular)).toBe(before);
});

test("two ordinary vanity candidates do not allow a room-type guess to choose one basin", () => {
    const second = { ...cabinet, relativePosition: "左侧",
        symbol: { ...cabinet.symbol, footprint: roomRectangle({ x: 0.1, y: 0.2 }, { x: 0.35, y: 0.8 }) } };
    const rectangular = { ...layout, furniturePlan: [cabinet, second] };
    expect(refineBasinTraces(rectangular, context(), outline)).toBe(rectangular);
});

function bath(variant = "", turn = false, mirror = false) {
    const canvas = { width: 256, height: 256 };
    const pt = (x: number,y: number) => {
        if (mirror) x = 256 - x;
        return turn ? { x: (256-y)/256, y: x/256 } : { x: x/256, y: y/256 };
    };
    const vanity = { ...cabinet, category: variant === "combined" ? "洗手台" : "洗手台面",
        symbol: { ...cabinet.symbol, kind: "other" as const, footprint: roomRectangle(pt(167,65),pt(202,202)) } };
    const basin = { category: "台盆", count: 1, relativePosition: "偏上", designDescription: "白色陶瓷",
        designDescriptionSource: "ai" as const,
        symbol: { kind: "other" as const, shape: "ellipse" as const, footprint: roomRectangle(pt(165,125),pt(195,168)) } };
    const trim = (Math.SQRT2 - 1)*5;
    const screen = { ...cabinet, category: "淋浴玻璃隔断", symbol: { ...cabinet.symbol, kind: "other" as const,
        footprint: [pt(120,20), pt(120,90), pt(150,120), pt(210,120),
            pt(210,115), pt(150+trim,115), pt(125,90-trim), pt(125,20)] } };
    const furniturePlan = [vanity, ...(variant === "combined" ? [] : [basin]), ...(variant === "no screen" ? [] : [screen])];
    const source: InteriorRoomLayoutResult = { ...layout, furniturePlan, structureEdges: [
        { kind: "wall", from: pt(210,20), to: pt(210,232) },
        { kind: variant === "no wall" ? "open" : "wall", from: pt(210,232), to: pt(110,232) },
    ], perspective: { boundaries: [], furniture: furniturePlan.map(i => i.symbol).reverse() } };
    const ctx = { canvas, getImageData(x: number, y: number, w: number, h: number) {
        const data = new Uint8ClampedArray(w*h*4).fill(255);
        for (let col = 130; col <= 210; col++) for (let row = 120; row < 232; row++) {
            const p = pt(col,row), u = p.x*256-x, v = p.y*256-y;
            if (u < 0 || u >= w || v < 0 || v >= h) continue;
            const r = Math.hypot(col-180,row-175);
            if ((col === 150 && (variant !== "broken" || row > 155)) || (variant === "duplicate" && col === 142)
                || Math.abs(r-20) < 1.1 || (variant !== "no drain" && r <= 2)) data.fill(80,(v*w+u)*4,(v*w+u)*4+3);
        }
        return { data };
    } } as unknown as CanvasRenderingContext2D;
    return { source, ctx, pt };
}

test.each([[false,false],[false,true],[true,false],[true,true]])("fit the vanity to both walls, glass and a single verified front (%s,%s)", (turn,mirror) => {
    const { source,ctx,pt } = bath("",turn,mirror);
    const result = refineBasinTraces(source,ctx,outline);
    const [vanity,basin,screen] = result.furniturePlan;
    expect(vanity.symbol).toMatchObject({ kind: "low-cabinet", backEdge: 1,
        footprint: [pt(150,120),pt(210,120),pt(210,232),pt(150,232)] });
    expect(basin.designDescription).toBe("白色陶瓷");
    const [a,,b] = basin.symbol!.footprint, center = pt(180,175);
    expect((a.x+b.x)/2).toBeCloseTo(center.x+0.5/256, 5);
    expect((a.y+b.y)/2).toBeCloseTo(center.y+0.5/256, 5);
    expect(result.perspective!.furniture.map(i => i.footprint)).toEqual([screen,basin,vanity].map(i => i.symbol!.footprint));
    expect(refineBasinTraces(result,ctx,outline)).toEqual(result);
});

test("separate a single long washstand into a cabinet and one drain-confirmed basin", () => {
    const { source,ctx } = bath("combined");
    const result = refineBasinTraces(source,ctx,outline);
    expect(result.furniturePlan.map(i => i.category)).toEqual(["洗手台柜","淋浴玻璃隔断","台盆"]);
    expect(result.perspective!.furniture.map(i => i.kind)).toEqual(["other","low-cabinet","other"]);
    source.furniturePlan[0].symbol!.footprint = roomRectangle({ x: 0.6, y: 0.56 },{ x: 0.8, y: 0.76 });
    expect(refineBasinTraces(source,ctx,outline)).toBe(source);
});

test("do not enlarge a vanity over a nearby doorway or touch a designer item", () => {
    const { source,ctx,pt } = bath();
    const item = source.furniturePlan[1];
    item.reference = { assetId: "saved" };
    expect(refineBasinTraces(source,ctx,outline)).toBe(source);
    item.reference = null;
    item.designDescriptionSource = "manual";
    expect(refineBasinTraces(source,ctx,outline)).toBe(source);
    item.designDescriptionSource = "ai";
    source.structureEdges![1].to = pt(158,232);
    expect(refineBasinTraces(source,ctx,outline)).toBe(source);
});

test.each(["no screen","no wall","broken","duplicate","no drain"])("never move a vanity on incomplete evidence (%s)", variant => {
    const { source,ctx } = bath(variant);
    expect(refineBasinTraces(source,ctx,outline)).toBe(source);
});

test.each(["no wall", "broken", "duplicate"])("do not fall back to an unverified box beside angled glass (%s)", variant => {
    const { source,ctx,pt } = bath(variant);
    const box = { ...cabinet, symbol: { ...cabinet.symbol, footprint: roomRectangle(pt(150,120),pt(210,232)) } };
    const screen = source.furniturePlan[2];
    const independent = { ...source, furniturePlan: [box], perspective: { boundaries: [], furniture: [box.symbol] } };
    // Same rim and centre mark are sufficient for a known independent cabinet.
    expect(refineBasinTraces(independent,ctx,outline).furniturePlan).toHaveLength(2);
    const corner = { ...source, furniturePlan: [box,screen],
        perspective: { boundaries: [], furniture: [box.symbol,screen.symbol!] } };
    expect(refineBasinTraces(corner,ctx,outline)).toBe(corner);
});

test("preserve manual changes to the target pair without locking unrelated furniture", () => {
    const { source,ctx } = bath();
    const other = { category: "马桶", count: 1, relativePosition: "门侧", reference: { assetId: "wc" } };
    source.furniturePlan.push(other);
    const result = refineBasinTraces(source,ctx,outline);
    expect(result.furniturePlan[0].symbol?.kind).toBe("low-cabinet");
    expect(result.furniturePlan[3]).toBe(other);
    for (const target of [0, 1]) {
        const item = source.furniturePlan[target];
        for (const lock of [{ edited: true as const }, { reference: { assetId: "product" } },
            { designDescription: "浅米色", designDescriptionSource: undefined }, { designDescriptionSource: "manual" as const }]) {
            source.furniturePlan[target] = { ...item, ...lock };
            expect(refineBasinTraces(source,ctx,outline)).toBe(source);
        }
        source.furniturePlan[target] = item;
    }
});
