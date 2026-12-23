import { entityLayer, openingError, openingToleranceMm, planDistance, projectToSegment, wallOpenings, type PlanEntity, type PlanLayer, type PlanPoint, type PlanWall } from "./layout";
import { updateRoomsForWalls, type RoomGeometryChange, type WallRoomContext } from "./room-wall-boundary";

const add = (a: PlanPoint, b: PlanPoint) => ({ x: a.x + b.x, y: a.y + b.y });
const onWall = (point: PlanPoint, wall: PlanWall, tolerance: number) =>
    planDistance(point, projectToSegment(point, wall.start, wall.end).point) <= tolerance;

export function movePlanWall(input: WallRoomContext & {
    wall: PlanWall; delta: PlanPoint; entities: PlanEntity[]; unit: number; locked: Record<PlanLayer, boolean>;
}): { entities: PlanEntity[]; rooms: RoomGeometryChange[] } | { error: string } {
    const { wall, delta, entities, unit, locked } = input;
    const tolerance = 1 / unit;
    const translated = { ...wall, start: add(wall.start, delta), end: add(wall.end, delta) };
    if (![translated.start, translated.end].every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) {
        return { error: "位移超出了可绘制的坐标范围。" };
    }
    const wallChanges = new Map<string, { before: PlanWall; after: PlanWall }>([[wall.id, { before: wall, after: translated }]]);
    const next = entities.map((entity) => {
        if (entity.id === wall.id) return translated;
        if (!("start" in entity)) return entity;
        if (entity.kind === "dimension" && entity.anchors) return entity;
        const start = onWall(entity.start, wall, tolerance) ? add(entity.start, delta) : entity.start;
        const end = onWall(entity.end, wall, tolerance) ? add(entity.end, delta) : entity.end;
        if (start === entity.start && end === entity.end) return entity;
        const after = { ...entity, start, end };
        if (entity.kind === "wall" && after.kind === "wall") wallChanges.set(entity.id, { before: entity, after });
        return after;
    });
    if (next.some((entity, index) => entity !== entities[index] && locked[entityLayer(entity)])) {
        return { error: "这次移动会改变已锁定的图层。请解锁相关图层后重试。" };
    }
    if (next.some((entity, index) => entity !== entities[index] && "start" in entity && planDistance(entity.start, entity.end) * unit < 1)) {
        return { error: "这次移动会使相邻墙段或尺寸标注短于 1 mm。" };
    }
    for (const entity of entities) {
        if (entity.kind !== "wall" || entity.id === wall.id) continue;
        const after = wallChanges.get(entity.id)?.after ?? entity;
        // The moving wall may itself branch into the middle of a continuous wall.
        for (const endpoint of ["start", "end"] as const) {
            if (onWall(wall[endpoint], entity, tolerance) && !onWall(translated[endpoint], after, tolerance)) {
                return { error: "这次移动会断开墙体交接处。请沿相接墙移动，或先调整相接墙。" };
            }
        }
        if (after === entity) continue;
        const oldDx = entity.end.x - entity.start.x, oldDy = entity.end.y - entity.start.y;
        if (oldDx * (after.end.x - after.start.x) + oldDy * (after.end.y - after.start.y) <= 0) {
            return { error: "这次移动会使相邻墙段反向，请缩小位移。" };
        }
    }
    const movedEntities = next.map((entity) => {
        if (!("wallId" in entity)) return entity;
        const change = wallChanges.get(entity.wallId);
        if (!change || change.before.start === change.after.start || change.before.end !== change.after.end) return entity;
        // Preserve the door/window's distance from the stationary end of an adjoining wall.
        const lengthChange = (planDistance(change.after.start, change.after.end) - planDistance(change.before.start, change.before.end)) * unit;
        const offsetMm = entity.offsetMm + lengthChange;
        return { ...entity, offsetMm: offsetMm < 0 && offsetMm >= -openingToleranceMm ? 0 : offsetMm };
    });
    for (const { after } of wallChanges.values()) {
        const error = openingError(after, wallOpenings(after, movedEntities), unit);
        if (error) return { error };
    }
    const result = updateRoomsForWalls(entities, movedEntities, unit, input);
    return "error" in result ? result : { entities: movedEntities, rooms: result.rooms };
}
