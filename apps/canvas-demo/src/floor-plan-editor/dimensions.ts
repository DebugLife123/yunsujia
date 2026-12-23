import { planDistance, planInterpolate, type PlanDimension, type PlanDimensionAnchor, type PlanEntity, type PlanPoint } from "./layout";

export type DimensionPick = { point: PlanPoint; anchor?: PlanDimensionAnchor };

export function dimensionFromPicks(id: string, first: DimensionPick, second: DimensionPick): PlanDimension {
    return { id, kind: "dimension", start: first.point, end: second.point, anchors: { start: first.anchor, end: second.anchor } };
}
type DimensionSnap = { point: PlanPoint; anchor: PlanDimensionAnchor; edge?: [PlanPoint, PlanPoint] };

function anchorPoint(anchor: PlanDimensionAnchor, sources: ReadonlyMap<string, PlanEntity>, unit: number): PlanPoint | undefined {
    const source = sources.get(anchor.entityId);
    if (anchor.kind === "wall") {
        const point = source?.kind === "wall" ? source[anchor.end] : undefined;
        return point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : undefined;
    }
    if (!source || !("wallId" in source)) return;
    const wall = sources.get(source.wallId);
    if (wall?.kind !== "wall") return;
    const lengthMm = planDistance(wall.start, wall.end) * unit;
    if (!Number.isFinite(lengthMm) || lengthMm <= 0) return;
    const offset = source.offsetMm + (anchor.end === "end" ? source.widthMm : 0);
    if (Number.isFinite(offset)) return planInterpolate(wall.start, wall.end, offset / lengthMm);
}

export function dimensionSnapPoints(entities: PlanEntity[], unit: number): DimensionSnap[] {
    const sources = new Map(entities.map((entity) => [entity.id, entity]));
    return entities.flatMap<DimensionSnap>((entity) => {
        if (entity.kind === "wall") return (["start", "end"] as const).map((end) => ({
            point: entity[end], anchor: { kind: "wall", entityId: entity.id, end },
        }));
        if (!("wallId" in entity)) return [];
        const wall = sources.get(entity.wallId);
        if (wall?.kind !== "wall") return [];
        const span = planDistance(wall.start, wall.end);
        if (!Number.isFinite(span) || span <= 0) return [];
        const scale = wall.thicknessMm / (2 * unit * span);
        const x = (wall.start.y - wall.end.y) * scale, y = (wall.end.x - wall.start.x) * scale;
        return (["start", "end"] as const).flatMap<DimensionSnap>((end) => {
            const anchor: PlanDimensionAnchor = { kind: "opening", entityId: entity.id, end };
            const point = anchorPoint(anchor, sources, unit);
            return point ? [{ point, anchor, edge: [{ x: point.x + x, y: point.y + y }, { x: point.x - x, y: point.y - y }] }] : [];
        });
    });
}

export function updatePlanDimensions(entities: PlanEntity[], unit: number): PlanEntity[] {
    const sources = new Map(entities.map((entity) => [entity.id, entity]));
    return entities.map((entity) => {
        if (entity.kind !== "dimension" || !entity.anchors) return entity;
        const { start, end } = entity.anchors;
        const nextStart = start ? anchorPoint(start, sources, unit) : entity.start;
        const nextEnd = end ? anchorPoint(end, sources, unit) : entity.end;
        if (!nextStart || !nextEnd) return entity.sourceMissing ? entity : { ...entity, sourceMissing: true };
        // Keep existing coordinates when splitting an opening changes only its local offset.
        const sameStart = planDistance(entity.start, nextStart) * unit < 1e-6;
        const sameEnd = planDistance(entity.end, nextEnd) * unit < 1e-6;
        if (sameStart && sameEnd && !entity.sourceMissing) return entity;
        return { ...entity, start: sameStart ? entity.start : nextStart, end: sameEnd ? entity.end : nextEnd, sourceMissing: undefined };
    });
}

export function transferSplitDimension(dimension: PlanDimension, wallId: string, newWallId: string): PlanDimension {
    const transfer = (anchor: PlanDimensionAnchor | undefined) =>
        anchor?.kind === "wall" && anchor.entityId === wallId && anchor.end === "end" ? { ...anchor, entityId: newWallId } : anchor;
    const start = transfer(dimension.anchors?.start), end = transfer(dimension.anchors?.end);
    if (start === dimension.anchors?.start && end === dimension.anchors?.end) return dimension;
    return { ...dimension, anchors: { start, end } };
}
