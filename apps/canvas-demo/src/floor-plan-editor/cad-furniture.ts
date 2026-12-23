import { dxfPointToImage, getDxfImageTransform, type DxfEntitySource, type DxfFloorPlan, type DxfOutline, type DxfPoint } from "../dxf-floor-plan";
import { planDistance, pointInPlanPolygon, projectToSegment, type PlanFurniture, type PlanPath, type PlanPoint } from "./layout";

type CadFurnitureCandidate = { id: string; name?: string; angle?: number; outlines: DxfOutline[]; source?: DxfEntitySource };

export function listCadFurniture(plan: Pick<DxfFloorPlan, "outlines" | "blockInstances">) {
    const layers = new Map<string, CadFurnitureCandidate[]>();
    const groups = new Map<string, CadFurnitureCandidate>();
    const add = (layer: string, candidate: CadFurnitureCandidate) => {
        const items = layers.get(layer);
        if (items) items.push(candidate);
        else layers.set(layer, [candidate]);
    };
    for (const { id, name, angle, layer, source } of plan.blockInstances ?? []) {
        const candidate: CadFurnitureCandidate = { id, name, angle, outlines: [], source };
        groups.set(id, candidate);
        add(layer, candidate);
    }
    for (const outline of plan.outlines) {
        const group = outline.blockId && groups.get(outline.blockId);
        if (group) group.outlines.push(outline);
        else if (outline.closed && outline.area > 0) add(outline.layer, { id: outline.id, outlines: [outline], source: outline.source });
    }
    return layers;
}

function pathBounds(paths: PlanPath[]) {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const { points } of paths) for (const { x, y } of points) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
    }
    return { left, right, top, bottom };
}

export type CadFurnitureShape = {
    id: string; name?: string; angle: number; paths: PlanPath[]; bounds: ReturnType<typeof pathBounds>; source?: DxfEntitySource;
};

export function cadFurnitureShapes(plan: DxfFloorPlan, candidates: CadFurnitureCandidate[], width: number, height: number) {
    const transform = getDxfImageTransform(plan, width, height);
    return candidates.flatMap((candidate) => {
        const shape = cadFurnitureShapeFromDxf(candidate, (point) => dxfPointToImage(point, transform));
        return shape ? [shape] : [];
    });
}

export function cadFurnitureShapeFromDxf({ id, name, angle, outlines, source }: CadFurnitureCandidate, project: (point: DxfPoint) => PlanPoint): CadFurnitureShape | undefined {
    const paths = outlines.map(({ points, closed }) => ({ points: points.map(project), closed }));
    const bounds = pathBounds(paths);
    if (!(bounds.right > bounds.left) || !(bounds.bottom > bounds.top)) return;
    let inferredAngle = angle;
    if (inferredAngle === undefined) {
        const outline = outlines[0];
        const { points } = paths[0];
        let longest = 0;
        for (const index of outline.straightEdges ?? points.keys()) {
            const start = points[index], end = points[(index + 1) % points.length];
            const length = planDistance(start, end);
            if (length <= longest) continue;
            longest = length;
            inferredAngle = (Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI + 360) % 180;
        }
    }
    return { id, name, angle: (360 + (inferredAngle ?? 0)) % 360, paths, bounds, source };
}

export function pickCadFurniture(shapes: CadFurnitureShape[], point: PlanPoint, tolerance: number) {
    let closest: CadFurnitureShape | undefined;
    let closestArea = Infinity, closestDistance = tolerance;
    let enclosed: CadFurnitureShape | undefined;
    let enclosedArea = Infinity;
    for (const shape of shapes) {
        const { left, right, top, bottom } = shape.bounds;
        if (point.x < left - tolerance || point.x > right + tolerance || point.y < top - tolerance || point.y > bottom + tolerance) continue;
        const area = (right - left) * (bottom - top);
        for (const { points, closed } of shape.paths) {
            for (let index = closed ? 0 : 1; index < points.length; index++) {
                const start = points[(index - 1 + points.length) % points.length];
                const hit = projectToSegment(point, start, points[index]).point;
                const distance = planDistance(point, hit);
                if (distance < closestDistance || (distance === closestDistance && area < closestArea)) {
                    closest = shape;
                    closestArea = area;
                    closestDistance = distance;
                }
            }
            if (area < enclosedArea && closed && points.length >= 3 && pointInPlanPolygon(point, points)) {
                enclosed = shape;
                enclosedArea = area;
            }
        }
    }
    return closest ?? enclosed;
}

export function fitCadFurniture(shape: CadFurnitureShape, unit: number, angle: number): Pick<PlanFurniture, "center" | "widthMm" | "depthMm" | "angle" | "cadPaths"> | undefined {
    const radians = angle * Math.PI / 180;
    const cos = Math.cos(radians), sin = Math.sin(radians);
    const origin = { x: shape.bounds.left, y: shape.bounds.top };
    const paths = shape.paths.map(({ closed, points }) => ({
        closed,
        points: points.map(({ x, y }) => ({ x: (x - origin.x) * cos + (y - origin.y) * sin, y: (y - origin.y) * cos - (x - origin.x) * sin })),
    }));
    const { left, right, top, bottom } = pathBounds(paths);
    const width = right - left, depth = bottom - top;
    if (width * unit < 1 || depth * unit < 1) return;
    const x = left + width / 2, y = top + depth / 2;
    return {
        center: { x: origin.x + x * cos - y * sin, y: origin.y + x * sin + y * cos },
        widthMm: width * unit, depthMm: depth * unit, angle,
        cadPaths: paths.map(({ points, closed }) => ({
            closed, points: points.map((point) => ({ x: (point.x - x) / width, y: (point.y - y) / depth })),
        })),
    };
}
