import { dxfPointToImage, getDxfImageTransform, type DxfFloorPlan, type DxfOutline } from "./dxf-floor-plan";
import { refineFixtureTraces } from "./room-fixture-traces";
import type { InteriorRoomLayoutAnalysis, InteriorRoomLayoutResult } from "./interior-room-layout";

import { drawRoomCameraFan, roomCameraFan, type RoomFrame } from "./room-camera-frame";
import { doorSwingSamples } from "./room-swing-evidence";
import { openingProfiles } from "./room-opening-evidence";
import { seatOutlineSamples } from "./room-upholstery-evidence";
import { angledChairSamples } from "./room-angled-chair";
import { outlinedBoxes } from "./room-outlined-boxes";
import { needsOffsetWallCheck, recoverOffsetWalls } from "./room-offset-wall";
import type { chooseFirstRoomCamera } from "./room-auto-camera";

export type RoomPoint = { x: number; y: number };
export type RoomLayoutEdgeSample = { from: RoomPoint; to: RoomPoint; backEdge?: number; cushionCount?: number; footprint?: RoomPoint[]; insetFrame?: true;
    kind: "solid" | "continuous-floor" | "rails" | "swing" | "casework" | "panel-face" | "seat-outline" | "screen-strip" | "round" | "angled-chair" | "box" };
export type RoomCamera = { start: RoomPoint; end: RoomPoint; origin: "manual" | "plan" | "ai" };
export type RoomLocation = { floorPlanId: string; origin: "cad" | "manual" | "ai"; points: RoomPoint[]; approximate?: true };
export type RoomLocationAnnotation = { name: string; location: RoomLocation };

export function nearbyRoomAnnotations<T extends RoomLocationAnnotation>(location: RoomLocation, annotations: T[], image: { width: number; height: number }) {
    const bounds = roomLocationBounds(location);
    const maxGap = Math.min((bounds.right - bounds.left) * image.width, (bounds.bottom - bounds.top) * image.height) * 0.18;
    return annotations.map((annotation) => {
        const other = roomLocationBounds(annotation.location);
        const x = Math.max(bounds.left - other.right, other.left - bounds.right, 0) * image.width;
        const y = Math.max(bounds.top - other.bottom, other.top - bounds.bottom, 0) * image.height;
        return { annotation, gap: Math.hypot(x, y) };
    }).filter(({ gap }) => gap <= maxGap).sort((a, b) => a.gap - b.gap).slice(0, 6).map(({ annotation }) => annotation);
}
export type RoomLocationBounds = { left: number; top: number; right: number; bottom: number };
export type PlanLabel = { id: string; name: string; point: RoomPoint; span?: RoomPoint[]; outline?: RoomPoint[]; front?: string; structureKind?: "wall" | "open" };
export type RoomLocationReferenceOptions = { frame?: RoomFrame; preservePlanDetails?: boolean; fullPlan?: boolean; cropToRoom?: boolean; shortCameraArrow?: boolean; camera?: RoomCamera; cameraDetail?: { roomName: string; view?: string }; uploadMaxSide?: number; furnitureMarks?: PlanLabel[]; adjacentWindowPoints?: RoomPoint[]; passagePoints?: RoomPoint[] };

export function isRoomCameraValid(value: unknown): value is RoomCamera {
    if (!value || typeof value !== "object") return false;
    const { start, end, origin } = value as RoomCamera;
    return ["manual", "plan", "ai"].includes(origin) && [start, end].every((point) =>
        point && [point.x, point.y].every((coordinate) => Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1)
    ) && (start.x !== end.x || start.y !== end.y);
}

export function roomCameraGeometry(camera: RoomCamera, width: number, height: number, markerScale = Math.min(width, height)) {
    const start = { x: camera.start.x * width, y: camera.start.y * height };
    const end = { x: camera.end.x * width, y: camera.end.y * height };
    const angle = Math.atan2(end.y - start.y, end.x - start.x);
    const length = Math.min(markerScale * 0.035, Math.hypot(end.x - start.x, end.y - start.y) / 2);
    const wing = (offset: number) => ({ x: end.x - Math.cos(angle + offset) * length, y: end.y - Math.sin(angle + offset) * length });
    return { start, end, wings: [wing(0.5), wing(-0.5)], strokeWidth: markerScale * 0.006 };
}

export const roomCameraColor = "#ef4444";

export function normalizeRoomPolygon(value: unknown): RoomPoint[] | undefined {
    if (!Array.isArray(value)) return;
    const points: RoomPoint[] = [];
    for (const point of value) {
        if (!point || typeof point !== "object" || ![point.x, point.y].every((n) => typeof n === "number" && n >= 0 && n <= 1)) return;
        const last = points.at(-1);
        if (last?.x !== point.x || last?.y !== point.y) points.push({ x: point.x, y: point.y });
    }
    if (points.length > 1 && points[0].x === points.at(-1)?.x && points[0].y === points.at(-1)?.y) points.pop();
    if (!isRoomLocationValid({ floorPlanId: "", origin: "manual", points }, "")) return;
    const cross = (a: RoomPoint, b: RoomPoint, c: RoomPoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const within = (point: RoomPoint, a: RoomPoint, b: RoomPoint) => point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x)
        && point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y);
    for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        const c = points[(i + 2) % points.length];
        if (cross(a, b, c) === 0 && (within(c, a, b) || within(a, b, c))) return;
        for (let j = i + 2; j < points.length; j++) {
            if (i === 0 && j === points.length - 1) continue;
            const c = points[j], d = points[(j + 1) % points.length];
            const [abC, abD, cdA, cdB] = [cross(a, b, c), cross(a, b, d), cross(c, d, a), cross(c, d, b)];
            if ((abC * abD < 0 && cdA * cdB < 0) || (abC === 0 && within(c, a, b)) || (abD === 0 && within(d, a, b))
                || (cdA === 0 && within(a, c, d)) || (cdB === 0 && within(b, c, d))) return;
        }
    }
    return points;
}

export function isRoomLocationValid(location: RoomLocation | undefined, floorPlanId: string): location is RoomLocation {
    if (!location || location.floorPlanId !== floorPlanId || location.points.length < 3) return false;
    if (location.points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1)) return false;
    return Math.abs(location.points.reduce((sum, point, index) => {
        const next = location.points[(index + 1) % location.points.length];
        return sum + point.x * next.y - next.x * point.y;
    }, 0)) > 0;
}

export function locateCadRoom(plan: DxfFloorPlan, outline: DxfOutline, floorPlanId: string, width: number, height: number): RoomLocation {
    const transform = getDxfImageTransform(plan, width, height);
    const points = outline.points.map((point) => {
        const { x, y } = dxfPointToImage(point, transform);
        return { x: x / width, y: y / height };
    });
    return { floorPlanId, origin: "cad", points };
}

export function roomRectangle(a: RoomPoint, b: RoomPoint): RoomPoint[] {
    const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x), top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
    return [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
}

export function roomLocationBounds(location: Pick<RoomLocation, "points">): RoomLocationBounds {
    return {
        left: Math.min(...location.points.map(({ x }) => x)),
        top: Math.min(...location.points.map(({ y }) => y)),
        right: Math.max(...location.points.map(({ x }) => x)),
        bottom: Math.max(...location.points.map(({ y }) => y)),
    };
}

export function roomLabelPoint(points: RoomPoint[]): RoomPoint {
    const levels = [...new Set(points.map(({ y }) => y))].sort((a, b) => a - b);
    const centerY = (levels[0] + levels[levels.length - 1]) / 2;
    const centerX = (Math.min(...points.map(({ x }) => x)) + Math.max(...points.map(({ x }) => x))) / 2;
    let best = { x: centerX, y: centerY, width: 0 };
    for (let index = 1; index < levels.length; index++) {
        const y = (levels[index - 1] + levels[index]) / 2;
        const intersections = points.flatMap((a, i) => {
            const b = points[(i + 1) % points.length];
            return (a.y > y) === (b.y > y) ? [] : [a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y)];
        }).sort((a, b) => a - b);
        for (let i = 1; i < intersections.length; i += 2) {
            const left = intersections[i - 1], right = intersections[i];
            const width = Math.min(right - left, (levels[index] - levels[index - 1]) * 2);
            if (width > best.width) best = { x: (left + right) / 2, y, width };
        }
    }
    return { x: best.x, y: best.y };
}

export function roomCameraCrop(location: RoomLocation, camera: RoomCamera | undefined, width: number, height: number, margin = 0.5,
    adjacentPoints: RoomPoint[] = []) {
    const bounds = roomLocationBounds(location);
    const marginX = (bounds.right - bounds.left) * margin;
    const marginY = (bounds.bottom - bounds.top) * margin;
    const cameraX = camera ? [camera.start.x, camera.end.x] : [];
    const cameraY = camera ? [camera.start.y, camera.end.y] : [];
    // Include the window frame or passage beyond the opening without adding another
    // room-sized margin or shifting the crop on unrelated sides.
    const pad = Math.min((bounds.right - bounds.left) * width, (bounds.bottom - bounds.top) * height) * 0.11;
    let left = (Math.min(bounds.left, ...cameraX) - marginX) * width;
    let top = (Math.min(bounds.top, ...cameraY) - marginY) * height;
    let right = (Math.max(bounds.right, ...cameraX) + marginX) * width;
    let bottom = (Math.max(bounds.bottom, ...cameraY) + marginY) * height;
    for (const p of adjacentPoints) {
        left = Math.min(left, p.x * width - pad);
        top = Math.min(top, p.y * height - pad);
        right = Math.max(right, p.x * width + pad);
        bottom = Math.max(bottom, p.y * height + pad);
    }
    return {
        left: Math.max(0, Math.floor(left)), top: Math.max(0, Math.floor(top)),
        right: Math.min(width, Math.ceil(right)), bottom: Math.min(height, Math.ceil(bottom)),
    };
}

// All hints use the same unannotated crop coordinates. A box is a pair of
// opposite corners, not an instruction to create an object.
function planDetailHints(data: Uint8ClampedArray, width: number, height: number, points: RoomPoint[], span: number, winding: number,
    seats: RoomLayoutEdgeSample[]) {
    const hints: RoomLayoutEdgeSample[] = [];
    if (span < 120) return hints;
    const ink = (x: number, y: number) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return false;
        const i = (y * width + x) * 4;
        return data[i] + data[i + 1] + data[i + 2] < 600 && Math.abs(data[i] - data[i + 2]) < 40;
    };
    const normalized = ({ x, y }: RoomPoint) => ({ x: x / width, y: y / height });
    for (const [index, start] of points.entries()) {
        const end = points[(index + 1) % points.length];
        const dx = end.x - start.x, dy = end.y - start.y, length = Math.hypot(dx, dy);
        if (length < span * 0.4 || Math.min(Math.abs(dx), Math.abs(dy)) > 2) continue;
        const at = (t: number, depth: number) => ({ x: Math.round(start.x + t * dx - winding * dy / length * depth),
            y: Math.round(start.y + t * dy + winding * dx / length * depth) });
        const marked = (t: number, depth: number) => {
            const p = at(t, depth);
            return ink(p.x, p.y);
        };
        const runs: { depth: number; hit: number }[] = [];
        const n = Math.min(Math.round(length), 240);
        const min = -Math.round(span * 0.11);
        for (let d = min; d <= span * 0.22; d++) {
            let hits = 0;
            for (let j = 0; j < n; j++) {
                if (!marked((j + 0.5) / n, d)) continue;
                hits++;
            }
            if (hits >= n * 0.46) runs.push({ depth: d, hit: hits / n });
        }
        // A thin closed rectangle inside a wider shallow run opposite a
        // recognized sofa deserves a second look. A viewing cone or the
        // long run by itself cannot establish a TV or a TV cabinet.
        const front = runs.find(r => r.hit >= 0.8 && r.depth > span * 0.05 && r.depth < span * 0.16);
        const facing = seats.filter(s => {
            const inward = [{ x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }, { x: 1, y: 0 }][s.backEdge ?? -1];
            return inward && (inward.x * dy - inward.y * dx) * winding > length * 0.99;
        });
        if (front && facing.length === 1 && runs.some(r => r.hit > 0.85 && Math.abs(r.depth) <= span * 0.025)) {
            const sofa = facing[0];
            const cx = (sofa.from.x + sofa.to.x) * width / 2, cy = (sofa.from.y + sofa.to.y) * height / 2;
            const u = Math.round(((cx - start.x) * dx + (cy - start.y) * dy) / length);
            const lines: { a: number; b: number; d: number }[] = [];
            for (let d = 1; d < front.depth - 1; d++) {
                if (u < 1 || u >= length || !marked(u / length, d)) continue;
                let a = u, b = u;
                while (a > 0 && marked((a - 1) / length, d)) a--;
                while (b < length && marked((b + 1) / length, d)) b++;
                if (b - a >= span * 0.18 && b - a <= Math.min(span * 0.75, length * 0.7)) lines.push({ a, b, d });
            }
            const last = lines.at(-1);
            const first = last && lines.find(line => Math.abs(line.a - last.a) + Math.abs(line.b - last.b) <= 5);
            if (first && last && last.d - first.d >= 4 && last.d - first.d < (first.b - first.a) * 0.09
                && [first.a, first.b].every(x => [-2, -1, 0, 1, 2].some(delta =>
                    marked((x + delta) / length, (first.d + last.d) / 2)))) {
                hints.push({ kind: "screen-strip", from: normalized(at(first.a / length, first.d)),
                    to: normalized(at(last.b / length, last.d)) });
                hints.push({ kind: "casework", from: normalized(start), to: normalized(at(1, front.depth)) });
                continue;
            }
        }
        const face = runs.filter((r) => r.hit >= 0.7 && r.depth >= span * 0.08).at(-1);
        if (!face || !runs.some((r) => r.hit > 0.85 && Math.abs(r.depth) <= span * 0.02)
            || length / face.depth < 3 || !runs.some((r) => r.depth > face.depth * 0.25 && r.depth < face.depth * 0.8)) continue;
        // Repeated diagonals or shelf breaks must cross the space between
        // the long edges. A plain band against a wall is ambiguous.
        const breaks = [0.2, 0.32, 0.44].filter((fraction) => {
            let count = 0, previous = false;
            for (let j = 0; j < length; j++) {
                const current = marked(j / length, face.depth * fraction);
                if (current && !previous) count++;
                previous = current;
            }
            return count >= 4;
        });
        if (breaks.length >= 2) {
            const faceInk = (j: number) => marked(j / n, face.depth);
            let first = 0, last = n;
            while (first < last && !(faceInk(first) && faceInk(first + 1) && faceInk(first + 2))) first++;
            while (last > first && !(faceInk(last) && faceInk(last - 1) && faceInk(last - 2))) last--;
            if (last - first > n * 0.6) hints.push({ kind: "casework", from: normalized(at(first / n, 0)), to: normalized(at(last / n, face.depth)) });
        }
    }
    // A small ring with internal detail can pin an already identified lamp.
    // Bound the scan and ignore text, isolated circles and large components.
    const bounds = roomLocationBounds({ points });
    const left = Math.round(bounds.left), top = Math.round(bounds.top);
    const w = Math.round(bounds.right) - left, h = Math.round(bounds.bottom) - top;
    if (w * h > 700000) return hints;
    const visited = new Uint8Array(w * h);
    const stack: number[] = [];
    const enqueue = (x: number, y: number) => {
        if (x < 0 || x >= w || y < 0 || y >= h || visited[y * w + x]) return;
        visited[y * w + x] = 1;
        if (ink(x + left, y + top)) stack.push(y * w + x);
    };
    let checked = 0;
    for (let i = 0; i < visited.length && hints.length < 12 && checked < 40; i++) {
        if (visited[i]) continue;
        enqueue(i % w, Math.floor(i / w));
        let x0 = w, x1 = 0, y0 = h, y1 = 0;
        while (stack.length) {
            const cur = stack.pop()!, x = cur % w, y = Math.floor(cur / w);
            x0 = Math.min(x0, x); x1 = Math.max(x1, x);
            y0 = Math.min(y0, y); y1 = Math.max(y1, y);
            for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) enqueue(xx, yy);
        }
        const diameter = Math.min(x1 - x0, y1 - y0);
        if (diameter < Math.max(14, span * 0.04) || Math.max(x1 - x0, y1 - y0) > Math.min(diameter * 1.4, span * 0.15)) continue;
        checked++;
        const midX = left + Math.round((x0 + x1) / 2), midY = top + Math.round((y0 + y1) / 2);
        const ring = (x: number, y: number, radius: number) => {
            let count = 0;
            for (let a = 0; a < 24; a++) {
                const dx = Math.cos(a * Math.PI / 12), dy = Math.sin(a * Math.PI / 12);
                if ([-1, 0, 1].some((d) => ink(Math.round(x + (radius + d) * dx), Math.round(y + (radius + d) * dy)))) count++;
            }
            return count;
        };
        let best: { x: number; y: number; r: number; score: number } | undefined;
        const shift = Math.min(4, Math.round(diameter * 0.1));
        for (let y = midY - shift; y <= midY + shift; y++) for (let x = midX - shift; x <= midX + shift; x++) {
            for (let r = Math.round(diameter / 2); r >= diameter * 0.38; r--) {
                const score = ring(x, y, r);
                if (score < 20 || score <= (best?.score ?? 0) || ring(x, y, r * 0.45) < 9 || ring(x, y, r * 0.75) > 15) continue;
                best = { x, y, r, score };
            }
        }
        if (best) {
            const { x, y, r } = best;
            hints.push({ kind: "round", from: normalized({ x: x - r, y: y - r }), to: normalized({ x: x + r, y: y + r }) });
        }
    }
    return hints;
}

export function sampleRoomEdges(context: CanvasRenderingContext2D, points: RoomPoint[], openingsOnly = false): RoomLayoutEdgeSample[] {
    const { width, height } = context.canvas;
    const { data } = context.getImageData(0, 0, width, height);
    const pixels = points.map(({ x, y }) => ({ x: x * width, y: y * height }));
    const bounds = roomLocationBounds({ points: pixels });
    const shortSide = Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top);
    if (shortSide < 45) return [];
    const wallThickness = Math.max(3, Math.round(shortSide * 0.014));
    const winding = Math.sign(pixels.reduce((area, point, i) => {
        const next = pixels[(i + 1) % pixels.length];
        return area + point.x * next.y - next.x * point.y;
    }, 0));
    const pixel = (x: number, y: number) => {
        const col = Math.round(x), row = Math.round(y);
        if (col < 0 || col >= width || row < 0 || row >= height) return;
        const i = (row * width + col) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        return { light: (r + g + b) / 3, chroma: Math.max(r, g, b) - Math.min(r, g, b) };
    };
    const edgeSamples: RoomLayoutEdgeSample[] = [];
    const whiteGaps: RoomLayoutEdgeSample[] = [];
    const profiles = openingProfiles(data, width, height, pixels, shortSide, winding);
    const swings = doorSwingSamples(data, width, height, pixels, shortSide, winding);
    if (openingsOnly) return [...swings, ...profiles];
    pixels.forEach((from, i) => {
        const to = pixels[(i + 1) % pixels.length];
        const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
        if (length < shortSide * 0.14) return;
        const bins = Math.min(40, Math.max(12, Math.round(length / 4)));
        const tracks = profiles.flatMap(({ kind, from: p, to: q, insetFrame }) => {
            if (kind !== "rails") return [];
            const ends = [p, q].map(({ x, y }) => ({ x: x * width - from.x, y: y * height - from.y }));
            if (ends.some(({ x, y }) => Math.abs(dx * y - dy * x) > length)) return [];
            const [a, b] = ends.map(({ x, y }) => (x * dx + y * dy) / length ** 2).sort((a, b) => a - b);
            return [{ a, b, insetFrame }];
        });
        const reach = Math.min(80, Math.max(8, Math.round(shortSide * 0.11)));
        const point = (t: number, offset: number) => ({ x: from.x + dx * t - dy / length * offset, y: from.y + dy * t + dx / length * offset });
        const classes = Array.from({ length: bins }, (_, bin) => {
            const t = (bin + 0.5) / bins;
            if (tracks.some(({ a, b }) => t >= a && t <= b)) return;
            const strip = Array.from({ length: reach * 2 + 1 }, (_, j) => {
                const { x, y } = point(t, j - reach);
                return pixel(x, y);
            });
            let nearestWall: { offset: number; distance: number } | undefined;
            const strokes: number[] = [];
            for (let j = 0; j < strip.length;) {
                if ((strip[j]?.light ?? 255) >= 155) { j++; continue; }
                const start = j;
                while (j < strip.length && (strip[j]?.light ?? 255) < 155) j++;
                const ink = strip.slice(start, j);
                const darkPixels = ink.filter((color) => color && color.light < 95).length;
                const grayFillPixels = ink.filter((color) => color && color.chroma < 35 && color.light >= 105 && color.light <= 155).length;
                if (ink.every((color) => color && color.chroma < 35)) strokes.push((start + j - 1) / 2 - reach);
                const outlinedFill = darkPixels >= 2 && ink.length >= wallThickness * 2
                    && grayFillPixels >= Math.max(6, wallThickness * 2);
                if (darkPixels < wallThickness && !outlinedFill) continue;
                const inside = strip[winding > 0 ? j : start - 1];
                if (!inside || inside.light < 115) continue;
                const low = start - reach, high = j - 1 - reach;
                const distance = low <= 0 && high >= 0 ? 0 : Math.min(Math.abs(low), Math.abs(high));
                const offset = outlinedFill
                    ? low <= 0 && high >= 0 ? 0 : Math.abs(low) < Math.abs(high) ? low : high
                    : winding > 0 ? high : low;
                if (!nearestWall || distance < nearestWall.distance) nearestWall = { distance, offset };
            }
            if (nearestWall) return { kind: "solid" as const, offset: nearestWall.offset };
            // Outlined walls have a pair of strokes with the wall thickness
            // OUTSIDE the room. Repeated, evenly spaced rails fit a window.
            if (winding < 0) strokes.reverse();
            const close = Math.max(2, shortSide * 0.04);
            const candidates = strokes.flatMap((inner, i) => {
                if (i === 0 || Math.abs(inner) > close) return [];
                const gap = Math.abs(inner - strokes[i - 1]);
                if (gap < Math.max(3, shortSide * 0.018) || gap > shortSide * 0.1) return [];
                const repeats = [strokes[i - 2], strokes[i + 1]].some((other, index) =>
                    Math.abs(Math.abs(other - (index ? inner : strokes[i - 1])) - gap) < Math.max(1.5, gap * 0.22));
                return repeats ? [] : [inner];
            });
            if (candidates.length) return { kind: "solid" as const,
                offset: candidates.sort((a, b) => Math.abs(a) - Math.abs(b))[0] };
            const center = strip.slice(reach - Math.ceil(close), reach + Math.ceil(close) + 1);
            if (center.every((color) => color && color.light >= 238 && color.chroma < 16)) {
                return { kind: "white" as const, offset: 0 };
            }
            if (strokes.some((offset) => Math.abs(offset) <= close)) return;
            const inside = strip[0], outside = strip.at(-1);
            if (!inside || !outside || inside.light < 145 || inside.light > 238 || inside.chroma > 24
                || Math.abs(inside.light - outside.light) > 14 || outside.chroma > 24) return;
            const floorCount = strip.filter((color) => color && color.chroma <= 30 && Math.abs(color.light - inside.light) <= 18).length;
            // Ignore a few thin drawing strokes while requiring matching floor on both sides.
            if (floorCount >= strip.length * 0.88) return { kind: "continuous-floor" as const, offset: 0 };
        });
        // Bridge a crossing stroke, never a door-sized gap.
        for (let j = 1; j + 1 < bins; j++) {
            const a = classes[j - 1];
            const current = classes[j];
            if (!a || (current?.kind === a.kind && Math.abs(current.offset - a.offset) <= 1)) continue;
            for (let k = j + 1; k < bins && (k - j) * length / bins < shortSide * 0.045; k++) {
                const b = classes[k];
                const crossed = classes[k - 1];
                if (crossed && crossed.kind !== a.kind) break;
                if (a.kind === b?.kind && Math.abs(a.offset - b.offset) <= 1) {
                    classes.fill(a, j, k);
                    break;
                }
            }
        }
        let start = 0;
        while (start < bins) {
            const sample = classes[start];
            let end = start + 1;
            while (end < bins && classes[end]?.kind === sample?.kind
                && Math.abs((classes[end]?.offset ?? 0) - (sample?.offset ?? 0)) <= Math.max(2, wallThickness * 0.6)) end++;
            const doorJamb = sample?.kind === "solid" && (start === 0 || end === bins) && swings.some(opening => {
                const p = point((start === 0 ? end : start) / bins, sample.offset);
                return [opening.from, opening.to].some(q => Math.hypot(p.x - q.x * width, p.y - q.y * height) < shortSide * 0.035);
            });
            // Retain narrow piers by an inset window. Its measured cap
            // is more precise than the midpoint of the last wall bin.
            const adjoining = (t: number, key: "a" | "b") => sample?.kind === "solid" && end - start >= 2
                && t > 0 && t < 1 && Math.abs(sample.offset) < shortSide * 0.035
                ? tracks.find(track => track.insetFrame && track.a > 0 && track.b < 1
                    && Math.abs(track[key] - t) * length < shortSide * 0.035)?.[key]
                : undefined;
            const after = adjoining(start / bins, "b"), before = adjoining(end / bins, "a");
            const jamb = doorJamb || after !== undefined || before !== undefined;
            if (sample && (jamb || end - start >= (sample.kind === "solid" ? Math.max(4, Math.ceil(bins * 0.14)) : 4))) {
                const offsets = classes.slice(start, end).flatMap((entry) => entry ? [entry.offset] : []).sort((a, b) => a - b);
                const offset = jamb ? 0 : offsets[Math.floor(offsets.length / 2)];
                const normalized = (t: number) => {
                    const { x, y } = point(t, offset);
                    return { x: Math.max(0, Math.min(1, x / width)), y: Math.max(0, Math.min(1, y / height)) };
                };
                const ends = { from: normalized(after ?? start / bins), to: normalized(before ?? end / bins) };
                if (sample.kind === "white") {
                    if ((end - start) / bins * length >= shortSide * 0.14) whiteGaps.push({ ...ends, kind: "continuous-floor" });
                } else edgeSamples.push({ ...ends, kind: sample.kind });
            }
            start = end;
        }
    });
    // A white page by itself gives no evidence for an opening.
    if (edgeSamples.some(({ kind }) => kind === "solid")) edgeSamples.push(...whiteGaps);
    const seats = seatOutlineSamples(data, width, height, pixels, shortSide);
    const details = planDetailHints(data, width, height, pixels, shortSide, winding, seats);
    const chairs = angledChairSamples(data, width, height, pixels, shortSide).map(({ footprint, backEdge }) => ({
        kind: "angled-chair" as const, from: footprint[0], to: footprint[2], footprint, backEdge,
    }));
    const boxes = outlinedBoxes(data, width, height, pixels, shortSide);
    // Use the same capped track spans here and when excluding windows from
    // wall sampling. A solid pier also contains ink on every rail scanline.
    return [...edgeSamples, ...swings, ...profiles, ...details, ...seats, ...chairs, ...boxes].slice(0, 64);
}

export function mapPlanLabel(mark: PlanLabel, transform: (point: RoomPoint) => RoomPoint): PlanLabel {
    return { ...mark, point: transform(mark.point), span: mark.span?.map(transform), outline: mark.outline?.map(transform) };
}

export function labelFurniture(plan: HTMLCanvasElement, marks: PlanLabel[], maxSide: number, fontScale = 0.032) {
    // Work in crop pixels. Labels sit outside the floor plan; only the pointer reaches the symbol.
    const sheet = document.createElement("canvas");
    const ctx = sheet.getContext("2d");
    if (!ctx) throw new Error("无法创建家具标注图。");
    const size = Math.max(11, Math.round(Math.min(plan.width, plan.height) * fontScale));
    const row = size * 1.6;
    const font = `600 ${size}px sans-serif`;
    ctx.font = font;
    const sides = [marks.filter(({ point }) => point.x < plan.width / 2), marks.filter(({ point }) => point.x >= plan.width / 2)];
    const label = (mark: PlanLabel) => mark.id + " " + mark.name;
    const margins = sides.map((side) => side.length ? Math.min(size * 13, Math.max(...side.map((m) => ctx.measureText(label(m)).width))) + size * 1.5 : 0);
    const width = margins[0] + plan.width + margins[1];
    const height = Math.max(plan.height, row * (Math.max(sides[0].length, sides[1].length) + 1));
    const scale = Math.min(1, maxSide / Math.max(width, height));
    sheet.width = Math.max(1, Math.ceil(width * scale));
    sheet.height = Math.max(1, Math.ceil(height * scale));
    ctx.scale(scale, scale);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    const offsetY = (height - plan.height) / 2;
    ctx.drawImage(plan, margins[0], offsetY);
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.fillStyle = ctx.strokeStyle = "#00776e";
    ctx.lineWidth = Math.max(1, size * 0.085);
    ctx.save();
    ctx.translate(margins[0], offsetY);
    ctx.beginPath();
    ctx.rect(0, 0, plan.width, plan.height);
    ctx.clip();
    ctx.lineJoin = "round";
    for (const { outline, front, point } of marks) {
        if (!outline || outline.length < 3) continue;
        ctx.beginPath();
        for (const p of outline) ctx.lineTo(p.x, p.y);
        ctx.closePath();
        ctx.fillStyle = "rgba(0,137,125,0.12)";
        ctx.fill();
        ctx.stroke();
        if (!front) continue;
        const { left, right, top, bottom } = roomLocationBounds({ points: outline });
        const length = Math.min(size, (right - left) * 0.42, (bottom - top) * 0.42);
        if (length < 6) continue;
        const dx = Number(front.includes("右")) - Number(front.includes("左"));
        const dy = Number(front.includes("下")) - Number(front.includes("上"));
        if (!dx && !dy) continue;
        ctx.save();
        ctx.translate(point.x, point.y);
        ctx.rotate(Math.atan2(dy, dx));
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(length, 0);
        ctx.moveTo(length * 0.55, length * -0.32);
        ctx.lineTo(length, 0);
        ctx.lineTo(length * 0.55, length * 0.32);
        ctx.stroke();
        ctx.restore();
    }
    ctx.restore();
    const labels: Array<{ id: string; left: number; top: number; width: number; height: number }> = [];
    sides.forEach((side, s) => {
        side.sort((a, b) => a.point.y - b.point.y);
        let previous = -row;
        side.forEach((mark, index) => {
            const x = margins[0] + mark.point.x, y = offsetY + mark.point.y;
            const labelY = Math.min(height - row * (side.length - index - 0.5), Math.max(row / 2, previous + row, y));
            previous = labelY;
            ctx.strokeStyle = ctx.fillStyle = mark.structureKind === "wall" ? "#1d4ed8" : mark.structureKind === "open" ? "#0f766e"
                : mark.span ? "#9a4519" : "#00776e";
            if (mark.span?.length === 2) {
                ctx.save();
                if (mark.structureKind) ctx.lineWidth *= 2;
                if (mark.structureKind === "open") ctx.setLineDash([size * 0.4, size * 0.22]);
                ctx.beginPath();
                ctx.moveTo(margins[0] + mark.span[0].x, offsetY + mark.span[0].y);
                ctx.lineTo(margins[0] + mark.span[1].x, offsetY + mark.span[1].y);
                ctx.stroke();
                ctx.restore();
            }
            labels.push({ id: mark.id, left: s ? (width - margins[s]) / width : 0, top: (labelY - row / 2) / height, width: margins[s] / width, height: row / height });
            const edge = s ? margins[0] + plan.width : margins[0];
            const end = edge + (s ? 1 : -1) * size * 0.4;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(edge, labelY);
            ctx.lineTo(end, labelY);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(x, y, size * 0.16, 0, Math.PI * 2);
            ctx.fill();
            ctx.textAlign = s ? "left" : "right";
            ctx.fillText(label(mark), end + (s ? 1 : -1) * size * 0.25, labelY, margins[s] - size);
        });
    });
    return { sheet, labels, plan: { left: margins[0] / width, top: offsetY / height, width: plan.width / width, height: plan.height / height } };
}

export async function createRoomLocationReference(url: string, location: RoomLocation, signal: AbortSignal, label?: string, annotations: RoomLocationAnnotation[] = [], options: RoomLocationReferenceOptions = {}): Promise<string> {
    return (await drawRoomLocationReference(url, location, signal, label, annotations, options)).imageDataUrl;
}

export function createRoomLayoutAnalysisReference(url: string, location: RoomLocation, signal: AbortSignal, camera?: RoomCamera, fullPlan = false) {
    // Leave a strip outside the room for wall thickness, swings and adjacent openings.
    // The camera endpoints and the room share the crop and its inverse transform.
    return drawRoomLocationReference(url, location, signal, undefined, [], { preservePlanDetails: true, camera, fullPlan, cropToRoom: !fullPlan && location.origin !== "cad" }, "layout");
}

// Old furniture-only records can be checked locally, without invalidating
// other rooms or sending the inventory through recognition again.
export async function checkCachedRoomWalls(url: string, location: RoomLocation, analysis: InteriorRoomLayoutAnalysis, signal: AbortSignal) {
    if (!needsOffsetWallCheck(location, analysis)) return analysis;
    try {
        // Reuse the analysis crop and the door/window veto, without tracing
        // furniture or enlarging and encoding a new model input.
        const reference = await drawRoomLocationReference(url, location, signal, undefined, [], { cropToRoom: true }, "walls");
        signal.throwIfAborted();
        return reference.recoverPlanWalls(analysis);
    } catch {
        signal.throwIfAborted();
        return analysis;
    }
}

async function drawRoomLocationReference(url: string, location: RoomLocation, signal: AbortSignal, label: string | undefined,
    annotations: RoomLocationAnnotation[], options: RoomLocationReferenceOptions, analysisMode?: "layout" | "walls") {
    const forAnalysis = analysisMode !== undefined;
    signal.throwIfAborted();
    if (!isRoomLocationValid(location, location.floorPlanId)) throw new Error("请先确认房间在当前户型图中的位置。");
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    try { await image.decode(); }
    catch { signal.throwIfAborted(); throw new Error("无法读取户型图，请重新选择图片后生成。"); }
    signal.throwIfAborted();
    const { naturalWidth: width, naturalHeight: height } = image;
    const camera = options.camera;
    const detail = camera ? options.cameraDetail : undefined;
    const local = !options.fullPlan && (Boolean(detail) || forAnalysis || options.cropToRoom);
    const cleanLocalPlan = Boolean(local && options.cropToRoom && options.shortCameraArrow && !forAnalysis);
    const crop = local ? roomCameraCrop(location, camera, width, height, cleanLocalPlan ? 0.25 : options.cropToRoom ? 0.16 : undefined,
        forAnalysis ? undefined : options.adjacentWindowPoints ?? options.passagePoints) : { left: 0, top: 0, right: width, bottom: height };
    const cropWidth = crop.right - crop.left, cropHeight = crop.bottom - crop.top;
    const markerScale = Math.min(cropWidth, cropHeight);
    const fontSize = Math.max(12, Math.round(markerScale * 0.035));
    const headerHeight = detail ? fontSize * (detail.view ? 3 : 2) : 0;
    const canvas = document.createElement("canvas");
    const compressed = forAnalysis || options.uploadMaxSide !== undefined;
    const maxSide = options.uploadMaxSide ?? (local ? 1600 : 2048);
    const scale = compressed ? Math.min(1, maxSide / Math.max(cropWidth, cropHeight + headerHeight)) : 1;
    canvas.width = Math.max(1, Math.round(cropWidth * scale));
    canvas.height = Math.max(1, Math.round((cropHeight + headerHeight) * scale));
    const context = canvas.getContext("2d");
    if (!context || !width || !height) throw new Error("无法创建房间定位参考图。");
    if (compressed) {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.imageSmoothingQuality = "high";
    }
    context.save();
    context.scale(canvas.width / cropWidth, canvas.height / (cropHeight + headerHeight));
    context.translate(-crop.left, headerHeight - crop.top);
    context.drawImage(image, 0, 0);
    const drawLocation = (item: RoomLocation, text: string | undefined, active: boolean) => {
        context.beginPath();
        item.points.forEach(({ x, y }, index) => {
            if (index === 0) context.moveTo(x * width, y * height);
            else context.lineTo(x * width, y * height);
        });
        context.closePath();
        context.fillStyle = active ? `rgba(37,99,235,${options.preservePlanDetails ? 0.05 : 0.22})` : `rgba(14,165,233,${options.preservePlanDetails ? 0.015 : 0.08})`;
        context.strokeStyle = active ? "#2563eb" : "#0e7490";
        context.lineWidth = active ? options.preservePlanDetails ? 2.5 : 4 : options.preservePlanDetails ? 1.5 : 3;
        context.fill(); context.stroke();
        if ((detail && !options.fullPlan) || !text?.trim()) return;
        const left = Math.min(...item.points.map(({ x }) => x)) * width;
        const top = Math.min(...item.points.map(({ y }) => y)) * height;
        const fontSize = Math.max(options.preservePlanDetails ? 12 : 16, Math.round(Math.min(width, height) * (options.preservePlanDetails ? 0.019 : 0.026)));
        const padding = Math.max(5, Math.round(fontSize * 0.35));
        context.font = `600 ${fontSize}px sans-serif`;
        const textWidth = context.measureText(text.trim()).width;
        const labelWidth = textWidth + padding * 2;
        const labelHeight = fontSize + padding * 2;
        const x = Math.max(0, Math.min(cropWidth - labelWidth, left));
        const y = Math.max(labelHeight, top);
        context.fillStyle = active ? `rgba(37,99,235,${options.preservePlanDetails ? 0.78 : 0.94})` : `rgba(14,116,144,${options.preservePlanDetails ? 0.68 : 0.94})`;
        context.fillRect(x, y - labelHeight, labelWidth, labelHeight);
        context.fillStyle = "#ffffff";
        context.textBaseline = "middle";
        context.fillText(text.trim(), x + padding, y - labelHeight / 2);
    };
    if (!forAnalysis && !cleanLocalPlan) drawLocation(location, label, true);
    annotations.filter((item) => (options.fullPlan || item.name !== label) && isRoomLocationValid(item.location, location.floorPlanId)).forEach((item) => drawLocation(item.location, item.name, false));
    if (!forAnalysis && camera && (detail || camera.origin !== "plan")) {
        const dx = camera.end.x - camera.start.x, dy = camera.end.y - camera.start.y;
        const scale = options.shortCameraArrow ? Math.min(1, markerScale * 0.12 / Math.hypot(dx * width, dy * height)) : 1;
        const marker = { ...camera, end: { x: camera.start.x + dx * scale, y: camera.start.y + dy * scale } };
        const { start, end, wings, strokeWidth } = roomCameraGeometry(marker, width, height, markerScale);
        if (options.frame) drawRoomCameraFan(context, roomCameraFan(camera, { width, height }, options.frame), strokeWidth * 0.35);
        context.beginPath();
        context.moveTo(start.x, start.y);
        context.lineTo(end.x, end.y);
        for (const wing of wings) {
            context.moveTo(wing.x, wing.y);
            context.lineTo(end.x, end.y);
        }
        context.lineCap = "round";
        context.strokeStyle = "#ffffff";
        context.lineWidth = strokeWidth * 1.6;
        context.stroke();
        context.strokeStyle = roomCameraColor;
        context.lineWidth = strokeWidth;
        context.stroke();
        context.beginPath();
        context.arc(start.x, start.y, strokeWidth, 0, Math.PI * 2);
        context.fillStyle = roomCameraColor;
        context.fill();
    }
    context.restore();
    if (detail) {
        context.scale(canvas.width / cropWidth, canvas.height / (cropHeight + headerHeight));
        const label = `${detail.roomName} · 红点为相机，红箭头为取景方向`;
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, cropWidth, headerHeight);
        context.fillStyle = "#b91c1c";
        context.font = `600 ${fontSize}px sans-serif`;
        context.textBaseline = "middle";
        context.fillText(label, fontSize / 2, fontSize, Math.max(1, cropWidth - fontSize));
        if (detail.view) context.fillText(detail.view, fontSize / 2, fontSize * 2.2, Math.max(1, cropWidth - fontSize));
    }
    try {
        const toReferencePoint = (point: RoomPoint): RoomPoint => local
            ? { x: (point.x * width - crop.left) / cropWidth, y: (point.y * height - crop.top) / cropHeight } : point;
        const toCanvas = (p: RoomPoint) => ({ x: (p.x * width - crop.left) * canvas.width / cropWidth,
            y: (p.y * height - crop.top + headerHeight) * canvas.height / (cropHeight + headerHeight) });
        let output = options.furnitureMarks?.length ? labelFurniture(canvas, options.furnitureMarks.map((mark) => mapPlanLabel(mark, toCanvas)), maxSide).sheet : canvas;
        // Enlarge small raster crops before JPEG encoding. Keep all line
        // sampling and transforms on the original, unresampled canvas.
        if (analysisMode === "layout" && local && location.origin !== "cad" && Math.max(canvas.width, canvas.height) < 768) {
            const zoom = Math.min(3, 768 / Math.max(canvas.width, canvas.height));
            const enlarged = document.createElement("canvas");
            enlarged.width = Math.round(canvas.width * zoom);
            enlarged.height = Math.round(canvas.height * zoom);
            const draw = enlarged.getContext("2d");
            if (draw) {
                draw.imageSmoothingQuality = "high";
                draw.drawImage(canvas, 0, 0, enlarged.width, enlarged.height);
                output = enlarged;
            }
        }
        const roomPoints = location.points.map(toReferencePoint);
        const edgeSamples = forAnalysis ? sampleRoomEdges(context, roomPoints, analysisMode === "walls") : undefined;
        const checkWalls = forAnalysis && !edgeSamples?.some(s => s.kind === "rails" || s.kind === "swing");
        const toPlanPoint = (point: RoomPoint): RoomPoint => local
            ? { x: (point.x * cropWidth + crop.left) / width, y: (point.y * cropHeight + crop.top) / height } : point;
        return {
            imageDataUrl: analysisMode === "walls" ? "" : compressed ? output.toDataURL("image/jpeg", 0.9) : output.toDataURL("image/png"),
            imageAspect: output.width / output.height,
            edgeSamples,
            recoverPlanWalls: (analysis: InteriorRoomLayoutAnalysis) => checkWalls
                ? recoverOffsetWalls(analysis, location, context, roomPoints, toPlanPoint) : analysis,
            refineFixtures: (layout: InteriorRoomLayoutResult, settings?: { preserveStructure?: boolean; chooseCamera?: typeof chooseFirstRoomCamera; frame?: RoomFrame }) => {
                if (!forAnalysis) return layout;
                const refined = refineFixtureTraces(layout, context, roomPoints, edgeSamples);
                if (!checkWalls || settings?.preserveStructure) return refined;
                const corrected = recoverOffsetWalls(refined, location, context, roomPoints);
                if (!settings?.chooseCamera || camera) return corrected;
                // Verify the standing area on the unmarked original crop, including
                // strokes that may be absent from the recognized inventory.
                let ink: Uint8ClampedArray | undefined;
                const clearFloor = (p: RoomPoint, radius: number) => {
                    ink ??= context.getImageData(0, 0, canvas.width, canvas.height).data;
                    for (let y = Math.ceil(p.y - radius); y <= p.y + radius; y++) {
                        for (let x = Math.ceil(p.x - radius); x <= p.x + radius; x++) {
                            if ((x - p.x) ** 2 + (y - p.y) ** 2 > radius ** 2) continue;
                            if (x < 0 || x >= canvas.width || y < 0 || y >= canvas.height) return false;
                            const i = (y * canvas.width + x) * 4;
                            if (ink[i] + ink[i + 1] + ink[i + 2] < 3 * 155) return false;
                        }
                    }
                    return true;
                };
                return settings.chooseCamera(corrected, { ...location, points: roomPoints }, canvas,
                    settings.frame ?? { width: 1, height: 1 }, clearFloor);
            },
            toReferencePoint,
            toPlanPoint,
        };
    }
    catch { throw new Error("户型图不允许生成定位参考，请重新上传为本地图片。"); }
}
