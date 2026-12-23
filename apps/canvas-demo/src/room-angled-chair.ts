import { pointInPlanPolygon, segmentIntersection } from "./floor-plan-editor/layout";
import type { RoomPoint } from "./room-location";

// Only isolated, angled frames with two matching inner arm lines and one
// transverse back seam are candidates. The caller must match a detected chair.
export function angledChairSamples(data: Uint8ClampedArray, width: number, height: number, pixels: RoomPoint[], span: number) {
    const result: { footprint: RoomPoint[]; backEdge: number }[] = [];
    if (!Number.isFinite(span) || span < 135 || pixels.length < 3 || width * height * 4 !== data.length) return result;
    const xs = pixels.map(p => p.x), ys = pixels.map(p => p.y);
    const left = Math.max(0, Math.floor(Math.min(...xs))), top = Math.max(0, Math.floor(Math.min(...ys)));
    const w = Math.min(width, Math.ceil(Math.max(...xs))) - left, h = Math.min(height, Math.ceil(Math.max(...ys))) - top;
    if (w < 32 || h < 32 || w * h > 850000) return result;
    const value = (x: number, y: number) => {
        if (x < 0 || x >= width || y < 0 || y >= height) return 255;
        const i = 4 * (y * width + x);
        const r = data[i], g = data[i + 1], b = data[i + 2];
        return data[i + 3] >= 200 && Math.max(r, g, b) - Math.min(r, g, b) < 35 ? (r + g + b) / 3 : 255;
    };
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (value(x + left, y + top) < 170) mask[y * w + x] = 1;
    }
    const min = Math.max(36, span * 0.065), max = span * 0.4;
    const queue = new Int32Array(w * h);
    let checked = 0;
    for (let i = 0; i < mask.length && checked < 32 && result.length < 8; i++) {
        if (!mask[i]) continue;
        let size = 1;
        queue[0] = i;
        mask[i] = 0;
        let x0 = w, x1 = 0, y0 = h, y1 = 0;
        for (let k = 0; k < size; k++) {
            const n = queue[k], x = n % w, y = Math.floor(n / w);
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
            for (let v = Math.max(0, y - 1); v <= Math.min(y + 1, h - 1); v++) {
                for (let u = Math.max(0, x - 1); u <= Math.min(x + 1, w - 1); u++) {
                    const q = v * w + u;
                    if (mask[q]) { queue[size++] = q; mask[q] = 0; }
                }
            }
        }
        const small = Math.min(x1 - x0, y1 - y0), large = Math.max(x1 - x0, y1 - y0);
        if (small < min || large > max || small < large * 0.78 || size < large * 2 || size > large * small * 0.32) continue;
        checked++;
        // Find the tightest rotating rectangle around the connected outline.
        let best = Infinity;
        let box: RoomPoint[] = [];
        for (let angle = 0; angle < 90; angle += 2) {
            const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
            let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
            for (let j = 0; j < size; j++) {
                const x = queue[j] % w, y = Math.floor(queue[j] / w);
                const u = x * c + y * s, v = y * c - x * s;
                l = Math.min(l, u); r = Math.max(r, u); t = Math.min(t, v); b = Math.max(b, v);
            }
            const area = (r - l) * (b - t);
            if (area >= best) continue;
            best = area;
            box = [[l, t], [r, t], [r, b], [l, b]].map(([u, v]) => ({ x: u * c - v * s + left, y: u * s + v * c + top }));
        }
        if (best >= small * large * 0.81 || !box.every(p => pointInPlanPolygon(p, pixels, 0.5))) continue;
        // A concave wall can cross a side even with all four corners inside.
        if (box.some((p, k) => pixels.some((q, j) =>
            segmentIntersection(p, box[(k + 1) % 4], q, pixels[(j + 1) % pixels.length])))) continue;
        const line = (i: number, start: number, end: number, depth: number, limit: number, radius: number) => {
            const a = box[i], b = box[(i + 1) % 4], d = box[(i + 3) % 4];
            const dx = d.x - a.x, dy = d.y - a.y, n = Math.hypot(dx, dy);
            let hits = 0;
            for (let j = 0; j <= 20; j++) {
                const u = start + j * (end - start) / 20;
                for (let k = -radius; k <= radius; k++) {
                    const x = Math.round(a.x + (b.x - a.x) * u + dx * (depth + k / n));
                    const y = Math.round(a.y + (b.y - a.y) * u + dy * (depth + k / n));
                    if (value(x, y) < limit) { hits++; break; }
                }
            }
            return hits;
        };
        const radius = Math.max(2, Math.round(small * 0.04));
        if (!box.every((_, k) => line(k, 0.17, 0.83, 0, 175, radius) >= 17)) continue;
        const backs = [0, 1, 2, 3].filter(back => {
            const left = (back + 1) % 4, right = (back + 3) % 4;
            const arm = (side: number, reversed: boolean) => {
                for (let j = 10; j <= 22; j += 2) {
                    const v = j / 100;
                    if (line(side, reversed ? 0.18 : 0.36, reversed ? 0.64 : 0.82, v, 180, 2) >= 17
                        && line(side, reversed ? 0.77 : 0.09, reversed ? 0.91 : 0.23, v, 180, 1) <= 6) return true;
                }
                return false;
            };
            if (!arm(left, false) || !arm(right, true) || line(back, 0.23, 0.77, 0.65, 219, 1) > 5) return false;
            for (let j = 12; j <= 33; j++) {
                if (line(back, 0.23, 0.77, j / 100, 219, 2) >= 15) return true;
            }
            return false;
        });
        if (backs.length === 1) result.push({ footprint: box.map(({ x, y }) => ({ x: x / width, y: y / height })), backEdge: backs[0] });
    }
    return result;
}
