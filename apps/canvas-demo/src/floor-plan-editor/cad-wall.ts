import { dxfPointToImage, dxfSourceKey, getDxfImageTransform, type DxfEntitySource, type DxfFloorPlan, type DxfOutline, type DxfPoint } from "../dxf-floor-plan";
import { planDistance, planInterpolate, type PlanPoint, type PlanWall } from "./layout";

export type CadWallSegment = { id: string; start: PlanPoint; end: PlanPoint; source?: DxfEntitySource; blockId?: string };
export const cadGeometryToleranceMm = 1;

export function cadGuideSources(guides: CadWallSegment[]) {
    return {
        cadSegmentIds: guides.map(({ id }) => id),
        cadBlockIds: guides.flatMap(({ blockId }) => blockId ? [blockId] : []),
        cadSources: guides.flatMap(({ source }) => source ? [source] : []),
    };
}

function straightEdgeIndices(outline: DxfOutline) {
    return outline.straightEdges ?? outline.points.keys();
}

export function cadWallLayers(plan: DxfFloorPlan) {
    return [...new Set(plan.outlines.filter((outline) => outline.straightEdges?.length !== 0).map(({ layer }) => layer))];
}

export function wallSegmentKey({ start, end }: { start: PlanPoint; end: PlanPoint }) {
    // Match lines drawn in either direction, allowing floating-point noise after block expansion.
    return [start, end].map(({ x, y }) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`).sort().join("|");
}

export function cadWallSegments(plan: DxfFloorPlan, layer: string, width: number, height: number, unit: number) {
    const transform = getDxfImageTransform(plan, width, height);
    return wallSegmentsFromDxf(plan.outlines.filter((outline) => !layer || outline.layer === layer), (point) => dxfPointToImage(point, transform), unit);
}

export function wallSegmentsFromDxf(outlines: DxfOutline[], project: (point: DxfPoint) => PlanPoint, unit: number) {
    const segments: CadWallSegment[] = [];
    const keys = new Set<string>();
    for (const outline of outlines) {
        if (outline.straightEdges?.length === 0) continue;
        const points = outline.points.map(project);
        for (const index of straightEdgeIndices(outline)) {
            const start = points[index], end = points[index + 1] ?? (outline.closed ? points[0] : undefined);
            if (!start || !end || planDistance(start, end) * unit < 1) continue;
            const key = wallSegmentKey({ start, end });
            if (keys.has(key)) continue;
            keys.add(key);
            const edge = outline.sourceEdges?.[index];
            const source = outline.source?.type === "LINE" ? outline.source
                : outline.source && edge !== undefined ? { ...outline.source, edge } : undefined;
            const id = source ? `${dxfSourceKey(source)}:${source.edge ?? ""}` : key;
            segments.push({ id, start, end, source, blockId: outline.blockId });
        }
    }
    return segments;
}

export function wallBetweenCadEdges(first: CadWallSegment, second: CadWallSegment, unit: number,
    pairing: "aligned" | "shared-end" | "contained" = "aligned") {
    const length = planDistance(first.start, first.end);
    if (!length) return;
    const dx = (first.end.x - first.start.x) / length, dy = (first.end.y - first.start.y) / length;
    const offsetOf = (point: PlanPoint, origin: PlanPoint) => ({
        along: ((point.x - origin.x) * dx + (point.y - origin.y) * dy) * unit,
        across: ((point.y - origin.y) * dx - (point.x - origin.x) * dy) * unit,
    });
    const reversed = offsetOf(second.end, second.start).along < 0;
    const start = reversed ? second.end : second.start, end = reversed ? second.start : second.end;
    const firstOffset = offsetOf(start, first.start), lastOffset = offsetOf(end, first.end);
    if (Math.abs(firstOffset.across - lastOffset.across) > cadGeometryToleranceMm || firstOffset.across * lastOffset.across <= 0) return;
    const thicknessMm = Math.abs(firstOffset.across + lastOffset.across) / 2;
    if (thicknessMm < 1) return;
    const sameStart = Math.abs(firstOffset.along) <= cadGeometryToleranceMm;
    const sameEnd = Math.abs(lastOffset.along) <= cadGeometryToleranceMm;
    if (pairing === "contained" && (firstOffset.along < -cadGeometryToleranceMm
        || lastOffset.along > cadGeometryToleranceMm || (sameStart && sameEnd))) return;
    if (sameStart && sameEnd) return { start: planInterpolate(first.start, start, 0.5), end: planInterpolate(first.end, end, 0.5), thicknessMm };
    if (pairing === "aligned" || (pairing === "shared-end" && !sameStart && !sameEnd)) return;

    // Keep only the interval that both edges describe.
    const span = length * unit;
    const low = firstOffset.along, high = span + lastOffset.along;
    const from = Math.max(0, low), to = Math.min(span, high);
    if (to - from < cadGeometryToleranceMm) return;
    const centerAt = (along: number) => planInterpolate(
        planInterpolate(first.start, first.end, along / span),
        planInterpolate(start, end, (along - low) / (high - low)), 0.5,
    );
    return { start: centerAt(from), end: centerAt(to), thicknessMm };
}

export function cadGapBetweenWalls(first: PlanWall, second: PlanWall, unit: number): PlanWall | undefined {
    const tolerance = cadGeometryToleranceMm;
    if (Math.abs(first.thicknessMm - second.thicknessMm) > tolerance) return;
    const length = planDistance(first.start, first.end);
    if (!length) return;
    const dx = (first.end.x - first.start.x) / length, dy = (first.end.y - first.start.y) / length;
    const project = (point: PlanPoint) => {
        const x = (point.x - first.start.x) * unit, y = (point.y - first.start.y) * unit;
        return { point, along: x * dx + y * dy, across: dx * y - dy * x };
    };
    const [low, high] = [project(second.start), project(second.end)].sort((a, b) => a.along - b.along);
    if (Math.abs(low.across) > tolerance || Math.abs(high.across) > tolerance) return;
    const before = high.along < -tolerance;
    if (!before && low.along <= length * unit + tolerance) return;
    return {
        id: `cad-gap-${first.id}-${second.id}`, kind: "wall",
        start: before ? high.point : first.end, end: before ? first.start : low.point,
        thicknessMm: Math.min(first.thicknessMm, second.thicknessMm),
    };
}
