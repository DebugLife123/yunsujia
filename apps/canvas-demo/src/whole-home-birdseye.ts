import { birdseyeInputKey } from "./interior-candidates";
import { cadRoomData, cadRoomDataPrompt } from "./cad-room-data";
import { generationRoomFurniture, hasCurrentRoomLayout, roomFurnitureMarks, roomFurniturePlanText, roomPromptRequirements } from "./interior-room-layout";
import type { InteriorRoomFurniturePlan, InteriorWorkflowRoom } from "./interior-workflow-persistence";
import { planPositionMm, planStructurePrompt, scaleOf, type FloorPlanLayout } from "./floor-plan-editor/layout";
import type { ProjectCadDrawing } from "./project-cad-drawing";
import { isRoomLocationValid, labelFurniture, mapPlanLabel, roomLabelPoint, roomLocationBounds, type PlanLabel, type RoomLocation, type RoomPoint } from "./room-location";
import { removeBirdseyePlanAnnotations } from "./birdseye-plan-annotations";
import { roomFurnitureGroups } from "./birdseye-furniture-groups";
import { editedInventoryText, positionPercent } from "./room-furniture-inventory";
import type { InteriorCandidate } from "./interior-candidates";
import { isOpening, roomStructureMarks } from "./room-openings";

type BirdseyePlanRect = { left: number; top: number; width: number; height: number };

export const birdseyePlanGuide = {
    id: "whole-home-orthographic-plan",
    name: "正向鸟瞰构图底稿",
    type: "image/jpeg",
};

export const birdseyeProjectionPrompt = [
    "正上方正交顶视，全屋完整入画。按图1保留原朝向、墙窗、开放交界和过道。家具按图面可辨的数量、占地与朝向摆放。",
    "门洞保留原位和净宽。铰链、门扇清晰时仅表现门扇的薄直顶边，移门顺轨；其余开口呈现门框与连续地面。",
].join("\n");

export type BirdseyeFurnitureMark = PlanLabel & { roomId: string; sourceIndex?: number; edgeIndex?: number };
export const birdseyeFurnitureGuidePrompt = "图2为全屋标注。按房间和引线落点摆放 F 家具，保留 D 门洞，按 W 标注区分普通窗与落地窗。标有 S 墙段、O 开放口的范围按校正线段还原，开放口保持通行。其余结构按图1。成图省略标注。";

export async function createBirdseyePlanGuide(planUrl: string, frame: { width: number; height: number } | null, signal: AbortSignal, marks: BirdseyeFurnitureMark[] = []) {
    const response = await fetch(planUrl, { signal });
    if (!response.ok) throw new Error("无法读取户型图以生成鸟瞰构图底稿。");
    const source = await response.blob();
    signal.throwIfAborted();
    const image = await createImageBitmap(source).catch(() => {
        signal.throwIfAborted();
        throw new Error("无法解码户型图以生成鸟瞰构图底稿。");
    });
    try {
        signal.throwIfAborted();
        const size = frame && [frame.width, frame.height].every((side) => Number.isFinite(side) && side > 0) ? frame : image;
        const canvas = document.createElement("canvas");
        const frameScale = 1440 / Math.max(size.width, size.height);
        canvas.width = Math.max(1, Math.round(size.width * frameScale));
        canvas.height = Math.max(1, Math.round(size.height * frameScale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法绘制鸟瞰构图底稿。");
        const fit = 0.92 * Math.min(canvas.width / image.width, canvas.height / image.height);
        const width = image.width * fit, height = image.height * fit;
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.imageSmoothingQuality = "high";
        const left = (canvas.width - width) / 2, top = (canvas.height - height) / 2;
        const sourceScale = Math.min(1, 1800 / Math.max(image.width, image.height));
        const guide = document.createElement("canvas");
        guide.width = Math.max(1, Math.round(image.width * sourceScale));
        guide.height = Math.max(1, Math.round(image.height * sourceScale));
        const guideContext = guide.getContext("2d", { willReadFrequently: true });
        if (!guideContext) throw new Error("无法准备鸟瞰户型参考。");
        guideContext.fillStyle = "#fff";
        guideContext.fillRect(0, 0, guide.width, guide.height);
        guideContext.imageSmoothingQuality = "high";
        guideContext.drawImage(image, 0, 0, guide.width, guide.height);
        const guidePixels = guideContext.getImageData(0, 0, guide.width, guide.height);
        removeBirdseyePlanAnnotations(guidePixels, signal);
        guideContext.putImageData(guidePixels, 0, 0);
        context.drawImage(guide, left, top, width, height);
        const toCanvas = (p: RoomPoint) => ({ x: left + p.x * width, y: top + p.y * height });
        const annotated = marks.length ? labelFurniture(canvas, marks.map((mark) => mapPlanLabel(mark, toCanvas)), 2048, 0.018) : undefined;
        return {
            reference: { ...birdseyePlanGuide, dataUrl: canvas.toDataURL(birdseyePlanGuide.type, 0.9) },
            furnitureReference: annotated && { id: "whole-home-furniture-plan", name: "全屋家具与门窗标注图", type: "image/jpeg", dataUrl: annotated.sheet.toDataURL("image/jpeg", 0.94) },
            labels: annotated?.labels ?? [],
            imageRect: annotated && { left: annotated.plan.left + left / canvas.width * annotated.plan.width, top: annotated.plan.top + top / canvas.height * annotated.plan.height,
                width: width / canvas.width * annotated.plan.width, height: height / canvas.height * annotated.plan.height },
            planRect: { left: left / canvas.width, top: top / canvas.height, width: width / canvas.width, height: height / canvas.height },
        };
    } finally {
        image.close();
    }
}

export function birdseyeRoomLayouts(rooms: InteriorWorkflowRoom[], floorPlanId: string): NonNullable<InteriorCandidate["roomLayouts"]> {
    return Object.fromEntries(rooms.flatMap((room) => {
        if (!isRoomLocationValid(room.location, floorPlanId)) return [];
        const layout = room.layoutAnalysis;
        // Preserve older signatures for rooms with only D/W labels. A manual
        // correction can also be a removal, leaving no labelled wall behind.
        const corrected = layout?.openingEdits?.some(({ original, replacement }) =>
            original && !isOpening(original) || replacement && !isOpening(replacement));
        const signature = JSON.stringify([room.name, room.type, room.location.points, room.layoutAnalysis?.space,
            roomFurniturePlanText(room.furniturePlan), room.furniturePlan?.map((item) => item.symbol?.footprint),
            ...(layout?.structureEdges?.some(isOpening) || layout?.openingEdits?.length ? [layout.structureEdges?.filter(isOpening)] : []),
            ...(corrected ? [layout?.structureEdges?.filter((edge) => !isOpening(edge))] : [])]);
        const furnitureInputs = JSON.stringify([room.furniturePlanSource, room.furnitureOmissions,
            room.furniturePlan?.map((item) => [item.reference?.assetId, item.edited, item.recognizedAs,
                ...(item.designDescription ? [item.designDescription] : [])])]);
        return [[room.id, { name: room.name, signature, furnitureInputs }]];
    }));
}

export function changedBirdseyeRooms(before: InteriorCandidate["roomLayouts"], now: NonNullable<InteriorCandidate["roomLayouts"]>) {
    if (!before) return [];
    return [...new Set([...Object.keys(before), ...Object.keys(now)])].flatMap((id) =>
        before[id]?.signature === now[id]?.signature
            && (before[id]?.furnitureInputs === undefined || before[id].furnitureInputs === now[id]?.furnitureInputs)
            ? [] : [now[id]?.name ?? before[id].name]);
}

function shortPlacement(value: string, exactChange = false) {
    const point = positionPercent(value);
    if (!point) return value === "房内位置待指定" ? "" : value;
    if (exactChange) return `左起${point.x}%、上起${point.y}%`;
    const side = (point.y < 35 ? "上" : point.y > 65 ? "下" : "") + (point.x < 35 ? "左" : point.x > 65 ? "右" : "");
    return side ? `图纸${side}侧` : "中部";
}

export function birdseyeFurnitureInputs(rooms: InteriorWorkflowRoom[], floorPlanId: string,
    image: { width: number; height: number }, pendingRoomIds: ReadonlySet<string>, drawing?: ProjectCadDrawing, style = "") {
    const products = new Map<string, string[]>();
    const changes: string[] = [];
    const groups: string[] = [];
    const marks: BirdseyeFurnitureMark[] = [];
    const markedRooms = new Set<string>();
    const located = rooms.flatMap((room) => isRoomLocationValid(room.location, floorPlanId) ? [{ room, location: room.location }] : []);
    for (const { room, location } of located) {
        const manual = room.furniturePlanSource === "manual";
        const layout = room.layoutAnalysis;
        const current = hasCurrentRoomLayout(room, floorPlanId) && (layout?.cadRevision === undefined || layout.cadRevision === drawing?.revision);
        const skipFurniture = !manual && (pendingRoomIds.has(room.id) || room.furnitureNeedsReview || !current);
        const roomName = located.some(({ room: other }) => other.id !== room.id && other.name === room.name)
            ? `${room.name}（${located.findIndex((entry) => entry.room.id === room.id) + 1}）` : room.name;
        if (current && (!skipFurniture || layout?.openingEdits?.length)) {
            marks.push(...roomStructureMarks(layout?.structureEdges, layout?.openingEdits, image)
                .map((mark) => ({ ...mark, id: roomName + " " + mark.id, roomId: room.id })));
        }
        if (skipFurniture) continue;
        const indexedRoom = { ...room, furniturePlan: room.furniturePlan?.map((item, sourceIndex) => ({ ...item, sourceIndex })) };
        const items = generationRoomFurniture(indexedRoom, image, !room.useFloorPlanLayout && !room.layoutAnalysis?.cadRevision, roomPromptRequirements(style, room)) ?? [];
        const localMarks = roomFurnitureMarks(items, location, image);
        const ids = new Map(localMarks.map(({ index, id }) => [index, id]));
        marks.push(...localMarks.map((mark) => {
            const item = items[mark.index];
            return { ...mark, roomId: room.id, sourceIndex: "sourceIndex" in item && typeof item.sourceIndex === "number" ? item.sourceIndex : undefined, id: roomName + " " + mark.id };
        }));
        if (localMarks.length) markedRooms.add(room.id);
        const notes: string[] = [];
        const legacyManual = room.furniturePlanSource === "manual" && !room.furnitureOmissions;
        const unmarked = items.filter((_, index) => !ids.has(index));
        if (!localMarks.length && unmarked.length) {
            const { descriptions: lines } = roomFurnitureGroups(unmarked, roomLocationBounds(location), image, /就餐|餐厅|餐区|餐厨/.test(room.name), legacyManual);
            if (lines.length) groups.push(`「${roomName}」${lines.join("。")}。`);
        }
        for (const [index, item] of items.entries()) {
            const id = ids.get(index);
            const placement = shortPlacement(item.relativePosition, true);
            if (item.reference) {
                if (item.reference.assetId === floorPlanId) throw new Error(`请为「${roomName}」的${item.category}重新选择实物图。`);
                const sameKind = items.filter((other) => other.category === item.category);
                const target = sameKind.length > 1 ? placement || `清单第${index + 1}项` : shortPlacement(item.relativePosition);
                const owners = products.get(item.reference.assetId) ?? [];
                owners.push(id ? `${roomName} ${id} ${item.category}` : `${roomName}·${item.category}${target ? "（" + target + "）" : ""}`);
                products.set(item.reference.assetId, owners);
            }
            if (id) {
                if (item.designDescription) notes.push(`${id} ${item.category}：${item.designDescriptionSource === "ai" ? "AI 款式建议，" : ""}${item.designDescription}`);
                continue;
            }
            if (localMarks.length || item.designDescription || !item.edited && !legacyManual) {
                notes.push([item.category + (item.count === null ? "" : `×${item.count}`), shortPlacement(item.relativePosition), item.designDescription].filter(Boolean).join(" "));
                continue;
            }
            const original = item.recognizedAs;
            const rename = original && original.category !== item.category ? `${original.category}改为` : "";
            const prior = original && shortPlacement(original.relativePosition);
            const position = original?.relativePosition === item.relativePosition ? prior : prior && placement ? `从${prior}移到${placement}` : placement;
            notes.push([rename + item.category + (item.count === null ? "" : `×${item.count}`),
                position, item.orientation, !item.reference && compactAppearance(item)].filter(Boolean).join(" "));
        }
        for (const omitted of room.furnitureOmissions ?? []) {
            const location = shortPlacement(omitted.relativePosition, items.some((item) => item.category === omitted.category));
            notes.push(`移除${omitted.category}${location ? "（" + location + "）" : ""}`);
        }
        if (room.furniturePlanSource === "manual" && !items.length) notes.splice(0, notes.length, "清空家具");
        if (notes.length) changes.push(`${roomName}：${notes.join("；")}`);
    }
    return { products, changes, groups, marks, markedRooms };
}

function compactAppearance(item: InteriorRoomFurniturePlan) {
    return item.appearance?.split(/[，,]/u)
        .filter((part) => !/约占选区|正面待确认/.test(part)).join("，");
}

export function describeBirdseyeRooms(rooms: InteriorWorkflowRoom[], floorPlanId: string, planRect: BirdseyePlanRect, drawing: ProjectCadDrawing | undefined, markedRooms: ReadonlySet<string>) {
    const percent = (value: number) => Math.round(value * 100);
    const x = (value: number) => percent(planRect.left + value * planRect.width);
    const y = (value: number) => percent(planRect.top + value * planRect.height);
    const rows = rooms.flatMap((room) => {
        if (!isRoomLocationValid(room.location, floorPlanId)) return [];
        const { left, right, top, bottom } = roomLocationBounds(room.location);
        const current = hasCurrentRoomLayout(room, floorPlanId)
            && (room.layoutAnalysis?.cadRevision === undefined || room.layoutAnalysis.cadRevision === drawing?.revision);
        const furniture = !markedRooms.has(room.id) && (room.furniturePlanSource === "manual" || current && !room.furnitureNeedsReview) ? roomFurniturePlanText(room.furniturePlan) : "";
        return [[
            `「${room.name}」 · 图1横向 ${x(left)}–${x(right)}%，纵向 ${y(top)}–${y(bottom)}%。`,
            room.location.points.length > 4 ? "房间转角依次位于图1百分比坐标 " + room.location.points.map((p) => `(${x(p.x)},${y(p.y)})`).join("、") : "",
            current ? room.layoutAnalysis?.space : "",
            editedInventoryText(room),
            furniture,
        ].filter(Boolean).join("\n")];
    });
    return rows.length ? [
        "逐房户型依据",
        "房间位置从第1张图的左上角计。家具位置以各自房间为参照，逐件放回原房间，开放交界按底稿墙线核对。未读出的区域按底稿可见信息处理。",
        ...rows,
    ].join("\n\n") : "";
}

function birdseyeCadRooms(floorPlanId: string, rooms: InteriorWorkflowRoom[], drawing: ProjectCadDrawing | undefined) {
    if (drawing?.registration?.floorPlanId !== floorPlanId) return [];
    const linkedRoomIds = new Set(drawing.roomLinks?.filter(({ role }) => role !== "boundary").map(({ roomId }) => roomId));
    return rooms.flatMap(({ id, name, location }) => linkedRoomIds.has(id) && isRoomLocationValid(location, floorPlanId)
        ? [{ id, name, location }] : []);
}

export function wholeHomeBirdseyeKey(floorPlanId: string, style: string, referenceIds: string[], layout: FloorPlanLayout | undefined,
    rooms: InteriorWorkflowRoom[], drawing: ProjectCadDrawing | undefined) {
    const cadRooms = birdseyeCadRooms(floorPlanId, rooms, drawing);
    const planRevision = layout?.entities.some(({ kind }) => kind !== "dimension") && scaleOf(layout.calibration)
        ? layout.revision ?? [layout.calibration, layout.entities] : null;
    // Keep the existing candidate key so a rendering change does not detach adopted references.
    return JSON.stringify(["45°", birdseyeInputKey(floorPlanId, style), referenceIds, planRevision,
        cadRooms.length ? [drawing?.revision, cadRooms] : null]);
}

function describeLayout(layout: FloorPlanLayout, unit: number, label: string) {
    const furniture = layout.entities.flatMap((entity) => entity.kind === "furniture" ? [
        `- ${entity.name}，中心 ${planPositionMm(entity.center, unit)}，占地 ${Math.round(entity.widthMm)} × ${Math.round(entity.depthMm)} mm${entity.symbol === "round" ? "，保留圆形轮廓" : ""}${entity.frontUnknown ? "" : `，正面角度 ${Math.round(entity.angle)}°（0° 朝图纸下方，顺时针）`}。`,
    ] : []);
    const structure = planStructurePrompt(layout.entities, unit);
    if (!structure && !furniture.length) return "";
    return [label, structure, furniture.length ? "家具坐标以户型图左上为原点，X 向右，Y 向下，单位 mm。" : "", ...furniture].filter(Boolean).join("\n");
}

export async function readBirdseyeGeometry(floorPlanId: string, image: { width: number; height: number }, rooms: InteriorWorkflowRoom[],
    layout: FloorPlanLayout | undefined, drawing: ProjectCadDrawing | undefined, signal: AbortSignal) {
    const unit = scaleOf(layout?.calibration);
    const editedPlan = layout && unit ? describeLayout(layout, unit, "已编辑的 2D 平面布置。图示对象以该布置为准。") : "";
    const cadRooms = birdseyeCadRooms(floorPlanId, rooms, drawing);
    if (!drawing || !cadRooms.length) return editedPlan;
    const { readCadRoomStructure } = await import("./cad-room-structure");
    const cadGeometry = await Promise.all(cadRooms.map(async ({ id, name, location }) => {
        try {
            const structure = await readCadRoomStructure(drawing, id, location, image, signal);
            if (!structure.layout.entities.length) return "";
            const links = drawing.roomLinks?.filter(({ roomId }) => roomId === id) ?? [];
            const data = cadRoomData(structure.layout, links, location, image, structure.unit, "mm");
            const notes = cadRoomDataPrompt(data, location, image, "unmarked");
            return [`「${name || "已关联房间"}」的 CAD 图元。`, notes.space, notes.furniture].filter(Boolean).join("\n");
        } catch {
            signal.throwIfAborted();
            return "";
        }
    }));
    return [editedPlan, ...cadGeometry].filter(Boolean).join("\n\n");
}

export function birdseyeRoomArea(location: RoomLocation, annotations: { name: string; location: RoomLocation }[]) {
    const center = roomLabelPoint(location.points);
    const neighbors = annotations.filter(({ name }) => name.trim()).map(({ name, location }) => {
        const point = roomLabelPoint(location.points);
        return { name, dx: point.x - center.x, dy: point.y - center.y };
    }).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy)).slice(0, 2);
    const labels = neighbors.map(({ name, dx, dy }) => {
        const direction = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "左侧" : "右侧") : (dy < 0 ? "上方" : "下方");
        return `${direction}较近的是${name}`;
    });
    return `目标区域在原图从左往右约 ${Math.round(center.x * 100)}%、从上往下约 ${Math.round(center.y * 100)}% 的位置${labels.length ? "，" + labels.join("，") : ""}。`;
}
