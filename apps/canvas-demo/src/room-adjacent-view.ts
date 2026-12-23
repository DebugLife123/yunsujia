import { planDistance, segmentIntersection } from "./floor-plan-editor/layout";
import { roomCameraLens, type RoomFrame } from "./room-camera-frame";
import { distantWindowTracks } from "./room-distant-window";
import { partitionPassages } from "./room-partition-view";
import { roomLocationBounds, type RoomCamera, type RoomLocation, type RoomPoint } from "./room-location";
import type { OpeningEdit } from "./room-openings";
import { cameraBacksOntoWindow, type RoomPerspective } from "./room-perspective";

type Edge = RoomPerspective["boundaries"][number];
type Segment = Pick<Edge, "from" | "to">;
type Strip = { width: number; height: number; transform: [number, number, number, number, number, number] };

// Scan the unmarked plan in coordinates parallel and perpendicular to each
// possible exit. Only the perspective uses the returned edges. In particular,
// the remote window has no W number and cannot orient the room's furniture.
export function adjacentViewEdges(location: RoomLocation, camera: RoomCamera, geometry: RoomPerspective, image: RoomFrame,
    frame: RoomFrame, read: (strip: Strip) => Uint8ClampedArray, edits: OpeningEdit[] = []) {
    const result: Edge[] = [];
    if (location.origin === "cad" || !geometry.boundaries.length) return result;
    const px = (p: RoomPoint) => ({ x: p.x * image.width, y: p.y * image.height });
    const room = location.points.map(px);
    const bounds = roomLocationBounds({ points: room });
    const short = Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top);
    if (short < 110) return result;
    const winding = Math.sign(room.reduce((sum, p, i) => {
        const q = room[(i + 1) % room.length];
        return sum + p.x * q.y - p.y * q.x;
    }, 0));
    const eye = px(camera.start), target = px(camera.end);
    const dx = target.x - eye.x, dy = target.y - eye.y;
    const slope = Math.tan(roomCameraLens(frame).halfAngle);
    const inFrame = (p: RoomPoint) => {
        const x = p.x - eye.x, y = p.y - eye.y;
        return Math.abs(y * dx - x * dy) < (x * dx + y * dy) * slope;
    };
    const segment = ({ from, to }: Segment) => ({ from: px(from), to: px(to) });
    const removed = edits.flatMap(e => !e.replacement && e.original ? [e.original] : []);
    const blockers = [...geometry.boundaries.filter(e => e.kind !== "open" && !cameraBacksOntoWindow(e, location, camera, image)),
        ...(geometry.panelFaces ?? []), ...removed].map(segment);
    const open = geometry.boundaries.filter(e => e.kind === "open").map(segment);
    const walls = geometry.boundaries.filter(e => e.kind === "wall").map(segment);
    if (location.origin === "ai" && walls.length === 1 && geometry.boundaries.length === 1
        && !geometry.panelFaces?.length && !edits.length) {
        const passages = partitionPassages(walls[0], eye, target, bounds, short, image, inFrame, read);
        if (passages.length) return passages;
    }
    const intersects = (a: RoomPoint, b: RoomPoint, edges: Segment[]) =>
        edges.some(e => segmentIntersection(a, b, e.from, e.to));
    // Bound both memory and work on large or highly segmented plans.
    let budget = 2_000_000;
    for (const [i, a] of room.entries()) {
        const b = room[(i + 1) % room.length], length = planDistance(a, b);
        if (length < short * 0.36) continue;
        const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
        const nx = winding * uy, ny = -winding * ux;
        const scale = Math.min(1, 960 / length, 720 / short);
        const span = short * scale, side = length * scale;
        if (span < 110) continue;
        const cameraDepth = ((eye.x - a.x) * nx + (eye.y - a.y) * ny) * scale;
        const cameraU = ((eye.x - a.x) * ux + (eye.y - a.y) * uy) * scale;
        if (cameraDepth > -span * 0.04) continue;
        const at = (u: number, d: number) => ({
            x: a.x + (ux * u + nx * d) / scale, y: a.y + (uy * u + ny * d) / scale,
        });
        const reachable = (u: number) => inFrame(at(u, 0)) && !intersects(eye, at(u, span * 0.085), blockers);
        if (![0.15, 0.32, 0.5, 0.68, 0.85].some(t => reachable(t * side))) continue;
        const pad = Math.ceil(span * 0.06);
        const width = Math.ceil(side) + 2 * pad + 1, height = Math.ceil(span * 0.85) + pad;
        budget -= width * height;
        if (budget < 0) break;
        const origin = (x: number, y: number) => pad + 0.5 - ((a.x + 0.5) * x + (a.y + 0.5) * y) * scale;
        const data = read({ width, height, transform: [ux * scale, nx * scale, uy * scale, ny * scale,
            origin(ux, uy), origin(nx, ny)] });
        const tracks = distantWindowTracks(data.subarray(4 * width * pad), width, height - pad, span);
        const light = (u: number, d: number) => {
            const x = Math.round(u) + pad, y = Math.round(d) + pad;
            if (x < 0 || x >= width || y < 0 || y >= height) return;
            const j = (y * width + x) * 4;
            const r = data[j], g = data[j + 1], b = data[j + 2];
            if (data[j + 3] < 200 || Math.max(r, g, b) - Math.min(r, g, b) > 30) return;
            return (r + g + b) / 3;
        };
        // Follow each ray from just inside the opening up to the far frame.
        // Text on the floor can interrupt some rays. A partition blocks all
        // of them, even if the room recognizer omitted that partition.
        const clear = (u: number, depth: number) => {
            const ray = (u - cameraU) / (depth - cameraDepth);
            const crossing = u - ray * depth;
            const far = at(u, depth);
            if (crossing <= 0 || crossing >= side || !inFrame(far) || intersects(eye, far, blockers)) return false;
            const inset = Math.min(pad, Math.round(span * 0.035));
            const explicit = intersects(at(crossing, -inset), at(crossing, inset), open);
            const base = light(crossing - ray * inset, -inset);
            if (base === undefined || base < 176 || !explicit && base > 244) return false;
            for (let d = -inset; d < depth - Math.max(3, span * 0.015); d++) {
                const tone = light(crossing + d * ray, d);
                if (tone === undefined || tone < 170 || Math.abs(tone - base) > 26) return false;
            }
            return true;
        };
        const viable = tracks.filter(t => {
            if (t.start < pad || t.end > side + pad || t.end - t.start < span * 0.28) return false;
            let count = 0;
            for (let j = 0; j < 21; j++) if (clear(t.start - pad + (t.end - t.start) * (j + 0.5) / 21, t.depth)) count++;
            return count >= 8;
        });
        if (viable.length !== 1) continue;
        const { start, end, depth } = viable[0];
        const left = start - pad, right = end - pad;
        const norm = (p: RoomPoint) => ({ x: p.x / image.width, y: p.y / image.height });
        const from = at(left, depth), to = at(right, depth);
        const valid = (p: RoomPoint) => p.x >= 0 && p.x <= image.width && p.y >= 0 && p.y <= image.height;
        if (!valid(from) || !valid(to)) continue;
        // Respect existing and manually removed spans, including a nearby
        // parallel rail or an explicit opening along either return wall.
        const overlaps = (p: RoomPoint, q: RoomPoint) => {
            const distance = planDistance(p, q);
            if (distance <= 1) return true;
            const x = (q.x - p.x) / distance, y = (q.y - p.y) / distance;
            return [...geometry.boundaries, ...removed, ...result].some(e => {
                const ends = [px(e.from), px(e.to)];
                if (ends.some(r => Math.abs((r.x - p.x) * y - (r.y - p.y) * x) > short * 0.05)) return false;
                const along = ends.map(r => (r.x - p.x) * x + (r.y - p.y) * y);
                return Math.min(distance, Math.max(...along)) - Math.max(0, Math.min(...along)) > 1;
            });
        };
        if (overlaps(from, to)) continue;
        result.push({ kind: "window", from: norm(from), to: norm(to) });
        // Extend a side wall only where the plan actually continues the
        // existing stroke to the far jamb. Never extrude the selection box.
        for (const [u, jamb, corner] of [[0, left, a], [side, right, b]] as const) {
            const farCorner = at(u, depth);
            if (!valid(farCorner)) continue;
            const ink = (x: number, d: number) => (light(x, d) ?? 255) < 166;
            const covered = (test: (t: number) => boolean) => {
                let count = 0;
                for (let j = 0; j < 24; j++) if (test((j + 0.5) / 24)) count++;
                return count >= 22;
            };
            if (Math.abs(jamb - u) > 1 && !overlaps(farCorner, at(jamb, depth)) && covered(t => {
                const x = jamb + (u - jamb) * t;
                return ink(x, depth) && ink(x, depth + Math.max(2, span * 0.012));
            })) result.push({ kind: "wall", from: norm(farCorner), to: norm(at(jamb, depth)) });
            const ends = walls.filter(w => Math.abs((w.to.x - w.from.x) * nx + (w.to.y - w.from.y) * ny)
                > planDistance(w.from, w.to) * 0.98).flatMap(w => [w.from, w.to])
                .filter(p => planDistance(corner, p) < short * 0.08).sort((p, q) => planDistance(corner, p) - planDistance(corner, q));
            if (!ends.length || overlaps(ends[0], farCorner)) continue;
            for (let delta = -pad; delta < pad - 2; delta++) {
                if (!covered(t => ink(u + delta, depth * t) && ink(u + delta + 2, depth * t))) continue;
                result.push({ kind: "wall", from: norm(ends[0]), to: norm(farCorner) });
                break;
            }
        }
    }
    return result;
}

export async function readAdjacentView(location: RoomLocation, camera: RoomCamera, geometry: RoomPerspective, image: RoomFrame & { url: string },
    frame: RoomFrame, signal: AbortSignal, edits?: OpeningEdit[]): Promise<Edge[]> {
    signal.throwIfAborted();
    if (location.origin === "cad" || !geometry.boundaries.length) return [];
    const original = new Image();
    original.crossOrigin = "anonymous";
    original.src = image.url;
    try {
        await original.decode();
        signal.throwIfAborted();
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) return [];
        return adjacentViewEdges(location, camera, geometry, image, frame, ({ width, height, transform }) => {
            canvas.width = width;
            canvas.height = height;
            context.setTransform(...transform);
            context.drawImage(original, 0, 0, image.width, image.height);
            return context.getImageData(0, 0, width, height).data;
        }, edits);
    } catch {
        // An unreadable bitmap should not disable an existing perspective.
        signal.throwIfAborted();
        return [];
    }
}
