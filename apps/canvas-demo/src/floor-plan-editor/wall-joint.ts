import polygonClipping, { type Polygon } from "polygon-clipping";
import { entityLayer, openingError, openingToleranceMm, planDistance, planInterpolate, projectToSegment, wallFootprint, wallOpenings, wallPieces, type PlanEntity, type PlanLayer, type PlanPoint, type PlanWall } from "./layout";
import { updateRoomsForWalls, type RoomGeometryChange, type WallRoomContext } from "./room-wall-boundary";
import type { WallEndpoint } from "./wall-edit";

export type WallJointKind = "l" | "t";
type WallJointResult = { entities: PlanEntity[]; rooms: RoomGeometryChange[] }
    | { error: string };

export function oppositeWallEnd(endpoint: WallEndpoint): WallEndpoint {
    return endpoint === "start" ? "end" : "start";
}

export function wallJointPoint(source: PlanWall, sourceEnd: WallEndpoint, target: PlanWall, targetEnd: WallEndpoint, kind: WallJointKind, unit: number): PlanPoint | undefined {
    if (source.id === target.id || !Number.isFinite(unit) || unit <= 0) return;
    const sourceVector = { x: source.end.x - source.start.x, y: source.end.y - source.start.y };
    const targetVector = { x: target.end.x - target.start.x, y: target.end.y - target.start.y };
    const sourceLength = planDistance(source.start, source.end);
    const targetLength = planDistance(target.start, target.end);
    const cross = (a: PlanPoint, b: PlanPoint) => a.x * b.y - a.y * b.x;
    const delta = { x: target.start.x - source.start.x, y: target.start.y - source.start.y };
    const denominator = cross(sourceVector, targetVector);
    if (Math.abs(denominator) <= 1e-10 * sourceLength * targetLength) return;
    const sourceFraction = cross(delta, targetVector) / denominator;
    const targetFraction = cross(delta, sourceVector) / denominator;
    const sourceKept = sourceEnd === "start" ? 1 - sourceFraction : sourceFraction;
    if (!(sourceKept * sourceLength * unit >= 1)) return;
    const targetKept = targetEnd === "start" ? 1 - targetFraction : targetFraction;
    if (!(kind === "t" ? targetFraction > 0 && targetFraction < 1 : targetKept * targetLength * unit >= 1)) return;
    const joint = planInterpolate(source.start, source.end, sourceFraction);
    if ([joint.x, joint.y].every(Number.isFinite)) return joint;
}

function wallCoversOpening(solidWall: PlanWall, openingWall: PlanWall, entities: PlanEntity[], unit: number) {
    const openings = wallOpenings(openingWall, entities);
    if (!openings.length) return false;
    const span = planDistance(openingWall.start, openingWall.end) * unit;
    const footprint = (start: PlanPoint, end: PlanPoint, thicknessMm: number): Polygon =>
        [wallFootprint(start, end, thicknessMm / unit).map(({ x, y }) => [x, y])];
    const solids = wallPieces(solidWall, wallOpenings(solidWall, entities), unit)
        .filter(([start, end]) => planDistance(start, end) > 0)
        .map(([start, end]) => footprint(start, end, solidWall.thicknessMm));
    return openings.some(({ offsetMm, widthMm }) => {
        const start = planInterpolate(openingWall.start, openingWall.end, offsetMm / span);
        const end = planInterpolate(openingWall.start, openingWall.end, Math.min(1, (offsetMm + widthMm) / span));
        if (planDistance(start, end) === 0) return false;
        const hole = footprint(start, end, openingWall.thicknessMm);
        return solids.some((solid) => polygonClipping.intersection(solid, hole).length > 0);
    });
}

export function joinPlanWalls(input: WallRoomContext & {
    source: PlanWall; sourceEnd: WallEndpoint; target: PlanWall; targetEnd: WallEndpoint; kind: WallJointKind;
    entities: PlanEntity[];
    unit: number; locked: Record<PlanLayer, boolean>;
}): WallJointResult {
    const { source, sourceEnd, target, targetEnd, kind, entities, unit, locked } = input;
    const joint = wallJointPoint(source, sourceEnd, target, targetEnd, kind, unit);
    if (!joint) return { error: kind === "l"
        ? "这两段墙无法按所选端点接合。请检查墙段是否平行，或改选接合端。"
        : "支墙中心线必须与目标墙段内部相交，接合后保留的墙段至少为 1 mm。" };
    const oldPoints = [source[sourceEnd], ...(kind === "l" ? [target[targetEnd]] : [])];
    if (oldPoints.every((point) => planDistance(point, joint) * unit <= 1e-6)) return { entities, rooms: [] };
    const movedPoints = oldPoints.filter((point) => planDistance(point, joint) * unit > 1e-6);
    const resolve = (point: PlanPoint) => movedPoints.some((old) => planDistance(point, old) <= 0.001) ? joint : point;
    const changedWalls = new Map<string, { before: PlanWall; after: PlanWall }>();
    const moved = entities.map((entity) => {
        if (entity.kind !== "wall" && entity.kind !== "dimension") return entity;
        if (entity.kind === "dimension" && entity.anchors) return entity;
        if (entity.id === target.id && kind === "t") return entity;
        const endpoint = entity.id === source.id ? sourceEnd : entity.id === target.id ? targetEnd : undefined;
        const start = endpoint === "start" ? joint : endpoint === "end" ? entity.start : resolve(entity.start);
        const end = endpoint === "end" ? joint : endpoint === "start" ? entity.end : resolve(entity.end);
        if (planDistance(start, entity.start) === 0 && planDistance(end, entity.end) === 0) return entity;
        const after = { ...entity, start, end };
        if (entity.kind === "wall" && after.kind === "wall") changedWalls.set(entity.id, { before: entity, after });
        return after;
    });
    if (moved.some((entity, index) => entity !== entities[index] && locked[entityLayer(entity)])) {
        return { error: "接合会改变已锁定的墙体或尺寸图层，请先解锁。" };
    }
    if (moved.some((entity, index) => entity !== entities[index] && "start" in entity && planDistance(entity.start, entity.end) * unit < 1)) {
        return { error: "接合会使相邻墙段或尺寸标注短于 1 mm。" };
    }
    const onWall = (point: PlanPoint, wall: PlanWall) => planDistance(point, projectToSegment(point, wall.start, wall.end).point) * unit <= 1;
    for (const { before, after } of changedWalls.values()) {
        const dx = before.end.x - before.start.x, dy = before.end.y - before.start.y;
        if (dx * (after.end.x - after.start.x) + dy * (after.end.y - after.start.y) <= 0) {
            return { error: "接合会使相邻墙段反向，请改选接合端。" };
        }
        for (const other of entities) {
            if (other.kind !== "wall" || other.id === before.id
                || [source.id, target.id].includes(before.id) && [source.id, target.id].includes(other.id)) continue;
            const next = changedWalls.get(other.id)?.after ?? other;
            for (const end of ["start", "end"] as const) {
                if ((onWall(before[end], other) && !onWall(after[end], next))
                    || (onWall(other[end], before) && !onWall(next[end], after))) {
                    return { error: "接合会断开已有墙体交接处，请先调整相邻墙段。" };
                }
            }
        }
    }
    const movedWithOpenings = moved.map((entity) => {
        if (!("wallId" in entity)) return entity;
        const change = changedWalls.get(entity.wallId);
        if (!change) return entity;
        const { before, after } = change;
        if (before.start === after.start || before.end !== after.end) return entity;
        const delta = (planDistance(after.start, after.end) - planDistance(before.start, before.end)) * unit;
        const offsetMm = entity.offsetMm + delta;
        return { ...entity, offsetMm: offsetMm < 0 && offsetMm >= -openingToleranceMm ? 0 : offsetMm };
    });
    const sourceWall = changedWalls.get(source.id)?.after ?? source;
    const targetWall = changedWalls.get(target.id)?.after ?? target;
    for (const wall of new Set([sourceWall, targetWall, ...Array.from(changedWalls.values(), ({ after }) => after)])) {
        const error = openingError(wall, wallOpenings(wall, movedWithOpenings), unit);
        if (error) return { error };
    }
    try {
        if (wallCoversOpening(sourceWall, targetWall, movedWithOpenings, unit)
            || wallCoversOpening(targetWall, sourceWall, movedWithOpenings, unit)) {
            return { error: "接合后的墙体会占用门窗或开放口的净宽，请调整墙段或开口位置。" };
        }
    } catch {
        return { error: "无法核对接头附近的墙厚和开口，请检查墙段坐标与尺寸。" };
    }
    const result = updateRoomsForWalls(entities, movedWithOpenings, unit, input);
    return "error" in result ? result : { entities: movedWithOpenings, rooms: result.rooms };
}
