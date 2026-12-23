import { nanoid } from "nanoid";
import { isRoomLocationValid, normalizeRoomPolygon } from "../room-location";
import { openingError, openingToleranceMm, planDistance, planInterpolate, projectToSegment, segmentIntersection, wallOpenings, type PlanEntity, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";
import { changeRoomBoundary, type RoomGeometryChange, type WallRoomContext } from "./room-wall-boundary";
import { transferSplitDimension } from "./dimensions";

export type WallEndpoint = "start" | "end";
type WallEditResult = { entities: PlanEntity[]; wallId: string; rooms?: RoomGeometryChange[] } | { error: string };
type WallCut = { wall: PlanWall; point: PlanPoint; offsetMm: number };

function openingEdgeOffset(requested: number, openings: PlanOpening[], tolerance: number) {
    return openings.flatMap(({ offsetMm, widthMm }) => [offsetMm, offsetMm + widthMm])
        .find((edge) => Math.abs(edge - requested) < tolerance) ?? requested;
}

function splitError(offset: number, lengthMm: number, openings: PlanOpening[]) {
    if (!(offset >= 1 && lengthMm - offset >= 1) || !Number.isFinite(lengthMm)) return "断点两侧至少各留 1 mm 墙段。";
    if (openings.some(({ offsetMm, widthMm }) => offset > offsetMm && offset < offsetMm + widthMm)) {
        return "断点落在门窗或开放口内部。";
    }
}

export function splitPlanWall(wall: PlanWall, fraction: number, entities: PlanEntity[], unit: number, roomContext: WallRoomContext): WallEditResult {
    const lengthMm = planDistance(wall.start, wall.end) * unit;
    const requested = lengthMm * fraction;
    const openings = wallOpenings(wall, entities);
    const offsetMm = openingEdgeOffset(requested, openings, openingToleranceMm);
    const error = splitError(offsetMm, lengthMm, openings);
    if (error) return { error };
    const point = planInterpolate(wall.start, wall.end, offsetMm / lengthMm);
    return applyWallCuts([{ wall, point, offsetMm }], entities, unit, roomContext);
}

export function wallCrossing(source: PlanWall, target: PlanWall, entities: PlanEntity[], unit: number): { point: PlanPoint; cuts: WallCut[] } | { error: string } {
    const point = source.id !== target.id && segmentIntersection(source.start, source.end, target.start, target.end);
    if (!point) return { error: "请选择中心线相交的两段墙体。" };
    const cuts: WallCut[] = [];
    for (const [index, wall] of [source, target].entries()) {
        const lengthMm = planDistance(wall.start, wall.end) * unit;
        const requested = projectToSegment(point, wall.start, wall.end).fraction * lengthMm;
        const openings = wallOpenings(wall, entities);
        // Account for floating-point rounding at a jamb without moving the common intersection.
        const offsetMm = openingEdgeOffset(requested, openings, Number.EPSILON * lengthMm * 8);
        const error = splitError(offsetMm, lengthMm, openings);
        if (error) return { error: `${index === 0 ? "当前墙" : "目标墙"}无法拆分。${error}` };
        cuts.push({ wall, point, offsetMm });
    }
    return { point, cuts };
}

export function splitWallCrossing(source: PlanWall, target: PlanWall, entities: PlanEntity[], unit: number, roomContext: WallRoomContext): WallEditResult {
    const crossing = wallCrossing(source, target, entities, unit);
    if ("error" in crossing) return crossing;
    return applyWallCuts(crossing.cuts, entities, unit, roomContext);
}

function applyWallCuts(cuts: WallCut[], entities: PlanEntity[], unit: number, roomContext: WallRoomContext): WallEditResult {
    const parts = new Map(cuts.map(({ wall, point, offsetMm }) => [wall.id, {
        first: { ...wall, end: point },
        second: { ...wall, id: nanoid(), start: point },
        offsetMm,
    }] as const));
    const next = entities.flatMap<PlanEntity>((entity) => {
        if (entity.kind === "wall") {
            const part = parts.get(entity.id);
            if (part) return [part.first, part.second];
        }
        if (entity.kind === "dimension") {
            let dimension = entity;
            for (const [wallId, part] of parts) dimension = transferSplitDimension(dimension, wallId, part.second.id);
            return [dimension];
        }
        if ("wallId" in entity) {
            const part = parts.get(entity.wallId);
            if (part && entity.offsetMm >= part.offsetMm) {
                return [{ ...entity, wallId: part.second.id, offsetMm: entity.offsetMm - part.offsetMm }];
            }
        }
        return [entity];
    });
    const splitParts = [...parts.values()];
    const splitWalls = splitParts.flatMap(({ first, second }) => [first, second]);
    const error = splitWalls.map((wall) => openingError(wall, wallOpenings(wall, next), unit)).find(Boolean);
    if (error) return { error };

    const { rooms, floorPlanId, width, height } = roomContext;
    const roomChanges: RoomGeometryChange[] = [];
    for (const room of rooms) {
        if (!isRoomLocationValid(room.location, floorPlanId)) continue;
        const points = room.location.points;
        const nextPoints = cuts.reduce((boundary, cut) => insertWallCutOnBoundary(boundary, cut, unit, width, height), points);
        if (points.length === nextPoints.length) continue;
        const normalized = normalizeRoomPolygon(nextPoints);
        if (!normalized || normalized.length !== nextPoints.length) return { error: `无法在「${room.name}」的边界上加入断点。` };
        roomChanges.push(changeRoomBoundary(room, room.location, { ...room.location, origin: "manual", points: normalized }, room.camera));
    }
    return { entities: next, rooms: roomChanges, wallId: splitParts[0].second.id };
}

function insertWallCutOnBoundary(points: PlanPoint[], { wall, point: split }: WallCut, unit: number, width: number, height: number) {
    const length = planDistance(wall.start, wall.end);
    const dx = (wall.end.x - wall.start.x) / length, dy = (wall.end.y - wall.start.y) / length;
    const tolerance = 1 / unit, band = wall.thicknessMm / (2 * unit) + tolerance;
    return points.flatMap((point, index) => {
        const other = points[(index + 1) % points.length];
        const ax = point.x * width - split.x, ay = point.y * height - split.y;
        const bx = other.x * width - split.x, by = other.y * height - split.y;
        const a = ax * dx + ay * dy, b = bx * dx + by * dy;
        const acrossA = ay * dx - ax * dy, acrossB = by * dx - bx * dy;
        if (Math.min(a, b) >= -tolerance || Math.max(a, b) <= tolerance
            || Math.abs(acrossA) > band || Math.abs(acrossB) > band || Math.abs(acrossA - acrossB) > tolerance) return [point];
        return [point, planInterpolate(point, other, a / (a - b))];
    });
}

export function wallExtensionFraction(wall: PlanWall, target: PlanWall, endpoint: WallEndpoint) {
    const dx = wall.end.x - wall.start.x, dy = wall.end.y - wall.start.y;
    const tx = target.end.x - target.start.x, ty = target.end.y - target.start.y;
    const cross = dx * ty - dy * tx;
    if (Math.abs(cross) <= 1e-10 * Math.hypot(dx, dy) * Math.hypot(tx, ty)) return;
    const x = target.start.x - wall.start.x, y = target.start.y - wall.start.y;
    const fraction = (x * ty - y * tx) / cross;
    const onTarget = (x * dy - y * dx) / cross;
    if (onTarget < -1e-10 || onTarget > 1 + 1e-10) return;
    if (endpoint === "start" ? fraction < 0 : fraction > 1) return fraction;
}

export function extendPlanWall(wall: PlanWall, endpoint: WallEndpoint, fraction: number,
    entities: PlanEntity[], unit: number, dimensionsLocked: boolean): WallEditResult {
    const point = planInterpolate(wall.start, wall.end, fraction);
    const original = wall[endpoint];
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || (endpoint === "start" ? fraction >= 0 : fraction <= 1)
        || planDistance(original, point) * unit < 1) return { error: "请选择墙端外侧的交点，或输入至少 1 mm 的延伸量。" };
    const extended = { ...wall, [endpoint]: point };
    const added = planDistance(original, point) * unit;
    const moveDimensionPoint = (value: PlanPoint) => planDistance(value, original) < 0.001 ? point : value;
    const next = entities.map((entity) => {
        if (entity.id === wall.id) return extended;
        if (endpoint === "start" && "wallId" in entity && entity.wallId === wall.id) return { ...entity, offsetMm: entity.offsetMm + added };
        if (entity.kind !== "dimension" || entity.anchors) return entity;
        const start = moveDimensionPoint(entity.start), end = moveDimensionPoint(entity.end);
        return start === entity.start && end === entity.end ? entity : { ...entity, start, end };
    });
    if (next.some((entity, index) => entity.kind === "dimension" && entity !== entities[index]
        && (dimensionsLocked || planDistance(entity.start, entity.end) * unit < 1))) {
        return { error: "延伸会改变已锁定的标注，或使标注长度短于 1 mm。" };
    }
    // Original wall geometry is still covered, so existing room edges and wall junctions stay in place.
    const error = openingError(extended, wallOpenings(extended, next), unit);
    return error ? { error } : { entities: next, wallId: wall.id };
}

export function parallelWallDelta(wall: PlanWall, distanceMm: number, unit: number): PlanPoint | undefined {
    const length = planDistance(wall.start, wall.end);
    if (!length || !Number.isFinite(distanceMm) || distanceMm === 0) return;
    const scale = distanceMm / (length * unit);
    return { x: (wall.start.y - wall.end.y) * scale, y: (wall.end.x - wall.start.x) * scale };
}
