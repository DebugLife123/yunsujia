import type { RoomCamera, RoomPoint } from "../room-location";
import type { DxfEntitySource, DxfFloorPlan } from "../dxf-floor-plan";
import type { DraftingStyle } from "./drafting-style";
import { furnitureProfile } from "./furniture-symbols";

export type PlanPoint = RoomPoint;
export type PlanPath = { points: PlanPoint[]; closed: boolean };
export type PlanCalibration = { start: PlanPoint; end: PlanPoint; distanceMm: number };
export type FurnitureSymbol = "sofa" | "chair" | "bed" | "table" | "round" | "cabinet";
export type PlanFurniture = {
    id: string;
    kind: "furniture";
    name: string;
    symbol: FurnitureSymbol;
    center: PlanPoint;
    widthMm: number;
    depthMm: number;
    angle: number;
    frontUnknown?: true;
    profileId?: string;
    insertionPoint?: PlanPoint;
    cadSourceId?: string;
    cadSources?: DxfEntitySource[];
    cadPaths?: PlanPath[];
    product?: { catalogId: string; assetId: string };
};
type CadGuideSources = { cadSegmentIds?: string[]; cadBlockIds?: string[]; cadSources?: DxfEntitySource[] };
export type PlanWall = CadGuideSources & { id: string; kind: "wall"; start: PlanPoint; end: PlanPoint; thicknessMm: number };
export type PlanOpening = CadGuideSources & {
    id: string; kind: "door" | "window" | "open"; wallId: string; offsetMm: number; widthMm: number; swing: 1 | -1; hinge: "start" | "end";
    swingUnknown?: true;
};
export type PlanDimensionAnchor = { kind: "wall" | "opening"; entityId: string; end: "start" | "end" };
export type PlanDimension = {
    id: string; kind: "dimension"; start: PlanPoint; end: PlanPoint;
    // An empty map fixes both points. Older dimensions without a map use coordinate-based linkage.
    anchors?: Partial<Record<PlanDimensionAnchor["end"], PlanDimensionAnchor>>;
    sourceMissing?: boolean;
    offsetMm?: number;
    chainId?: string;
};
export type PlanEntity = PlanFurniture | PlanWall | PlanOpening | PlanDimension;
export type PlanCadSource = Pick<DxfFloorPlan, "fileName" | "bounds" | "insertionUnits" | "sourceDxf">;
export type FloorPlanLayout = { floorPlanId: string; revision?: string; calibration?: PlanCalibration; cadSource?: PlanCadSource; entities: PlanEntity[]; draftingStyle?: DraftingStyle };
export type PlanLayer = "underlay" | "rooms" | "walls" | "furniture" | "dimensions";

export const furniturePresets: Record<FurnitureSymbol, { label: string; width: number; depth: number }> = {
    sofa: { label: "沙发", width: 2100, depth: 900 },
    chair: { label: "椅子", width: 520, depth: 560 },
    bed: { label: "床", width: 1600, depth: 2100 },
    table: { label: "方桌", width: 1200, depth: 650 },
    round: { label: "圆桌", width: 800, depth: 800 },
    cabinet: { label: "柜体", width: 1200, depth: 450 },
};

export function catalogFurnitureSymbol(group: string, type: string, round: boolean): FurnitureSymbol {
    if (round) return "round";
    if (/armchair|lounge chair|休闲椅|扶手椅/i.test(type)) return "chair";
    if (group === "sofa" || group === "chair" || group === "bed") return group;
    return group === "storage" ? "cabinet" : "table";
}

export function entityLayer(entity: PlanEntity): PlanLayer {
    if (entity.kind === "furniture") return "furniture";
    if (entity.kind === "dimension") return "dimensions";
    return "walls";
}

export function planDistance(a: PlanPoint, b: PlanPoint) {
    return Math.hypot(b.x - a.x, b.y - a.y);
}

export function scaleOf(calibration: PlanCalibration | undefined) {
    if (!calibration || !Number.isFinite(calibration.distanceMm) || calibration.distanceMm <= 0) return;
    const span = planDistance(calibration.start, calibration.end);
    return span > 0 ? calibration.distanceMm / span : undefined;
}

export function projectToSegment(point: PlanPoint, start: PlanPoint, end: PlanPoint) {
    const dx = end.x - start.x, dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared ? Math.min(1, Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared)) : 0;
    return { fraction, point: { x: start.x + dx * fraction, y: start.y + dy * fraction } };
}

export function planInterpolate(start: PlanPoint, end: PlanPoint, ratio: number): PlanPoint {
    return { x: start.x + (end.x - start.x) * ratio, y: start.y + (end.y - start.y) * ratio };
}

export function segmentIntersection(a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint) {
    const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
    const cross = (u: PlanPoint, v: PlanPoint) => u.x * v.y - u.y * v.x;
    const determinant = cross(r, s);
    if (Math.abs(determinant) < 1e-8) return;
    const delta = { x: c.x - a.x, y: c.y - a.y };
    const t = cross(delta, s) / determinant, u = cross(delta, r) / determinant;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return planInterpolate(a, b, t);
}

export function wallOpenings(wall: PlanWall, entities: PlanEntity[]) {
    return entities.filter((entry): entry is PlanOpening => "wallId" in entry && entry.wallId === wall.id)
        .sort((a, b) => a.offsetMm - b.offsetMm);
}

export const openingToleranceMm = 0.01;

export function openingError(wall: PlanWall, openings: PlanOpening[], mmPerPixel: number) {
    const wallLength = planDistance(wall.start, wall.end) * mmPerPixel;
    let previousEnd = 0;
    for (const opening of openings) {
        if (opening.offsetMm < 0 || opening.widthMm <= 0 || opening.offsetMm + opening.widthMm > wallLength + openingToleranceMm) return "门窗或开口超出了墙段长度。";
        if (opening.offsetMm < previousEnd - openingToleranceMm) return "同一墙段上的门窗或开口不能重叠。";
        previousEnd = opening.offsetMm + opening.widthMm;
    }
}

export function wallPieces(wall: PlanWall, openings: PlanOpening[], mmPerPixel: number) {
    const span = planDistance(wall.start, wall.end) * mmPerPixel;
    const segments: [PlanPoint, PlanPoint][] = [];
    if (!span) return segments;
    let startMm = 0;
    for (const opening of openings) {
        if (opening.offsetMm > startMm) segments.push([
            planInterpolate(wall.start, wall.end, startMm / span),
            planInterpolate(wall.start, wall.end, opening.offsetMm / span),
        ]);
        startMm = opening.offsetMm + opening.widthMm;
    }
    if (span > startMm) segments.push([planInterpolate(wall.start, wall.end, startMm / span), wall.end]);
    return segments;
}

export function wallFootprint(start: PlanPoint, end: PlanPoint, thickness: number): PlanPoint[] {
    const scale = thickness / (2 * planDistance(start, end));
    const nx = (start.y - end.y) * scale, ny = (end.x - start.x) * scale;
    return [{ x: start.x + nx, y: start.y + ny }, { x: end.x + nx, y: end.y + ny },
        { x: end.x - nx, y: end.y - ny }, { x: start.x - nx, y: start.y - ny }];
}

export const planEntityLabel = {
    furniture: "家具", wall: "墙体", door: "门", window: "窗", open: "开放口", dimension: "尺寸",
} as const;

export function pointInPlanPolygon(point: PlanPoint, polygon: PlanPoint[], boundaryTolerance = 0.01) {
    return polygon.some((start, index) => planDistance(point, projectToSegment(point, start, polygon[(index + 1) % polygon.length]).point) < boundaryTolerance)
        || polygon.reduce((inside, start, index) => {
            const end = polygon[(index + 1) % polygon.length];
            return (start.y > point.y) !== (end.y > point.y) && point.x < start.x + (end.x - start.x) * (point.y - start.y) / (end.y - start.y)
                ? !inside : inside;
        }, false);
}

export function planFurniturePaths(furniture: PlanFurniture) {
    return furniture.cadPaths ?? furnitureProfile(furniture.profileId)?.paths;
}

export function rotateFurniturePoint(furniture: Pick<PlanFurniture, "angle" | "widthMm" | "depthMm">, point: PlanPoint, unit: number): PlanPoint {
    const angle = furniture.angle / 180 * Math.PI;
    const c = Math.cos(angle), s = Math.sin(angle);
    const x = point.x * furniture.widthMm / unit, y = point.y * furniture.depthMm / unit;
    return { x: x * c - y * s, y: x * s + y * c };
}

export function placeFurnitureAt(furniture: Omit<PlanFurniture, "id" | "center">, point: PlanPoint, unit: number) {
    if (!furniture.insertionPoint) return point;
    const offset = rotateFurniturePoint(furniture, furniture.insertionPoint, unit);
    return { x: point.x - offset.x, y: point.y - offset.y };
}

export function planFurnitureCorners(furniture: PlanFurniture, unit: number) {
    return [{ x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }].map((point) => {
        const { x, y } = rotateFurniturePoint(furniture, point, unit);
        return { x: furniture.center.x + x, y: furniture.center.y + y };
    });
}

export function snapFurnitureToWall(furniture: PlanFurniture, wall: PlanWall, unit: number, gapMm: number): PlanPoint {
    const projection = projectToSegment(furniture.center, wall.start, wall.end).point;
    const length = planDistance(wall.start, wall.end);
    if (!length) return furniture.center;
    let normal = { x: -(wall.end.y - wall.start.y) / length, y: (wall.end.x - wall.start.x) / length };
    if ((furniture.center.x - projection.x) * normal.x + (furniture.center.y - projection.y) * normal.y < 0) normal = { x: -normal.x, y: -normal.y };
    const paths = planFurniturePaths(furniture);
    let clearance = 0;
    if (paths?.length) {
        for (const path of paths) for (const point of path.points) {
            const { x, y } = rotateFurniturePoint(furniture, point, unit);
            clearance = Math.max(clearance, -x * normal.x - y * normal.y);
        }
    } else if (furniture.symbol === "round") clearance = furniture.widthMm / unit / 2;
    else clearance = Math.max(...planFurnitureCorners(furniture, unit).map((corner) => (furniture.center.x - corner.x) * normal.x + (furniture.center.y - corner.y) * normal.y));
    const offset = clearance + (wall.thicknessMm / 2 + gapMm) / unit;
    return { x: projection.x + normal.x * offset, y: projection.y + normal.y * offset };
}

export function nextWallConnections(previous: PlanWall, next: PlanWall, entities: PlanEntity[]) {
    const startMoved = planDistance(previous.start, next.start) > 0;
    const endMoved = planDistance(previous.end, next.end) > 0;
    const moveEndpoint = (point: PlanPoint) => {
        if (startMoved && planDistance(point, previous.start) < 0.001) return next.start;
        if (endMoved && planDistance(point, previous.end) < 0.001) return next.end;
        return point;
    };
    return entities.map((entity) => {
        if (entity.id === next.id) return next;
        if (!("start" in entity)) return entity;
        if (entity.kind === "dimension" && entity.anchors) return entity;
        const start = moveEndpoint(entity.start), end = moveEndpoint(entity.end);
        return start === entity.start && end === entity.end ? entity : { ...entity, start, end };
    });
}

export function planRoomEntities(layout: FloorPlanLayout | undefined, points: PlanPoint[], width: number, height: number) {
    const unit = scaleOf(layout?.calibration);
    if (!layout || !unit || points.length < 3 || !(width > 0) || !(height > 0)) return [];
    const polygon = points.map(({ x, y }) => ({ x: x * width, y: y * height }));
    const inRoom = (point: PlanPoint) => pointInPlanPolygon(point, polygon);
    const wallIds = new Set(layout.entities.flatMap((entity) => {
        if (entity.kind !== "wall") return [];
        const { start, end, thicknessMm } = entity;
        const tolerance = thicknessMm / unit / 2;
        const touches = inRoom(start) || inRoom(end) || polygon.some((point, index) => {
            const next = polygon[(index + 1) % polygon.length];
            return Boolean(segmentIntersection(start, end, point, next))
                || planDistance(point, projectToSegment(point, start, end).point) <= tolerance
                || planDistance(start, projectToSegment(start, point, next).point) <= tolerance
                || planDistance(end, projectToSegment(end, point, next).point) <= tolerance;
        });
        return touches ? [entity.id] : [];
    }));
    return layout.entities.filter((entity) => entity.kind === "wall" ? wallIds.has(entity.id)
        : entity.kind === "furniture" ? inRoom(entity.center) : "wallId" in entity && wallIds.has(entity.wallId));
}

export function planFurnitureLabels(entities: PlanEntity[]) {
    return new Map(entities.filter((entity): entity is PlanFurniture => entity.kind === "furniture")
        .map((entity, index) => [entity.id, `F${index + 1} ${entity.name}`]));
}

export function planPositionMm(point: PlanPoint, unit: number) {
    return `(${Math.round(point.x * unit)}, ${Math.round(point.y * unit)})`;
}

export function planViewPosition(point: PlanPoint, camera: RoomCamera, width: number, height: number) {
    const x = point.x - camera.start.x * width, y = point.y - camera.start.y * height;
    const dx = (camera.end.x - camera.start.x) * width, dy = (camera.end.y - camera.start.y) * height;
    const forward = x * dx + y * dy;
    const lateral = y * dx - x * dy;
    if (forward <= 0) return "位于机位身后，可不入画";
    if (Math.abs(lateral) <= forward * 0.1) return "位于拍摄中轴附近";
    return lateral < 0 ? "从机位看在左侧" : "从机位看在右侧";
}

export function planSeatView(furniture: PlanFurniture, camera: RoomCamera, width: number, height: number) {
    if (furniture.frontUnknown || (furniture.symbol !== "chair" && furniture.symbol !== "sofa")) return "";
    const x = camera.start.x * width - furniture.center.x, y = camera.start.y * height - furniture.center.y;
    const front = rotateFurniturePoint(furniture, { x: 0, y: 1 }, furniture.depthMm);
    const facing = x * front.x + y * front.y;
    const across = x * front.y - y * front.x;
    if (!x && !y) return "";
    return `若入画，从机位主要看到${Math.abs(across) > Math.abs(facing) ? "侧面" : facing < 0 ? "靠背外侧" : "正面座位"}`;
}

export function planStructurePrompt(entities: PlanEntity[], unit: number, view?: { camera: RoomCamera; width: number; height: number }) {
    const walls = entities.filter((entity): entity is PlanWall => entity.kind === "wall");
    if (!walls.length) return "";
    return [
        "已绘制的墙和开口（坐标以整个户型底图左上角为原点，X 向右、Y 向下，单位 mm）：",
        ...walls.map((wall) => {
            const lengthMm = view ? planDistance(wall.start, wall.end) * unit : 0;
            const openings = wallOpenings(wall, entities).map((opening) => {
                const dimensions = `${planEntityLabel[opening.kind]}距起点 ${Math.round(opening.offsetMm)} mm、宽 ${Math.round(opening.widthMm)} mm`;
                if (!view || !lengthMm) return dimensions;
                const center = planInterpolate(wall.start, wall.end, (opening.offsetMm + opening.widthMm / 2) / lengthMm);
                return `${dimensions}，洞口中心${planViewPosition(center, view.camera, view.width, view.height)}`;
            });
            return `- ${planPositionMm(wall.start, unit)} 到 ${planPositionMm(wall.end, unit)}，厚 ${Math.round(wall.thicknessMm)} mm${openings.length ? `，${openings.join("；")}` : ""}。`;
        }),
    ].join("\n");
}
