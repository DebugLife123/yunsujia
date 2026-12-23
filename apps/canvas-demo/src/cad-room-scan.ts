import type { IDxf, ITextEntity, IMtextEntity } from "dxf-parser";
import { nanoid } from "nanoid";
import polygonClipping, { type Polygon } from "polygon-clipping";
import { cadFloorPlanTransform, type CadFloorPlanRegistration } from "./cad-floor-plan-registration";
import { cadRoomData, type CadRoomData, type CadRoomDataRow } from "./cad-room-data";
import { recognizeCadRoomFurniture } from "./cad-room-furniture-recognition";
import { cadNonFurnitureCompositeHandles, cadRoomSourceGeometry, readCadRoomLinework } from "./cad-room-linework";
import { cadRoomLinkSources, type CadFurnitureLink, type CadRoomLink } from "./cad-room-links";
import { readCadRoomStructure, readProjectCadPlanSource } from "./cad-room-structure";
import { cadEnclosedRooms } from "./cad-room-topology";
import { cadOpenRoomBays, traceCadRooms } from "./cad-room-trace";
import { dxfUnitMillimeters, plainCadText } from "./dxf-floor-plan";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { detectInteriorRooms, type InteriorRoomSuggestion } from "./interior-room-detection-ai";
import type { InteriorWorkflowRoom } from "./interior-workflow-persistence";
import type { ProjectCadDrawing } from "./project-cad-drawing";
import { isRoomLocationValid, normalizeRoomPolygon, type RoomLocation, type RoomPoint } from "./room-location";

export type CadScannedRoom = { id: string; name: string; type: string; location?: RoomLocation; labelPoint?: RoomPoint; data?: CadRoomScanDetails };
export type CadRoomScan = { id: string; rooms: CadScannedRoom[]; labelsWithoutRange?: string[]; issue?: string };
export type CadRoomScanDetails = { summary: string; details: string[]; measured?: CadRoomData };
export type CadRoomFurnitureReview = {
    roomId: string;
    suggestions: { link: CadFurnitureLink; row: CadRoomDataRow }[];
    notice?: string;
};

const roomNameKey = (name: string) => name.trim().replace(/^会客厅$|^会客区$|^起居室$/, "客厅")
    .replace(/^饭厅$/, "餐厅").replace(/^主卧室$/, "主卧").replace(/^次卧室$/, "次卧");

export function cadRoomType(label: string) {
    if (/卧|(?:客|儿童|老人|主人|长辈|小孩|女儿|儿子)房/.test(label)) return "卧室";
    if (/餐|厨/.test(label)) return "餐厨";
    if (/卫生|卫浴|洗手|浴室|[主公内客]卫/.test(label)) return "卫生间";
    if (/阳台|露台/.test(label)) return "阳台";
    if (/书房/.test(label)) return "书房";
    if (/玄关|入户|门厅/.test(label)) return "玄关";
    if (/客厅|会客|起居/.test(label)) return "客厅";
    return "其他";
}

function roomLabels(source: IDxf, registration: CadFloorPlanRegistration) {
    const { toImage } = cadFloorPlanTransform(registration);
    const labels = source.entities.flatMap((entity) => {
        if (entity.inPaperSpace || entity.visible === false || (entity.type !== "TEXT" && entity.type !== "MTEXT")) return [];
        const textEntity = entity as ITextEntity | IMtextEntity;
        const name = textEntity.text && plainCadText(textEntity.text);
        if (!name || name.length > 16 || !/^[\p{Script=Han}\s\dA-Za-z]+$/u.test(name)
            || !/(?:厅|房|卧|厨房|阳台|露台|卫生间|[主公内客]卫|卫浴|过道|走廊|玄关|入户|品茗|衣帽间|家政间|洗漱间|储藏|健身区|水吧区)/.test(name)) return [];
        const point = "startPoint" in textEntity
            ? ((textEntity.halign || textEntity.valign) && textEntity.endPoint ? textEntity.endPoint : textEntity.startPoint)
            : textEntity.position;
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return [];
        const mapped = toImage(point);
        return mapped.x >= 0 && mapped.x <= 1 && mapped.y >= 0 && mapped.y <= 1 ? [{ name, point: mapped, cad: point, layer: entity.layer }] : [];
    });
    const namedLayers = labels.filter(({ layer }) => /^(?:FF[-_]TEXT|房间名(?:称)?|空间名称|A[-_]ROOM[-_](?:TEXT|TAG))$/i.test(layer?.trim() ?? ""));
    return namedLayers.length ? namedLayers : labels;
}

export async function readRegisteredRoomLabels(drawing: ProjectCadDrawing, floorPlan: { assetId: string; width: number; height: number }, signal: AbortSignal) {
    const registration = drawing.registration;
    if (!registration || registration.floorPlanId !== floorPlan.assetId || registration.width !== floorPlan.width || registration.height !== floorPlan.height) return [];
    const source = await readProjectCadPlanSource(drawing);
    signal.throwIfAborted();
    return roomLabels(source, registration).map(({ name, point }) => ({ name, point }));
}

async function roomDetectionImage(floorPlan: Blob, labels: ReturnType<typeof roomLabels>) {
    const bitmap = await createImageBitmap(floorPlan);
    try {
        const canvas = document.createElement("canvas");
        const scale = Math.min(1.5, 1600 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法绘制全屋识别图。");
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        context.font = "bold 18px sans-serif";
        context.fillStyle = "#164e63";
        context.strokeStyle = "#fff";
        context.lineWidth = 4;
        for (const { name, point } of labels) {
            context.strokeText(name, point.x * canvas.width, point.y * canvas.height);
            context.fillText(name, point.x * canvas.width, point.y * canvas.height);
        }
        return canvas.toDataURL("image/jpeg", 0.87);
    } finally {
        bitmap.close();
    }
}

function locationOverlap(first: RoomLocation, second: RoomLocation) {
    const polygon = ({ points }: RoomLocation): Polygon => [points.map(({ x, y }): [number, number] => [x, y])];
    const area = (ring: Polygon[number]) => Math.abs(ring.reduce((sum, [x, y], index) => {
        const [nextX, nextY] = ring[(index + 1) % ring.length];
        return sum + x * nextY - y * nextX;
    }, 0)) / 2;
    const a = polygon(first), b = polygon(second);
    try {
        const shared = polygonClipping.intersection(a, b).reduce((sum, [outer, ...holes]) =>
            sum + area(outer) - holes.reduce((total, hole) => total + area(hole), 0), 0);
        return shared / Math.max(area(a[0]), area(b[0]));
    } catch {
        return 0;
    }
}

function mergeRoomRanges(rooms: CadScannedRoom[], suggestions: InteriorRoomSuggestion[], floorPlanId: string, origin: "ai" | "cad",
    refreshableCadRooms: Set<string> = new Set(), approximate = false) {
    const next = rooms.slice();
    for (const suggestion of suggestions) {
        if (!suggestion.points) continue;
        const location: RoomLocation = { floorPlanId, origin, points: suggestion.points, ...(approximate ? { approximate: true } : {}) };
        const key = roomNameKey(suggestion.name);
        const overlaps = next.filter((room) => room.location && locationOverlap(room.location, location) >= (approximate ? 0.2 : 0.45));
        if (overlaps.length) {
            const matched = overlaps.length === 1 ? overlaps[0] : undefined;
            if (matched && origin === "cad" && (!approximate || matched.location?.approximate || locationOverlap(matched.location!, location) > 0.95)
                && roomNameKey(matched.name) === key
                && refreshableCadRooms.delete(matched.id)) {
                next[next.indexOf(matched)] = { ...matched, location };
            }
            continue;
        }
        const unlocated = next.filter((room) => !room.location && roomNameKey(room.name) === key);
        if (unlocated.length === 1) {
            const room = unlocated[0];
            next[next.indexOf(room)] = { ...room, location };
        } else next.push({ id: nanoid(), name: suggestion.name, type: suggestion.type, location });
    }
    return next;
}

export async function scanCadRooms(
    drawing: ProjectCadDrawing & { registration: CadFloorPlanRegistration }, floorPlan: Blob | undefined,
    rooms: InteriorWorkflowRoom[], links: CadRoomLink[], signal: AbortSignal,
    report: (status: string) => void, previous?: CadRoomScan, target?: { roomId: string; recognizeFurniture: boolean },
) {
    const { registration } = drawing;
    const roomId = target?.roomId;
    const transform = cadFloorPlanTransform(registration);
    const floorPlanId = registration.floorPlanId;
    const toPixels = ({ x, y }: RoomPoint) => ({ x: x * registration.width, y: y * registration.height });
    const source = await readProjectCadPlanSource(drawing);
    signal.throwIfAborted();
    report("正在读取 CAD 房名和房间边界…");
    const labels = roomLabels(source, registration);
    report("正在展开 CAD 图块轮廓…");
    const { outlines } = cadRoomSourceGeometry(source);
    const boundaries = new Map(outlines.flatMap((outline) => outline.closed && outline.source && !outline.blockId
        ? [[outline.source.handle.toUpperCase(), outline] as const] : []));
    const roomBoundaries = new Map(links.filter(({ role }) => role === "boundary").map((link) => [link.roomId, link]));
    const locations: CadScannedRoom[] = rooms.map(({ id, name, type, location }) => {
        const boundary = roomBoundaries.get(id);
        const points = boundary && normalizeRoomPolygon(boundaries.get(boundary.handle.toUpperCase())?.points.map(transform.toImage));
        return { id, name, type, location: points ? { floorPlanId, origin: "cad", points }
            : isRoomLocationValid(location, floorPlanId) ? location : undefined };
    });
    if (roomId && !locations.some(({ id, location }) => id === roomId && location)) {
        throw new Error("当前房间范围已变化，请重新读取房间。");
    }
    const namedCadRooms = [...boundaries.values()].flatMap(({ layer, points }): InteriorRoomSuggestion[] => {
        if (!/^(?:\d+[-_])?(?:A[-_])?(?:ROOM(?:[-_]?(?:BOUNDARY|SPACE))?|房间(?:边界|轮廓)?|空间边界)$/i.test(layer.trim())) return [];
        const polygon = normalizeRoomPolygon(points.map(transform.toImage));
        if (!polygon) return [];
        const inside = labels.filter(({ cad }) => pointInPlanPolygon(cad, points));
        return inside.length === 1 ? [{ name: inside[0].name, type: cadRoomType(inside[0].name), brief: "", points: polygon }] : [];
    });
    const linkedBoundaries = new Set(roomBoundaries.keys());
    const refreshableCadRooms = new Set(locations.filter(({ id, location }) => location?.origin === "cad" && !linkedBoundaries.has(id)).map(({ id }) => id));
    let detected = roomId ? locations : mergeRoomRanges(locations, namedCadRooms, floorPlanId, "cad", refreshableCadRooms);
    report("正在检查家具复合图块…");
    const blockedFurnitureHandles = new Set([
        ...cadRoomSourceGeometry(source).nonFurnitureBlocks,
        ...cadNonFurnitureCompositeHandles(source),
    ]);
    const approximateRooms = new Set(detected.filter(({ location }) => location?.approximate || location?.origin === "ai")
        .map(({ id }) => id));
    const usableLinks = links.filter((link) => link.role !== "furniture" || (target && (!target.recognizeFurniture || link.roomId !== roomId))
        || (!approximateRooms.has(link.roomId) || link.identifiedBy === undefined)
        && !cadRoomLinkSources(link).some(({ handle }) => blockedFurnitureHandles.has(handle.toUpperCase())));
    const roomDrawing = { ...drawing, roomLinks: usableLinks };
    const unit = dxfUnitMillimeters(source.header?.["$INSUNITS"]);
    if (unit !== undefined && !roomId) {
        report("正在分析墙线与封闭房间…");
        const labelsInCad = labels.map(({ name, cad }) => ({ name, point: cad }));
        const dividers = drawing.floorPlanCrop?.dividers ?? [];
        const wallFills = outlines.filter((outline) => outline.source?.type === "HATCH" && /^FC[-_]深灰填充$/i.test(outline.layer));
        const hasLegacyWallFills = wallFills.length >= 2 && labels.some(({ layer }) => /^FF[-_]TEXT$/i.test(layer));
        const defaultLayerStrokes = new Set<string>();
        const roots = new Map(source.entities.flatMap((entity) => {
            const handle: unknown = entity.handle;
            if (typeof handle !== "string") return [];
            const key = handle.toUpperCase();
            if (hasLegacyWallFills && entity.layer === "0" && (entity.type === "LINE" || entity.type === "LWPOLYLINE" || entity.type === "POLYLINE")
                && (entity.colorIndex === undefined || [0, 4, 144, 251, 256].includes(entity.colorIndex))) defaultLayerStrokes.add(key);
            return [[key, entity.layer ?? "0"] as const];
        }));
        const suggestions = (candidates: ReturnType<typeof traceCadRooms>) => candidates.flatMap(({ name, points }): InteriorRoomSuggestion[] => {
            const polygon = normalizeRoomPolygon(points.map(transform.toImage));
            return polygon ? [{ name, type: cadRoomType(name), brief: "", points: polygon }] : [];
        });
        report("正在追踪墙线闭环…");
        detected = mergeRoomRanges(detected, suggestions(cadEnclosedRooms(outlines, roots, labelsInCad, unit, dividers)), floorPlanId, "cad", refreshableCadRooms, true);
        const locatedPolygons = detected.flatMap(({ location }) => location ? [location.points.map(toPixels)] : []);
        const needsRange = labels.some(({ point }) => !locatedPolygons.some((polygon) => pointInPlanPolygon(toPixels(point), polygon)))
            || (dividers.length > 0 && detected.some(({ id, location }) => location?.approximate && refreshableCadRooms.has(id)));
        report("正在计算开放房间的墙体分界…");
        const inferred = needsRange && (drawing.floorPlanCrop?.sourceHandles || outlines.length < 4000)
            ? traceCadRooms(outlines, labelsInCad, unit, dividers, defaultLayerStrokes) : [];
        const openRooms = cadOpenRoomBays(outlines, labelsInCad, unit, dividers)
            .filter(({ name }) => !inferred.some((room) => room.name === name));
        const refinable = [...inferred, ...openRooms].filter(({ name }) => {
            const matches = detected.filter((room) => roomNameKey(room.name) === roomNameKey(name));
            if (matches.length > 1) return false;
            return !matches[0]?.location || refreshableCadRooms.has(matches[0].id);
        });
        if (refinable.length) {
            detected = mergeRoomRanges(detected, suggestions(refinable), floorPlanId, "cad", refreshableCadRooms, true);
        }
    }
    let detectionIssue: string | undefined;
    report(floorPlan && !roomId ? "正在划分整套户型的房间…" : "正在准备逐房 CAD 数据…");
    if (floorPlan && !roomId) {
        try {
            const imageDataUrl = await roomDetectionImage(floorPlan, labels);
            const suggestions = await detectInteriorRooms({
                imageDataUrl, source: "cad", cadLabels: labels.map(({ name, point }) => ({ name, point })),
            }, signal);
            detected = mergeRoomRanges(detected, suggestions, floorPlanId, "ai");
            if (suggestions.some(({ points }) => !points)) detectionIssue = "部分房间未返回有效范围。";
        } catch (cause) {
            signal.throwIfAborted();
            detectionIssue = cause instanceof Error && cause.name !== "TimeoutError"
                ? "全屋划分未完成 · " + cause.message : "全屋房间划分超时。已读取的 CAD 房名和房间数据仍可查看。";
        }
    }
    const roomPolygons = detected.flatMap(({ location }) => location ? [location.points.map(toPixels)] : []);
    const unmatched = labels.filter(({ point }) => !roomPolygons.some((polygon) => pointInPlanPolygon(toPixels(point), polygon)));
    const labelsWithoutRange = [...new Set(unmatched.map(({ name }) => name))];
    const labelIds = new Set<string>();
    for (const { name, point } of unmatched) {
        const existing = detected.find((room) => !room.location && !labelIds.has(room.id) && roomNameKey(room.name) === roomNameKey(name));
        if (existing) {
            existing.labelPoint = point;
            labelIds.add(existing.id);
        } else {
            const saved = previous?.rooms.find((room) => !room.location && !labelIds.has(room.id)
                && room.name === name && room.labelPoint && point.x === room.labelPoint.x && point.y === room.labelPoint.y);
            const id = saved?.id ?? nanoid();
            detected.push({ id, name, type: cadRoomType(name), labelPoint: point });
            labelIds.add(id);
        }
    }
    if (!detected.some(({ location }) => location) && !labelsWithoutRange.length) {
        throw new Error(detectionIssue ?? "没有识别到可用于读取图元的房间范围。");
    }

    const measured = new Map<string, Awaited<ReturnType<typeof readCadRoomLinework>>>();
    const details = new Map<string, CadRoomScanDetails>();
    const furnitureByRoom = new Map<string, CadFurnitureLink[]>();
    const notices = new Map<string, string>();
    const located = detected.filter((room): room is CadScannedRoom & { location: RoomLocation } => !!room.location);
    let completed = 0;
    report("正在读取各房间的 CAD 图元（0/" + located.length + "）…");
    for (let index = 0; index < located.length; index += 3) {
        const results = await Promise.allSettled(located.slice(index, index + 3).map(async (room) => {
            try {
                const linework = await readCadRoomLinework(roomDrawing, room.location, registration, signal);
                measured.set(room.id, linework);
                if (target && (!target.recognizeFurniture || room.id !== roomId)) return;
                const trustedRange = room.location.origin === "manual" || room.location.origin === "cad" && !room.location.approximate;
                const allowAssociation = trustedRange || Boolean(target);
                const blocks = !allowAssociation || linework.unit === undefined ? [] : linework.furniture.flatMap(({ block }): CadFurnitureLink[] =>
                    block ? [{ ...block, roomId: room.id }] : []);
                furnitureByRoom.set(room.id, blocks);
                if (!floorPlan && !target) return;
                if (!trustedRange && !target) {
                    notices.set(room.id, "房间范围为推算，可使用「AI 补识本房家具」查看逐件识别建议。");
                    return;
                }
                const compositeBlocks = new Set(linework.overlappingCircles.flatMap(({ handle, rootHandle }) =>
                    handle !== rootHandle ? [rootHandle] : []));
                for (const handle of linework.nonFurnitureBlocks) compositeBlocks.add(handle);
                const recognition = await recognizeCadRoomFurniture(source, registration, { ...room, brief: "", referenceAssetIds: [] },
                    [...usableLinks, ...blocks], AbortSignal.any([signal, AbortSignal.timeout(35_000)]), compositeBlocks);
                const separateCircles = new Set(linework.overlappingCircles.map(({ handle }) => handle));
                const furniture = recognition.furniture.filter((link) =>
                    cadRoomLinkSources(link).filter(({ handle }) => separateCircles.has(handle.toUpperCase())).length <= 1);
                furnitureByRoom.set(room.id, [...blocks, ...furniture]);
                const skipped = recognition.skipped + recognition.furniture.length - furniture.length;
                if (skipped) notices.set(room.id, "有 " + skipped + " 条 AI 结果缺少有效 CAD 对应或与独立轮廓冲突。");
            } catch (cause) {
                signal.throwIfAborted();
                notices.set(room.id, cause instanceof Error && cause.name !== "TimeoutError" ? cause.message : "家具 AI 识别超时。");
            } finally {
                completed++;
                report("正在读取各房间的 CAD 图元（" + completed + "/" + located.length + "）…");
            }
        }));
        signal.throwIfAborted();
        for (const result of results) if (result.status === "rejected") throw result.reason;
    }

    const claimedBy = new Map<string, Set<string>>();
    for (const [roomId, furniture] of furnitureByRoom) for (const link of furniture) {
        for (const { handle } of cadRoomLinkSources(link)) {
            const key = handle.toUpperCase();
            const owners = claimedBy.get(key) ?? new Set<string>();
            owners.add(roomId);
            claimedBy.set(key, owners);
        }
    }
    const proposals = [...furnitureByRoom.values()].flat().filter((link) =>
        cadRoomLinkSources(link).every(({ handle }) => claimedBy.get(handle.toUpperCase())?.size === 1));
    const additions: CadFurnitureLink[] = [];
    let furnitureReview: CadRoomFurnitureReview | undefined;
    for (const room of detected) {
        signal.throwIfAborted();
        const linework = measured.get(room.id);
        const issue = notices.get(room.id);
        if (!room.location || !linework) {
            details.set(room.id, { summary: room.location ? "线稿读取失败" : "房间范围未识别", details: issue ? [issue] : [] });
            if (target?.recognizeFurniture && room.id === roomId) {
                furnitureReview = { roomId: room.id, suggestions: [], notice: issue ?? "当前房间线稿无法读取。" };
            }
            continue;
        }
        const existing = usableLinks.filter(({ roomId }) => roomId === room.id);
        const newFurniture = proposals.filter(({ roomId }) => roomId === room.id);
        let structure: Awaited<ReturnType<typeof readCadRoomStructure>> | undefined;
        let structureIssue: string | undefined;
        if ([...existing, ...newFurniture].some(({ role }) => role !== "boundary")) {
            try {
                structure = await readCadRoomStructure({ ...drawing, roomLinks: [...existing, ...newFurniture] },
                    room.id, room.location, registration, signal);
            } catch (cause) {
                signal.throwIfAborted();
                structureIssue = cause instanceof Error ? cause.message : "关联图元未能量测。";
            }
        }
        const measuredFurniture = new Set(structure?.layout.entities.flatMap((entity) =>
            entity.kind === "furniture" && entity.cadSources?.[0] ? [entity.cadSources[0].handle.toUpperCase()] : []));
        const accepted = newFurniture.filter(({ handle }) => measuredFurniture.has(handle.toUpperCase()));
        const recognizedRoom = target?.recognizeFurniture && room.id === roomId;
        const needsReview = recognizedRoom && (room.location.approximate || room.location.origin === "ai");
        const activeFurniture = needsReview ? [] : accepted;
        additions.push(...activeFurniture);
        const activeLinks = [...existing, ...activeFurniture].filter((link) => link.role !== "boundary"
            || normalizeRoomPolygon(boundaries.get(link.handle.toUpperCase())?.points.map(transform.toImage)));
        let layout = structure?.layout;
        if (recognizedRoom) {
            const suggestions: CadRoomFurnitureReview["suggestions"] = [];
            if (needsReview && layout && accepted.length) {
                const byHandle = new Map(accepted.map((link) => [link.handle.toUpperCase(), link]));
                const proposedData = cadRoomData(layout, [...activeLinks, ...accepted], room.location, registration, linework.coordinateScale, linework.coordinateUnit);
                for (const row of proposedData.rows) {
                    const link = byHandle.get(row.handles[0]);
                    if (row.kind === "furniture" && row.source !== "unresolved" && link) suggestions.push({ link, row });
                }
                layout = { ...layout, entities: layout.entities.filter((entity) =>
                    entity.kind !== "furniture" || !byHandle.has(entity.cadSources?.[0]?.handle.toUpperCase() ?? "")) };
            }
            const failedMeasurement = accepted.length < newFurniture.length ? structure?.issues[0] ?? "部分结果无法量测。" : undefined;
            const notes = [structureIssue, issue, failedMeasurement].filter(Boolean);
            if (activeFurniture.length) notes.unshift(`已新增 ${activeFurniture.length} 件家具关联。`);
            if (!suggestions.length && !activeFurniture.length && !notes.length) notes.push("本次未识别到可新增的家具。");
            furnitureReview = { roomId: room.id, suggestions, notice: notes.join(" ") || undefined };
        }
        const data = cadRoomData(layout, activeLinks, room.location, registration, linework.coordinateScale, linework.coordinateUnit, linework);
        const proposed = furnitureByRoom.get(room.id)?.length ?? 0;
        details.set(room.id, {
            summary: "选区跨度 " + data.size,
            measured: data,
            details: [
                ...(proposed > newFurniture.length ? ["跨房间重复命中的家具图元已跳过。"] : []),
                ...(existing.length + activeFurniture.length > activeLinks.length ? ["关联的房间边界无法读取，当前范围沿用已有选区。"] : []),
                ...(structure?.issues ?? []), ...[structureIssue, issue].flatMap((note) => note ? [note] : []),
            ],
        });
    }
    const scan: CadRoomScan = {
        id: nanoid(), rooms: detected.map((room) => ({ ...room, data: details.get(room.id) })),
        issue: detectionIssue, labelsWithoutRange,
    };
    return { scan, additions, furnitureReview, invalidatedLinks: links.filter((link) => !usableLinks.includes(link)) };
}
