import polygonClipping, { type Polygon } from "polygon-clipping";
import { planDistance, planInterpolate, projectToSegment, wallFootprint, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";

type WallAxis = PlanWall & { length: number; direction: PlanPoint; halfThickness: number };
type WallEnd = { wall: WallAxis; direction: PlanPoint; angle: number; side: "start" | "end" };
type Cap = [PlanPoint, PlanPoint];

const endpointTolerance = 0.001; // Same image-space tolerance as linked wall ends.
const miterLimit = 4;
const dot = (a: PlanPoint, b: PlanPoint) => a.x * b.x + a.y * b.y;
const cross = (a: PlanPoint, b: PlanPoint) => a.x * b.y - a.y * b.x;
const subtract = (a: PlanPoint, b: PlanPoint) => ({ x: a.x - b.x, y: a.y - b.y });
const offset = (point: PlanPoint, direction: PlanPoint, distance: number) =>
    ({ x: point.x + direction.x * distance, y: point.y + direction.y * distance });
const polygon = (points: PlanPoint[]): Polygon => [points.map(({ x, y }) => [x, y])];

function addOuterCorner(parts: Polygon[], joint: PlanPoint, ends: WallEnd[]) {
    if (ends.length < 2) return;
    ends.sort((a, b) => a.angle - b.angle);
    for (let index = 0; index < ends.length; index++) {
        const a = ends[index], b = ends[(index + 1) % ends.length];
        const sweep = b.angle - a.angle + (index === ends.length - 1 ? Math.PI * 2 : 0);
        if (sweep <= Math.PI + 1e-8 || sweep >= Math.PI * 2 - 1e-8) continue;
        const aSide = offset(joint, { x: -a.direction.y, y: a.direction.x }, a.wall.halfThickness);
        const bSide = offset(joint, { x: b.direction.y, y: -b.direction.x }, b.wall.halfThickness);
        const distance = cross(subtract(bSide, aSide), b.direction) / cross(a.direction, b.direction);
        const miter = offset(aSide, a.direction, distance);
        // Bevel acute corners whose offset lines would make a long spike.
        const corner = planDistance(joint, miter) <= miterLimit * Math.max(a.wall.halfThickness, b.wall.halfThickness)
            ? miter : planInterpolate(aSide, bSide, 0.5);
        for (const side of [aSide, bSide]) {
            if (Math.abs(cross(subtract(side, joint), subtract(corner, joint))) > 0) {
                parts.push(polygon([joint, side, corner]));
            }
        }
    }
}

function throughWallCap(cap: Cap, wall: WallAxis, through: WallAxis): Cap | undefined {
    const determinant = cross(wall.direction, through.direction);
    if (Math.abs(determinant) < 1e-8) return;
    const onAxis = (point: PlanPoint) => offset(point, wall.direction, cross(subtract(through.start, point), through.direction) / determinant);
    const first = onAxis(cap[0]), second = onAxis(cap[1]);
    if ([first, second].every((point, index) => {
        const along = dot(subtract(point, through.start), through.direction);
        return along >= -endpointTolerance && along <= through.length + endpointTolerance
            && planDistance(point, cap[index]) <= miterLimit * Math.max(wall.halfThickness, through.halfThickness);
    })) return [first, second];
}

export type PlanWallOutline = PlanPoint[][][];

export function planWallOutline(walls: Iterable<PlanWall>, openings: ReadonlyMap<string, PlanOpening[]>, unit: number): PlanWallOutline {
    const axes: WallAxis[] = [];
    const joints = new Map<PlanPoint, WallEnd[]>();
    const match = (point: PlanPoint) => {
        for (const joint of joints.keys()) if (planDistance(point, joint) <= endpointTolerance) return joint;
        return point;
    };
    for (const original of walls) {
        const start = match(original.start), end = match(original.end);
        const length = planDistance(start, end), halfThickness = original.thicknessMm / (2 * unit);
        if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(halfThickness) || halfThickness <= 0) {
            throw new Error("墙段坐标或厚度无效，无法生成墙体轮廓。");
        }
        const direction = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
        const wall = { ...original, start, end, length, direction, halfThickness };
        axes.push(wall);

        for (const side of ["start", "end"] as const) {
            const joint = wall[side];
            const inward = side === "start" ? direction : { x: -direction.x, y: -direction.y };
            const entry: WallEnd = { wall, direction: inward, angle: Math.atan2(inward.y, inward.x), side };
            const nearby = joints.get(joint);
            if (nearby) nearby.push(entry);
            else joints.set(joint, [entry]);
        }
    }
    if (!axes.length) return [];
    const bodies = new Map(axes.map((wall) => [wall.id, wallFootprint(wall.start, wall.end, wall.halfThickness * 2)]));
    const parts: Polygon[] = [];
    for (const [joint, connected] of joints) {
        const through = axes.filter((wall) => {
            if (joint === wall.start || joint === wall.end
                || joint.x < Math.min(wall.start.x, wall.end.x) - endpointTolerance
                || joint.x > Math.max(wall.start.x, wall.end.x) + endpointTolerance
                || joint.y < Math.min(wall.start.y, wall.end.y) - endpointTolerance
                || joint.y > Math.max(wall.start.y, wall.end.y) + endpointTolerance) return false;
            const { point, fraction } = projectToSegment(joint, wall.start, wall.end);
            return fraction * wall.length > endpointTolerance && (1 - fraction) * wall.length > endpointTolerance
                && planDistance(joint, point) <= endpointTolerance;
        });
        if (!through.length) {
            addOuterCorner(parts, joint, connected);
            continue;
        }
        for (const branch of connected) {
            const body = bodies.get(branch.wall.id);
            if (!body) continue;
            const [a, b, otherA, otherB] = branch.side === "start" ? [0, 3, 1, 2] : [1, 2, 0, 3];
            const target = through.reduce((best, wall) =>
                Math.abs(cross(branch.direction, wall.direction)) > Math.abs(cross(branch.direction, best.direction)) ? wall : best);
            const cap = throughWallCap([body[a], body[b]], branch.wall, target);
            if (cap && dot(subtract(body[otherA], cap[0]), branch.direction) > 0
                && dot(subtract(body[otherB], cap[1]), branch.direction) > 0) {
                body[a] = cap[0];
                body[b] = cap[1];
            }
        }
    }

    for (const body of bodies.values()) parts.push(polygon(body));
    const cutouts: Polygon[] = [];
    for (const wall of axes) {
        const span = wall.length * unit;
        for (const { offsetMm, widthMm } of openings.get(wall.id) ?? []) {
            const from = Math.max(0, offsetMm) / span, to = Math.min(offsetMm + widthMm, span) / span;
            if (!(from < to)) continue;
            const start = planInterpolate(wall.start, wall.end, from), end = planInterpolate(wall.start, wall.end, to);
            cutouts.push(polygon(wallFootprint(start, end, wall.halfThickness * 2)));
        }
    }
    try {
        const solid = polygonClipping.union(parts);
        const outline = cutouts.length ? polygonClipping.difference(solid, cutouts) : solid;
        return outline.map((region) => region.map((ring) => ring.slice(0, -1).map(([x, y]) => ({ x, y }))));
    } catch {
        throw new Error("墙体轮廓合并失败，请核对接头坐标、厚度和洞口。");
    }
}
