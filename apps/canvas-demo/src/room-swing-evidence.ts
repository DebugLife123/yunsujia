import type { RoomLayoutEdgeSample, RoomPoint } from "./room-location";

// Stay clear of both endpoints, where the frame or leaf itself could be
// mistaken for part of the arc.
const rays = Array.from({ length: 17 }, (_, i) => {
    const angle = (i + 2) * Math.PI / 40;
    return { along: Math.cos(angle), depth: Math.sin(angle) };
});

// Look only between two jambs on a selected edge. This also rejects casement
// window symbols with a swing arc but continuous rails across the opening.
export function doorSwingSamples(data: Uint8ClampedArray, width: number, height: number,
    pixels: RoomPoint[], shortSide: number, winding: number): RoomLayoutEdgeSample[] {
    const hints: RoomLayoutEdgeSample[] = [];
    if (shortSide < 70 || !winding) return hints;
    const minSpan = Math.max(24, shortSide * 0.1);
    const minJamb = Math.max(2, Math.round(shortSide * 0.012));
    const exterior = Math.min(32, Math.round(shortSide * 0.06));
    for (const [index, start] of pixels.entries()) {
        const end = pixels[(index + 1) % pixels.length];
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        if (length < minSpan) continue;
        const dx = (end.x - start.x) / length, dy = (end.y - start.y) / length;
        const light = (u: number, v: number) => {
            const x = Math.round(start.x + dx * u - winding * dy * v);
            const y = Math.round(start.y + dy * u + winding * dx * v);
            if (x < 0 || x >= width || y < 0 || y >= height) return 255;
            const i = (y * width + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2];
            if (data[i + 3] < 192 || Math.max(r, g, b) - Math.min(r, g, b) > 35) return 255;
            return (r + g + b) / 3;
        };
        const score = (hinge: number, jamb: number, side: number) => {
            const span = jamb - hinge, radius = Math.abs(span);
            // A thin, straight leaf must point from the hinge to the far end
            // of the arc, with clear space on the swept side.
            let leaf = 0;
            for (let j = 2; j <= 12; j++) {
                const v = side * radius * j / 13;
                const ink = light(hinge, v);
                if (ink < 165 && light(hinge + span * 0.09, v) > ink + 30) leaf++;
            }
            if (leaf < 9 || (light(hinge, side * radius * 1.16) < 165 && light(hinge, side * radius * 1.28) < 165)) return 0;
            // Faint gray arcs on gray floors need local contrast. Require a
            // narrow dark stroke with lighter pixels on BOTH radial sides.
            const tolerance = Math.max(2, Math.min(9, Math.round(radius * 0.06)));
            let hits = 0;
            for (const ray of rays) {
                const at = (r: number) => light(hinge + ray.along * Math.sign(span) * r, ray.depth * side * r);
                const flank = Math.min(at(radius - tolerance * 2), at(radius + tolerance * 2));
                for (let i = -tolerance; i <= tolerance; i++) {
                    if (at(radius + i) < Math.min(211, flank - 16)) { hits++; break; }
                }
            }
            return hits >= 14 ? hits + leaf : 0;
        };
        const point = (u: number) => ({ x: (start.x + dx * u) / width, y: (start.y + dy * u) / height });
        const checkGap = (a: number, b: number) => {
            const gap = b - a;
            if (gap < minSpan || gap > shortSide * 0.6) return;
            let best = 0, from = a, to = b;
            // A double line on the leaf can put the hinge a few pixels
            // beyond the apparent gap. A drawn latch can cover a similar
            // distance at the opposite jamb. Prefer the unadjusted span.
            for (const side of [1, -1]) {
                for (let i = 0; i <= Math.min(10, Math.ceil(gap * 0.08)); i++) {
                    const left = Math.max(0, a - i), right = Math.min(length, b + i);
                    for (const [hinge, jamb] of [[left, b], [right, a], [left, right], [right, left]]) {
                        const fit = score(hinge, jamb, side);
                        if (fit <= best) continue;
                        best = fit;
                        from = Math.min(hinge, jamb);
                        to = Math.max(hinge, jamb);
                    }
                }
            }
            if (best) hints.push({ kind: "swing", from: point(from), to: point(to) });
        };
        // Collect contiguous wall strokes; a one-pixel crossing is not a jamb.
        let run = 0, last = -1;
        for (let u = 0; u <= length; u++) {
            let marked = false;
            for (let v = minJamb; v >= -exterior; v--) {
                if (light(u, v) < 144) { marked = true; break; }
            }
            run = marked ? run + 1 : 0;
            if (run === minJamb && last >= 0) checkGap(last, u - run + 1);
            if (run >= minJamb) last = u;
        }
    }
    return hints;
}
