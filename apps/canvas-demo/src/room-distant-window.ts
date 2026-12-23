type Track = { depth: number; start: number; end: number };
type Run = Track & { outer: number; count: number };

// The caller has rectified the strip so columns run outwards from the room.
// Work in strip pixels. A frame on a remote wall is not a window on the
// selected edge, so never snap the result back to that edge.
export function distantWindowTracks(data: Uint8ClampedArray, width: number, height: number, span: number): Track[] {
    if (!Number.isFinite(span) || span < 110 || width <= 0 || height <= 0 || data.length !== width * height * 4) return [];
    const first = Math.ceil(span * 0.12);
    const tolerance = Math.max(1, Math.round(span * 0.005));
    const light = (x: number, y: number) => {
        const i = (y * width + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (data[i + 3] < 192 || Math.max(r, g, b) - Math.min(r, g, b) > 32) return Infinity;
        return (r + g + b) / 3;
    };
    // Filled plans show two bright channels inside a darker band. The
    // divider has to remain visible after resampling, including on small plans.
    const doubleHighlight = (x: number, a: number, b: number) => {
        const gap = b - a;
        const peaks: number[] = [];
        for (let y = Math.ceil(a + gap * 0.22); y <= b - gap * 0.22; y++) {
            const value = light(x, y);
            if (Number.isFinite(value) && value > 197 && value >= light(x, y - 1) && value > light(x, y + 1)) peaks.push(y);
        }
        if (peaks.length !== 2) return false;
        const [l, r] = peaks;
        if (r - l < 2 || r - l > gap * 0.4 || Math.abs(l + r - a - b) > gap * 0.2) return false;
        const limit = Math.min(light(x, l), light(x, r)) - 12;
        if (light(x, Math.round(a + gap * 0.25)) > limit || light(x, Math.round(b - gap * 0.25)) > limit) return false;
        for (let y = l + 1; y < r; y++) if (light(x, y) < limit) return true;
        return false;
    };
    const runs: Run[] = [];
    let active: Run[] = [];
    const step = Math.max(1, Math.floor(width / 480));
    for (let x = 0; x < width; x += step) {
        if (active.length) active = active.filter(r => x - r.end <= Math.max(step, span * 0.02));
        const strokes: number[] = [];
        for (let y = first; y < height; y++) {
            if (light(x, y) >= 158) continue;
            const start = y;
            while (y < height && light(x, y) < 158) y++;
            if (y - start > span * 0.016 || start === first || y === height) strokes.length = 0;
            else strokes.push((start + y - 1) / 2);
            if (strokes.length < 2) continue;
            const outer = strokes.at(-1)!;
            let depth = strokes.at(-2)!;
            // In line drawings the same cross section has four equally
            // spaced rails. A pair of outlines alone could just be cabinetry.
            const inner = strokes.at(-4);
            const pitch = inner === undefined ? 0 : (outer - inner) / 3;
            if (inner !== undefined && pitch >= 3 && Math.abs(strokes.at(-3)! - inner - pitch) <= tolerance
                && Math.abs(outer - depth - pitch) <= tolerance) depth = inner;
            else if (outer - depth < 10 || outer - depth > span * 0.1 || !doubleHighlight(x, depth, outer)) continue;
            if (outer - depth < 9 || outer - depth > span * 0.1) continue;
            const run = active.find(r => Math.abs(r.depth - depth) <= tolerance && Math.abs(r.outer - outer) <= tolerance);
            if (run) { run.end = x; run.count++; }
            else {
                const next = { depth, outer, start: x, end: x, count: 1 };
                runs.push(next);
                active.push(next);
            }
        }
    }
    const tracks: Track[] = [];
    for (const { depth, outer, start, end, count } of runs) {
        const gap = outer - depth;
        if (end - start < Math.max(span * 0.16, gap * 4) || count * step < (end - start) * 0.85) continue;
        const cap = (x: number, dir: number) => {
            for (let i = 1; i <= span * 0.055 + step; i++) {
                const pos = x + i * dir;
                if (pos < 0 || pos >= width) break;
                if ([0.2, 0.4, 0.5, 0.6, 0.8].every(t => light(pos, Math.round(depth + gap * t)) < 158)) return pos;
            }
        };
        const left = cap(start, -1), right = cap(end, 1);
        if (left !== undefined && right !== undefined) tracks.push({ depth, start: left, end: right });
    }
    // Closely repeated shelf lines can produce several overlapping groups
    // of four. Keep only isolated cross sections.
    return tracks.filter((a, i) => !tracks.some((b, j) => i !== j && Math.abs(a.depth - b.depth) < span * 0.04
        && a.start < b.end && b.start < a.end));
}
