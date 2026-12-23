import { cadFloorPlanTransform } from "./cad-floor-plan-registration";
import { cadFurnitureDefaultFront } from "./cad-room-furniture";
import { cadRoomLinkSources, isCadFurnitureType, type CadFurnitureLink } from "./cad-room-links";
import { readProjectCadPlanSource } from "./cad-room-structure";
import { cadOutlineStructureLayer } from "./cad-room-topology";
import { dxfSourceKey, dxfUnitMillimeters } from "./dxf-floor-plan";
import { collectDxfOutlines } from "./dxf-floor-plan-geometry";
import { cadFurnitureShapeFromDxf, fitCadFurniture, listCadFurniture } from "./floor-plan-editor/cad-furniture";
import { furnitureProfileFromCadBlock } from "./floor-plan-editor/furniture-symbols";
import { planDistance, planInterpolate, pointInPlanPolygon, projectToSegment } from "./floor-plan-editor/layout";
import type { ProjectCadDrawing } from "./project-cad-drawing";
import { roomCameraColor, roomCameraGeometry, roomLocationBounds, type RoomCamera, type RoomLocation, type RoomPoint } from "./room-location";

type Bounds = ReturnType<typeof roomLocationBounds>;
type CadCircle = { handle: string; rootHandle: string; layer: string; center: RoomPoint; radius: number; diameterMm: number };
type CadEdge = { start: RoomPoint; end: RoomPoint; length: number };
type CadFurnitureCandidate = {
    center: RoomPoint; category: string; handle: string; rootHandle: string; layer: string; blockName?: string;
    width: number; depth: number; diameterMm?: number; block?: Omit<CadFurnitureLink, "roomId" | "type" | "members"> & { type: "INSERT" };
    canAssociate: boolean;
};
export type CadReferenceMark = { label: string; point: RoomPoint; color: string; end?: RoomPoint; labelOnly?: boolean };

function cadRoomGeometry(source: Awaited<ReturnType<typeof readProjectCadPlanSource>>) {
    const geometry = collectDxfOutlines(source);
    const blockLayers = new Map(geometry.blockInstances.map(({ id, layer }) => [id, layer]));
    const blockLineCounts = new Map<string, { structure: number; total: number }>();
    for (const outline of geometry.outlines) {
        const handle = outline.source?.within?.[0]?.handle;
        const blockLayer = outline.blockId && blockLayers.get(outline.blockId);
        if (!handle || !blockLayer || !isFurnitureLayer(blockLayer) || outline.layer === blockLayer) continue;
        const root = handle.toUpperCase();
        const counts = blockLineCounts.get(root) ?? { structure: 0, total: 0 };
        if (cadOutlineStructureLayer(outline)) counts.structure++;
        counts.total++;
        blockLineCounts.set(root, counts);
    }
    // Include the geometry that inherited the furniture layer in the denominator.
    for (const outline of geometry.outlines) {
        const handle = outline.source?.within?.[0]?.handle;
        if (!handle || !outline.blockId || outline.layer !== blockLayers.get(outline.blockId)) continue;
        const counts = blockLineCounts.get(handle.toUpperCase());
        if (counts) counts.total++;
    }
    const nonFurnitureBlocks = new Set([...blockLineCounts].flatMap(([handle, { structure, total }]) =>
        structure >= 2 && structure / total >= 0.8 ? [handle] : []));
    return { ...geometry, nonFurnitureBlocks };
}

let cachedOutlines: { source: Awaited<ReturnType<typeof readProjectCadPlanSource>>; geometry: ReturnType<typeof cadRoomGeometry> } | undefined;

export function cadRoomSourceGeometry(source: Awaited<ReturnType<typeof readProjectCadPlanSource>>) {
    if (cachedOutlines?.source !== source || !(cachedOutlines.geometry.nonFurnitureBlocks instanceof Set)) {
        cachedOutlines = { source, geometry: cadRoomGeometry(source) };
    }
    return cachedOutlines.geometry;
}

export function cadNonFurnitureCompositeHandles(drawing: Awaited<ReturnType<typeof readProjectCadPlanSource>>) {
    const blocks = new Map(Object.entries(drawing.blocks ?? {}).map(([name, block]) => [name.toLowerCase(), block]));
    const byHandle = new Map((drawing.entities ?? []).flatMap((entity) =>
        entity.handle != null ? [[String(entity.handle).toUpperCase(), entity] as const] : []));
    const roles = new Map<string, "wall" | "furniture" | "other">();
    const role = (layer: string): "wall" | "furniture" | "other" => {
        const name = layer.trim().replace(/^\d+[-_]/, "");
        if (/^(?:A[-_])?WALL(?:S|[-_]EXT|[-_]INT)?$|^(?:墙|墙体|墙线|承重墙|隔墙|新建墙体)$|^(?:A[-_])?DOORS?$|^(?:门|门线|门洞)$|^(?:A[-_])?(?:WIN|WINDOW|WINDOWS|GLAZ)$|^(?:窗|窗线|窗户)$/i.test(name)) return "wall";
        if (/^(?:FF[-_]FURN(?:ITURE)?|(?:活动家具|固定家具|家具|家具线))$/i.test(name)) return "furniture";
        return "other";
    };
    const countBlock = (name: string | undefined, inheritedLayer: string, stack: Set<string>): { wall: number; furniture: number; other: number } => {
        const key = name?.toLowerCase();
        const block = key && blocks.get(key);
        if (!key || !block || stack.has(key)) return { wall: 0, furniture: 0, other: 0 };
        const nextStack = new Set(stack).add(key);
        return block.entities.reduce((total, entity) => {
            const layer = entity.layer && entity.layer !== "0" ? entity.layer : inheritedLayer;
            if (entity.type === "INSERT") {
                const child = countBlock("name" in entity && typeof entity.name === "string" ? entity.name : undefined, layer, nextStack);
                total.wall += child.wall;
                total.furniture += child.furniture;
                total.other += child.other;
            } else {
                total[role(layer)]++;
            }
            return total;
        }, { wall: 0, furniture: 0, other: 0 });
    };
    for (const [handle, entity] of byHandle) {
        if (entity.type !== "INSERT" || !("name" in entity) || typeof entity.name !== "string") continue;
        if (furnitureProfileFromCadBlock(entity.name)) continue;
        const counts = countBlock(entity.name, entity.layer || "0", new Set());
        const total = counts.wall + counts.furniture + counts.other;
        if (counts.wall >= 6 && counts.wall / Math.max(total, 1) >= 0.45 && counts.wall >= counts.furniture * 3) {
            roles.set(handle, "wall");
        }
    }
    return new Set([...roles].flatMap(([handle, value]) => value === "wall" ? [handle] : []));
}

function overlappingRoomCircles(circles: CadCircle[], roomPolygon: RoomPoint[]) {
    const inside = circles.filter(({ center, radius, diameterMm }) =>
        diameterMm >= 250 && diameterMm <= 1800 && pointInPlanPolygon(center, roomPolygon)
        && roomPolygon.every((start, index) => planDistance(center,
            projectToSegment(center, start, roomPolygon[(index + 1) % roomPolygon.length]).point) >= radius - 0.01))
        .sort((a, b) => b.radius - a.radius);
    // A concentric inner ring can also intersect a neighboring circle, so keep
    // the outer contour before searching for partial overlaps.
    const candidates: CadCircle[] = [];
    for (const circle of inside) {
        if (!candidates.some((other) => planDistance(other.center, circle.center) <= circle.radius * 0.01)) {
            candidates.push(circle);
        }
    }
    const overlapping = new Set<string>();
    for (let index = 0; index < candidates.length; index++) {
        const first = candidates[index];
        for (let next = index + 1; next < candidates.length; next++) {
            const second = candidates[next];
            const separation = planDistance(first.center, second.center);
            // Nested contours and tangent circles do not establish two overlapping objects.
            const tolerance = Math.min(first.radius, second.radius) * 0.05;
            if (separation <= Math.abs(first.radius - second.radius) + tolerance
                || separation >= first.radius + second.radius - tolerance) continue;
            overlapping.add(first.handle);
            overlapping.add(second.handle);
        }
    }
    return new Map(candidates.filter(({ handle }) => overlapping.has(handle)).map((circle) => [circle.handle, circle]));
}

function clipLine(start: RoomPoint, end: RoomPoint, bounds: Bounds): [RoomPoint, RoomPoint] | undefined {
    let from = 0, to = 1;
    const dx = end.x - start.x, dy = end.y - start.y;
    for (const [step, offset] of [
        [-dx, start.x - bounds.left], [dx, bounds.right - start.x],
        [-dy, start.y - bounds.top], [dy, bounds.bottom - start.y],
    ]) {
        if (step === 0) {
            if (offset < 0) return;
            continue;
        }
        if (step < 0) from = Math.max(from, offset / step);
        else to = Math.min(to, offset / step);
        if (from >= to) return;
    }
    return [planInterpolate(start, end, from), planInterpolate(start, end, to)];
}

export async function readCadRoomLinework(drawing: ProjectCadDrawing, location: RoomLocation, image: { width: number; height: number },
    signal: AbortSignal, camera?: RoomCamera) {
    const registration = drawing.registration;
    if (!registration || registration.floorPlanId !== location.floorPlanId
        || registration.width !== image.width || registration.height !== image.height) {
        throw new Error("当前户型与 CAD 坐标尚未配准。");
    }
    const source = await readProjectCadPlanSource(drawing);
    signal.throwIfAborted();
    const cadUnit = dxfUnitMillimeters(source.header?.["$INSUNITS"]);
    const { width, height } = image;
    const transform = cadFloorPlanTransform(registration);
    const toPixels = ({ x, y }: RoomPoint) => ({ x: x * width, y: y * height });
    const [first, second] = registration.points;
    const cadUnitsPerPixel = planDistance(first.cad, second.cad) / planDistance(toPixels(first.image), toPixels(second.image));
    if (!Number.isFinite(cadUnitsPerPixel) || cadUnitsPerPixel <= 0) throw new Error("CAD 配准比例无效。");
    const unit = cadUnit === undefined ? undefined : cadUnitsPerPixel * cadUnit;
    const coordinateScale = unit ?? cadUnitsPerPixel;
    const coordinateUnit = unit === undefined ? "CAD 图纸单位" : "mm";

    const geometry = cadRoomSourceGeometry(source);
    const compositeWallBlocks = cadNonFurnitureCompositeHandles(source);
    const project = (point: RoomPoint) => toPixels(transform.toImage(point));
    const roomPolygon = location.points.map(toPixels);
    const dividers = (drawing.floorPlanCrop?.dividers ?? []).map(({ start, end }) => ({ start: project(start), end: project(end) }))
        .filter(({ start, end }) => pointInPlanPolygon(planInterpolate(start, end, 0.5), roomPolygon));
    const reserved = new Set(drawing.roomLinks?.flatMap((link) => cadRoomLinkSources(link).map(({ handle }) => handle.toUpperCase())));
    const nestedNonFurnitureBlocks = geometry.nonFurnitureBlocks instanceof Set ? geometry.nonFurnitureBlocks : new Set<string>();
    const rootStructure = new Set([...nestedNonFurnitureBlocks, ...compositeWallBlocks]);
    const roots = new Map(source.entities.flatMap((entity) => {
        const handle: unknown = entity.handle;
        return typeof handle === "string" ? [[handle.toUpperCase(), entity] as const] : [];
    }));
    const canAssociateRoot = (handle: string) => {
        const type = roots.get(handle)?.type;
        return Boolean(type && isCadFurnitureType(type));
    };
    for (const outline of geometry.outlines) {
        const identified = outline.source;
        const root = identified?.within?.[0]?.handle ?? identified?.handle;
        const rootKey = root?.toUpperCase();
        if (!rootKey || !cadOutlineStructureLayer(outline) || isFurnitureLayer(roots.get(rootKey)?.layer ?? "")) continue;
        rootStructure.add(rootKey);
    }
    const circles = cadUnit === undefined ? [] : geometry.outlines.flatMap(({ circle, source, layer }) => {
        if (!circle || !source || (layer !== "0" && !isFurnitureLayer(layer))) return [];
        const rootHandle = source.within?.[0]?.handle ?? source.handle;
        if (rootStructure.has(rootHandle.toUpperCase())) return [];
        return [{ handle: dxfSourceKey(source), rootHandle, layer, center: project(circle.center),
            radius: circle.radius / cadUnitsPerPixel, diameterMm: circle.radius * cadUnit * 2 }];
    });
    const overlappingCircles = [...overlappingRoomCircles(circles, roomPolygon).values()];
    const circleRoots = new Set(overlappingCircles.map(({ rootHandle }) => rootHandle.toUpperCase()));
    const measuredCircles: CadFurnitureCandidate[] = overlappingCircles.filter(({ rootHandle }) => !reserved.has(rootHandle.toUpperCase()))
        .map(({ handle, rootHandle, layer, center, diameterMm }) => ({
            center, category: "相叠圆形轮廓（用途未标注）", handle, rootHandle, layer, blockName: undefined,
            width: diameterMm, depth: diameterMm, diameterMm,
            canAssociate: handle.toUpperCase() === rootHandle.toUpperCase() && canAssociateRoot(rootHandle.toUpperCase()),
        }));
    const candidateFurniture: CadFurnitureCandidate[] = [...listCadFurniture(geometry)].flatMap(([layer, candidates]) => candidates.flatMap((candidate) => {
        const handle = candidate.source?.handle
            ?? candidate.outlines.find(({ source }) => source?.within?.length)?.source?.within?.[0]?.handle;
        const rootHandle = candidate.source?.within?.[0]?.handle ?? handle;
        const rootKey = rootHandle?.toUpperCase();
        if (!handle || !rootHandle || !rootKey || candidate.source?.type === "HATCH" || reserved.has(rootKey)
            || circleRoots.has(rootKey) || rootStructure.has(rootKey)) return [];
        const profile = furnitureProfileFromCadBlock(candidate.name);
        if (!profile && !isFurnitureLayer(layer)) return [];
        const circular = candidate.source?.type === "CIRCLE" || candidate.source?.type === "ELLIPSE";
        const shape = cadFurnitureShapeFromDxf(candidate, project);
        if (!shape) return [];
        const { left, top, right, bottom } = shape.bounds;
        const corners = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
        if (!corners.every((point) => pointInPlanPolygon(point, roomPolygon))) return [];
        const fitted = fitCadFurniture(shape, coordinateScale, 0);
        if (!fitted) return [];
        const block = profile && candidate.source?.type === "INSERT" && !candidate.source.within?.length && candidate.source.cell === undefined
            ? { handle, type: "INSERT" as const, symbol: profile.symbol, role: "furniture" as const,
                identifiedBy: "block" as const, front: cadFurnitureDefaultFront } satisfies Omit<CadFurnitureLink, "roomId"> : undefined;
        const category = profile?.label ?? (circular ? candidate.source?.type === "ELLIPSE" ? "椭圆形轮廓（用途未标注）" : "圆形轮廓（用途未标注）"
            : candidate.name ? "家具图块（类别未标注）" : "家具层闭合轮廓（用途未标注）");
        return [{ center: fitted.center, category,
            blockName: candidate.name, handle, rootHandle, layer, width: fitted.widthMm, depth: fitted.depthMm, diameterMm: undefined, block,
            canAssociate: handle.toUpperCase() === rootKey && candidate.source?.cell === undefined
                && !candidate.outlines.some(({ source }) => source?.within?.[0]?.cell !== undefined)
                && canAssociateRoot(rootKey) }];
    }));
    const furniture = [...measuredCircles, ...candidateFurniture]
        .sort((a, b) => a.center.y - b.center.y || a.center.x - b.center.x)
        .map((item, index) => ({ ...item, label: `C${index + 1}` }));
    const bounds = roomLocationBounds(location);
    const margin = unit === undefined ? Math.min((bounds.right - bounds.left) * width, (bounds.bottom - bounds.top) * height) * 0.1 : 450 / unit;
    const cameraStart = camera && toPixels(camera.start);
    const frame = {
        left: Math.max(0, Math.min(bounds.left * width - margin, (cameraStart?.x ?? Infinity) - margin / 4)),
        top: Math.max(0, Math.min(bounds.top * height - margin, (cameraStart?.y ?? Infinity) - margin / 4)),
        right: Math.min(width, Math.max(bounds.right * width + margin, (cameraStart?.x ?? -Infinity) + margin / 4)),
        bottom: Math.min(height, Math.max(bounds.bottom * height + margin, (cameraStart?.y ?? -Infinity) + margin / 4)),
    };
    const segments: Array<[RoomPoint, RoomPoint]> = [];
    const structure = { wall: new Map<string, CadEdge>(), door: new Map<string, CadEdge>(), window: new Map<string, CadEdge>() };
    const nearBoundary = (point: RoomPoint) => roomPolygon.some((start, index) =>
        planDistance(point, projectToSegment(point, start, roomPolygon[(index + 1) % roomPolygon.length]).point) <= margin);
    for (const outline of geometry.outlines) {
        // Reject outlines outside the crop before clipping each individual edge.
        const points = outline.points.map(project);
        if (points.every(({ x }) => x < frame.left) || points.every(({ x }) => x > frame.right)
            || points.every(({ y }) => y < frame.top) || points.every(({ y }) => y > frame.bottom)) continue;
        const kind = cadOutlineStructureLayer(outline);
        const source = outline.source;
        const handle = (source?.within?.[0]?.handle ?? source?.handle)?.toUpperCase();
        const found = kind && handle && !reserved.has(handle) && rootStructure.has(handle) && !compositeWallBlocks.has(handle)
            ? structure[kind] : undefined;
        const straight = outline.straightEdges && new Set(outline.straightEdges);
        const edgeCount = outline.closed ? points.length : points.length - 1;
        for (let index = 0; index < edgeCount; index++) {
            const line = clipLine(points[index], points[(index + 1) % points.length], frame);
            if (!line) continue;
            segments.push(line);
            if (!found || !handle || straight && !straight.has(index)) continue;
            const [start, end] = line;
            const length = planDistance(start, end) * coordinateScale;
            if (length <= (found.get(handle)?.length ?? 0) || (unit !== undefined && length < 300)) continue;
            if ([start, planInterpolate(start, end, 0.5), end].every(nearBoundary)) found.set(handle, { start, end, length });
        }
    }
    if (!segments.length) throw new Error("当前房间范围内未找到可读取的 DXF 线稿。");

    const cropWidth = frame.right - frame.left, cropHeight = frame.bottom - frame.top;
    const scale = 1600 / Math.max(cropWidth, cropHeight);
    const referenceWidth = Math.ceil(cropWidth * scale), referenceHeight = Math.ceil(cropHeight * scale);
    function toReferencePoint(point: RoomPoint) {
        return {
            x: (point.x * width - frame.left) * scale / referenceWidth,
            y: (point.y * height - frame.top) * scale / referenceHeight,
        };
    }

    function createReference(camera: RoomCamera, marks: CadReferenceMark[] = furniture.map(({ center, label }) =>
        ({ point: center, label, color: "#854d0e" }))) {
        signal.throwIfAborted();
        const canvas = document.createElement("canvas");
        canvas.width = referenceWidth;
        canvas.height = referenceHeight;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法绘制 CAD 局部线稿。");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.scale(scale, scale);
        context.translate(-frame.left, -frame.top);
        context.strokeStyle = "#222";
        context.lineWidth = 2 / scale;
        context.beginPath();
        for (const [start, end] of segments) {
            context.moveTo(start.x, start.y);
            context.lineTo(end.x, end.y);
        }
        context.stroke();

        context.textAlign = "center";
        context.textBaseline = "middle";
        context.font = `bold ${20 / scale}px sans-serif`;
        const labelBoxes: { x: number; y: number; halfWidth: number }[] = [];
        for (const { point, end, color, label, labelOnly } of marks) {
            const line = end && clipLine(point, end, frame);
            if (end && !line) continue;
            if (line && !labelOnly) {
                context.strokeStyle = color;
                context.lineWidth = 3 / scale;
                context.beginPath();
                context.moveTo(line[0].x, line[0].y);
                context.lineTo(line[1].x, line[1].y);
                context.stroke();
            }
            const anchor = line ? planInterpolate(line[0], line[1], 0.5) : point;
            if (anchor.x < frame.left || anchor.x > frame.right || anchor.y < frame.top || anchor.y > frame.bottom) continue;
            const halfWidth = (context.measureText(label).width + 7 / scale) / 2;
            const placements = [[0, 0], [0, -24], [0, 24], [-34, 0], [34, 0], [-34, -24], [34, 24]];
            const spot = placements.map(([dx, dy]) => ({
                x: Math.max(frame.left + halfWidth, Math.min(frame.right - halfWidth, anchor.x + dx / scale)),
                y: Math.max(frame.top + 12 / scale, Math.min(frame.bottom - 12 / scale, anchor.y + dy / scale)),
            })).find(({ x, y }) => labelBoxes.every((box) => Math.abs(x - box.x) >= box.halfWidth + halfWidth || Math.abs(y - box.y) >= 22 / scale))
                ?? anchor;
            labelBoxes.push({ ...spot, halfWidth });
            if (planDistance(spot, anchor) > 8 / scale) {
                context.beginPath();
                context.strokeStyle = color;
                context.lineWidth = 1 / scale;
                context.moveTo(anchor.x, anchor.y);
                context.lineTo(spot.x, spot.y);
                context.stroke();
            }
            context.fillStyle = color;
            context.strokeStyle = "#fff";
            context.lineWidth = 4 / scale;
            context.strokeText(label, spot.x, spot.y);
            context.fillText(label, spot.x, spot.y);
        }

        context.strokeStyle = "#2563eb";
        context.lineWidth = 2.5 / scale;
        context.setLineDash([7 / scale, 4 / scale]);
        context.beginPath();
        location.points.map(toPixels).forEach(({ x, y }, index) => index ? context.lineTo(x, y) : context.moveTo(x, y));
        context.closePath();
        context.stroke();

        context.strokeStyle = "#047857";
        if (!marks.some(({ label }) => label.startsWith("O"))) {
            context.beginPath();
            for (const { start, end } of dividers) {
                context.moveTo(start.x, start.y);
                context.lineTo(end.x, end.y);
            }
            context.stroke();
        }

        const direction = clipLine(toPixels(camera.start), toPixels(camera.end), frame);
        const end = direction?.[1];
        const displayCamera = end ? { ...camera, end: { x: end.x / width, y: end.y / height } } : camera;
        const marker = roomCameraGeometry(displayCamera, width, height, Math.min(cropWidth, cropHeight));
        context.setLineDash([]);
        context.strokeStyle = context.fillStyle = roomCameraColor;
        context.lineWidth = 3 / scale;
        context.beginPath();
        context.moveTo(marker.start.x, marker.start.y);
        context.lineTo(marker.end.x, marker.end.y);
        for (const wing of marker.wings) {
            context.moveTo(wing.x, wing.y);
            context.lineTo(marker.end.x, marker.end.y);
        }
        context.stroke();
        context.beginPath();
        context.arc(marker.start.x, marker.start.y, 5 / scale, 0, 2 * Math.PI);
        context.fill();
        return canvas.toDataURL("image/png");
    }
    return { unit, furniture, overlappingCircles, coordinateScale, coordinateUnit, createReference, toReferencePoint, structure, dividers, rootStructure,
        nonFurnitureBlocks: compositeWallBlocks,
        imageAspect: referenceWidth / referenceHeight };
}

function isFurnitureLayer(layer: string) {
    return /^(?:FF[-_]FURN(?:ITURE)?|(?:\d+[-_])?(?:活动家具|固定家具|家具|家具线))$/i.test(layer.trim());
}
