import { planDistance, planFurniturePaths, planInterpolate, scaleOf, type FloorPlanLayout, type PlanFurniture, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";
import { planWallOutline } from "./wall-outline";
import type { DimensionStyle, DraftingLayer } from "./drafting-style";

export type PlanStroke =
    | { type: "line"; points: PlanPoint[]; closed?: boolean; dashed?: boolean }
    | { type: "wall-region"; rings: PlanPoint[][] }
    | { type: "circle"; center: PlanPoint; radius: number }
    | { type: "arc"; center: PlanPoint; radius: number; start: number; end: number; counterclockwise: boolean }
    | { type: "text"; at: PlanPoint; value: string }
    | { type: "dimension"; start: PlanPoint; end: PlanPoint; lengthMm: number; offsetMm?: number };
export type PlanDrawing = { layer: DraftingLayer; strokes: PlanStroke[] };
type DimensionStroke = Extract<PlanStroke, { type: "dimension" }>;

export function dimensionDrawing({ start, end, lengthMm, offsetMm }: DimensionStroke, style: DimensionStyle, unit: number) {
    const ordered = start.x < end.x || start.x === end.x && start.y <= end.y ? [start, end] : [end, start];
    const [first, second] = ordered;
    const length = lengthMm / unit;
    const dx = (second.x - first.x) / length, dy = (second.y - first.y) / length;
    const at = (point: PlanPoint, along: number, outward: number) =>
        ({ x: point.x + dx * along + dy * outward, y: point.y + dy * along - dx * outward });
    const offset = (offsetMm ?? style.offsetMm) / unit;
    const side = offset < 0 ? -1 : 1;
    const marker = style.markerMm / unit;
    const textSize = style.textMm / unit;
    const a = at(first, 0, offset), b = at(second, 0, offset);
    const extensions = [first, second].map((point) => [point, at(point, 0, offset + side * marker / 2)]);
    const markers = style.marker === "tick"
        ? [a, b].map((point) => [at(point, -marker / 2, -marker / 2), at(point, marker / 2, marker / 2)])
        : [[a, at(a, marker, -marker / 6), at(a, marker, marker / 6)], [b, at(b, -marker, -marker / 6), at(b, -marker, marker / 6)]];
    return { first, second, a, b, extensions, markers, textSize,
        textAt: at(planInterpolate(a, b, 0.5), 0, textSize * 0.7), angle: Math.atan2(dy, dx),
        line: style.marker === "tick" ? [at(a, -marker / 2, 0), at(b, marker / 2, 0)] : [a, b],
        text: `${Math.round(lengthMm)} mm` };
}

export function drawFurniture(furniture: PlanFurniture, unit: number): PlanStroke[] {
    const halfWidth = furniture.widthMm / unit / 2, halfDepth = furniture.depthMm / unit / 2;
    const angle = furniture.angle / 180 * Math.PI, cos = Math.cos(angle), sin = Math.sin(angle);
    const at = ([x, y]: [number, number]) => ({ x: furniture.center.x + x * cos - y * sin, y: furniture.center.y + x * sin + y * cos });
    const line = (points: [number, number][], closed?: boolean): PlanStroke => ({ type: "line", closed, points: points.map(at) });
    const rect = (left: number, top: number, right: number, bottom: number) => line([[left, top], [right, top], [right, bottom], [left, bottom]], true);
    const paths = planFurniturePaths(furniture);
    const strokes: PlanStroke[] = paths
        ? paths.map(({ points, closed }) => line(points.map(({ x, y }) => [x * halfWidth * 2, y * halfDepth * 2]), closed))
        : furniture.symbol === "round" ? [{ type: "circle", center: furniture.center, radius: halfWidth }]
            : [rect(-halfWidth, -halfDepth, halfWidth, halfDepth)];
    if (!paths && (furniture.symbol === "sofa" || furniture.symbol === "chair")) {
        const back = -halfDepth * 0.56;
        strokes.push(line([[-halfWidth, back], [halfWidth, back]]));
        if (furniture.symbol === "sofa") strokes.push(line([[0, back], [0, halfDepth]]));
    }
    if (!paths && furniture.symbol === "bed") {
        strokes.push(rect(-halfWidth * 0.84, -halfDepth * 0.84, halfWidth * 0.84, -halfDepth * 0.46));
        strokes.push(line([[-halfWidth, -halfDepth * 0.32], [halfWidth, -halfDepth * 0.32]]));
    }
    if (!paths && furniture.symbol === "cabinet") strokes.push(line([[0, -halfDepth], [0, halfDepth]]));
    const tip = Math.min(halfWidth, halfDepth) * 0.2;
    if (!furniture.frontUnknown) strokes.push(line([[-tip, halfDepth - tip * 2], [0, halfDepth - tip / 2], [tip, halfDepth - tip * 2]]));
    return strokes;
}

export function drawOpening(opening: PlanOpening, wall: PlanWall, unit: number): PlanStroke[] {
    const length = planDistance(wall.start, wall.end);
    if (!length) return [];
    const direction = Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x);
    const start = planInterpolate(wall.start, wall.end, opening.offsetMm / (length * unit));
    const width = opening.widthMm / unit, depth = wall.thicknessMm / unit / 2;
    const cos = Math.cos(direction), sin = Math.sin(direction);
    const at = (x: number, y: number) => ({ x: start.x + x * cos - y * sin, y: start.y + x * sin + y * cos });
    if (opening.kind === "open") return [{ type: "line", points: [start, at(width, 0)], dashed: true }];
    if (opening.kind === "window") return [
        { type: "line", points: [at(0, -depth), at(width, -depth), at(width, depth), at(0, depth)], closed: true },
        { type: "line", points: [start, at(width, 0)] },
    ];
    if (opening.swingUnknown) return [
        { type: "line", points: [at(0, -depth), at(0, depth)] },
        { type: "line", points: [at(width, -depth), at(width, depth)] },
    ];
    const hinge = opening.hinge === "start" ? start : at(width, 0);
    const endAngle = direction + opening.swing * Math.PI / 2;
    const startAngle = direction + (opening.hinge === "end" ? Math.PI : 0);
    return [
        { type: "line", points: [hinge, { x: hinge.x + Math.cos(endAngle) * width, y: hinge.y + Math.sin(endAngle) * width }] },
        { type: "arc", center: hinge, radius: width, start: startAngle, end: endAngle, counterclockwise: (opening.hinge === "end") === (opening.swing === 1) },
    ];
}

export function layoutDrawing(layout: FloorPlanLayout, furnitureLabels?: ReadonlyMap<string, string>): PlanDrawing[] {
    const unit = scaleOf(layout.calibration);
    if (!unit) return [];
    const walls = new Map(layout.entities.flatMap((item) => item.kind === "wall" ? [[item.id, item] as const] : []));
    const byWall = new Map<string, PlanOpening[]>();
    for (const item of layout.entities) {
        if (!("wallId" in item)) continue;
        const openings = byWall.get(item.wallId) ?? [];
        openings.push(item);
        byWall.set(item.wallId, openings);
    }
    for (const entries of byWall.values()) entries.sort((a, b) => a.offsetMm - b.offsetMm);
    const wallDrawing: PlanDrawing = { layer: "walls", strokes: planWallOutline(walls.values(), byWall, unit)
        .map((rings) => ({ type: "wall-region", rings })) };
    return [wallDrawing, ...layout.entities.flatMap<PlanDrawing>((item) => {
        if (item.kind === "wall") return [];
        if (item.kind === "dimension") return item.sourceMissing || !planDistance(item.start, item.end) ? [] : [{ layer: "dimensions",
            strokes: [{ type: "dimension", start: item.start, end: item.end, lengthMm: planDistance(item.start, item.end) * unit, offsetMm: item.offsetMm }] }];
        if (item.kind === "furniture") return [{ layer: "furniture", strokes: [...drawFurniture(item, unit), { type: "text", at: item.center, value: furnitureLabels?.get(item.id) ?? item.name }] }];
        const wall = walls.get(item.wallId);
        return wall ? [{ layer: "openings", strokes: drawOpening(item, wall, unit) }] : [];
    })];
}

export function downloadPlanFile(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name.replace(/[\\/:*?"<>|]/g, "-");
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
