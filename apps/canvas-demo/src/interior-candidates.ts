import type { InteriorFurnitureReference, InteriorWorkflowRoom, InteriorWorkflowState } from "./interior-workflow-persistence";
import { getRoomCamera, hasCurrentRoomLayout, roomCameraDirection, type InteriorRoomCameraView } from "./interior-room-layout";
import { changedWindowType } from "./room-openings";
import { normalizeRoomGeometry } from "./room-perspective";
import type { RoomCamera } from "./room-location";
import type { RoomFurnitureMatch } from "./room-furniture-matching";

export type InteriorCandidate = {
    assetId: string;
    requestId?: string;
    /** Time inside imageGeneration.execute, excluding input preparation and candidate storage. */
    generationMs?: number;
    /** Local drawing and PNG export of the input draft, shared across requests using that draft. */
    perspectiveRenderMs?: number;
    inputKey: string;
    prompt: string;
    model: string;
    complexity?: "low" | "medium" | "high";
    sourceAssetIds: string[];
    generationReferences?: Array<{ assetId: string; label: string }>;
    roomLayouts?: Record<string, { name: string; signature: string; furnitureInputs?: string }>;
    layoutAnalysisTimedOut?: true;
    furnitureMatches?: RoomFurnitureMatch[];
    geometryEvidence?: string;
    cameraView?: InteriorRoomCameraView;
    camera?: RoomCamera;
    cameraReferenceAssetId?: string;
    designVariant?: { name: string; style: string; furniture: InteriorFurnitureReference[] };
    refinement?: { sourceAssetId: string; nodeId?: string; relation: "recorded" | "manual"; note: string };
};

export type InteriorRefinementTarget = { kind: "birdseye" } | { kind: "whole-home" } | { kind: "room"; roomId: string };

export function perspectiveRenderLabel(ms?: number) {
    if (ms === undefined || !Number.isFinite(ms) || ms < 0) return;
    return ms < 1 ? "本地绘制透视底稿不足 1 毫秒" : `本地绘制透视底稿 ${Math.round(ms)} 毫秒`;
}

export function birdseyeInputKey(floorPlanId: string, style: string) {
    return JSON.stringify([floorPlanId, style]);
}

export function wholeHomeInputKey(floorPlanId: string, style: string, birdseyeAssetId: string | undefined, adoptedRoomAssetIds: string[]) {
    return JSON.stringify([floorPlanId, style, birdseyeAssetId, adoptedRoomAssetIds]);
}

export function roomBirdseyeCrop(room: InteriorWorkflowRoom, assetId: string | undefined) {
    const focus = room.birdseyeFocus;
    if (!assetId || focus?.assetId !== assetId || !focus.rect) return;
    const { x, y, width, height } = focus.rect;
    if ([x, y, width, height].every(Number.isFinite)
        && x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1.000001 && y + height <= 1.000001) return focus.rect;
}

export function roomBirdseyeOnlyInputKey(floorPlanId: string, style: string, assetId: string, room: InteriorWorkflowRoom) {
    return JSON.stringify(["birdseye-only", floorPlanId, assetId, room.id, room.name.trim(), room.type, room.location,
        roomBirdseyeCrop(room, assetId), getRoomCamera(room, floorPlanId), style, room.designPrompt?.trim(), room.cameraReferenceAssetId]);
}

export function roomInputKey(floorPlanId: string, style: string, birdseyeAssetId: string | undefined, room: InteriorWorkflowRoom) {
    const camera = getRoomCamera(room, floorPlanId);
    const editedCameraViews = room.layoutAnalysis?.views?.filter((view) => view.designerEdited).map(({ name, prompt, note }) => ({ name, prompt, note }));
    const cameraConditions = camera ? [
        { camera, space: room.layoutAnalysis?.space || "", structureEdges: room.layoutAnalysis?.structureEdges },
        ...(room.cameraReferenceAssetId ? [{ cameraReferenceAssetId: room.cameraReferenceAssetId }] : []),
    ] : [
        ...(room.cameraReferenceAssetId ? [{ cameraReferenceAssetId: room.cameraReferenceAssetId }] : []),
        ...(editedCameraViews?.length ? [{ editedCameraViews }] : []),
    ];
    const focus = roomBirdseyeCrop(room, birdseyeAssetId);
    return JSON.stringify([floorPlanId, style, birdseyeAssetId, room.id, room.name.trim(), room.type, room.brief.trim(), room.referenceAssetIds, room.location, room.furniturePlan, room.furniturePlanSource, ...cameraConditions, ...(room.designPrompt === undefined ? [] : [{ designPrompt: room.designPrompt }]), ...(focus ? [{ birdseyeCrop: focus }] : [])]);
}

export type InteriorCandidateInputKeys = string | readonly string[];

export function cameraDirectionsDiffer(current: RoomCamera | undefined, reference: RoomCamera | undefined,
    image: { width: number; height: number }) {
    if (!current || !reference || ![image.width, image.height].every((value) => Number.isFinite(value) && value > 0)) return false;
    const a = roomCameraDirection(current, image), b = roomCameraDirection(reference, image);
    const dot = a.dx * b.dx + a.dy * b.dy;
    return Math.abs(a.dx * b.dy - a.dy * b.dx) > dot;
}

// Workflow keys wrap roomInputKey together with the project reference list.
// Compare recorded inputs only. Older and birdseye-only candidates may have no geometry.
function previousWindows(inputKey: string, floorPlanId: string, roomId: string) {
    try {
        const key = JSON.parse(inputKey);
        if (!Array.isArray(key) || key[0] === "birdseye-only") return;
        const fields = Array.isArray(key[1]) ? JSON.parse(key[0]) : key;
        if (!Array.isArray(fields) || fields[0] !== floorPlanId || fields[3] !== roomId) return;
        const snapshot = fields.find((field) => field?.camera && Array.isArray(field.structureEdges));
        return normalizeRoomGeometry({ boundaries: snapshot?.structureEdges, furniture: [] })?.boundaries;
    } catch {
        return;
    }
}

export function appearanceReferenceWarning(room: InteriorWorkflowRoom, floorPlanId: string, image: { width: number; height: number }) {
    if (!room.cameraReferenceAssetId) return;
    const source = room.candidates?.find((candidate) => candidate.assetId === room.cameraReferenceAssetId);
    if (!source) return;
    const differentView = cameraDirectionsDiffer(getRoomCamera(room, floorPlanId), source.camera, image);
    const current = hasCurrentRoomLayout(room, floorPlanId) && !room.useFloorPlanLayout && !room.layoutAnalysis?.cadRevision
        ? room.layoutAnalysis?.structureEdges : undefined;
    const old = current?.length && previousWindows(source.inputKey, floorPlanId, room.id);
    const changed = current && old && changedWindowType(current, old);
    if (!differentView && !changed) return;
    return [differentView && "历史图的拍摄方向与当前机位相差较大。",
        changed && (changed === "glazing" ? "此处已改为落地窗，历史图的生成依据为普通窗。" : "此处已改为普通窗，历史图的生成依据为落地窗。"),
        "旧图可能影响墙窗和家具摆位。"].filter(Boolean).join("");
}

export function matchesCandidateInput(candidate: InteriorCandidate, inputKeys: InteriorCandidateInputKeys) {
    return typeof inputKeys === "string" ? candidate.inputKey === inputKeys : inputKeys.includes(candidate.inputKey);
}

export function currentCandidate(candidates: InteriorCandidate[] | undefined, adoptedId: string | undefined, inputKeys: InteriorCandidateInputKeys, availableIds: Set<string>) {
    return candidates?.find((candidate) => candidate.assetId === adoptedId && matchesCandidateInput(candidate, inputKeys) && availableIds.has(candidate.assetId) && candidate.sourceAssetIds.every((id) => availableIds.has(id)));
}

export function candidateRemovalReason(state: InteriorWorkflowState, assetId: string): string | undefined {
    if (state.birdseyeAssetId === assetId || state.wholeHomeAssetId === assetId || state.rooms.some((room) => room.resultAssetId === assetId)) return "这张候选已被采用，请先取消采用或改用其他方案。";
    if (state.rooms.some((room) => room.cameraReferenceAssetId === assetId)) return "这个候选仍被房间用作跨机位外观参考，请先更换或清除该参考。";
    if (state.pendingRefinement?.sourceAssetId === assetId) return "这张候选正在精修，请先结束本次精修。";
    const candidates = [...(state.birdseyeCandidates || []), ...(state.wholeHomeCandidates || []), ...state.rooms.flatMap((room) => room.candidates || [])];
    if (candidates.some((candidate) => candidate.assetId !== assetId && (candidate.sourceAssetIds.includes(assetId) || candidate.refinement?.sourceAssetId === assetId))) return "其他候选仍依赖这张图片，请先整理后续候选。";
}

export function removeInteriorCandidate(state: InteriorWorkflowState, target: InteriorRefinementTarget, assetId: string): InteriorWorkflowState {
    const candidates = target.kind === "birdseye" ? state.birdseyeCandidates : target.kind === "whole-home" ? state.wholeHomeCandidates : state.rooms.find((room) => room.id === target.roomId)?.candidates;
    if (!candidates?.some((candidate) => candidate.assetId === assetId)) throw new Error("候选已不存在，请重新打开列表。");
    const reason = candidateRemovalReason(state, assetId);
    if (reason) throw new Error(reason);
    if (target.kind === "birdseye") return { ...state, birdseyeCandidates: candidates.filter((candidate) => candidate.assetId !== assetId) };
    if (target.kind === "whole-home") return { ...state, wholeHomeCandidates: candidates.filter((candidate) => candidate.assetId !== assetId) };
    return { ...state, rooms: state.rooms.map((room) => room.id === target.roomId ? { ...room, candidates: room.candidates?.filter((candidate) => candidate.assetId !== assetId) } : room) };
}
