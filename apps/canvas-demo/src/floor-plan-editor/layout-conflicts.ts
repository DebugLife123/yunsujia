import polygonClipping, { type MultiPolygon, type Polygon, type Ring } from "polygon-clipping";
import { drawFurniture, drawOpening } from "./drawing";
import { planDistance, planFurnitureCorners, planFurniturePaths, pointInPlanPolygon, wallFootprint, wallPieces, type PlanEntity, type PlanFurniture, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";

type Bounds = { left: number; right: number; top: number; bottom: number };
export type PlanConflict = {
    id: string; title: string; detail: string; bounds: Bounds; regions: MultiPolygon; entityId: string;
};
type Footprint = {
    id: string; label: string; kind: "furniture" | "wall" | "door"; wallId?: string; bounds: Bounds; polygon: Polygon;
};

function boundsOf(rings: Ring[]): Bounds {
    const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const ring of rings) for (const [x, y] of ring) {
        bounds.left = Math.min(bounds.left, x);
        bounds.right = Math.max(bounds.right, x);
        bounds.top = Math.min(bounds.top, y);
        bounds.bottom = Math.max(bounds.bottom, y);
    }
    return bounds;
}

function footprint(points: PlanPoint[], entity: Omit<Footprint, "bounds" | "polygon">): Footprint {
    const ring: Ring = points.map(({ x, y }) => [x, y]);
    return { ...entity, bounds: boundsOf([ring]), polygon: [ring] };
}

function arcBoundary(center: PlanPoint, radius: number, start: number, sweep: number) {
    // An inscribed polygon uses the same 90° sector as the door symbol, independent of zoom.
    const steps = Math.ceil(Math.abs(sweep) / (Math.PI / 90));
    return Array.from({ length: steps + 1 }, (_, index) => {
        const angle = start + sweep * index / steps;
        return { x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius };
    });
}

function furnitureFootprint(furniture: PlanFurniture, unit: number) {
    const shape = planFurniturePaths(furniture);
    if (!shape && furniture.symbol === "round") {
        return arcBoundary(furniture.center, furniture.widthMm / unit / 2, 0, 2 * Math.PI).slice(0, -1);
    }
    if (shape) {
        const paths = drawFurniture(furniture, unit).slice(0, shape.length)
            .filter((stroke) => stroke.type === "line");
        const outside = paths.find((path) => path.closed && path.points.length >= 3
            && paths.every((candidate) => candidate === path || candidate.points.every((point) => pointInPlanPolygon(point, path.points))));
        if (outside) return outside.points;
    }
    return planFurnitureCorners(furniture, unit);
}

function overlapArea(ring: Ring) {
    const [x, y] = ring[0];
    return Math.abs(ring.reduce((sum, [ax, ay], index) => {
        const [bx, by] = ring[(index + 1) % ring.length];
        return sum + (ax - x) * (by - y) - (ay - y) * (bx - x);
    }, 0)) / 2;
}

function titleOf(a: Footprint, b: Footprint) {
    if (a.kind === "wall" && b.kind === "wall") return;
    if (a.kind === "furniture" && b.kind === "furniture") return "家具重叠";
    if (a.kind === "door" && b.kind === "door") return "两扇门的开启范围重叠";
    if (a.kind === "door" || b.kind === "door") {
        const [door, obstacle] = a.kind === "door" ? [a, b] : [b, a];
        if (door.wallId === obstacle.id) return;
        return "门扇开启受阻";
    }
    return "家具穿墙";
}

export function findPlanConflicts(entities: PlanEntity[], walls: ReadonlyMap<string, PlanWall>, openings: ReadonlyMap<string, PlanOpening[]>, unit: number): PlanConflict[] {
    const shapes: Footprint[] = [];
    let wallNumber = 0, doorNumber = 0, furnitureNumber = 0;
    for (const entity of entities) {
        if (entity.kind === "furniture") {
            shapes.push(footprint(furnitureFootprint(entity, unit), { id: entity.id, label: `F${++furnitureNumber} ${entity.name}`, kind: "furniture" }));
        } else if (entity.kind === "wall") {
            const label = `墙段 ${++wallNumber}`;
            for (const [start, end] of wallPieces(entity, openings.get(entity.id) ?? [], unit)) {
                if (planDistance(start, end) > 0) shapes.push(footprint(wallFootprint(start, end, entity.thicknessMm / unit),
                    { id: entity.id, label, kind: "wall" }));
            }
        } else if (entity.kind === "door") {
            const label = `门 ${++doorNumber}`;
            const wall = walls.get(entity.wallId);
            const arc = wall && drawOpening(entity, wall, unit).find((stroke) => stroke.type === "arc");
            if (!arc) continue;
            const points = [arc.center, ...arcBoundary(arc.center, arc.radius, arc.start, (arc.counterclockwise ? -1 : 1) * Math.PI / 2)];
            shapes.push(footprint(points, { id: entity.id, label, kind: "door", wallId: entity.wallId }));
        }
    }

    // Sweep along X; touching boxes can be skipped before computing intersection polygons.
    shapes.sort((a, b) => a.bounds.left - b.bounds.left);
    const conflicts = new Map<string, Omit<PlanConflict, "bounds">>();
    for (let i = 0; i < shapes.length; i++) {
        const a = shapes[i];
        for (let j = i + 1; j < shapes.length; j++) {
            const b = shapes[j];
            if (b.bounds.left >= a.bounds.right) break;
            if (b.bounds.top >= a.bounds.bottom || b.bounds.bottom <= a.bounds.top) continue;
            const title = titleOf(a, b);
            if (!title) continue;
            const regions = polygonClipping.intersection(a.polygon, b.polygon).filter(([outer, ...holes]) =>
                (overlapArea(outer) - holes.reduce((total, ring) => total + overlapArea(ring), 0)) * unit * unit > 1e-8);
            if (!regions.length) continue;
            const id = [a.id, b.id].sort().join(":");
            const existing = conflicts.get(id);
            if (existing) existing.regions.push(...regions);
            else {
                const entityId = (a.kind === "furniture" || b.kind === "wall" ? a : b).id;
                conflicts.set(id, { id, title, detail: `${a.label} / ${b.label}`, regions, entityId });
            }
        }
    }
    return [...conflicts.values()].map((conflict) => ({ ...conflict, bounds: boundsOf(conflict.regions.map(([outer]) => outer)) }));
}
