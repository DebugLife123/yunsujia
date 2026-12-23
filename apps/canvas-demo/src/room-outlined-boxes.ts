import type { RoomLayoutEdgeSample, RoomPoint } from "./room-location";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";

// Closed, unrotated outlines can refine a table or a bed after recognition.
// Only sample thin, matched sides with two continuous end strokes. Skip hatching.
export function outlinedBoxes(data: Uint8ClampedArray, width: number, height: number, room: RoomPoint[], span: number) {
    const hints: RoomLayoutEdgeSample[] = [];
    if (span < 110) return hints;
    for (const transpose of [false, true]) {
        const xs = room.map(p => transpose ? p.y : p.x), ys = room.map(p => transpose ? p.x : p.y);
        const lo = Math.ceil(Math.min(...xs)), hi = Math.floor(Math.max(...xs));
        const top = Math.ceil(Math.min(...ys)), bottom = Math.floor(Math.max(...ys));
        const dark = (x: number, y: number) => {
            if (x < lo || x > hi || y < top || y > bottom || x >= (transpose ? height : width) || y >= (transpose ? width : height)) return false;
            const i = 4 * (transpose ? x * width + y : y * width + x);
            return data[i + 3] > 200 && data[i] + data[i + 1] + data[i + 2] < 534 && Math.abs(data[i] - data[i + 2]) < 35;
        };
        const sides: { x: number; start: number; end: number }[] = [];
        const min = Math.max(24, span * 0.11);
        for (let x = lo; x <= hi && sides.length <= 160; x++) {
            let start = top;
            for (let y = top; y <= bottom + 1; y++) {
                if (dark(x, y)) continue;
                if (y - start >= min && y - start <= span * 0.88) {
                    const mid = Math.floor((start + y) / 2);
                    if (!dark(x - 3, mid) && !dark(x + 3, mid)) sides.push({ x, start, end: y - 1 });
                }
                start = y + 1;
            }
        }
        if (sides.length > 160) continue;
        for (const [i, a] of sides.entries()) for (const b of sides.slice(i + 1)) {
            // A wall behind a cabinet often continues past its end panel.
            // In that case the shorter, interior stroke must fit both caps.
            const wallA = a.x <= lo + 2, wallB = b.x >= hi - 2;
            const start = wallA ? b.start : wallB ? a.start : Math.min(a.start, b.start);
            const end = wallA ? b.end : wallB ? a.end : Math.max(a.end, b.end);
            const d = b.x - a.x, size = end - start;
            if (d < min || d > size * 1.1 || d < size * 0.29 || wallA && wallB
                || Math.max(a.start, b.start) > start + size * 0.07 || Math.min(a.end, b.end) < end - size * 0.07) continue;
            const cap = (y: number, step: number) => {
                for (let t = 0; t <= Math.max(3, size * 0.075); t++) {
                    const row = y + t * step;
                    let hits = 0;
                    for (let k = 1; k <= 30; k++) if (dark(Math.round(a.x + k * d / 31), row)) hits++;
                    if (hits >= 28) return row;
                }
            };
            const y0 = cap(start, 1), y1 = cap(end, -1);
            if (y0 === undefined || y1 === undefined || y1 - y0 < min) continue;
            const point = (x: number, y: number) => transpose ? { x: y, y: x } : { x, y };
            const corners = [point(a.x, y0), point(b.x, y1), point(a.x, y1), point(b.x, y0)];
            if (!corners.every(p => pointInPlanPolygon(p, room, 0.5))
                || xs.some((x, index) => x > a.x && x < b.x && ys[index] > y0 && ys[index] < y1)) continue;
            const [from, to] = corners.map(({ x, y }) => ({ x: x / width, y: y / height }));
            const close = (a: RoomPoint, b: RoomPoint) => Math.max(Math.abs(a.x - b.x) * width, Math.abs(a.y - b.y) * height) <= 4;
            if (!hints.some(h => close(from, h.from) && close(to, h.to))) hints.push({ kind: "box", from, to });
            if (hints.length >= 20) return hints;
        }
    }
    return hints;
}
