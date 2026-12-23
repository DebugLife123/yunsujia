import type { RoomLayoutEdgeSample, RoomPoint } from "./room-location";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";

type Stroke = { x: number; start: number; end: number; lastX: number };

// A sofa symbol needs two closed, matching armrests and a narrower back strip.
// Its seat seams end at the strip. A row of full-depth cabinet doors fails that test.
// Coordinates stay in unannotated crop pixels until returning a hint to the caller.
export function seatOutlineSamples(data: Uint8ClampedArray, width: number, height: number,
    pixels: RoomPoint[], shortSide: number): RoomLayoutEdgeSample[] {
    const hints: RoomLayoutEdgeSample[] = [];
    if (!Number.isFinite(shortSide) || shortSide < 120 || pixels.length < 3 || data.length !== width * height * 4) return hints;
    const scan = (transpose: boolean) => {
        const xs = pixels.map(p => transpose ? p.y : p.x), ys = pixels.map(p => transpose ? p.x : p.y);
        const left = Math.max(0, Math.floor(Math.min(...xs))), right = Math.min((transpose ? height : width) - 1, Math.ceil(Math.max(...xs)));
        const top = Math.max(0, Math.floor(Math.min(...ys))), bottom = Math.min((transpose ? width : height) - 1, Math.ceil(Math.max(...ys)));
        const value = (x: number, y: number) => {
            const i = 4 * (transpose ? x * width + y : y * width + x);
            const r = data[i], g = data[i + 1], b = data[i + 2];
            return data[i + 3] >= 220 && Math.max(r, g, b) - Math.min(r, g, b) < 35 ? (r + g + b) / 3 : 255;
        };
        const strokes: Stroke[] = [];
        const minDepth = Math.max(28, shortSide * 0.065), maxDepth = shortSide * 0.5;
        for (let x = left; x <= right; x++) {
            let start = top;
            for (let y = top; y <= bottom + 1; y++) {
                if (y <= bottom && value(x, y) <= 178) continue;
                const d = y - start;
                if (d >= minDepth && d <= maxDepth) {
                    const prior = strokes.at(-1);
                    if (prior && x === prior.lastX + 1 && Math.abs(start - prior.start) <= d * 0.08
                        && Math.abs(y - 1 - prior.end) <= d * 0.08) {
                        prior.lastX = x;
                    } else strokes.push({ x, lastX: x, start, end: y - 1 });
                    // Avoid a quadratic search on dense hatching.
                    if (strokes.length > 512) return;
                }
                start = y + 1;
            }
        }
        const lines = strokes.filter(s => s.lastX - s.x <= (s.end - s.start) * 0.065)
            .map(s => ({ ...s, x: Math.round((s.x + s.lastX) / 2) }));
        const arms = lines.flatMap((outer, i) => {
            const inside = lines[i + 1];
            if (!inside) return [];
            const depth = outer.end - outer.start, w = inside.x - outer.x;
            if (w < Math.max(4, depth * 0.055) || w > depth * 0.26
                || Math.abs(outer.start - inside.start) > depth * 0.09
                || Math.abs(outer.end - inside.end) > depth * 0.09) return [];
            const mid = Math.round((outer.x + inside.x) / 2);
            let clear = 0;
            for (let j = 1; j <= 12; j++) if (value(mid, Math.round(outer.start + j * depth / 13)) > 202) clear++;
            return clear >= 10 ? [{ left: outer.x, right: inside.x, depth, w, start: outer.start, end: outer.end }] : [];
        });
        // Fine interior strokes can be lighter than the floor fill. Compare them
        // to the neighboring upholstery on both sides, not to a black threshold.
        const strength = (axis: number, from: number, to: number, offset: number, vertical: boolean) => {
            const read = (delta: number, t: number) => vertical ? value(axis + delta, t) : value(t, axis + delta);
            let count = 0;
            for (let t = from; t <= to; t++) {
                if (read(0, t) + 17 < Math.min(read(-offset, t), read(offset, t))) count++;
            }
            return count / (to - from + 1);
        };
        // Ranks of identical parallel strokes have no unique upholstery match.
        // Skip that orientation rather than trying every combination of rails.
        if (arms.length > 48) return;
        for (let i = 0; i < arms.length; i++) for (let j = i + 1; j < arms.length; j++) {
            const a = arms[i], b = arms[j], d = a.depth, span = b.right - a.left;
            if (span < d * 1.6 || span > d * 4.8 || Math.abs(a.w - b.w) > Math.max(2, a.w * 0.28)
                || Math.abs(a.start - b.start) > d * 0.07 || Math.abs(a.end - b.end) > d * 0.07) continue;
            const cap = (y: number) => {
                const radius = Math.max(2, Math.round(d * 0.065));
                let best = 0, result: number | undefined;
                for (let k = Math.max(top, y - radius); k <= Math.min(bottom, y + radius); k++) {
                    let ink = 0;
                    for (let x = a.left; x <= b.right; x++) if (value(x, k) < 180) ink++;
                    if (ink <= (span + 1) * 0.84 || ink <= best) continue;
                    if (value(Math.round((a.left + a.right) / 2), k) > 191 || value(Math.round((b.left + b.right) / 2), k) > 191) continue;
                    best = ink;
                    result = k;
                }
                return result;
            };
            const y0 = cap(a.start), y1 = cap(a.end);
            if (y0 === undefined || y1 === undefined) continue;
            const offset = Math.max(2, Math.round(d * 0.04)), inset = Math.max(2, Math.round(d * 0.09));
            const x0 = a.right, x1 = b.left;
            const seats = (back: number, front: number) => {
                const sign = Math.sign(front - back);
                for (let k = Math.ceil(d * 0.125); k <= d * 0.32; k++) {
                    const seam = back + sign * k;
                    if (strength(seam, x0 + inset, x1 - inset, offset, false) < 0.75) continue;
                    const min = Math.min(seam, front) + inset, max = Math.max(seam, front) - inset;
                    const rearMin = Math.min(back, seam) + offset, rearMax = Math.max(back, seam) - offset;
                    // Four cushions also have a centre seam. Check all the
                    // narrower divisions before treating it as a two-seater.
                    for (let count = 4; count >= 2; count--) {
                        const seat = (x1 - x0) / count;
                        if (seat < d * 0.46 || seat > d * 1.55) continue;
                        let matched = 0;
                        for (let index = 1; index < count; index++) {
                            const center = x0 + seat * index;
                            for (let x = Math.ceil(center - seat * 0.075); x <= center + seat * 0.075; x++) {
                                if (strength(x, min, max, offset, true) >= 0.78
                                    && strength(x, rearMin, rearMax, offset, true) <= 0.42) {
                                    matched++;
                                    break;
                                }
                            }
                        }
                        if (matched === count - 1) return count;
                    }
                }
                return 0;
            };
            const backAtStart = seats(y0, y1), backAtEnd = seats(y1, y0);
            if (Boolean(backAtStart) === Boolean(backAtEnd)) continue;
            // The receiving rectangle always runs top-left, top-right, bottom-right,
            // bottom-left. Transposing the scan makes its first side the left edge.
            const backEdge = transpose ? (backAtStart ? 3 : 1) : (backAtStart ? 0 : 2);
            const xy = (x: number, y: number) => transpose ? { x: y, y: x } : { x, y };
            const corners = [xy(a.left, y0), xy(b.right, y1), xy(a.left, y1), xy(b.right, y0)];
            if (!corners.every(p => pointInPlanPolygon(p, pixels, 1))
                || xs.some((x, k) => x > a.left && x < b.right && ys[k] > y0 && ys[k] < y1)) continue;
            const normalized = ({ x, y }: RoomPoint) => ({ x: x / width, y: y / height });
            hints.push({ kind: "seat-outline", from: normalized(corners[0]), to: normalized(corners[1]), backEdge,
                cushionCount: backAtStart || backAtEnd });
            if (hints.length >= 8) return;
        }
    };
    scan(false);
    if (hints.length < 8) scan(true);
    return hints;
}
