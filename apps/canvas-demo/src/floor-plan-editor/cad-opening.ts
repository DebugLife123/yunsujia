import { dxfPointToImage, dxfSourceKey, getDxfImageTransform, type DxfFloorPlan, type DxfOutline, type DxfPoint } from "../dxf-floor-plan";
import { cadGeometryToleranceMm, type CadWallSegment } from "./cad-wall";
import { openingToleranceMm, planDistance, planInterpolate, projectToSegment, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";

export type CadGuide = CadWallSegment & { arc?: { center: PlanPoint; points: PlanPoint[]; sweep: number } };

export function cadGuideDistance(point: PlanPoint, guide: CadGuide) {
    let nearest = Infinity;
    for (let index = 1; index < (guide.arc?.points.length ?? 2); index++) {
        const start = guide.arc?.points[index - 1] ?? guide.start;
        const end = guide.arc?.points[index] ?? guide.end;
        nearest = Math.min(nearest, planDistance(point, projectToSegment(point, start, end).point));
    }
    return nearest;
}

export function cadOpeningArcs(plan: DxfFloorPlan, layer: string, width: number, height: number) {
    const transform = getDxfImageTransform(plan, width, height);
    return openingArcsFromDxf(plan.outlines.filter((outline) => !layer || outline.layer === layer), (point) => dxfPointToImage(point, transform));
}

export function openingArcsFromDxf(outlines: DxfOutline[], project: (point: DxfPoint) => PlanPoint) {
    const guides: CadGuide[] = [];
    for (const outline of outlines) {
        for (const [index, { center, path, sweep, sourceEdge }] of (outline.arcs ?? []).entries()) {
            if (Math.abs(sweep) >= Math.PI || path.length < 2) continue;
            const points = path.map(project);
            const source = outline.source?.type === "ARC" ? outline.source
                : outline.source && sourceEdge !== undefined ? { ...outline.source, edge: sourceEdge } : undefined;
            const id = source ? `${dxfSourceKey(source)}:${source.edge ?? ""}` : `${outline.id}:arc:${index}`;
            guides.push({ id, start: points[0], end: points[points.length - 1], source, blockId: outline.blockId,
                arc: { center: project(center), points, sweep } });
        }
    }
    return guides;
}

function openingWallAxis(wall: PlanWall, unit: number) {
    const length = planDistance(wall.start, wall.end);
    if (!length) return;
    const dx = (wall.end.x - wall.start.x) / length, dy = (wall.end.y - wall.start.y) / length;
    const wallLength = length * unit;
    const project = (point: PlanPoint) => ({
        along: ((point.x - wall.start.x) * dx + (point.y - wall.start.y) * dy) * unit,
        across: ((point.y - wall.start.y) * dx - (point.x - wall.start.x) * dy) * unit,
    });
    const inWall = ({ across }: ReturnType<typeof project>) => Math.abs(across) <= wall.thicknessMm / 2 + cadGeometryToleranceMm;
    return { wallLength, project, inWall };
}

export function cadDoorGapAtWallEnd(wall: PlanWall, first: CadGuide, second: CadGuide, unit: number): PlanWall | undefined {
    const axis = openingWallAxis(wall, unit);
    if (!axis || first.arc || second.arc) return;
    const { wallLength, project } = axis;
    const tolerance = cadGeometryToleranceMm;
    const half = wall.thicknessMm / 2;
    const jamb = ({ start, end }: CadGuide) => {
        const a = project(start), b = project(end);
        if (Math.abs(a.along - b.along) > tolerance || a.across * b.across >= 0
            || [a, b].some(({ across }) => Math.abs(Math.abs(across) - half) > tolerance)) return;
        return (a.along + b.along) / 2;
    };
    const a = jamb(first), b = jamb(second);
    if (a === undefined || b === undefined) return;
    const low = Math.min(a, b), high = Math.max(a, b);
    const joinsStart = Math.abs(high) <= tolerance && low < -tolerance;
    const joinsEnd = Math.abs(low - wallLength) <= tolerance && high > wallLength + tolerance;
    if (!joinsStart && !joinsEnd) return;
    // Anchor to the existing wall end and preserve the measured jamb-to-jamb span.
    const span = high - low;
    const pointAt = (mm: number) => planInterpolate(wall.start, wall.end, mm / wallLength);
    return { id: `cad-gap-${wall.id}-${first.id}-${second.id}`, kind: "wall", thicknessMm: wall.thicknessMm,
        start: joinsStart ? pointAt(-span) : wall.end, end: joinsStart ? wall.start : pointAt(wallLength + span) };
}

export function cadOpeningOnWall(guides: CadGuide[], kind: PlanOpening["kind"], wall: PlanWall, unit: number): Omit<PlanOpening, "id"> | undefined {
    if (guides.length < 1 || guides.length > 2) return;
    const axis = openingWallAxis(wall, unit);
    if (!axis) return;
    const { wallLength, project, inWall } = axis;
    const tolerance = cadGeometryToleranceMm;
    let first: number, last: number;
    let hinge: PlanOpening["hinge"] = "start", swing: PlanOpening["swing"] = 1;
    const [guide, other] = guides;
    if (guide.arc) {
        if (kind !== "door" || other) return;
        const center = project(guide.arc.center);
        const a = project(guide.start), b = project(guide.end);
        const [closed, opened] = Math.abs(a.across - center.across) <= Math.abs(b.across - center.across) ? [a, b] : [b, a];
        const radius = Math.abs(closed.along - center.along);
        if (!inWall(center) || radius < 1 || Math.abs(closed.across - center.across) > tolerance
            || Math.abs(opened.along - center.along) > tolerance
            || Math.abs(Math.abs(opened.across - center.across) - radius) > tolerance
            || Math.abs(Math.abs(guide.arc.sweep) - Math.PI / 2) * radius > tolerance) return;
        first = center.along;
        last = closed.along;
        hinge = first <= last ? "start" : "end";
        swing = opened.across < center.across ? -1 : 1;
    } else if (other) {
        if (other.arc) return;
        const jamb = ({ start, end }: CadGuide) => {
            const a = project(start), b = project(end);
            if (!inWall(a) || !inWall(b) || Math.abs(a.along - b.along) > tolerance || Math.abs(a.across - b.across) < 1) return;
            return (a.along + b.along) / 2;
        };
        const a = jamb(guide), b = jamb(other);
        if (a === undefined || b === undefined) return;
        first = a;
        last = b;
    } else {
        const a = project(guide.start), b = project(guide.end);
        if (!inWall(a) || !inWall(b) || Math.abs(a.across - b.across) > tolerance) return;
        first = a.along;
        last = b.along;
    }
    const low = Math.min(first, last), high = Math.max(first, last);
    if (high - low < 1 || high < -openingToleranceMm || low > wallLength + openingToleranceMm) return;
    const offsetMm = Math.abs(low) <= openingToleranceMm ? 0 : low;
    const endMm = Math.abs(high - wallLength) <= openingToleranceMm ? wallLength : high;
    return { kind, wallId: wall.id, offsetMm, widthMm: endMm - offsetMm, hinge, swing };
}

export function cadBlockOpeningOnWall(lines: CadGuide[], arcs: CadGuide[], kind: "door" | "window", wall: PlanWall, unit: number, isGap: boolean) {
    const axis = openingWallAxis(wall, unit);
    if (!axis) return;
    const { wallLength, project, inWall } = axis;
    const tolerance = cadGeometryToleranceMm;
    const same = (a: number, b: number) => Math.abs(a - b) <= tolerance;
    const segments = lines.map(({ start, end }) => [project(start), project(end)] as const)
        .filter(([a, b]) => inWall(a) && inWall(b) && [a, b].every(({ along }) => along >= -tolerance && along <= wallLength + tolerance));
    const jambs = segments.filter(([a, b]) => same(a.along, b.along) && !same(a.across, b.across));
    const rails = segments.flatMap(([a, b]) => {
        if (!same(a.across, b.across) || same(a.along, b.along)) return [];
        const [start, end] = a.along < b.along ? [a, b] : [b, a];
        return [{ start, end }];
    });
    const touchesJamb = (point: ReturnType<typeof project>) => jambs.some(([a, b]) => same(point.along, (a.along + b.along) / 2)
        && point.across >= Math.min(a.across, b.across) - tolerance && point.across <= Math.max(a.across, b.across) + tolerance);
    const frames = rails.filter(({ start, end }) => (touchesJamb(start) && touchesJamb(end))
        || rails.some((other) => same(other.start.along, start.along) && same(other.end.along, end.along)
            && !same(other.start.across, start.across)));
    const outer = frames.reduce<typeof frames[number] | undefined>((best, rail) =>
        !best || rail.end.along - rail.start.along > best.end.along - best.start.along ? rail : best, undefined);
    const hasJambAt = (along: number) => jambs.some(([a, b]) => same((a.along + b.along) / 2, along));
    const matchesGapJambs = isGap && hasJambAt(0) && hasJambAt(wallLength);
    if (!outer && !matchesGapJambs) return;
    const low = matchesGapJambs ? 0 : outer!.start.along;
    const high = matchesGapJambs ? wallLength : outer!.end.along;
    if (frames.some(({ start, end }) => start.along < low - tolerance || end.along > high + tolerance)) {
        throw new Error("同一个门窗块在墙段上有多个互不包含的框线范围。");
    }
    const offsetMm = Math.abs(low) <= tolerance ? 0 : low;
    const endMm = Math.abs(high - wallLength) <= tolerance ? wallLength : high;
    const opening: Omit<PlanOpening, "id"> = { kind, wallId: wall.id, offsetMm, widthMm: endMm - offsetMm, hinge: "start", swing: 1 };
    if (kind !== "door" || !arcs.length) return opening;

    const middle = (low + high) / 2;
    const inFrame = (point: ReturnType<typeof project>) => inWall(point) && point.along >= low - tolerance && point.along <= high + tolerance;
    const directions = arcs.flatMap(({ arc, start, end }): Pick<PlanOpening, "hinge" | "swing">[] => {
        if (!arc) return [];
        const center = project(arc.center), a = project(start), b = project(end);
        if (!inFrame(center) || inWall(a) === inWall(b)) return [];
        const [closed, opened] = inWall(a) ? [a, b] : [b, a];
        const startsAtLow = center.along < middle;
        const hingeInset = Math.abs(center.along - (startsAtLow ? low : high));
        const tipInset = Math.abs(closed.along - (startsAtLow ? high : low));
        if (!inFrame(closed) || (closed.along < middle) === startsAtLow || (opened.along < middle) !== startsAtLow
            || tipInset > hingeInset + tolerance) return [];
        return [{ hinge: startsAtLow ? "start" : "end", swing: opened.across < center.across ? -1 : 1 }];
    });
    const direction = directions[0];
    if (!direction) return;
    if (directions.some(({ hinge, swing }) => hinge !== direction.hinge || swing !== direction.swing)) {
        throw new Error("同一个门块的开向不唯一，请核对门框或门扇弧。");
    }
    return { ...opening, ...direction };
}
