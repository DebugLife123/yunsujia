import type { RoomPoint } from "./room-location";
import type { RoomFrame } from "./room-camera-frame";
import type { RoomPerspective } from "./room-perspective";

type Strip = { width: number; height: number; transform: [number, number, number, number, number, number] };

// A cropped selection ending before a single partition gives no information
// about its ends. Read across the wall on the original plan. Both ends need
// a drawn cap, clear floor across the face and a separate, bounded far side.
// Return view-only edges, never update the room boundary or opening inventory.
export function partitionPassages(wall: { from: RoomPoint; to: RoomPoint }, eye: RoomPoint, target: RoomPoint,
    bounds: { left: number; right: number; top: number; bottom: number }, span: number, image: RoomFrame,
    inFrame: (p: RoomPoint) => boolean, read: (strip: Strip) => Uint8ClampedArray): RoomPerspective["boundaries"] {
    const vertical = Math.abs(wall.to.x - wall.from.x) < 1;
    const u = (p: RoomPoint) => vertical ? p.y : p.x;
    const v = (p: RoomPoint) => vertical ? p.x : p.y;
    const [a, b] = u(wall.from) < u(wall.to) ? [wall.from, wall.to] : [wall.to, wall.from];
    const length = Math.round(u(b) - u(a));
    const sign = Math.sign(v(a) - v(eye));
    const boundary = vertical ? (sign > 0 ? bounds.right : bounds.left) : (sign > 0 ? bounds.bottom : bounds.top);
    const offset = sign * (v(a) - boundary);
    if (Math.abs(v(a) - v(b)) >= 1 || offset < span * 0.039 || offset > span * 0.162
        || length < span * 0.55 || span > 960 || length > 1600 || !inFrame(a) || !inFrame(b)
        || u(eye) <= u(a) || u(eye) >= u(b) || Math.abs(u(target) - u(eye)) > 0.05 * Math.abs(v(target) - v(eye))) return [];
    // The rectified strip's x axis runs along the wall, y points away from the eye.
    const pad = Math.ceil(span * 0.62), front = Math.ceil(span * 0.21);
    const width = length + 2 * pad + 1, height = front + Math.ceil(span * 0.34) + 1;
    const x0 = pad - Math.round(u(a)), y0 = front - sign * Math.round(v(a)) + (sign < 0 ? 1 : 0);
    const data = read({ width, height, transform: vertical ? [0, sign, 1, 0, x0, y0] : [1, 0, 0, sign, x0, y0] });
    const light = (x: number, y: number) => {
        const i = ((front + y) * width + pad + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        return data[i + 3] >= 200 && Math.max(r, g, b) - Math.min(r, g, b) < 32 ? (r + g + b) / 3 : NaN;
    };
    const at = (x: number, y: number) => {
        const along = Math.round(u(a)) + x, depth = Math.round(v(a)) + sign * y;
        return vertical ? { x: depth, y: along } : { x: along, y: depth };
    };
    const norm = (p: RoomPoint) => ({ x: p.x / image.width, y: p.y / image.height });
    const result: RoomPerspective["boundaries"] = [];
    const checkEnd = (start: number, dir: number, end: RoomPoint) => {
        const stroke = (x: number, radius: number, limit: number) => {
            for (let y = -radius; y <= radius; y++) if (!(light(x, y) < limit)) return false;
            return true;
        };
        let cap = -1;
        for (let d = 0; d <= span * 0.085; d++) {
            const x = start + dir * d;
            if (![-1, 0, 1].some(y => light(x, y) < 185)) break;
            if (stroke(x, Math.ceil(span * 0.03), 185)) cap = d;
        }
        if (cap < 0) return false;
        const face = start + dir * cap;
        const radius = Math.floor(span * 0.11);
        let far = 0;
        for (let d = 1; d <= span * 0.5; d++) {
            const x = face + dir * d;
            if (stroke(x, radius, 210)) { far = d; break; }
            // A rail or short cross-wall through the passage also vetoes it.
            if (d > 2) for (let y = -radius; y <= span * 0.21; y++) {
                if (!(light(x, y) > 215)) return false;
            }
        }
        if (far < span * 0.18 || !inFrame(at(face + dir * far * 0.5, 0))) return false;
        const limit = face + dir * far;
        // Very faint parallel tracks can bound the floor, but say nothing
        // about window height or type. Do not turn them into a wall or glass.
        const strong = stroke(limit + dir, radius, 160)
            && (stroke(limit, radius, 160) || stroke(limit + 2 * dir, radius, 160));
        if (!strong) {
            let separate = false, second = false;
            for (let d = 1; d <= Math.floor(span * 0.065) + 2; d++) {
                if (light(limit + dir * d, 0) > 225) separate = true;
                if (d >= 3 && separate && stroke(limit + dir * d, radius, 215)) { second = true; break; }
            }
            if (!second) return false;
        }
        const corner = norm(at(face, 0));
        if (cap > 0) result.push({ kind: "wall", from: norm(end), to: corner });
        result.push({ kind: "open", from: corner, to: norm(at(limit, 0)) });
        if (strong) {
            // Draw only the measured run on the opposite side of the passage.
            const ink = (y: number) => light(limit, y) < 180 || light(limit + dir, y) < 160;
            let left = -radius, right = radius;
            while (left > -front && ink(left - 1)) left--;
            while (right < height - front - 1 && ink(right + 1)) right++;
            result.push({ kind: "wall", from: norm(at(limit, left)), to: norm(at(limit, right)) });
        }
        return true;
    };
    return checkEnd(0, -1, a) && checkEnd(length, 1, b) ? result : [];
}
