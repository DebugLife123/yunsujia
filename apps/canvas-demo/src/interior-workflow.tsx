import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type SetStateAction } from "react";
import { Alert, Button, Checkbox, Dropdown, Image, Input, Modal, Popconfirm, Select } from "antd";
import { ClipboardList, FileText, Layers, Map as MapIcon, MapPin, Plus, Sparkles, Trash2, Upload, X } from "lucide-react";
import { CanvasFurnitureLibrary, defaultCanvasGenerationPreferences, type CanvasAgentBridgeContext, type CanvasGenerationConfig, type CanvasGenerationPreferences, type CanvasImageGeneration, type CanvasProjectAsset, type CanvasSelection } from "@infinite-canvas/core";
import { ImageSettingsPanel } from "@infinite-canvas/core/host/settings/image";
import { CanvasModelPicker } from "@infinite-canvas/core/canvas/components/canvas-model-picker";
import { CanvasNodeCropDialog } from "@infinite-canvas/core/canvas/components/canvas-node-crop-dialog";
import { cropDataUrl } from "@infinite-canvas/core/canvas/lib/canvas-image-data";
import { parseAspectRatio, parsePixelSize } from "@infinite-canvas/core/canvas/media-size";
import type { CanvasConnection, CanvasNodeData } from "@infinite-canvas/core/canvas/types/canvas";
import { CanvasWorkbenchLayout } from "@infinite-canvas/core";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import type { CanvasFurnitureCatalog } from "@infinite-canvas/core/furniture-catalog";
import { nanoid } from "nanoid";
import { loadInteriorWorkflow, saveInteriorWorkflow, type CadPlanWorkspace, type InteriorFurnitureReference, type InteriorImageGenerationSettings, type InteriorWorkflowRoom, type InteriorWorkflowState, type InteriorWorkingState, type RoomReferenceKind, type WholeHomeLayoutScan } from "./interior-workflow-persistence";
import { DxfFloorPlanPanel } from "./dxf-floor-plan-panel";
import type { DxfFloorPlan, DxfOutline } from "./dxf-floor-plan";
import { activeProjectCadPlanVariant, adoptProjectCadFloorPlan, loadProjectCadDrawing, projectCadPlanVariants, subscribeToProjectCadDrawing, type ProjectCadDrawing } from "./project-cad-drawing";
import { cadFurnitureProductIds, cadFurnitureProductMime, cadFurnitureReferenceId } from "./cad-furniture-product";
import { cadRoomBoundaries, roomsFromCadScan, roomWithCadBoundary } from "./cad-room-boundary";
import { createDxfFloorPlanImage, type DxfPreviewSize } from "./dxf-floor-plan-image";
import { canvasDemoPersistence } from "./mock-persistence";
import { RoomLocationDialog, type RoomLocationMode } from "./room-location-dialog";
import { FloorPlanPreview } from "./floor-plan-preview";
import { readFloorPlanUpload } from "./floor-plan-upload";
import { checkCachedRoomWalls, createRoomLayoutAnalysisReference, createRoomLocationReference, isRoomCameraValid, isRoomLocationValid, locateCadRoom, nearbyRoomAnnotations, roomCameraGeometry, roomLabelPoint, roomLocationBounds, type RoomCamera, type RoomLocation } from "./room-location";
import { createRoomPerspectiveGuide, roomPerspectiveVersion } from "./room-perspective";
import { chooseFirstRoomCamera } from "./room-auto-camera";
import { guideSurfaces } from "./room-guide-surfaces";
import { readAdjacentView } from "./room-adjacent-view";
import { withMatchedFinishes } from "./room-guide-finish";
import { bitmapFrame, bitmapGuideGeometry, cameraAppearanceRole, framePlanMarks, guideFurnitureText, guidePromptInventory,
    ordinaryRoomReferenceIds, roomPerspectiveEnabled, roomReferenceKinds, roomReferenceNames, selectedRoomReferences, type BitmapFrame } from "./room-guide-input";
import type { RoomFrame } from "./room-camera-frame";
import { InteriorCandidateList } from "./interior-candidate-list";
import { appearanceReferenceWarning, candidateRemovalReason, currentCandidate, perspectiveRenderLabel, removeInteriorCandidate, roomBirdseyeCrop, roomBirdseyeOnlyInputKey, roomInputKey, wholeHomeInputKey, type InteriorCandidate, type InteriorRefinementTarget } from "./interior-candidates";
import { InteriorRefinementDialog } from "./interior-refinement-dialog";
import { createRefinementCandidate, refinementAssetIds } from "./interior-refinement";
import { attachInteriorDocumentWorkflowRefs, createInteriorDesignDocument, downloadInteriorDocument, downloadInteriorDocumentDocx, type InteriorDesignDocument, type InteriorDocumentSection, type InteriorSchemeSnapshot } from "./interior-document";
import { InteriorDesignAssistant } from "./interior-design-assistant";
import { generateInteriorDesignAdvice, type InteriorAssistantAttachment, type InteriorAssistantMessage, type InteriorAssistantRequest, type InteriorAssistantRoomVariant, type InteriorAssistantToolCall, type InteriorAssistantToolResult, type InteriorAssistantToolStep } from "./interior-design-assistant-ai";
import { generateInteriorDocument } from "./interior-document-ai";
import { InteriorDocumentEditor } from "./interior-document-editor";
import { readInteriorResultImage } from "./interior-result-image";
import { downloadPendingInteriorResult, interiorResultUrl, loadPendingInteriorResults, readPendingInteriorResult,
    removePendingInteriorResult, savePendingInteriorResult, type InteriorResultReference, type PendingInteriorResult } from "./interior-generation-recovery";
import { resolveInteriorSelection, type InteriorSelectionOwner } from "./interior-selection";
import { detectInteriorRooms, matchDetectedRoom, normalizeDetectedRoomName, type InteriorRoomSuggestion } from "./interior-room-detection-ai";
import { reviewRoomOutlines, roomOutlineOverlap, type RoomOutlineReviewCache } from "./room-outline-review";
import { InteriorRoomDetectionDialog, type ReviewedRoomSuggestion } from "./interior-room-detection-dialog";
import { InteriorReferenceImages } from "./interior-reference-images";
import { furnitureCategory, furnitureDimensions, furnitureGroupLabels, furnitureImageUrl, searchFurnitureCatalog, type FurnitureCatalogItem } from "./furniture-catalog";
import { createFurnitureCatalogPreview } from "./furniture-catalog-preview";
import { canBindFurnitureByCategory, furnitureCategoryKey, matchedFurniturePrompt, productFurnitureCategoryKey, requestFurnitureMatches, type FurnitureMatchRequest, type RoomFurnitureMatch } from "./room-furniture-matching";
import { analyzeInteriorRoomLayout, getRoomCamera, hasCurrentRoomLayout, InteriorRoomLayoutTimeout, isRoomCameraAxisAligned, planDirection, recognizedRoomSpaceForGeneration, roomCameraDirection, roomCameraPrompt, roomDesignPromptDraft, roomFurnitureCameraLayoutText, roomFurnitureInCameraText, roomFurniturePlanText, roomFurniturePlanValidationError, roomFurnitureTypesText, type InteriorRoomLayoutRequest, type InteriorRoomLayoutResult } from "./interior-room-layout";
import { createWholeHomeRoomReference } from "./whole-home-room-reference";
import { editedInventoryText, furnitureSummary, reconcileFurnitureInventory } from "./room-furniture-inventory";
import { applyFurnitureEdits, RoomFurnitureEditor, type FurniturePlacement, type RoomFurnitureEditorProps } from "./room-furniture-editor";
import { applyOpeningEdits, roomStructureMarks, type OpeningEdit } from "./room-openings";
import { replacesCornersWithBox } from "./plan-polygon-overlap";
import { birdseyeFurnitureInputs, birdseyeRoomLayouts, changedBirdseyeRooms } from "./whole-home-birdseye";
import { cameraSpaceText, eyeLevelLayoutText, generationRoomFurniture, layoutAfterCameraChange, sameRoomGeometry, roomFurnitureMarks, roomFurnitureStyleText, roomPromptRequirements } from "./interior-room-layout";
import { markedFurnitureRelations, roomBoundaryText } from "./room-plan-relations";
import { roomAppearanceDrafts } from "./room-appearance-draft";
import { BirdseyeFurniturePreview } from "./birdseye-furniture-preview";
import { birdseyeFurnitureGuidePrompt, birdseyeProjectionPrompt, birdseyeRoomArea, createBirdseyePlanGuide, describeBirdseyeRooms, readBirdseyeGeometry, wholeHomeBirdseyeKey } from "./whole-home-birdseye";
import { planFurnitureLabels, planPositionMm, planRoomEntities, planSeatView, planStructurePrompt, planViewPosition, pointInPlanPolygon, scaleOf, type FloorPlanLayout } from "./floor-plan-editor/layout";
import { cadRoomAllowsFurnitureCandidates, cadRoomData, cadRoomDataMarks, cadRoomDataPrompt } from "./cad-room-data";
import type { RoomFrameVisibility } from "./floor-plan-editor/frame-visibility";
import { describeRoomFrame } from "./floor-plan-editor/view-composition";
import type { RoomGeometryChange } from "./floor-plan-editor/room-wall-boundary";

const FloorPlanEditor = lazy(() => import("./floor-plan-editor/editor"));

type Room = InteriorWorkflowRoom;
class AssistantImageStepError extends Error {
    constructor(message: string, readonly recovery?: PendingInteriorResult) { super(message); }
}

type RoomGenerationPreview = {
    projectId: string;
    roomId: string;
    key?: string;
    count: number;
    birdseyeOnly?: true;
    birdseyeAssetId?: string;
    perspectiveNotice?: string;
    perspectiveRenderMs?: number;
    cadNotice?: string;
    layoutRecognitionNotice?: string;
    perspectiveUnavailable: boolean;
    layoutAnalysisTimedOut?: true;
    structuralReferenceIds: string[];
    matchingWarning?: string;
    geometryEvidence?: string;
    settings: Pick<CanvasGenerationConfig, "model" | "quality" | "size" | "background"> & { complexity?: InteriorImageGenerationSettings["complexity"] };
    prompt: string;
    references: InteriorResultReference[];
    furnitureMatches: RoomFurnitureMatch[];
    inputKey: string;
    camera?: RoomCamera;
    cameraReferenceAssetId?: string;
    archiveReferenceIds: string[];
    sourceAssetIds: string[];
    designVariant?: InteriorCandidate["designVariant"];
    assertCurrent: (signal: AbortSignal) => Promise<void>;
};
type Props = {
    theme: CanvasTheme;
    projectId: string;
    projectTitle: string;
    assets: CanvasProjectAsset[];
    assetTags: Record<string, string[]>;
    projectNodes: CanvasNodeData[];
    projectConnections: CanvasConnection[];
    canvasSelection: CanvasSelection;
    getAgentContext: () => CanvasAgentBridgeContext | null;
    onInspectorContainer: (element: HTMLDivElement | null) => void;
    loading: boolean;
    imageGeneration?: CanvasImageGeneration;
    imageModel: string;
    furnitureCatalog: CanvasFurnitureCatalog;
    imageGatewayReady: boolean;
    imageGatewayCapabilities: string[];
    readAssetContent: (projectId: string, assetId: string, signal?: AbortSignal) => Promise<Blob>;
    imageGatewayStatus: string;
    onCheckImageGateway: () => void;
    generationPreferences: CanvasGenerationPreferences;
    importImage: (projectId: string, file: File, signal?: AbortSignal) => Promise<CanvasProjectAsset>;
    flushAssetPersistence: () => Promise<void>;
    getProject: (id: string) => { nodes: any[]; connections: any[] } | null;
    onOpenCad: (trigger: HTMLElement) => void;
    onOpenCanvas: (asset: CanvasProjectAsset) => void;
    onGeneratedAsset: (asset: CanvasProjectAsset, sourceAssetId: string, prompt: string) => void;
    onUpload: () => void;
    headerStart: ReactNode;
    headerEnd: ReactNode;
    assetPanel: ReactNode;
    historyPanel: ReactNode;
    onExportProjectBackup: (workflow: InteriorWorkflowState) => Promise<void>;
    onImportProjectBackup: (file: File) => Promise<void>;
    children: ReactNode;
};

function createDefaultRoom(name = "客厅", type = "客厅"): Room { return { id: nanoid(), name, type, brief: "", referenceAssetIds: [] }; }
function createSuggestedRoom(suggestion: InteriorRoomSuggestion, floorPlanId: string): Room {
    return {
        ...createDefaultRoom(suggestion.name, suggestion.type),
        brief: suggestion.brief,
        furniturePlan: suggestion.furniturePlan,
        ...(suggestion.furniturePlan ? { furniturePlanSource: "ai" } : {}),
        ...(suggestion.points ? { location: { floorPlanId, origin: "ai", points: suggestion.points } } : {}),
    };
}
function getFloorPlanAnnotations(rooms: Room[], floorPlanId: string) {
    return rooms.flatMap(({ id, name, location }) => isRoomLocationValid(location, floorPlanId) ? [{ id, name, location }] : []);
}

function mergeWholeHomeRoomLocations(stored: Room[], visible: Room[], suggestions: InteriorRoomSuggestion[], floorPlanId: string) {
    const ready = visible.map(({ id, name, location }) => ({
        id, name, points: isRoomLocationValid(location, floorPlanId) ? location.points : undefined,
    }));
    const next = new Map(stored.map((room) => [room.id, room]));
    const unlocatedNames = new Set<string>();
    const nameKey = (room: { name: string }) => normalizeDetectedRoomName(room.name).toLocaleLowerCase();
    for (const suggestion of suggestions) {
        const { points, name } = suggestion;
        const matchByName = matchDetectedRoom(suggestion, ready);
        if (!points) {
            if (!matchByName?.points) unlocatedNames.add(name);
            continue;
        }
        const positions = ready.filter((room) => room.points && roomOutlineOverlap(points, room.points) >= 0.6);
        if (matchByName?.points && positions.length <= 1) {
            const storedRoom = next.get(matchByName.id);
            const original = visible.find((item) => item.id === matchByName.id);
            const unique = suggestions.filter((other) => matchDetectedRoom(other, ready)?.id === matchByName.id).length === 1;
            if (unique && storedRoom && original?.location?.origin === "ai" && suggestion.outlineKind !== "uncertain"
                && !replacesCornersWithBox(original.location.points, points)
                && (!positions.length || positions[0].id === storedRoom.id)
                && JSON.stringify(original.location.points) !== JSON.stringify(points)) {
                next.set(storedRoom.id, { ...storedRoom, location: { floorPlanId, origin: "ai", points },
                    camera: storedRoom.camera ?? getRoomCamera(original, floorPlanId), layoutAnalysis: undefined, resultAssetId: undefined,
                    furnitureNeedsReview: storedRoom.furniturePlanSource === "ai" ? true : undefined });
            }
            continue;
        }
        if (positions.length === 1) continue;
        if (positions.length > 1) {
            unlocatedNames.add(name);
            continue;
        }
        const hasUniqueName = suggestions.filter((room) => nameKey(room) === nameKey(suggestion)).length === 1;
        // Same-name rooms with distinct positions should not claim an unlocated room's design data.
        const room = matchByName && hasUniqueName ? next.get(matchByName.id) : undefined;
        if (matchByName && room) {
            next.set(room.id, { ...room, location: { floorPlanId, origin: "ai", points }, layoutAnalysis: undefined, resultAssetId: undefined });
            matchByName.points = points;
            continue;
        }
        const added = createSuggestedRoom(suggestion, floorPlanId);
        next.set(added.id, added);
        ready.push({ id: added.id, name: added.name, points });
    }
    return { rooms: [...next.values()], unlocatedNames: [...unlocatedNames] };
}

function hasReusableWholeHomeRoomLayout(room: Room, floorPlanId: string, drawing?: ProjectCadDrawing) {
    return hasCurrentRoomLayout(room, floorPlanId) && !roomFurniturePlanValidationError(room.furniturePlan)
        && (!roomPerspectiveEnabled(room, floorPlanId, false) || room.location?.origin === "cad" || room.useFloorPlanLayout
            || room.layoutAnalysis?.perspectiveVersion === roomPerspectiveVersion)
        && (room.layoutAnalysis?.cadRevision === undefined || room.layoutAnalysis.cadRevision === drawing?.revision);
}

// A perspective renderer change should rebuild the eye-level geometry without
// treating a saved furniture inventory as a new recognition request.
function needsPerspectiveOnlyRefresh(room: Room, floorPlanId: string) {
    return room.location?.origin !== "cad"
        && room.furniturePlan !== undefined
        && !room.furnitureNeedsReview
        && hasCurrentRoomLayout(room, floorPlanId)
        && roomPerspectiveEnabled(room, floorPlanId, false)
        && room.layoutAnalysis?.perspectiveVersion !== roomPerspectiveVersion;
}
function roomCadRevision(drawing: ProjectCadDrawing | undefined, room: Room, floorPlanId: string) {
    if (room.useFloorPlanLayout || drawing?.registration?.floorPlanId !== floorPlanId) return;
    if (room.usePlanOnlyGeneration !== false || drawing.roomLinks?.some((link) => link.roomId === room.id)) return drawing.revision;
}
const roomReferenceOptionId = (kind: RoomReferenceKind) => `room-reference:${kind}`;

const roomPromptOutput = "输出自然的室内摄影效果，画面里去除说明文字、框线与箭头。";
const roomInputPreparationVersion = 24;
const supportsImageComplexity = (model: string) => model.split("::").pop()?.trim().toLowerCase() === "gpt-image-2.6";
const configuredImageComplexity = (model: string, value: string | undefined): InteriorImageGenerationSettings["complexity"] =>
    supportsImageComplexity(model) && (value === "low" || value === "medium" || value === "high") ? value : undefined;

function labelFurnitureMatches(items: RoomFurnitureMatch[], marks: ReturnType<typeof roomFurnitureMarks>) {
    if (!marks.length) return items;
    const labels = new Map(marks.map((mark) => [mark.index, mark]));
    return items.map((item, index) => {
        const mark = labels.get(index);
        return { ...item, planMark: mark?.name === item.category ? mark.id : undefined };
    });
}

function appearanceInputFurniture(items: Room["furniturePlan"], marks: ReturnType<typeof roomFurnitureMarks>): RoomFurnitureMatch[] {
    const labels = new Map(marks.map((mark) => [mark.index, mark.id]));
    return (items ?? []).map((item, index) => ({ ...item,
        reference: item.reference ? { assetId: item.reference.assetId, name: "已绑定商品图", source: "manual" as const } : undefined,
        planMark: labels.get(index),
    }));
}

function mergeAppearanceDrafts(items: RoomFurnitureMatch[], drafts: RoomFurnitureMatch[]) {
    const byMark = new Map(drafts.flatMap((item) => item.planMark && item.designDescriptionSource === "ai"
        ? [[item.planMark, item] as const] : []));
    return items.map((item) => {
        if (item.reference && item.designDescriptionSource === "ai") return { ...item, designDescription: undefined, designDescriptionSource: undefined };
        if (item.designDescription?.trim() || item.reference || !item.planMark) return item;
        const draft = byMark.get(item.planMark);
        return draft?.category === item.category ? { ...item, designDescription: draft.designDescription, designDescriptionSource: "ai" as const } : item;
    });
}

function startRoomAppearanceDrafts(matches: RoomFurnitureMatch[], requirements: string, projectId: string, roomId: string, signal: AbortSignal) {
    return roomAppearanceDrafts(matches, requirements, projectId, roomId, signal).catch(() => ({
        matches,
        warning: matches.some((item) => item.planMark && !item.reference
            && !item.designDescription?.trim())
            ? "部分家具未取得 AI 外观草案，按已指定的款式和风格生成。" : undefined,
    }));
}

function roomReferenceCameraPrompt(camera: RoomCamera, image: RoomFrame, planNumber?: number, perspectiveNumber?: number,
    birdseye?: { number: number; bounds: ReturnType<typeof roomLocationBounds> }) {
    if (perspectiveNumber) return `锁定第${perspectiveNumber}张眼平底稿的机位、中轴和画幅。保持墙角、家具轮廓与画边的交点，沿用原裁切和平视角度。`;
    if (planNumber) return roomCameraPrompt(camera, image, { planNumber });
    if (!birdseye) return "在目标房间内以眼平高度水平取景，保持墙面竖直。";
    const { left, right, top, bottom } = birdseye.bounds;
    const x = (camera.start.x - left) / (right - left), y = (camera.start.y - top) / (bottom - top);
    const station = (y < 0.33 ? "上" : y > 0.67 ? "下" : "") + (x < 0.33 ? "左" : x > 0.67 ? "右" : "");
    const { dx, dy } = roomCameraDirection(camera, image);
    return `以第${birdseye.number}张鸟瞰图的上下左右为准，从目标房间${station ? station + "侧" : "中部"}向图中${planDirection(dx, dy)}方水平拍摄，画面左侧对应图中${planDirection(dy, -dx)}方。保持眼平视角。`;
}

function roomPhotographyText(room: Room, requirements: string, hasBirdseye: boolean, hasWindow: boolean, allWindowsHidden = false) {
    const wetArea = /厨房|浴室|卫浴|卫生间|洗手间/.test(room.type + room.name);
    const surfaceSource = hasBirdseye ? "未指定处沿用鸟瞰中可辨认的饰面，再随全屋风格补足。" : "未指定处随全屋风格补足。";
    const materials = "墙面、天花、地面\n墙面、天花与地面先按房间指定的饰面、颜色和光泽呈现。" + surfaceSource
        + "缺少造型依据时，墙面用连续饰面，天花平整收口。"
        + (wetArea ? "地面呈现防滑质感与铺装接缝。" : "按真实尺度铺设，换机位时保持地板铺向、光泽和墙脚收口一致。");
    let light = "整体曝光自然，保留亮部细节、家具投影与接触阴影。";
    if (/夜|傍晚|黄昏|灯|照明|色温|采光|自然光|日光|阳光|光照|逆光|光线|日落|夕阳|night|dusk|lighting/i.test(requirements)) {
        light = "按设计要求的时段和光线表现明暗。人工照明取自已有或明确指定的灯具，光照向远处衰减。";
    } else if (hasWindow && allWindowsHidden) {
        light = "日间自然光从画外进入。保留底稿中的墙段与开口，窗体不入镜。保持家具落地阴影。";
    } else if (hasWindow) {
        light = "日间自然光从已确认的窗位进入，窗侧较亮，向室内柔和衰减。保持家具落地阴影。";
    }
    return [materials, "灯光\n" + light, "氛围与输出\n按房间要求和整体风格呈现氛围。未指定时，保持自然、平静，材质纹理清晰。"
        + roomPromptOutput].join("\n\n");
}

function roomPromptSections(parts: { task: string; referenceNotes: string[]; camera?: string; space?: string; furniture?: string; requirements: string; photography: string }) {
    const space = parts.space && [...new Set(parts.space.split("\n").map((line) => line.trim()).filter(Boolean))].join("\n");
    return [parts.task, parts.requirements,
        ["机位与结构", parts.camera, space && "空间结构\n" + space,
            parts.referenceNotes.length && "参考图\n" + parts.referenceNotes.join("\n")].filter(Boolean).join("\n"),
        "家具与款式\n" + (parts.furniture || "保留已有依据的家具和通行空间，只呈现当前机位可见的部分。"),
        parts.photography,
    ].filter(Boolean).join("\n\n");
}

function roomPromptSection(block: string) {
    if (/^生成「[^\n]*」的眼平室内效果图。/.test(block)) return "task";
    if (/^(全屋风格|房间要求)：/.test(block)) return "requirements";
    return /^(机位与结构|家具与款式|墙面、天花、地面|灯光|氛围与输出|参考图|拍摄机位|空间结构|家具布局)\n/.exec(block)?.[1];
}

function generatedRoomPromptSections(text: string) {
    const sections = new Map<string, string[]>();
    let current: string[] | undefined;
    for (const block of text.split("\n\n")) {
        const section = roomPromptSection(block);
        if (section) {
            current = [block];
            sections.set(section, current);
        } else if (block === roomPromptOutput) {
            current = undefined;
        } else {
            current?.push(block);
        }
    }
    return sections;
}

function legacyGeneratedRoomPromptSection(block: string) {
    if (/^拍摄机位\n相机站在第\d+张图的红点，沿红箭头朝图纸[上下左右]{1,2}方水平取景。沿用这个站位、朝向和画幅。$/.test(block)) return "拍摄机位";
    const [heading, ...lines] = block.split("\n");
    if (heading === "参考图" && lines.length === 3
        && /^第1张 · .+ · 局部户型与机位 · 布局与取景。红点是相机站位，红箭头是拍摄方向。用墙线、门窗和家具符号确定布局。$/.test(lines[0])
        && lines[1] === "第2张 · 完整标注户型。蓝线标出目标房间，用全图核对相邻空间及真实开口。"
        && lines[2] === "第3张 · 该房间的鸟瞰局部。沿用可辨认的家具款式、材质和色彩，墙体、开口与家具占地以户型为准。") return heading;
    if (heading === "空间结构" && lines.every((line) => line.includes("沿边为开放口")) && recognizedRoomSpaceForGeneration(lines.join("\n")) !== lines.join("\n")) return heading;
}

function mergeRoomPrompt(edit: { text: string; template: string } | undefined, template: string | undefined) {
    if (!edit) return template ?? "";
    if (!template || !edit.text.trim()) return edit.text;
    if (edit.text === edit.template) return template;
    // Keep the old section boundaries for a partially edited legacy prompt so its
    // untouched image roles can still be refreshed when the designer reorders references.
    if (!edit.template.includes("机位与结构\n") && template.includes("机位与结构\n")) {
        template = template.split("\n\n").flatMap((block) => {
            if (block.startsWith("机位与结构\n")) return block.replace(/^机位与结构\n/, "拍摄机位\n").split(/\n(?=空间结构\n|参考图\n)/);
            if (block.startsWith("墙面、天花、地面\n") || block.startsWith("灯光\n")) return [];
            if (block.startsWith("氛围与输出\n")) return roomPromptOutput;
            return block.replace(/^家具与款式\n/, "家具布局\n");
        }).join("\n\n");
    }
    const prior = generatedRoomPromptSections(edit.template);
    const next = generatedRoomPromptSections(template);
    const blocks = edit.text.split("\n\n");
    let hasUneditedSection = false;
    for (const [section, oldBlocks] of prior) {
        const index = blocks.findIndex((_, start) => oldBlocks.every((block, offset) => blocks[start + offset] === block));
        if (index < 0) {
            if (section !== "家具与款式" && section !== "家具布局") continue;
            const edited = blocks.findIndex((block) => roomPromptSection(block) === section);
            if (edited < 0) continue;
            const old = oldBlocks.join("\n\n");
            const fresh = next.get(section)?.join("\n\n") ?? "";
            // A designer may have appended a note to an otherwise generated inventory.
            if (blocks[edited].startsWith(old + "\n")) {
                blocks[edited] = fresh + blocks[edited].slice(old.length);
            } else {
                const row = /^(F\d+) ([^：\n]+)：(.*)$/;
                const oldLines = new Set(old.split("\n"));
                const oldRows = [...oldLines].map((line) => row.exec(line)).filter((m) => m !== null);
                const currentRows = fresh.split("\n").map((line) => row.exec(line)).filter((m) => m !== null);
                const editedLines = blocks[edited].split("\n");
                const generatedIntro = oldBlocks[0].split("\n")[1];
                if (generatedIntro?.includes("标注户型") && editedLines.includes(generatedIntro) && currentRows.length) {
                    // Refresh the generated layout and retain the designer's individual overrides.
                    const current = fresh.split("\n");
                    const customLines = editedLines.filter((line) => !oldLines.has(line));
                    for (const previous of oldRows) {
                        if (editedLines.includes(previous[0])) continue;
                        const replacement = currentRows.filter((m) => m[2] === previous[2]);
                        const oldCount = oldRows.filter((m) => m[2] === previous[2]).length;
                        const target = replacement.length === 1 && oldCount === 1 ? replacement[0] : replacement.find((m) => m[1] === previous[1]);
                        if (!target) continue;
                        const i = current.indexOf(target[0]);
                        if (i < 0) continue;
                        const j = customLines.findIndex((line) => line.startsWith(previous[1] + " " + previous[2] + "："));
                        if (j >= 0) current[i] = customLines.splice(j, 1)[0].replace(/^F\d+/, target[1]);
                        else current.splice(i, 1);
                    }
                    // Suppress unchanged template lines which the designer explicitly removed.
                    blocks[edited] = [...current.filter((line) => !oldLines.has(line) || editedLines.includes(line)), ...customLines].join("\n");
                    continue;
                }
                blocks[edited] = editedLines.flatMap((line) => {
                    const entry = row.exec(line);
                    if (!entry) return [line];
                    const byName = currentRows.filter((m) => m[2] === entry[2]);
                    const unchanged = oldLines.has(line);
                    if (unchanged && byName.length === 0) return [];
                    const unique = byName.length === 1 && oldRows.filter((m) => m[2] === entry[2]).length === 1 ? byName[0] : undefined;
                    if (!unique) return [line];
                    return [unchanged ? unique[0] : unique[1] + " " + entry[2] + "：" + entry[3]];
                }).join("\n");
            }
            continue;
        }
        hasUneditedSection = true;
        blocks.splice(index, oldBlocks.length, ...(next.get(section) ?? []));
    }
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
        const section = legacyGeneratedRoomPromptSection(blocks[index]);
        if (!section) continue;
        hasUneditedSection = true;
        blocks.splice(index, 1, ...(next.get(section) ?? []));
    }
    if (!hasUneditedSection) return blocks.join("\n\n");

    const order = [...next.keys()];
    for (const [position, section] of order.entries()) {
        if (prior.has(section) || blocks.some((block) => roomPromptSection(block) === section)) continue;
        const laterSections = order.slice(position + 1);
        const before = blocks.findIndex((block) => block === roomPromptOutput || laterSections.includes(roomPromptSection(block) ?? ""));
        blocks.splice(before >= 0 ? before : blocks.length, 0, ...next.get(section)!);
    }
    return blocks.join("\n\n");
}

function roomPromptEdit(room: Room) {
    const mode = room.useBirdseyeOnlyGeneration ? "birdseye" : room.usePlanOnlyGeneration === false ? "furniture" : "plan";
    return room.generationPrompt ?? room.generationPrompts?.[mode];
}

function effectiveRoomPrompt(room: Room, template: string | undefined, addition?: string) {
    return [...new Set([mergeRoomPrompt(roomPromptEdit(room), template), room.assistantGenerationPrompt?.trim(), addition?.trim()].filter(Boolean))].join("\n\n");
}
function roomFurnitureDimensions(item: InteriorFurnitureReference) {
    return furnitureDimensions({ widthM: item.width_m, depthM: item.depth_m, heightM: item.height_m, diameterM: item.diameter_m });
}

function furnitureAppearanceDescription(item: InteriorFurnitureReference) {
    return [item.variant, item.shape, ...(item.color_tags || []), ...(item.material_tags || []), item.visual_description].filter(Boolean).join(" · ");
}

function projectFurnitureReferences(rooms: Room[]) {
    const references = new Map<string, InteriorFurnitureReference>();
    for (const room of rooms) {
        for (const candidate of room.candidates || []) {
            for (const reference of candidate.designVariant?.furniture || []) references.set(reference.assetId, reference);
        }
    }
    for (const room of rooms) {
        for (const reference of room.furnitureReferences || []) references.set(reference.assetId, reference);
    }
    return references;
}

function roomFurnitureMatchKey(inputKey: string, referenceIds: string[], tags: Record<string, string[]>, products: Map<string, InteriorFurnitureReference>, useAiMatching: boolean) {
    return JSON.stringify([inputKey, useAiMatching, referenceIds.map((id) => [id, tags[id] || [], products.get(id)])]);
}

async function readInteriorAssetDataUrl(url: string, signal: AbortSignal) {
    if (url.startsWith("data:")) return url;
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("读取设计参考图片失败，请重新选择素材后重试。");
    const blob = await response.blob();
    return readInteriorBlobDataUrl(blob, signal);
}

function readInteriorBlobDataUrl(blob: Blob, signal: AbortSignal) {
    return new Promise<string>((resolve, reject) => {
        signal.throwIfAborted();
        const reader = new FileReader();
        const abort = () => reader.abort();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("设计参考图片读取失败。"));
        reader.onerror = () => reject(new Error("设计参考图片读取失败。"));
        reader.onabort = () => reject(new DOMException("Aborted", "AbortError"));
        reader.onloadend = () => signal.removeEventListener("abort", abort);
        signal.addEventListener("abort", abort, { once: true });
        reader.readAsDataURL(blob);
    });
}

export default function InteriorWorkflow({ theme, projectId, projectTitle, assets, assetTags, projectNodes, projectConnections, canvasSelection, getAgentContext, onInspectorContainer, loading, imageGeneration, imageModel, furnitureCatalog, imageGatewayReady, imageGatewayCapabilities, imageGatewayStatus, onCheckImageGateway, generationPreferences, importImage, readAssetContent, flushAssetPersistence, getProject, onOpenCad, onOpenCanvas, onGeneratedAsset, onUpload, headerStart, headerEnd, assetPanel, historyPanel, onExportProjectBackup, onImportProjectBackup, children }: Props) {
    const imageComplexity = (model: string, value: string | undefined) => imageGatewayCapabilities.includes("image-complexity")
        ? configuredImageComplexity(model, value) : undefined;
    const workflowScope = useMemo(() => ({ projectId }), [projectId]);
    const workflowScopeRef = useRef<typeof workflowScope | null>(workflowScope);
    workflowScopeRef.current = workflowScope;
    const isCurrentWorkflowProject = () => workflowScopeRef.current === workflowScope;
    const assertCurrentWorkflowProject = (signal?: AbortSignal) => {
        signal?.throwIfAborted();
        if (!isCurrentWorkflowProject()) throw new DOMException("项目已切换，旧操作已取消。", "AbortError");
    };
    const imageAssets = useMemo(() => assets.filter((asset) => asset.kind === "IMAGE"), [assets]);
    const imageAssetsRef = useRef(imageAssets);
    imageAssetsRef.current = imageAssets;
    const pendingAssetsRef = useRef(new Map<string, CanvasProjectAsset>());
    const importedAssistantAttachmentsRef = useRef(new Map<string, CanvasProjectAsset>());
    const furnitureSearchResultsRef = useRef(new Map<string, Map<string, FurnitureCatalogItem>>());
    const furnitureSearchResultsForRequestRef = useRef(new Map<string, Map<string, FurnitureCatalogItem>>());
    const importedFurnitureRef = useRef(new Map<string, CanvasProjectAsset>());
    const [furnitureMatchPreview, setFurnitureMatchPreview] = useState<{ key: string; requirements: string; items: RoomFurnitureMatch[]; error?: string; catalogUnavailable?: boolean }>();
    const [roomGenerationPreview, setRoomGenerationPreview] = useState<RoomGenerationPreview>();
    const attemptedRoomPreparation = useRef<string | undefined>(undefined);
    const [birdseyeFocusEditor, setBirdseyeFocusEditor] = useState<{ projectId: string; roomId: string; assetId: string }>();
    const [storedCad, setStoredCad] = useState<{ projectId: string; drawing?: ProjectCadDrawing }>();
    const projectCadDrawing = storedCad?.projectId === projectId ? storedCad.drawing : undefined;
    const cadFloorPlanCrop = projectCadDrawing?.floorPlanCrop;
    useEffect(() => {
        if (!projectId) return;
        let active = true;
        const refresh = () => {
            void loadProjectCadDrawing(projectId).then((drawing) => {
                if (active) setStoredCad((current) => current?.projectId === projectId && current.drawing?.revision === drawing?.revision
                    ? current : { projectId, drawing });
            }).catch(() => {});
        };
        refresh();
        const unsubscribe = subscribeToProjectCadDrawing(projectId, refresh);
        window.addEventListener("focus", refresh);
        return () => {
            active = false;
            unsubscribe();
            window.removeEventListener("focus", refresh);
        };
    }, [projectId]);
    useEffect(() => {
        for (const [id, asset] of pendingAssetsRef.current) {
            if (asset.projectId !== projectId || imageAssets.some((item) => item.assetId === id)) pendingAssetsRef.current.delete(id);
        }
    }, [imageAssets, projectId]);
    const [stage, setStageState] = useState(0); const [floorPlanId, setFloorPlanId] = useState(""); const [style, setStyle] = useState("");
    const stageRef = useRef(stage);
    const setStage = useCallback((value: number) => { stageRef.current = value; setStageState(value); }, []);
    const [storedRooms, setRoomState] = useState<Room[]>([createDefaultRoom()]);
    const storedRoomsRef = useRef(storedRooms);
    const cadBoundaries = useMemo(() => cadRoomBoundaries(projectCadDrawing, floorPlanId), [projectCadDrawing, floorPlanId]);
    const cadBoundaryRoomIds = useMemo(() => new Set(cadBoundaries.keys()), [cadBoundaries]);
    const cadBoundariesRef = useRef(cadBoundaries);
    cadBoundariesRef.current = cadBoundaries;
    const rooms = useMemo(() => storedRooms.map((room) => roomWithCadBoundary(room, cadBoundaries.get(room.id))), [storedRooms, cadBoundaries]);
    const roomsRef = useRef(rooms);
    roomsRef.current = rooms;
    const knownFurniture = useMemo(() => projectFurnitureReferences(rooms), [rooms]);
    // Tool steps can run before React renders the preceding state update.
    const setRooms = useCallback((update: SetStateAction<Room[]>) => {
        const next = typeof update === "function" ? update(storedRoomsRef.current) : update;
        storedRoomsRef.current = next;
        roomsRef.current = next.map((room) => roomWithCadBoundary(room, cadBoundariesRef.current.get(room.id)));
        setRoomState(next);
    }, []);
    const [roomSuggestions, setRoomSuggestions] = useState<InteriorRoomSuggestion[]>([]);
    const [inventoryRoomId, setInventoryRoomId] = useState<string>();
    const [furniturePlacement, setFurniturePlacement] = useState<FurniturePlacement>();
    const outlineRetry = useRef<{ key: string; detected: InteriorRoomSuggestion[]; cache: RoomOutlineReviewCache } | undefined>(undefined);
    const [wholeHomeLayoutScan, setWholeHomeLayoutScan] = useState<WholeHomeLayoutScan>();
    const [wholeHomeLayoutNotice, setWholeHomeLayoutNotice] = useState("");
    const [appliedCadRoomScanId, setAppliedCadRoomScanId] = useState<string>();
    const [cadPlanWorkspaces, setCadPlanWorkspaces] = useState<CadPlanWorkspace[]>([]);
    const [birdseyeAssetId, setBirdseyeAssetId] = useState<string>();
    const [birdseyeCandidates, setBirdseyeCandidateState] = useState<InteriorCandidate[]>([]);
    const birdseyeCandidatesRef = useRef(birdseyeCandidates);
    const setBirdseyeCandidates = (update: SetStateAction<InteriorCandidate[]>) => {
        const next = typeof update === "function" ? update(birdseyeCandidatesRef.current) : update;
        birdseyeCandidatesRef.current = next;
        setBirdseyeCandidateState(next);
    };
    const [wholeHomeAssetId, setWholeHomeAssetId] = useState<string>();
    const [wholeHomeCandidates, setWholeHomeCandidateState] = useState<InteriorCandidate[]>([]);
    const wholeHomeCandidatesRef = useRef(wholeHomeCandidates);
    const setWholeHomeCandidates = (update: SetStateAction<InteriorCandidate[]>) => {
        const next = typeof update === "function" ? update(wholeHomeCandidatesRef.current) : update;
        wholeHomeCandidatesRef.current = next;
        setWholeHomeCandidateState(next);
    };
    const [cadPlan, setCadPlan] = useState<DxfFloorPlan>();
    const [cadReference, setCadReference] = useState<InteriorWorkflowState["cadReference"]>();
    const [floorPlanLayouts, setFloorPlanLayouts] = useState<FloorPlanLayout[]>([]);
    const [planEditor, setPlanEditor] = useState<{ roomId?: string }>();
    const [readyProjectId, setReadyProjectId] = useState<string>();
    const [locationEditor, setLocationEditor] = useState<{ roomId: string; mode?: RoomLocationMode }>();
    const locatingRoomId = locationEditor?.roomId;
    const openLocationEditor = useCallback((roomId: string, mode?: RoomLocationMode) => setLocationEditor({ roomId, mode }), []);
    const [pendingRefinement, setPendingRefinement] = useState<InteriorWorkflowState["pendingRefinement"]>();
    const [refinementTarget, setRefinementTarget] = useState<InteriorRefinementTarget>();
    const [savingRefinement, setSavingRefinement] = useState(false);
    const [snapshots, setSnapshots] = useState<InteriorSchemeSnapshot[]>([]);
    const [workingCopyName, setWorkingCopyName] = useState<string>();
    const [sourceSnapshotId, setSourceSnapshotId] = useState<string>();
    const [imageSettings, setImageSettings] = useState<InteriorImageGenerationSettings>({ model: imageModel, quality: "auto", size: "1:1", count: "1", background: "" });
    const [referenceAssetIds, setReferenceAssetIds] = useState<string[]>([]);
    const [assistantMaterials, setAssistantMaterials] = useState<InteriorAssistantAttachment[]>([]);
    const assistantMaterialsScopeRef = useRef<{ projectId: string } | null>(null);
    const assistantMaterialsProjectRef = useRef(projectId);
    assistantMaterialsProjectRef.current = projectId;
    const [documentDraft, setDocumentState] = useState<InteriorDesignDocument>();
    const documentDraftRef = useRef(documentDraft);
    const setDocumentDraft = useCallback((document: InteriorDesignDocument | undefined) => {
        documentDraftRef.current = document;
        setDocumentState(document);
    }, []);
    const documentDirtyRef = useRef(false);
    const documentSaveRetryRef = useRef<InteriorDesignDocument | undefined>(undefined);
    const [saveFailed, setSaveFailed] = useState(false);
    const candidateAdoptionSave = useRef<{ projectId: string } | undefined>(undefined);
    const [working, setBusy] = useState(false);
    const [{ message: error, kind: errorKind, resultUrl }, setWorkflowError] = useState<{
        message: string; kind?: "roomDetection" | "roomLayout" | "furnitureMatching" | "roomInput" | "roomGateway" | "roomSave" | "wholeHomeSave";
        resultUrl?: string; recovery?: PendingInteriorResult;
    }>({ message: "" });
    const [pendingDownloads, setPendingDownloads] = useState<PendingInteriorResult[]>([]);
    const unwrittenResultIds = useRef(new Set<string>());
    const currentDownloads = pendingDownloads.filter((item) => item.floorPlanId === floorPlanId);
    const roomDetection = errorKind === "roomDetection";
    const furnitureMatching = errorKind === "furnitureMatching";
    const roomLayoutError = errorKind === "roomLayout";
    const setError = useCallback((message: string, kind?: typeof errorKind, resultUrl?: string, recovery?: PendingInteriorResult) => {
        setWorkflowError({ message, kind, resultUrl, recovery });
        if (recovery) setPendingDownloads((items) => [...items.filter(({ id }) => id !== recovery.id), recovery]);
    }, []);
    const controllerRef = useRef<AbortController | null>(null);
    const [workingDetail, setWorkingDetail] = useState("");
    const busy = working || savingRefinement;
    const [leftTab, setLeftTab] = useState<"project" | "assets">("project");
    const [inspector, setInspector] = useState<"project" | "object" | "assistant">("project");
    const [activeRoomId, setActiveRoomIdState] = useState<string>();
    const activeRoomIdRef = useRef(activeRoomId);
    const setActiveRoomId = useCallback((value: string | undefined) => { activeRoomIdRef.current = value; setActiveRoomIdState(value); }, []);
    const [documentOpen, setDocumentOpen] = useState(false);
    const [cadOpen, setCadOpen] = useState(false);
    const [candidatesOpen, setCandidatesOpen] = useState(false);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [refinementSelection, setRefinementSelection] = useState<{ sourceId?: string; resultId?: string }>();
    const handledSelectionRef = useRef("");
    const [rightPanelRequest, setRightPanelRequest] = useState(0);
    const backupInputRef = useRef<HTMLInputElement>(null);
    const floorPlan = imageAssets.find((asset) => asset.assetId === floorPlanId);
    const floorPlanAnnotations = useMemo(() => getFloorPlanAnnotations(rooms, floorPlanId), [rooms, floorPlanId]);
    const selectedCadReference = cadReference?.assetId === floorPlanId ? cadReference : undefined;
    const floorPlanNote = [
        selectedCadReference ? `输入户型图是设计师采用的 DXF 线稿，来源图层：${selectedCadReference.layer || "全部图层"}。线稿只包含可解析图元，缺失结构请保持未知。` : "",
        projectCadDrawing?.registration?.source === "cad-crop" && projectCadDrawing.registration.floorPlanId === floorPlanId
            ? "输入户型图来自设计师在 CAD 模型空间圈选的二维线稿，缺失结构请保持未知。" : "",
        "请自动判断这张户型图是否包含家具布置符号。若有，家具顶视符号表示家具类别、可见数量、所在房间及相对位置/朝向，不是墙体、门窗或房间边界；若没有，不要假设家具已确定。图纸尺寸仅供大致比例参考，不是精确家具坐标。",
    ].filter(Boolean).join(" ");
    const findAsset = (id: string) => imageAssetsRef.current.find((asset) => asset.assetId === id) || pendingAssetsRef.current.get(id);
    const getAvailableIds = () => new Set([...imageAssetsRef.current.map((asset) => asset.assetId), ...pendingAssetsRef.current.keys()]);
    const availableIds = getAvailableIds();
    const currentPlanLayout = floorPlanLayouts.find((layout) => layout.floorPlanId === floorPlanId);
    const getPlanEntities = (room: Room, layout = currentPlanLayout) => floorPlan?.kind === "IMAGE" && isRoomLocationValid(room.location, floorPlanId)
        ? planRoomEntities(layout, room.location.points, floorPlan.width, floorPlan.height) : [];
    const getPlanRevision = (room: Room, layout = currentPlanLayout) => room.useFloorPlanLayout ? layout?.revision : undefined;
    const birdKey = wholeHomeBirdseyeKey(floorPlanId, style, referenceAssetIds, currentPlanLayout, rooms, projectCadDrawing);
    const adoptedBird = currentCandidate(birdseyeCandidates, birdseyeAssetId, birdKey, availableIds);
    const roomBirdseyeId = adoptedBird?.assetId;
    const hasBirdseyeDirection = Boolean(style.trim() || referenceAssetIds.some((id) => id !== floorPlanId));
    useEffect(() => {
        if (readyProjectId !== projectId || !adoptedBird || adoptedBird.roomLayouts) return;
        // Legacy candidates start tracking changes from their first available room inventory.
        const baseline = birdseyeRoomLayouts(rooms, floorPlanId);
        setBirdseyeCandidates((items) => items.map((item) => item.assetId === adoptedBird.assetId
            && !item.roomLayouts ? { ...item, roomLayouts: baseline } : item));
    }, [adoptedBird, floorPlanId, projectId, readyProjectId, rooms]);
    const changedBirdRooms = useMemo(() => adoptedBird?.roomLayouts
        ? changedBirdseyeRooms(adoptedBird.roomLayouts, birdseyeRoomLayouts(rooms, floorPlanId)) : [], [adoptedBird, rooms, floorPlanId]);
    const currentBirdCandidate = [...birdseyeCandidates].reverse().find((candidate) => currentCandidate([candidate], candidate.assetId, birdKey, availableIds));
    const roomKey = (room: Room, refs = referenceAssetIds, layout = currentPlanLayout,
        cadRevision: string | null | undefined = roomCadRevision(projectCadDrawing, room, floorPlanId), overviewId?: string) => {
        const revision = getPlanRevision(room, layout);
        return JSON.stringify([roomInputKey(floorPlanId, style, overviewId, room), refs,
            ...(room.useFloorPlanLayout ? [revision ?? null] : []), ...(cadRevision ? [{ cadRevision }] : [])]);
    };
    const roomKeyWithBirdseye = (room: Room, overviewId: string | undefined) => roomKey(room, referenceAssetIds, currentPlanLayout,
        roomCadRevision(projectCadDrawing, room, floorPlanId), overviewId);
    const roomCandidateKeys = (room: Room) => roomBirdseyeId
        ? [roomKey(room), roomKeyWithBirdseye(room, roomBirdseyeId), roomBirdseyeOnlyInputKey(floorPlanId, style, roomBirdseyeId, room)] : roomKey(room);
    const roomReady = (room: Room) => Boolean(room.name.trim() && room.type.trim() && isRoomLocationValid(room.location, floorPlanId));
    const adoptedRoom = (room: Room) => roomReady(room) ? currentCandidate(room.candidates, room.resultAssetId, roomCandidateKeys(room), getAvailableIds()) : undefined;
    const roomStatus = (room: Room) => adoptedRoom(room) ? "已采用" : !room.name.trim() || !room.type.trim() ? "待填写" : !isRoomLocationValid(room.location, floorPlanId) ? "待设置位置" : room.candidates?.some((candidate) => currentCandidate([candidate], candidate.assetId, roomCandidateKeys(room), getAvailableIds())) ? "候选待采用" : "可开始生图";
    const adoptedRooms = rooms.map((room) => ({ room, candidate: adoptedRoom(room) }));
    const wholeHomeKeyForRooms = (items: Room[]) => JSON.stringify([wholeHomeInputKey(floorPlanId, style, undefined, items.map((room) => adoptedRoom(room)?.assetId || "")), referenceAssetIds]);
    const wholeHomeKey = wholeHomeKeyForRooms(rooms);
    const adoptedWholeHome = currentCandidate(wholeHomeCandidates, wholeHomeAssetId, wholeHomeKey, availableIds);
    const canGenerateWholeHome = Boolean(floorPlan && rooms.length && adoptedRooms.every(({ candidate }) => candidate));
    const missingDeliverables = [...(!floorPlan ? ["户型图"] : []), ...(!adoptedWholeHome ? ["全屋鸟瞰汇总"] : []), ...adoptedRooms.filter(({ candidate }) => !candidate).map(({ room }) => room.name || "未命名房间"), ...(!rooms.length ? ["房间清单"] : [])];
    const documentTitle = `${projectTitle}${workingCopyName ? ` · ${workingCopyName}` : ""}-${missingDeliverables.length ? "设计草案" : "设计文档"}`;
    const workingState = useMemo<InteriorWorkingState>(() => ({ stage, activeRoomId, floorPlanId, style, rooms: storedRooms, wholeHomeLayoutScan, birdseyeAssetId, birdseyeCandidates, wholeHomeAssetId, wholeHomeCandidates, cadPlan, cadReference, workingCopyName, sourceSnapshotId, imageSettings, referenceAssetIds, floorPlanLayouts }), [stage, activeRoomId, floorPlanId, style, storedRooms, wholeHomeLayoutScan, birdseyeAssetId, birdseyeCandidates, wholeHomeAssetId, wholeHomeCandidates, cadPlan, cadReference, workingCopyName, sourceSnapshotId, imageSettings, referenceAssetIds, floorPlanLayouts]);
    const imageConfig = useMemo<CanvasGenerationConfig>(() => ({ ...defaultCanvasGenerationPreferences, ...imageSettings, model: imageSettings.model || imageModel, imageModel: imageSettings.model || imageModel }), [imageModel, imageSettings]);
    const perspectiveFrame = parsePixelSize(imageConfig.size) || parseAspectRatio(imageConfig.size) || { width: 1, height: 1 };
    const interiorGenerationPreferences = useMemo<CanvasGenerationPreferences>(() => ({ ...generationPreferences, models: { ...generationPreferences.models, image: generationPreferences.models.image.some((item) => item.value === imageModel) ? generationPreferences.models.image : [...generationPreferences.models.image, { value: imageModel, label: imageModel }] } }), [generationPreferences, imageModel]);
    const imageCount = Math.max(1, Math.min(15, Math.floor(Number(imageSettings.count) || 1)));
    const workflowState = useMemo<InteriorWorkflowState>(() => ({ ...workingState, snapshots, pendingRefinement, document: documentDraft, assistantMaterials, appliedCadRoomScanId, cadPlanWorkspaces }), [workingState, snapshots, pendingRefinement, documentDraft, assistantMaterials, appliedCadRoomScanId, cadPlanWorkspaces]);
    const workflowStateRef = useRef(workflowState);
    workflowStateRef.current = workflowState;
    const roomsForCadDrawing = (drawing: ProjectCadDrawing | undefined, planId: string) => {
        if (drawing?.revision === projectCadDrawing?.revision && planId === floorPlanId) return roomsRef.current;
        const boundaries = cadRoomBoundaries(drawing, planId);
        return storedRoomsRef.current.map((room) => roomWithCadBoundary(room, boundaries.get(room.id)));
    };
    const latestBirdseye = (drawing: ProjectCadDrawing | undefined) => {
        const current = workflowStateRef.current;
        const layout = current.floorPlanLayouts?.find(({ floorPlanId }) => floorPlanId === current.floorPlanId);
        const currentRooms = roomsForCadDrawing(drawing, current.floorPlanId);
        const inputKey = wholeHomeBirdseyeKey(current.floorPlanId, current.style, current.referenceAssetIds ?? [], layout, currentRooms, drawing);
        return { inputKey, adoptedId: currentCandidate(birdseyeCandidatesRef.current, current.birdseyeAssetId, inputKey, getAvailableIds())?.assetId };
    };
    const manualRoomConditions = (room: Room, drawing: ProjectCadDrawing | undefined) => {
        const current = workflowStateRef.current;
        const allRooms = roomsForCadDrawing(drawing, current.floorPlanId);
        const layout = current.floorPlanLayouts?.find(({ floorPlanId }) => floorPlanId === current.floorPlanId);
        const adoptedId = latestBirdseye(drawing).adoptedId;
        const cadRevision = roomCadRevision(drawing, room, current.floorPlanId);
        const hasGeometry = Boolean(getPlanRevision(room, layout) || cadRevision && drawing?.roomLinks?.some(({ roomId, role }) => roomId === room.id && role === "wall"));
        const selection = selectedRoomReferences(room, adoptedId, hasGeometry, current.floorPlanId);
        const overviewId = selection.kinds.includes("birdseye") ? adoptedId : undefined;
        const assetIds = selection.assetIds.filter((id) => id !== current.floorPlanId && id !== adoptedId);
        const inputKey = roomKey(room, current.referenceAssetIds ?? [], layout, cadRevision ?? null, overviewId);
        const key = JSON.stringify([roomInputPreparationVersion, current.floorPlanId, inputKey, selection.kinds, assetIds, room.cameraReferenceAssetId, current.style, current.imageSettings?.size,
            selection.kinds.includes("local-plan") && assetIds.length > 0 && Boolean(room.useAiFurnitureMatching),
            selection.kinds.includes("perspective") && [room.layoutAnalysis?.perspectiveVersion, room.layoutAnalysis?.perspective?.boundaries,
                room.layoutAnalysis?.perspective?.panelFaces,
                room.layoutAnalysis?.openingEdits, room.furnitureNeedsReview, room.generationReferenceKinds !== undefined || room.usePerspectiveDraft === true],
            getFloorPlanAnnotations(allRooms, current.floorPlanId)]);
        return { kinds: selection.kinds, assetIds, overviewId, inputKey, key };
    };
    const selectedImageId = canvasSelection.projectId === projectId && canvasSelection.nodeIds.length === 1 && canvasSelection.imageAssetIds.length === 1 ? canvasSelection.imageAssetIds[0] : undefined;
    const selectedImage = imageAssets.find((asset) => asset.assetId === selectedImageId);
    const assistantCurrentRoom = stage === 4 ? rooms.find((room) => room.id === activeRoomId) || rooms[0] : undefined;
    const previewCamera = assistantCurrentRoom ? getRoomCamera(assistantCurrentRoom, floorPlanId) : undefined;
    const getPreviewCamera = useCallback((roomId: string) => {
        const room = roomsRef.current.find(({ id }) => id === roomId);
        return room ? getRoomCamera(room, floorPlanId) : undefined;
    }, [floorPlanId]);
    const getAssistantAssetRoles = (contextStage = stageRef.current, contextRooms = roomsRef.current, selectedIds: Iterable<string> = canvasSelection.projectId === projectId ? canvasSelection.imageAssetIds : []) => {
        const roles = new Map<string, Set<string>>();
        const add = (assetId: string | undefined, role: string) => {
            if (!assetId) return;
            const values = roles.get(assetId) || new Set<string>();
            values.add(role);
            roles.set(assetId, values);
        };
        const activeRoom = contextStage === 4 ? contextRooms.find((room) => room.id === activeRoomIdRef.current) || contextRooms[0] : undefined;
        const currentAdoptedBird = currentCandidate(birdseyeCandidatesRef.current, birdseyeAssetId, birdKey, getAvailableIds());
        const currentAdoptedWholeHome = currentCandidate(wholeHomeCandidatesRef.current, wholeHomeAssetId, wholeHomeKeyForRooms(contextRooms), getAvailableIds());
        add(floorPlanId, "户型图（AI 判断家具布置符号）");
        referenceAssetIds.forEach((id) => add(id, "全屋设计参考"));
        if (contextStage === 0) Object.entries(assetTags).forEach(([id, tags]) => { if (tags.length) add(id, "已标记素材"); });
        if (contextStage === 3) {
            add(currentAdoptedBird?.assetId, "已采用的 全屋鸟瞰");
            birdseyeCandidatesRef.current.forEach((candidate) => add(candidate.assetId, "全屋鸟瞰候选"));
        }
        if (activeRoom) {
            add(adoptedRoom(activeRoom)?.assetId, `${activeRoom.name}已采用效果图`);
            (activeRoom.candidates || []).forEach((candidate) => add(candidate.assetId, `${activeRoom.name}候选`));
            activeRoom.referenceAssetIds.forEach((id) => add(id, `${activeRoom.name}家具参考`));
        }
        if (contextStage === 5) {
            add(currentAdoptedBird?.assetId, "已采用的 全屋鸟瞰");
            contextRooms.forEach((room) => add(adoptedRoom(room)?.assetId, `${room.name}已采用效果图`));
            add(currentAdoptedWholeHome?.assetId, "已采用全屋鸟瞰汇总");
            wholeHomeCandidatesRef.current.forEach((candidate) => add(candidate.assetId, "全屋汇总候选"));
        }
        for (const id of selectedIds) add(id, "当前选区");
        const snapshot = getAgentContext()?.snapshot;
        const selectedNodes = snapshot?.nodes.filter((node) => snapshot.selectedNodeIds.includes(node.id)) || [];
        selectedNodes.forEach((node) => [node.metadata?.assetId, ...(node.metadata?.images || []).filter((image: { status: string }) => image.status === "success").map((image: { assetId?: string }) => image.assetId)].forEach((id) => add(id, "当前选区节点")));
        return roles;
    };
    const assistantAssetRoles = getAssistantAssetRoles(stage, rooms);
    const getAssistantVisualAssets = (contextStage: number, items: CanvasProjectAsset[], rolesByAsset: Map<string, Set<string>>) => items.filter((asset) => {
        const roles = rolesByAsset.get(asset.assetId);
        return roles && (contextStage !== 0 || asset.assetId === floorPlanId || roles.size > 1 || !roles.has("已标记素材"));
    });
    const assistantVisualAssets = getAssistantVisualAssets(stage, imageAssets, assistantAssetRoles);
    const selectionContext = useMemo(() => selectedImageId ? resolveInteriorSelection(selectedImageId, { floorPlanId, birdseyeCandidates, wholeHomeCandidates, rooms }, projectNodes, projectConnections) : undefined, [selectedImageId, floorPlanId, birdseyeCandidates, wholeHomeCandidates, rooms, projectNodes, projectConnections]);
    useEffect(() => {
        if (readyProjectId !== projectId || canvasSelection.projectId !== projectId) return;
        const identity = JSON.stringify([canvasSelection, selectionContext?.kind, selectionContext?.kind === "design" ? selectionContext.owners.map(({ target, candidate }) => [target, candidate.assetId]) : null]);
        if (handledSelectionRef.current === identity) return;
        handledSelectionRef.current = identity;
        if (canvasSelection.source === "command") return;
        if (!canvasSelection.nodeIds.length) {
            setInspector("project");
            return;
        }
        setInspector("object");
        setRightPanelRequest((request) => request + 1);
        if (selectionContext?.kind === "floor-plan") { setStage(0); setActiveRoomId(undefined); }
        if (selectionContext?.kind === "design" && selectionContext.owners.length === 1) {
            const { target } = selectionContext.owners[0];
            setStage(target.kind === "birdseye" ? 3 : target.kind === "whole-home" ? 5 : 4);
            setActiveRoomId(target.kind === "room" ? target.roomId : undefined);
        }
    }, [canvasSelection, projectId, readyProjectId, selectionContext]);
    const locatingRoom = rooms.find((room) => room.id === locatingRoomId);
    const locatingCadBoundary = locatingRoom && cadBoundaries.get(locatingRoom.id);
    const refinementRoom = refinementTarget?.kind === "room" ? rooms.find((room) => room.id === refinementTarget.roomId) : undefined;
    const refinementCandidates = refinementTarget?.kind === "birdseye" ? birdseyeCandidates : refinementTarget?.kind === "whole-home" ? wholeHomeCandidates : refinementRoom?.candidates || [];
    const refinementKey = refinementTarget?.kind === "birdseye" ? birdKey : refinementTarget?.kind === "whole-home" ? wholeHomeKey : refinementRoom ? roomCandidateKeys(refinementRoom) : "";
    const excludedRefinements = new Set([floorPlanId, ...birdseyeCandidates.map((candidate) => candidate.assetId), ...wholeHomeCandidates.map((candidate) => candidate.assetId), ...rooms.flatMap((room) => (room.candidates || []).map((candidate) => candidate.assetId))]);
    const getCadLocation = (room: Room) => {
        if (!floorPlan || !cadPlan || selectedCadReference?.planId !== cadPlan.id || room.cadSource?.planId !== cadPlan.id) return;
        const outline = cadPlan.outlines.find((item) => item.id === room.cadSource?.candidateId && (!selectedCadReference.layer || item.layer === selectedCadReference.layer));
        if (!outline) return;
        const location = locateCadRoom(cadPlan, outline, floorPlan.assetId, floorPlan.width, floorPlan.height);
        return isRoomLocationValid(location, floorPlan.assetId) ? location : undefined;
    };
    useEffect(() => {
        let active = true;
        workflowScopeRef.current = workflowScope;
        const materialScope = { projectId };
        assistantMaterialsScopeRef.current = materialScope;
        importedAssistantAttachmentsRef.current.clear();
        furnitureSearchResultsRef.current.clear();
        furnitureSearchResultsForRequestRef.current.clear();
        importedFurnitureRef.current.clear();
        setFurnitureMatchPreview(undefined);
        setRoomGenerationPreview(undefined);
        setReadyProjectId(undefined);
        controllerRef.current?.abort();
        controllerRef.current = null;
        setBusy(false);
        setWorkingDetail("");
        setError("");
        setPendingDownloads([]);
        unwrittenResultIds.current.clear();
        setStage(0);
        setFloorPlanId("");
        setStyle("");
        setRooms([createDefaultRoom()]);
        setRoomSuggestions([]);
        setWholeHomeLayoutScan(undefined);
        setInventoryRoomId(undefined);
        outlineRetry.current = undefined;
        setWholeHomeLayoutNotice("");
        setAppliedCadRoomScanId(undefined);
        setCadPlanWorkspaces([]);
        setBirdseyeAssetId(undefined);
        setBirdseyeCandidates([]);
        setWholeHomeAssetId(undefined);
        setWholeHomeCandidates([]);
        setCadPlan(undefined);
        setCadReference(undefined);
        setFloorPlanLayouts([]);
        setPlanEditor(undefined);
        setLocationEditor(undefined);
        setPendingRefinement(undefined);
        setRefinementTarget(undefined);
        setSavingRefinement(false);
        setSnapshots([]);
        setWorkingCopyName(undefined);
        setSourceSnapshotId(undefined);
        setImageSettings({ model: imageModel, quality: "auto", size: "1:1", count: "1", background: "" });
        setReferenceAssetIds([]);
        setAssistantMaterials([]);
        setDocumentDraft(undefined);
        documentDirtyRef.current = false;
        documentSaveRetryRef.current = undefined;
        setSaveFailed(false);
        setActiveRoomId(undefined);
        setDocumentOpen(false);
        setCadOpen(false);
        setCandidatesOpen(false);
        setHistoryOpen(false);
        setRefinementSelection(undefined);
        handledSelectionRef.current = "";
        setInspector("project");
        if (!projectId) return;
        void loadPendingInteriorResults(projectId).then((saved) => {
            if (!active) return;
            setPendingDownloads((items) => [...saved.filter(({ id }) => !items.some((item) => item.id === id)), ...items]);
        }).catch(() => {
            if (active) setError("待保存的成图记录读取失败，请重新打开项目。");
        });
        void loadInteriorWorkflow(projectId).then((saved) => {
            if (!active) return;
            if (saved) {
                setStage(saved.stage === 3 ? 0 : saved.stage);
                setActiveRoomId(saved.activeRoomId);
                setFloorPlanId(saved.floorPlanId || "");
                setStyle(saved.style || "");
                setRooms(saved.rooms || []);
                setWholeHomeLayoutScan(saved.wholeHomeLayoutScan);
                setAppliedCadRoomScanId(saved.appliedCadRoomScanId);
                setCadPlanWorkspaces(saved.cadPlanWorkspaces ?? []);
                setBirdseyeAssetId(saved.birdseyeAssetId);
                setBirdseyeCandidates(saved.birdseyeCandidates || []);
                setWholeHomeAssetId(saved.wholeHomeAssetId);
                setWholeHomeCandidates(saved.wholeHomeCandidates || []);
                setCadPlan(saved.cadPlan);
                setCadReference(saved.cadReference);
                setFloorPlanLayouts(saved.floorPlanLayouts || []);
                setPendingRefinement(saved.pendingRefinement);
                setSnapshots(saved.snapshots || []);
                setWorkingCopyName(saved.workingCopyName);
                setSourceSnapshotId(saved.sourceSnapshotId);
                setImageSettings({ model: imageModel, quality: "auto", size: "1:1", count: "1", background: "", ...saved.imageSettings });
                setReferenceAssetIds(saved.referenceAssetIds || []);
                setAssistantMaterials((saved.assistantMaterials || []).filter((item) => item.status === "ready"));
                setDocumentDraft(saved.document ? attachInteriorDocumentWorkflowRefs(saved.document, saved) : undefined);
                documentDirtyRef.current = Boolean(saved.document);
            }
            setReadyProjectId(projectId);
        }).catch(() => {
            if (active) setError("本地工作流读取失败，请重新打开；为保护已有记录，本次不自动保存。");
        });
        return () => {
            active = false;
            if (workflowScopeRef.current === workflowScope) workflowScopeRef.current = null;
            if (assistantMaterialsScopeRef.current === materialScope) assistantMaterialsScopeRef.current = null;
        };
    }, [projectId, imageModel]);
    useEffect(() => () => controllerRef.current?.abort(), [projectId]);
    useEffect(() => {
        const scan = projectCadDrawing?.roomScan;
        if (readyProjectId !== projectId || !scan || scan.id === appliedCadRoomScanId || projectCadDrawing?.registration?.floorPlanId !== floorPlanId) return;
        setRooms((current) => roomsFromCadScan(current, floorPlanId, scan));
        setAppliedCadRoomScanId(scan.id);
    }, [projectId, readyProjectId, projectCadDrawing, floorPlanId, appliedCadRoomScanId, setRooms]);
    useEffect(() => {
        if (readyProjectId !== projectId || candidateAdoptionSave.current?.projectId === projectId) return;
        let active = true;
        void saveInteriorWorkflow(projectId, workflowState).then(() => {
            if (active) setSaveFailed(false);
        }).catch(() => {
            if (active) setSaveFailed(true);
        });
        return () => { active = false; };
    }, [projectId, readyProjectId, workflowState]);
    const goRefine = async (target: InteriorRefinementTarget, source: InteriorCandidate) => {
        const targetRoom = target.kind === "room" ? rooms.find((room) => room.id === target.roomId) : undefined;
        if (target.kind === "room" && (!targetRoom || !roomReady(targetRoom))) return;
        const key = target.kind === "birdseye" ? birdKey : target.kind === "whole-home" ? wholeHomeKey : targetRoom ? roomCandidateKeys(targetRoom) : "";
        if (busy || controllerRef.current || !currentCandidate([source], source.assetId, key, availableIds)) return;
        setRefinementSelection(undefined);
        const pending = { target, sourceAssetId: source.assetId };
        const controller = new AbortController();
        controllerRef.current = controller;
        setSavingRefinement(true); setError("");
        try {
            await saveInteriorWorkflow(projectId, { ...workflowState, pendingRefinement: pending });
            controller.signal.throwIfAborted();
            setPendingRefinement(pending);
            setCandidatesOpen(false);
            const asset = findAsset(source.assetId);
            if (asset) onOpenCanvas(asset);
        } catch (cause) {
            if (!controller.signal.aborted) { setSaveFailed(true); setError("精修进度保存失败，请检查浏览器存储空间后重试。"); }
        } finally {
            if (controllerRef.current === controller) { controllerRef.current = null; setSavingRefinement(false); }
        }
    };
    const addRefinement = (sourceId: string, resultId: string, note: string, manualConfirmed: boolean) => {
        if (!refinementTarget || busy || savingRefinement) return;
        const target = refinementTarget;
        if (target.kind === "room" && (!refinementRoom || !roomReady(refinementRoom))) { setError("请先补充房间名称、类型和户型位置，再归入精修结果。"); return; }
        const source = refinementCandidates.find((candidate) => candidate.assetId === sourceId);
        const result = findAsset(resultId);
        if (!source || !result || result.projectId !== projectId || excludedRefinements.has(resultId)) { setError("候选或精修结果已不可用，请重新选择。"); return; }
        try {
            const snapshot = getProject(projectId);
            const nodes = snapshot?.nodes || projectNodes;
            const linked = refinementAssetIds(sourceId, nodes, snapshot?.connections || projectConnections).has(resultId);
            if (!linked && !manualConfirmed) throw new Error("未找到来源关系，请确认这张图片是所选方案的精修结果。");
            const node = nodes.find((item) => item.metadata?.assetId === resultId || item.metadata?.images?.some((image: { assetId?: string; status: string }) => image.assetId === resultId && image.status === "success"));
            const candidate = createRefinementCandidate(source, resultId, refinementKey, refinementCandidates, availableIds, { sourceAssetId: sourceId, nodeId: node?.id, relation: linked ? "recorded" : "manual", note }, node?.metadata?.model || "", { editMetadata: node?.metadata });
            if (target.kind === "birdseye") setBirdseyeCandidates((items) => [...items, candidate]);
            else if (target.kind === "whole-home") setWholeHomeCandidates((items) => [...items, candidate]);
            else setRooms((items) => items.map((room) => room.id === target.roomId ? { ...room, candidates: [...(room.candidates || []), candidate] } : room));
            setPendingRefinement(undefined);
            setRefinementSelection(undefined);
            setRefinementTarget(undefined);
            setError("");
        } catch (cause) { setError(cause instanceof Error ? cause.message : "精修结果加入失败，请重试。"); }
    };
    const saveCandidateAdoption = async (target: InteriorRefinementTarget, assetId?: string) => {
        if (busy || controllerRef.current) return;
        const current = workflowStateRef.current;
        const updateRooms = (items: Room[]) => items.map((room) => target.kind === "room" && room.id === target.roomId
            ? { ...room, resultAssetId: assetId } : room);
        const updates = target.kind === "birdseye" ? { birdseyeAssetId: assetId }
            : target.kind === "whole-home" ? { wholeHomeAssetId: assetId } : { rooms: updateRooms(current.rooms) };
        const save = { projectId };
        candidateAdoptionSave.current = save;
        try {
            if (!await persistWorkflow({ ...current, ...updates })) return;
            if (target.kind === "birdseye") setBirdseyeAssetId(assetId);
            else if (target.kind === "whole-home") setWholeHomeAssetId(assetId);
            else setRooms(updateRooms);
        } finally {
            if (candidateAdoptionSave.current === save) candidateAdoptionSave.current = undefined;
        }
    };
    const adoptBird = (candidate: InteriorCandidate) => {
        if (busy || !currentCandidate([candidate], candidate.assetId, birdKey, availableIds)) return;
        void saveCandidateAdoption({ kind: "birdseye" }, candidate.assetId);
    };
    const adoptWholeHome = (candidate: InteriorCandidate) => {
        if (busy || !canGenerateWholeHome || !currentCandidate([candidate], candidate.assetId, wholeHomeKey, availableIds)) return;
        void saveCandidateAdoption({ kind: "whole-home" }, candidate.assetId);
    };
    const adoptRoom = (room: Room, candidate: InteriorCandidate) => {
        if (busy || !roomReady(room) || !currentCandidate([candidate], candidate.assetId, roomCandidateKeys(room), availableIds)) return;
        void saveCandidateAdoption({ kind: "room", roomId: room.id }, candidate.assetId);
    };
    const workflowWithFloorPlan = (current: InteriorWorkflowState, assetId: string, drawing = projectCadDrawing): InteriorWorkflowState => {
        const variants = projectCadPlanVariants(drawing);
        const saved = current.cadPlanWorkspaces ?? [];
        const previousIsCad = variants.some(({ registration }) => registration?.floorPlanId === current.floorPlanId);
        const nextIsCad = variants.some(({ registration }) => registration?.floorPlanId === assetId);
        const target = saved.find(({ floorPlanId }) => floorPlanId === assetId);
        const workspaces = saved.filter(({ floorPlanId }) => floorPlanId !== current.floorPlanId && floorPlanId !== assetId);
        if (previousIsCad) workspaces.push({
            floorPlanId: current.floorPlanId, rooms: current.rooms, activeRoomId: current.activeRoomId,
            wholeHomeLayoutScan: current.wholeHomeLayoutScan,
            birdseyeAssetId: current.birdseyeAssetId, wholeHomeAssetId: current.wholeHomeAssetId,
            appliedCadRoomScanId: current.appliedCadRoomScanId,
        });
        const rooms = target?.rooms ?? (previousIsCad && nextIsCad ? [] : current.rooms.map((room) => ({
            ...room, resultAssetId: undefined, location: undefined, camera: undefined, furniturePlan: undefined,
            furniturePlanSource: undefined, furnitureOmissions: undefined, furnitureNeedsReview: undefined, layoutAnalysis: undefined, cameraReferenceAssetId: undefined,
        })));
        return {
            ...current, floorPlanId: assetId, rooms, cadPlanWorkspaces: workspaces,
            wholeHomeLayoutScan: target?.wholeHomeLayoutScan,
            activeRoomId: target?.activeRoomId ?? rooms[0]?.id,
            appliedCadRoomScanId: target?.appliedCadRoomScanId,
            referenceAssetIds: current.referenceAssetIds?.filter((id) => id !== assetId),
            birdseyeAssetId: target?.birdseyeAssetId, wholeHomeAssetId: target?.wholeHomeAssetId,
        };
    };
    const selectFloorPlan = (assetId: string, next = workflowWithFloorPlan(workflowStateRef.current, assetId)) => {
        if (assetId === workflowStateRef.current.floorPlanId) return;
        setFloorPlanId(assetId);
        setActiveRoomId(next.activeRoomId);
        setAppliedCadRoomScanId(next.appliedCadRoomScanId);
        setCadPlanWorkspaces(next.cadPlanWorkspaces ?? []);
        setRoomSuggestions([]);
        setWholeHomeLayoutScan(next.wholeHomeLayoutScan);
        setInventoryRoomId(undefined);
        outlineRetry.current = undefined;
        setWholeHomeLayoutNotice("");
        if (roomDetection || errorKind === "roomSave" || errorKind === "wholeHomeSave") setError("");
        setReferenceAssetIds(next.referenceAssetIds ?? []);
        setBirdseyeAssetId(next.birdseyeAssetId);
        setWholeHomeAssetId(next.wholeHomeAssetId);
        setRooms(next.rooms);
    };
    const handleAdoptProjectCadFloorPlan = async () => {
        if (!cadFloorPlanCrop || busy || controllerRef.current) return;
        const controller = new AbortController();
        const { signal } = controller;
        controllerRef.current = controller;
        setBusy(true); setError("");
        setWorkingDetail("正在采用 CAD 户型…");
        try {
            const adopt = async () => {
                assertCurrentWorkflowProject(signal);
                const drawing = await loadProjectCadDrawing(projectId);
                if (!drawing || drawing.floorPlanCrop?.id !== cadFloorPlanCrop.id) throw new Error("CAD 圈选范围已改变，请重新选择。");
                const crop = drawing.floorPlanCrop;
                const registeredId = drawing.adoptedFromRevision ? drawing.registration?.floorPlanId : undefined;
                const existing = (registeredId && findAsset(registeredId)) || imageAssetsRef.current.find((asset) =>
                    asset.kind === "IMAGE" && asset.name === crop.name && asset.width === crop.width && asset.height === crop.height);
                if (!existing) {
                    const snapshot = await canvasDemoPersistence.load();
                    assertCurrentWorkflowProject(signal);
                    if (snapshot?.assets.some((asset) => asset.projectId === projectId && asset.kind === "IMAGE"
                        && (asset.assetId === registeredId || asset.name === crop.name))) {
                        throw new Error("这张 CAD 户型已由另一个画布窗口导入，请刷新当前画布后再采用。");
                    }
                }
                const asset = existing || await importImage(projectId, new File([crop.content], crop.name, { type: "image/png" }), signal);
                assertCurrentWorkflowProject(signal);
                if (asset.kind !== "IMAGE" || asset.width !== crop.width || asset.height !== crop.height) {
                    throw new Error("CAD 户型图片尺寸与配准不一致，请在 CAD 中重新圈选。");
                }
                if (!existing) pendingAssetsRef.current.set(asset.assetId, asset);
                await flushAssetPersistence();
                assertCurrentWorkflowProject(signal);
                const saved = await adoptProjectCadFloorPlan(projectId, drawing, asset.assetId);
                assertCurrentWorkflowProject(signal);
                const current = workflowStateRef.current;
                if (current.floorPlanId !== asset.assetId) {
                    const next = workflowWithFloorPlan(current, asset.assetId, saved);
                    await saveInteriorWorkflow(projectId, next);
                    assertCurrentWorkflowProject(signal);
                    selectFloorPlan(asset.assetId, next);
                    setSaveFailed(false);
                }
                setStoredCad({ projectId, drawing: saved });
            };
            if (navigator.locks) await navigator.locks.request(`canvas-cad-floor-plan:${projectId}`, { signal }, adopt);
            else await adopt();
        } catch (cause) {
            if (!signal.aborted && isCurrentWorkflowProject()) setError(cause instanceof Error ? cause.message : "无法采用 CAD 户型，请重试。");
        } finally {
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); }
        }
    };
    const readRoomSuggestions = async (plan: CanvasProjectAsset, drawing: ProjectCadDrawing | undefined, signal: AbortSignal) => {
        const sourceFloorPlanId = plan.assetId;
        setWorkingDetail("正在准备户型识别图片…");
        const response = await fetch(plan.url, { signal });
        if (!response.ok) throw new Error("无法读取户型原图，请重新选择素材后重试。");
        const original = await response.blob();
        const cad = drawing?.registration?.floorPlanId === sourceFloorPlanId && plan.kind === "IMAGE"
            ? await import("./cad-room-scan").then(async ({ cadRoomType, readRegisteredRoomLabels }) => ({
                cadRoomType, labels: await readRegisteredRoomLabels(drawing, plan, signal),
            })).catch(() => { signal.throwIfAborted(); return undefined; })
            : undefined;
        assertCurrentWorkflowProject(signal);
        setWorkingDetail("正在识别户型中的房间和范围…");
        const key = JSON.stringify([projectId, sourceFloorPlanId, drawing?.revision]);
        const retry = outlineRetry.current?.key === key ? outlineRetry.current : undefined;
        const detected = retry?.detected ?? await detectInteriorRooms({ imageDataUrl: await readInteriorBlobDataUrl(original, signal), cadLabels: cad?.labels }, signal);
        const cache = retry?.cache ?? { results: new Map(), incomplete: [] };
        outlineRetry.current = { key, detected, cache };
        assertCurrentWorkflowProject(signal);
        const reviewed = await reviewRoomOutlines(original, detected, signal, (done, total) =>
            setWorkingDetail(done < total ? `已识别 ${detected.length} 个房间，正在复核轮廓 · ${done}/${total}` : "正在整理房间范围…"), cache);
        assertCurrentWorkflowProject(signal);
        if (!cache.incomplete.length) { outlineRetry.current = undefined; setWholeHomeLayoutNotice(""); }
        else setWholeHomeLayoutNotice(`局部复核未完成：${cache.incomplete.join("、")}。再次识别房间可续查这些区域。`);
        if (sourceFloorPlanId !== workflowStateRef.current.floorPlanId) throw new Error("户型图已切换，已取消旧户型的识别结果。");
        const cadNameByRoom = new Map<number, string[]>();
        for (const { name, point } of cad?.labels ?? []) {
            const matching = reviewed.flatMap(({ points }, index) => points && pointInPlanPolygon(point, points) ? [index] : []);
            if (matching.length !== 1) continue;
            const index = matching[0];
            cadNameByRoom.set(index, [...new Set([...(cadNameByRoom.get(index) ?? []), name])]);
        }
        return reviewed.map((room, index) => {
            const names = cadNameByRoom.get(index);
            return cad && names?.length === 1 ? { ...room, name: names[0], type: cad.cadRoomType(names[0]) } : room;
        });
    };
    const detectRooms = async (addDirectly = false, ownerSignal?: AbortSignal) => {
        ownerSignal?.throwIfAborted();
        if (!floorPlan || (!addDirectly && busy) || savingRefinement || controllerRef.current) {
            if (addDirectly) throw new Error("请先选择户型图，并等待当前操作完成。");
            return;
        }
        const sourceFloorPlanId = floorPlanId;
        const controller = new AbortController();
        const cancel = () => controller.abort();
        ownerSignal?.addEventListener("abort", cancel, { once: true });
        controllerRef.current = controller;
        setBusy(true); setError("");
        try {
            const suggestions = await readRoomSuggestions(floorPlan, projectCadDrawing, controller.signal);
            if (addDirectly) {
                const existing = roomsRef.current.map(({ name, location }) => ({
                    name, points: isRoomLocationValid(location, sourceFloorPlanId) ? location.points : undefined,
                }));
                const additions = suggestions.filter((room) => !matchDetectedRoom(room, existing));
                if (!additions.length) throw new Error("识别到的房间已全部存在，没有重复添加。");
                const next = additions.map((suggestion) => createSuggestedRoom(suggestion, sourceFloorPlanId));
                setRooms((items) => [...items, ...next]);
                setStage(4); setActiveRoomId(next[0].id); setInspector("assistant");
                return;
            }
            setRoomSuggestions(suggestions);
        } catch (cause) {
            const error = cause instanceof Error ? cause : new Error("户型房间识别失败，请重试。");
            if (!controller.signal.aborted && isCurrentWorkflowProject()) setError(error.message, "roomDetection");
            if (addDirectly) throw controller.signal.aborted ? new Error("户型识别已取消，未加入房间。") : error;
        } finally {
            ownerSignal?.removeEventListener("abort", cancel);
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); }
        }
    };
    const applyRoomSuggestions = (suggestions: ReviewedRoomSuggestion[]) => {
        const next = suggestions.filter(({ updateRoomId }) => !updateRoomId).map((suggestion) => createSuggestedRoom(suggestion, floorPlanId));
        const updates = new Map(suggestions.flatMap(({ updateRoomId, name, points }) => updateRoomId && points ? [[updateRoomId, { name, points }] as const] : []));
        setRooms((items) => [...items.map((room): Room => {
            const update = updates.get(room.id);
            if (!update || cadBoundariesRef.current.has(room.id) || (room.location && (room.location.origin !== "ai" || room.location.floorPlanId !== floorPlanId))) return room;
            const { points, name } = update;
            if (room.name === name && JSON.stringify(room.location?.points) === JSON.stringify(points)) return room;
            return {
                ...room, name, location: { floorPlanId, origin: "ai", points }, layoutAnalysis: undefined, resultAssetId: undefined,
                camera: room.camera ?? getRoomCamera(room, floorPlanId),
                furnitureNeedsReview: room.furniturePlanSource === "ai" ? true : undefined,
            };
        }), ...next]);
        setWholeHomeLayoutScan({ floorPlanId, unlocatedNames: suggestions.filter((item) => !item.points).map((item) => item.name) });
        setRoomSuggestions([]);
        openSection(4, next[0]?.id ?? updates.keys().next().value, false);
    };
    const changeCadPlan = (next?: DxfFloorPlan) => {
        if (selectedCadReference) selectFloorPlan("");
        setCadReference(undefined);
        setCadPlan(next);
        setRooms((items) => items.map((room) => room.cadSource ? { ...room, cadSource: undefined, location: undefined, camera: undefined, resultAssetId: undefined, furniturePlan: undefined, furniturePlanSource: undefined, layoutAnalysis: undefined } : room));
    };
    const adoptCadFloorPlan = async (layer: string | undefined, size: DxfPreviewSize) => {
        if (!cadPlan || busy || controllerRef.current) return;
        if (cadReference?.planId === cadPlan.id && cadReference.layer === layer && findAsset(cadReference.assetId)) {
            selectFloorPlan(cadReference.assetId);
            return;
        }
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError("");
        try {
            const file = await createDxfFloorPlanImage(cadPlan, layer, size);
            controller.signal.throwIfAborted();
            const asset = await importImage(projectId, file, controller.signal);
            controller.signal.throwIfAborted();
            setCadReference({ planId: cadPlan.id, assetId: asset.assetId, layer, fileName: cadPlan.fileName, skippedEntities: cadPlan.skippedEntities });
            selectFloorPlan(asset.assetId);
        } catch (cause) {
            if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "DXF 户型图保存失败，请重试。");
        } finally {
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); }
        }
    };
    const addCadRoom = (candidate: DxfOutline) => {
        if (!cadPlan) return;
        const room: Room = { ...createDefaultRoom(`房间 ${rooms.length + 1}`, "其他"), cadSource: { planId: cadPlan.id, candidateId: candidate.id } };
        const location = getCadLocation(room);
        setRooms((items) => items.some((room) => room.cadSource?.planId === cadPlan.id && room.cadSource.candidateId === candidate.id) ? items : [
            ...items,
            { ...room, ...(location ? { location } : {}) },
        ]);
    };
    const importResultAsset = async (file: File, signal: AbortSignal) => {
        assertCurrentWorkflowProject(signal);
        const asset = await importImage(projectId, file, signal);
        assertCurrentWorkflowProject(signal);
        if (asset.projectId !== projectId || asset.kind !== "IMAGE") throw new Error("生成素材不属于当前项目或不是图片。");
        if (!imageAssetsRef.current.some((item) => item.assetId === asset.assetId)) pendingAssetsRef.current.set(asset.assetId, asset);
        return asset;
    };
    const completePendingResult = async (pending: PendingInteriorResult, signal: AbortSignal, retry = false) => {
        assertCurrentWorkflowProject(signal);
        const { target } = pending;
        if (pending.floorPlanId !== workflowStateRef.current.floorPlanId) throw new Error("请切回生成这张图时使用的户型。");
        const room = target.kind === "room" ? roomsRef.current.find(({ id }) => id === target.roomId) : undefined;
        if (target.kind === "room" && !room) {
            throw new Error(interiorResultUrl(pending.result)
                ? "原房间已移除。可通过原地址查看仍可访问的成图。" : "原房间已移除，无法将成图归入候选。");
        }
        const candidates = target.kind === "birdseye" ? birdseyeCandidatesRef.current
            : target.kind === "whole-home" ? wholeHomeCandidatesRef.current : room?.candidates;
        const existing = candidates?.find(({ requestId }) => requestId === pending.id);
        const existingAssetId = existing?.assetId ?? pending.assetId;
        let asset = existingAssetId ? findAsset(existingAssetId) : undefined;
        const file = asset ? undefined : await downloadPendingInteriorResult(pending, signal, retry);
        assertCurrentWorkflowProject(signal);
        if (file && interiorResultUrl(pending.result) && !pending.image) {
            pending.image = file.slice(0, file.size, file.type);
            await savePendingInteriorResult(projectId, pending);
        }
        for (const reference of pending.archive) {
            if (Object.hasOwn(pending.archived, reference.id) && findAsset(pending.archived[reference.id])) continue;
            const extension = reference.type === "image/jpeg" ? ".jpg" : reference.type === "image/webp" ? ".webp" : ".png";
            const image = await readInteriorResultImage(reference.dataUrl, `${pending.name}-${reference.name}${extension}`, signal);
            const archived = await importResultAsset(image, signal);
            pending.archived[reference.id] = archived.assetId;
            await flushAssetPersistence();
            await savePendingInteriorResult(projectId, pending);
        }
        if (!asset && file) {
            asset = await importResultAsset(file, signal);
            pending.assetId = asset.assetId;
        }
        if (!asset) throw new Error("未能保存本次成图，请重试。");
        await flushAssetPersistence();
        await savePendingInteriorResult(projectId, pending);
        assertCurrentWorkflowProject(signal);
        const archivedId = (id: string) => Object.hasOwn(pending.archived, id) ? pending.archived[id] : id;
        const generationReferences = pending.candidate.generationReferences?.map(({ assetId, label }) => ({ assetId: archivedId(assetId), label }));
        const furnitureMatches = pending.candidate.furnitureMatches?.map((match) => match.reference
            ? { ...match, reference: { ...match.reference, assetId: archivedId(match.reference.assetId) } } : match);
        const candidate: InteriorCandidate = {
            ...pending.candidate, assetId: asset.assetId, requestId: pending.id, generationReferences, furnitureMatches,
            sourceAssetIds: [...new Set([...pending.candidate.sourceAssetIds, ...(generationReferences ?? []).map(({ assetId }) => assetId)])],
        };
        const append = (items: InteriorCandidate[] = []) => {
            const previous = items.find((item) => item.assetId === candidate.assetId || item.requestId === pending.id);
            if (!previous) return [...items, candidate];
            return previous.assetId === candidate.assetId ? items : items.map((item) => item === previous ? candidate : item);
        };
        if (target.kind === "birdseye") setBirdseyeCandidates(append);
        else if (target.kind === "whole-home") setWholeHomeCandidates(append);
        else setRooms((items) => items.map((room) => room.id === target.roomId ? { ...room, candidates: append(room.candidates) } : room));
        await saveInteriorWorkflow(projectId, { ...workflowStateRef.current, rooms: storedRoomsRef.current,
            birdseyeCandidates: birdseyeCandidatesRef.current, wholeHomeCandidates: wholeHomeCandidatesRef.current });
        assertCurrentWorkflowProject(signal);
        onGeneratedAsset(asset, pending.sourceAssetId, candidate.prompt);
        await removePendingInteriorResult(projectId, pending.id);
        if (isCurrentWorkflowProject()) setPendingDownloads((items) => items.filter(({ id }) => id !== pending.id));
        return asset;
    };
    const lockResult = <T,>(id: string, action: () => Promise<T>, signal?: AbortSignal) => navigator.locks
        ? navigator.locks.request(`canvas-result:${projectId}:${id}`, { signal }, action) : action();
    const saveReceivedResult = (pending: PendingInteriorResult, signal: AbortSignal) => lockResult(pending.id, async () => {
        assertCurrentWorkflowProject();
        try {
            await savePendingInteriorResult(projectId, pending);
        } catch (cause) {
            if (isCurrentWorkflowProject()) unwrittenResultIds.current.add(pending.id);
            throw new Error("成图已返回，本地未能写入待保存记录。请在当前页面重试保存。", { cause });
        }
        await completePendingResult(pending, signal);
    });
    const retryGeneratedResult = async (pending: PendingInteriorResult) => {
        if (busy || controllerRef.current || pending.floorPlanId !== workflowStateRef.current.floorPlanId) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true);
        setWorkingDetail("正在下载并保存本次成图…");
        let attempt = pending;
        try {
            const asset = await lockResult(pending.id, async () => {
                assertCurrentWorkflowProject(controller.signal);
                const saved = await readPendingInteriorResult(projectId, pending.id);
                assertCurrentWorkflowProject(controller.signal);
                if (saved) {
                    attempt = { ...saved, assetId: pending.assetId ?? saved.assetId, image: pending.image ?? saved.image,
                        archived: { ...saved.archived, ...pending.archived } };
                } else {
                    if (!unwrittenResultIds.current.has(pending.id)) {
                        setPendingDownloads((items) => items.filter(({ id }) => id !== pending.id));
                        return;
                    }
                    await savePendingInteriorResult(projectId, pending);
                    unwrittenResultIds.current.delete(pending.id);
                }
                return completePendingResult(attempt, controller.signal, true);
            }, controller.signal);
            assertCurrentWorkflowProject(controller.signal);
            setWorkflowError((current) => current.recovery?.id === pending.id ? { message: "" } : current);
            return asset;
        } catch (cause) {
            if (!controller.signal.aborted && isCurrentWorkflowProject()) {
                setError(cause instanceof Error ? cause.message : "本次成图仍无法保存。", pending.target.kind === "room" ? "roomSave" : "wholeHomeSave",
                    interiorResultUrl(attempt.result), attempt);
            }
        } finally {
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); }
        }
    };
    const generateBirdseye = async (fromAssistant = false, count = imageCount, ownerSignal?: AbortSignal) => {
        ownerSignal?.throwIfAborted();
        if (!imageGeneration || !floorPlan || !hasBirdseyeDirection || (!fromAssistant && busy) || savingRefinement || controllerRef.current) {
            if (fromAssistant) throw new Error("当前全屋鸟瞰生图条件不完整或工作流正忙。");
            return;
        }
        setBusy(true);
        setError("");
        setWholeHomeLayoutNotice("");
        setWorkingDetail("正在检查全屋布局…");
        const controller = new AbortController();
        const cancel = () => controller.abort();
        ownerSignal?.addEventListener("abort", cancel, { once: true });
        controllerRef.current = controller;
        let pending: PendingInteriorResult | undefined;
        try {
            const { signal } = controller;
            const drawing = await loadProjectCadDrawing(projectId);
            assertCurrentWorkflowProject(signal);
            if (drawing?.revision !== projectCadDrawing?.revision) setStoredCad({ projectId, drawing });
            await prepareWholeHomeLayout(floorPlan, drawing, signal, false);
            setWorkingDetail("正在清理户型标注并准备鸟瞰底稿…");
            const currentRooms = roomsForCadDrawing(drawing, floorPlanId);
            const inputKey = wholeHomeBirdseyeKey(floorPlanId, style, referenceAssetIds, currentPlanLayout, currentRooms, drawing);
            const planFrame = parsePixelSize(imageConfig.size) || parseAspectRatio(imageConfig.size);
            const roomLayouts = birdseyeRoomLayouts(currentRooms, floorPlanId);
            const scan = workflowStateRef.current.wholeHomeLayoutScan;
            const pendingRoomIds = new Set(scan?.floorPlanId === floorPlanId ? scan.pendingRoomIds : []);
            const { products, changes, groups, marks } = birdseyeFurnitureInputs(currentRooms, floorPlanId, floorPlan, pendingRoomIds, drawing, style);
            const { reference: planGuide, furnitureReference } = await createBirdseyePlanGuide(floorPlan.url, planFrame, signal, marks);
            const guides = furnitureReference ? [planGuide, furnitureReference] : [planGuide];
            const assertBirdseyeCurrent = async (checkSignal: AbortSignal) => {
                const latest = await loadProjectCadDrawing(projectId);
                assertCurrentWorkflowProject(checkSignal);
                if (latestBirdseye(latest).inputKey !== inputKey
                    || changedBirdseyeRooms(roomLayouts, birdseyeRoomLayouts(roomsForCadDrawing(latest, floorPlanId), floorPlanId)).length) {
                    throw new Error("全屋户型或设计条件已变化，请重新生成鸟瞰。");
                }
            };
            const styleIds = referenceAssetIds.filter((id) => id !== floorPlan.assetId);
            const extraIds = [...new Set([...styleIds, ...products.keys()])];
            const roles = extraIds.map((id) => [
                styleIds.includes(id) ? "全屋配色、材质和光线" : "",
                products.has(id) ? `${products.get(id)!.join("、")}的实物款式` : "",
            ].filter(Boolean).join("；"));
            const [extraReferences, geometry] = await Promise.all([
                Promise.all(extraIds.map(async (id, index) => {
                    const asset = findAsset(id);
                    if (!asset || asset.kind !== "IMAGE" || asset.projectId !== projectId) throw new Error(`请重新选择用于${roles[index]}的参考图。`);
                    return { id, name: roles[index], type: asset.mimeType, dataUrl: await readInteriorAssetDataUrl(asset.url, signal) };
                })),
                readBirdseyeGeometry(floorPlanId, floorPlan, currentRooms, currentPlanLayout, drawing, signal),
            ]);
            const references = [...guides, ...extraReferences];
            const prompt = [
                `生成整套住宅的彩色鸟瞰图。${style.trim() ? "设计方向：" + style.trim() + "。" : ""}`,
                birdseyeProjectionPrompt,
                furnitureReference && birdseyeFurnitureGuidePrompt,
                "按图1的上、下、左、右摆放家具。通道和留空处保持空出，仅按明确的设计要求补配家具。沿墙转角的柜体保留原转折，柜面平整。",
                !geometry && groups.length ? groups.join("\n") : "",
                ...roles.map((role, i) => `图${guides.length + i + 1}：${role}。`),
                geometry,
                changes.length ? `逐房家具要求：\n${changes.join("\n")}` : "",
                "家具按对应实物图还原款式，其余沿用全屋风格。以自然光表现真实材质和构造，省略柜体交叉线、门弧、尺寸和文字。",
            ].filter(Boolean).join("\n");
            const baseIndex = birdseyeCandidatesRef.current.length;
            const archived: Record<string, string> = {};
            for (let index = 0; index < count; index++) {
                await assertBirdseyeCurrent(signal);
                setWorkingDetail(`正在生成正向全屋鸟瞰（${index + 1}/${count}）…`);
                const requestId = nanoid();
                const requestStarted = performance.now();
                const result = await imageGeneration.execute({ projectId, requestId, operation: "edit", prompt, settings: { model: imageConfig.model, quality: imageConfig.quality, size: imageConfig.size, background: imageConfig.background,
                    ...(imageComplexity(imageConfig.model, imageSettings.complexity) ? { complexity: imageComplexity(imageConfig.model, imageSettings.complexity) } : {}) }, references, referenceDescriptionsIncluded: true }, signal);
                const generationMs = Math.round(performance.now() - requestStarted);
                const name = `全屋鸟瞰-候选-${baseIndex + index + 1}`;
                pending = {
                    id: requestId, floorPlanId, name, target: { kind: "birdseye" }, sourceAssetId: floorPlan.assetId, result,
                    candidate: { inputKey, prompt, generationMs, model: imageConfig.model, complexity: imageComplexity(imageConfig.model, imageSettings.complexity), roomLayouts, sourceAssetIds: [floorPlan.assetId, ...extraIds],
                        generationReferences: references.map(({ id, name }) => ({ assetId: id, label: name })) },
                    archive: guides, archived,
                };
                setWorkingDetail("正在读取并保存全屋鸟瞰…");
                await saveReceivedResult(pending, signal);
                pending = undefined;
            }
        } catch (cause) {
            if ((!controller.signal.aborted || pending) && isCurrentWorkflowProject()) {
                setError(cause instanceof Error ? cause.message : "全屋鸟瞰生成失败", pending ? "wholeHomeSave" : undefined, interiorResultUrl(pending?.result), pending);
                if (fromAssistant) throw new AssistantImageStepError(cause instanceof Error ? cause.message : "全屋鸟瞰生成失败", pending);
            }
            if (fromAssistant) throw cause;
        } finally {
            ownerSignal?.removeEventListener("abort", cancel);
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); }
        }
    };
    const generateWholeHome = async (fromAssistant = false, count = imageCount, ownerSignal?: AbortSignal) => {
        ownerSignal?.throwIfAborted();
        const currentRooms = roomsRef.current;
        const currentAdoptedRooms = currentRooms.map((room) => ({ room, candidate: adoptedRoom(room) }));
        if (!imageGeneration || !floorPlan || !currentRooms.length || !currentAdoptedRooms.every(({ candidate }) => candidate) || (!fromAssistant && busy) || savingRefinement || controllerRef.current) { if (fromAssistant) throw new Error("请先确认户型，并采用所有房间方案后再生成全屋汇总。"); return; }
        const inputKey = wholeHomeKeyForRooms(currentRooms);
        const assertWholeHomeCurrent = (signal: AbortSignal) => {
            assertCurrentWorkflowProject(signal);
            if (workflowStateRef.current.floorPlanId !== floorPlanId || wholeHomeKeyForRooms(roomsRef.current) !== inputKey) {
                throw new Error("户型或已采用的房间方案已变化，请切回对应方案后再保存本次结果。");
            }
        };
        setBusy(true); setError("");
        const controller = new AbortController(); controllerRef.current = controller;
        const cancel = () => controller.abort();
        ownerSignal?.addEventListener("abort", cancel, { once: true });
        let pending: PendingInteriorResult | undefined;
        const roomResults = currentAdoptedRooms.map(({ room, candidate }) => ({ room, candidate: candidate!, asset: findAsset(candidate!.assetId) })).filter((item): item is { room: Room; candidate: InteriorCandidate; asset: CanvasProjectAsset } => Boolean(item.asset));
        try {
            if (roomResults.length !== currentRooms.length) throw new Error("部分已采用房间效果图已不可用，请重新确认后再生成全屋汇总。");
            setWorkingDetail("正在清理户型标注并准备鸟瞰汇总底稿…");
            const styleReferenceIds = referenceAssetIds.filter((id) => id !== floorPlan.assetId);
            const extraRefs = styleReferenceIds.map((id) => findAsset(id)).filter(Boolean) as CanvasProjectAsset[];
            if (extraRefs.length !== styleReferenceIds.length) throw new Error("部分全屋参考图已不存在，请重新选择。");
            const inputAssets = [floorPlan, ...roomResults.map(({ asset }) => asset), ...extraRefs];
            const useRoomOverview = roomResults.length > 1;
            const directAssets = useRoomOverview ? extraRefs : inputAssets.slice(1);
            const scan = workflowStateRef.current.wholeHomeLayoutScan;
            const { marks, markedRooms, changes } = birdseyeFurnitureInputs(currentRooms, floorPlanId, floorPlan,
                new Set(scan?.floorPlanId === floorPlanId ? scan.pendingRoomIds : []), projectCadDrawing, style);
            const [{ reference: planGuide, planRect, furnitureReference }, roomAndStyleReferences, roomOverview] = await Promise.all([
                createBirdseyePlanGuide(floorPlan.url, parsePixelSize(imageConfig.size) || parseAspectRatio(imageConfig.size), controller.signal, marks),
                Promise.all(directAssets.map(async (asset, index) => ({
                    id: asset.assetId,
                    name: !useRoomOverview && index === 0 ? `${roomResults[0].room.name}已采用效果图` : `全屋外观参考 · ${asset.name}`,
                    type: asset.mimeType, dataUrl: await readInteriorAssetDataUrl(asset.url, controller.signal),
                }))),
                useRoomOverview ? createWholeHomeRoomReference(roomResults.map(({ room, asset }) => ({ name: room.name, url: asset.url })), controller.signal) : undefined,
            ]);
            assertCurrentWorkflowProject(controller.signal);
            const guides = furnitureReference ? [planGuide, furnitureReference] : [planGuide];
            const roomImageNumber = guides.length + 1;
            const roomPrompt = roomResults.map(({ room, candidate }, index) => `${index + 1}. ${room.name}（${room.type}）：${candidate.designVariant ? `${candidate.designVariant.name}，${candidate.designVariant.style}` : (room.designPrompt ?? room.brief) || "延续全屋风格"}`).join("；");
            const roomReferenceInstruction = roomOverview
                ? `第${roomImageNumber}张是已采用效果图总览，按每格的序号和房间名对应各区域。`
                : `第${roomImageNumber}张是「${roomResults[0].room.name}」已采用的效果图。`;
            const prompt = [
                "生成一张整套住宅的彩色正向鸟瞰汇总图。",
                birdseyeProjectionPrompt,
                furnitureReference && birdseyeFurnitureGuidePrompt,
                roomReferenceInstruction + "沿用已采用方案的款式、材质、色彩和光线。墙体和门窗按第1张底稿。" + (furnitureReference ? "标号家具按图2落位，逐件款式以设计师填写的说明为准。" : "家具按底稿落位。"),
                extraRefs.length ? `从第${roomImageNumber + 1}张起仅用于参考全屋外观。` : "",
                `全屋设计方向：${style}。各房间设计要求：${roomPrompt}。`,
                floorPlanNote,
                describeBirdseyeRooms(currentRooms, floorPlanId, planRect, projectCadDrawing, markedRooms),
                changes.join("\n"),
                "成图去除参考图中的标题、尺寸线、视线扇形和定位标注。",
            ].filter(Boolean).join("\n\n");
            const overviewReference = roomOverview ? { id: "whole-home-room-overview", name: "已采用房间效果图总览", type: "image/jpeg", dataUrl: roomOverview } : undefined;
            const archivedGuides = overviewReference ? [...guides, overviewReference] : guides;
            const references = [...archivedGuides, ...roomAndStyleReferences];
            const baseIndex = wholeHomeCandidatesRef.current.length;
            const archived: Record<string, string> = {};
            for (let index = 0; index < count; index++) {
                assertWholeHomeCurrent(controller.signal);
                setWorkingDetail(`正在生成全屋鸟瞰汇总（${index + 1}/${count}）…`);
                const requestId = nanoid();
                const requestStarted = performance.now();
                const result = await imageGeneration.execute({ projectId, requestId, operation: "edit", prompt, settings: { model: imageConfig.model, quality: imageConfig.quality, size: imageConfig.size, background: imageConfig.background,
                    ...(imageComplexity(imageConfig.model, imageSettings.complexity) ? { complexity: imageComplexity(imageConfig.model, imageSettings.complexity) } : {}) }, references, referenceDescriptionsIncluded: true }, controller.signal);
                const generationMs = Math.round(performance.now() - requestStarted);
                const name = `全屋鸟瞰汇总-候选-${baseIndex + index + 1}`;
                pending = {
                    id: requestId, floorPlanId, name, target: { kind: "whole-home" }, sourceAssetId: floorPlan.assetId, result,
                    candidate: { inputKey, prompt, generationMs, model: imageConfig.model, complexity: imageComplexity(imageConfig.model, imageSettings.complexity), sourceAssetIds: inputAssets.map(({ assetId }) => assetId),
                        generationReferences: references.map(({ id, name }) => ({ assetId: id, label: name })) },
                    archive: archivedGuides, archived,
                };
                setWorkingDetail("正在读取并保存全屋鸟瞰汇总…");
                await saveReceivedResult(pending, controller.signal);
                pending = undefined;
            }
        } catch (cause) {
            if ((!controller.signal.aborted || pending) && isCurrentWorkflowProject()) {
                setError(cause instanceof Error ? cause.message : "全屋鸟瞰汇总生成失败", pending ? "wholeHomeSave" : undefined, interiorResultUrl(pending?.result), pending);
                if (fromAssistant) throw new AssistantImageStepError(cause instanceof Error ? cause.message : "全屋鸟瞰汇总生成失败", pending);
            }
            if (fromAssistant) throw cause;
        }
        finally {
            ownerSignal?.removeEventListener("abort", cancel);
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); }
        }
    };
    const ensureRoomLayout = async (room: Room, signal: AbortSignal, replaceFurniturePlan = false, includePerspective = false,
        cadInput?: {
            revision: string;
            assertCurrent: () => Promise<void>;
            crop?: Pick<InteriorRoomLayoutRequest, "imageDataUrl" | "imageAspect" | "points" | "camera">;
        }, showProgress = true) => {
        if (!floorPlan || !isRoomLocationValid(room.location, floorPlanId)) throw new Error("请先在当前户型图上设置房间位置，再识别家具与机位。");
        const preserveFurniturePlan = !room.furnitureNeedsReview && room.furniturePlan !== undefined
            && (!replaceFurniturePlan || (room.furniturePlanSource === "manual" && !room.furnitureOmissions));
        const preservedFurniturePlan = preserveFurniturePlan && !roomFurniturePlanValidationError(room.furniturePlan) ? room.furniturePlan : undefined;
        const camera = getRoomCamera(room, floorPlanId);
        const usableCamera = camera && (camera.origin !== "ai" || isRoomCameraAxisAligned(camera)) ? camera : undefined;
        const cachedAnalysis = usableCamera && hasCurrentRoomLayout(room, floorPlanId) ? room.layoutAnalysis : undefined;
        if (!replaceFurniturePlan && cachedAnalysis?.landmarks && room.furniturePlan
            && (!includePerspective || cachedAnalysis.perspectiveVersion === roomPerspectiveVersion
                && (cachedAnalysis.perspective?.boundaries.length || cachedAnalysis.perspective?.furniture.length))) return room;
        const refreshLandmarks = preserveFurniturePlan && !replaceFurniturePlan && cachedAnalysis && room.furniturePlan;
        if (showProgress) setWorkingDetail(includePerspective ? `正在读取${room.name}的平面轮廓，准备透视底稿…`
            : refreshLandmarks ? `正在补充${room.name}的机位说明…` : `正在分析${room.name}的家具布局和拍摄方向…`);
        const cadCrop = cadInput?.crop;
        const analysisCamera = cadInput ? camera : usableCamera;
        const reference = cadCrop ?? await createRoomLayoutAnalysisReference(floorPlan.url, room.location, signal, analysisCamera);
        const planReference = "toPlanPoint" in reference ? reference : undefined;
        const designDirection = roomPromptRequirements(style, room);
        const result: InteriorRoomLayoutResult = await analyzeInteriorRoomLayout({
            imageDataUrl: reference.imageDataUrl, roomName: room.name, roomType: room.type,
            designDirection,
            imageAspect: reference.imageAspect,
            ...(!cadCrop && planReference?.edgeSamples?.length ? { edgeSamples: planReference.edgeSamples } : {}),
            points: cadCrop?.points ?? room.location.points.map((point) => planReference?.toReferencePoint(point) ?? point),
            camera: cadCrop ? cadCrop.camera : analysisCamera && planReference ? {
                ...analysisCamera, start: planReference.toReferencePoint(analysisCamera.start), end: planReference.toReferencePoint(analysisCamera.end),
            } : analysisCamera,
            ...(includePerspective ? { includePerspective: true } : {}),
            ...(cadCrop ? { cadCrop: true } : { imageScope: "room-crop" as const }),
            ...(preservedFurniturePlan && !includePerspective ? { furniturePlan: preservedFurniturePlan.map(({ category, count, relativePosition, orientation, appearance }) =>
                ({ category, count, relativePosition, orientation, appearance })), preserveFurniturePlan: true } : {}),
        }, signal).then((layout) => {
            if (!planReference) return { ...layout, structureEdges: undefined, furniturePlan: layout.furniturePlan.map(({ symbol, ...item }) => item) };
            // Correct fresh model geometry before reconciling it with the saved
            // inventory. Locked items are restored during reconciliation.
            if (room.location?.origin !== "cad") layout = planReference.refineFixtures(layout, {
                preserveStructure: Boolean(room.layoutAnalysis?.openingEdits?.length),
                chooseCamera: includePerspective && !analysisCamera && !room.camera && !room.layoutAnalysis?.camera
                    && room.furniturePlan === undefined && !room.furnitureOmissions?.length && !room.furnitureNeedsReview
                    ? chooseFirstRoomCamera : undefined,
                frame: perspectiveFrame,
            });
            const transform = planReference.toPlanPoint;
            const perspective = layout.perspective;
            return { ...layout, structureEdges: layout.structureEdges?.map((edge) => ({ ...edge, from: transform(edge.from), to: transform(edge.to) })), furniturePlan: layout.furniturePlan.map((item) => item.symbol
                ? { ...item, symbol: { ...item.symbol, footprint: item.symbol.footprint.map(transform) } } : item), camera: analysisCamera ?? {
                ...layout.camera, start: transform(layout.camera.start), end: transform(layout.camera.end),
            }, ...(perspective ? { perspective: {
                ...(perspective.panelFaces?.length ? { panelFaces: perspective.panelFaces.map(({ from, to }) =>
                    ({ from: transform(from), to: transform(to) })) } : {}),
                boundaries: perspective.boundaries.map((edge) => ({ ...edge, from: transform(edge.from), to: transform(edge.to) })),
                furniture: perspective.furniture.map((item) => ({ ...item, footprint: item.footprint.map(transform) })),
            } } : {}) };
        }).catch((cause) => {
            signal.throwIfAborted();
            if (includePerspective || !refreshLandmarks || !usableCamera) throw cause;
            return { camera: usableCamera, furniturePlan: refreshLandmarks, space: cachedAnalysis?.space || "", structureEdges: cachedAnalysis?.structureEdges, landmarks: cachedAnalysis?.landmarks || {} };
        });
        await cadInput?.assertCurrent();
        assertCurrentWorkflowProject(signal);
        const latest = roomsRef.current.find((item) => item.id === room.id);
        if (workflowStateRef.current.floorPlanId !== floorPlanId || !latest || latest.name !== room.name || latest.type !== room.type
            || roomPromptRequirements(workflowStateRef.current.style, latest) !== designDirection || JSON.stringify(latest.location) !== JSON.stringify(room.location)
            || JSON.stringify(latest.layoutAnalysis?.camera) !== JSON.stringify(room.layoutAnalysis?.camera)
            || JSON.stringify(latest.layoutAnalysis?.openingEdits) !== JSON.stringify(room.layoutAnalysis?.openingEdits)
            || JSON.stringify(latest.camera) !== JSON.stringify(room.camera) || latest.furniturePlanSource !== room.furniturePlanSource || JSON.stringify(latest.furniturePlan) !== JSON.stringify(room.furniturePlan)) {
            throw new Error("房间或户型位置已变化，已丢弃旧的家具分析，请重试。");
        }
        const keepInventory = preserveFurniturePlan && !includePerspective;
        const furniturePlan = keepInventory ? room.furniturePlan : reconcileFurnitureInventory(room, result.furniturePlan, preserveFurniturePlan);
        const openingEdits = !cadCrop && sameRoomGeometry(room, floorPlanId) ? room.layoutAnalysis?.openingEdits : undefined;
        const perspective = result.perspective && openingEdits?.length ? { ...result.perspective,
            boundaries: applyOpeningEdits(result.perspective.boundaries, openingEdits)! } : result.perspective;
        const analysis = {
            furniturePlan,
            furnitureNeedsReview: undefined,
            furniturePlanSource: room.furniturePlanSource === "manual" ? "manual" as const : "ai" as const,
            layoutAnalysis: {
                ...(cachedAnalysis?.views ? { views: cachedAnalysis.views } : {}),
                appearanceRequirements: keepInventory ? room.layoutAnalysis?.appearanceRequirements : designDirection,
                floorPlanId, roomName: room.name, roomType: room.type, points: room.location.points, camera: result.camera,
                ...(cadInput ? { cadRevision: cadInput.revision, camera } : {}),
                space: openingEdits?.length ? undefined : result.space,
                structureEdges: applyOpeningEdits(result.structureEdges, openingEdits), openingEdits,
                landmarks: openingEdits?.length ? undefined : result.landmarks,
                ...(includePerspective && result.perspectiveVersion === roomPerspectiveVersion
                    ? { perspective, perspectiveVersion: result.perspectiveVersion } : {}),
            },
        };
        setRooms((items) => items.map((item) => item.id === room.id ? { ...item, ...analysis } : item));
        return { ...latest, ...analysis };
    };
    const prepareWholeHomeLayout = async (plan: CanvasProjectAsset, drawing: ProjectCadDrawing | undefined, signal: AbortSignal, manual: boolean) => {
        const planId = plan.assetId;
        const saved = workflowStateRef.current.wholeHomeLayoutScan;
        const previousScan = saved?.floorPlanId === planId ? saved : undefined;
        const before = roomsForCadDrawing(drawing, planId).filter(roomReady);
        const pendingIds = new Set(previousScan?.pendingRoomIds?.filter((id) => before.some((room) => room.id === id)));
        const refresh = manual && Boolean(previousScan && !pendingIds.size && !previousScan.unlocatedNames.length && before.length
            && before.every((room) => hasReusableWholeHomeRoomLayout(room, planId, drawing)));
        let firstError = "";
        if (!previousScan || manual && previousScan.unlocatedNames.length) {
            try {
                const suggestions = await readRoomSuggestions(plan, drawing, signal);
                const current = roomsForCadDrawing(drawing, planId);
                const { rooms: merged, unlocatedNames } = mergeWholeHomeRoomLocations(storedRoomsRef.current, current, suggestions, planId);
                setRooms(merged);
                const scan = { floorPlanId: planId, unlocatedNames };
                workflowStateRef.current = { ...workflowStateRef.current, rooms: merged, wholeHomeLayoutScan: scan };
                setWholeHomeLayoutScan(scan);
            } catch (cause) {
                assertCurrentWorkflowProject(signal);
                if (workflowStateRef.current.floorPlanId !== planId) throw cause;
                firstError = cause instanceof Error ? cause.message : "未完成全屋房间识别。";
            }
        }
        const targetRooms = roomsForCadDrawing(drawing, planId).filter((room) => roomReady(room)
            && (pendingIds.has(room.id) || refresh && !firstError || !hasReusableWholeHomeRoomLayout(room, planId, drawing)));
        const remaining = new Set(targetRooms.map((room) => room.id));
        const saveRemaining = () => {
            const current = workflowStateRef.current;
            if (current.floorPlanId !== planId || current.wholeHomeLayoutScan?.floorPlanId !== planId) return;
            const scan = { ...current.wholeHomeLayoutScan, pendingRoomIds: [...remaining] };
            workflowStateRef.current = { ...current, wholeHomeLayoutScan: scan };
            setWholeHomeLayoutScan(scan);
        };
        saveRemaining();
        const batchSize = 3;
        let completed = 0;
        let failed = 0;
        for (let index = 0; index < targetRooms.length; index += batchSize) {
            assertCurrentWorkflowProject(signal);
            setWorkingDetail(`正在识别各房间的结构和家具 · ${completed}/${targetRooms.length}`);
            await Promise.all(targetRooms.slice(index, index + batchSize).map(async (room) => {
                try {
                    const includePerspective = !room.useFloorPlanLayout && room.location?.origin !== "cad"
                        && roomPerspectiveEnabled(room, floorPlanId, false);
                    const perspectiveOnly = includePerspective && needsPerspectiveOnlyRefresh(room, planId);
                    await ensureRoomLayout(room, signal, !perspectiveOnly, includePerspective, undefined, false);
                    remaining.delete(room.id);
                    saveRemaining();
                }
                catch (cause) {
                    failed++;
                    firstError ||= cause instanceof Error ? cause.message : `未完成${room.name}的布局识别。`;
                }
                completed++;
                if (!signal.aborted && isCurrentWorkflowProject()) {
                    setWorkingDetail(`正在识别各房间的结构和家具 · ${completed}/${targetRooms.length}`);
                }
            }));
        }
        assertCurrentWorkflowProject(signal);
        if (workflowStateRef.current.floorPlanId !== planId) throw new Error("户型图已切换，请重新识别。");
        const pendingOutlines = outlineRetry.current?.cache.incomplete;
        setWholeHomeLayoutNotice([failed ? `${failed} 个房间的布局待补识别。` : "", firstError,
            pendingOutlines?.length ? `轮廓待复核：${pendingOutlines.join("、")}。可再次识别房间。` : ""].filter(Boolean).join(" "));
    };
    const identifyWholeHomeLayout = async () => {
        if (!floorPlan || busy || controllerRef.current || savingRefinement) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError(""); setWholeHomeLayoutNotice("");
        try {
            const drawing = await loadProjectCadDrawing(projectId);
            assertCurrentWorkflowProject(controller.signal);
            if (drawing?.revision !== projectCadDrawing?.revision) setStoredCad({ projectId, drawing });
            await prepareWholeHomeLayout(floorPlan, drawing, controller.signal, true);
        } catch (cause) {
            if (!controller.signal.aborted && isCurrentWorkflowProject()) setError(cause instanceof Error ? cause.message : "全屋布局识别失败，请重试。", "roomLayout");
        } finally {
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); }
        }
    };
    const identifyRoomPrompt = async (room: Room) => {
        if (busy || controllerRef.current || !roomReady(room)) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError("");
        try {
            const wantsPerspective = manualRoomConditions(room, projectCadDrawing).kinds.includes("perspective");
            await ensureRoomLayout(room, controller.signal, true, wantsPerspective);
            setFurnitureMatchPreview(undefined);
            attemptedRoomPreparation.current = undefined;
            setRoomGenerationPreview(undefined);
        } catch (cause) {
            if (!controller.signal.aborted && isCurrentWorkflowProject()) setError(cause instanceof Error ? cause.message : "房间布局识别失败，请重试。", "roomLayout");
        }
        finally { if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); } }
    };
    const matchRoomFurniture = async (
        room: Room, locationReference: string | undefined, selected: InteriorFurnitureReference[],
        pictures: Array<{ asset: CanvasProjectAsset; dataUrl: string }>, requirements: string, useAiMatching: boolean, signal: AbortSignal, includeCatalogMatches: boolean,
    ): Promise<{ items: RoomFurnitureMatch[]; error?: string; catalogUnavailable?: boolean }> => {
        const pictureById = new Map(pictures.map((picture) => [picture.asset.assetId, picture]));
        const selectedById = new Map(selected.map((item) => [item.assetId, item]));
        const items: RoomFurnitureMatch[] = (room.furniturePlan || []).map(({ reference, ...item }) => {
            if (reference === null) return { ...item, issue: "已设为不使用商品图" };
            if (!reference && !item.edited && item.category === "矩形家具（用途待核）") return { ...item, issue: "按图面占地保留，品类待核" };
            if (!reference) return item;
            const name = pictureById.get(reference.assetId)?.asset.name;
            const product = selectedById.get(reference.assetId);
            return name ? { ...item, reference: {
                assetId: reference.assetId, name, source: "manual", catalogId: product?.catalogId,
                appearance: product ? furnitureAppearanceDescription(product) || undefined : undefined,
            } } : item;
        });
        const furniture = items.flatMap((item, slot) => item.category.trim() && !item.reference && !item.issue ? [{
            slot, category: item.category, count: item.count, position: item.relativePosition, orientation: item.orientation, appearance: item.appearance,
        }] : []);
        if (!furniture.length) return { items };
        const categoryBySlot = new Map(furniture.map(({ slot, category }) => [slot, furnitureCategoryKey(category)]));
        const reservedIds = new Set(items.flatMap(({ reference }) => reference ? [reference.assetId] : []));
        const images = pictures.filter(({ asset }) => !reservedIds.has(asset.assetId)).map(({ asset, dataUrl }) => {
            const product = selectedById.get(asset.assetId);
            const tags = assetTags[asset.assetId] || [];
            const description = product
                ? [product.name, product.type, product.variant, product.shape, ...(product.color_tags || []), product.visual_description, roomFurnitureDimensions(product)].filter(Boolean).join(" · ")
                : [asset.name, ...tags].join(" · ");
            const category = product ? furnitureCategory(product) : undefined;
            const tagKeys = [...new Set(tags.map((tag) => furnitureCategoryKey(tag, true)).filter(Boolean))];
            const filenameKey = furnitureCategoryKey(asset.name.replace(/\.[^.]+$/, ""), true);
            const key = product ? productFurnitureCategoryKey(product.type, product.group)
                : tagKeys.length === 1 ? tagKeys[0] : tagKeys.length === 0 ? filenameKey : undefined;
            return { id: asset.assetId, name: product?.name || asset.name, dataUrl, product, description, category, key };
        });
        for (const item of furniture) {
            const key = categoryBySlot.get(item.slot);
            if (!key || furniture.filter(({ slot }) => categoryBySlot.get(slot) === key).length !== 1) continue;
            const candidates = images.filter((image) => image.key === key);
            if (candidates.length !== 1) continue;
            const [{ id, name, product, description }] = candidates;
            if (!canBindFurnitureByCategory(item, requirements, description)) continue;
            items[item.slot].reference = {
                assetId: id,
                name,
                source: "selected",
                catalogId: product?.catalogId,
                appearance: product ? furnitureAppearanceDescription(product) || undefined : undefined,
            };
            reservedIds.add(id);
        }
        const unresolvedFurniture = furniture.filter(({ slot }) => !items[slot].reference);
        if (!useAiMatching) {
            for (const { slot } of unresolvedFurniture) items[slot].issue = "未指定单件商品图，按户型与设计要求生成";
            return { items };
        }
        const matchingImages: FurnitureMatchRequest["images"] = images.flatMap(({ id, dataUrl, description, category, key }) => {
            if (reservedIds.has(id)) return [];
            const slots = unresolvedFurniture.filter(({ slot }) => !key || !categoryBySlot.get(slot) || categoryBySlot.get(slot) === key).map(({ slot }) => slot);
            return slots.length ? [{ dataUrl, products: [{ id, description, category, slots }] }] : [];
        });
        let error: string | undefined;
        if (matchingImages.length) {
            setWorkingDetail("正在核对待匹配的家具参考图…");
            const candidateSlots = new Set(matchingImages.flatMap(({ products }) => products.flatMap(({ slots }) => slots || [])));
            const pending = unresolvedFurniture.filter(({ slot }) => candidateSlots.has(slot));
            const appearanceOnly = pending.every(({ slot }) => {
                const key = categoryBySlot.get(slot);
                return key && furniture.filter((item) => categoryBySlot.get(item.slot) === key).length === 1
                    && images.filter((image) => !reservedIds.has(image.id) && image.key === key).length === 1;
            }) && matchingImages.every(({ products }) => products.every(({ slots }) => slots?.length === 1))
                && matchingImages.length === pending.length;
            try {
                const matches = await requestFurnitureMatches({ requirements, ...(appearanceOnly || !locationReference ? {} : { floorPlan: locationReference }), furniture: pending, images: matchingImages }, signal);
                for (const match of matches) {
                    const picture = match.id && pictureById.get(match.id);
                    if (picture && match.status === "matched") {
                        const product = selectedById.get(picture.asset.assetId);
                        items[match.slot].reference = { assetId: picture.asset.assetId, name: product?.name || picture.asset.name, source: "selected", catalogId: product?.catalogId, appearance: [product ? furnitureAppearanceDescription(product) : "", match.detail].filter(Boolean).join(" · ") || undefined };
                    } else if (match.status === "conflict") {
                        items[match.slot].issue = match.detail ? `参考图冲突：${match.detail}` : "已选图片与清单要求冲突";
                    }
                }
            } catch (cause) {
                signal.throwIfAborted();
                error = cause instanceof Error ? cause.message : "已选参考图匹配失败";
                for (const { slot } of pending) items[slot].issue = error;
            }
        }

        const missing = furniture.filter(({ slot }) => !items[slot].reference && !items[slot].issue);
        if (!missing.length || error || !includeCatalogMatches) return { items, error };
        setWorkingDetail("正在从家具库查找缺少的参考图…");
        let catalogUnavailable = false;
        try {
            const catalog = await furnitureCatalog.list(signal);
            const selectedCatalogIds = new Set(selected.map(({ catalogId }) => catalogId));
            const availableProducts = catalog.filter(({ id }) => !selectedCatalogIds.has(id));
            const shortlists = new Map<string, { slots: number[]; products: FurnitureCatalogItem[] }>();
            for (const item of missing) {
                const products = searchFurnitureCatalog(availableProducts, {
                    query: item.category, preferences: item.appearance ? [item.appearance] : [],
                }).items;
                if (!products.length) continue;
                const key = JSON.stringify(products.map(({ id }) => id));
                const shortlist = shortlists.get(key);
                if (shortlist) shortlist.slots.push(item.slot);
                else shortlists.set(key, { slots: [item.slot], products });
            }
            const briefs: FurnitureMatchRequest["images"] = [];
            const productsById = new Map<string, FurnitureCatalogItem>();
            for (const { slots, products } of shortlists.values()) {
                const preview = await createFurnitureCatalogPreview(products, furnitureCatalog, signal);
                if (!preview) continue;
                const visible = new Set(preview.catalogIds);
                briefs.push({ dataUrl: preview.dataUrl, products: products.flatMap((product) => {
                    if (!visible.has(product.id)) return [];
                    productsById.set(product.id, product);
                    return [{ id: product.id, slots, category: furnitureCategory(product), description: [product.name, product.type, product.variant, product.shape, product.visualDescription, furnitureDimensions(product)].filter(Boolean).join(" · ") }];
                }) });
            }
            if (briefs.length) {
                const availableSlots = new Set(briefs.flatMap(({ products }) => products.flatMap(({ slots }) => slots || [])));
                const decisions = await requestFurnitureMatches({ requirements, furniture: missing.filter(({ slot }) => availableSlots.has(slot)), images: briefs }, signal);
                for (const decision of decisions) {
                    const product = decision.id && productsById.get(decision.id);
                    if (decision.status === "matched" && product) {
                        try {
                            const { asset } = await importFurnitureItem(product, signal);
                            items[decision.slot].reference = { assetId: asset.assetId, name: product.name, source: "catalog", catalogId: product.id, appearance: [product.variant, product.shape, ...(product.colorTags || []), ...(product.materialTags || []), product.visualDescription, decision.detail].filter(Boolean).join(" · ") || undefined };
                        } catch {
                            signal.throwIfAborted();
                            catalogUnavailable = true;
                            items[decision.slot].issue = "匹配的家具库图片读取失败";
                        }
                    } else {
                        items[decision.slot].issue = decision.detail || "家具库暂无明确匹配";
                    }
                }
            }
        } catch (cause) {
            signal.throwIfAborted();
            catalogUnavailable = true;
            for (const { slot } of missing) {
                if (!items[slot].reference) items[slot].issue ||= cause instanceof Error ? cause.message : "家具库匹配暂不可用";
            }
        }
        for (const { slot } of missing) {
            if (!items[slot].reference) items[slot].issue ||= "缺少匹配的商品图";
        }
        return { items, catalogUnavailable };
    };
    const generateRoom = async (room: Room, fromAssistant = false, assistantPrompt?: string, execution?: {
        variant?: InteriorAssistantRoomVariant; signal?: AbortSignal; automatic?: boolean;
        variantProducts?: ReadonlyMap<string, FurnitureCatalogItem>;
        reviewed?: { input: RoomGenerationPreview; prompt: string };
    }) => {
        const reviewed = execution?.reviewed;
        if ((!imageGeneration && (fromAssistant || reviewed)) || !floorPlan || (!fromAssistant && busy) || savingRefinement || controllerRef.current) {
            if (fromAssistant) throw new Error("当前没有可用的生图服务、户型图，或工作流正忙。");
            return;
        }
        setBusy(true);
        setError("");
        setWorkingDetail("正在准备生图参考图…");
        const controller = new AbortController();
        controllerRef.current = controller;
        const { signal } = controller;
        let furnitureMatchFailed = false;
        let analyzingLayout = false;
        let imageStage: "生图" | "保存候选" | undefined;
        let imageRequestId: string | undefined;
        let remoteResultUrl: string | undefined;
        let pendingResult: PendingInteriorResult | undefined;
        const abort = () => controller.abort();
        execution?.signal?.addEventListener("abort", abort, { once: true });
        const submit = async (input: RoomGenerationPreview, prompt: string) => {
            if (!imageGeneration) return;
            if (input.projectId !== projectId || input.roomId !== room.id || !prompt.trim()) throw new Error("请选择当前房间并填写生图提示词。");
            const { settings, references, count, camera, inputKey, furnitureMatches, geometryEvidence } = input;
            const sourceId = input.birdseyeOnly ? input.birdseyeAssetId! : floorPlan.assetId;
            const archived: Record<string, string> = {};
            const archive = new Set(input.archiveReferenceIds);
            const baseIndex = roomsRef.current.find(({ id }) => id === room.id)?.candidates?.length || 0;
            for (let index = 0; index < count; index++) {
                imageStage = undefined;
                imageRequestId = undefined;
                remoteResultUrl = undefined;
                await input.assertCurrent(signal);
                const sources = getAvailableIds();
                if (input.sourceAssetIds.some((id) => !sources.has(id))) throw new Error("部分参考素材已不可用，请重新准备生图输入。");
                imageStage = "生图";
                imageRequestId = nanoid();
                setWorkingDetail(`正在生成${room.name}${input.designVariant ? ` · ${input.designVariant.name}` : ""}效果图（${index + 1}/${count}） · 请求编号 ${imageRequestId}`);
                const requestStarted = performance.now();
                const result = await imageGeneration.execute({ projectId, requestId: imageRequestId, operation: references.length ? "edit" : "generate", prompt, settings,
                    references, referenceDescriptionsIncluded: true }, signal);
                const generationMs = Math.round(performance.now() - requestStarted);
                imageStage = "保存候选";
                remoteResultUrl = interiorResultUrl(result);
                setWorkingDetail(`正在读取返回的图片并保存${room.name}候选…`);
                const suffix = input.birdseyeOnly ? "-仅鸟瞰" : input.designVariant ? `-${input.designVariant.name}` : "";
                const candidateName = `${room.name}${suffix}-候选-${baseIndex + index + 1}`;
                pendingResult = {
                    id: imageRequestId, floorPlanId, name: candidateName, target: { kind: "room", roomId: room.id }, sourceAssetId: sourceId, result,
                    candidate: {
                        inputKey, prompt, generationMs, model: settings.model, complexity: settings.complexity, camera, sourceAssetIds: input.sourceAssetIds,
                        ...(input.perspectiveRenderMs !== undefined ? { perspectiveRenderMs: input.perspectiveRenderMs } : {}),
                        ...(input.cameraReferenceAssetId ? { cameraReferenceAssetId: input.cameraReferenceAssetId } : {}),
                        generationReferences: references.map(({ id, name }) => ({ assetId: id, label: name })),
                        ...(input.layoutAnalysisTimedOut ? { layoutAnalysisTimedOut: true } : {}),
                        ...(geometryEvidence ? { geometryEvidence } : {}),
                        ...(furnitureMatches.length ? { furnitureMatches } : {}),
                        ...(input.designVariant ? { designVariant: input.designVariant } : {}),
                    },
                    archive: references.filter(({ id }) => archive.has(id)), archived,
                };
                await saveReceivedResult(pendingResult, signal);
                pendingResult = undefined;
            }
            return input.layoutAnalysisTimedOut;
        };
        const publish = async (input: RoomGenerationPreview, layoutRoom: Room) => {
            const currentRoom = roomsRef.current.find(({ id }) => id === activeRoomIdRef.current) || roomsRef.current[0];
            if (input.key && stageRef.current === 4 && currentRoom?.id === room.id) setRoomGenerationPreview(input);
            if (!fromAssistant) return;
            if (input.perspectiveUnavailable) throw new Error(input.perspectiveNotice || "未取得已选中的透视底稿，请重新准备参考图。");
            return submit({ ...input, count: 1 }, input.key ? effectiveRoomPrompt(layoutRoom, input.prompt, assistantPrompt) : input.prompt);
        };
        try {
            execution?.signal?.throwIfAborted();
            if (reviewed) return await submit(reviewed.input, reviewed.prompt);
            if (!room.name.trim() || !room.type.trim()) throw new Error("请先填写房间名称和类型，再生成效果图。");
            if (!isRoomLocationValid(room.location, floorPlan.assetId)) throw new Error("请先在当前户型图上设置这个房间的位置，再生成效果图。");
            const variant = execution?.variant;
            const readProjectPicture = async (id: string) => {
                const asset = findAsset(id);
                if (!asset) throw new Error("部分设计参考图已不存在，请重新选择后生成。");
                try {
                    const dataUrl = asset.url.startsWith("blob:")
                        ? await readInteriorBlobDataUrl(await readAssetContent(projectId, id, signal), signal)
                        : await readInteriorAssetDataUrl(asset.url, signal);
                    return { asset, dataUrl };
                } catch (cause) {
                    signal.throwIfAborted();
                    // Imported legacy assets can still have a live URL without a stored Blob.
                    if (asset.url.startsWith("blob:")) {
                        try { return { asset, dataUrl: await readInteriorAssetDataUrl(asset.url, signal) }; }
                        catch { signal.throwIfAborted(); }
                    }
                    throw new Error(`无法读取参考图「${asset.name}」，请在项目素材中检查这张图片。`, { cause });
                }
            };
            const readAdoptedBirdseye = async (id: string) => {
                const { asset, dataUrl } = await readProjectPicture(id);
                const crop = roomBirdseyeCrop(room, id);
                const source = crop ? await cropDataUrl(dataUrl, crop) : dataUrl;
                signal.throwIfAborted();
                const name = crop ? `已采用鸟瞰的局部 · ${room.name} · 布置与外观` : `已采用的全屋鸟瞰 · 布置与外观 · ${asset.name}`;
                const { upload } = await readFloorPlanUpload(source, signal, 1600);
                return { id, name, dataUrl: await readInteriorBlobDataUrl(upload, signal), type: upload.type || asset.mimeType };
            };
            const drawing = await loadProjectCadDrawing(projectId);
            assertCurrentWorkflowProject(signal);
            if (drawing?.revision !== projectCadDrawing?.revision) setStoredCad({ projectId, drawing });
            const manual = variant ? undefined : manualRoomConditions(room, drawing);
            const cached = roomGenerationPreview;
            if (fromAssistant && manual && cached?.projectId === projectId && cached.roomId === room.id && cached.key === manual.key
                && !cached.perspectiveUnavailable && cached.sourceAssetIds.every((id) => getAvailableIds().has(id))) {
                return await publish({ ...cached, settings: { ...cached.settings, model: imageConfig.model,
                    quality: imageConfig.quality, background: imageConfig.background, complexity: imageComplexity(imageConfig.model, imageSettings.complexity) } }, room);
            }
            if (manual?.kinds.includes("birdseye") && !manual.overviewId) throw new Error("请先采用全屋鸟瞰，或移除本房间选用的鸟瞰参考。");
            const usesLocalPlan = !manual || manual.kinds.includes("local-plan");
            const usesFullPlan = !manual || manual.kinds.includes("full-plan");
            const usesPerspective = manual?.kinds.includes("perspective");
            const explicitPerspective = room.generationReferenceKinds !== undefined ? room.generationReferenceKinds.includes("perspective") : room.usePerspectiveDraft === true;
            const localPreparationOnly = execution?.automatic && !(usesPerspective && explicitPerspective);
            const planOnly = Boolean(manual && !manual.assetIds.length);
            const useAiMatching = Boolean(variant || usesLocalPlan && manual?.assetIds.length && room.useAiFurnitureMatching);
            const overviewId = manual ? manual.overviewId : latestBirdseye(drawing).adoptedId;
            const overviewCrop = roomBirdseyeCrop(room, overviewId);
            const fullPlanReferenceId = "room-floor-plan-" + room.id;
            const cameraHeading = (camera: RoomCamera) => {
                const { dx, dy } = roomCameraDirection(camera, floorPlan);
                return `沿箭头朝图纸${planDirection(dx, dy)}方平视`;
            };
            const prepareFullPlan = async (camera?: RoomCamera, furnitureMarks?: import("./room-location").PlanLabel[]) => {
                const annotations = getFloorPlanAnnotations(roomsRef.current, floorPlanId).filter(({ id }) => id !== room.id);
                const dataUrl = await createRoomLocationReference(floorPlan.url, room.location!, signal, room.name,
                    nearbyRoomAnnotations(room.location!, annotations, floorPlan), { preservePlanDetails: true, fullPlan: true, uploadMaxSide: 1400,
                        furnitureMarks, camera, cameraDetail: camera && { roomName: room.name, view: cameraHeading(camera) } });
                return { id: fullPlanReferenceId, name: "完整户型", dataUrl, type: "image/jpeg" };
            };
            const assertManualCurrent = async (key: string, checkSignal: AbortSignal) => {
                const latestDrawing = await loadProjectCadDrawing(projectId);
                assertCurrentWorkflowProject(checkSignal);
                const latest = roomsForCadDrawing(latestDrawing, workflowStateRef.current.floorPlanId).find(({ id }) => id === room.id);
                if (!latest || manualRoomConditions(latest, latestDrawing).key !== key) {
                    throw new Error("房间或参考图已变化，请重新准备生图输入。");
                }
            };
            const recognitionCurrent = (value: Room) => hasCurrentRoomLayout(value, floorPlanId)
                && (value.layoutAnalysis?.cadRevision === undefined || value.layoutAnalysis.cadRevision === roomCadRevision(drawing, value, floorPlanId));
            const generationInventory = (value: Room, imageLayout: boolean) => {
                if (value.furniturePlanSource === "ai" && (value.furnitureNeedsReview || value.layoutAnalysis && !recognitionCurrent(value))) return;
                return generationRoomFurniture(value, floorPlan, imageLayout, variant ? undefined : roomPromptRequirements(style, value));
            };
            const savedMatches = (items: Room["furniturePlan"], references: { id: string; name: string }[], source: Room["furniturePlanSource"]): RoomFurnitureMatch[] =>
                (items ?? []).map(({ reference, ...item }) => {
                    const picture = reference && references.find(({ id }) => id === reference.assetId);
                    return { ...item, reference: picture ? { assetId: picture.id, name: picture.name, source: "manual" } : undefined,
                        issue: reference === null ? "已设为不使用商品图" : source === "manual" ? "采用已保存的家具布局" : "按图面识别" };
                });
            const structureForPrompt = (value: Room, camera: RoomCamera | undefined, marked: boolean, hasPlanImage = true,
                hiddenWindows?: ReadonlySet<number>) =>
                value.layoutAnalysis?.structureEdges?.length
                    ? roomBoundaryText(value, floorPlan, getFloorPlanAnnotations(roomsRef.current, floorPlanId).filter(({ id }) => id !== value.id), marked, camera, hasPlanImage, hiddenWindows)
                    : [hasPlanImage ? cameraSpaceText(value, camera, floorPlan, perspectiveFrame) : "",
                        roomBoundaryText(value, floorPlan, [], marked, camera, hasPlanImage)].filter(Boolean).join("\n");
            const markedFurnitureText = (items: Room["furniturePlan"], marks: ReturnType<typeof roomFurnitureMarks>, number: number,
                camera: RoomCamera | undefined, matches: RoomFurnitureMatch[], frame: RoomFrame = perspectiveFrame) => [
                roomFurnitureStyleText(items, marks, number, matches),
                markedFurnitureRelations(items ?? [], marks, room.location!, floorPlan, camera, frame),
            ].filter(Boolean).join("\n");
            const makeManualPrompt = (layoutRoom: Room, recognizedFurniture: Room["furniturePlan"], references: RoomGenerationPreview["references"], camera?: RoomCamera,
                notes?: { localId?: string; perspectiveId?: string; space?: string; furniture?: string; markedLayout?: string; matches?: RoomFurnitureMatch[]; hasCadStructure?: boolean; frame?: string; hasStructuredFurniture?: boolean; projection?: BitmapFrame }) => {
                const localIndex = references.findIndex(({ id }) => id === notes?.localId);
                const fullIndex = references.findIndex(({ id }) => id === fullPlanReferenceId);
                const planIndex = localIndex >= 0 ? localIndex : fullIndex;
                const perspectiveNumber = references.findIndex(({ id }) => id === notes?.perspectiveId) + 1;
                const hasPerspective = perspectiveNumber > 0;
                const birdseyeNumber = references.findIndex(({ id }) => id === overviewId) + 1;
                const bounds = roomLocationBounds(room.location!);
                const hasPlanImage = planIndex >= 0;
                const fromImage = hasPlanImage && !notes?.hasStructuredFurniture && !notes?.hasCadStructure && !layoutRoom.layoutAnalysis?.cadRevision;
                const textCamera = camera ? [
                    roomReferenceCameraPrompt(camera, floorPlan, planIndex + 1, perspectiveNumber,
                        birdseyeNumber ? { number: birdseyeNumber, bounds } : undefined),
                    hasPlanImage && "只通过图上可辨认的开口呈现相邻空间，保留遮挡后方的墙段。",
                    notes?.frame || (!fromImage && !notes?.hasStructuredFurniture && roomFurnitureInCameraText(recognizedFurniture, camera, floorPlan, perspectiveFrame, bounds)),
                ].filter(Boolean).join("\n") : "在目标房间内从可站立的空间水平取景。";
                const referenceNotes = references.map(({ id, name }, index) => {
                    const bindings = notes?.matches;
                    const bound = bindings?.filter((item) => item.reference?.assetId === id) ?? [];
                    const items = bound.map((item) => {
                        const { category, relativePosition } = item;
                        if (item.planMark) return item.planMark + " " + category;
                        const ambiguous = bindings?.some((other) => other.category === category
                            && (other.relativePosition !== relativePosition || other.reference?.assetId !== id));
                        return ambiguous ? category + "（" + relativePosition + "）" : category;
                    });
                    const role = id === room.cameraReferenceAssetId ? name + "。" + cameraAppearanceRole(localIndex >= 0 ? localIndex + 1
                        : fullIndex >= 0 ? fullIndex + 1 : undefined, perspectiveNumber || undefined, birdseyeNumber || undefined)
                        : id === notes?.localId ? name + "。红点和箭头标出机位与中轴。标注的墙段、开放口及家具占地优先于原符号。"
                        : id === fullPlanReferenceId ? "完整标注户型。蓝线标出目标房间，" + (localIndex < 0
                            ? "以蓝线内可辨的墙、门窗、开口和家具确定布局。" + (camera ? "红点和箭头标出固定站位及画面中轴。" : "")
                            : "用全图核对相邻空间及真实开口。")
                        : id === notes?.perspectiveId ? name + (name.includes("家具取景底稿")
                            ? "。按眼平画幅、家具入画和遮挡渲染。底稿只表达家具，" + (hasPlanImage ? "墙体与开口按平面图还原。" : "墙体与开口保留其他已知依据。")
                            : hasPlanImage
                            ? "。按底稿可见的墙面转折、窗型、家具轮廓和遮挡渲染。家具高度、颜色和分件为示意，缺失处用标注户型核对。"
                            : "。以这张眼平底稿确定构图、画幅和遮挡，家具和墙窗按下文能确认的布局与其他参考图还原。")
                        : id === overviewId ? (overviewCrop ? "该房间的鸟瞰局部。" : "全屋鸟瞰，定位同一房间。")
                            + (hasPlanImage ? "参考家具外形、材质和色彩。墙、开口与家具位置按户型。" : hasPerspective
                                ? "参考家具外形、材质和色彩，空间按眼平底稿和布局说明还原。" : "依此核对墙、开口、家具位置、形状和材质。")
                            + (hasPerspective ? "照片构图和家具遮挡按眼平底稿。" : "照片取景、画面左右和裁切按上述机位。")
                        : items.length ? `用于${[...new Set(items)].join("、")}的实物款式。数量和位置按本房间家具清单。`
                        : name + "。参考外观、色彩和材质，家具摆位按本房间布局。";
                    return "第" + (index + 1) + "张 · " + role;
                });
                const windows = hasPerspective && fromImage ? notes?.projection?.windows : undefined;
                const recognizedSpace = hasPlanImage && recognitionCurrent(layoutRoom) && !notes?.hasCadStructure ? structureForPrompt(layoutRoom, camera,
                    !layoutRoom.useFloorPlanLayout && !layoutRoom.layoutAnalysis?.cadRevision, true, windows?.hidden) : undefined;
                const space = [notes?.space, recognizedSpace].filter(Boolean).join("\n");
                const requirements = roomPromptRequirements(style, layoutRoom);
                return roomPromptSections({
                    task: `生成「${room.name}」的眼平室内效果图。` + (hasPerspective ? "将眼平底稿渲染为真实室内照片，保留构图和透视。" : "保留原有门窗、墙体、开口和家具位置。家具可随固定机位被遮挡或出画。"),
                    referenceNotes, camera: textCamera,
                    space,
                    furniture: notes?.markedLayout || [notes?.furniture || (camera && !hasPlanImage
                        ? roomFurnitureCameraLayoutText(recognizedFurniture, layoutRoom, floorPlan, perspectiveFrame, camera)
                        : camera && recognizedFurniture
                            ? eyeLevelLayoutText(recognizedFurniture, layoutRoom, floorPlan, perspectiveFrame, camera)
                            : hasPlanImage ? roomFurniturePlanText(recognizedFurniture) : roomFurnitureTypesText(recognizedFurniture)),
                        roomFurnitureStyleText(recognizedFurniture, [], undefined, undefined, hasPlanImage),
                        fromImage && recognizedFurniture?.length && "按清单保留各件家具的相对位置，风格用于款式与材质。",
                        !notes?.hasStructuredFurniture && editedInventoryText(layoutRoom)].filter(Boolean).join("\n"),
                    requirements, photography: roomPhotographyText(layoutRoom, requirements, Boolean(birdseyeNumber),
                        Boolean(hasPerspective && notes?.projection?.adjacentWindowPoints?.length)
                            || hasPlanImage && recognitionCurrent(layoutRoom) && Boolean(layoutRoom.layoutAnalysis?.structureEdges?.some((edge) => edge.kind === "window" || edge.kind === "glazing")),
                        windows?.allHidden),
                });
            };
            if (manual && !usesLocalPlan && !usesPerspective) {
                const camera = getRoomCamera(room, floorPlanId);
                const imageLayout = !room.useFloorPlanLayout && !room.layoutAnalysis?.cadRevision;
                const inventory = generationInventory(room, imageLayout);
                const marks = imageLayout && usesFullPlan ? roomFurnitureMarks(inventory, room.location, floorPlan) : [];
                const appearancePromise = startRoomAppearanceDrafts(appearanceInputFurniture(inventory, marks),
                    roomPromptRequirements(style, room), projectId, room.id, signal);
                const references = (await Promise.all([
                    usesFullPlan ? prepareFullPlan(camera, [...marks, ...(imageLayout && recognitionCurrent(room)
                        ? roomStructureMarks(room.layoutAnalysis?.structureEdges, room.layoutAnalysis?.openingEdits, floorPlan) : [])]) : undefined,
                    overviewId ? readAdoptedBirdseye(overviewId) : undefined,
                    ...manual.assetIds.filter((id) => id !== room.cameraReferenceAssetId).map(async (id) => {
                        const { asset, dataUrl } = await readProjectPicture(id);
                        return { id, name: asset.name, dataUrl, type: asset.mimeType };
                    }),
                    room.cameraReferenceAssetId ? (async () => {
                        const { asset, dataUrl } = await readProjectPicture(room.cameraReferenceAssetId!);
                        return { id: asset.assetId, name: `历史外观参考 · ${asset.name}`, dataUrl, type: asset.mimeType };
                    })() : undefined,
                ])).filter((reference): reference is RoomGenerationPreview["references"][number] => Boolean(reference));
                const structuralReferenceIds = usesFullPlan ? [fullPlanReferenceId] : [];
                const birdseyeOnly = overviewId && references.length === 1 ? true : undefined;
                const appearance = await appearancePromise;
                const matches = mergeAppearanceDrafts(labelFurnitureMatches(savedMatches(inventory, references, room.furniturePlanSource), marks), appearance.matches);
                const { warning } = appearance;
                await assertManualCurrent(manual.key, signal);
                return await publish({ projectId, roomId: room.id, key: manual.key, inputKey: manual.inputKey, birdseyeOnly,
                    count: imageCount, birdseyeAssetId: overviewId, perspectiveUnavailable: false,
                    structuralReferenceIds,
                    settings: { model: imageConfig.model, quality: imageConfig.quality, size: imageConfig.size, background: imageConfig.background,
                        ...(imageComplexity(imageConfig.model, imageSettings.complexity) ? { complexity: imageComplexity(imageConfig.model, imageSettings.complexity) } : {}) },
                    prompt: makeManualPrompt(room, inventory, references, camera, { matches,
                        markedLayout: marks.length ? markedFurnitureText(inventory, marks, 1, camera, matches, perspectiveFrame) : undefined }),
                    matchingWarning: warning,
                    references, furnitureMatches: matches, camera,
                    ...(room.cameraReferenceAssetId ? { cameraReferenceAssetId: room.cameraReferenceAssetId } : {}),
                    archiveReferenceIds: [...structuralReferenceIds, ...(overviewId ? [overviewId] : [])],
                    sourceAssetIds: [...new Set([floorPlan.assetId, ...(overviewId ? [overviewId] : []), ...manual.assetIds, ...(room.cameraReferenceAssetId ? [room.cameraReferenceAssetId] : [])])],
                    assertCurrent: (checkSignal) => assertManualCurrent(manual.key, checkSignal),
                }, room);
            }
            const planRevision = getPlanRevision(room);
            const planEntities = planRevision ? getPlanEntities(room) : [];
            if (room.useFloorPlanLayout && !planEntities.length) throw new Error("当前房间没有可用的 2D 布置。请完善布置，或关闭“使用 2D 平面布置生图”。");
            const calibratedPlanUnit = scaleOf(currentPlanLayout?.calibration);
            const planUnit = calibratedPlanUnit ?? 1;
            const boundaryKey = (boundaries: Map<string, RoomLocation>) => JSON.stringify([...boundaries].sort(([a], [b]) => a.localeCompare(b)));
            const currentBoundaryKey = boundaryKey(cadRoomBoundaries(drawing, floorPlanId));
            if (boundaryKey(cadBoundariesRef.current) !== currentBoundaryKey) throw new Error("CAD 房间边界已更新，请重新核对生图输入。");
            const cadRevision = roomCadRevision(drawing, room, floorPlanId);
            const cadRoomLinks = cadRevision ? drawing?.roomLinks?.filter(({ roomId }) => roomId === room.id) : undefined;
            const hasLinkedCadWalls = Boolean(cadRoomLinks?.some(({ role }) => role === "wall"));
            const adoptedOverviewId = latestBirdseye(drawing).adoptedId;
            const usePerspectiveDraft = usesPerspective ?? roomPerspectiveEnabled(room, floorPlanId, Boolean(planRevision) || hasLinkedCadWalls);
            const cadProductIds = cadFurnitureProductIds(manual ? undefined : cadRoomLinks);
            const cadProducts = new Map(drawing?.furnitureProducts?.filter(({ catalogId }) => cadProductIds.has(catalogId))
                .map((product) => [cadFurnitureReferenceId(product.catalogId), product] as const));
            if (cadProducts.size !== cadProductIds.size) throw new Error("已绑定的 CAD 家具缺少商品图，请在 CAD 工作台重新绑定。");
            const assertCadCurrent = async (signalForCheck = signal) => {
                const current = await loadProjectCadDrawing(projectId);
                assertCurrentWorkflowProject(signalForCheck);
                if (latestBirdseye(current).adoptedId !== adoptedOverviewId) {
                    if (current?.revision !== drawing?.revision) setStoredCad({ projectId, drawing: current });
                    throw new Error("当前采用的全屋鸟瞰已变化，请重新核对生图输入。");
                }
                if (current?.revision !== drawing?.revision
                    && (roomCadRevision(current, room, floorPlanId) !== cadRevision || boundaryKey(cadRoomBoundaries(current, floorPlanId)) !== currentBoundaryKey)) {
                    setStoredCad({ projectId, drawing: current });
                    throw new Error("项目 CAD 图纸已更新，请重新核对生图输入。");
                }
            };
            let cadNotice: string | undefined;
            if (cadRevision) setWorkingDetail(`正在读取${room.name}的 CAD 图元…`);
            const cadStructure = drawing && cadRoomLinks?.length ? await import("./cad-room-structure")
                .then(async ({ readCadRoomStructure }) => {
                    const structure = await readCadRoomStructure(drawing, room.id, room.location!, floorPlan, signal).catch((cause: unknown) => {
                        signal.throwIfAborted();
                        cadNotice = cause instanceof Error ? cause.message : "无法读取 CAD 房间结构。";
                        return undefined;
                    });
                    if (structure?.issues.length) cadNotice = structure.issues.join(" ");
                    const furnitureIds = new Set(structure?.layout.entities.flatMap((entity) => entity.kind === "furniture" ? [entity.id] : []));
                    if (!planOnly && cadRoomLinks.some((link) => link.role === "furniture" && link.catalogId && !furnitureIds.has(`cad-furniture-${link.handle}`))) {
                        throw new Error(`无法使用已绑定商品的 CAD 家具，请核对图元和房间范围。${cadNotice ?? ""}`);
                    }
                    return structure;
                }) : undefined;
            const knownCamera = getRoomCamera(room, floorPlanId);
            const hasCadFurniture = Boolean(cadStructure?.layout.entities.some(({ kind }) => kind === "furniture"));
            const hasCadWalls = Boolean(cadStructure?.layout.entities.some(({ kind }) => kind === "wall"));
            const useCadWallsInPerspective = hasCadWalls && !cadStructure?.unresolvedOpenings;
            const estimatePerspective = usePerspectiveDraft && !planRevision && !useCadWallsInPerspective;
            const hasSavedGeometry = Boolean(room.layoutAnalysis?.structureEdges?.length
                || room.layoutAnalysis?.openingEdits?.length
                || room.layoutAnalysis?.perspective?.boundaries.length
                || room.layoutAnalysis?.perspective?.furniture.length);
            const currentGeometry = recognitionCurrent(room) && hasSavedGeometry
                && (!estimatePerspective || room.layoutAnalysis?.perspectiveVersion === roomPerspectiveVersion);
            const needsPerspectiveAnalysis = estimatePerspective && !currentGeometry
                && (explicitPerspective || !knownCamera || room.furniturePlan === undefined && !localPreparationOnly);
            const cadFurnitureOnly = hasCadFurniture && !hasCadWalls;
            let layoutAnalysisTimedOut = false;
            let layoutRecognitionNotice: string | undefined;
            let perspectiveNotice: string | undefined;
            if (localPreparationOnly && (!knownCamera || useAiMatching || room.furnitureNeedsReview)) return;
            if (localPreparationOnly && estimatePerspective && !currentGeometry && room.furniturePlan === undefined) return;
            analyzingLayout = true;
            const hasDesignInputs = hasCadFurniture || room.furniturePlan !== undefined || Boolean(room.designPrompt?.trim());
            const reuseManualLayout = Boolean((manual || currentGeometry && room.furniturePlan !== undefined)
                && (!estimatePerspective || room.layoutAnalysis?.perspectiveVersion === roomPerspectiveVersion));
            let layoutRoom = layoutAnalysisTimedOut || (knownCamera && !needsPerspectiveAnalysis && !room.furnitureNeedsReview
                && (planRevision || cadRoomLinks?.length && hasDesignInputs || reuseManualLayout)) ? room
                : await ensureRoomLayout(room, signal, false, estimatePerspective).catch((cause: unknown) => {
                assertCurrentWorkflowProject(signal);
                const timedOut = cause instanceof InteriorRoomLayoutTimeout;
                if (!knownCamera || (knownCamera.origin === "ai" && !isRoomCameraAxisAligned(knownCamera))
                    || (!timedOut && !needsPerspectiveAnalysis)
                    || (!needsPerspectiveAnalysis && room.furniturePlan && roomFurniturePlanValidationError(room.furniturePlan))) throw cause;
                layoutAnalysisTimedOut = timedOut;
                if (needsPerspectiveAnalysis) perspectiveNotice = cause instanceof Error ? cause.message : "暂未取得当前机位的透视线稿。";
                return room;
            });
            analyzingLayout = false;
            const camera = getRoomCamera(layoutRoom, floorPlanId);
            if (!camera) throw new Error("没有可用的拍摄方向，请在户型图上画箭头后重试。");
            const cadLinework = usesLocalPlan && drawing && cadRevision ? await import("./cad-room-linework")
                .then(({ readCadRoomLinework }) => readCadRoomLinework(drawing, room.location!, floorPlan, signal, camera))
                .catch((cause: unknown) => {
                    signal.throwIfAborted();
                    cadNotice = [cadNotice, cause instanceof Error ? cause.message : "无法读取 CAD 局部线稿。"].filter(Boolean).join(" ");
                    return undefined;
                }) : undefined;
            const cadMeasurements = !planRevision && (cadLinework || cadStructure) ? cadRoomData(
                cadStructure?.layout, cadRoomLinks ?? [], room.location, floorPlan,
                cadLinework?.coordinateScale ?? cadStructure!.unit, cadLinework?.coordinateUnit ?? "mm", cadLinework,
            ) : undefined;
            const cadNotes = cadMeasurements ? cadRoomDataPrompt(cadMeasurements, room.location, floorPlan,
                usesLocalPlan ? cadLinework ? "cad" : "layout" : "unmarked", camera) : undefined;
            let cadReferenceImage: string | undefined;
            const isStaleCadAnalysis = (analyzedRoom: Room) => analyzedRoom.layoutAnalysis?.cadRevision !== undefined
                && analyzedRoom.layoutAnalysis.cadRevision !== cadRevision;
            const staleFurniture = layoutRoom.furniturePlanSource === "ai" && isStaleCadAnalysis(layoutRoom);
            const missingCadFurniture = cadLinework && !hasCadFurniture && !cadLinework.furniture.length
                && (layoutRoom.furniturePlan === undefined || staleFurniture);
            if (missingCadFurniture && drawing?.floorPlanCrop?.sourceHandles) {
                layoutRecognitionNotice = "本版 CAD 暂无可确认的家具条目，本次按局部线稿处理。可在 CAD 中关联家具图元后再生成。";
            }
            if (manual && !estimatePerspective && cadLinework && cadRevision && missingCadFurniture && !drawing?.floorPlanCrop?.sourceHandles) {
                if (localPreparationOnly) return;
                const croppedCamera = {
                    ...camera,
                    start: cadLinework.toReferencePoint(camera.start),
                    end: cadLinework.toReferencePoint(camera.end),
                };
                const withinCrop = isRoomCameraValid(croppedCamera);
                const analysisSignal = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
                try {
                    if (withinCrop) cadReferenceImage = cadLinework.createReference(camera);
                    layoutRoom = await ensureRoomLayout(layoutRoom, analysisSignal, true, false, {
                        crop: cadReferenceImage ? {
                            imageDataUrl: cadReferenceImage,
                            imageAspect: cadLinework.imageAspect,
                            points: room.location.points.map(cadLinework.toReferencePoint),
                            camera: croppedCamera,
                        } : undefined,
                        revision: cadRevision,
                        assertCurrent: assertCadCurrent,
                    });
                } catch {
                    signal.throwIfAborted();
                    await assertCadCurrent();
                    layoutRecognitionNotice = analysisSignal.aborted
                        ? "家具识别超过 30 秒，本次按平面参考图生成。"
                        : "家具识别未完成，本次按平面参考图生成。";
                }
            }
            const hasStructuredFurniture = Boolean(planRevision || hasCadFurniture);
            const imageLayout = !hasStructuredFurniture && !cadLinework && !cadRevision;
            const furniturePlan = generationInventory(layoutRoom, imageLayout);
            const planMarks = imageLayout && (usesLocalPlan || usesFullPlan) ? roomFurnitureMarks(furniturePlan, room.location, floorPlan) : [];
            const structureMarks = imageLayout && recognitionCurrent(layoutRoom)
                ? roomStructureMarks(layoutRoom.layoutAnalysis?.structureEdges, layoutRoom.layoutAnalysis?.openingEdits, floorPlan) : [];
            const roomPrompt = layoutRoom.designPrompt ?? (planOnly || planRevision || imageLayout ? layoutRoom.brief
                : roomDesignPromptDraft(cadStructure ? { ...layoutRoom, layoutAnalysis: undefined,
                    ...(hasCadFurniture ? { furniturePlan: undefined } : {}) } : layoutRoom));
            const designDirection = variant
                ? `方案：${variant.name}。风格：${variant.style}。搭配：${variant.prompt}。`
                : style.trim() ? `全屋风格：${style}。` : "";
            const requirements = [designDirection, roomPrompt.trim()].filter(Boolean).join("\n\n");
            const flatFurniture = !hasStructuredFurniture ? furniturePlan : undefined;
            const identifiedFurniture = [imageLayout && flatFurniture ? eyeLevelLayoutText(flatFurniture, layoutRoom, floorPlan, perspectiveFrame, camera) : roomFurniturePlanText(flatFurniture),
                !hasStructuredFurniture && editedInventoryText(layoutRoom)].filter(Boolean).join("\n");
            const flatFurnitureText = identifiedFurniture && cadLinework?.furniture.length
                ? `以下名称用于核对同一批平面对象，轮廓重合的条目只摆放一次。\n${identifiedFurniture}`
                : identifiedFurniture;
            const hasPlanImage = usesLocalPlan || usesFullPlan;
            const describeReferenceFurniture = (items: Room["furniturePlan"], layout: RoomFurnitureMatch[]) => hasPlanImage ? flatFurnitureText
                : roomFurnitureCameraLayoutText(items, layoutRoom, floorPlan, perspectiveFrame, camera)
                    || (items?.length ? roomFurnitureTypesText(items) : layout.map(({ category }) => category).join("\n"));
            const manualAfterAnalysis = manual && manualRoomConditions(layoutRoom, drawing);
            const inputKey = manualAfterAnalysis?.inputKey ?? roomKey(layoutRoom, referenceAssetIds, currentPlanLayout, cadRevision ?? null, overviewId);
            const annotations = getFloorPlanAnnotations(roomsRef.current, floorPlanId).filter(({ id }) => id !== room.id);
            const annotationKey = JSON.stringify(annotations);
            const nearbyAnnotations = nearbyRoomAnnotations(room.location, annotations, floorPlan);
            const assertRoomCurrent = (signalForCheck = signal) => {
                assertCurrentWorkflowProject(signalForCheck);
                const latest = roomsRef.current.find((item) => item.id === room.id);
                const current = workflowStateRef.current;
                const latestLayout = current.floorPlanLayouts?.find((layout) => layout.floorPlanId === current.floorPlanId);
                if (!latest || current.floorPlanId !== floorPlanId || current.style !== style
                    || Boolean(latest.useFloorPlanLayout) !== Boolean(room.useFloorPlanLayout)
                    || (manualAfterAnalysis ? manualRoomConditions(latest, drawing).key !== manualAfterAnalysis.key
                        : roomPerspectiveEnabled(latest, floorPlanId, Boolean(planRevision) || hasLinkedCadWalls) !== usePerspectiveDraft)
                    || roomKey(latest, current.referenceAssetIds ?? [], latestLayout, cadRevision ?? null, overviewId) !== inputKey
                    || JSON.stringify(getFloorPlanAnnotations(roomsRef.current, floorPlanId).filter(({ id }) => id !== room.id)) !== annotationKey) {
                    throw new Error("房间设计条件已变化，已停止后续生成，请重新发起。");
                }
            };
            const selectedFurniture: InteriorFurnitureReference[] = [];
            const variantProducts = execution?.variantProducts ?? furnitureSearchResultsForRequestRef.current.get(room.id);
            const variantItems = (variant?.catalogIds ?? []).map((catalogId) => {
                const item = variantProducts?.get(catalogId);
                if (!item) throw new Error(`方案“${variant!.name}”引用了尚未为本房间检索到的家具 ${catalogId}，未开始生图。`);
                return item;
            });
            for (const item of variantItems) {
                const { reference } = await importFurnitureItem(item, controller.signal);
                selectedFurniture.push(reference);
            }
            const lockedIds = new Set(furniturePlan?.flatMap(({ reference }) => reference ? [reference.assetId] : []));
            const projectFurniture = projectFurnitureReferences(roomsRef.current);
            const roomReferenceIds = ordinaryRoomReferenceIds(
                variant ? room.referenceAssetIds.filter((id) => lockedIds.has(id) || !room.furnitureReferences?.some((item) => item.assetId === id))
                    : room.referenceAssetIds, room.cameraReferenceAssetId);
            const selectedIds = ordinaryRoomReferenceIds((manual?.assetIds ?? [...new Set([...roomReferenceIds, ...selectedFurniture.map((item) => item.assetId)])])
                .filter((id) => id !== floorPlan.assetId && id !== overviewId), room.cameraReferenceAssetId);
            const count = fromAssistant ? 1 : imageCount;
            const locationReferenceId = `room-location-${room.id}`;
            const perspectiveReferenceId = `room-perspective-${room.id}`;
            const layoutReferenceId = `room-layout-${room.id}`;
            const readPicture = async (id: string) => {
                const product = cadProducts.get(id);
                if (!product) return readProjectPicture(id);
                const mimeType = cadFurnitureProductMime(product.imageDataUrl);
                if (!mimeType) throw new Error(`家具商品 ${product.catalogId} 的图片无效，请重新绑定。`);
                const ext = mimeType === "image/jpeg" ? "jpg" : mimeType.slice("image/".length);
                return { asset: { assetId: id, name: `${product.catalogId}-${product.name}.${ext}`, mimeType }, dataUrl: product.imageDataUrl };
            };
            let frameVisibility: RoomFrameVisibility | undefined;
            const rememberFrame = (visibility: RoomFrameVisibility) => { frameVisibility = visibility; };
            const perspectiveEntities = planRevision ? planEntities : useCadWallsInPerspective ? cadStructure?.layout.entities : undefined;
            const perspectiveUnit = planRevision ? calibratedPlanUnit : cadStructure?.unit;
            const hasPerspectiveWalls = perspectiveEntities?.some(({ kind }) => kind === "wall");
            let projected: BitmapFrame | undefined;
            let finishGuide: ((matches: RoomFurnitureMatch[]) => string | undefined) | undefined;
            let furnitureOnlyGuide = false;
            let perspectiveRenderMs: number | undefined;
            // Use the same local wall correction for the image and its description.
            // Keep the stored room, candidate keys and adopted results untouched.
            let guideRoom = layoutRoom;
            if (imageLayout && estimatePerspective && layoutRoom === room && recognitionCurrent(layoutRoom) && layoutRoom.layoutAnalysis) {
                const analysis = await checkCachedRoomWalls(floorPlan.url, room.location, layoutRoom.layoutAnalysis, signal);
                if (analysis !== layoutRoom.layoutAnalysis) guideRoom = { ...layoutRoom, layoutAnalysis: analysis };
            }
            const drawPerspective = async () => {
                if (!usePerspectiveDraft) return;
                setWorkingDetail(`正在绘制${room.name}的透视底稿…`);
                if (perspectiveEntities && hasPerspectiveWalls && perspectiveUnit) {
                    const { createFloorPlanPerspectiveDraft } = await import("./floor-plan-editor/perspective");
                    const started = performance.now();
                    const draft = createFloorPlanPerspectiveDraft(perspectiveEntities, perspectiveUnit, room.location!, camera, floorPlan, perspectiveFrame, signal, rememberFrame);
                    perspectiveRenderMs = performance.now() - started;
                    return draft;
                }
                if (estimatePerspective) {
                    const perspective = bitmapGuideGeometry(recognitionCurrent(guideRoom) ? guideRoom : { ...guideRoom, layoutAnalysis: undefined },
                        furniturePlan, room.location!, floorPlan);
                    const started = performance.now();
                    const adjacent = imageLayout && recognitionCurrent(layoutRoom)
                        ? await readAdjacentView(room.location!, camera, perspective, floorPlan, perspectiveFrame, signal, layoutRoom.layoutAnalysis?.openingEdits)
                        : [];
                    const surfaces = guideSurfaces(designDirection, roomPrompt);
                    const guide = createRoomPerspectiveGuide(room.location!, camera, perspective, floorPlan, perspectiveFrame, adjacent, surfaces);
                    if (guide) {
                        perspectiveRenderMs = performance.now() - started;
                        furnitureOnlyGuide = !guide.visibleStructure;
                        if (furnitureOnlyGuide) {
                            perspectiveNotice = hasPlanImage
                                ? "当前机位未确认墙窗，已省略透视底稿，按标注户型图取景。"
                                : "家具取景底稿只表示家具和机位，墙窗位置尚未确认。";
                            // Only an attached guide may hide inventory rows, crop plan
                            // labels, or supply framing instructions to the image model.
                            if (hasPlanImage) return;
                        }
                        if (imageLayout) {
                            const edges = recognitionCurrent(guideRoom) ? guideRoom.layoutAnalysis?.structureEdges : undefined;
                            const first = bitmapFrame(perspective, guide, planMarks, furniturePlan ?? [], edges);
                            projected = first;
                            finishGuide = matches => {
                                const styled = withMatchedFinishes(perspective, furniturePlan ?? [], planMarks, matches);
                                if (!styled) return;
                                const start = performance.now();
                                let refined: ReturnType<typeof createRoomPerspectiveGuide>;
                                try {
                                    refined = createRoomPerspectiveGuide(room.location!, camera, styled, floorPlan, perspectiveFrame, adjacent, surfaces);
                                } catch {
                                    signal.throwIfAborted();
                                    return;
                                } finally {
                                    perspectiveRenderMs = (perspectiveRenderMs ?? 0) + (performance.now() - start);
                                }
                                // All reference images and F numbers were prepared against
                                // the first pass. Never trade a changed sightline for styling.
                                if (!refined || refined.visibleStructure !== guide.visibleStructure
                                    || JSON.stringify(refined.panes) !== JSON.stringify(guide.panes)
                                    || refined.visibleFurniture.size !== guide.visibleFurniture.size
                                    || [...guide.visibleFurniture.keys()].some(i => !refined.visibleFurniture.has(i))) return;
                                const next = bitmapFrame(styled, refined, planMarks, furniturePlan ?? [], edges);
                                if (next.text !== first.text) return;
                                return refined.dataUrl;
                            };
                        }
                        return guide.dataUrl;
                    }
                    perspectiveNotice ??= "当前机位没有可绘制的墙线或家具轮廓。请核对机位，或重新识别布局。";
                } else if (planRevision && !calibratedPlanUnit) {
                    perspectiveNotice = "请先在 2D 平面布置中校准户型比例。";
                } else if (planRevision && !hasPerspectiveWalls) {
                    perspectiveNotice = "当前房间的 2D 布置没有可用于透视底稿的墙体。";
                }
            };
            const layoutForReference = planRevision && currentPlanLayout ? { ...currentPlanLayout, entities: planEntities } : cadStructure?.layout;
            const mergeLocalPlan = usesLocalPlan && Boolean(manual || overviewId);
            const perspectiveTask = drawPerspective().catch((cause) => {
                signal.throwIfAborted();
                perspectiveNotice = cause instanceof Error ? cause.message : undefined;
                return undefined;
            });
            const preferNumberedCad = cadLinework && (mergeLocalPlan || cadStructure?.unresolvedOpenings);
            const layoutReferenceTask = usesLocalPlan && layoutForReference?.entities.length && !preferNumberedCad ? import("./floor-plan-editor/png").then(({ roomPlanReference }) =>
                    roomPlanReference(layoutForReference, floorPlan.url, { name: room.name, location: room.location!, camera, frame: perspectiveFrame },
                        signal, mergeLocalPlan ? 0.6 : undefined)) : Promise.resolve(undefined);
            // Bitmap projection determines which furniture labels the model should see.
            // CAD and unmarked full plans can still be prepared in parallel.
            if (imageLayout && estimatePerspective) await perspectiveTask;
            const visiblePlanMarks = framePlanMarks(planMarks, projected);
            const planLabelsForImage = [...visiblePlanMarks, ...structureMarks];
            const appearancePromise = startRoomAppearanceDrafts(appearanceInputFurniture(furniturePlan, visiblePlanMarks),
                manual ? roomPromptRequirements(style, layoutRoom) : requirements, projectId, room.id, signal);
            const readLocationReference = () => cadLinework?.createReference(camera, cadMeasurements ? cadRoomDataMarks(cadMeasurements) : [])
                ?? createRoomLocationReference(floorPlan.url, room.location!, signal, room.name, [], {
                    preservePlanDetails: true, uploadMaxSide: 1600, camera, cropToRoom: true, shortCameraArrow: true,
                    furnitureMarks: usesLocalPlan ? planLabelsForImage : undefined,
                    adjacentWindowPoints: projected?.adjacentWindowPoints, passagePoints: projected?.passagePoints,
                    cameraDetail: { roomName: room.name, view: cameraHeading(camera) },
                });
            const [locationReference, floorPlanReference, pictures, perspectiveReference, layoutReference, birdseyeReference] = await Promise.all([
                usesLocalPlan ? mergeLocalPlan ? layoutReferenceTask.then((plan) => plan ?? readLocationReference()) : readLocationReference() : undefined,
                usesFullPlan ? prepareFullPlan(usesLocalPlan ? undefined : camera, usesLocalPlan ? undefined : planLabelsForImage) : undefined,
                Promise.all(selectedIds.map(readProjectPicture)),
                perspectiveTask,
                layoutReferenceTask,
                overviewId ? readAdoptedBirdseye(overviewId) : undefined,
            ]);
            assertRoomCurrent();
            for (const product of selectedFurniture) projectFurniture.set(product.assetId, product);
            const productReferences = selectedIds.flatMap((id) => {
                const product = projectFurniture.get(id);
                return product ? [product] : [];
            });
            const matchKey = roomFurnitureMatchKey(manualAfterAnalysis?.key ?? inputKey, selectedIds, assetTags, projectFurniture, useAiMatching);
            const existingMatch = furnitureMatchPreview?.key === matchKey && furnitureMatchPreview.requirements === requirements
                && !furnitureMatchPreview.error && !furnitureMatchPreview.catalogUnavailable
                && furnitureMatchPreview.items.every((item) => !item.reference || findAsset(item.reference.assetId))
                ? furnitureMatchPreview : undefined;
            const furnitureEntities = planRevision ? planEntities : cadStructure?.layout.entities ?? [];
            const furnitureUnit = planRevision ? planUnit : cadStructure?.unit ?? cadLinework?.unit ?? planUnit;
            const measuredFrame = perspectiveReference && (layoutReference || cadLinework) ? frameVisibility : undefined;
            const planLabels = planFurnitureLabels(furnitureEntities);
            const hiddenFurniture = new Set(furnitureEntities.flatMap((entity) =>
                measuredFrame && entity.kind === "furniture" && !measuredFrame.has(entity.id) ? [planLabels.get(entity.id)!] : []));
            const layoutFurniture: RoomFurnitureMatch[] = furnitureEntities.flatMap((entity) => {
                if (entity.kind !== "furniture") return [];
                const direction = entity.angle * Math.PI / 180;
                const horizontal = Math.sin(-direction), vertical = Math.cos(direction);
                const bearing = Math.abs(horizontal) > Math.abs(vertical) ? horizontal < 0 ? "左" : "右" : vertical < 0 ? "上" : "下";
                const product = manual ? undefined : entity.product;
                const category = planLabels.get(entity.id) ?? entity.name;
                const cadProduct = product && cadProducts.get(product.assetId);
                const asset = product && !cadProduct ? findAsset(product.assetId) : undefined;
                if (product && !cadProduct && !asset) throw new Error(`平面家具「${category}」的商品参考图已丢失，请重新绑定。`);
                const seatView = planSeatView(entity, camera, floorPlan.width, floorPlan.height);
                return [{ category, count: 1,
                    relativePosition: `${planPositionMm(entity.center, furnitureUnit)}，${planViewPosition(entity.center, camera, floorPlan.width, floorPlan.height)}`,
                    orientation: entity.frontUnknown ? "正面未指定，按家具线稿与标注户型辨认"
                        : `正面按符号箭头，主要朝图纸${bearing}，顺时针旋转 ${Math.round(entity.angle * 10) / 10}°（0° 朝图纸下方）${seatView ? `，${seatView}` : ""}`,
                    appearance: `${Math.round(entity.widthMm)} × ${Math.round(entity.depthMm)} mm`,
                    ...(planOnly ? { issue: "按平面图中的家具类型与占地生成" } : {}),
                    ...(product && (cadProduct || asset) ? { reference: {
                        assetId: product.assetId, name: cadProduct ? `${cadProduct.name} · ${cadProduct.catalogId}` : asset!.name,
                        source: "manual" as const, catalogId: product.catalogId, appearance: cadProduct?.variant,
                    } } : {}),
                }];
            });
            const directFurniture: RoomFurnitureMatch[] = cadMeasurements && cadRoomAllowsFurnitureCandidates(cadMeasurements)
                ? cadMeasurements.rows.filter(({ kind, source }) => kind === "furniture" && source === "candidate")
                    .map(({ id, name, point, size }) => ({
                        category: `${id} ${name}`,
                        count: 1,
                        relativePosition: planViewPosition(point, camera, floorPlan.width, floorPlan.height),
                        appearance: size,
                        issue: "CAD 轮廓候选",
                    }))
                : [];
            const usePlanFurniture = Boolean(planRevision) || hasCadFurniture;
            const match = usePlanFurniture || planOnly ? { items: flatFurniture ? savedMatches(flatFurniture,
                pictures.map(({ asset }) => ({ id: asset.assetId, name: asset.name })), layoutRoom.furniturePlanSource)
                : [...layoutFurniture, ...directFurniture], error: undefined }
                : existingMatch ?? await matchRoomFurniture({ ...layoutRoom, furniturePlan }, locationReference, productReferences, pictures, requirements, useAiMatching, signal, Boolean(variant));
            const furnitureMatches = match.items;
            assertRoomCurrent();
            if (!planOnly && !usePlanFurniture && !existingMatch && !variant) setFurnitureMatchPreview({ key: matchKey, requirements, ...match });
            if (match.error && variant) {
                furnitureMatchFailed = true;
                throw new Error(match.error);
            }

            const attachedMarks = usesLocalPlan && layoutReference ? [] : planMarks;
            const labeled = labelFurnitureMatches(furnitureMatches, attachedMarks);
            const hiddenRows = new Set(labeled.filter((item, i) => hiddenFurniture.has(item.category) || projected?.hidden.has(i)));
            const fixedFurniture = labeled.filter((item) => item.category.trim());
            const matchingWarning = match.error || (manual && "catalogUnavailable" in match && match.catalogUnavailable
                ? "家具库补图未完成，已保留可用的匹配结果。" : undefined);
            const useSelectedPictures = Boolean(manual) && (!useAiMatching || Boolean(matchingWarning));
            const shownFurniture = fixedFurniture.filter((item) => !hiddenRows.has(item));
            const visibleAssets = new Set(shownFurniture.flatMap(({ reference }) => reference ? [reference.assetId] : []));
            const visibleProducts = new Set(shownFurniture.flatMap(({ reference }) => reference?.catalogId ? [reference.catalogId] : []));
            const hiddenAssets = new Set<string>();
            const hiddenProducts = new Set<string>();
            for (const { reference } of hiddenRows) {
                if (!reference) continue;
                if (!visibleAssets.has(reference.assetId)) hiddenAssets.add(reference.assetId);
                if (reference.catalogId && !visibleProducts.has(reference.catalogId)) hiddenProducts.add(reference.catalogId);
            }
            const isHiddenProduct = (id: string) => hiddenAssets.has(id) || hiddenProducts.has(projectFurniture.get(id)?.catalogId ?? "");
            const appearance = await appearancePromise;
            const styledFurniture = { matches: mergeAppearanceDrafts(fixedFurniture, appearance.matches), warning: appearance.warning };
            assertRoomCurrent();
            const evidenceFurniture = styledFurniture.matches.map((item, i) => hiddenRows.has(fixedFurniture[i])
                ? { ...item, reference: undefined, designDescription: undefined, issue: "本机位底稿中未露出" } : item);
            const promptFurniture = guidePromptInventory(furniturePlan, attachedMarks, projected?.hidden ?? new Set()).visible;
            const referenceFurnitureText = describeReferenceFurniture(promptFurniture, layoutFurniture);
            const furnitureIds = new Set([
                ...shownFurniture.flatMap((item) => item.reference ? [item.reference.assetId] : []),
                ...(useSelectedPictures || usePlanFurniture || !fixedFurniture.length ? selectedIds : selectedFurniture.map((item) => item.assetId))
                    .filter((id) => !isHiddenProduct(id) && !cadProductIds.has(projectFurniture.get(id)?.catalogId ?? "")),
            ]);
            const fullHomeIds = manual || overviewId ? [] : ordinaryRoomReferenceIds(referenceAssetIds.filter((id) => !isHiddenProduct(id)
                && id !== floorPlan.assetId && (!selectedIds.includes(id) || furnitureIds.has(id))
                && !cadProductIds.has(projectFurniture.get(id)?.catalogId ?? "")), room.cameraReferenceAssetId);
            const referenceIds = ordinaryRoomReferenceIds(manual?.assetIds.filter((id) => !isHiddenProduct(id))
                ?? [...new Set([...furnitureIds, ...fullHomeIds])], room.cameraReferenceAssetId);
            const selectedPictures = new Map(pictures.map((picture) => [picture.asset.assetId, picture]));
            const reference = await Promise.all(referenceIds.map((id) => selectedPictures.get(id) ?? readPicture(id)));
            assertRoomCurrent();
            const localReference = locationReference ? { id: locationReferenceId,
                name: cadLinework ? "CAD 实测线稿与机位" : visiblePlanMarks.length && usesLocalPlan ? "局部户型与机位 · 家具名称标注" : "局部户型与机位 · 布局与取景", dataUrl: locationReference } : undefined;
            const layoutImage = layoutReference ? { id: layoutReferenceId,
                name: mergeLocalPlan ? "局部户型与机位 · 含平面图元" : "局部平面图元与机位", dataUrl: layoutReference } : undefined;
            const perspectiveInput = perspectiveReference ? { id: perspectiveReferenceId,
                name: furnitureOnlyGuide ? "家具取景底稿" : estimatePerspective ? "户型透视底稿 · 墙体与家具位置" : cadStructure ? "CAD 结构透视底稿" : "2D 布置透视底稿",
                dataUrl: finishGuide?.(evidenceFurniture) ?? perspectiveReference } : undefined;
            const structuralReferences = [
                ...(perspectiveInput ? [perspectiveInput] : []),
                ...(usesLocalPlan ? [layoutImage ?? localReference!] : []),
                ...(floorPlanReference ? [{ ...floorPlanReference, name: "完整标注户型 · 相邻空间与开口" }] : []),
                ...(!manual && layoutImage && !mergeLocalPlan && (cadLinework || !measuredFrame) && localReference ? [localReference] : []),
            ];
            const references = [
                ...structuralReferences.map(({ id, name, dataUrl }) => ({ id, name: `${room.name} · ${name}`,
                    type: dataUrl.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png", dataUrl })),
            ];
            if (birdseyeReference) references.push(birdseyeReference);
            references.push(
                ...reference.map(({ asset, dataUrl }) => {
                    const categories = [...new Set(shownFurniture.flatMap((item) => item.reference?.assetId === asset.assetId ? [item.category] : []))];
                    const role = categories.length ? `${categories.join("、")}的商品外观`
                        : furnitureIds.has(asset.assetId) ? "房间外观参考，未绑定单件家具" : "风格参考，仅用于色彩、材质和光线";
                    return { id: asset.assetId, name: `${role} · ${asset.name}`, type: asset.mimeType, dataUrl };
                }),
            );
            if (room.cameraReferenceAssetId) {
                const { asset, dataUrl } = await readProjectPicture(room.cameraReferenceAssetId);
                references.push({ id: asset.assetId, name: `历史外观参考 · ${asset.name}`, type: asset.mimeType, dataUrl });
            }
            const referenceNumbers = new Map<string, number>(references.map(({ id }, index) => [id, index + 1]));
            const additionalReferenceStart = structuralReferences.length + Number(Boolean(birdseyeReference));
            const perspectiveNumber = referenceNumbers.get(perspectiveReferenceId);
            const layoutNumber = referenceNumbers.get(layoutReferenceId);
            const locationNumber = referenceNumbers.get(locationReferenceId) ?? layoutNumber;
            const planNumber = referenceNumbers.get(fullPlanReferenceId);
            const birdseyeNumber = overviewId ? referenceNumbers.get(overviewId) : undefined;
            const cameraReferenceNumber = room.cameraReferenceAssetId ? referenceNumbers.get(room.cameraReferenceAssetId) : undefined;
            const cameraReferencePrompt = cameraReferenceNumber
                ? `第${cameraReferenceNumber}张图是${cameraAppearanceRole(locationNumber ?? planNumber, perspectiveNumber, birdseyeNumber)}`
                : "";
            const markedPlanNumber = usesLocalPlan ? referenceNumbers.get(locationReferenceId) : planNumber;
            const markedLayout = guideFurnitureText(furniturePlan, attachedMarks, markedPlanNumber, evidenceFurniture,
                room.location, floorPlan, camera, perspectiveFrame, projected);
            const styles = markedLayout ? "" : roomFurnitureStyleText(evidenceFurniture, [], undefined, undefined, hasPlanImage);
            const roomCenter = roomLabelPoint(room.location.points);
            const nearbyPositions = [...new Set(nearbyAnnotations.map(({ name, location }) => {
                const center = roomLabelPoint(location.points);
                const dx = (center.x - roomCenter.x) * floorPlan.width;
                const dy = (center.y - roomCenter.y) * floorPlan.height;
                const direction = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "左侧" : "右侧") : (dy < 0 ? "上方" : "下方");
                return `${direction}的「${name}」`;
            }))];
            const wholePlanPrompt = planNumber ? `第${planNumber}张是完整标注户型。蓝线标出「${room.name}」${nearbyPositions.length ? `，青色标出图纸上的近邻，例如${nearbyPositions.join("、")}` : ""}。这张图用于核对相邻空间与通行关系；${locationNumber ? "房间内墙窗和家具以局部标注图为准" : "房间边界以蓝线内原图可见的墙、门窗和开口为准"}。圈选线只表示房间位置。` : "";
            const birdseyeLayoutPrompt = !birdseyeNumber ? "" : markedLayout ? `第${birdseyeNumber}张鸟瞰用于参考色彩和材质。`
                : hasPlanImage ? `第${birdseyeNumber}张是${overviewCrop ? `从已采用鸟瞰框选的「${room.name}」局部。` : `同套住宅已采用的全屋鸟瞰。${birdseyeRoomArea(room.location, nearbyAnnotations)}`}把能与平面图对应的墙、开口和家具转换到眼平视角。沿用逐件家具的相对位置、朝向、形状、组内件数和材质。平面和鸟瞰可辨认的相叠家具按各自形状和位置呈现，不能合成一件。平面或明确绑定的图元与鸟瞰冲突时，实际墙线、开口和家具占地以平面依据为准。`
                    : `第${birdseyeNumber}张是${overviewCrop ? `「${room.name}」鸟瞰局部` : `同套住宅已采用的全屋鸟瞰。${birdseyeRoomArea(room.location, nearbyAnnotations)}`}，作为本次房间空间与家具布置依据。将能辨认的墙、开口和家具关系转换到眼平视角，按可见形状与相对位置还原，不新增或合并家具。`;
            const planViewReferencePrompt = projected?.text || (locationNumber ? `第${locationNumber}张局部户型与机位确定房间结构、家具位置和相机朝向。`
                : planNumber ? `第${planNumber}张完整户型确定房间结构、家具位置和相机所在空间。`
                    : perspectiveNumber ? `第${perspectiveNumber}张眼平底稿确定镜头朝向和画幅。` : "");
            const cadPlanCheck = [planNumber && `第${planNumber}张完整户型`, locationNumber && `第${locationNumber}张局部户型`].filter(Boolean).join("和");
            const task = `生成一张${room.name}（${room.type}）的室内效果图。`;
            const planFurniturePrompt = !hasPlanImage ? "" : cadNotes?.furniture || (!cadNotes && layoutFurniture.length ? [
                "平面家具清单（每个编号一件，中心坐标以整个户型底图左上角为原点，X 向右、Y 向下，单位 mm）：",
                ...layoutFurniture.map(({ category, relativePosition, orientation, appearance }) => `- ${category}：中心 ${relativePosition}，占地 ${appearance}，${orientation}。`),
            ].join("\n") : "");
            let planGeometryPrompt = "";
            let flatGeometryPrompt = "";
            if (!hasPlanImage) {
                planGeometryPrompt = "";
                flatGeometryPrompt = "";
            } else if (cadNotes) {
                planGeometryPrompt = flatGeometryPrompt = cadNotes.space;
            } else if (layoutForReference) {
                const unit = furnitureUnit;
                const { width, height } = floorPlan;
                const bounds = roomLocationBounds(room.location);
                const { start, end } = roomCameraGeometry(camera, width, height);
                const outline = room.location.points.map(({ x, y }) => planPositionMm({ x: x * width, y: y * height }, unit));
                const outlineSource = room.location.approximate ? "依据 CAD 墙线推算的房间选区"
                    : room.location.origin === "cad" ? "图纸房间轮廓" : "户型上的房间选区";
                const structure = planStructurePrompt(furnitureEntities, unit, { camera, width, height });
                const horizontalMm = Math.round((bounds.right - bounds.left) * width * unit);
                const verticalMm = Math.round((bounds.bottom - bounds.top) * height * unit);
                const cameraPosition = `固定眼平机位，从红点 ${planPositionMm(start, unit)} 沿箭头指向 ${planPositionMm(end, unit)}，坐标以户型底图左上角为原点，X 向右、Y 向下，单位 mm。`;
                planGeometryPrompt = [
                    `${outlineSource}横向跨度 ${horizontalMm} mm，纵向跨度 ${verticalMm} mm。轮廓顶点按顺序闭合，单位 mm：${outline.join(" → ")}。墙体和开口以图纸上的独立图元为准。`,
                    cameraPosition,
                    structure,
                ].filter(Boolean).join("\n");
                flatGeometryPrompt = [`${outlineSource}的横纵跨度为 ${horizontalMm} × ${verticalMm} mm。`, cameraPosition,
                    room.location.origin === "cad" && outline.length <= 16 ? `房间范围顶点沿轮廓排列，坐标系与机位相同。${outline.join(" → ")}。` : "",
                    structure,
                ].filter(Boolean).join("\n");
            }
            const geometrySource = !hasPlanImage ? perspectiveReference ? "本次未上传户型平面图，眼平透视底稿提供可见的空间依据。"
                : "本次未上传户型平面图，结构按实际上传的参考图判断。"
                : planRevision ? "平面数据来自校准后的 2D 布置。"
                : cadFurnitureOnly ? "家具占地来自 CAD，墙体与开口按户型图片辨认。"
                : hasCadWalls ? "墙体和已解析门窗来自本房间关联的 CAD 图元。"
                : cadLinework ? "局部线稿直接取自配准后的 DXF，墙体、门窗和家具可结合原图符号辨认。"
                : cadStructure ? "房间范围按 CAD 标定尺度读取，墙体、门窗和家具请结合局部户型图辨认。"
                : hasPlanImage ? "本次使用标注户型图，CAD 毫米数据未读取。" : "本次未选用户型平面图。";
            const entityCounts = hasPlanImage && layoutForReference ? ["wall", "door", "window", "open", "furniture"].map((kind) =>
                furnitureEntities.filter((entity) => entity.kind === kind).length) : undefined;
            const planVariant = cadRevision ? activeProjectCadPlanVariant(drawing) : undefined;
            const geometryEvidence = [projected?.evidence, hasPlanImage && planVariant ? "CAD 户型版次 · " + planVariant.name : "", geometrySource,
                entityCounts?.some(Boolean) ? "从关联图元读取 " + entityCounts.flatMap((count, index) =>
                    count ? [count + [" 段墙", " 个门", " 个窗", " 个开放口", " 件家具"][index]] : []).join("、") + "。" : "",
                perspectiveReference && imageConfig.size === "auto" ? "自动尺寸按当前方形底稿请求 1024 × 1024。" : "", hasPlanImage ? planGeometryPrompt : "", hasPlanImage ? planFurniturePrompt : "",
                matchingWarning ? `家具匹配未完成，沿用已有参考图。${matchingWarning}` : "",
                furnitureOnlyGuide ? perspectiveNotice : perspectiveReference && estimatePerspective && hasPlanImage ? "户型透视底稿按图面识别的墙线、开口和家具占地绘制，高度和家具分件为示意。" : "",
                perspectiveReference && layoutReference && !estimatePerspective && hasPlanImage ? measuredFrame
                    ? "入画范围按本次底稿测量，竖向尺寸采用示意值。" : "本次使用透视底稿与平面图，家具可见范围未测得。" : "",
            ].filter(Boolean).join("\n\n");
            const cadFurnitureRule = hasPlanImage && hasCadFurniture
                ? "保留 CAD 平面中各编号家具的数量、位置和朝向。其余家具按户型图上可辨认的位置处理。"
                : "";
            const roomReferenceSet = new Set(roomReferenceIds);
            const decorationReferences = reference.flatMap(({ asset }) =>
                roomReferenceSet.has(asset.assetId) ? [`第${referenceNumbers.get(asset.assetId)}张`] : []);
            const decorationPrompt = [
                "装饰限制适用于整张图。保持桌面、台面和柜顶整洁，墙面留白。禁止自行添加挂画、花瓶、花艺、盆栽、书、杯子、毛巾或其他摆件。忽略商品图和风格图中的陈列道具。",
                decorationReferences.length ? `仅当设计要求明确点名某件装饰，并将 ${decorationReferences.join("、")} 中的对应房间参考图指定为该件装饰的外观时，才可加入该件。` : "本次没有可用的房间装饰参考图，以上装饰全部省略。",
            ].join("\n");
            const hasWindowReference = Boolean(perspectiveNumber && projected?.adjacentWindowPoints?.length)
                || hasPlanImage && (furnitureEntities.some((entity) => entity.kind === "window") || recognitionCurrent(layoutRoom)
                && Boolean(layoutRoom.layoutAnalysis?.structureEdges?.some((edge) => edge.kind === "window" || edge.kind === "glazing")))
                || Boolean(perspectiveNumber && (useCadWallsInPerspective || estimatePerspective)
                    && (furnitureEntities.some((entity) => entity.kind === "window")
                        || layoutRoom.layoutAnalysis?.structureEdges?.some((edge) => edge.kind === "window" || edge.kind === "glazing")));
            const projectedWindows = perspectiveNumber ? projected?.windows : undefined;
            const flatSpace = hasPlanImage && !cadLinework && !hasCadWalls && !planRevision && recognitionCurrent(layoutRoom)
                ? structureForPrompt(guideRoom, camera, imageLayout, true, projectedWindows?.hidden) : undefined;
            const finishing = "\n" + roomPhotographyText(layoutRoom, requirements, Boolean(birdseyeNumber), hasWindowReference, projectedWindows?.allHidden);
            const withoutProduct = hasPlanImage && useSelectedPictures && !usePlanFurniture ? furniturePlan?.filter((item) => item.reference === null && item.category.trim())
                .map((item) => [item.category, item.relativePosition].filter(Boolean).join(" · ")) : undefined;
            const prompt = manual ? makeManualPrompt(guideRoom, promptFurniture, references, camera, {
                markedLayout,
                localId: usesLocalPlan ? (layoutImage ?? localReference)?.id : undefined,
                perspectiveId: perspectiveNumber ? perspectiveReferenceId : undefined,
                space: hasPlanImage ? usesLocalPlan ? flatGeometryPrompt : (usesPerspective ? cadNotes?.space : undefined) : undefined,
                hasCadStructure: hasPlanImage && (usesLocalPlan || usesPerspective) && hasCadWalls,
                hasStructuredFurniture,
                projection: projected,
                frame: projected?.text || (measuredFrame && describeRoomFrame(furnitureEntities, furnitureUnit, camera, floorPlan, measuredFrame)),
                furniture: usesLocalPlan && (hasStructuredFurniture || cadLinework) ? [planFurniturePrompt, flatFurnitureText].filter(Boolean).join("\n")
                    : (usesPerspective && hasPlanImage ? cadNotes?.furniture : undefined),
                matches: hasPlanImage ? evidenceFurniture : [],
            }) : birdseyeNumber ? [
                `从指定眼平机位拍摄同一个「${room.name}」，呈现已采用鸟瞰中的设计。`,
                requirements, "\n机位与结构",
                hasPlanImage ? planViewReferencePrompt + (locationNumber || planNumber ? "红点是相机站位，红箭头是拍摄方向。" : "") : projected?.text,
                wholePlanPrompt,
                perspectiveNumber ? `第${perspectiveNumber}张是同一机位的眼平透视底稿，用于对照镜头朝向和入画范围。${estimatePerspective
                    ? hasPlanImage ? "墙窗和家具位置是图面估算，未画出的结构保留平面图和鸟瞰中的可见依据。" : "墙窗和家具位置是估算，按鸟瞰中可见的结构补足。"
                    : hasPlanImage ? "竖向尺寸为示意，家具形状、款式与材质参考鸟瞰。" : "仅按底稿可见结构确定墙窗。"}${estimatePerspective ? "底稿中的颜色、高度和家具分件仅为示意。" : ""}` : "",
                hasPlanImage && measuredFrame ? describeRoomFrame(furnitureEntities, furnitureUnit, camera, floorPlan, measuredFrame) : "",
                birdseyeLayoutPrompt,
                roomReferenceCameraPrompt(camera, floorPlan, layoutNumber ?? locationNumber ?? planNumber, perspectiveNumber,
                    birdseyeNumber ? { number: birdseyeNumber, bounds: roomLocationBounds(room.location) } : undefined),
                hasPlanImage ? "镜头只拍平面图可见开口露出的相邻区域。完整墙或窗仍显示为墙或窗，每侧开口分别核对。"
                    : perspectiveNumber ? "沿透视底稿可见的开口表现相邻空间，不新增门窗。" : "沿鸟瞰中可见的开口表现相邻空间，不新增门窗。",
                hasPlanImage ? flatGeometryPrompt : "",
                hasPlanImage ? flatSpace : "",
                "\n家具与款式",
                markedLayout || planFurniturePrompt,
                !markedLayout && referenceFurnitureText ? (hasPlanImage ? `按局部户型保留以下家具。\n${referenceFurnitureText}` : `家具类别与数量：\n${referenceFurnitureText}`) : "",
                styles,
                cameraReferencePrompt,
                !planOnly ? matchedFurniturePrompt(shownFurniture, referenceNumbers, usePlanFurniture, { concise: true }) : "",
                ...references.slice(additionalReferenceStart).map(({ id, name }) => id === room.cameraReferenceAssetId ? "" : `第${referenceNumbers.get(id)}张图：${name}。`),
                finishing,
            ].filter(Boolean).join("\n") : planOnly ? [
                task,
                requirements, "\n机位与结构",
                layoutNumber && cadFurnitureOnly
                    ? `第${layoutNumber}张是含 CAD 家具图元的局部户型。按 F 编号保留家具，用底图核对墙体、门窗和开放口。叠在同一位置的同一家具只摆放一次。`
                    : layoutNumber ? `第${layoutNumber}张是房间平面主图。实线墙体、门窗、开放口和编号家具以这张图及下方数据为准。`
                        : locationNumber ? `第${locationNumber}张是${cadLinework ? "从 DXF 绘制的局部 CAD 线稿" : "原户型局部"}。按箭头取景，保留图上可辨认的墙、门窗、开放口和家具布置。`
                            : "按房间布局依据保留可辨认的墙、门窗、开放口和家具布置。",
                wholePlanPrompt,
                perspectiveNumber ? `第${perspectiveNumber}张是同一机位的眼平透视底稿，用于核对朝向、画幅和可见范围。${hasPlanImage ? "墙窗、开口和家具按平面依据确定。" : "按底稿中可见的墙窗和家具关系呈现，不补造结构。"}${estimatePerspective ? "底稿的颜色、高度和家具分件为示意。" : ""}` : "",
                projected?.text,
                measuredFrame ? describeRoomFrame(furnitureEntities, furnitureUnit, camera, floorPlan, measuredFrame) : "",
                roomReferenceCameraPrompt(camera, floorPlan, layoutNumber ?? locationNumber ?? planNumber, perspectiveNumber),
                hasPlanImage ? "保留平面参考中可辨认的开放交界和通道。只将明确标出的墙线视为墙面，未确认的边界按图中空间关系处理。"
                    : perspectiveNumber ? "按眼平底稿中可见的墙窗与开口还原空间，不新增结构。" : "按当前已上传参考中可辨的墙窗与开口还原空间，不新增结构。",
                flatGeometryPrompt,
                flatSpace ? `以下空间描述用于补充识图结果，开口和相邻区域以本次平面参考中的可见依据为准。\n${flatSpace}` : "",
                "\n家具与款式",
                markedLayout || planFurniturePrompt,
                !markedLayout && referenceFurnitureText ? (hasPlanImage ? `按平面图保留下列家具及其数量、位置和相对关系。\n${referenceFurnitureText}` : `家具类别与数量：\n${referenceFurnitureText}`) : "",
                styles,
                cameraReferencePrompt,
                "按图保留大件家具的种类、数量与位置。保持通道畅通。",
                finishing,
            ].filter(Boolean).join("\n") : (measuredFrame && perspectiveNumber && layoutNumber ? [
                task,
                requirements, "\n机位与结构",
                `第${perspectiveNumber}张用于确定眼平机位、画幅和遮挡关系。沿用镜头位置、朝向和距离。`,
                `房间轮廓、门窗、家具占地和形状以第${layoutNumber}张平面为准。红点是站位，扇形是水平取景范围。`,
                cadLinework && locationNumber !== layoutNumber ? `第${locationNumber}张 CAD 局部图用于核对原图墙线、开口和编号家具。` : "",
                wholePlanPrompt,
                describeRoomFrame(furnitureEntities, furnitureUnit, camera, floorPlan, measuredFrame),
                hiddenFurniture.size ? `本机位底稿中未露出${[...hiddenFurniture].join("、")}，维持当前遮挡或出画状态。` : "",
                furnitureEntities.some((entity) => entity.kind === "window" && measuredFrame.has(entity.id)) ? "保留可见窗洞和窗框，玻璃保持透光。" : "",
                "画外或遮住的家具维持原位。",
                cameraReferencePrompt,
                cadNotes?.space,
                "\n家具与款式",
                cadNotes?.furniture,
                matchedFurniturePrompt(shownFurniture, referenceNumbers, usePlanFurniture, { concise: true }),
                styles,
                ...references.slice(additionalReferenceStart).flatMap(({ id, name }) => shownFurniture.some(({ reference }) => reference?.assetId === id) || id === room.cameraReferenceAssetId
                    ? [] : [`第${referenceNumbers.get(id)}张图：${name}。`]),
            ] : [
                task,
                requirements, "\n机位与结构",
                perspectiveNumber ? estimatePerspective
                    ? `第${perspectiveNumber}张是按图面估计的眼平透视底稿，用于参考站位、朝向及画幅。${hasPlanImage ? "墙体、开口、家具数量和形状以平面图为准。" : "按底稿和其他已上传参考中可见的空间关系呈现，不补造结构。"}底稿的颜色和高度为示意。`
                    : `第${perspectiveNumber}张透视底稿用于确定眼平机位、画幅和遮挡关系。${hasPlanImage ? "墙体、门窗、家具数量、位置和形状按平面参考。" : "按底稿中可见的墙窗、开口和家具位置还原，不新增结构。"}材质按设计要求及商品图。` : "",
                layoutNumber ? cadStructure
                    ? `第${layoutNumber}张是已关联图元绘制的 CAD 房间平面。${cadFurnitureOnly ? `CAD 图元提供已编号家具的占地、位置和正面。${cadPlanCheck ? `请以${cadPlanCheck}核对墙体、门窗和开口。` : "墙体、门窗和开口按平面图元及本图确认。"}` : "已标出的墙体和门窗以它为准，保留开口。"}红色箭头是相机方向，家具符号内的箭头是已指定的正面。`
                    : `第${layoutNumber}张是设计师编辑的房间平面图。已绘制的实线墙体、门窗、虚线开放口以及家具占地与朝向优先于原始户型及识别文字。F 编号标识单件家具，符号内的箭头指向家具正面，红色箭头是相机拍摄方向。按清单保留已摆放家具的种类和数量。` : "",
                wholePlanPrompt,
                locationNumber ? `第${locationNumber}张是${cadLinework ? "CAD 局部线稿与机位" : "目标房间局部户型与机位"}。以红点和箭头锁定相机。${hasCadFurniture || layoutNumber && !cadStructure ? "用局部图补充未绘制的墙体、门窗及相邻空间。" : "保留图上可辨认的家具类型、数量、位置、朝向与形状。识别文字与图纸冲突时按图纸，按设计师的明确要求调整家具。"}商品图只参考外观、颜色和材质。`
                    : !hasPlanImage && !perspectiveNumber && !birdseyeNumber && layoutFurniture.length
                        ? "家具画面左右位置按保存机位与落点换算，未附平面或透视图，空间结构仅按实际商品与风格参考判断。" : "",
                roomReferenceCameraPrompt(camera, floorPlan, layoutNumber ?? locationNumber ?? planNumber, perspectiveNumber),
                flatSpace,
                projected?.text,
                selectedCadReference ? "DXF 线稿中缺失的图元保持未知。" : "",
                planGeometryPrompt,
                "\n家具与款式",
                markedLayout || planFurniturePrompt,
                !hasStructuredFurniture && !markedLayout ? referenceFurnitureText : "",
                matchedFurniturePrompt(shownFurniture, referenceNumbers, usePlanFurniture),
                cameraReferencePrompt,
                ...references.slice(additionalReferenceStart).map(({ id, name }) => id === room.cameraReferenceAssetId ? "" : `第${referenceNumbers.get(id)}张图：${name}`),
                ...(!fixedFurniture.length ? productReferences.map((item) => [item.name, item.type, furnitureAppearanceDescription(item)].filter(Boolean).join(" · ")) : []),
            ]).concat(styles, cadFurnitureRule, withoutProduct?.length ? `以下家具按布局与设计文字处理，不套用商品参考图：${withoutProduct.join("；")}。` : "", decorationPrompt, finishing).filter(Boolean).join("\n");
            await assertCadCurrent();
            assertRoomCurrent();
            const settings = { model: imageConfig.model, quality: imageConfig.quality,
                size: perspectiveReference && imageConfig.size === "auto" ? "1024x1024" : imageConfig.size, background: imageConfig.background,
                ...(imageComplexity(imageConfig.model, imageSettings.complexity) ? { complexity: imageComplexity(imageConfig.model, imageSettings.complexity) } : {}) };
            const structuralReferenceIds = structuralReferences.map(({ id }) => id);
            const archiveReferenceIds = references.filter(({ id }) => structuralReferenceIds.includes(id) || id === overviewId || cadProducts.has(id)).map(({ id }) => id);
            const sourceAssetIds = [...new Set([floorPlan.assetId, ...(overviewId ? [overviewId] : []), ...(room.cameraReferenceAssetId ? [room.cameraReferenceAssetId] : []),
                ...references.filter(({ id }) => !archiveReferenceIds.includes(id)).map(({ id }) => id)])];
            const input: RoomGenerationPreview = {
                projectId, roomId: room.id, key: manualAfterAnalysis?.key, inputKey, count, camera, settings, prompt,
                references, structuralReferenceIds, archiveReferenceIds, sourceAssetIds, furnitureMatches: evidenceFurniture,
                birdseyeAssetId: overviewId, perspectiveNotice, cadNotice,
                perspectiveRenderMs: perspectiveReference ? perspectiveRenderMs : undefined,
                perspectiveUnavailable: usePerspectiveDraft && !perspectiveReference && !furnitureOnlyGuide
                    && (explicitPerspective || !estimatePerspective || !hasPlanImage), geometryEvidence, matchingWarning: [matchingWarning, styledFurniture.warning].filter(Boolean).join(" ") || undefined,
                layoutRecognitionNotice, ...(layoutAnalysisTimedOut ? { layoutAnalysisTimedOut: true } : {}),
                ...(room.cameraReferenceAssetId ? { cameraReferenceAssetId: room.cameraReferenceAssetId } : {}),
                ...(variant ? { designVariant: { name: variant.name, style: variant.style, furniture: productReferences.filter(({ assetId }) => furnitureIds.has(assetId)) } } : {}),
                assertCurrent: async (signalForCheck) => {
                    if (manualAfterAnalysis) return assertManualCurrent(manualAfterAnalysis.key, signalForCheck);
                    await assertCadCurrent(signalForCheck);
                    assertRoomCurrent(signalForCheck);
                },
            };
            return await publish(input, layoutRoom);
        } catch (cause) {
            const causeMessage = cause instanceof Error ? cause.message : `${room.name}生成失败`;
            const detail = imageStage === "生图" && /HTTP 524\b/.test(causeMessage)
                ? "上游图片服务等待超时（HTTP 524）。可先核对本次参考图，再重试。" : causeMessage;
            const message = imageRequestId ? `${detail}（请求编号 ${imageRequestId}）` : detail;
            if ((!controller.signal.aborted || pendingResult) && isCurrentWorkflowProject()) {
                setError(message, analyzingLayout ? "roomLayout" : furnitureMatchFailed ? "furnitureMatching"
                    : imageStage === "生图" ? "roomGateway" : imageStage === "保存候选" ? "roomSave" : "roomInput", remoteResultUrl, pendingResult);
            }
            if (fromAssistant) {
                const stage = analyzingLayout ? "布局分析" : furnitureMatchFailed ? "家具参考图匹配" : imageStage;
                throw stage ? new AssistantImageStepError(`${stage}失败：${message}`, pendingResult) : cause;
            }
        } finally {
            execution?.signal?.removeEventListener("abort", abort);
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); setWorkingDetail(""); }
        }
    };
    const sections = useMemo<InteriorDocumentSection[]>(() => [{ title: "方案状态", details: missingDeliverables.length ? ["阶段草案，仅包含当前已采用内容。", `尚未完成采用：${missingDeliverables.join("、")}`] : ["当前房间清单中的方案均已采用。", "本设计文档用于方案沟通，不作为施工图或尺寸依据。"] }, { title: "户型图", imageAssetId: floorPlan?.assetId, details: [floorPlan?.name || "尚未选择", "AI 根据图中可见信息判断家具布置符号；家具符号不是建筑墙体或房间边界。", ...(selectedCadReference ? [`DXF 来源：${selectedCadReference.fileName}`, `来源图层：${selectedCadReference.layer || "全部图层"}`, `未支持的已解析图元：${selectedCadReference.skippedEntities} 个；线稿不等于完整施工图`] : [])] }, { title: "设计方向", details: [`全屋风格：${style}`, `房间数量：${rooms.length}`] }, ...(adoptedBird ? [{ title: "已采用的 全屋鸟瞰", imageAssetId: adoptedBird.assetId, workflowRef: { kind: "birdseye" as const }, details: ["为各房间提供配色、材质和家具外观参考"] }] : []), ...rooms.flatMap((room) => {
        const candidate = adoptedRoom(room);
        if (!candidate) return [];
        const furnitureDetails = candidate.designVariant
            ? [`本套方案：${candidate.designVariant.name}`, `本套风格：${candidate.designVariant.style}`, ...candidate.designVariant.furniture.map((item) => `家具参考：${item.name}（${item.catalogId}） · ${roomFurnitureDimensions(item) || "未提供尺寸"}`)]
            : room.referenceAssetIds.map((id) => {
                const furniture = room.furnitureReferences?.find((item) => item.assetId === id);
                return furniture ? `家具参考：${furniture.name}${roomFurnitureDimensions(furniture) ? ` · 标称尺寸 ${roomFurnitureDimensions(furniture)}` : ""}` : `参考素材：${findAsset(id)?.name || id}`;
            });
        return [{ title: room.name, imageAssetId: candidate.assetId, workflowRef: { kind: "room" as const, roomId: room.id }, details: [`类型：${room.type}`, `房间位置来源：（${room.location?.origin === "cad" ? "CAD 边界" : room.location?.origin === "ai" ? "AI 初始定位" : "人工框选"}）`, (room.designPrompt ?? room.brief) || "延续全屋风格", "已采用房间效果图", ...furnitureDetails] }];
        }), ...(adoptedWholeHome ? [{ title: "全屋鸟瞰汇总", imageAssetId: adoptedWholeHome.assetId, workflowRef: { kind: "whole-home" as const }, details: ["由已采用房间效果图汇总生成，用于展示全屋风格与空间关系。", "不作为精确施工图、家具坐标或完整 CAD 还原依据。"] }] : [])], [adoptedBird, adoptedWholeHome, floorPlan?.assetId, floorPlan?.name, missingDeliverables, rooms, selectedCadReference, style]);
    const documentContent = documentDraft || createInteriorDesignDocument(documentTitle, sections);
    useEffect(() => {
        if (readyProjectId !== projectId || documentDraft || documentDirtyRef.current) return;
        setDocumentDraft(createInteriorDesignDocument(documentTitle, sections));
    }, [documentDraft, documentTitle, projectId, readyProjectId, sections]);
    useEffect(() => {
        if (readyProjectId !== projectId || !documentDraft || !adoptedWholeHome) return;
        const index = documentDraft.sections.findIndex((section) => section.workflowRef?.kind === "whole-home" || section.title === "全屋鸟瞰汇总");
        if (index >= 0) return;
        const section = { title: "全屋鸟瞰汇总", imageAssetId: adoptedWholeHome.assetId, workflowRef: { kind: "whole-home" as const }, details: ["由已采用房间效果图汇总生成，用于展示全屋风格与空间关系。", "不作为精确施工图、家具坐标或完整 CAD 还原依据。"] };
        setDocumentDraft(createInteriorDesignDocument(documentDraft.title, [...documentDraft.sections, section]));
    }, [adoptedWholeHome, documentDraft, projectId, readyProjectId]);
    const documentImageUpdates = documentOpen ? new Map(documentContent.sections.flatMap((section, index) => {
        const ref = section.workflowRef;
        if (!ref) return [];
        const currentAssetId = ref.kind === "room" ? adoptedRooms.find(({ room }) => room.id === ref.roomId)?.candidate?.assetId
            : ref.kind === "birdseye" ? adoptedBird?.assetId : adoptedWholeHome?.assetId;
        return currentAssetId && currentAssetId === section.imageAssetId ? [] : [[index, currentAssetId] as const];
    })) : undefined;
    useEffect(() => {
        if (readyProjectId !== projectId || !documentDraft) return;
        let changed = false;
        const nextSections = documentDraft.sections.map((section) => {
            if (section.title === "方案状态" && section.details.some((detail) => detail.includes("尚未完成采用："))) {
                const details = missingDeliverables.length ? ["阶段草案，仅包含当前已采用内容。", `尚未完成采用：${missingDeliverables.join("、")}`] : ["当前房间清单与全屋汇总均已采用。", "本设计文档用于方案沟通，不作为施工图或尺寸依据。"];
                if (details.length === section.details.length && details.every((detail, index) => detail === section.details[index])) return section;
                changed = true;
                return { ...section, details };
            }
            if (section.title === "户型图" && floorPlan && section.details[0] === "尚未选择") {
                changed = true;
                return { ...section, imageAssetId: floorPlan.assetId, details: [floorPlan.name, ...section.details.slice(1)] };
            }
            return section;
        });
        if (changed) setDocumentDraft(createInteriorDesignDocument(documentDraft.title, nextSections));
    }, [documentDraft, floorPlan?.assetId, floorPlan?.name, missingDeliverables, projectId, readyProjectId]);
    const missingImages = documentContent.sections.some((section) => section.imageAssetId && !findAsset(section.imageAssetId));
    const canExport = !busy && !missingImages;
    const persistWorkflow = async (next: InteriorWorkflowState, fromAssistant = false) => {
        assertCurrentWorkflowProject();
        if ((!fromAssistant && busy) || savingRefinement || controllerRef.current) return false;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError("");
        try {
            await saveInteriorWorkflow(projectId, next);
            assertCurrentWorkflowProject(controller.signal);
            setSaveFailed(false);
            return true;
        } catch (cause) {
            if (!controller.signal.aborted && isCurrentWorkflowProject()) { setSaveFailed(true); setError("工作流保存失败，请检查浏览器存储空间后重试。"); }
            return false;
        } finally { if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); } }
    };
    const saveDocumentDraft = async () => {
        documentDirtyRef.current = true;
        documentSaveRetryRef.current = documentContent;
        const saved = await persistWorkflow({ ...workflowState, document: documentContent });
        if (saved) { documentSaveRetryRef.current = undefined; setDocumentDraft(documentContent); }
    };
    const retryWorkflowSave = async () => {
        const pendingDocument = documentSaveRetryRef.current;
        const saved = await persistWorkflow({ ...workflowState, ...(pendingDocument ? { document: pendingDocument } : {}) });
        if (saved && pendingDocument) {
            documentDirtyRef.current = true;
            documentSaveRetryRef.current = undefined;
            setDocumentDraft(pendingDocument);
        }
    };
    const removeCandidate = async (target: InteriorRefinementTarget, assetId: string) => {
        if (busy || controllerRef.current) return;
        try {
            const next = removeInteriorCandidate(workflowState, target, assetId);
            if (!await persistWorkflow(next)) return;
            setBirdseyeCandidates(next.birdseyeCandidates || []); setWholeHomeCandidates(next.wholeHomeCandidates || []); setRooms(next.rooms);
        } catch (cause) { setError(cause instanceof Error ? cause.message : "移出候选失败，请重试。"); }
    };
    const exportDocument = async () => {
        if (!canExport || controllerRef.current) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError("");
        try { await downloadInteriorDocument(documentContent.title, documentContent.sections, new Map(imageAssets.map((asset) => [asset.assetId, asset.url])), controller.signal); }
        catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "设计文档导出失败，请重试。"); }
        finally { if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); } }
    };
    const exportDocumentDocx = async () => {
        if (!canExport || controllerRef.current) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError("");
        try { await downloadInteriorDocumentDocx(documentContent.title, documentContent.sections, new Map(imageAssets.map((asset) => [asset.assetId, asset.url])), controller.signal); }
        catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Word 文档导出失败，请重试。"); }
        finally { if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); } }
    };
    const saveAssistantMaterials = (materials: InteriorAssistantAttachment[]) => {
        const scope = assistantMaterialsScopeRef.current;
        if (!scope || scope.projectId !== projectId || assistantMaterialsProjectRef.current !== projectId || readyProjectId !== projectId) return;
        const next = { ...workflowStateRef.current, rooms: storedRoomsRef.current, assistantMaterials: materials };
        workflowStateRef.current = next;
        setAssistantMaterials(materials);
        void saveInteriorWorkflow(projectId, next).then(() => {
            if (assistantMaterialsScopeRef.current === scope && assistantMaterialsProjectRef.current === projectId) setSaveFailed(false);
        }).catch(() => {
            if (assistantMaterialsScopeRef.current === scope && assistantMaterialsProjectRef.current === projectId) setSaveFailed(true);
        });
    };
    const generateDocument = async () => {
        if (busy || controllerRef.current) return;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError("");
        try {
            const adoptedIds = new Set([floorPlanId, adoptedBird?.assetId, adoptedWholeHome?.assetId, ...rooms.map((room) => adoptedRoom(room)?.assetId)].filter((id): id is string => Boolean(id)));
            const visualReferences = (await Promise.all(documentContent.sections.flatMap((section, index) => {
                const assetId = section.imageAssetId;
                const asset = assetId && adoptedIds.has(assetId) ? findAsset(assetId) : undefined;
                if (!asset) return [];
                return [readInteriorAssetDataUrl(asset.url, controller.signal).then((dataUrl) => ({
                    sourceId: `section-${index}`,
                    assetId: asset.assetId,
                    sectionTitle: section.title,
                    name: asset.name,
                    role: asset.assetId === floorPlanId ? "户型图；请自动判断其中是否含家具布置符号，并区分家具与建筑结构" : section.workflowRef?.kind === "room" ? `${rooms.find((room) => section.workflowRef?.kind === "room" && room.id === section.workflowRef.roomId)?.name || section.title}已采用效果图` : section.title,
                    mimeType: asset.mimeType,
                    dataUrl,
                }))];
            })));
            const next = await generateInteriorDocument({ projectTitle, style, floorPlanName: floorPlan?.name, rooms: rooms.map((room) => ({ name: room.name, type: room.type, brief: room.designPrompt ?? room.brief, referenceNames: room.referenceAssetIds.map((id) => findAsset(id)?.name || id), referenceTags: room.referenceAssetIds.flatMap((id) => assetTags[id] || []) })), assetTags: Object.fromEntries(imageAssets.flatMap((asset) => assetTags[asset.assetId]?.length ? [[asset.name, assetTags[asset.assetId]]] : [])), visualReferences, currentDocument: documentContent }, controller.signal);
            assertCurrentWorkflowProject(controller.signal);
            documentDirtyRef.current = true;
            const currentWorkflow = { ...workflowStateRef.current, rooms: storedRoomsRef.current };
            const nextDocument = attachInteriorDocumentWorkflowRefs(next, currentWorkflow);
            documentSaveRetryRef.current = nextDocument;
            try {
                await saveInteriorWorkflow(projectId, { ...currentWorkflow, document: nextDocument });
                assertCurrentWorkflowProject(controller.signal);
            } catch (cause) {
                if (!controller.signal.aborted && isCurrentWorkflowProject()) setSaveFailed(true);
                throw new Error(cause instanceof Error ? `AI 文档已生成，但草稿保存失败：${cause.message}` : "AI 文档已生成，但草稿保存失败，请重试。 ");
            }
            setSaveFailed(false);
            documentSaveRetryRef.current = undefined;
            documentDirtyRef.current = true;
            setDocumentDraft(nextDocument);
        } catch (cause) {
            if (!controller.signal.aborted && isCurrentWorkflowProject()) setError(cause instanceof Error ? cause.message : "AI 文档生成失败，请稍后重试。保存成功前不会替换当前草稿。 ");
        } finally { if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); } }
    };
    const sendAssistantMessage = async (question: string, history: InteriorAssistantMessage[], attachments: InteriorAssistantAttachment[], signal: AbortSignal, toolResults?: InteriorAssistantToolResult[]) => {
        assertCurrentWorkflowProject(signal);
        if (!toolResults) importedAssistantAttachmentsRef.current.clear();
        furnitureSearchResultsForRequestRef.current = new Map([...furnitureSearchResultsRef.current].map(([roomId, items]) => [roomId, new Map(items)]));
        const rooms = roomsRef.current;
        const stage = stageRef.current;
        const assistantCurrentRoom = stage === 4 ? rooms.find((room) => room.id === activeRoomIdRef.current) || rooms[0] : undefined;
        const birdseyeCandidates = birdseyeCandidatesRef.current;
        const wholeHomeCandidates = wholeHomeCandidatesRef.current;
        const adoptedBird = currentCandidate(birdseyeCandidates, birdseyeAssetId, birdKey, getAvailableIds());
        const adoptedWholeHome = currentCandidate(wholeHomeCandidates, wholeHomeAssetId, wholeHomeKeyForRooms(rooms), getAvailableIds());
        const canGenerateWholeHome = Boolean(floorPlan && rooms.length && rooms.every((room) => adoptedRoom(room)));
        const floorPlanAnnotations = rooms.filter((room) => isRoomLocationValid(room.location, floorPlanId)).map((room) => ({ id: room.id, name: room.name, location: room.location! }));
        const imageAssets = [...new Map([...imageAssetsRef.current, ...pendingAssetsRef.current.values()].filter((asset) => asset.projectId === projectId).map((asset) => [asset.assetId, asset])).values()];
        const snapshot = getAgentContext()?.snapshot || null;
        const selectedNodes = snapshot?.nodes.filter((node) => snapshot.selectedNodeIds.includes(node.id)) || [];
        const selectedIds = new Set([...(canvasSelection.projectId === projectId ? canvasSelection.imageAssetIds : []), ...selectedNodes.flatMap((node) => [node.metadata?.assetId, ...(node.metadata?.images || []).filter((image: { status: string }) => image.status === "success").map((image: { assetId?: string }) => image.assetId)].filter((id): id is string => Boolean(id)))]);
        const assistantAssetRoles = getAssistantAssetRoles(stage, rooms, selectedIds);
        const document = documentDraftRef.current || documentContent;
        const includedAssets = imageAssets.filter((asset) => assistantAssetRoles.has(asset.assetId));
        const visualAssets = getAssistantVisualAssets(stage, includedAssets, assistantAssetRoles);
        let images = await Promise.all(visualAssets.map(async (asset) => {
            signal.throwIfAborted();
            const identity = { assetId: asset.assetId, name: asset.name, role: [...(assistantAssetRoles.get(asset.assetId) || [])].join("、"), tags: assetTags[asset.assetId] || [] };
            const activeLocationRoom = asset.assetId === floorPlanId && assistantCurrentRoom && isRoomLocationValid(assistantCurrentRoom.location, floorPlanId) ? assistantCurrentRoom : undefined;
            if (activeLocationRoom?.location) {
                const annotations = rooms.filter((room) => room.id !== activeLocationRoom.id && isRoomLocationValid(room.location, floorPlanId)).map((room) => ({ name: room.name, location: room.location! }));
                const dataUrl = await createRoomLocationReference(asset.url, activeLocationRoom.location, signal, activeLocationRoom.name, annotations,
                    { preservePlanDetails: true, uploadMaxSide: 1800, camera: getRoomCamera(activeLocationRoom, floorPlanId) });
                return { ...identity, dataUrl };
            }
            try {
                const { upload } = await readFloorPlanUpload(asset.url, signal, asset.assetId === floorPlanId ? 1800 : 1280);
                return { ...identity, dataUrl: await readInteriorBlobDataUrl(upload, signal) };
            } catch (cause) {
                signal.throwIfAborted();
                throw new Error(`无法读取素材图片：${asset.name}`, { cause });
            }
        }));
        assertCurrentWorkflowProject(signal);
        const furnitureSearches = (toolResults || []).filter((step) => step.operation === "search_furniture" && step.status === "applied" && Array.isArray(step.result?.furnitureItems));
        if (furnitureSearches.length) {
            const catalog = await furnitureCatalog.list(signal);
            assertCurrentWorkflowProject(signal);
            const visualAssetIds = new Set(visualAssets.map((asset) => asset.assetId));
            const referencedCatalogIds = new Set(rooms.flatMap((room) => (room.furnitureReferences || []).filter((item) => visualAssetIds.has(item.assetId)).map((item) => item.catalogId)));
            const catalogById = new Map(catalog.map((item) => [item.id, item]));
            const shown = new Set(referencedCatalogIds);
            const searches = furnitureSearches.map((step) => {
                const items = (step.result!.furnitureItems as Array<{ catalogId: string }>).flatMap(({ catalogId }) => {
                    const item = catalogById.get(catalogId);
                    if (!item || shown.has(catalogId)) return [];
                    shown.add(catalogId);
                    return [item];
                });
                return { items, search: step.result!.furnitureSearch as { roomName?: string; query?: string } };
            });
            const furnitureImages = await Promise.allSettled(searches.map(async ({ items, search }, index) => {
                const preview = await createFurnitureCatalogPreview(items, furnitureCatalog, signal);
                return preview ? { assetId: `furniture-search:${index}`, name: `${search?.roomName || "房间"} · ${search?.query || "家具"}候选拼图`, role: "家具库检索候选（商品 ID 标在各图下方）", tags: preview.catalogIds, dataUrl: preview.dataUrl } : undefined;
            }));
            assertCurrentWorkflowProject(signal);
            images = [...images, ...furnitureImages.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : [])];
        }
        assertCurrentWorkflowProject(signal);
        const request: InteriorAssistantRequest = {
            projectTitle,
            style,
            workflowStage: stage === 3 ? "全屋鸟瞰" : stage === 4 ? "房间设计" : stage === 5 ? "全屋鸟瞰汇总" : "户型与全屋要求",
            currentRoom: assistantCurrentRoom ? {
                id: assistantCurrentRoom.id,
                name: assistantCurrentRoom.name,
                type: assistantCurrentRoom.type,
                brief: assistantCurrentRoom.designPrompt ?? assistantCurrentRoom.brief,
                furniturePlan: assistantCurrentRoom.furniturePlan,
                furniturePlanSource: assistantCurrentRoom.furniturePlanSource,
                camera: getRoomCamera(assistantCurrentRoom, floorPlanId),
                status: roomStatus(assistantCurrentRoom),
                locationStatus: !isRoomLocationValid(assistantCurrentRoom.location, floorPlanId) ? "待设置位置" : assistantCurrentRoom.location?.origin === "ai" ? "已定位（AI 估计，可直接使用）" : "已定位",
                ...(isRoomLocationValid(assistantCurrentRoom.location, floorPlanId) ? { location: { origin: assistantCurrentRoom.location.origin, points: assistantCurrentRoom.location.points } } : {}),
                references: assistantCurrentRoom.referenceAssetIds.map((id) => ({ name: findAsset(id)?.name || id, tags: assetTags[id] || [] })),
                furniture: (assistantCurrentRoom.furnitureReferences || []).map((item) => ({ name: item.name, category: furnitureCategory(item), variant: item.variant, dimensions: roomFurnitureDimensions(item), styleTags: item.style_tags, materialTags: item.material_tags, colorTags: item.color_tags, roomTags: item.room_tags, functionTags: item.function_tags, visualDescription: item.visual_description, assetId: item.assetId })),
                candidates: (assistantCurrentRoom.candidates || []).map((candidate) => ({ assetId: candidate.assetId, name: findAsset(candidate.assetId)?.name || candidate.assetId })),
                ...(adoptedRoom(assistantCurrentRoom) ? { adoptedImageName: findAsset(adoptedRoom(assistantCurrentRoom)!.assetId)?.name } : {}),
            } : undefined,
            roomLayout: assistantCurrentRoom ? (() => {
                const conditions = manualRoomConditions(assistantCurrentRoom, projectCadDrawing);
                const prepared = roomGenerationPreview?.projectId === projectId && roomGenerationPreview.roomId === assistantCurrentRoom.id
                    && roomGenerationPreview.key === conditions.key && roomGenerationPreview.sourceAssetIds.every((id) => getAvailableIds().has(id))
                    ? roomGenerationPreview : undefined;
                const current = hasReusableWholeHomeRoomLayout(assistantCurrentRoom, floorPlanId, projectCadDrawing);
                return {
                    space: current ? assistantCurrentRoom.layoutAnalysis?.space : undefined,
                    source: current ? assistantCurrentRoom.layoutAnalysis?.cadRevision ? "CAD 局部分析" : "当前户型逐房布局" : undefined,
                    selectedReferences: [...conditions.kinds.map((kind) => roomReferenceNames[kind]), ...conditions.assetIds.map((id) => findAsset(id)?.name ?? id)],
                    preparedReferences: prepared?.references.map(({ name }) => name),
                    currentPrompt: prepared || roomPromptEdit(assistantCurrentRoom) || assistantCurrentRoom.assistantGenerationPrompt
                        ? effectiveRoomPrompt(assistantCurrentRoom, prepared?.prompt) : undefined,
                };
            })() : undefined,
            wholeHomeLayout: {
                located: floorPlanAnnotations.length,
                analyzed: rooms.filter((room) => hasReusableWholeHomeRoomLayout(room, floorPlanId, projectCadDrawing)).length,
                unlocatedNames: wholeHomeLayoutScan?.floorPlanId === floorPlanId ? wholeHomeLayoutScan.unlocatedNames : [],
            },
            floorPlanAnnotations: floorPlanAnnotations.map(({ id, name, location }) => ({ roomId: id, roomName: name, origin: location.origin, points: location.points })),
            generationSettings: { model: imageConfig.model, quality: imageConfig.quality, size: imageConfig.size, count: stage === 4 ? 1 : imageCount, background: imageConfig.background || "默认" },
            floorPlanName: floorPlan?.name,
            cad: cadPlan ? { fileName: cadPlan.fileName, layer: selectedCadReference?.layer, skippedEntities: cadPlan.skippedEntities, outlines: cadPlan.outlines.map(({ layer, closed, area }) => ({ layer, closed, area })) } : undefined,
            birdseye: { status: adoptedBird ? "全屋鸟瞰已采用" : birdseyeCandidates.some((candidate) => candidate.inputKey === birdKey) ? "有 全屋鸟瞰待采用" : "暂无当前户型的 全屋鸟瞰", candidateNames: birdseyeCandidates.map((candidate) => findAsset(candidate.assetId)?.name || candidate.assetId), adoptedImageName: adoptedBird ? findAsset(adoptedBird.assetId)?.name : undefined },
            wholeHome: { status: adoptedWholeHome ? "全屋汇总已采用" : wholeHomeCandidates.length ? "有待确认全屋汇总" : canGenerateWholeHome ? "房间均已采用，可生成汇总" : "待完成房间方案", candidateNames: wholeHomeCandidates.map((candidate) => findAsset(candidate.assetId)?.name || candidate.assetId), adoptedImageName: adoptedWholeHome ? findAsset(adoptedWholeHome.assetId)?.name : undefined },
        rooms: rooms.map((room) => ({ id: room.id, name: room.name, type: room.type, brief: room.designPrompt ?? room.brief, furniturePlan: room.furniturePlan, furniturePlanSource: room.furniturePlanSource, referenceNames: room.referenceAssetIds.map((id) => findAsset(id)?.name || id), referenceTags: room.referenceAssetIds.flatMap((id) => assetTags[id] || []), furniture: (room.furnitureReferences || []).map((item) => ({ name: item.name, category: furnitureCategory(item), variant: item.variant, dimensions: roomFurnitureDimensions(item), styleTags: item.style_tags, materialTags: item.material_tags, colorTags: item.color_tags, roomTags: item.room_tags, functionTags: item.function_tags, visualDescription: item.visual_description, assetId: item.assetId })), status: roomStatus(room), candidateCount: room.candidates?.length || 0, candidates: (room.candidates || []).map((candidate) => ({ assetId: candidate.assetId, name: findAsset(candidate.assetId)?.name || candidate.assetId })), adoptedImageName: adoptedRoom(room) ? findAsset(adoptedRoom(room)!.assetId)?.name : undefined })),
            assets: includedAssets.map((asset) => ({ assetId: asset.assetId, name: asset.name, kind: asset.kind, tags: assetTags[asset.assetId] || [], role: [...(assistantAssetRoles.get(asset.assetId) || [])].join("、") || undefined })),
            selectedAsset: selectedImage ? { assetId: selectedImage.assetId, name: selectedImage.name, role: [...(assistantAssetRoles.get(selectedImage.assetId) || [])].join("、"), tags: assetTags[selectedImage.assetId] || [] } : undefined,
            canvas: {
                title: snapshot?.title || projectTitle,
                nodeCount: snapshot?.nodes.length || projectNodes.length,
                connectionCount: snapshot?.connections.length || projectConnections.length,
                selectedNodeIds: snapshot?.selectedNodeIds || canvasSelection.nodeIds,
                selectedNodeTitles: selectedNodes.map((node) => node.title),
                selectedNodes: selectedNodes.map((node) => ({ id: node.id, type: node.type, title: node.title, prompt: node.metadata?.composerContent || node.metadata?.prompt, assetIds: [...new Set([node.metadata?.assetId, ...(node.metadata?.images || []).filter((image) => image.status === "success").map((image) => image.assetId)].filter((id): id is string => Boolean(id)))] })),
                connections: (snapshot?.connections || projectConnections).map(({ fromNodeId, toNodeId }) => ({ fromNodeId, toNodeId })),
                viewport: snapshot?.viewport || { x: 0, y: 0, k: 1 },
            },
            document: { title: document.title, sections: document.sections.map(({ title, details, imageAssetId }) => ({ title, details, imageAssetId })) },
            question,
            history,
            images,
            attachments: attachments.map((attachment) => {
                const requestAttachment = { ...attachment };
                delete requestAttachment.projectAssetId;
                return requestAttachment;
            }),
            toolResults,
        };
        assertCurrentWorkflowProject(signal);
        const response = await generateInteriorDesignAdvice(request, signal);
        const analysis = response.analysis;
        if (!analysis?.prompt) return response;
        const roomId = analysis.promptRoomId || assistantCurrentRoom?.id;
        return { ...response, analysis: { ...analysis, promptRoomId: rooms.some(({ id }) => id === roomId) ? roomId : undefined } };
    };
    const applyAssistantToolCall = async (call: InteriorAssistantToolCall, attachments: InteriorAssistantAttachment[], signal: AbortSignal, onStep?: (step: InteriorAssistantToolStep) => void, retrySearches?: InteriorAssistantToolResult[]): Promise<InteriorAssistantToolStep[] | void> => {
        assertCurrentWorkflowProject(signal);
        if (call.name === "interior_ops") {
            const importedAttachments = importedAssistantAttachmentsRef.current;
            const steps: InteriorAssistantToolStep[] = [];
            const completeStep = (step: InteriorAssistantToolStep) => {
                steps.push(step);
                onStep?.(step);
            };
            for (const op of call.workflowOps || []) {
                if (signal.aborted || !isCurrentWorkflowProject()) {
                    completeStep({ operation: op.type, status: "failed", error: "操作已取消，后续步骤未执行。" });
                    continue;
                }
                const beforeAssets = getAvailableIds();
                const beforeRoomIds = new Set(roomsRef.current.map((room) => room.id));
                let operationExtra: Record<string, unknown> = {};
                const operationResult = () => ({
                    rooms: roomsRef.current.filter((room) => "roomId" in op ? room.id === op.roomId : op.type === "detect_rooms" ? !beforeRoomIds.has(room.id) : false).map((room) => ({
                        id: room.id, name: room.name, type: room.type, brief: room.designPrompt ?? room.brief, status: roomStatus(room), location: room.location, furniturePlan: room.furniturePlan, furniturePlanSource: room.furniturePlanSource,
                        referenceAssetIds: room.referenceAssetIds,
                        furniture: (room.furnitureReferences || []).map((item) => ({ catalogId: item.catalogId, name: item.name, category: furnitureCategory(item), variant: item.variant, dimensions: roomFurnitureDimensions(item), styleTags: item.style_tags, materialTags: item.material_tags, colorTags: item.color_tags, roomTags: item.room_tags, functionTags: item.function_tags, visualDescription: item.visual_description })),
                        candidates: (room.candidates || []).map((candidate) => ({
                            assetId: candidate.assetId,
                            name: findAsset(candidate.assetId)?.name,
                            current: Boolean(currentCandidate([candidate], candidate.assetId, roomCandidateKeys(room), getAvailableIds())),
                            ...(!beforeAssets.has(candidate.assetId) && candidate.furnitureMatches ? {
                                furnitureMatches: candidate.furnitureMatches.map(({ category, reference, issue }) => ({ category, referenceName: reference?.name, referenceSource: reference?.source, issue })),
                            } : {}),
                        })),
                        adoptedAssetId: adoptedRoom(room)?.assetId,
                    })),
                    createdAssets: [...getAvailableIds()].filter((id) => !beforeAssets.has(id)).map((assetId) => ({ assetId, name: findAsset(assetId)?.name })),
                    ...(op.type === "generate_concept" ? { candidates: birdseyeCandidatesRef.current.map(({ assetId }) => ({ assetId, name: findAsset(assetId)?.name })) } : {}),
                    ...(op.type === "generate_whole_home" ? { candidates: wholeHomeCandidatesRef.current.map(({ assetId }) => ({ assetId, name: findAsset(assetId)?.name })) } : {}),
                    activeRoomId: activeRoomIdRef.current,
                });
                try {
                    assertCurrentWorkflowProject(signal);
                    const operationRooms = roomsRef.current;
                    if (op.type === "detect_rooms") {
                        await detectRooms(true, signal);
                    } else if (op.type === "open_local_repaint") {
                        const context = getAgentContext();
                        const snapshot = context?.snapshot;
                        const node = snapshot?.selectedNodeIds.length === 1 ? snapshot.nodes.find(({ id }) => id === snapshot.selectedNodeIds[0]) : undefined;
                        if (!context || snapshot?.projectId !== projectId || !node || node.metadata?.assetId !== op.assetId) {
                            throw new Error("请在画布上选中要修改的一张鸟瞰或房间效果图。");
                        }
                        const source = resolveInteriorSelection(op.assetId, { floorPlanId, rooms: operationRooms,
                            birdseyeCandidates: birdseyeCandidatesRef.current, wholeHomeCandidates: wholeHomeCandidatesRef.current }, snapshot.nodes, snapshot.connections);
                        const owner = source.kind === "design" && source.owners.length === 1 ? source.owners[0] : undefined;
                        if (!owner || !owner.candidate.sourceAssetIds.includes(floorPlanId)) throw new Error("这张图缺少当前户型下可核对的候选来源。");
                        const roomId = op.targetRoomId ?? (owner.target.kind === "room" ? owner.target.roomId : undefined);
                        if (roomId && (!operationRooms.some((room) => room.id === roomId && roomReady(room))
                            || owner.target.kind === "room" && owner.target.roomId !== roomId)) throw new Error("指定房间与当前图片的布局资料不匹配。");
                        if (!context.openMaskEdit?.(node.id, { roomId, prompt: op.prompt })) throw new Error("画布选区已变化，请重新选择图片。");
                        operationExtra = { editorOpened: true, assetId: op.assetId, roomId };
                    } else if (op.type === "select_room") {
                    const room = operationRooms.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”，未执行后续操作。`);
                    setStage(4); setActiveRoomId(op.roomId); setInspector("assistant");
                    const asset = adoptedRoom(room) ? findAsset(adoptedRoom(room)!.assetId) : floorPlan;
                    if (asset) onOpenCanvas(asset);
                } else if (op.type === "update_room") {
                    const room = operationRooms.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”。`);
                    if (op.patch.type && !["客厅", "卧室", "餐厨", "书房", "卫生间", "阳台", "玄关", "其他"].includes(op.patch.type)) throw new Error(`“${op.patch.type}”不是可用的房间类型。`);
                    if (op.patch.name !== undefined && !op.patch.name.trim()) throw new Error("房间名称不能为空。");
                    setRooms((items) => items.map((item) => item.id === op.roomId ? {
                        ...item,
                        ...op.patch,
                        ...(op.patch.brief !== undefined && item.designPrompt !== undefined ? { designPrompt: op.patch.brief } : {}),
                        ...(op.patch.name !== undefined || op.patch.type !== undefined ? {
                            resultAssetId: undefined, layoutAnalysis: undefined,
                            ...(item.furniturePlanSource === "manual" ? {} : { furniturePlan: undefined, furniturePlanSource: undefined }),
                        } : {}),
                    } : item));
                } else if (op.type === "search_furniture") {
                    const room = roomsRef.current.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”，未执行家具搜索。`);
                    const catalog = await furnitureCatalog.list(signal);
                    assertCurrentWorkflowProject(signal);
                    const result = searchFurnitureCatalog(catalog, { query: op.query, group: op.group, preferences: op.preferences, maxWidthM: op.maxWidthM, maxDepthM: op.maxDepthM });
                    const searchedItems = furnitureSearchResultsRef.current.get(room.id) || new Map<string, FurnitureCatalogItem>();
                    result.items.forEach((item) => searchedItems.set(item.id, item));
                    furnitureSearchResultsRef.current.set(room.id, searchedItems);
                    operationExtra = {
                        furnitureSearch: { roomId: room.id, roomName: room.name, query: op.query, group: op.group, preferences: op.preferences, totalMatches: result.totalMatches, truncated: result.truncated, ...(result.rankedByCategory && result.relaxed ? { note: "按实际品类召回，颜色和材质偏好用于排序；不表示每件商品都符合全部偏好，风格请结合候选图片判断。" } : {}) },
                        furnitureItems: result.items.map((item) => ({ catalogId: item.id, name: item.name, category: furnitureCategory(item), type: item.type, group: item.group, variant: item.variant, shape: item.shape, colorCodes: item.colorCodes, styleTags: item.styleTags, materialTags: item.materialTags, colorTags: item.colorTags, roomTags: item.roomTags, functionTags: item.functionTags, searchAliases: item.searchAliases, visualDescription: item.visualDescription, productUrl: item.productUrl, dimensions: furnitureDimensions(item), imageUrl: furnitureImageUrl(item) })),
                    };
                } else if (op.type === "add_furniture_to_room") {
                    const room = roomsRef.current.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”，未加入家具。`);
                    const item = furnitureSearchResultsForRequestRef.current.get(room.id)?.get(op.catalogId);
                    if (!item) throw new Error("只能加入本次对话已搜索到的家具；请先按商品名称或特征搜索。");
                    setStage(4); setActiveRoomId(room.id); setInspector("assistant");
                    if (room.furnitureReferences?.some((reference) => reference.catalogId === item.id)) operationExtra = { furniture: { catalogId: item.id, name: item.name, status: "已关联到当前房间" } };
                    else {
                        const added = await addFurnitureReference(room, item);
                        assertCurrentWorkflowProject(signal);
                        if (!added) throw new Error(`家具“${item.name}”加入失败。`);
                        operationExtra = { furniture: { catalogId: item.id, name: item.name, status: "已加入当前房间参考" } };
                    }
                } else if (op.type === "attach_asset_to_room") {
                    const room = operationRooms.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”，未关联素材。`);
                    const asset = findAsset(op.assetId);
                    if (!asset) throw new Error(`项目素材“${op.assetName}”已不存在，未关联素材。`);
                    addRoomReferenceAssetId(room.id, asset.assetId);
                } else if (op.type === "import_attachment_to_room") {
                    const room = operationRooms.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”，未导入附件。`);
                    const attachment = attachments.find((item) => item.id === op.attachmentId && item.kind === "image" && item.status === "ready" && item.dataUrl);
                    if (!attachment) throw new Error(`找不到当前可用图片材料“${op.attachmentName}”，或材料不是可用图片。`);
                    let asset = importedAttachments.get(attachment.id);
                    if (!asset && attachment.projectAssetId) asset = findAsset(attachment.projectAssetId);
                    if (asset?.projectId !== projectId) asset = undefined;
                    if (!asset) {
                        const response = await fetch(attachment.dataUrl!, { signal });
                        if (!response.ok) throw new Error(`无法读取图片附件“${attachment.name}”。`);
                        const blob = await response.blob();
                        assertCurrentWorkflowProject(signal);
                        const file = new File([blob], attachment.name, { type: attachment.mimeType || blob.type || "image/png" });
                        asset = await importImage(projectId, file, signal);
                        assertCurrentWorkflowProject(signal);
                    }
                    if (!imageAssetsRef.current.some((item) => item.assetId === asset!.assetId)) pendingAssetsRef.current.set(asset!.assetId, asset!);
                    importedAttachments.set(attachment.id, asset!);
                    if (attachment.projectAssetId !== asset!.assetId) {
                        const materials = workflowStateRef.current.assistantMaterials || [];
                        saveAssistantMaterials(materials.map((item) => item.id === attachment.id ? { ...item, projectAssetId: asset!.assetId } : item));
                    }
                    addRoomReferenceAssetId(room.id, asset!.assetId);
                } else if (op.type === "archive_selected_result_to_room") {
                    const room = operationRooms.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”，未归档画布结果。`);
                    if (!roomReady(room)) throw new Error(`${op.roomName}的名称、类型或户型位置缺失，不能归档候选。`);
                    if (!selectedImageId || !selectedImage || selectionContext?.kind !== "design" || !selectionContext.derived || selectionContext.owners.length !== 1) throw new Error("当前选中图片没有唯一的画布来源候选，不能自动归档；请从候选列表选择来源后再精修。 ");
                    const owner = selectionContext.owners[0];
                    const sourceKey = owner.target.kind === "birdseye" ? birdKey : owner.target.kind === "whole-home" ? wholeHomeKeyForRooms(operationRooms) : roomCandidateKeys(operationRooms.find((item) => owner.target.kind === "room" && item.id === owner.target.roomId) || room);
                    const snapshot = getProject(projectId);
                    const nodes = snapshot?.nodes || projectNodes;
                    const connections = snapshot?.connections || projectConnections;
                    if (!refinementAssetIds(owner.candidate.assetId, nodes, connections).has(selectedImageId)) throw new Error("未找到当前图片与来源候选的画布血缘关系，未归档。 ");
                    const node = nodes.find((item) => item.metadata?.assetId === selectedImageId || item.metadata?.images?.some((image: { assetId?: string; status: string }) => image.assetId === selectedImageId && image.status === "success"));
                    const overviewId = roomBirdseyeId && (owner.target.kind === "birdseye" && owner.candidate.assetId === roomBirdseyeId
                        || owner.candidate.sourceAssetIds.includes(roomBirdseyeId)) ? roomBirdseyeId : undefined;
                    const candidate = createRefinementCandidate(owner.candidate, selectedImageId, sourceKey, room.candidates || [], getAvailableIds(), { sourceAssetId: owner.candidate.assetId, nodeId: node?.id, relation: "recorded", note: "由方案助手根据当前选中画布结果归档" }, node?.metadata?.model || imageConfig.model, { candidateInputKey: roomKeyWithBirdseye(room, overviewId), editMetadata: node?.metadata });
                    setRooms((items) => items.map((item) => item.id === room.id ? { ...item, candidates: [...(item.candidates || []), candidate] } : item));
                } else if (op.type === "generate_room_variants") {
                    if (!operationRooms.some((room) => room.id === op.roomId)) throw new Error(`找不到房间“${op.roomName}”。`);
                    let variantProducts: ReadonlyMap<string, FurnitureCatalogItem> | undefined;
                    if (retrySearches && op.variants.some(({ catalogIds }) => catalogIds.length)) {
                        const requestedIds = new Set(op.variants.flatMap(({ catalogIds }) => catalogIds));
                        const verifiedIds = new Set<string>();
                        for (const { result } of retrySearches) {
                            const search = result?.furnitureSearch as { roomId?: string } | undefined;
                            if (search?.roomId !== op.roomId || !Array.isArray(result?.furnitureItems)) continue;
                            for (const { catalogId } of result.furnitureItems) {
                                if (requestedIds.has(catalogId)) verifiedIds.add(catalogId);
                            }
                        }
                        const catalog = verifiedIds.size ? await furnitureCatalog.list(signal) : [];
                        assertCurrentWorkflowProject(signal);
                        variantProducts = new Map(catalog.filter(({ id }) => verifiedIds.has(id)).map((item) => [item.id, item]));
                    }
                    const variants: Array<{ name: string; style: string; status: "applied" | "failed" | "download"; assetIds: string[]; error?: string }> = [];
                    for (const variant of op.variants) {
                        try {
                            assertCurrentWorkflowProject(signal);
                            const room = roomsRef.current.find((item) => item.id === op.roomId);
                            if (!room) throw new Error(`找不到房间“${op.roomName}”。`);
                            const before = new Set((room.candidates || []).map((item) => item.assetId));
                            await generateRoom(room, true, undefined, { variant, signal, variantProducts });
                            assertCurrentWorkflowProject();
                            const assetIds = (roomsRef.current.find((item) => item.id === room.id)?.candidates || []).filter((item) => !before.has(item.assetId)).map((item) => item.assetId);
                            if (!assetIds.length) throw new Error("未生成有效候选。");
                            variants.push({ name: variant.name, style: variant.style, status: "applied", assetIds });
                        } catch (cause) {
                            assertCurrentWorkflowProject();
                            const downloadAvailable = cause instanceof AssistantImageStepError && Boolean(cause.recovery);
                            variants.push({ name: variant.name, style: variant.style, status: downloadAvailable ? "download" : "failed", assetIds: [],
                                error: downloadAvailable ? "成图已返回，待下载并保存" : signal.aborted ? "操作已停止" : cause instanceof Error ? cause.message : "方案生成失败。" });
                        }
                    }
                    const downloadCount = variants.filter((item) => item.status === "download").length;
                    const failedCount = variants.filter((item) => item.status === "failed").length;
                    operationExtra = {
                        variants, ...(downloadCount ? { downloadAvailable: true } : {}),
                        generatedCandidates: variants.flatMap(({ assetIds }) => assetIds.map((assetId) => ({ assetId, name: findAsset(assetId)?.name || assetId }))),
                    };
                    if (failedCount || downloadCount) {
                        completeStep({ operation: op.type, status: "failed", result: { ...operationResult(), ...operationExtra },
                            error: [`${variants.length - failedCount - downloadCount}/${variants.length} 套已保存`, downloadCount ? `${downloadCount} 套待下载` : "", failedCount ? `${failedCount} 套待重试` : ""].filter(Boolean).join("，") + "。" });
                        continue;
                    }
                } else if (op.type === "generate_room") {
                    const room = operationRooms.find((item) => item.id === op.roomId);
                    if (!room) throw new Error(`找不到房间“${op.roomName}”。`);
                    const layoutTimedOut = await generateRoom(room, true, op.prompt, { signal });
                    assertCurrentWorkflowProject();
                    const generated = (roomsRef.current.find((item) => item.id === room.id)?.candidates || []).filter(({ assetId }) => !beforeAssets.has(assetId));
                    const generatedCandidates = generated.map(({ assetId }) => ({ assetId, name: findAsset(assetId)?.name || assetId }));
                    if (!generatedCandidates.length) throw new Error("未保存新的房间候选。");
                    operationExtra = {
                        generatedNames: generatedCandidates.map(({ name }) => name),
                        generatedCandidates,
                        generationInput: { prompt: generated[0].prompt, references: generated[0].generationReferences?.map(({ label }) => label) ?? [] },
                        ...(layoutTimedOut ? { layoutNote: "房间布局分析超时，已沿用标注户型、已有拍摄方向和现有设计要求生成候选。" } : {}),
                    };
                } else if (op.type === "adopt_room_candidate") {
                    const room = operationRooms.find((item) => item.id === op.roomId);
                    const candidate = room?.candidates?.find((item) => item.assetId === op.assetId);
                    if (!room || !candidate) throw new Error(`找不到${op.roomName}的候选图片。`);
                    if (controllerRef.current || savingRefinement) throw new Error("工作流正在处理其他操作，请稍后采用候选。");
                    if (!roomReady(room) || !currentCandidate([candidate], candidate.assetId, roomCandidateKeys(room), getAvailableIds())) throw new Error(`${op.roomName}的名称、类型或户型位置缺失，或该候选已不符合当前设计条件。`);
                    setRooms((items) => items.map((item) => item.id === room.id ? { ...item, resultAssetId: candidate.assetId } : item));
                } else if (op.type === "generate_concept" || op.type === "generate_whole_home") {
                    const isConcept = op.type === "generate_concept";
                    if (isConcept) await generateBirdseye(true, op.count, signal);
                    else await generateWholeHome(true, op.count, signal);
                    assertCurrentWorkflowProject();
                    const generatedCandidates = (isConcept ? birdseyeCandidatesRef : wholeHomeCandidatesRef).current
                        .filter(({ assetId }) => !beforeAssets.has(assetId)).map(({ assetId }) => ({ assetId, name: findAsset(assetId)?.name || assetId }));
                    operationExtra = { generatedCandidates, generatedNames: generatedCandidates.map(({ name }) => name) };
                }
                    assertCurrentWorkflowProject();
                    completeStep({ operation: op.type, status: "applied", result: { ...operationResult(), ...operationExtra } });
                } catch (cause) {
                    if (!isCurrentWorkflowProject()) throw cause;
                    const birdCandidates = op.type === "generate_concept" ? birdseyeCandidatesRef.current : op.type === "generate_whole_home" ? wholeHomeCandidatesRef.current : undefined;
                    const generatedCandidates = birdCandidates?.filter(({ assetId }) => !beforeAssets.has(assetId))
                        .map(({ assetId }) => ({ assetId, name: findAsset(assetId)?.name || assetId }));
                    const downloadAvailable = cause instanceof AssistantImageStepError && Boolean(cause.recovery);
                    const remainingCount = (op.type === "generate_concept" || op.type === "generate_whole_home") && generatedCandidates
                        ? (op.count ?? imageCount) - generatedCandidates.length - Number(downloadAvailable) : undefined;
                    completeStep({ operation: op.type, status: "failed", result: {
                        ...operationResult(), generatedCandidates, remainingCount,
                        ...(downloadAvailable ? { downloadAvailable: true } : {}),
                    }, error: cause instanceof Error ? cause.message : "操作执行失败。" });
                }
            }
            return steps;
        }
        if (call.name === "canvas_ops") {
            assertCurrentWorkflowProject(signal);
            const context = getAgentContext();
            if (!context) throw new Error("当前画布尚未准备好，请稍后重试。");
            if (context.snapshot.projectId !== projectId) throw new Error("画布项目仍在切换，请稍后重试。");
            if (!call.ops?.length) throw new Error("AI 没有提供可执行的画布操作。");
            const snapshot = context.applyOps(call.ops);
            return [{ operation: "canvas_ops", status: "applied", result: {
                nodes: snapshot.nodes.map(({ id, type, title, metadata }) => ({ id, type, title, assetId: metadata?.assetId })),
                connections: snapshot.connections.map(({ fromNodeId, toNodeId }) => ({ fromNodeId, toNodeId })),
                selectedNodeIds: snapshot.selectedNodeIds,
                generationStatus: call.ops.some((op) => op.type === "run_generation") ? "已触发生成，尚未收到生成结果，不能视作候选已完成" : undefined,
            } }];
        }
        const patch = call.patch;
        if (!patch) throw new Error("AI 没有提供可应用的文档内容。");
        assertCurrentWorkflowProject(signal);
        const currentDocument = documentDraftRef.current || documentContent;
        const validAssetIds = getAvailableIds();
        const updates = patch.sections?.map((section) => {
            const title = typeof section.title === "string" && section.title.trim() ? section.title.trim() : "未命名章节";
            const previousIndex = section.sourceTitle ? currentDocument.sections.findIndex((item) => item.title === section.sourceTitle) : -1;
            const matchingIndex = previousIndex >= 0 ? previousIndex : currentDocument.sections.findIndex((item) => item.title === title);
            const previous = matchingIndex >= 0 ? currentDocument.sections[matchingIndex] : undefined;
            const imageAssetId = typeof section.imageAssetId === "string" && validAssetIds.has(section.imageAssetId)
                ? section.imageAssetId
                : previous?.imageAssetId;
            const workflowRef = imageAssetId === previous?.imageAssetId ? previous?.workflowRef : undefined;
            return {
                index: matchingIndex,
                title,
                section: {
                    title,
                    details: Array.isArray(section.details) ? section.details.filter((detail): detail is string => typeof detail === "string" && Boolean(detail.trim())).map((detail) => detail.trim()) : previous?.details || [],
                    ...(imageAssetId ? { imageAssetId } : {}),
                    ...(workflowRef ? { workflowRef } : {}),
                } as InteriorDocumentSection,
            };
        });
        const updatesByIndex = new Map<number, InteriorDocumentSection>();
        const additions: InteriorDocumentSection[] = [];
        for (const update of updates || []) {
            if (update.index < 0) additions.push(update.section);
            else updatesByIndex.set(update.index, update.section);
        }
        const sections = patch.replaceSections === true
            ? (updates || []).map(({ section }) => section)
            : [...currentDocument.sections.map((section, index) => updatesByIndex.get(index) || section), ...additions];
        const patchedDocument = { ...currentDocument, ...(typeof patch.title === "string" && patch.title.trim() ? { title: patch.title.trim() } : {}), ...(sections.length ? { sections } : {}), updatedAt: new Date().toISOString() };
        const currentWorkflow = { ...workflowStateRef.current, rooms: storedRoomsRef.current };
        const nextDocument = attachInteriorDocumentWorkflowRefs(patchedDocument, currentWorkflow);
        assertCurrentWorkflowProject(signal);
        documentSaveRetryRef.current = nextDocument;
        if (!await persistWorkflow({ ...currentWorkflow, document: nextDocument }, true)) throw new Error("文档草稿保存失败，请重试。");
        assertCurrentWorkflowProject(signal);
        documentSaveRetryRef.current = undefined;
        documentDirtyRef.current = true;
        setDocumentDraft(nextDocument);
        setDocumentOpen(true);
        return [{ operation: "document_patch", status: "applied", result: { title: nextDocument.title, sections: nextDocument.sections.map(({ title, imageAssetId }) => ({ title, imageAssetId })), saved: true } }];
    };
    const activeRoom = stage === 4 ? rooms.find((room) => room.id === activeRoomId) || rooms[0] : undefined;
    const activeBirdseyeCrop = activeRoom && roomBirdseyeCrop(activeRoom, roomBirdseyeId);
    const focusBirdseye = activeRoom && birdseyeFocusEditor?.projectId === projectId && birdseyeFocusEditor.roomId === activeRoom.id
        && birdseyeFocusEditor.assetId === roomBirdseyeId ? findAsset(birdseyeFocusEditor.assetId) : undefined;
    const canAdoptCadCrop = Boolean(cadFloorPlanCrop
        && (!projectCadDrawing?.adoptedFromRevision || projectCadDrawing.registration?.floorPlanId !== floorPlanId));
    const activeCadVariant = activeProjectCadPlanVariant(projectCadDrawing);
    const canRestoreCadWorkspace = Boolean(activeCadVariant?.registration && cadPlanWorkspaces.some(({ floorPlanId }) =>
        floorPlanId === activeCadVariant.registration?.floorPlanId));
    const activeRoomConditions = activeRoom && manualRoomConditions(activeRoom, projectCadDrawing);
    const activeRoomPreview = activeRoom && roomGenerationPreview?.projectId === projectId && roomGenerationPreview.roomId === activeRoom.id ? roomGenerationPreview : undefined;
    const appearanceWarning = activeRoom && floorPlan && appearanceReferenceWarning(activeRoom, floorPlanId, floorPlan);
    const preparedRoom = activeRoomPreview && activeRoomConditions?.key === activeRoomPreview.key
        && activeRoomPreview.sourceAssetIds.every((id) => availableIds.has(id)) ? activeRoomPreview : undefined;
    const hasRoomLayout = Boolean(activeRoom && getPlanEntities(activeRoom).length);
    const wantsPerspective = activeRoomConditions?.kinds.includes("perspective") === true;
    const needsRoomGeometry = wantsPerspective || activeRoomConditions?.kinds.includes("local-plan");
    const missingBirdseye = Boolean(activeRoomConditions?.kinds.includes("birdseye") && !activeRoomConditions.overviewId);
    const missingRoomReferenceIds = [...new Set([...(activeRoomConditions?.assetIds ?? []), activeRoom?.cameraReferenceAssetId].filter((id): id is string => id !== undefined && !availableIds.has(id)))];
    const missingRoomLayout = Boolean(needsRoomGeometry && activeRoom?.useFloorPlanLayout && !hasRoomLayout);
    const missingRoomCamera = Boolean(needsRoomGeometry && activeRoom && !getRoomCamera(activeRoom, floorPlanId));
    const needsAiFurnitureMatching = Boolean(activeRoomConditions?.kinds.includes("local-plan")
        && activeRoomConditions.assetIds.length && activeRoom?.useAiFurnitureMatching);
    const canPrepareRoomInput = Boolean(projectId && readyProjectId === projectId && !loading && activeRoom && floorPlan && roomReady(activeRoom)
        && !missingBirdseye && !missingRoomLayout && !missingRoomReferenceIds.length);
    const editedRoomPrompt = activeRoom && roomPromptEdit(activeRoom);
    const draftFurniture = () => {
        if (!activeRoom) return;
        const inventory = activeRoom.furniturePlan;
        if (floorPlan && activeRoom.location && !activeRoom.useFloorPlanLayout && !activeRoom.layoutAnalysis?.cadRevision) {
            const items = generationRoomFurniture(activeRoom, floorPlan, true, roomPromptRequirements(style, activeRoom)) ?? [];
            if (activeRoomConditions?.kinds.some((kind) => kind === "local-plan" || kind === "full-plan")) {
                const marks = roomFurnitureMarks(items, activeRoom.location, floorPlan);
                if (marks.length) return [roomFurnitureStyleText(items, marks),
                    markedFurnitureRelations(items, marks, activeRoom.location, floorPlan, getRoomCamera(activeRoom, floorPlanId), perspectiveFrame)].filter(Boolean).join("\n");
            }
            const camera = getRoomCamera(activeRoom, floorPlanId);
            const hasPlanReference = activeRoomConditions?.kinds.some((kind) => kind === "local-plan" || kind === "full-plan");
            return [hasPlanReference ? eyeLevelLayoutText(items, activeRoom, floorPlan, perspectiveFrame, camera)
                : roomFurnitureCameraLayoutText(items, activeRoom, floorPlan, perspectiveFrame, camera),
                roomFurnitureStyleText(items, [], undefined, undefined, Boolean(activeRoomConditions?.kinds.some((kind) => kind === "local-plan" || kind === "full-plan")))].filter(Boolean).join("\n");
        }
        const hasPlanReference = activeRoomConditions?.kinds.some((kind) => kind === "local-plan" || kind === "full-plan");
        return [hasPlanReference ? roomFurniturePlanText(inventory) : roomFurnitureTypesText(inventory)
            + (floorPlan && activeRoom && getRoomCamera(activeRoom, floorPlanId)
                ? "\n" + roomFurnitureCameraLayoutText(inventory, activeRoom, floorPlan, perspectiveFrame, getRoomCamera(activeRoom, floorPlanId))
                : ""),
            roomFurnitureStyleText(inventory, [], undefined, undefined, Boolean(hasPlanReference))].filter(Boolean).join("\n");
    };
    const layoutDraft = activeRoom && hasCurrentRoomLayout(activeRoom, floorPlanId) ? roomPromptSections({
        task: `生成「${activeRoom.name}」的眼平室内效果图。`, referenceNotes: [],
        camera: activeRoomConditions?.kinds.some((kind) => kind === "local-plan" || kind === "full-plan")
            ? "从目标房间的拍摄机位水平取景，保留平面参考中可见墙体与开口。"
            : activeRoomConditions?.kinds.includes("perspective") ? "以眼平透视底稿锁定机位、方向和画幅。"
                : activeRoomConditions?.kinds.includes("birdseye") ? "依照鸟瞰参考的方向，从已保存机位眼平水平取景。"
                    : "按已保存机位眼平水平取景，家具位置以画面方位描述。",
        space: floorPlan && activeRoomConditions?.kinds.some((kind) => kind === "local-plan" || kind === "full-plan") ? (activeRoom.layoutAnalysis?.structureEdges?.length
            ? roomBoundaryText(activeRoom, floorPlan, getFloorPlanAnnotations(rooms, floorPlanId).filter(({ id }) => id !== activeRoom.id),
                false, getRoomCamera(activeRoom, floorPlanId))
            : [cameraSpaceText(activeRoom, getRoomCamera(activeRoom, floorPlanId), floorPlan, perspectiveFrame),
                roomBoundaryText(activeRoom, floorPlan, [], false, getRoomCamera(activeRoom, floorPlanId))].filter(Boolean).join("\n")) : undefined,
        furniture: draftFurniture(),
        requirements: roomPromptRequirements(style, activeRoom),
        photography: roomPhotographyText(activeRoom, roomPromptRequirements(style, activeRoom), Boolean(activeRoomConditions?.overviewId),
            Boolean(activeRoom.layoutAnalysis?.structureEdges?.some((edge) => edge.kind === "window" || edge.kind === "glazing"))),
    }) : undefined;
    const visibleRoomPrompt = activeRoom ? effectiveRoomPrompt(activeRoom, preparedRoom?.prompt ?? (!editedRoomPrompt ? layoutDraft : undefined)) : "";
    const explicitDraft = activeRoom?.generationReferenceKinds?.includes("perspective") ?? activeRoom?.usePerspectiveDraft === true;
    const canAutoPrepareRoomInput = canPrepareRoomInput && (wantsPerspective && explicitDraft || !missingRoomCamera && !needsAiFurnitureMatching);
    const roomPreparationKey = canAutoPrepareRoomInput && activeRoomConditions ? JSON.stringify([projectId, activeRoomConditions.key]) : undefined;
    const autoPrepareRoomRef = useRef<() => void>(() => {});
    autoPrepareRoomRef.current = () => {
        if (!activeRoom || !canAutoPrepareRoomInput || preparedRoom || savingRefinement || controllerRef.current) return;
        void generateRoom(activeRoom, false, undefined, { automatic: true });
    };
    useEffect(() => {
        if (!roomPreparationKey) { attemptedRoomPreparation.current = undefined; return; }
        if (busy || savingRefinement || preparedRoom || attemptedRoomPreparation.current === roomPreparationKey) return;
        const timer = setTimeout(() => {
            attemptedRoomPreparation.current = roomPreparationKey;
            autoPrepareRoomRef.current();
        }, 250);
        return () => clearTimeout(timer);
    }, [busy, preparedRoom, roomPreparationKey, savingRefinement]);
    const showingBird = stage === 3;
    const showingWholeHome = stage === 5;
    const ready = Boolean(projectId) && readyProjectId === projectId && !loading;
    const selectedTarget: InteriorRefinementTarget = showingBird || (!showingWholeHome && !activeRoom) ? { kind: "birdseye" } : showingWholeHome ? { kind: "whole-home" } : { kind: "room", roomId: activeRoom!.id };
    const selectedCandidates = selectedTarget.kind === "birdseye" ? birdseyeCandidates : selectedTarget.kind === "whole-home" ? wholeHomeCandidates : activeRoom?.candidates || [];
    const selectedKey = selectedTarget.kind === "birdseye" ? birdKey : selectedTarget.kind === "whole-home" ? wholeHomeKey : activeRoom ? roomCandidateKeys(activeRoom) : "";
    const selectedAdopted = selectedTarget.kind === "birdseye" ? adoptedBird : selectedTarget.kind === "whole-home" ? adoptedWholeHome : activeRoom ? adoptedRoom(activeRoom) : undefined;
    const selectedTitle = selectedTarget.kind === "birdseye" ? "全屋鸟瞰" : selectedTarget.kind === "whole-home" ? "全屋鸟瞰汇总" : activeRoom?.name || "房间";
    const openSection = (nextStage: number, roomId?: string, focus = true) => {
        setInventoryRoomId(undefined);
        attemptedRoomPreparation.current = undefined;
        setRoomGenerationPreview(undefined);
        setBirdseyeFocusEditor(undefined);
        setStage(nextStage);
        setActiveRoomId(roomId);
        setInspector("project");
        setRightPanelRequest((request) => request + 1);
        if (!focus) return;
        const room = rooms.find((item) => item.id === roomId);
        const candidate = nextStage === 3 ? adoptedBird || currentBirdCandidate : nextStage === 5 ? adoptedWholeHome || [...wholeHomeCandidates].reverse().find((item) => currentCandidate([item], item.assetId, wholeHomeKey, availableIds)) : room ? adoptedRoom(room) || [...(room.candidates || [])].reverse().find((item) => currentCandidate([item], item.assetId, roomCandidateKeys(room), availableIds)) : undefined;
        const asset = candidate ? findAsset(candidate.assetId) : nextStage === 0 ? floorPlan : undefined;
        if (asset) onOpenCanvas(asset);
    };
    const openRefinement = (target: InteriorRefinementTarget, selected?: { sourceId?: string; resultId?: string }) => {
        setRefinementSelection(selected);
        setRefinementTarget(target);
        setError("");
    };
    const openOwner = (owner: InteriorSelectionOwner) => openSection(owner.target.kind === "birdseye" ? 3 : owner.target.kind === "whole-home" ? 5 : 4, owner.target.kind === "room" ? owner.target.roomId : undefined, false);
    const ownerReady = (owner: InteriorSelectionOwner) => {
        if (owner.target.kind === "birdseye") return Boolean(currentCandidate([owner.candidate], owner.candidate.assetId, birdKey, availableIds));
        if (owner.target.kind === "whole-home") return Boolean(canGenerateWholeHome && currentCandidate([owner.candidate], owner.candidate.assetId, wholeHomeKey, availableIds));
        const room = rooms.find((item) => owner.target.kind === "room" && item.id === owner.target.roomId);
        return Boolean(room && roomReady(room) && currentCandidate([owner.candidate], owner.candidate.assetId, roomCandidateKeys(room), availableIds));
    };
    const ownerAdopted = (owner: InteriorSelectionOwner) => ownerReady(owner) && (owner.target.kind === "birdseye" ? birdseyeAssetId === owner.candidate.assetId : owner.target.kind === "whole-home" ? wholeHomeAssetId === owner.candidate.assetId : rooms.some((room) => owner.target.kind === "room" && room.id === owner.target.roomId && room.resultAssetId === owner.candidate.assetId));
    const adoptOwner = (owner: InteriorSelectionOwner) => {
        if (owner.target.kind === "birdseye") adoptBird(owner.candidate);
        else if (owner.target.kind === "whole-home") adoptWholeHome(owner.candidate);
        else {
            const room = rooms.find((item) => owner.target.kind === "room" && item.id === owner.target.roomId);
            if (room) adoptRoom(room, owner.candidate);
        }
    };
    const updateRoom = (patch: Partial<Room>) => {
        if (activeRoom) setRooms((items) => items.map((room) => room.id === activeRoom.id ? { ...room, ...patch, ...(patch.name !== undefined || patch.type !== undefined ? { layoutAnalysis: undefined, ...(room.furniturePlanSource === "manual" ? {} : { furniturePlan: undefined, furniturePlanSource: undefined }) } : {}) } : room));
    };
    const saveRoomLocation = (roomId: string, location: RoomLocation, camera?: RoomCamera) => {
        setRooms((items) => items.map((room) => {
            if (room.id !== roomId) return room;
            const linked = cadBoundariesRef.current.has(roomId);
            const locationChanged = !linked && JSON.stringify(room.location) !== JSON.stringify(location);
            const cameraChanged = JSON.stringify(room.camera) !== JSON.stringify(camera);
            if (!locationChanged && !cameraChanged) return room;
            return {
                ...room, location: linked ? room.location : location, camera, resultAssetId: undefined,
                layoutAnalysis: locationChanged ? undefined : layoutAfterCameraChange(room, floorPlanId, camera),
                ...(locationChanged && room.furniturePlanSource !== "manual" ? { furniturePlan: undefined, furniturePlanSource: undefined } : {}),
            };
        }));
        setLocationEditor(undefined);
        if (stage !== 4 || activeRoomId !== roomId) openSection(4, roomId, false);
        else setRoomGenerationPreview(undefined);
    };
    const savePlanLayout = (layout: FloorPlanLayout, changes: RoomGeometryChange[]) => {
        if (!isCurrentWorkflowProject() || layout.floorPlanId !== workflowStateRef.current.floorPlanId) return false;
        if (changes.length) {
            const byRoom = new Map(changes.map((change) => [change.roomId, change]));
            const source = roomsRef.current;
            const matches = changes.every(({ roomId, before }) => {
                const room = source.find(({ id }) => id === roomId);
                return !cadBoundariesRef.current.has(roomId) && room && room.location === before.location && room.camera === before.camera
                    && room.layoutAnalysis === before.layoutAnalysis && room.furniturePlan === before.furniturePlan
                    && room.furniturePlanSource === before.furniturePlanSource && room.resultAssetId === before.resultAssetId;
            });
            if (!matches) return false;
            setRooms((items) => items.map((room) => {
                const change = byRoom.get(room.id);
                return change ? { ...room, ...change.after } : room;
            }));
            setRoomGenerationPreview(undefined);
        }
        setFloorPlanLayouts((items) => [...items.filter((item) => item.floorPlanId !== layout.floorPlanId), layout]);
        return true;
    };
    const updateRoomReferenceAssetIds = (roomId: string, ids: string[], kinds: RoomReferenceKind[]) => {
        const nextIds = [...new Set(ids)];
        setRooms((items) => items.map((room) => room.id === roomId ? {
            ...room,
            generationReferenceKinds: kinds,
            referenceAssetIds: nextIds,
            furniturePlan: room.furniturePlan?.map((item) => {
                if (!item.reference || nextIds.includes(item.reference.assetId)) return item;
                const { reference, ...layout } = item;
                return layout;
            }),
            furnitureReferences: room.furnitureReferences?.filter((item) => nextIds.includes(item.assetId)),
        } : room));
    };
    const addRoomReferenceAssetId = (roomId: string, assetId: string) => {
        setRooms((items) => items.map((room) => room.id === roomId && !room.referenceAssetIds.includes(assetId)
            ? { ...room, referenceAssetIds: [...room.referenceAssetIds, assetId] }
            : room));
    };
    const importFurnitureItem = async (item: FurnitureCatalogItem, signal: AbortSignal) => {
        assertCurrentWorkflowProject(signal);
        const existing = roomsRef.current.flatMap((room) => [
            ...(room.furnitureReferences || []),
            ...(room.candidates || []).flatMap((candidate) => [
                ...(candidate.designVariant?.furniture || []),
                ...(candidate.furnitureMatches || []).flatMap(({ reference }) => reference?.catalogId ? [reference] : []),
            ]),
        ]).find((reference) => reference.catalogId === item.id && findAsset(reference.assetId));
        const planProduct = workflowStateRef.current.floorPlanLayouts?.flatMap(({ entities }) => entities.flatMap((entity) =>
            entity.kind === "furniture" && entity.product?.catalogId === item.id ? [entity.product] : []))
            .find(({ assetId }) => findAsset(assetId));
        const existingAssetId = existing?.assetId ?? planProduct?.assetId;
        let asset = existingAssetId ? findAsset(existingAssetId) : importedFurnitureRef.current.get(item.id);
        if (!asset || !findAsset(asset.assetId)) {
            const blob = await furnitureCatalog.readImage(item, signal);
            assertCurrentWorkflowProject(signal);
            const extension = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
            asset = await importImage(projectId, new File([blob], `${item.id}-${item.name}.${extension}`, { type: blob.type || "image/jpeg" }), signal);
            assertCurrentWorkflowProject(signal);
            if (asset.projectId !== projectId) throw new Error("家具图片不属于当前项目，未关联方案。");
            if (!imageAssetsRef.current.some((current) => current.assetId === asset!.assetId)) pendingAssetsRef.current.set(asset.assetId, asset);
            importedFurnitureRef.current.set(item.id, asset);
        }
        const reference: InteriorFurnitureReference = {
            catalogId: item.id, assetId: asset.assetId, name: item.name, type: item.type, group: item.group, variant: item.variant,
            ...(item.shape ? { shape: item.shape } : {}),
            ...(item.styleTags?.length ? { style_tags: item.styleTags } : {}), ...(item.materialTags?.length ? { material_tags: item.materialTags } : {}),
            ...(item.colorTags?.length ? { color_tags: item.colorTags } : {}), ...(item.roomTags?.length ? { room_tags: item.roomTags } : {}),
            ...(item.functionTags?.length ? { function_tags: item.functionTags } : {}), ...(item.visualDescription ? { visual_description: item.visualDescription } : {}),
            ...(item.widthM ? { width_m: item.widthM } : {}), ...(item.depthM ? { depth_m: item.depthM } : {}),
            ...(item.heightM ? { height_m: item.heightM } : {}), ...(item.diameterM ? { diameter_m: item.diameterM } : {}),
        };
        return { asset, reference };
    };
    const addFurnitureReference = async (room: Room, item: FurnitureCatalogItem, kinds?: RoomReferenceKind[]) => {
        if (busy || room.furnitureReferences?.some((reference) => reference.catalogId === item.id)) return false;
        const controller = new AbortController();
        controllerRef.current = controller;
        setBusy(true); setError("");
        try {
            const { asset, reference: furnitureReference } = await importFurnitureItem(item, controller.signal);
            if (!roomsRef.current.some((current) => current.id === room.id)) throw new Error("目标房间已移除，图片已导入项目素材库。");
            setRooms((items) => items.map((current) => current.id === room.id ? {
                ...current,
                ...(kinds ? { generationReferenceKinds: kinds } : {}),
                referenceAssetIds: current.referenceAssetIds.includes(asset.assetId) ? current.referenceAssetIds : [...current.referenceAssetIds, asset.assetId],
                furnitureReferences: [...(current.furnitureReferences || []), furnitureReference],
            } : current));
            return true;
        } catch (cause) {
            if (!controller.signal.aborted && isCurrentWorkflowProject()) setError(cause instanceof Error ? cause.message : `家具“${item.name}”加入失败。`);
            return false;
        } finally {
            if (controllerRef.current === controller) { controllerRef.current = null; setBusy(false); }
        }
    };
    const addRoom = () => {
        const room = createDefaultRoom(`房间 ${rooms.length + 1}`, "卧室");
        setRooms((items) => [...items, room]);
        openSection(4, room.id);
    };
    const navigationItem = (label: string, detail: string, selected: boolean, onClick: () => void, key?: string) => <button key={key} type="button" className="canvas-project-nav-item flex w-full items-center justify-between gap-2 rounded px-2.5 py-2 text-left text-[13px] transition hover:bg-black/5 dark:hover:bg-white/10" data-selected={selected} style={{ background: selected ? theme.toolbar.activeBg : undefined }} aria-pressed={selected} onClick={onClick}><span className="min-w-0 truncate font-medium">{label}</span><span className="shrink-0 text-[11px]" style={{ color: theme.node.muted }}>{detail}</span></button>;
    const leftPanel = <>
        <div className="canvas-workflow-tabs flex shrink-0 gap-4 border-b px-3" style={{ borderColor: theme.toolbar.border }}>{([['project', '项目'], ['assets', '素材']] as const).map(([value, label]) => <button key={value} type="button" className="relative h-9 text-[13px] font-medium" style={{ color: leftTab === value ? theme.node.text : theme.node.muted }} aria-pressed={leftTab === value} onClick={() => setLeftTab(value)}>{label}{leftTab === value ? <span className="absolute inset-x-0 bottom-0 h-0.5" style={{ background: theme.node.activeStroke }} /> : null}</button>)}</div>
        {leftTab === "assets" ? assetPanel : <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
            <div className="px-2.5 pb-2 pt-1"><h1 className="truncate text-[13px] font-semibold" title={projectTitle}>{projectTitle}</h1><p className="mt-0.5 text-[11px]" style={{ color: theme.node.muted }}>{workingCopyName || "当前工作稿"}</p></div>
            {navigationItem("户型与全屋要求", floorPlan ? "已选户型" : "待设置", !showingBird && !showingWholeHome && !activeRoom, () => openSection(0))}
            <div className="mb-1 mt-3 flex items-center justify-between px-2.5"><h2 className="text-[11px] font-medium" style={{ color: theme.node.muted }}>房间 · {rooms.filter((room) => adoptedRoom(room)).length}/{rooms.length} 已采用</h2><Button type="text" size="small" disabled={!ready || busy} icon={<Plus className="size-3.5" />} aria-label="添加房间" onClick={addRoom} /></div>
            {rooms.map((room) => navigationItem(room.name || "未命名房间", roomStatus(room), activeRoom?.id === room.id, () => openSection(4, room.id), room.id))}
            {navigationItem("全屋鸟瞰汇总", adoptedWholeHome ? "已采用" : wholeHomeCandidates.length ? `${wholeHomeCandidates.length} 个候选` : canGenerateWholeHome ? "可生成" : "待完成房间", showingWholeHome, () => openSection(5))}
            {!rooms.length ? <p className="px-3 py-2 text-xs" style={{ color: theme.node.muted }}>添加房间，分别推敲设计方案。</p> : null}
            <Button type="text" size="small" className="mt-3 w-full !justify-start" disabled={!ready} icon={<FileText className="size-3.5" />} onClick={() => setDocumentOpen(true)}>设计文档</Button>
        </div>}
    </>;
    const notices = <>
        {!ready ? <Alert type={error ? "error" : "info"} showIcon message={error || "正在读取本地设计工作稿…"} /> : null}
        {ready && error ? <Alert type="error" showIcon
            message={roomDetection ? "户型房间识别失败" : roomLayoutError ? "房间布局识别失败" : furnitureMatching ? "家具参考图匹配失败"
                : errorKind === "roomInput" ? "准备房间生图输入失败" : errorKind === "roomGateway" ? "房间生图请求未完成"
                : errorKind === "roomSave" ? "网关已返回结果，保存房间候选失败" : errorKind === "wholeHomeSave" ? "已生成，成图下载或保存失败" : error}
            description={roomDetection ? <div>
                <p>{error}</p>
                <p className="mt-1">也可在房间面板手动设置范围和拍摄方向。</p>
                <Button className="mt-1" type="text" size="small" disabled={busy || !floorPlan} onClick={() => void detectRooms()}>重试房间识别</Button>
            </div> : roomLayoutError ? <p className="break-words">{error}</p> : furnitureMatching ? <div className="break-words">
                <p>{error}</p>
                <p className="mt-1">可在「房间资料」中指定图片对应的家具。</p>
            </div> : errorKind === "roomGateway" ? <><p>{error}</p><p>{imageGatewayStatus}</p></>
                : (errorKind === "roomSave" || errorKind === "wholeHomeSave") && resultUrl ? <>
                    <p>{error}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                        <a href={resultUrl} target="_blank" rel="noopener noreferrer">打开本次成图</a>
                    </div>
                </>
                : errorKind ? error : imageGatewayStatus}
            action={errorKind && errorKind !== "roomGateway" ? undefined : <Button type="text" size="small" onClick={onCheckImageGateway}>{imageGatewayReady ? "重新检查" : "检查生图网关"}</Button>}
            closable onClose={() => setError("")} /> : null}
        {ready && inspector !== "assistant" && currentDownloads.length > 0 ? <Alert type="warning" showIcon message={`${currentDownloads.length} 张成图待保存`}
            action={currentDownloads.length === 1
                ? <Button type="text" size="small" disabled={busy} onClick={() => void retryGeneratedResult(currentDownloads[0])}>重试下载并保存</Button>
                : <Dropdown disabled={busy} trigger={["click"]} menu={{ items: currentDownloads.map((item) => ({ key: item.id, label: item.name, onClick: () => void retryGeneratedResult(item) })) }}>
                    <Button type="text" size="small" disabled={busy}>重试下载并保存</Button>
                </Dropdown>} /> : null}
        {saveFailed ? <Alert type="error" showIcon message="当前工作稿尚未保存" description="请检查浏览器存储空间，重试成功前不要关闭页面。" action={<Button type="text" disabled={busy} onClick={() => void retryWorkflowSave()}>重试保存</Button>} /> : null}
        {pendingRefinement ? <Alert type="info" message="有待归入的精修结果" action={<div className="flex flex-wrap"><Button type="text" size="small" disabled={busy} onClick={() => openRefinement(pendingRefinement.target, { sourceId: pendingRefinement.sourceAssetId, resultId: selectedImage && !excludedRefinements.has(selectedImage.assetId) ? selectedImage.assetId : undefined })}>选择结果</Button><Button type="text" size="small" disabled={busy} onClick={() => setPendingRefinement(undefined)}>结束精修</Button></div>} /> : null}
        {busy ? <p className="text-xs" role="status">{workingDetail || "正在处理，请稍候…"}</p> : null}
    </>;
    const updateImageSetting = (key: "quality" | "size" | "count" | "background", value: string) => setImageSettings((current) => ({ ...current, [key]: value }));
    const generationSettings = () => <div className="mt-4 border-t pt-3" style={{ borderColor: theme.toolbar.border }}>
        <div className="mb-2 flex items-center justify-between gap-2"><span className="text-[11px] font-medium">生图设置</span><CanvasModelPicker preferences={interiorGenerationPreferences} value={imageConfig.model} capability="image" onChange={(model) => setImageSettings((current) => ({ ...current, model }))} onMissingConfig={() => setError("当前没有可用的图片模型，请检查本地生图网关配置。")} className="h-7 min-w-0 max-w-[190px] rounded-md px-2 text-[11px]" /></div>
        <ImageSettingsPanel config={imageConfig} onConfigChange={updateImageSetting} theme={theme} showTitle={false} className="w-full space-y-3 px-0 py-0" maxCount={15} quickCount={4} />
        {imageComplexity(imageConfig.model, "low") && <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
            <span>图像规划复杂度</span>
            <Select size="small" className="w-32" value={imageComplexity(imageConfig.model, imageSettings.complexity) ?? "default"} onChange={(value: string) =>
                setImageSettings((current) => ({ ...current, complexity: value === "default" ? undefined : imageComplexity(imageConfig.model, value) }))}
                options={[{ value: "default", label: "模型默认" }, { value: "low", label: "低" }, { value: "medium", label: "中" }, { value: "high", label: "高" }]} />
        </div>}
    </div>;
    const locatedRooms = rooms.filter(roomReady);
    const inventoryRoom = locatedRooms.find((item) => item.id === inventoryRoomId);
    const inventoryImages = imageAssets.filter((asset) => asset.projectId === projectId && !excludedRefinements.has(asset.assetId)).map((asset) => {
        const product = knownFurniture.get(asset.assetId);
        return { value: asset.assetId, label: product ? [furnitureCategory(product), product.name, product.catalogId].filter(Boolean).join(" · ") : asset.name };
    });
    const saveFurniture: RoomFurnitureEditorProps["onSave"] = (source, rows) => {
                const latest = roomsRef.current.find((item) => item.id === source.id);
                if (busy || controllerRef.current || !isCurrentWorkflowProject() || source.location?.floorPlanId !== workflowStateRef.current.floorPlanId
                    || !latest || latest.furniturePlan !== source.furniturePlan || JSON.stringify(latest.location) !== JSON.stringify(source.location)
                    || rows.some((row) => !roomsRef.current.some((item) => item.id === row.roomId && roomReady(item)))) {
                    return "房间数据已变化，请关闭清单后重新打开。";
                }
                if (rows.some(({ original, item }) => item.reference && item.reference.assetId !== original?.reference?.assetId
                    && findAsset(item.reference.assetId)?.projectId !== projectId)) return "实物图已移除，请重新选择。";
                setRooms((items) => applyFurnitureEdits(items, source, rows));
                setInventoryRoomId(undefined);
                setFurnitureMatchPreview(undefined);
                setRoomGenerationPreview(undefined);
                attemptedRoomPreparation.current = undefined;
    };
    const inventoryEditor = ready && inventoryRoom && floorPlan?.kind === "IMAGE" ? <RoomFurnitureEditor key={`${projectId}:${floorPlanId}:${inventoryRoom.id}`}
        room={inventoryRoom} planImage={floorPlan} rooms={locatedRooms} images={inventoryImages} onPickPosition={setFurniturePlacement} disabled={busy}
        onCancel={() => setInventoryRoomId(undefined)} onSave={saveFurniture} /> : null;
    const saveOpening = (source: Room, edit: OpeningEdit) => {
        const latest = roomsRef.current.find((room) => room.id === source.id);
        const layout = source.layoutAnalysis;
        if (!layout || latest?.layoutAnalysis !== layout || controllerRef.current || !hasCurrentRoomLayout(source, floorPlanId)) return "房间布局已变化，请重新打开标注。";
        setRooms((items) => items.map((item) => item.id === source.id ? { ...item, resultAssetId: undefined, layoutAnalysis: { ...layout,
            openingEdits: [...(layout.openingEdits ?? []), edit], structureEdges: applyOpeningEdits(layout.structureEdges, [edit], "manual"),
            space: undefined, landmarks: {}, perspective: layout.perspective && { ...layout.perspective,
                boundaries: applyOpeningEdits(layout.perspective.boundaries, [edit], "manual")! },
        } } : item));
        setRoomGenerationPreview(undefined);
        attemptedRoomPreparation.current = undefined;
    };
    const birdLayoutNotice = changedBirdRooms.length ? <p role="status" className="mt-1 text-xs" style={{ color: theme.node.muted }}>
        与已采用鸟瞰的布局记录相比，以下房间有变动：{changedBirdRooms.join("、")}。鸟瞰可继续作为外观参考。
    </p> : null;
    const scannedRooms = locatedRooms.filter((room) => !wholeHomeLayoutScan?.pendingRoomIds?.includes(room.id)
        && hasReusableWholeHomeRoomLayout(room, floorPlanId, projectCadDrawing));
    const scannedRoomIds = new Set(scannedRooms.map(({ id }) => id));
    const scannedCurrentPlan = wholeHomeLayoutScan?.floorPlanId === floorPlanId;
    const unlocatedRoomNames = scannedCurrentPlan ? wholeHomeLayoutScan?.unlocatedNames ?? [] : [];
    const layoutActionLabel = !scannedCurrentPlan ? "识别全屋布局"
        : unlocatedRoomNames.length > 0 || scannedRooms.length < locatedRooms.length ? "补识别全屋布局" : "重新识别全屋布局";
    const projectSettings = <>
        <h2 className="text-[13px] font-semibold">户型与全屋要求</h2>
        <div className="mt-3 flex items-center gap-2.5">
            {floorPlan ? <button type="button" className="canvas-floor-plan-thumb shrink-0" onClick={() => onOpenCanvas(floorPlan)} aria-label="在画布中选择户型图"><img src={floorPlan.url} alt={floorPlan.name} /></button> : <div className="canvas-floor-plan-thumb canvas-floor-plan-thumb--empty shrink-0">{floorPlanId ? "图片不可用" : "未选择户型"}</div>}
            <label className="min-w-0 flex-1 text-[11px] font-medium">户型图片<Select size="small" className="mt-1.5 w-full" aria-label="户型图片" value={floorPlanId || undefined} options={imageAssets.map((asset) => ({ value: asset.assetId, label: asset.name }))} disabled={busy} onChange={(id) => selectFloorPlan(id)} placeholder="选择户型图片" /></label>
        </div>
        {activeCadVariant ? <div className="mt-2">
            <p className="truncate text-[11px]" title={activeCadVariant.name} style={{ color: theme.node.muted }}>CAD 户型版次 · {activeCadVariant.name}</p>
            {canAdoptCadCrop ? <Button type="text" size="small" disabled={busy} icon={<Layers className="size-3.5" />} onClick={() => void handleAdoptProjectCadFloorPlan()}>{canRestoreCadWorkspace ? "采用 CAD 户型并恢复房间与机位" : "采用 CAD 户型"}</Button> : null}
        </div> : null}
        <div className="mt-2 flex flex-wrap items-center gap-1 border-b pb-2" style={{ borderColor: theme.toolbar.border }}><Button type="text" size="small" disabled={busy} icon={<Upload className="size-3.5" />} onClick={onUpload}>上传户型</Button><Button type="text" size="small" disabled={busy} icon={<MapIcon className="size-3.5" />} onClick={() => setCadOpen(true)}>{cadPlan ? "打开 CAD" : "导入 CAD"}</Button><Button type="text" size="small" disabled={busy || !floorPlan} icon={<Sparkles className="size-3.5" />} onClick={() => void detectRooms()}>AI 识别房间</Button></div>
        <div className="mt-2 flex flex-wrap items-center gap-1">
            <Button type="text" size="small" disabled={!ready} icon={<Layers className="size-3.5" />}
                onClick={(event) => onOpenCad(event.currentTarget)}>CAD 平面编辑</Button>
            <Button type="text" size="small" disabled={busy || !floorPlan} onClick={() => setPlanEditor({})}>2D 平面布置</Button>
        </div>
        <label className="mt-3 block text-[11px] font-medium">全屋设计方向<Input.TextArea className="mt-1.5" aria-label="全屋设计方向" disabled={busy} value={style} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="风格、材质、色彩与全屋要求" onChange={(event) => setStyle(event.target.value)} /></label>
        <section className="mt-2" aria-label="全屋房间与家具">
            <div className="flex flex-wrap items-center justify-between gap-x-2">
                <span className="text-[11px]" style={{ color: theme.node.muted }}>
                    {locatedRooms.length ? `已定位 ${locatedRooms.length} 间 · 布局已读取 ${scannedRooms.length} 间` : "生成鸟瞰前自动读取房间与家具"}
                </span>
                <Button type="text" size="small" disabled={busy || !floorPlan} onClick={() => void identifyWholeHomeLayout()}>{layoutActionLabel}</Button>
            </div>
            {floorPlan?.kind === "IMAGE" && locatedRooms.length > 0 && <BirdseyeFurniturePreview key={projectId + floorPlanId}
                floorPlan={floorPlan} rooms={rooms} scan={wholeHomeLayoutScan} drawing={projectCadDrawing} size={imageConfig.size} style={style}
                images={inventoryImages} disabled={busy} onSave={saveFurniture} onSaveOpening={saveOpening} />}
            {locatedRooms.length ? <details className="mt-1 text-[11px]" onToggle={(event) => { if (!event.currentTarget.open) setInventoryRoomId(undefined); }}>
                <summary className="cursor-pointer" style={{ color: theme.node.muted }}>查看逐房清单</summary>
                <ul className="mt-1 space-y-1">
                    {locatedRooms.map((room) => <li key={room.id}>
                        <Button type="link" size="small" className="px-0" disabled={busy} onClick={() => openSection(4, room.id, false)}>{room.name}</Button>
                        <Button type="text" size="small" disabled={busy} aria-label={`编辑${room.name}家具清单`} aria-expanded={inventoryRoomId === room.id} onClick={() => setInventoryRoomId(inventoryRoomId === room.id ? undefined : room.id)}>{inventoryRoomId === room.id ? "收起" : "编辑"}</Button>
                        <span style={{ color: theme.node.muted }}>
                            {" · "}{scannedRoomIds.has(room.id) || room.furniturePlanSource === "manual"
                                ? furnitureSummary(room.furniturePlan ?? []) || (room.furniturePlanSource === "manual" ? "清单已清空" : "图面暂无可列家具")
                                : "布局待读取"}
                        </span>
                        {inventoryRoomId === room.id && inventoryEditor}
                    </li>)}
                </ul>
            </details> : null}
            {unlocatedRoomNames.length ? <p className="mt-1 text-[11px]" style={{ color: theme.node.muted }}>范围待定位 · {unlocatedRoomNames.join("、")}</p> : null}
            {wholeHomeLayoutNotice ? <p className="mt-1 text-[11px]" role="status" style={{ color: theme.node.muted }}>{wholeHomeLayoutNotice}</p> : null}
        </section>
        <InteriorReferenceImages key={`references-${projectId}`} label="全屋参考素材" theme={theme} assets={imageAssets} excludedIds={excludedRefinements} value={referenceAssetIds} disabled={busy} onChange={setReferenceAssetIds} onUpload={onUpload} />
        {generationSettings()}
        <div className="mt-4 space-y-2 border-t pt-3" style={{ borderColor: theme.toolbar.border }}>
            <p className="text-[11px]" style={{ color: theme.node.muted }}>{!floorPlan ? "请先选择户型图。" : !hasBirdseyeDirection ? "请填写全屋设计方向或选择风格参考图。" : adoptedBird ? "已采用的鸟瞰可在房间参考图中选用。" : "按原户型朝向生成正向彩色鸟瞰。核对墙窗、开口和家具位置后，可采用为房间效果图的外观参考。"}</p>
            {birdLayoutNotice}
            <Button type="primary" block disabled={busy || !imageGeneration || !floorPlan || !hasBirdseyeDirection} icon={<Sparkles className="size-4" />} onClick={() => void generateBirdseye()}>生成正向全屋鸟瞰</Button>
        </div>
        <div className="mt-3 flex flex-wrap gap-1 border-t pt-3" style={{ borderColor: theme.toolbar.border }}>
            <Button type="text" size="small" disabled={busy || !readyProjectId} onClick={() => void onExportProjectBackup(workflowStateRef.current)}>导出项目备份</Button>
            <Button type="text" size="small" disabled={busy || !readyProjectId} onClick={() => backupInputRef.current?.click()}>导入项目备份</Button>
        </div>
    </>;
    const chooseRoomReferences = (ids: string[]) => {
        if (!activeRoom) return;
        const kinds = roomReferenceKinds.filter((kind) => ids.includes(roomReferenceOptionId(kind)));
        const assets = ids.filter((id) => !roomReferenceKinds.some((kind) => roomReferenceOptionId(kind) === id));
        updateRoomReferenceAssetIds(activeRoom.id, assets, kinds);
    };
    const roomReferenceChoices = activeRoom && floorPlan ? roomReferenceKinds.map((kind) => {
        const ids = kind === "local-plan" ? ["room-location-", "room-layout-"].map((prefix) => prefix + activeRoom.id)
            : kind === "full-plan" ? ["room-floor-plan-" + activeRoom.id] : kind === "perspective" ? ["room-perspective-" + activeRoom.id] : [roomBirdseyeId];
        const preview = preparedRoom?.references.find(({ id }) => ids.includes(id));
        const overview = roomBirdseyeId && findAsset(roomBirdseyeId);
        return { assetId: roomReferenceOptionId(kind),
            name: kind === "birdseye" && activeBirdseyeCrop ? "鸟瞰局部" : roomReferenceNames[kind],
            url: preview?.dataUrl ?? (kind === "full-plan" ? floorPlan.url : kind === "birdseye" && overview ? overview.url : undefined),
            description: kind === "birdseye" && !overview ? currentBirdCandidate ? "采用一张鸟瞰后可用" : "生成并采用鸟瞰后可用"
                : kind === "perspective" && !preview ? "应用后自动生成" : undefined,
        };
    }) : [];
    const roomReferenceValues = [...(activeRoomConditions?.kinds ?? []).map(roomReferenceOptionId), ...(activeRoomConditions?.assetIds ?? [])];
    const inputReady = Boolean(preparedRoom && !preparedRoom.perspectiveUnavailable);
    const openBirdseyeReferenceSource = () => {
        openSection(currentBirdCandidate ? 3 : 0, undefined, false);
        if (currentBirdCandidate) setCandidatesOpen(true);
    };
    const roomReferenceStatus = (() => {
        if (!activeRoom) return;
        const removeReferenceKind = (kind: RoomReferenceKind) =>
            chooseRoomReferences(roomReferenceValues.filter((id) => id !== roomReferenceOptionId(kind)));
        const setCamera = { label: "设置机位", run: () => openLocationEditor(activeRoom.id, "camera") };
        const openPlan = { label: "打开 2D 平面布置", run: () => setPlanEditor({ roomId: activeRoom.id }) };
        if (!floorPlan) return {
            message: "请先选择户型图。",
            actions: [{ label: "去选户型", run: () => openSection(0, undefined, false) }],
        };
        if (!activeRoom.name.trim() || !activeRoom.type.trim()) return { message: "请填写上方的房间名称和类型。" };
        if (!isRoomLocationValid(activeRoom.location, floorPlanId)) return {
            message: "请先在户型图上圈出房间范围。",
            actions: [{ label: "圈定房间", run: () => openLocationEditor(activeRoom.id, "polygon") }],
        };
        if (missingBirdseye) return {
            message: currentBirdCandidate ? "已选鸟瞰参考，请先从候选中采用一张。" : "已选鸟瞰参考，当前设计还没有可采用的鸟瞰。",
            actions: [
                { label: currentBirdCandidate ? "查看鸟瞰候选" : "去生成鸟瞰", run: openBirdseyeReferenceSource },
                { label: "移除鸟瞰参考", run: () => removeReferenceKind("birdseye") },
            ],
        };
        if (missingRoomReferenceIds.length) return {
            message: `有 ${missingRoomReferenceIds.length} 张已选参考图不可用。`,
            actions: [{ label: "移除失效参考图", run: () => {
                if (activeRoom.cameraReferenceAssetId && missingRoomReferenceIds.includes(activeRoom.cameraReferenceAssetId)) updateRoom({ cameraReferenceAssetId: undefined });
                chooseRoomReferences(roomReferenceValues.filter((id) => !missingRoomReferenceIds.includes(id)));
            } }],
        };
        if (missingRoomLayout) return {
            message: "已启用 2D 平面布置，但当前房间内还没有可用图元。",
            actions: [openPlan],
        };
        if (preparedRoom?.perspectiveUnavailable) {
            const canUsePlan = activeRoom.useFloorPlanLayout && (!scaleOf(currentPlanLayout?.calibration)
                || !getPlanEntities(activeRoom).some(({ kind }) => kind === "wall"));
            return {
                message: preparedRoom.perspectiveNotice || "当前机位没有生成透视底稿。",
                actions: [canUsePlan ? openPlan : setCamera, { label: "移除透视底稿", run: () => removeReferenceKind("perspective") }],
            };
        }
        if (preparedRoom) return preparedRoom.references.length ? undefined : { message: "已准备文字提示词，本次不附参考图。" };
        if (busy) return;
        if (missingRoomCamera) return { message: "还没有机位。可在户型上画箭头，也可由 AI 选机位后准备参考图。", actions: [setCamera] };
        if (needsAiFurnitureMatching) return { message: "已开启 AI 家具匹配。点击下方按钮开始匹配并准备参考图。" };
        return { message: roomReferenceValues.length ? "所选参考图准备后将在此显示。"
            : activeRoom.cameraReferenceAssetId ? "已选同房间历史成图，准备后会与当前布局参考一同发送。" : "当前未选参考图，可用文字提示词生图。" };
    })();
    const roomSettings = activeRoom ? <>
        <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold">房间资料</h2>
            <Popconfirm title={"删除“" + (activeRoom.name || "未命名房间") + "”？"} description="移除房间及其候选记录，画布图片和历史方案记录保留。" okText="删除房间" cancelText="取消" onConfirm={() => { setRooms((items) => items.filter((room) => room.id !== activeRoom.id)); openSection(0); }}>
                <Button type="text" size="small" danger disabled={busy} aria-label="删除房间" icon={<Trash2 size={14} />} />
            </Popconfirm>
        </div>
        <div className="pb-2 text-[11px]">
            <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="min-w-0">房间名称<Input size="small" className="mt-1" disabled={busy} value={activeRoom.name} onChange={(event) => updateRoom({ name: event.target.value })} /></label>
                <label className="min-w-0">房间类型<Select size="small" aria-label="房间类型" className="mt-1 w-full" disabled={busy} value={activeRoom.type} options={["客厅", "卧室", "餐厨", "书房", "卫生间", "阳台", "玄关", "其他"].map((value) => ({ value, label: value }))} onChange={(value) => updateRoom({ type: value })} /></label>
            </div>
            {hasRoomLayout || activeRoom.useFloorPlanLayout ? <Checkbox className="mt-2" disabled={busy}
                checked={Boolean(activeRoom.useFloorPlanLayout)} onChange={(event) => updateRoom({ useFloorPlanLayout: event.target.checked })}>局部户型采用 2D 布置</Checkbox> : null}
            {activeRoomConditions?.kinds.includes("local-plan") && activeRoomConditions.assetIds.length ? <Checkbox className="mt-2 block" disabled={busy}
                checked={Boolean(activeRoom.useAiFurnitureMatching)} onChange={(event) => updateRoom({ useAiFurnitureMatching: event.target.checked })}>AI 匹配已选家具图</Checkbox> : null}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-1">
            <Button type="text" size="small" disabled={busy || !floorPlan} icon={<MapPin size={14} />} onClick={() => openLocationEditor(activeRoom.id)}>房间范围与机位</Button>
            <Button type="text" size="small" disabled={busy || !roomReady(activeRoom)} aria-expanded={inventoryRoomId === activeRoom.id} onClick={() => setInventoryRoomId(inventoryRoomId === activeRoom.id ? undefined : activeRoom.id)}>家具清单</Button>
            <Button type="text" size="small" disabled={busy || !floorPlan} icon={<Layers size={14} />} onClick={() => setPlanEditor({ roomId: activeRoom.id })}>2D 平面布置</Button>
        </div>
        {inventoryRoomId === activeRoom.id && inventoryEditor}
        <div className="mt-2 flex items-center justify-between gap-2">
            <label htmlFor="room-design-prompt" className="text-xs font-medium">生图提示词</label>
            <Button type="text" size="small" disabled={busy || !roomReady(activeRoom)} onClick={() => void identifyRoomPrompt(activeRoom)}>{activeRoom.layoutAnalysis ? "重新识别布局" : "AI 识别布局"}</Button>
        </div>
        <Input.TextArea id="room-design-prompt" className="mt-1" disabled={busy} value={visibleRoomPrompt} autoSize={{ minRows: 5, maxRows: 10 }}
            placeholder="参考图准备后可编辑完整提示词"
            onChange={(event) => updateRoom({ generationPrompt: { text: event.target.value, template: preparedRoom?.prompt ?? editedRoomPrompt?.template ?? layoutDraft ?? "" }, generationPrompts: undefined, assistantGenerationPrompt: undefined })} />
        {activeRoom.assistantGenerationPrompt || editedRoomPrompt ? <div className="mt-1 flex items-center justify-between gap-1">
            <p className="text-xs" style={{ color: theme.node.muted }}>{activeRoom.assistantGenerationPrompt ? "已加入助手建议，请核对提示词。" : "已保留手动修改，请核对图号与布局。"}</p>
            <Button type="text" size="small" disabled={busy} onClick={() => updateRoom({ generationPrompt: undefined, generationPrompts: undefined, assistantGenerationPrompt: undefined })}>恢复默认</Button>
        </div> : null}
        <section className="mt-3" aria-label="生图参考图">
            {activeRoomConditions?.kinds.includes("birdseye") && birdLayoutNotice}
            <p className="text-xs font-medium">参考图 · {preparedRoom?.references.length ?? roomReferenceValues.length + Number(Boolean(activeRoom.cameraReferenceAssetId))} 张
                {preparedRoom?.perspectiveRenderMs !== undefined ? <span className="whitespace-nowrap font-normal" style={{ color: theme.node.muted }}> · {perspectiveRenderLabel(preparedRoom.perspectiveRenderMs)}</span> : null}
            </p>
            {preparedRoom?.references.length ? <ol className="mt-2 grid grid-cols-3 gap-2" aria-label="实际发送顺序">
                {preparedRoom.references.map(({ id, name, dataUrl }, index) => {
                    const isBird = id === preparedRoom.birdseyeAssetId;
                    const kind = isBird ? "birdseye" : id.startsWith("room-floor-plan-") ? "full-plan" : id.startsWith("room-perspective-") ? "perspective"
                        : preparedRoom.structuralReferenceIds.includes(id) ? "local-plan" : undefined;
                    const optionId = kind ? roomReferenceOptionId(kind) : id;
                    const label = isBird && activeBirdseyeCrop ? "鸟瞰局部" : kind ? roomReferenceNames[kind] : name;
                    return <li key={id} className="relative min-w-0" title={name}>
                        <Image src={dataUrl} alt={name} width="100%" classNames={{ image: "aspect-square rounded border object-contain" }} styles={{ image: { borderColor: theme.toolbar.border } }} />
                        <Button type="text" size="small" className="!absolute right-0 top-0 !rounded-full" style={{ background: theme.toolbar.panel }} disabled={busy}
                            aria-label={"移除参考图 " + label} icon={<X size={12} />} onClick={() => id === activeRoom.cameraReferenceAssetId
                                ? updateRoom({ cameraReferenceAssetId: undefined })
                                : chooseRoomReferences(roomReferenceValues.filter((value) => value !== optionId))} />
                        <p className="mt-1 truncate text-xs" style={{ color: theme.node.muted }}>{index + 1} · {label}</p>
                    </li>;
                })}
            </ol> : null}
            {roomReferenceStatus ? <div className="mt-2 text-xs" style={{ color: theme.node.muted }}>
                <p id="room-reference-status" role="status" className="break-words">{roomReferenceStatus.message}</p>
                {roomReferenceStatus.actions?.length ? <div className="flex flex-wrap gap-x-1">
                    {roomReferenceStatus.actions.map(({ label, run }) => <Button key={label} type="link" size="small" className="!px-0" disabled={busy} onClick={run}>{label}</Button>)}
                </div> : null}
            </div> : null}
            <div className="mt-2 flex items-center gap-1">
                <InteriorReferenceImages key={activeRoom.id} label="生图参考图" theme={theme} assets={imageAssets.filter(({ assetId }) => assetId !== floorPlanId && assetId !== roomBirdseyeId)}
                    excludedIds={excludedRefinements} value={roomReferenceValues} disabled={busy} onChange={chooseRoomReferences} onUpload={onUpload} extraChoices={roomReferenceChoices} showSelection={false} />
                <CanvasFurnitureLibrary theme={theme} catalog={furnitureCatalog} disabled={busy} selectedIds={(activeRoom.furnitureReferences || []).map((item) => item.catalogId)} destinationLabel="当前房间"
                    triggerClassName="shrink-0" onAdd={(item) => addFurnitureReference(activeRoom, item, activeRoomConditions?.kinds)} />
            </div>
            <label className="mt-2 block text-xs">同房间外观参考
                <Select className="mt-1 w-full" size="small" aria-label="同房间外观参考"
                    value={activeRoom.cameraReferenceAssetId}
                    allowClear placeholder="不使用历史候选图"
                    disabled={busy}
                    options={(activeRoom.candidates || []).filter((candidate) => availableIds.has(candidate.assetId)
                        && candidate.sourceAssetIds.every((id) => availableIds.has(id)))
                        .map((candidate) => {
                            const asset = findAsset(candidate.assetId);
                            const direction = candidate.camera && floorPlan ? roomCameraDirection(candidate.camera, floorPlan) : undefined;
                            const view = direction ? planDirection(direction.dx, direction.dy) : "";
                            return { value: candidate.assetId, label: `${asset?.name || "房间候选"} · ${view ? `朝图纸${view}方` : "机位未记录"}${candidate.assetId === activeRoom.resultAssetId ? " · 当前采用" : ""}` };
                        })}
                    onChange={(value) => updateRoom({ cameraReferenceAssetId: value || undefined })} />
            </label>
            {appearanceWarning ? <Alert className="mt-2" type="warning" showIcon message={appearanceWarning}
                action={<Button size="small" type="text" disabled={busy} onClick={() => updateRoom({ cameraReferenceAssetId: undefined })}>移除参考</Button>} /> : null}
            {roomBirdseyeId && activeRoomConditions?.kinds.includes("birdseye") ? <div className="flex flex-wrap gap-1">
                <Button type="text" size="small" disabled={busy} onClick={() => setBirdseyeFocusEditor({ projectId, roomId: activeRoom.id, assetId: roomBirdseyeId })}>{activeBirdseyeCrop ? "调整鸟瞰裁切" : "裁切鸟瞰房间"}</Button>
                {activeBirdseyeCrop ? <Button type="text" size="small" disabled={busy} onClick={() => updateRoom({ birdseyeFocus: undefined })}>使用整张鸟瞰</Button> : null}
            </div> : null}
            {preparedRoom ? [preparedRoom.layoutAnalysisTimedOut && "布局识别超时，沿用已有机位。", preparedRoom.layoutRecognitionNotice, preparedRoom.matchingWarning,
                preparedRoom.cadNotice, !preparedRoom.perspectiveUnavailable && preparedRoom.perspectiveNotice].filter(Boolean).map((notice) =>
                    <p key={String(notice)} className="mt-1 break-words text-xs" style={{ color: theme.node.muted }}>{notice}</p>) : null}
        </section>
        {generationSettings()}
        {inputReady && !visibleRoomPrompt.trim() ? <p className="mt-2 text-xs" style={{ color: theme.node.muted }}>请填写生图提示词后提交。</p> : null}
        <Button className="mt-3" type="primary" block
            disabled={busy || !canPrepareRoomInput || (inputReady && (!imageGeneration || !visibleRoomPrompt.trim()))}
            aria-describedby={roomReferenceStatus ? "room-reference-status" : undefined}
            icon={inputReady ? <Sparkles className="size-4" /> : undefined}
            onClick={() => void generateRoom(activeRoom, false, undefined, preparedRoom && inputReady ? { reviewed: {
                input: { ...preparedRoom, count: imageCount, settings: { model: imageConfig.model, quality: imageConfig.quality,
                    size: preparedRoom.settings.size, background: imageConfig.background,
                    ...(imageComplexity(imageConfig.model, imageSettings.complexity) ? { complexity: imageComplexity(imageConfig.model, imageSettings.complexity) } : {}) } },
                prompt: visibleRoomPrompt,
            } } : undefined)}>
            {inputReady ? `生成房间效果图 · ${imageCount} 张` : preparedRoom?.perspectiveUnavailable ? "重试透视底稿"
                : canPrepareRoomInput && missingRoomCamera ? "自动选机位并准备"
                    : canPrepareRoomInput && needsAiFurnitureMatching ? "匹配家具并准备" : "准备生图输入"}
        </Button>
    </> : null;
    const candidateControls = selectedTarget ? <div className="mt-5 space-y-3">
        {selectedAdopted && findAsset(selectedAdopted.assetId) ? <div><p className="mb-2 text-xs" style={{ color: theme.node.muted }}>当前采用</p><button type="button" className="block w-full" aria-label={`在画布中选择${selectedTitle}采用图`} onClick={() => onOpenCanvas(findAsset(selectedAdopted.assetId)!)}><img src={findAsset(selectedAdopted.assetId)!.url} alt={`${selectedTitle}采用图`} className="max-h-40 w-full object-contain" /></button></div> : null}
        {showingBird ? <>
            {birdLayoutNotice}
            <Button type="primary" block disabled={busy || !imageGeneration || !floorPlan || !hasBirdseyeDirection} icon={<Sparkles className="size-4" />} onClick={() => void generateBirdseye()}>生成正向全屋鸟瞰</Button>
            {generationSettings()}
        </> : showingWholeHome ? <>
            <div className="space-y-1 text-xs" style={{ color: theme.node.muted }}>
                {!floorPlan ? <p>请先选择户型图。</p> : !rooms.length ? <p>请先添加房间。</p> : canGenerateWholeHome ? <p>使用已采用的房间效果图生成全屋鸟瞰汇总。</p> : <>
                <ul className="space-y-1">
                    {adoptedRooms.filter(({ candidate }) => !candidate).map(({ room }) => <li key={room.id} className="flex flex-wrap items-center gap-x-2">
                        <Button type="link" size="small" className="!h-auto !px-0" disabled={busy}
                            onClick={() => {
                                openSection(4, room.id, false);
                                if (roomStatus(room) === "候选待采用") setCandidatesOpen(true);
                            }}>{room.name || "未命名房间"}</Button>
                        <span>{roomStatus(room)}</span>
                    </li>)}
                </ul>
                </>}
            </div>
            <Button type="primary" block disabled={busy || !imageGeneration || !canGenerateWholeHome} icon={<Sparkles className="size-4" />} onClick={() => void generateWholeHome()}>生成全屋鸟瞰汇总</Button>
            {generationSettings()}
        </> : null}
        {!imageGeneration ? <p className="text-xs" style={{ color: theme.node.muted }}>尚未配置图片生成服务。</p> : null}
        {selectedCandidates.length ? <div className="flex flex-wrap"><Button type="text" onClick={() => setCandidatesOpen(true)}>查看 / 对比候选（{selectedCandidates.length}）</Button>{selectedTarget.kind !== "room" ? <Button type="text" disabled={busy || !selectedCandidates.some((candidate) => currentCandidate([candidate], candidate.assetId, selectedKey, availableIds))} onClick={() => openRefinement(selectedTarget, { resultId: selectedImage && !excludedRefinements.has(selectedImage.assetId) ? selectedImage.assetId : undefined })}>归入画布精修结果</Button> : null}</div> : null}
    </div> : null;
    const selectionDetails = selectedImage && selectionContext ? <div className="max-h-[40%] shrink-0 overflow-y-auto border-b px-4 py-3 text-xs" style={{ borderColor: theme.toolbar.border }}>
        <p className="truncate font-medium" title={selectedImage.name}>{selectedImage.name}</p>
        {selectionContext.kind === "floor-plan" ? <><p className="mt-1" style={{ color: theme.node.muted }}>当前项目的户型图</p><Button type="text" size="small" className="mt-2" onClick={() => openSection(0, undefined, false)}>编辑户型与全屋要求</Button></> : null}
        {selectionContext.kind === "design" ? <>
            {selectionContext.owners.length > 1 ? <p className="mt-2" style={{ color: theme.node.muted }}>图片关联多个设计对象，请选择操作对象。</p> : null}
            {selectionContext.owners.map((owner) => <div key={JSON.stringify(owner.target)} className="mt-2">
                <p>{owner.title} · {selectionContext.derived ? "待归入的修改结果" : ownerAdopted(owner) ? "当前已采用" : ownerReady(owner) ? "候选方案" : "历史候选 / 条件待确认"}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                    <Button type="text" size="small" onClick={() => openOwner(owner)}>设计要求</Button>
                    {selectionContext.derived ? <Button type="text" size="small" disabled={busy || !ownerReady(owner)} onClick={() => openRefinement(owner.target, { sourceId: owner.candidate.assetId, resultId: selectedImage.assetId })}>归入候选</Button> : <Button type="text" size="small" disabled={busy || !ownerReady(owner) || ownerAdopted(owner)} onClick={() => adoptOwner(owner)}>{ownerAdopted(owner) ? "已采用" : "采用此图"}</Button>}
                    <Button type="text" size="small" onClick={() => { openOwner(owner); setCandidatesOpen(true); }}>对比候选</Button>
                </div>
                {!ownerReady(owner) ? <p className="mt-1" style={{ color: theme.node.muted }}>核对当前户型和房间条件后再采用或归入。</p> : null}
            </div>)}
        </> : null}
        {selectionContext.kind === "reference" ? <><p className="mt-2" style={{ color: theme.node.muted }}>家具参考图</p><div className="mt-1 flex flex-wrap">{selectionContext.roomIds.map((id) => <Button key={id} type="text" size="small" onClick={() => openSection(4, id, false)}>{rooms.find((room) => room.id === id)?.name || "未命名房间"}的要求</Button>)}</div></> : null}
        {selectionContext.kind === "asset" ? <>
            <p className="mt-2" style={{ color: theme.node.muted }}>普通图片，尚未归入设计候选</p>
            <div className="mt-1 flex flex-wrap gap-1">
                {activeRoom ? <Button type="text" size="small" disabled={busy || activeRoom.referenceAssetIds.includes(selectedImage.assetId)} onClick={() => addRoomReferenceAssetId(activeRoom.id, selectedImage.assetId)}>作为{activeRoom.name || "当前房间"}的家具参考</Button> : null}
                {selectedTarget && selectedCandidates.length ? <Button type="text" size="small" disabled={busy} onClick={() => openRefinement(selectedTarget, { resultId: selectedImage.assetId })}>作为{selectedTitle}精修结果…</Button> : null}
            </div>
        </> : null}
    </div> : null;
    const rightPanel = <>
        <div className="canvas-workflow-tabs flex shrink-0 gap-4 border-b px-3" style={{ borderColor: theme.toolbar.border }}>{([['project', '项目设计'], ['object', '对象属性'], ['assistant', 'AI 助手']] as const).map(([value, label]) => <button key={value} type="button" className="relative h-9 text-[13px] font-medium" style={{ color: inspector === value ? theme.node.text : theme.node.muted }} aria-pressed={inspector === value} onClick={() => setInspector(value)}>{label}{inspector === value ? <span className="absolute inset-x-0 bottom-0 h-0.5" style={{ background: theme.node.activeStroke }} /> : null}</button>)}</div>
        <div className="shrink-0 space-y-2 px-4 pt-3">{notices}</div>
        {inspector === "project" && ready ? <div className="canvas-workflow-panel min-h-0 flex-1 overflow-y-auto px-3 py-3">{showingBird ? <><h2 className="text-[13px] font-semibold">全屋鸟瞰</h2><p className="mt-1 text-[11px]" style={{ color: theme.node.muted }}>{style || "尚未填写设计方向"}</p><p className="mt-2 text-[11px]" style={{ color: theme.node.muted }}>核对墙、门窗、开口和家具位置后，采用这张鸟瞰作为房间外观参考。</p><Button type="text" size="small" className="mt-1" onClick={() => openSection(0)}>编辑户型与全屋要求</Button></> : showingWholeHome ? <><h2 className="text-[13px] font-semibold">全屋鸟瞰汇总</h2><p className="mt-1 text-[11px]" style={{ color: theme.node.muted }}>按原户型结构和朝向汇总全屋，沿用各房间已采用的家具款式和材质。</p><Button type="text" size="small" className="mt-1" onClick={() => openSection(0)}>编辑户型与全屋要求</Button></> : activeRoom ? roomSettings : projectSettings}{candidateControls}</div> : null}
        {inspector === "object" && ready ? selectionDetails : null}
        {ready ? <div className={`min-h-0 flex-1 ${inspector === "assistant" ? "flex" : "hidden"}`}>
            <InteriorDesignAssistant key={projectId} theme={theme} projectId={projectId} floorPlanId={floorPlanId} ready={ready}
                contextImages={assistantVisualAssets.map(({ assetId, name }) => ({ assetId, name, role: [...(assistantAssetRoles.get(assetId) ?? [])].join("、") }))}
                contextLabel={stage === 3 ? "全屋鸟瞰" : stage === 5 ? "全屋鸟瞰汇总" : assistantCurrentRoom
                    ? `${assistantCurrentRoom.name} · ${isRoomLocationValid(assistantCurrentRoom.location, floorPlanId) ? "已定位" : "待设置位置"}` : "户型与全屋要求"}
                selectedImageName={selectedImage?.name} roomNames={new Map(rooms.filter(roomReady).map(({ id, name }) => [id, name]))}
                workingDetail={workingDetail} savedMaterials={assistantMaterials} onMaterialsChange={saveAssistantMaterials}
                downloads={currentDownloads.map(({ id, name }) => ({ id, name }))}
                onRetryDownload={!busy ? async (id) => {
                    const pending = currentDownloads.find((item) => item.id === id);
                    if (!pending) return [];
                    const asset = await retryGeneratedResult(pending);
                    return asset && isCurrentWorkflowProject() ? [{ assetId: asset.assetId, name: asset.name }] : [];
                } : undefined}
                onOpenAsset={(assetId) => { const asset = findAsset(assetId); if (asset) onOpenCanvas(asset); }}
                onApplyPrompt={(roomId, prompt) => {
                    if (busy || controllerRef.current || !roomsRef.current.some((room) => room.id === roomId && roomReady(room))) return;
                    setRooms((items) => items.map((room) => room.id === roomId ? { ...room, assistantGenerationPrompt: prompt.trim() } : room));
                    if (stageRef.current !== 4 || activeRoomIdRef.current !== roomId) openSection(4, roomId, false);
                    else setInspector("project");
                }}
                onSend={sendAssistantMessage} onApplyToolCall={applyAssistantToolCall} />
        </div> : null}
        <div ref={onInspectorContainer} className={`min-h-0 flex-1 flex-col ${inspector === "object" && ready ? "flex" : "hidden"}`} />
    </>;
    return <>
        {activeRoom && focusBirdseye ? <CanvasNodeCropDialog
            open
            dataUrl={focusBirdseye.url}
            title={`框选鸟瞰中的「${activeRoom.name}」`}
            confirmLabel="用此范围作为参考"
            initialCrop={activeBirdseyeCrop}
            onClose={() => setBirdseyeFocusEditor(undefined)}
            onConfirm={(rect) => {
                if (busy) return;
                updateRoom({ birdseyeFocus: { assetId: focusBirdseye.assetId, rect } });
                setRoomGenerationPreview(undefined);
                setBirdseyeFocusEditor(undefined);
            }}
        /> : null}
        <input ref={backupInputRef} type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void onImportProjectBackup(file); }} />
        <CanvasWorkbenchLayout theme={theme} headerStart={headerStart} headerEnd={<>{headerEnd}<Button type="text" size="small" disabled={!ready} icon={<ClipboardList className="size-3.5" />} onClick={() => setHistoryOpen(true)}>任务与版本</Button></>} leftPanel={leftPanel} rightPanel={rightPanel} leftPanelWidth={248} rightPanelWidth={304} defaultRightCollapsed={false} rightPanelRequest={rightPanelRequest}>
            {children}
            {floorPlan?.kind === "IMAGE" ? <FloorPlanPreview frame={perspectiveFrame} key={floorPlan.assetId} floorPlan={floorPlan} placement={furniturePlacement} annotations={floorPlanAnnotations} activeRoomId={assistantCurrentRoom?.id} camera={previewCamera} theme={theme} busy={busy} getCamera={getPreviewCamera} onEditRoom={openLocationEditor} /> : null}
        </CanvasWorkbenchLayout>
        <Modal className="canvas-demo-modal canvas-overlay-modal" open={historyOpen} title={<span className="canvas-demo-modal__title"><ClipboardList className="size-4" />生成任务与版本记录</span>} footer={null} width="min(640px, 94vw)" onCancel={() => setHistoryOpen(false)}><div className="canvas-demo-history flex max-h-[70vh] flex-col overflow-y-auto">{historyPanel}</div></Modal>
        <Modal className="canvas-demo-modal canvas-overlay-modal" open={cadOpen} title={<span className="canvas-demo-modal__title"><MapIcon className="size-4" />户型线稿与房间边界</span>} footer={null} width="min(960px, 94vw)" onCancel={() => setCadOpen(false)} closable={!busy} maskClosable={!busy} keyboard={!busy}>
            <DxfFloorPlanPanel key={projectId} theme={theme} plan={cadPlan} onChange={changeCadPlan} busy={busy} onAdopt={adoptCadFloorPlan} adoptedLayer={selectedCadReference?.planId === cadPlan?.id ? selectedCadReference?.layer || "" : undefined} addedCandidateIds={cadPlan ? rooms.flatMap((room) => room.cadSource?.planId === cadPlan.id && room.cadSource.candidateId ? [room.cadSource.candidateId] : []) : []} onAddRoom={addCadRoom} />
        </Modal>
        <Modal className="canvas-demo-modal canvas-overlay-modal" open={candidatesOpen && Boolean(selectedTarget)} title={<span className="canvas-demo-modal__title"><Sparkles className="size-4" />{selectedTitle} · 候选方案</span>} footer={null} width="min(960px, 94vw)" onCancel={() => setCandidatesOpen(false)}>
            <InteriorCandidateList key={selectedTarget.kind === "birdseye" ? "birdseye" : selectedTarget.kind === "whole-home" ? "whole-home" : activeRoom?.id} candidates={selectedCandidates} assets={imageAssets} inputKey={selectedKey} adoptedId={selectedTarget.kind === "birdseye" ? birdseyeAssetId : selectedTarget.kind === "whole-home" ? wholeHomeAssetId : activeRoom?.resultAssetId} busy={busy} theme={theme} onAdopt={(candidate) => selectedTarget.kind === "birdseye" ? adoptBird(candidate) : selectedTarget.kind === "whole-home" ? adoptWholeHome(candidate) : activeRoom && adoptRoom(activeRoom, candidate)} onRefine={(candidate) => void goRefine(selectedTarget, candidate)} onUnadopt={() => void saveCandidateAdoption(selectedTarget)} removalReason={(id) => candidateRemovalReason(workflowState, id)} onRemove={(id) => removeCandidate(selectedTarget, id)} />
        </Modal>
        <Modal className="canvas-demo-modal canvas-overlay-modal" open={documentOpen} title={<span className="canvas-demo-modal__title"><FileText className="size-4" />设计文档</span>} footer={null} width="min(1100px, 94vw)" onCancel={() => setDocumentOpen(false)} closable={!busy} maskClosable={!busy} keyboard={!busy}>
            {error ? <Alert className="mt-4" type="error" showIcon message={error} /> : null}
            {missingImages ? <Alert className="mt-4" type="error" message="部分文档图片已不可用，无法完整导出。" /> : null}
            {missingDeliverables.length ? <Alert className="mt-4" type="warning" showIcon message={`当前方案仍有待确认内容：${missingDeliverables.join("、")}`} description="文档可以先保存为阶段草稿，确认采用后会继续补充图片。" /> : null}
            <InteriorDocumentEditor theme={theme} document={documentContent} assets={imageAssets} busy={busy} missingImages={missingImages} imageUpdates={documentImageUpdates} onChange={(next) => { documentDirtyRef.current = true; setDocumentDraft(next); }} onGenerate={() => void generateDocument()} onSave={() => void saveDocumentDraft()} onPrint={() => window.print()} onExport={() => void exportDocument()} onExportDocx={() => void exportDocumentDocx()} />
        </Modal>
        {roomSuggestions.length && floorPlan ? <InteriorRoomDetectionDialog theme={theme} floorPlan={floorPlan} suggestions={roomSuggestions} existingRooms={rooms.map(({ id, name, location }) => ({
            id, name, points: isRoomLocationValid(location, floorPlanId) ? location.points : undefined,
            canUpdate: !cadBoundaries.has(id) && (!location || (location.origin === "ai" && location.floorPlanId === floorPlanId)),
        }))} onCancel={() => setRoomSuggestions([])} onConfirm={applyRoomSuggestions} /> : null}
        <style>{`@media print{body{overflow:visible!important}body *{visibility:hidden!important}.ant-modal-root,.ant-modal-wrap,.ant-modal,.ant-modal-content,.ant-modal-body{position:static!important;overflow:visible!important;transform:none!important;max-height:none!important;height:auto!important}#interior-design-document,#interior-design-document *{visibility:visible!important}#interior-design-document{position:absolute!important;inset:0!important;width:100%!important;max-width:none!important;margin:0!important;border:0!important;background:#fff!important;color:#252723!important;padding:14mm!important;box-shadow:none!important}#interior-design-document img{max-height:245mm!important;break-inside:avoid}#interior-design-document section{break-inside:avoid}.interior-document-toolbar,.interior-document-section__controls,.interior-document-add{display:none!important}}@media(max-width:640px){.interior-document-toolbar{align-items:flex-start;flex-direction:column}.interior-document-toolbar__actions{width:100%;flex-wrap:wrap}.interior-document-paper{padding:28px 22px 34px}.interior-document-title{font-size:23px!important}}`}</style>
        {locatingRoom && floorPlan ? <RoomLocationDialog frame={perspectiveFrame} key={`${projectId}:${locatingRoom.id}:${floorPlan.assetId}:${locatingCadBoundary ? projectCadDrawing?.revision : ""}`} floorPlan={floorPlan} roomName={locatingRoom.name} theme={theme} initial={isRoomLocationValid(locatingRoom.location, floorPlanId) ? locatingRoom.location : undefined} initialMode={locationEditor?.mode} initialCamera={getRoomCamera(locatingRoom, floorPlanId)} cadLocation={getCadLocation(locatingRoom)} cadBoundary={Boolean(locatingCadBoundary)} annotations={rooms.filter((room) => room.id !== locatingRoom.id && isRoomLocationValid(room.location, floorPlanId)).map((room) => ({ name: room.name, location: room.location! }))} onCancel={() => setLocationEditor(undefined)} onConfirm={(location, camera) => saveRoomLocation(locatingRoom.id, location, camera)} /> : null}
        {refinementTarget ? <InteriorRefinementDialog key={refinementTarget.kind === "room" ? refinementTarget.roomId : refinementTarget.kind} title={refinementTarget.kind === "birdseye" ? "全屋鸟瞰" : refinementTarget.kind === "whole-home" ? "全屋鸟瞰汇总" : refinementRoom?.name || "房间已移除"} projectId={projectId} assets={imageAssets} nodes={projectNodes} connections={projectConnections} candidates={refinementCandidates} inputKey={refinementKey} preferredSourceId={refinementSelection?.sourceId || (pendingRefinement && JSON.stringify(pendingRefinement.target) === JSON.stringify(refinementTarget) ? pendingRefinement.sourceAssetId : undefined)} preferredResultId={refinementSelection?.resultId} excludedIds={excludedRefinements} error={error} onCancel={() => { setRefinementTarget(undefined); setRefinementSelection(undefined); }} onConfirm={addRefinement} /> : null}
        {ready && planEditor && floorPlan ? <Suspense fallback={
            <Modal open title="2D 平面布置" footer={null} onCancel={() => setPlanEditor(undefined)}>正在打开平面编辑器…</Modal>
        }>
            <FloorPlanEditor key={`${projectId}:${floorPlan.assetId}`} theme={theme} floorPlan={floorPlan}
                initial={floorPlanLayouts.find((layout) => layout.floorPlanId === floorPlan.assetId)}
                cadUnderlay={cadPlan && selectedCadReference?.planId === cadPlan.id ? { plan: cadPlan, layer: selectedCadReference.layer } : undefined}
                rooms={rooms} fixedRoomIds={cadBoundaryRoomIds} initialRoomId={planEditor.roomId} cameraForRoom={getPreviewCamera} perspectiveFrame={perspectiveFrame}
                furnitureCatalog={furnitureCatalog} importFurniture={async (item, signal) => (await importFurnitureItem(item, signal)).asset.assetId}
                onSave={savePlanLayout}
                onClose={() => setPlanEditor(undefined)} />
        </Suspense> : null}
    </>;
}
