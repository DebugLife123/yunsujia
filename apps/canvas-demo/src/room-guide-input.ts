import type { InteriorWorkflowRoom as Room, InteriorRoomFurniturePlan as Item, RoomReferenceKind } from "./interior-workflow-persistence";
import { isRoomLocationValid, type RoomCamera, type RoomLocation } from "./room-location";
import type { RoomFrame } from "./room-camera-frame";
import { createRoomPerspectiveGuide, roomPerspectiveVersion } from "./room-perspective";
import { roomFurnitureGuideGeometry } from "./room-perspective-guide-geometry";
import { hasCurrentRoomLayout, roomFurnitureMarks, roomFurnitureStyleText } from "./interior-room-layout";
import { markedFurnitureRelations } from "./room-plan-relations";
import { projectedRoomWindows } from "./room-openings";
import { projectToSegment, planDistance } from "./floor-plan-editor/layout";
import type { RoomFurnitureMatch } from "./room-furniture-matching";

export const roomReferenceNames: Record<RoomReferenceKind, string> = {
    "local-plan": "局部户型与机位", "full-plan": "完整户型", birdseye: "全屋鸟瞰", perspective: "透视底稿",
};
export const roomReferenceKinds = Object.keys(roomReferenceNames) as RoomReferenceKind[];

// The same room image can also be in an older room or project reference list.
// Keep it out of product matching and append it only once, after the layout references.
export function ordinaryRoomReferenceIds(ids: string[], cameraReferenceAssetId?: string) {
    return [...new Set(ids)].filter((id) => id !== cameraReferenceAssetId);
}

export function cameraAppearanceRole(plan: number | undefined, perspective: number | undefined, birdseye: number | undefined) {
    const layout = plan ? `第${plan}张户型图` : birdseye ? `第${birdseye}张全屋鸟瞰中的房间布置` : "本次家具清单和布局依据";
    const framing = perspective ? `第${perspective}张眼平底稿` : "本次固定机位说明";
    return "同房间历史候选图。当前指定款式和绑定商品优先。仅参考本机位可见家具的外观及未指定的墙地饰面、光泽和踢脚线，不照搬旧图中的家具位置、数量、空间结构或镜头。结构与家具摆位按"
        + layout + "，构图和遮挡按" + framing + "。";
}

export function roomPerspectiveEnabled(room: Room, floorPlanId: string, hasPlanGeometry: boolean) {
    if (room.generationReferenceKinds !== undefined) return room.generationReferenceKinds.includes("perspective");
    if (room.useBirdseyeOnlyGeneration) return false;
    if (room.usePerspectiveDraft !== undefined) return room.usePerspectiveDraft;
    if (room.usePlanOnlyGeneration === true) return false;
    return hasPlanGeometry || (!room.useFloorPlanLayout && isRoomLocationValid(room.location, floorPlanId)
        && room.location.origin !== "cad");
}

export function selectedRoomReferences(room: Room, birdseyeId: string | undefined, hasPlanGeometry: boolean, floorPlanId: string) {
    const legacyBird = room.useBirdseyeOnlyGeneration === true;
    const legacyPlan = room.usePlanOnlyGeneration !== false;
    const defaults: RoomReferenceKind[] = legacyBird ? ["birdseye"] : ["local-plan", "full-plan", "birdseye"];
    if (roomPerspectiveEnabled(room, floorPlanId, hasPlanGeometry)) defaults.push("perspective");
    const requested = room.generationReferenceKinds ?? defaults;
    const kinds = roomReferenceKinds.filter((kind) => requested.includes(kind)
        && (kind !== "birdseye" || birdseyeId || room.generationReferenceKinds !== undefined || legacyBird));
    const boundAssets = (room.furniturePlan ?? []).flatMap(({ reference }) =>
        reference && room.referenceAssetIds.includes(reference.assetId) ? [reference.assetId] : []);
    const assetIds = ordinaryRoomReferenceIds(room.generationReferenceKinds !== undefined || !legacyBird && !legacyPlan
        ? room.referenceAssetIds : boundAssets, room.cameraReferenceAssetId);
    return { kinds, assetIds };
}

export function bitmapGuideGeometry(room: Room, inventory: Item[] | undefined, location: RoomLocation, image: RoomFrame) {
    const analysis = hasCurrentRoomLayout(room, location.floorPlanId) ? room.layoutAnalysis : undefined;
    const saved = analysis?.perspectiveVersion === roomPerspectiveVersion ? analysis.perspective : undefined;
    // Edits are applied to both collections. The perspective also contains observed
    // surfaces beyond an opening. Never extrude the selection into a perimeter wall.
    const edges = saved?.boundaries.length ? saved.boundaries : analysis?.structureEdges ?? [];
    const geometry = roomFurnitureGuideGeometry(inventory, location, image, edges);
    // A manually added opening or edited backing segment supersedes a nearby inferred cover.
    const corrections = analysis?.openingEdits?.flatMap(e => [e.original, e.replacement]) ?? [];
    const panelFaces = saved?.panelFaces?.filter(face => {
        const px = (p: typeof face.from) => ({ x: p.x * image.width, y: p.y * image.height });
        const a = px(face.from), b = px(face.to), length = planDistance(a, b);
        return length > 0 && ![...edges.filter(e => e.kind !== "wall"), ...corrections].some(e => {
            if (!e) return false;
            const ends = [px(e.from), px(e.to)];
            if (ends.some(p => Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) > length ** 2 * 0.12)) return false;
            const [start, end] = ends.map(p => projectToSegment(p, a, b).fraction);
            return Math.abs(start - end) > 0.01;
        });
    });
    if (room.furniturePlan === undefined && saved?.furniture.length && !room.furnitureNeedsReview) {
        return { boundaries: geometry.boundaries, furniture: saved.furniture, ...(panelFaces?.length ? { panelFaces } : {}) };
    }
    return panelFaces?.length ? { ...geometry, panelFaces } : geometry;
}

type Mark = ReturnType<typeof roomFurnitureMarks>[number];
export type BitmapFrame = ReturnType<typeof bitmapFrame>;

export function bitmapFrame(geometry: ReturnType<typeof bitmapGuideGeometry>,
    guide: NonNullable<ReturnType<typeof createRoomPerspectiveGuide>>, marks: Mark[], items: Item[],
    structureEdges?: typeof geometry.boundaries) {
    const hidden = new Set<number>();
    const names = new Map(marks.map((mark) => [mark.index, mark.id + " " + mark.name]));
    const conflicts = "wallConflicts" in geometry ? geometry.wallConflicts ?? [] : [];
    const unplaced = items.length - geometry.furniture.length - conflicts.length;
    const groups = new Map<string, string[]>();
    const slivers = new Set<number>();
    const corners = new Map<string, string[]>();
    for (const { guideIndex } of geometry.furniture) {
        if (guideIndex === undefined || !items[guideIndex]) continue;
        const visible = guide.visibleFurniture.get(guideIndex);
        if (!visible) {
            hidden.add(guideIndex);
            continue;
        }
        const side = visible.right <= 0.5 ? "左侧" : visible.left >= 0.5 ? "右侧" : "中间";
        const edges = visible.croppedEdges ?? [];
        const horizontal = edges.find(edge => edge === "左" || edge === "右");
        const vertical = edges.find(edge => edge === "上" || edge === "下");
        // A narrow corner fragment is not an invitation to move the entire
        // object into the scene. Retain its original label and occupied area.
        if (horizontal && vertical && edges.length === 2 && visible.right - visible.left <= 0.08) {
            slivers.add(guideIndex);
            const corner = horizontal + vertical + "角";
            const list = corners.get(corner) ?? [];
            list.push(names.get(guideIndex) ?? items[guideIndex].category);
            corners.set(corner, list);
            continue;
        }
        const group = groups.get(side) ?? [];
        const crop = visible.croppedEdges?.length
            ? "（仅局部入画，触及画面" + visible.croppedEdges.join("、") + "边缘）" : "";
        group.push((names.get(guideIndex) ?? items[guideIndex].category) + crop);
        groups.set(side, group);
    }
    const screen = ["左侧", "中间", "右侧"].flatMap(side => {
        const ids = groups.get(side);
        return ids ? [side + "为" + ids.join("、")] : [];
    }).join("，");
    // A missing proxy (e.g. a fixture, grouped row or a wall conflict) says
    // nothing about visibility. Require a mapped proxy for every inventory row.
    const projected = new Set(geometry.furniture.map(entry => entry.guideIndex));
    const complete = items.length > 0 && !projected.has(undefined)
        && items.every((_, i) => projected.has(i)) && items.length === hidden.size + guide.visibleFurniture.size;
    const fragments = [...corners].map(([corner, names]) => names.join("、") + "仅在" + corner + "贴边露出一小截，其余在画外，禁止移入室内空地。").join("");
    const limit = complete ? (slivers.size ? "每件只画一次，保持原裁切。" : "只呈现底稿中可见的" + guide.visibleFurniture.size + "件清单物品，每件只画一次，")
        + "留出底稿中的空地。未指定摆件的桌面留空。" : "";
    const windows = projectedRoomWindows(structureEdges, guide.panes);
    const adjacentWindowPoints = guide.panes?.flatMap(({ edge, visible, throughOpening }) =>
        visible && throughOpening ? [edge.from, edge.to] : []);
    const adjacent = adjacentWindowPoints?.length ? "沿底稿的开放交界保留连续地面，直至远端外窗，中间保持通透。" : "";
    const passagePoints = guide.passages?.flatMap(e => [e.from, e.to]);
    const passage = passagePoints?.length ? "正前方是独立隔墙，保留左右两端通向后方的过道，地面和天花连续穿过两侧，墙面止于底稿的两条竖边。" : "";
    const panes = guide.panes?.filter(pane => pane.visible) ?? [];
    const windowFrame = panes.length ? "沿底稿保留窗框宽高和窗框与墙角的间距。"
        + (panes.some(p => p.edge.kind === "glazing") ? "落地玻璃下沿接地。" : "")
        : windows?.allHidden ? "已标窗均在画外或被遮挡，保持原视野。" : "";
    const scale = "guideScale" in geometry && geometry.guideScale;
    const mounts = geometry.furniture.flatMap(({ guideIndex, supportIndex, supportIndices, screenPanels }) => {
        if (guideIndex !== undefined && screenPanels?.length === 3 && guide.visibleFurniture.has(guideIndex) && names.has(guideIndex))
            return [names.get(guideIndex) + "沿底稿折线相连，中段斜切，玻璃保持通透。"];
        if (guideIndex === undefined || supportIndex === undefined || !guide.visibleFurniture.has(guideIndex)
            || !names.has(guideIndex)) return [];
        const ids = supportIndices ?? [supportIndex];
        if (!ids.every(i => guide.visibleFurniture.has(i) && names.has(i))) return [];
        return [names.get(guideIndex) + "位于" + ids.map(i => names.get(i)).join("、")
            + (ids.length > 1 ? "共用的连续台面上。" : "的台面上。")];
    }).join("");
    return {
        hidden,
        ...(slivers.size ? { slivers } : {}),
        ...(complete ? { complete: true } : {}),
        ...(adjacent ? { adjacentWindowPoints } : {}),
        ...(passage ? { passagePoints } : {}),
        ...(windows ? { windows } : {}),
        text: [passage, adjacent, windowFrame, screen && "按眼平画面摆放，" + screen + "。", mounts, fragments, limit, hidden.size && "保持原遮挡，画外家具不入镜。"].filter(Boolean).join(""),
        evidence: geometry.furniture.some((entry) => entry.guideIndex === undefined)
            ? "旧底稿中的家具缺少清单编号，未按入画范围筛除条目。"
            : "底稿绘制 " + geometry.furniture.length + " 件家具，入画 " + guide.visibleFurniture.size
            + " 件，遮挡或出画 " + hidden.size + " 件。"
            + (scale ? "按" + scale.sources.join("、") + "的图面比例估算眼高与家具相对尺度，未经实测。" : "")
            + (conflicts.length ? conflicts.map(i => names.get(i) ?? items[i]?.category).join("、")
                + "的占地与实墙相交，底稿未绘制，请核对标注。" : "")
            + (unplaced > 0 ? "部分条目缺少可用占地或支撑关系，未投影。" : "")
            + (adjacent ? "底稿包含从开放口可见的远端窗。" : "")
            + (passage ? "已按原图墙端和两侧连续地面绘制隔墙后的通道。" : ""),
    };
}

// Keep the image, prompt and product references on the same inventory indices.
// Structure marks are added separately and are never culled with furniture.
export function framePlanMarks(marks: Mark[], frame?: Pick<BitmapFrame, "hidden">) {
    return frame?.hidden.size ? marks.filter(({ index }) => !frame.hidden.has(index)) : marks;
}

// Preserve original F numbers even if only the second of two identical chairs is visible.
export function guidePromptInventory(items: Item[] | undefined, marks: Mark[], hidden: ReadonlySet<number>) {
    const indices = new Map<number, number>();
    const visible = items?.filter((_, index) => {
        if (hidden.has(index)) return false;
        indices.set(index, indices.size);
        return true;
    });
    return { visible, marks: marks.flatMap((mark) => {
        const index = indices.get(mark.index);
        return index === undefined ? [] : [{ ...mark, index }];
    }) };
}

export function guideFurnitureText(items: Item[] | undefined, marks: Mark[], planNumber: number | undefined, matches: RoomFurnitureMatch[],
    location: RoomLocation, image: RoomFrame, camera: RoomCamera | undefined, frame: RoomFrame, projection?: BitmapFrame) {
    if (!planNumber || !marks.length) return;
    const selected = guidePromptInventory(items, marks, projection?.hidden ?? new Set());
    if (!selected.marks.length) {
        if (!selected.visible?.length) return "保持底稿中的空白区域和遮挡，不把画外家具移入镜头。";
        const remaining = selected.visible.map((item) => [item.category, item.count && "×" + item.count, item.designDescription].filter(Boolean).join(" ")).join("\n");
        return projection ? "下列条目按户型与当前机位判断是否入画，保留遮挡。\n" + remaining : remaining;
    }
    const clipped = new Set(marks.filter(m => projection?.slivers?.has(m.index)).map(m => m.id));
    const styleText = roomFurnitureStyleText(selected.visible, selected.marks, planNumber, matches, true,
        projection ? projection.complete ? "complete" : "partial" : undefined, clipped);
    return [
        styleText,
        markedFurnitureRelations(selected.visible ?? [], selected.marks.filter(m => !clipped.has(m.id)), location, image, camera, frame, Boolean(projection)),
    ].filter(Boolean).join("\n") || undefined;
}
