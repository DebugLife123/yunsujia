import type { InteriorWorkflowRoom } from "../interior-workflow-persistence";
import { isRoomCameraValid, isRoomLocationValid, normalizeRoomPolygon, type RoomLocation } from "../room-location";
import { planDistance, pointInPlanPolygon, type PlanEntity, type PlanPoint, type PlanWall } from "./layout";

type RoomGeometry = Pick<InteriorWorkflowRoom, "camera" | "layoutAnalysis" | "furniturePlan" | "furniturePlanSource" | "resultAssetId">
    & { location: RoomLocation };
export type RoomGeometryChange = { roomId: string; before: RoomGeometry; after: RoomGeometry };
export type WallRoomContext = { rooms: InteriorWorkflowRoom[]; floorPlanId: string; width: number; height: number };

export function changeRoomBoundary(room: InteriorWorkflowRoom, previousLocation: RoomLocation, location: RoomLocation, nextCamera?: InteriorWorkflowRoom["camera"]): RoomGeometryChange {
    const { camera, layoutAnalysis, furniturePlan, furniturePlanSource, resultAssetId } = room;
    return {
        roomId: room.id,
        before: { location: previousLocation, camera, layoutAnalysis, furniturePlan, furniturePlanSource, resultAssetId },
        after: {
            location, camera: nextCamera, layoutAnalysis: undefined, resultAssetId: undefined,
            furniturePlan: furniturePlanSource === "manual" ? furniturePlan : undefined,
            furniturePlanSource: furniturePlanSource === "manual" ? furniturePlanSource : undefined,
        },
    };
}

const subtract = (a: PlanPoint, b: PlanPoint) => ({ x: a.x - b.x, y: a.y - b.y });
const offset = (point: PlanPoint, direction: PlanPoint, length: number) => ({ x: point.x + direction.x * length, y: point.y + direction.y * length });
const dot = (a: PlanPoint, b: PlanPoint) => a.x * b.x + a.y * b.y;
const cross = (a: PlanPoint, b: PlanPoint) => a.x * b.y - a.y * b.x;
const directionOf = (a: PlanPoint, b: PlanPoint, length: number) => ({ x: (b.x - a.x) / length, y: (b.y - a.y) / length });
const parallel = 1e-10;

function wallAxis(wall: PlanWall, unit: number) {
    const length = planDistance(wall.start, wall.end);
    const half = wall.thicknessMm / (2 * unit);
    if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(half) || half <= 0) return;
    return { start: wall.start, end: wall.end, direction: directionOf(wall.start, wall.end, length), length, half };
}
type WallAxis = NonNullable<ReturnType<typeof wallAxis>>;
type WallPair = { before: WallAxis; after: WallAxis };
type BoundarySpan = { start: PlanPoint; end: PlanPoint; direction: PlanPoint; wall?: WallPair; corner: boolean };

function mapWallPoint(point: PlanPoint, { before, after }: WallPair, tolerance: number, epsilon: number) {
    const relative = subtract(point, before.start);
    const along = dot(before.direction, relative);
    const across = cross(before.direction, relative);
    let nextAlong = along / before.length * after.length;
    if (along <= tolerance) nextAlong = along;
    else if (along >= before.length - tolerance) nextAlong = after.length + along - before.length;
    else if (Math.abs(cross(before.direction, after.direction)) <= parallel && dot(before.direction, after.direction) > 0) {
        // Preserve positions along a straight wall when one end is trimmed or extended.
        if (planDistance(before.start, after.start) <= epsilon) nextAlong = along;
        else if (planDistance(before.end, after.end) <= epsilon) nextAlong = after.length + along - before.length;
    }
    const sideOffset = before.half > 0 && Math.abs(across) > epsilon ? across / before.half * after.half : across;
    const normal = { x: -after.direction.y, y: after.direction.x };
    return offset(offset(after.start, after.direction, nextAlong), normal, sideOffset);
}

function matchEdge(start: PlanPoint, end: PlanPoint, walls: WallPair[], tolerance: number, epsilon: number): BoundarySpan[] {
    const length = planDistance(start, end);
    if (length <= epsilon) return [];
    const direction = directionOf(start, end, length);
    const matches = walls.flatMap((wall) => {
        const { before } = wall;
        const a = cross(before.direction, subtract(start, before.start));
        const b = cross(before.direction, subtract(end, before.start));
        const band = before.half + tolerance;
        if (Math.abs(a) > band || Math.abs(b) > band || Math.abs(a - b) > tolerance) return [];
        const p = dot(direction, subtract(before.start, start)), q = dot(direction, subtract(before.end, start));
        const low = Math.max(0, Math.min(p, q)), high = Math.min(length, Math.max(p, q));
        if (high - low <= tolerance) return [];
        const across = Math.abs((a + b) / 2);
        const score = Math.min(across, Math.abs(across - before.half));
        return [{ wall, low: low <= band ? 0 : low, high: length - high <= band ? length : high, score }];
    }).sort((a, b) => a.score - b.score || (b.high - b.low) - (a.high - a.low));
    const stops = [0];
    for (const stop of matches.flatMap(({ low, high }) => [low, high]).sort((a, b) => a - b)) {
        if (stop - stops[stops.length - 1] > epsilon && length - stop > epsilon) stops.push(stop);
    }
    stops.push(length);
    const spans: BoundarySpan[] = [];
    for (let index = 0; index < stops.length - 1; index++) {
        const from = stops[index], to = stops[index + 1];
        const middle = (from + to) / 2;
        const wall = matches.find(({ low, high }) => middle >= low && middle <= high)?.wall;
        const last = spans.at(-1);
        const point = to === length ? end : offset(start, direction, to);
        if (last && last.wall === wall) last.end = point;
        else spans.push({ start: from === 0 ? start : offset(start, direction, from), end: point, direction, wall, corner: from === 0 });
    }
    return spans;
}

function rebuildBoundary(points: PlanPoint[], walls: WallPair[], changedWalls: WallPair[], tolerance: number, epsilon: number) {
    const spans = points.flatMap((point, index) => matchEdge(point, points[(index + 1) % points.length], walls, tolerance, epsilon));
    const mapped = spans.map((span) => {
        const { wall } = span;
        if (!wall || wall.before === wall.after) return span;
        return { ...span, start: mapWallPoint(span.start, wall, tolerance, epsilon), end: mapWallPoint(span.end, wall, tolerance, epsilon),
            direction: dot(span.direction, wall.before.direction) > 0 ? wall.after.direction : offset({ x: 0, y: 0 }, wall.after.direction, -1) };
    });
    const corners = mapped.map((current, index): PlanPoint[] => {
        const previousIndex = (index + mapped.length - 1) % mapped.length;
        const previous = mapped[previousIndex];
        if (current === spans[index] && previous === spans[previousIndex]) {
            if (current.corner && !current.wall && !previous.wall) {
                for (const { before, after } of changedWalls) {
                    for (const end of ["start", "end"] as const) {
                        if (planDistance(current.start, before[end]) <= tolerance && planDistance(before[end], after[end]) > epsilon) {
                            return [offset(current.start, subtract(after[end], before[end]), 1)];
                        }
                    }
                }
            }
            return [current.start];
        }
        if (planDistance(previous.end, current.start) <= epsilon) return [current.start];
        if (previous.wall && current.wall) {
            const incoming = subtract(previous.end, previous.start), outgoing = subtract(current.end, current.start);
            const scale = Math.hypot(incoming.x, incoming.y) * Math.hypot(outgoing.x, outgoing.y);
            const angle = cross(incoming, outgoing);
            if (Math.abs(angle) > parallel * scale) {
                return [offset(previous.end, incoming, cross(subtract(current.start, previous.end), outgoing) / angle)];
            }
        }
        // Keep an unbound room edge attached at existing corners. Interior boundaries between spans can form a step.
        if (current.corner && !current.wall) return [previous.end];
        if (current.corner && !previous.wall) return [current.start];
        if (Math.abs(cross(previous.direction, subtract(current.start, previous.end))) <= epsilon
            && Math.abs(cross(current.direction, subtract(current.start, previous.end))) <= epsilon) return [current.start];
        return [previous.end, current.start];
    });
    const moved = corners.some((corner, index) => corner.length > 1 || planDistance(corner[0], spans[index].start) > epsilon);
    if (!moved) return;
    if (mapped.some((span, index) => {
        if (!span.wall) return false;
        const corner = corners[index];
        const start = corner[corner.length - 1];
        const end = corners[(index + 1) % corners.length][0];
        return dot(subtract(end, start), span.direction) <= epsilon;
    })) return null;
    return corners.flat();
}

function winding(points: PlanPoint[]) {
    return Math.sign(points.reduce((area, point, index) => area + cross(point, points[(index + 1) % points.length]), 0));
}

export function updateRoomsForWalls(entities: PlanEntity[], next: PlanEntity[], unit: number, { rooms, floorPlanId, width, height }: WallRoomContext):
    { rooms: RoomGeometryChange[] } | { error: string } {
    const changes: RoomGeometryChange[] = [];
    const nextWalls = new Map(next.flatMap((entity) => entity.kind === "wall" ? [[entity.id, entity] as const] : []));
    const walls = entities.flatMap((entity): WallPair[] => {
        if (entity.kind !== "wall") return [];
        const nextWall = nextWalls.get(entity.id);
        const before = wallAxis(entity, unit);
        const changed = nextWall && (planDistance(entity.start, nextWall.start) > 0 || planDistance(entity.end, nextWall.end) > 0
            || entity.thicknessMm !== nextWall.thicknessMm);
        const after = nextWall && changed ? wallAxis(nextWall, unit) : before;
        return before && after ? [{ before, after }] : [];
    });
    const changed = walls.filter(({ before, after }) => before !== after);
    if (!changed.length) return { rooms: changes };
    const toImage = ({ x, y }: PlanPoint) => ({ x: x * width, y: y * height });
    const tolerance = 1 / unit;
    const epsilon = 1e-6 / unit;
    const normalizeCoordinate = (value: number, extent: number) => {
        if (value >= -epsilon && value < 0) return 0;
        if (value > extent && value <= extent + epsilon) return 1;
        return value / extent;
    };
    const toLocation = ({ x, y }: PlanPoint) => ({ x: normalizeCoordinate(x, width), y: normalizeCoordinate(y, height) });
    for (const room of rooms) {
        if (!isRoomLocationValid(room.location, floorPlanId)) continue;
        const points = room.location.points.map(toImage);
        const boundary = rebuildBoundary(points, walls, changed, tolerance, epsilon);
        if (boundary === undefined) continue;
        const normalized = boundary && normalizeRoomPolygon(boundary.map(toLocation));
        if (!normalized || normalized.length !== boundary?.length || winding(normalized) !== winding(room.location.points)) {
            return { error: `编辑后「${room.name}」的边界交叉、折叠或超出底图，请调整墙段。` };
        }
        const camera = room.camera?.origin === "manual" && isRoomCameraValid(room.camera)
            && pointInPlanPolygon(toImage(room.camera.start), normalized.map(toImage)) ? room.camera : undefined;
        changes.push(changeRoomBoundary(room, room.location, { ...room.location, origin: "manual", points: normalized }, camera));
    }
    return { rooms: changes };
}
