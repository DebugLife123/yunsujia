import type { RoomFrame } from "./room-camera-frame";
import type { RoomPoint } from "./room-location";

export function isConvexGuideQuad(points: RoomPoint[]): boolean {
    if (!Array.isArray(points) || points.length !== 4) return false;
    let winding = 0;
    for (let i = 0; i < 4; i++) {
        const a = points[i], b = points[(i + 1) % 4], c = points[(i + 2) % 4];
        if (!a || !b || !c || !Number.isFinite(a.x) || !Number.isFinite(a.y)) return false;
        const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
        const cross = ux * vy - uy * vx;
        if (!Number.isFinite(cross) || Math.abs(cross) <= 1e-9 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) return false;
        if (winding && winding !== Math.sign(cross)) return false;
        winding = Math.sign(cross);
    }
    return true;
}

// Each corner contributes five points in edge order, keeping the upper and lower
// rings of a tapered cushion aligned even when their radii differ.
export function roundedGuideFootprint(points: RoomPoint[], image: RoomFrame, radiusPx: number): RoomPoint[] {
    if (!isConvexGuideQuad(points) || ![image?.width, image?.height, radiusPx].every(n => Number.isFinite(n) && n > 0)) {
        return points;
    }
    const result: RoomPoint[] = [];
    for (let i = 0; i < 4; i++) {
        const p = points[i], a = points[(i + 3) % 4], b = points[(i + 1) % 4];
        const ax = (a.x - p.x) * image.width, ay = (a.y - p.y) * image.height;
        const bx = (b.x - p.x) * image.width, by = (b.y - p.y) * image.height;
        const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
        // Measure the half-angle in plan pixels. The two tangent points and the
        // original corner form a rational quadratic Bézier for a circular fillet.
        const sinHalf = Math.hypot(ax / la - bx / lb, ay / la - by / lb) / 2;
        const cosHalf = Math.hypot(ax / la + bx / lb, ay / la + by / lb) / 2;
        const limit = 0.45 * Math.min(la, lb);
        const trim = Math.min(limit, Math.min(radiusPx, limit) * cosHalf / sinHalf);
        if (!Number.isFinite(trim) || trim <= 0) return points;
        for (let j = 0; j <= 4; j++) {
            const t = j / 4, s = 1 - t;
            const scale = trim / (s * s + 2 * s * t * sinHalf + t * t);
            const u = scale * s * s / la, v = scale * t * t / lb;
            result.push({ x: p.x + u * (a.x - p.x) + v * (b.x - p.x),
                y: p.y + u * (a.y - p.y) + v * (b.y - p.y) });
        }
    }
    return result;
}
