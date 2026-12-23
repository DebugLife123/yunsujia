import type { RoomLayoutEdgeSample, RoomPoint } from "./room-location";

// Follow profiles across the edge in image pixels. A casement can occupy
// only part of one wall, including one side of a corner window.
export function openingProfiles(data: Uint8ClampedArray, width: number, height: number,
    pixels: RoomPoint[], span: number, winding: number) {
    const result: RoomLayoutEdgeSample[] = [];
    if (span < 110 || !winding) return result;
    const reach = Math.min(80, Math.round(span * 0.12));
    // A small room can share the same thick exterior wall as a much larger
    // one. Extend only the filled-frame search, never the plain line scan.
    const frameReach = Math.max(reach, Math.min(32, Math.round(span * 0.19)));
    const close = Math.max(2, Math.round(span * 0.018));
    for (const [i, a] of pixels.entries()) {
        const b = pixels[(i + 1) % pixels.length];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length < span * 0.14) continue;
        const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
        // Positive depth is outside the room, where a window's track lies.
        const light = (u: number, v: number) => {
            const x = Math.round(a.x + dx * u + winding * dy * v);
            const y = Math.round(a.y + dy * u - winding * dx * v);
            if (x < 0 || x >= width || y < 0 || y >= height) return 255;
            const offset = (y * width + x) * 4;
            const r = data[offset], g = data[offset + 1], b = data[offset + 2];
            if (data[offset + 3] < 192 || Math.max(r, g, b) - Math.min(r, g, b) > 32) return 255;
            return (r + g + b) / 3;
        };
        const point = (u: number, v = 0) => ({
            x: Math.min(1, Math.max(0, (a.x + dx * u + winding * dy * v) / width)),
            y: Math.min(1, Math.max(0, (a.y + dy * u - winding * dx * v) / height)),
        });
        const profile = (u: number) => {
            const runs: number[] = [];
            let start = -close - 1;
            for (let v = -close; v <= reach; v++) {
                if (light(u, v) < 162) {
                    if (start < -close) start = v;
                    continue;
                }
                if (start >= -close) {
                    if (v - start <= 3) runs.push((start + v - 1) / 2);
                    start = -close - 1;
                }
            }
            for (let k = 0; k + 3 < runs.length && runs[k] <= close; k++) {
                const pitch = (runs[k + 3] - runs[k]) / 3;
                if (pitch >= 3 && [1, 2].every(j => Math.abs(runs[k + j] - runs[k] - j * pitch) <= 1.4)) {
                    return { inner: runs[k], outer: runs[k + 3], gray: false };
                }
            }
            // On filled drawings, adjacent dark rails blend into a gray strip.
            // Two narrow bright gaps with a darker divider distinguish glass
            // tracks from a uniform filled wall or an outlined cabinet.
            let inner = 0;
            for (let v = -close; v <= close; v++) if (light(u, v) < light(u, inner)) inner = v;
            if (light(u, inner) >= 115) return;
            let outer = inner + 12;
            while (outer <= frameReach && !(light(u, outer) > 167 && light(u, outer + 1) > 210
                && light(u, outer - 1) < 145)) outer++;
            if (outer > frameReach) return;
            const depth = outer - inner;
            const peaks: number[] = [];
            for (let v = inner + 3; v < outer - 3; v++) {
                const here = light(u, v);
                if (here >= 198 && here >= light(u, v - 1) && here > light(u, v + 1)
                    && here - Math.max(light(u, v - 2), light(u, v + 2)) >= 20) peaks.push(v);
            }
            if (peaks.length !== 2 || peaks[1] - peaks[0] < 3 || peaks[1] - peaks[0] > depth * 0.46
                || Math.abs(peaks[0] + peaks[1] - inner - outer) > depth * 0.24) return;
            // A crossing line inside a room can be darker than the inner
            // wall face. Follow the two channels as well as the outer face.
            const bands = peaks.every(v => Math.max(light(u, v - 1), light(u, v + 1)) >= 195)
                && [0.2, 0.8].every(t => {
                    const level = light(u, inner + t * depth);
                    return level >= 100 && level < 178;
                });
            return { inner, outer: outer - 1, gray: true, peaks, bands };
        };
        const step = Math.max(1, Math.floor(length / 480));
        const profiles = Array.from({ length: Math.ceil(length / step) }, (_, j) => profile(j * step));
        for (let j = 0; j < profiles.length; j++) {
            const first = profiles[j];
            if (!first) continue;
            const start = j * step;
            let last = j, count = 1, paired = first.bands ? 1 : 0;
            for (let k = j + 1; k < profiles.length && (k - last) * step < Math.max(5, span * 0.08); k++) {
                const next = profiles[k];
                if (!next) continue;
                const samePair = first.peaks?.every((p, i) => next.peaks && Math.abs(next.peaks[i] - p) <= 1);
                if (next.gray !== first.gray || Math.abs(next.inner - first.inner) > (samePair ? 5 : 2)
                    || Math.abs(next.outer - first.outer) > 2) break;
                last = k;
                count++;
                if (samePair && next.bands) paired++;
            }
            j = last;
            const end = last * step;
            if (end - start < Math.max(16, span * 0.12) || count * step < (end - start) * 0.65) continue;
            const cap = (u: number, dir: number) => {
                const depth = first.outer - first.inner;
                for (let d = 0; d <= Math.max(4, span * 0.055); d++) {
                    const pos = u + dir * d;
                    if (pos < 0 || pos > length) break;
                    if ([0.2, 0.4, 0.5, 0.6, 0.8].every(t => light(pos, first.inner + t * depth) < 170)) return pos;
                }
                // A return frame can meet the next segment directly.
                const corner = dir < 0 ? 0 : length;
                if (first.gray && Math.abs(corner - u) < span * 0.06 && light(corner, first.inner) < 130) return corner;
            };
            const left = cap(start, -1), right = cap(end, 1);
            if (left === undefined || right === undefined) continue;
            // A sliding track alone is ambiguous. A pair of highlights
            // enclosed by two dark returns within continuous filled piers
            // is stronger evidence. Keep its actual cap positions.
            const depth = first.outer - first.inner;
            const jamb = (u: number, dir: number) => {
                const filled = (pos: number, limit: number) => pos >= 0 && pos <= length &&
                    [0.12, 0.3, 0.5, 0.7, 0.88].every(t => light(pos, first.inner + t * depth) < limit);
                for (let d = 0; d <= depth * 0.35; d++) {
                    const pos = u + dir * d;
                    if (filled(pos, 125) && filled(pos + dir * depth * 0.18, 159)
                        && filled(pos + dir * depth * 0.36, 159)) return pos;
                }
            };
            if (first.gray && paired * step >= (end - start) * 0.9 && end - start > Math.max(0.2 * span, 3 * depth)) {
                const l = jamb(left, -1), r = jamb(right, 1);
                if (l !== undefined && r !== undefined) {
                    result.push({ kind: "rails", from: point(l), to: point(r), insetFrame: true });
                    continue;
                }
            }
            // The longer trace can encounter cabinetry beyond the wall.
            // Never retain it without the two verified piers.
            if (!first.gray || first.outer < reach) {
                result.push({ kind: "rails", from: point(left < span * 0.05 ? 0 : left),
                    to: point(right > length - span * 0.05 ? length : right) });
            }
        }
        // An uninterrupted front with repeated vertical divisions and a
        // separate backing outside the selection can screen a recess. Keep
        // this separate from structural walls and in-room furniture.
        if (length < span * 0.7) continue;
        const darkRun = (v: number) => {
            let n = 0;
            for (let j = 0; j < 100; j++) if (light(length * (j + 0.5) / 100, v) < 160) n++;
            return n;
        };
        if (darkRun(0) < 85) continue;
        let rear = Math.ceil(span * 0.065);
        while (rear <= reach && darkRun(rear) < 55) rear++;
        if (rear > reach || darkRun(rear * 0.55) > 38) continue;
        const seams: number[] = [];
        for (let u = 0; u < length; u++) {
            if ([0.15, 0.33, 0.5, 0.67, 0.85].every(t => light(u, rear * t) < 155)
                && (seams.length === 0 || u - seams[seams.length - 1] > rear * 0.7)) seams.push(u);
        }
        if (seams.length >= 5 && seams[seams.length - 1] - seams[0] > length * 0.7) {
            result.push({ kind: "panel-face", from: point(0), to: point(length) });
        }
    }
    return result;
}
