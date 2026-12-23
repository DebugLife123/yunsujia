import { fixtureKind } from "../src/room-fixture-kind";
import { roomLocationBounds, roomRectangle, type RoomPoint } from "../src/room-location";
import type { normalizeRoomGeometry } from "../src/room-perspective";
import { intersectionArea, ringArea, toPolygon } from "../src/plan-polygon-overlap";

type Entry = NonNullable<ReturnType<typeof normalizeRoomGeometry>>["furniture"][number];

// Use the actual axes of an orthogonal box, including an ellipse's outer
// rectangle. Do not replace angled or irregular evidence with a larger box.
function box(item: Entry) {
    if (item.footprint.length !== 4) return;
    const bounds = roomLocationBounds({ points: item.footprint });
    const { left, right, top, bottom } = bounds;
    const tolerance = Math.min(right - left, bottom - top) * 0.04;
    const corners = roomRectangle({ x: left, y: top }, { x: right, y: bottom });
    if (corners.every(c => item.footprint.some(p => Math.abs(p.x - c.x) <= tolerance && Math.abs(p.y - c.y) <= tolerance))) return bounds;
}

// Only a named WC tank aligned to exactly one short end can establish the
// appliance's back edge. Preserve the WC's description, index order and style.
export function mergeAdjacentWcTanks(items: Entry[], aspect: number, outline: RoomPoint[]): Entry[] {
    const tanks = items.filter(item => /^(?:马桶|坐便器|座便器)水箱$/.test(item.visibleName ?? "") && item.shape === "polygon");
    if (!tanks.length) return items;
    const pairs: { wc: Entry; tank: Entry; footprint: RoomPoint[]; backEdge: number }[] = [];
    const room = toPolygon(outline);
    for (const wc of items) {
        if (fixtureKind(wc.visibleName ?? "") !== "wc") continue;
        const bowl = box(wc);
        if (!bowl) continue;
        const width = (bowl.right - bowl.left) * aspect, height = bowl.bottom - bowl.top;
        const horizontal = width > height;
        const span = Math.min(width, height), depth = Math.max(width, height);
        if (depth < span * 1.12 || depth > span * 2.35) continue;
        for (const tank of tanks) {
            const t = box(tank);
            if (!t) continue;
            const w = (t.right - t.left) * aspect, h = t.bottom - t.top;
            const across = horizontal ? h : w, thickness = horizontal ? w : h;
            const offset = horizontal ? t.top + t.bottom - bowl.top - bowl.bottom
                : (t.left + t.right - bowl.left - bowl.right) * aspect;
            if (across < span * 0.72 || across > span * 1.3 || thickness < span * 0.12
                || thickness > span * 0.6 || Math.abs(offset) > span * 0.32) continue;
            const gaps = [bowl.top - t.bottom, (t.left - bowl.right) * aspect,
                t.top - bowl.bottom, (bowl.left - t.right) * aspect];
            const backEdge = gaps.findIndex((gap, i) => (i % 2 === 1) === horizontal && gap >= -span * 0.1 && gap <= span * 0.12);
            if (backEdge < 0) continue;
            const footprint = roomRectangle({ x: Math.min(bowl.left, t.left), y: Math.min(bowl.top, t.top) },
                { x: Math.max(bowl.right, t.right), y: Math.max(bowl.bottom, t.bottom) });
            const shape = toPolygon(footprint);
            if (intersectionArea(shape, room) < ringArea(shape[0]) * 0.98) continue;
            pairs.push({ wc, tank, footprint, backEdge });
        }
    }
    const replacements = new Map<Entry, Entry>();
    const used = new Set<Entry>();
    for (const pair of pairs) {
        const { wc, tank, footprint, backEdge } = pair;
        if (pairs.some(p => p !== pair && (p.wc === wc || p.tank === tank))) continue;
        if (wc.backEdge !== undefined) {
            const a = wc.footprint[wc.backEdge], b = wc.footprint[(wc.backEdge + 1) % 4];
            const bowl = box(wc)!;
            const distances = [(a.y + b.y) / 2 - bowl.top, bowl.right - (a.x + b.x) / 2,
                bowl.bottom - (a.y + b.y) / 2, (a.x + b.x) / 2 - bowl.left];
            if (distances[backEdge] > (backEdge % 2 ? bowl.right - bowl.left : bowl.bottom - bowl.top) * 0.08) continue;
        }
        replacements.set(wc, { ...wc, shape: "polygon", footprint, backEdge });
        used.add(tank);
    }
    return items.filter(item => !used.has(item)).map(item => replacements.get(item) ?? item);
}
