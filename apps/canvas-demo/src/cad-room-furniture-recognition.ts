import { canvasFetch } from "./hosted";
import type { IDxf, IInsertEntity } from "dxf-parser";
import { cadFloorPlanTransform, type CadFloorPlanRegistration } from "./cad-floor-plan-registration";
import { cadBlockLocalFront, cadPlacedFurniture } from "./cad-room-furniture";
import { cadRoomLinkSources, isCadFurnitureLineType, isCadFurnitureType, type CadFurnitureLink, type CadRoomLink } from "./cad-room-links";
import { cadRoomSourceGeometry } from "./cad-room-linework";
import { dxfUnitMillimeters, type DxfEntitySource, type DxfOutline } from "./dxf-floor-plan";
import { collectDxfOutlines } from "./dxf-floor-plan-geometry";
import { furniturePresets, planDistance, pointInPlanPolygon, type FurnitureSymbol, type PlanFurniture } from "./floor-plan-editor/layout";
import type { InteriorWorkflowRoom } from "./interior-workflow-persistence";
import { isRoomLocationValid, normalizeRoomPolygon, type RoomPoint } from "./room-location";

type Source = Pick<DxfEntitySource, "handle" | "type">;
type Box = [left: number, top: number, right: number, bottom: number];
type Pixel = [x: number, y: number];
export type CadRoomFurnitureInput = {
    roomName: string;
    roomType: string;
    imageDataUrl: string;
    boundary: Pixel[];
    entities: { id: number; type: string; layer: string; bounds: Box; vertices?: Pixel[]; block?: string }[];
};
export type CadRoomFurnitureSuggestion = { ids: number[]; symbol: FurnitureSymbol; name?: string; front?: Pixel };
type Candidate = { source: Source; outlines: DxfOutline[]; insert?: IInsertEntity };

function boundsOf(points: RoomPoint[]): Box {
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const { x, y } of points) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
    }
    return [left, top, right, bottom];
}

function drawingLayer(layer: string) {
    return !/(?:PLANTS?|HATCH|植栽|绿植|填充)/i.test(layer);
}

function furnitureLayer(layer: string) {
    return !/(?:^|[-_])(?:WALL|DOOR|WINDOW|TEXT|DIM|AXIS|墙(?:体)?|门窗?|窗|标注|尺寸|文字|轴线)(?:$|[-_])/i.test(layer);
}

export async function recognizeCadRoomFurniture(
    drawing: IDxf, registration: CadFloorPlanRegistration,
    room: InteriorWorkflowRoom, links: CadRoomLink[], signal: AbortSignal, compositeBlocks: ReadonlySet<string>,
) {
    const mmPerUnit = dxfUnitMillimeters(drawing.header?.["$INSUNITS"]);
    if (!mmPerUnit) throw new Error("请先在 CAD 中设置实际图纸单位。");
    const transform = cadFloorPlanTransform(registration);
    const boundaryLink = links.find((link) => link.roomId === room.id && link.role === "boundary");
    let roomPoints = isRoomLocationValid(room.location, registration.floorPlanId) ? room.location.points : undefined;
    if (boundaryLink) {
        const entities = drawing.entities.filter(({ handle, type }) => typeof handle === "string"
            && String(handle).toUpperCase() === boundaryLink.handle.toUpperCase() && type === boundaryLink.type);
        const boundary = collectDxfOutlines({ ...drawing, entities }).outlines.find(({ closed }) => closed);
        roomPoints = normalizeRoomPolygon(boundary?.points.map(transform.toImage));
        if (!roomPoints) throw new Error("当前关联的 CAD 房间边界无法读取，请核对该轮廓。");
    }
    if (!roomPoints) throw new Error("请先在画布标出该房间范围，或在 CAD 关联它的闭合边界。");

    const roomPolygon = roomPoints.map(transform.toCad);
    const [minX, minY, maxX, maxY] = boundsOf(roomPolygon);
    const margin = Math.min(maxX - minX, maxY - minY) * 0.09;
    const scale = 1280 / Math.max(maxX - minX + margin * 2, maxY - minY + margin * 2);
    if (!(margin > 0 && scale > 0 && Number.isFinite(scale))) throw new Error("房间范围无法投影到当前 CAD 图纸。");
    const left = minX - margin, right = maxX + margin, bottom = minY - margin, top = maxY + margin;
    const project = ({ x, y }: RoomPoint) => ({ x: (x - left) * scale, y: (top - y) * scale });
    const pixel = ({ x, y }: RoomPoint): Pixel => [Math.round(x), Math.round(y)];
    const polygon = roomPolygon.map(project);
    const roots = new Map(drawing.entities.flatMap((entity) => {
        const rawHandle: unknown = entity.handle;
        return typeof rawHandle === "string" ? [[rawHandle.toUpperCase(), entity] as const] : [];
    }));
    const geometry = cadRoomSourceGeometry(drawing);
    const outlines = geometry.outlines.filter(({ layer, points }) => drawingLayer(layer)
        && !points.every(({ x }) => x < left) && !points.every(({ x }) => x > right)
        && !points.every(({ y }) => y < bottom) && !points.every(({ y }) => y > top));
    const localOutlines = new Set(outlines);
    const localBlocks = new Set(outlines.flatMap(({ blockId }) => blockId ? [blockId] : []));
    const { blockInstances } = geometry;
    const blockSources = new Map(blockInstances.map(({ id, source }) => [id, source]));
    const groups = new Map<string, { source: Source; outlines: DxfOutline[] }>();
    const associated = new Set(links.flatMap(cadRoomLinkSources).map(({ handle }) => handle.toUpperCase()));
    const ownedOutlines = new Set<string>();
    for (const outline of geometry.outlines) {
        if (outline.blockId ? !localBlocks.has(outline.blockId) : !localOutlines.has(outline)) continue;
        const rootInsert = outline.source?.within?.[0];
        const source = outline.blockId ? blockSources.get(outline.blockId)
            ?? (rootInsert && { ...rootInsert, type: "INSERT" as const }) : outline.source;
        const rootHandle = rootInsert?.handle ?? source?.handle;
        if (rootHandle && (associated.has(rootHandle.toUpperCase()) || compositeBlocks.has(rootHandle.toUpperCase()))) {
            ownedOutlines.add(outline.id);
            continue;
        }
        if (!source || source.type === "HATCH" || source.cell !== undefined || associated.has(source.handle.toUpperCase())
            || compositeBlocks.has(source.handle.toUpperCase())) continue;
        const existing = groups.get(source.handle);
        if (existing) existing.outlines.push(outline);
        else groups.set(source.handle, { source, outlines: [outline] });
    }

    const candidates = new Map<number, Candidate>();
    const entries: CadRoomFurnitureInput["entities"] = [];
    const detectedLabels: { id: number; at: Pixel; primary: boolean }[] = [];
    const imageWidth = Math.ceil((right - left) * scale), imageHeight = Math.ceil((top - bottom) * scale);
    for (const { source, outlines } of groups.values()) {
        const root = roots.get(source.handle);
        const layer = root?.layer || "0";
        if (!furnitureLayer(layer)) continue;
        const points = outlines.flatMap(({ points }) => points.map(project));
        const [l, t, r, b] = boundsOf(points);
        const center = { x: (l + r) / 2, y: (t + b) / 2 };
        const span = Math.hypot(r - l, b - t);
        if (!pointInPlanPolygon(center, polygon) || span < 3 || l < -1 || t < -1 || r > imageWidth + 1 || b > imageHeight + 1) continue;
        const insert = source.type === "INSERT" ? root as IInsertEntity : undefined;
        const id = candidates.size + 1;
        candidates.set(id, { source, outlines, insert });
        entries.push({ id, type: source.type, layer, bounds: [l, t, r, b].map(Math.round) as Box,
            ...(insert?.name ? { block: insert.name } : {}),
            ...(!insert && points.length <= 12 ? { vertices: points.map(pixel) } : {}) });
        const primary = source.type === "INSERT" || outlines[0].closed;
        if (primary || (span >= 45 && (source.type === "LWPOLYLINE" || source.type === "POLYLINE"))) {
            detectedLabels.push({ id, at: pixel({ x: Math.min(r, imageWidth - 25), y: Math.max(t, 14) }), primary });
        }
    }
    const measurements = new Map<string, PlanFurniture>();
    if (!entries.length) return { furniture: [], skipped: 0, measurements };
    if (entries.length > 900) throw new Error("当前房间图元过于密集。可隐藏无关图层后重新识别。");

    const canvas = document.createElement("canvas");
    canvas.width = imageWidth;
    canvas.height = imageHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法绘制用于识别的 CAD 局部图。");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (const outline of outlines) {
        context.strokeStyle = ownedOutlines.has(outline.id) ? "#047857" : "#262626";
        context.beginPath();
        outline.points.map(project).forEach(({ x, y }, index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
        if (outline.closed) context.closePath();
        context.stroke();
    }
    context.strokeStyle = "#1d4ed8";
    context.lineWidth = 1.5;
    context.setLineDash([6, 4]);
    context.beginPath();
    polygon.forEach(({ x, y }, index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
    context.closePath();
    context.stroke();
    context.font = "bold 12px sans-serif";
    context.strokeStyle = "#fff";
    context.fillStyle = "#9a3412";
    context.lineWidth = 3;
    context.setLineDash([]);
    const labelSlots = new Set<string>();
    for (const { id, at: [x, y] } of detectedLabels.sort((a, b) => Number(b.primary) - Number(a.primary))) {
        const slot = JSON.stringify([Math.round(x / 28), Math.round(y / 16)]);
        if (labelSlots.has(slot)) continue;
        labelSlots.add(slot);
        context.strokeText(String(id), x, y);
        context.fillText(String(id), x, y);
    }

    const input: CadRoomFurnitureInput = {
        roomName: room.name, roomType: room.type, imageDataUrl: canvas.toDataURL("image/png"), boundary: polygon.map(pixel), entities: entries,
    };
    signal.throwIfAborted();
    const response = await canvasFetch("/api/ai/recognize-cad-room-furniture", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal,
    });
    if (response.status === 404) throw new Error("CAD 家具识别接口尚未加载，请重启 Canvas Demo 服务。");
    const result = await response.json() as { furniture?: CadRoomFurnitureSuggestion[]; error?: string; skipped?: number };
    if (!response.ok || !Array.isArray(result.furniture)) throw new Error(result.error || "CAD 家具识别失败，请重试。");

    const planPixel = (point: RoomPoint) => {
        const { x, y } = transform.toImage(point);
        return { x: x * registration.width, y: y * registration.height };
    };
    const planPolygon = roomPolygon.map(planPixel);
    const [first, second] = registration.points;
    const unit = planDistance(first.cad, second.cad) * mmPerUnit / planDistance(planPixel(first.cad), planPixel(second.cad));
    const used = new Set<number>();
    const furniture: CadFurnitureLink[] = [];
    let skipped = result.skipped ?? 0;
    for (const suggestion of result.furniture) {
        const objects = suggestion.ids.flatMap((id) => candidates.get(id) ?? []);
        const link = furnitureLink(room.id, suggestion, objects);
        if (!link || suggestion.ids.some((id) => used.has(id))) { skipped++; continue; }
        const paths = objects.flatMap(({ outlines }) => outlines);
        try {
            const measured = cadPlacedFurniture(link, objects[0].insert, paths, planPixel, unit);
            if (!pointInPlanPolygon(measured.center, planPolygon)) { skipped++; continue; }
            measurements.set(link.handle, measured);
        } catch {
            skipped++;
            continue;
        }
        furniture.push(link);
        suggestion.ids.forEach((id) => used.add(id));
    }
    return { furniture, skipped, measurements };
}

function furnitureLink(roomId: string, suggestion: CadRoomFurnitureSuggestion, objects: Candidate[]): CadFurnitureLink | undefined {
    if (!objects.length || objects.length !== suggestion.ids.length || new Set(suggestion.ids).size !== objects.length) return;
    const symbol = suggestion.symbol;
    if (!Object.hasOwn(furniturePresets, symbol)) return;
    const data = { roomId, role: "furniture" as const, symbol, name: suggestion.name?.trim().slice(0, 60) || undefined, identifiedBy: "vision" as const };
    const [first] = objects;
    const source = first.source;
    const tip = suggestion.front && { x: suggestion.front[0], y: -suggestion.front[1] };
    const origin = { x: 0, y: 0 };
    if (objects.length === 1 && isCadFurnitureType(source.type) && (first.insert || first.outlines[0].closed)) {
        const insert = first.insert;
        const front = tip && source.type !== "CIRCLE" ? cadBlockLocalFront(origin, tip, (insert?.rotation ?? 0) * Math.PI / 180,
            { x: insert?.xScale ?? 1, y: insert?.yScale ?? 1 }) : undefined;
        return { ...data, handle: source.handle, type: source.type, front };
    }
    const lines = objects.flatMap(({ source: line }) => isCadFurnitureLineType(line.type) ? [{ handle: line.handle, type: line.type }] : []);
    if (lines.length < 2 || lines.length !== objects.length) return;
    const [primary, ...members] = lines.sort((a, b) => a.handle.localeCompare(b.handle));
    const front = tip && cadBlockLocalFront(origin, tip, 0, { x: 1, y: 1 });
    return { ...data, ...primary, members, front };
}
