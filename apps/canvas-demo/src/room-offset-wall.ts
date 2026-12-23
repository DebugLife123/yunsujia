import type { RoomLocation, RoomPoint } from "./room-location";
import type { InteriorRoomLayoutAnalysis } from "./interior-room-layout";
import type { RoomPerspective } from "./room-perspective";

// A loose AI selection may stop at the edge of a rug or a TV surround.
// Search only OUTSIDE that selection. A thick black band is just a seed:
// follow both faces into an outlined wall and require a solid corner return.
export function offsetWallEvidence(data: Uint8ClampedArray, width: number, height: number, points: RoomPoint[]) {
    const walls: RoomPerspective["boundaries"] = [];
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const span = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const winding = Math.sign(points.reduce((area, a, i) => {
        const b = points[(i + 1) % points.length];
        return area + a.x * b.y - b.x * a.y;
    }, 0));
    if (span < 120 || !winding || points.length > 64) return walls;
    const minDepth = Math.ceil(span * 0.04), maxDepth = Math.floor(span * 0.16);
    const minWidth = Math.max(8, Math.ceil(span * 0.025)), maxWidth = Math.ceil(span * 0.08);
    const tolerance = Math.max(1, Math.round(span * 0.004));
    for (const [i, a] of points.entries()) {
        const b = points[(i + 1) % points.length], length = Math.hypot(b.x - a.x, b.y - a.y);
        if (length < span * 0.55) continue;
        const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
        const light = (u: number, v: number) => {
            const x = Math.round(a.x + u * dx + winding * v * dy);
            const y = Math.round(a.y + u * dy - winding * v * dx);
            if (x < 0 || x >= width || y < 0 || y >= height) return;
            const k = 4 * (y * width + x);
            const r = data[k], g = data[k + 1], blue = data[k + 2];
            if (data[k + 3] < 192 || Math.max(r, g, blue) - Math.min(r, g, blue) > 30) return;
            return (r + g + blue) / 3;
        };
        // Find a stable run of fully inked cross sections. A cropped outer
        // face has no measured thickness and cannot seed an extension.
        const seeds: { inner: number; outer: number; start: number; end: number }[] = [];
        const step = Math.max(1, Math.ceil(length / 480));
        for (let u = 0; u <= length; u += step) {
            for (let v = minDepth; v <= maxDepth; v++) {
                if ((light(u, v) ?? 255) >= 140 || (light(u, v - 1) ?? 0) < 140) continue;
                const inner = v;
                let black = 0;
                while (v <= inner + maxWidth && (light(u, v) ?? 255) < 140) {
                    if ((light(u, v) ?? 255) < 90) black++;
                    v++;
                }
                const outer = v - 1, thickness = v - inner;
                if (thickness < minWidth || thickness > maxWidth || black < thickness * 0.75
                    || (light(u, v) ?? 0) < 140) continue;
                const last = seeds.at(-1);
                if (last && last.end === u - step && Math.abs(last.inner - inner) <= tolerance
                    && Math.abs(last.outer - outer) <= tolerance) last.end = u;
                else seeds.push({ inner, outer, start: u, end: u });
            }
        }
        const candidates = seeds.flatMap(({ inner, outer, start, end }) => {
            const depth = outer - inner;
            if (end - start < span * 0.18) return [];
            const stroke = (u: number, v: number) => {
                for (let d = -tolerance; d <= tolerance; d++) if ((light(u, v + d) ?? 255) < 120) return true;
                return false;
            };
            const extend = (origin: number, direction: number) => {
                let last = origin;
                for (let u = origin + direction; u >= 0 && u <= length; u += direction) {
                    if (!stroke(u, inner) || !stroke(u, outer)) break;
                    // The hollow part must stay clear between the strokes.
                    // Extra rails, hatching or a break terminate the trace.
                    let clear = true;
                    for (let v = inner + 2 + tolerance; v <= outer - 2 - tolerance; v++) {
                        if ((light(u, v) ?? 0) < 160) { clear = false; break; }
                    }
                    if (!clear) break;
                    last = u;
                }
                return last;
            };
            const corner = (origin: number, direction: number) => {
                let count = 0;
                for (let d = 1; d <= depth; d++) {
                    const u = origin + direction * d;
                    if (u < 0 || u > length) break;
                    if ([-0.65, -0.32, 0, 0.32, 0.65].every(t => (light(u, inner + t * depth) ?? 255) < 110)) count++;
                }
                return count >= depth * 0.5;
            };
            const first = extend(start, -1), last = extend(end, 1);
            if (last - first < span * 0.55 || !(start - first >= span * 0.18 && corner(end, 1)
                || last - end >= span * 0.18 && corner(start, -1))) return [];
            const point = (u: number) => ({ x: (a.x + u * dx + winding * inner * dy) / width,
                y: (a.y + u * dy - winding * inner * dx) / height });
            if ([point(first), point(last)].some(p => p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return [];
            return [{ kind: "wall" as const, from: point(first), to: point(last) }];
        });
        if (candidates.length === 1) walls.push(candidates[0]);
    }
    return walls;
}

type WallLayout = Pick<InteriorRoomLayoutAnalysis, "structureEdges" | "openingEdits" | "perspective" | "cadRevision">;

export function needsOffsetWallCheck(location: RoomLocation, layout: WallLayout) {
    return location.origin === "ai" && !layout.cadRevision && !layout.openingEdits?.length
        && !layout.structureEdges?.length && !layout.perspective?.boundaries.length && !layout.perspective?.panelFaces?.length;
}

// Work only after the ordinary geometry checks. Never broaden the global
// tolerance for doors, windows or wall candidates from the vision model.
export function recoverOffsetWalls<T extends WallLayout>(layout: T, location: RoomLocation, context: CanvasRenderingContext2D, outline: RoomPoint[],
    toPlanPoint: (p: RoomPoint) => RoomPoint = p => p): T {
    if (!needsOffsetWallCheck(location, layout)) return layout;
    const { width, height } = context.canvas;
    const pixels = outline.map(p => ({ x: p.x * width, y: p.y * height }));
    const evidence = offsetWallEvidence(context.getImageData(0, 0, width, height).data, width, height, pixels);
    if (!evidence.length) return layout;
    const walls = evidence.map(e => ({ ...e, from: toPlanPoint(e.from), to: toPlanPoint(e.to) }));
    return { ...layout, structureEdges: walls, ...(layout.perspective ? {
        perspective: { ...layout.perspective, boundaries: walls },
    } : {}) };
}
