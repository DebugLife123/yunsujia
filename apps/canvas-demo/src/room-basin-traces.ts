import { fixtureKind } from "./room-fixture-kind";
import { isRoomFurniturePlanLocked } from "./room-fixture-edit-lock";
import type { InteriorRoomLayoutResult } from "./interior-room-layout";
import type { RoomPoint } from "./room-location";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { intersectionArea, ringArea, toPolygon } from "./plan-polygon-overlap";
import { showerPanels } from "./room-shower-traces";

type Item = InteriorRoomLayoutResult["furniturePlan"][number];

// Measure from an outer end of the shower screen, away from the shower.
// u runs from the back wall towards the cabinet front, v along the vanity.
function traceVanity(layout: InteriorRoomLayoutResult, context: CanvasRenderingContext2D, outline: RoomPoint[],
    cabinet: RoomPoint[], basin?: RoomPoint[]) {
    const { width, height } = context.canvas;
    const screens = layout.furniturePlan.filter(item => fixtureKind(item.category) === "screen");
    if (screens.length !== 1 || screens[0].count !== 1 || !screens[0].symbol) return;
    const panels = showerPanels(screens[0].symbol.footprint, context.canvas);
    const walls = layout.structureEdges?.filter(e => e.kind === "wall");
    if (!panels || !walls || walls.length < 2) return;
    const candidates: RoomPoint[][] = [];
    for (const [end, bend, inner] of [[panels[0][0], panels[0][1], panels[0][3]], [panels[2][1], panels[2][0], panels[2][2]]]) {
        const dx = (bend.x - end.x) * width, dy = (bend.y - end.y) * height;
        const span = Math.hypot(dx, dy);
        if (span < 28 || Math.min(Math.abs(dx), Math.abs(dy)) > 0.01) continue;
        const ux = Math.round(dx / span), uy = Math.round(dy / span);
        const vx = Math.sign(end.x - inner.x), vy = Math.sign(end.y - inner.y);
        if (ux * vx + uy * vy !== 0) continue;
        const point = (u: number, v: number) => ({ x: end.x + (u*ux + v*vx)/width, y: end.y + (u*uy + v*vy)/height });
        const local = (p: RoomPoint) => {
            const x = (p.x - end.x) * width, y = (p.y - end.y) * height;
            return { u: x*ux + y*uy, v: x*vx + y*vy };
        };
        const projected = walls.map(e => [local(e.from), local(e.to)]);
        const tolerance = Math.max(1.5, span * 0.04);
        const back = projected.filter(([a,b]) => Math.max(Math.abs(a.u), Math.abs(b.u)) <= tolerance
            && Math.min(a.v,b.v) <= tolerance && Math.max(a.v,b.v) >= span * 1.35);
        if (back.length !== 1) continue;
        const length = Math.max(...back[0].map(p => p.v));
        const side = projected.filter(([a,b]) => Math.max(Math.abs(a.v-length), Math.abs(b.v-length)) <= tolerance
            && Math.min(a.u,b.u) <= tolerance && Math.max(a.u,b.u) >= span * 0.8);
        if (length > span * 3.2 || side.length !== 1) continue;
        const vs = cabinet.map(p => local(p).v);
        const overlap = Math.min(length, Math.max(...vs)) - Math.max(0, Math.min(...vs));
        if (overlap < length * 0.6 || overlap < (Math.max(...vs) - Math.min(...vs)) * 0.5) continue;
        const centered = (points: RoomPoint[]) => {
            const uv = points.map(local);
            const u = uv.reduce((s,p) => s + p.u, 0) / uv.length, v = uv.reduce((s,p) => s + p.v, 0) / uv.length;
            return u > 0 && u < span && v > 0 && v < length;
        };
        if (!centered(cabinet) || (basin && !centered(basin))) continue;

        // Look for one continuous thin stroke joining the screen to the end wall.
        const start = Math.ceil(span * 0.83), last = Math.floor(span * 1.25);
        const a = point(start, 0), b = point(last, length);
        const x = Math.floor(Math.min(a.x,b.x)*width), y = Math.floor(Math.min(a.y,b.y)*height);
        const w = Math.ceil(Math.max(a.x,b.x)*width) - x + 1, h = Math.ceil(Math.max(a.y,b.y)*height) - y + 1;
        if (w*h > 1_000_000) continue;
        const data = context.getImageData(x,y,w,h).data;
        const lines: number[] = [];
        for (let u = start; u <= last; u++) {
            let hits = 0;
            for (let v = 1; v < length; v++) {
                const p = point(u,v);
                const i = ((Math.round(p.y*height) - y)*w + Math.round(p.x*width) - x)*4;
                if (data[i+3] >= 192 && Math.abs(data[i] - data[i+2]) < 32 && data[i]+data[i+1]+data[i+2] < 510) hits++;
            }
            if (hits > length * 0.85) lines.push(u);
        }
        if (!lines.length || lines[lines.length-1] - lines[0] > span * 0.08) continue;
        const depth = (lines[0] + lines[lines.length-1]) / 2;
        if (length < depth*1.5 || Math.max(...side[0].map(p => p.u)) + tolerance < depth) continue;
        const next = [point(depth,0), end, point(0,length), point(depth,length)];
        const rect = toPolygon(next);
        if (intersectionArea(rect, toPolygon(outline)) >= ringArea(rect[0]) * 0.999) candidates.push(next);
    }
    if (candidates.length === 1) return candidates[0];
}

// Work only inside a confirmed vanity. Require a compact drain isolated
// from an almost continuous circular rim by an empty bowl interior.
function traceBasin(footprint: RoomPoint[], context: CanvasRenderingContext2D, outline: RoomPoint[]) {
    const { width, height } = context.canvas;
    const xs = footprint.map(p => p.x * width), ys = footprint.map(p => p.y * height);
    const left = Math.floor(Math.min(...xs)), top = Math.floor(Math.min(...ys));
    const w = Math.ceil(Math.max(...xs)) - left, h = Math.ceil(Math.max(...ys)) - top;
    const size = Math.min(w, h);
    if (size < 32 || w * h > 1_000_000 || left < 0 || top < 0 || left + w > width || top + h > height) return;
    const pixels = context.getImageData(left, top, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) {
        const k = i * 4;
        if (pixels[k + 3] >= 192 && Math.abs(pixels[k] - pixels[k + 2]) < 32
            && pixels[k] + pixels[k + 1] + pixels[k + 2] < 585) mask[i] = 1;
    }
    const ink = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !!mask[y * w + x];
    const outlines: RoomPoint[][] = [];
    const minRadius = Math.ceil(size * 0.22);
    for (let i = 0; i < mask.length; i++) {
        if (mask[i] !== 1) continue;
        // Mark components rather than testing every dark pixel as a drain.
        const queue = [i];
        mask[i] = 2;
        let x0 = w, x1 = 0, y0 = h, y1 = 0;
        for (let j = 0; j < queue.length; j++) {
            const p = queue[j], x = p % w, y = Math.floor(p / w);
            x0 = Math.min(x0, x); x1 = Math.max(x1, x);
            y0 = Math.min(y0, y); y1 = Math.max(y1, y);
            for (const n of [p - w, p + w, x ? p - 1 : -1, x + 1 < w ? p + 1 : -1]) {
                if (mask[n] === 1) { mask[n] = 2; queue.push(n); }
            }
        }
        const dw = x1 - x0 + 1, dh = y1 - y0 + 1;
        if (Math.min(dw, dh) < 2 || Math.max(dw, dh) > size * 0.14 || Math.max(dw, dh) > Math.min(dw, dh) * 1.6
            || queue.length < dw * dh * 0.38) continue;
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        const limit = Math.min(size * 0.47, cx, cy, w - 1 - cx, h - 1 - cy);
        if (limit < minRadius) continue;
        const radii: number[] = [];
        for (let ray = 0; ray < 48; ray++) {
            const angle = Math.PI * ray / 24, u = Math.cos(angle), v = Math.sin(angle);
            for (let r = Math.max(dw, dh); r <= limit; r++) {
                if (!ink(Math.round(cx + r * u), Math.round(cy + r * v))) continue;
                radii.push(r);
                break;
            }
        }
        if (radii.length < 46) continue;
        radii.sort((a,b) => a - b);
        const radius = radii[Math.floor(radii.length / 2)];
        if (radius < minRadius || radii.filter(r => Math.abs(r - radius) <= Math.max(1.5, radius * 0.11)).length < 42) continue;
        const bowl = [[-1,-1], [1,-1], [1,1], [-1,1]].map(([x,y]) => ({
            x: (left + cx + 0.5 + x * radius) / width,
            y: (top + cy + 0.5 + y * radius) / height,
        }));
        if (bowl.every(p => pointInPlanPolygon(p, footprint, 0) && pointInPlanPolygon(p, outline, 0))) outlines.push(bowl);
    }
    if (outlines.length === 1) return outlines[0];
}

export function refineBasinTraces(layout: InteriorRoomLayoutResult, context: CanvasRenderingContext2D,
    outline: RoomPoint[]): InteriorRoomLayoutResult {
    const items = layout.furniturePlan;
    if (outline.length < 3 || items.some(i => fixtureKind(i.category) === "sink")) return layout;
    const cabinets = items.filter(i => fixtureKind(i.category) === "vanity" || /^(洗手台|洗漱台)$/.test(i.category.trim()));
    const cabinet = cabinets[0], symbol = cabinet?.symbol;
    const basins = items.filter(i => i !== cabinet && fixtureKind(i.category) === "basin");
    const existing = basins[0];
    if (cabinets.length !== 1 || cabinet.count !== 1 || symbol?.shape !== "polygon" || symbol.footprint.length !== 4
        || basins.length > 1 || (existing && (existing.count !== 1 || !existing.symbol))) return layout;
    if (isRoomFurniturePlanLocked(cabinet) || (existing && isRoomFurniturePlanLocked(existing))) return layout;
    if (fixtureKind(cabinet.category) === "basin") {
        // 单独的「洗手台」可能只标出了盆口。只有长条形的台面才可拆分。
        const xs = symbol.footprint.map(p => p.x), ys = symbol.footprint.map(p => p.y);
        const w = (Math.max(...xs)-Math.min(...xs))*context.canvas.width;
        const h = (Math.max(...ys)-Math.min(...ys))*context.canvas.height;
        if (Math.max(w,h) < Math.min(w,h)*1.5) return layout;
    }
    const fitted = traceVanity(layout, context, outline, symbol.footprint, existing?.symbol?.footprint);
    // An independent, already identified cabinet can supply its own boundary.
    // A failed corner fit must not reuse the uncertain box beside angled glass.
    if (!fitted && (existing || symbol.kind !== "low-cabinet" || fixtureKind(cabinet.category) !== "vanity"
        || items.some(i => fixtureKind(i.category) === "screen" && i.symbol && showerPanels(i.symbol.footprint, context.canvas)))) return layout;
    const footprint = traceBasin(fitted ?? symbol.footprint, context, outline);
    if (!footprint) return layout;
    const category = /^(洗手台|洗漱台)面?$/.test(cabinet.category.trim()) ? "洗手台柜" : cabinet.category;
    const vanity: Item = !fitted ? cabinet : { ...cabinet, category, appearance: "长方形",
        relativePosition: "靠墙，位于淋浴隔断与侧墙之间", symbol: { ...symbol, kind: "low-cabinet", footprint: fitted, backEdge: 1 } };
    const bowl: Item = { ...existing, category: existing?.category ?? "台盆", count: 1, relativePosition: "位于洗手台柜台面",
        appearance: "近圆形", symbol: { kind: "other", shape: "ellipse", footprint } };
    const furniturePlan = items.map(i => i === cabinet ? vanity : i === existing ? bowl : i);
    if (!existing) furniturePlan.push(bowl);
    const perspective = layout.perspective;
    if (!perspective) return { ...layout, furniturePlan };
    const furniture = [...perspective.furniture];
    const replace = (old: Item, next: Item) => {
        const matches = furniture.filter(f => f.kind === old.symbol?.kind && JSON.stringify(f.footprint) === JSON.stringify(old.symbol.footprint)
            && (!("visibleName" in f) || f.visibleName === old.category));
        if (matches.length !== 1) return;
        const updated = { ...matches[0], ...next.symbol, visibleName: next.category, backEdge: next.symbol?.backEdge };
        furniture[furniture.indexOf(matches[0])] = updated;
    };
    if (fitted) replace(cabinet, vanity);
    if (existing) replace(existing, bowl);
    else furniture.push(bowl.symbol!);
    return { ...layout, furniturePlan, perspective: { ...perspective, furniture } };
}
