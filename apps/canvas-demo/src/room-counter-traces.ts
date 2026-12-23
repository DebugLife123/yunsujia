import polygonClipping from "polygon-clipping";
import type { InteriorRoomLayoutResult } from "./interior-room-layout";
import type { RoomLayoutEdgeSample, RoomPoint } from "./room-location";
import { fixtureKind } from "./room-fixture-kind";
import { intersectionArea, ringArea, toPolygon } from "./plan-polygon-overlap";
import { isRoomFurniturePlanLocked } from "./room-fixture-edit-lock";

type Box = { x: number; y: number; w: number; h: number };
const area = (b: Box) => b.w * b.h;
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
const corners = ({ x, y, w, h }: Box) => [{ x, y }, { x: x+w, y }, { x: x+w, y: y+h }, { x, y: y+h }];

// Look for the *inside* edge of a kitchen run. The appliance outlines give
// a search band only. Every accepted side needs a continuous thin ink line
// from the preceding corner to the next, including the unoccupied return.
function cabinetOpening(ctx: CanvasRenderingContext2D, room: Box, inserts: Box[]) {
    const { width, height } = ctx.canvas;
    const depths = inserts.map(b => Math.min(b.w, b.h));
    const size = (depths[0] + depths[1]) / 2;
    if (size < 15 || Math.max(...depths) > Math.min(...depths) * 1.3 || Math.min(room.w, room.h) < size * 3) return;
    const data = ctx.getImageData(0, 0, width, height).data;
    const dark = (x: number, y: number) => {
        const i = (Math.round(y) * width + Math.round(x)) * 4;
        return data[i+3] > 192 && data[i] + data[i+1] + data[i+2] < 552 && Math.abs(data[i] - data[i+2]) < 32;
    };
    const sides = [room.x, room.y, room.x + room.w, room.y + room.h];
    const candidates = sides.map((start, i) => {
        const vertical = i % 2 === 0, span = vertical ? room.h : room.w;
        const ink = (v: number, u: number) => vertical ? dark(v, u) : dark(u, v);
        const from = vertical ? room.y : room.x, step = i < 2 ? 1 : -1;
        const lines: number[] = [];
        for (let d = Math.ceil(size * 1.04); d <= size * 1.62; d++) {
            const v = Math.round(start + step * d);
            // An appliance rim can itself look like a long cabinet face.
            if (inserts.some(b => vertical ? v >= b.x - 1 && v <= b.x + b.w + 1
                && b.h > b.w : v >= b.y - 1 && v <= b.y + b.h + 1 && b.w > b.h)) continue;
            let run = 0, longest = 0;
            for (let u = Math.ceil(from); u < from + span; u++) {
                run = ink(v, u) ? run + 1 : 0;
                longest = Math.max(longest, run);
            }
            if (longest > Math.max(size, span * 0.37)) lines.push(v);
        }
        if (!lines.length || Math.abs(lines[0] - lines.at(-1)!) > Math.max(4, size * 0.08)) return;
        return lines[Math.floor(lines.length / 2)];
    });
    const indices = candidates.flatMap((v, i) => v === undefined ? [] : [i]);
    if (indices.length < 2 || indices.length > 3 || indices.length === 2 && indices[1] - indices[0] === 2) return;
    const offsets = indices.map(i => Math.abs(candidates[i]! - sides[i]));
    if (Math.max(...offsets) > Math.min(...offsets) * 1.16) return;
    const [x,y,r,b] = sides.map((s,i) => candidates[i] ?? s);
    if (r - x < size || b - y < size) return;
    for (const i of indices) {
        const v = candidates[i]!;
        let ink = 0;
        for (let n = 0; n < 100; n++) {
            const t = (n + 0.5) / 100;
            if (i % 2 ? dark(x + (r-x) * t, v) : dark(v, y + (b-y) * t)) ink++;
        }
        if (ink < 93) return;
    }
    const opening = { x, y, w: r-x, h: b-y };
    if (inserts.some(box => overlap(box, opening) > area(box) * 0.02)) return;
    return opening;
}

// Operate only on a fresh AI result with one cabinet and two independently
// detected inserts on perpendicular runs. Never join separate inventory rows.
export function refineCornerCounter(layout: InteriorRoomLayoutResult, context: CanvasRenderingContext2D,
    outline: RoomPoint[], hints: RoomLayoutEdgeSample[]) {
    const items = layout.furniturePlan;
    const bases = items.filter(i => fixtureKind(i.category) === "counter" || /^(橱柜|地柜|矮柜)$/.test(i.category.trim()));
    if (bases.length !== 1 || !hints.length || isRoomFurniturePlanLocked(bases[0])) return layout;
    const base = bases[0], cabinet = base.symbol;
    if (!cabinet || !["low-cabinet","other"].includes(cabinet.kind) || base.count !== 1 || cabinet.shape !== "polygon") return layout;
    const { width, height } = context.canvas;
    const bounds = (p: RoomPoint[]) => {
        const xs = p.map(v => v.x * width), ys = p.map(v => v.y * height);
        const x = Math.min(...xs), y = Math.min(...ys);
        return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    };
    const room = bounds(outline);
    const normalize = (p: RoomPoint) => ({ x: p.x / width, y: p.y / height });
    if (outline.length > 20 || outline.some((a,i) => {
        const b = outline[(i+1) % outline.length];
        return Math.min(Math.abs(a.x-b.x) * width, Math.abs(a.y-b.y) * height) > 0.5;
    })) return layout;
    const boxes = hints.filter(h => h.kind === "box").map(h => bounds([h.from,h.to]));
    const rounds = hints.filter(h => h.kind === "round").map(h => bounds([h.from,h.to]));
    const findInsert = (kind: "sink" | "hob") => {
        const matches = items.filter(i => fixtureKind(i.category) === kind);
        if (matches.length !== 1) return;
        const item = matches[0], s = item.symbol;
        if (isRoomFurniturePlanLocked(item) || !s || s.footprint.length !== 4 || s.shape !== "polygon" || item.count !== 1) return;
        const old = bounds(s.footprint);
        const found = boxes.filter(b => {
            const same = overlap(old,b);
            if (same < Math.min(area(old), area(b)) * 0.78 || same < Math.max(area(old), area(b)) * 0.36) return false;
            const rings = rounds.filter(r => overlap(b,r) > area(r) * 0.95);
            return kind === "sink" || rings.length === 2 && overlap(rings[0],rings[1]) === 0;
        }).sort((a,b) => area(b) - area(a));
        const box = found[0];
        if (!box || found.some(b => overlap(box,b) < area(b) * 0.97)) return;
        // Retain the original corner order and any explicit back edge.
        const footprint = s.footprint.map(p => normalize({
            x: box.x + (p.x * width < old.x + old.w/2 ? 0 : box.w),
            y: box.y + (p.y * height < old.y + old.h/2 ? 0 : box.h),
        }));
        if (new Set(footprint.map(p => p.x + "," + p.y)).size !== 4 || s.footprint.some(p =>
            Math.min(Math.abs(p.x*width-old.x), Math.abs(p.x*width-old.x-old.w)) > 2 ||
            Math.min(Math.abs(p.y*height-old.y), Math.abs(p.y*height-old.y-old.h)) > 2)) return;
        return { item, box, footprint };
    };
    const sink = findInsert("sink"), hob = findInsert("hob");
    if (!sink || !hob || (sink.box.w > sink.box.h) === (hob.box.w > hob.box.h) || overlap(sink.box,hob.box)) return layout;
    const inserts = [sink,hob];
    const original = toPolygon(cabinet.footprint);
    const coversInsert = inserts.some(i => intersectionArea(original,toPolygon(i.footprint)) > ringArea(toPolygon(i.footprint)[0]) * 0.55);
    const opening = cabinetOpening(context, room, inserts.map(i => i.box));
    if (!opening) return layout;
    const floor = toPolygon(corners(opening).map(normalize));
    const outer = toPolygon(outline);
    if (intersectionArea(outer, floor) < ringArea(floor[0]) * 0.99) return layout;
    // Extend only through the free ends to avoid a sliver from pixel rounding.
    const through = corners(opening).map(p => normalize({
        x: p.x <= room.x + 0.01 ? p.x - 1 : p.x >= room.x + room.w - 0.01 ? p.x + 1 : p.x,
        y: p.y <= room.y + 0.01 ? p.y - 1 : p.y >= room.y + room.h - 0.01 ? p.y + 1 : p.y,
    }));
    const cut = polygonClipping.difference(outer, toPolygon(through));
    if (cut.length !== 1 || cut[0].length !== 1 || cut[0][0].length > 33) return layout;
    const footprint = cut[0][0].slice(0,-1).map(([x,y]) => ({ x,y }));
    // A cabinet identified on the empty return is accepted only if its
    // existing footprint is wholly on the measured continuous run.
    if (!coversInsert && (intersectionArea(cut[0],original) < ringArea(original[0]) * 0.98
        || boxes.filter(b => overlap(b,bounds(cabinet.footprint)) > area(b) * 0.9).length < 2)) return layout;
    if (inserts.some(i => intersectionArea(cut[0],toPolygon(i.footprint)) < ringArea(toPolygon(i.footprint)[0]) * 0.98)) return layout;
    // A small pair of overlapping rectangles drawn entirely on this counter
    // can be mistaken for a dining table or a duplicate work surface. Keep
    // adjacent, non-overlapping cabinets and preserve any seating group.
    const unseated = !items.some(i => /椅|凳/.test(i.category) || i.symbol?.kind === "chair");
    const suppressed = items.filter(i => {
        if (!unseated || i === base || isRoomFurniturePlanLocked(i) || i.count !== 1 || !i.symbol) return false;
        const duplicate = i.symbol.kind === "low-cabinet" && /橱柜|操作台/.test(i.category);
        if (!duplicate && !(i.symbol.kind === "table" && i.category === "餐桌")) return false;
        const table = bounds(i.symbol.footprint);
        if (area(table) > area(hob.box) * 1.6 || intersectionArea(cut[0],toPolygon(i.symbol.footprint)) <
            ringArea(toPolygon(i.symbol.footprint)[0]) * (duplicate ? 0.85 : 0.65)) return false;
        const onTop = boxes.filter(b => area(b) < area(hob.box) * 0.8 && overlap(table,b) > area(b)*0.4
            && intersectionArea(cut[0],toPolygon(corners(b).map(normalize))) >= area(b) / width / height * 0.98);
        return onTop.length === 2 && overlap(onTop[0],onTop[1]) > 0 && overlap(onTop[0],onTop[1]) < Math.min(...onTop.map(area)) * 0.75;
    });
    const updates = [{ item:base, footprint }, ...inserts];
    const match = (s: typeof cabinet, i: typeof base) => s.kind === i.symbol?.kind && JSON.stringify(s.footprint) === JSON.stringify(i.symbol.footprint);
    const corrected = (s: typeof cabinet, p: RoomPoint[], counter: boolean) => ({ ...s, footprint:p,
        ...(counter ? { kind: "low-cabinet" as const, backEdge:undefined } : {}) });
    const furniturePlan = items.filter(i => !suppressed.includes(i)).map(item => {
        const update = updates.find(u => u.item === item);
        if (!update) return item;
        const center = bounds(update.footprint);
        const position = center.w > center.h ? (center.y + center.h/2 < room.y + room.h/2 ? "上" : "下")
            : center.x + center.w/2 < room.x + room.w/2 ? "左" : "右";
        return { ...item, appearance: undefined, relativePosition: item === base ? "沿图示墙面连续转角布置" : "嵌在图纸" + position + "侧台面",
            ...(item === base ? { orientation: undefined, category: item.category === "矮柜" ? "厨房地柜" : item.category } : {}),
            symbol: corrected(item.symbol!, update.footprint, item === base) };
    });
    const perspective = layout.perspective;
    return { ...layout, furniturePlan, ...(perspective ? { perspective: { ...perspective,
        furniture: perspective.furniture.filter(s => !suppressed.some(i => match(s,i))).map(s => {
            const u = updates.find(u => match(s,u.item));
            return u ? corrected(s,u.footprint,u.item === base) : s;
        }),
    } } : {}) };
}
