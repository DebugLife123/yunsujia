import type { InteriorRoomLayoutResult } from "./interior-room-layout";
import type { RoomPoint } from "./room-location";
import type { RoomFrame } from "./room-camera-frame";
import { fixtureKind } from "./room-fixture-kind";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { intersectionArea, ringArea, toPolygon } from "./plan-polygon-overlap";
import { isRoomFurniturePlanLocked } from "./room-fixture-edit-lock";

// A single thin strip is stored as one furniture row. The first four points
// follow the outside rail. The inside rail returns in the opposite direction.
// Reject ordinary eight-sided shower zones and arbitrary concave polygons.
export function showerPanels(footprint: RoomPoint[], image: RoomFrame): RoomPoint[][] | undefined {
    if (footprint.length !== 8) return;
    const vector = (a: RoomPoint, b: RoomPoint) => {
        const x = (b.x - a.x) * image.width, y = (b.y - a.y) * image.height;
        return { x, y, length: Math.hypot(x, y) };
    };
    const panels = [0, 1, 2].map(i => [footprint[i], footprint[i+1], footprint[6-i], footprint[7-i]]);
    const thickness = vector(footprint[0], footprint[7]).length;
    if (!thickness) return;
    let turn = 0;
    for (let i = 0; i < panels.length; i++) {
        const [a,b,c,d] = panels[i], outer = vector(a,b), inner = vector(d,c);
        if (Math.min(outer.length, inner.length) < thickness * 3
            || outer.x * inner.x + outer.y * inner.y < 0.995 * outer.length * inner.length) return;
        for (const offset of [vector(a,d), vector(b,c)]) {
            const depth = (outer.x * offset.y - outer.y * offset.x) / outer.length;
            if (Math.abs(Math.abs(depth) - thickness) > thickness * 0.1 || offset.length > thickness * 1.2) return;
            if (!turn) turn = Math.sign(depth);
            if (Math.sign(depth) !== turn) return;
        }
        if (i > 0) {
            const prev = vector(panels[i-1][0], a);
            const dot = (prev.x * outer.x + prev.y * outer.y) / (prev.length * outer.length);
            if (Math.abs(dot - Math.SQRT1_2) > 0.08 || (prev.x * outer.y - prev.y * outer.x) * turn <= 0) return;
        }
    }
    return panels;
}

// Work from the model's nearest room corner inward. Each return must show two
// dark strokes separated by a lighter channel. A third pair of the same gauge
// must join them diagonally, with no straight continuation through the bevel.
function traceCorner(context: CanvasRenderingContext2D, outline: RoomPoint[], points: RoomPoint[], screen: boolean) {
    const { width, height } = context.canvas;
    const axis = (key: "x" | "y", size: number) => {
        const room = outline.map(p => p[key] * size), part = points.map(p => p[key] * size);
        const first = Math.min(...room), last = Math.max(...room);
        const start = Math.min(...part), end = Math.max(...part);
        const reverse = last - end < start - first;
        return { edge: reverse ? last : first, sign: reverse ? -1 : 1, span: last - first,
            gap: reverse ? last - end : start - first, reach: reverse ? last - start : end - first, size: end - start };
    };
    const x = axis("x", width), y = axis("y", height);
    const stripX = x.size < y.size * 0.16, stripY = y.size < x.size * 0.16;
    if ((stripX || stripY) && !screen) return;
    // A previously traced bent strip or skewed sliver isn't a shower floor.
    if (ringArea(toPolygon(points)[0]) * width * height < x.size * y.size * 0.65) return;
    const scale = Math.max(x.reach, y.reach);
    if (scale < 42 || [x,y].some(a => a.gap < -scale * 0.08 || a.reach > a.span * 0.92)
        || x.gap > scale * (stripY ? 0.55 : stripX ? 0.28 : 0.18)
        || y.gap > scale * (stripX ? 0.55 : stripY ? 0.28 : 0.18)) return;
    const pixel = (u: number, v: number) => ({ x: x.edge + x.sign * u, y: y.edge + y.sign * v });
    const point = (u: number, v: number) => {
        const p = pixel(u,v);
        return { x: p.x / width, y: p.y / height };
    };
    if (!pointInPlanPolygon(point(0,0), outline, 0.001)) return;
    const data = context.getImageData(0, 0, width, height).data;
    const gray = (u: number, v: number) => {
        const p = pixel(u,v), col = Math.round(p.x), row = Math.round(p.y);
        if (col < 0 || row < 0 || col >= width || row >= height) return 255;
        const i = (row * width + col) * 4;
        if (data[i+3] < 190 || Math.abs(data[i] - data[i+2]) > 32) return 255;
        return (data[i] + data[i+1] + data[i+2]) / 3;
    };
    const contrast = (u: number, v: number, dx: number, dy: number, flanks = true) => {
        const dark = Math.max(gray(u-dx,v-dy), gray(u+dx,v+dy));
        if (dark > 158) return 0;
        const light = flanks ? Math.min(gray(u-dx*2.4,v-dy*2.4), gray(u+dx*2.4,v+dy*2.4)) : 255;
        const diff = Math.min(gray(u,v), light) - dark;
        return diff >= 24 ? diff : 0;
    };
    const findRail = (vertical: boolean, partial: boolean) => {
        const a = vertical ? x : y;
        const low = partial ? scale * 0.48 : a.reach * 0.82;
        const high = Math.min(a.span * 0.94, partial ? scale * 1.42 : a.reach * 1.18);
        const candidates: { at: number; gap: number; score: number }[] = [];
        for (let i = Math.floor(low); i <= high; i++) {
            for (let gap = 3; gap <= Math.min(18, scale * 0.1); gap++) {
                let score = 0, hits = 0;
                const at = i + gap / 2;
                for (let n = 0; n < 14; n++) {
                    const t = (0.08 + n * 0.014) * scale;
                    const strength = vertical ? contrast(at,t,gap/2,0) : contrast(t,at,0,gap/2);
                    if (strength) { score += strength; hits++; }
                }
                if (hits >= 11) candidates.push({ at, gap, score });
            }
        }
        const [best, ...others] = candidates.sort((a,b) => b.score - a.score);
        if (!best || others.some(c => Math.abs(c.at - best.at) > best.gap && c.score > best.score * 0.6)) return;
        return best;
    };
    const upright = findRail(true, stripX), across = findRail(false, stripY);
    if (!upright || !across || Math.abs(upright.gap - across.gap) > Math.max(1, upright.gap * 0.2)) return;
    const w = upright.at, h = across.at, half = (upright.gap + across.gap) / 4;
    const short = Math.min(w,h);
    if (short < Math.max(w,h) * 0.5) return;
    const cuts: { cut: number; score: number }[] = [];
    for (let cut = Math.ceil(short * 0.2); cut <= short * 0.68; cut++) {
        let hits = 0, score = 0, vertical = 0, horizontal = 0, beyond = 0;
        const diagonal = half * Math.SQRT1_2;
        for (let n = 0; n < 32; n++) {
            const t = 0.07 + n * 0.0275;
            if (contrast(w, (h-cut)*t, half, 0)) vertical++;
            if (contrast((w-cut)*t, h, 0, half)) horizontal++;
            if (contrast(w, h-cut*t, half, 0) || contrast(w-cut*t, h, 0, half)) beyond++;
            const strength = contrast(w-cut*t, h-cut*(1-t), diagonal, diagonal, false);
            if (strength) { hits++; score += strength; }
        }
        if (hits >= 17 && vertical >= 24 && horizontal >= 24 && beyond <= 8) cuts.push({ cut, score });
    }
    const [best, ...rest] = cuts.sort((a,b) => b.score - a.score);
    if (!best || rest.some(c => Math.abs(c.cut-best.cut) > 2 * half && c.score > best.score * 0.6)) return;
    const rail = (offset: number) => {
        const miter = (Math.SQRT2 - 1) * offset;
        return [point(w+offset, 0), point(w+offset, h-best.cut+miter),
            point(w-best.cut+miter, h+offset), point(0, h+offset)];
    };
    const footprint = [...rail(half), ...rail(-half).reverse()];
    if (!showerPanels(footprint, context.canvas) || footprint.some(p => p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1
        || !pointInPlanPolygon(p, outline, 0.001))) return;
    const strip = toPolygon(footprint);
    if (intersectionArea(strip, toPolygon(outline)) < ringArea(strip[0]) * 0.999) return;
    return footprint;
}

// A cabinet against a glass return can be overdrawn by a few pixels.
// Only trim a single shallow overlap parallel to the cabinet end.
function clearVanityEnd(layout: InteriorRoomLayoutResult, glass: RoomPoint[], image: RoomFrame) {
    const cabinets = layout.furniturePlan.filter(i => fixtureKind(i.category) === "vanity" && !isRoomFurniturePlanLocked(i));
    const symbol = cabinets[0]?.symbol;
    if (cabinets.length !== 1 || !symbol || symbol.shape !== "polygon" || symbol.footprint.length !== 4) return layout;
    const p = symbol.footprint;
    const strip = toPolygon(glass), old = toPolygon(p);
    if (!intersectionArea(strip,old)) return layout;
    const fitted = p.flatMap((a,i) => {
        const b = p[(i+1)%4], d = p[(i+3)%4];
        const horizontal = a.y === b.y && a.x === d.x;
        if (!horizontal && !(a.x === b.x && a.y === d.y)) return [];
        const u = (v: RoomPoint) => horizontal ? v.x * image.width : v.y * image.height;
        const v = (q: RoomPoint) => horizontal ? q.y * image.height : q.x * image.width;
        const span = Math.abs(u(a)-u(b)), depth = v(d)-v(a);
        if (!span || span > Math.abs(depth)) return [];
        return [0,2].flatMap(j => {
            const q = glass[j], r = glass[j+1];
            if (Math.abs(v(q)-v(r)) > 0.1) return [];
            const overlap = Math.min(Math.max(u(a),u(b)),Math.max(u(q),u(r))) - Math.max(Math.min(u(a),u(b)),Math.min(u(q),u(r)));
            const fraction = (v(q)-v(a))/depth;
            if (overlap < span * 0.8 || fraction <= 0 || fraction > 0.09) return [];
            const next = p.map((point,k) => k !== i && k !== (i+1)%4 ? point
                : horizontal ? { x:point.x, y:q.y } : { x:q.x, y:point.y });
            return intersectionArea(strip,toPolygon(next)) < 1e-10 ? [next] : [];
        });
    });
    if (fitted.length !== 1) return layout;
    const footprint = fitted[0], perspective = layout.perspective;
    const furniturePlan = layout.furniturePlan.map(i => i !== cabinets[0] ? i : { ...i, symbol: { ...symbol, footprint } });
    return { ...layout, furniturePlan, ...(perspective ? { perspective: { ...perspective,
        furniture: perspective.furniture.map(f => f.kind === symbol.kind && JSON.stringify(f.footprint) === JSON.stringify(p)
            ? { ...f, footprint } : f),
    } } : {}) };
}

export function refineShowerTraces(layout: InteriorRoomLayoutResult, context: CanvasRenderingContext2D,
    outline: RoomPoint[]): InteriorRoomLayoutResult {
    const items = layout.furniturePlan;
    const candidates = items.filter(i => fixtureKind(i.category) === "screen" || /^(淋浴区|淋浴房)$/.test(i.category.trim()));
    if (candidates.length !== 1 || outline.length < 3 || isRoomFurniturePlanLocked(candidates[0])) return layout;
    const [item] = candidates, symbol = item.symbol;
    // The model may outline the rectangular zone, its already chamfered
    // five-sided floor, or a single narrow pane. Never re-trace a bent strip.
    if (item.count !== 1 || symbol?.shape !== "polygon") return layout;
    const screen = fixtureKind(item.category) === "screen";
    let search = symbol.footprint;
    if (![4,5].includes(search.length)) {
        // An unusable model strip may run through the exterior wall. Limit
        // the search to its in-room box. Only the three paired strokes below
        // can replace it. Keep valid and already bent strips untouched.
        if (!screen || search.length < 6 || search.length > 12 || showerPanels(search, context.canvas)
            || search.every(p => pointInPlanPolygon(p, outline, 0.001))) return layout;
        const limits = (key: "x"|"y") => {
            const room = outline.map(p => p[key]), shape = search.map(p => p[key]);
            return [Math.max(Math.min(...room), Math.min(...shape)), Math.min(Math.max(...room), Math.max(...shape))];
        };
        const [x,r] = limits("x"), [y,b] = limits("y");
        if (x>=r || y>=b || intersectionArea(toPolygon(search),toPolygon(outline)) < ringArea(toPolygon(search)[0]) * 0.75) return layout;
        search = [{x,y},{x:r,y},{x:r,y:b},{x,y:b}];
    }
    const footprint = traceCorner(context, outline, search, screen);
    if (!footprint) return layout;
    const category = "淋浴玻璃隔断", old = JSON.stringify(symbol.footprint);
    const designDescription = item.designDescriptionSource === "ai"
        ? item.designDescription?.split(/[，。；]/).filter(s => s && !/直角|弧形|半圆/.test(s)).join("，") || undefined
        : item.designDescription;
    const furniturePlan = items.map(i => i !== item ? i : { ...item, category, designDescription, symbol: { ...symbol, footprint },
        appearance: "三段相连的斜角玻璃隔断", relativePosition: "沿淋浴区的折线边缘布置" });
    const perspective = layout.perspective;
    const matches = perspective?.furniture.filter(f => f.kind === symbol.kind && JSON.stringify(f.footprint) === old
        && (!("visibleName" in f) || f.visibleName === item.category));
    return clearVanityEnd({ ...layout, furniturePlan, ...(perspective ? { perspective: { ...perspective,
        furniture: perspective.furniture.map(f => matches?.length === 1 && matches[0] === f ? { ...f, footprint, visibleName: category } : f),
    } } : {}) }, footprint, context.canvas);
}
