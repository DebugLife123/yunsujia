import { databaseName } from "./hosted";
import localforage from "localforage";
import type { ImageCropRect } from "@infinite-canvas/core/canvas/lib/canvas-image-data";
import type { DxfFloorPlan } from "./dxf-floor-plan";
import type { RoomCamera, RoomLocation, RoomPoint } from "./room-location";
import type { RoomPerspective } from "./room-perspective";
import type { InteriorCandidate, InteriorRefinementTarget } from "./interior-candidates";
import type { InteriorDesignDocument, InteriorSchemeSnapshot } from "./interior-document";
import type { InteriorAssistantAttachment, InteriorAssistantMessage, InteriorAssistantToolResult, InteriorAssistantWorkflowOp } from "./interior-design-assistant-ai";
import type { InteriorRoomLayoutAnalysis } from "./interior-room-layout";
import type { FloorPlanLayout } from "./floor-plan-editor/layout";
import { deletePendingInteriorResults } from "./interior-generation-recovery";
import { deleteRoomAppearanceDrafts } from "./room-appearance-draft";

export type InteriorImageGenerationSettings = { model: string; quality: string; size: string; count: string; background: string; complexity?: "low" | "medium" | "high" };
export type RoomReferenceKind = "local-plan" | "full-plan" | "birdseye" | "perspective";
export type WholeHomeLayoutScan = { floorPlanId: string; unlocatedNames: string[]; pendingRoomIds?: string[] };

export type InteriorRoomFurniturePlan = {
    category: string;
    count: number | null;
    relativePosition: string;
    orientation?: string;
    appearance?: string;
    designDescription?: string;
    designDescriptionSource?: "ai" | "manual";
    reference?: { assetId: string } | null;
    symbol?: RoomPerspective["furniture"][number];
    edited?: true;
    recognizedAs?: FurnitureAnchor;
};

export type FurnitureAnchor = { category: string; relativePosition: string; footprint?: RoomPoint[] };

export type InteriorFurnitureReference = {
    catalogId: string;
    assetId: string;
    name: string;
    type: string;
    group: string;
    variant: string;
    style_tags?: string[];
    material_tags?: string[];
    color_tags?: string[];
    room_tags?: string[];
    function_tags?: string[];
    visual_description?: string;
    shape?: string;
    width_m?: number;
    depth_m?: number;
    height_m?: number;
    diameter_m?: number;
};

export type InteriorWorkflowRoom = {
    id: string;
    name: string;
    type: string;
    brief: string;
    designPrompt?: string;
    generationPrompts?: Partial<Record<"plan" | "birdseye" | "furniture", { text: string; template: string }>>;
    generationPrompt?: { text: string; template: string };
    assistantGenerationPrompt?: string;
    generationReferenceKinds?: RoomReferenceKind[];
    usePerspectiveDraft?: boolean;
    usePlanOnlyGeneration?: boolean;
    useBirdseyeOnlyGeneration?: boolean;
    useAiFurnitureMatching?: boolean;
    useFloorPlanLayout?: boolean;
    referenceAssetIds: string[];
    furniturePlan?: InteriorRoomFurniturePlan[];
    furniturePlanSource?: "ai" | "manual";
    furnitureOmissions?: FurnitureAnchor[];
    furnitureNeedsReview?: true;
    layoutAnalysis?: InteriorRoomLayoutAnalysis;
    camera?: RoomCamera;
    cameraReferenceAssetId?: string;
    birdseyeFocus?: { assetId: string; rect: ImageCropRect };
    furnitureReferences?: InteriorFurnitureReference[];
    resultAssetId?: string;
    cadSource?: { planId: string; candidateId: string };
    location?: RoomLocation;
    candidates?: InteriorCandidate[];
};

export type InteriorWorkingState = {
    stage: number;
    activeRoomId?: string;
    floorPlanId: string;
    style: string;
    rooms: InteriorWorkflowRoom[];
    wholeHomeLayoutScan?: WholeHomeLayoutScan;
    birdseyeAssetId?: string;
    birdseyeCandidates?: InteriorCandidate[];
    wholeHomeAssetId?: string;
    wholeHomeCandidates?: InteriorCandidate[];
    cadPlan?: DxfFloorPlan;
    cadReference?: { planId: string; assetId: string; layer?: string; fileName: string; skippedEntities: number };
    workingCopyName?: string;
    sourceSnapshotId?: string;
    imageSettings?: InteriorImageGenerationSettings;
    referenceAssetIds?: string[];
    floorPlanLayouts?: FloorPlanLayout[];
};

export type InteriorWorkflowState = InteriorWorkingState & {
    appliedCadRoomScanId?: string;
    cadPlanWorkspaces?: CadPlanWorkspace[];
    pendingRefinement?: { target: InteriorRefinementTarget; sourceAssetId: string };
    snapshots?: InteriorSchemeSnapshot[];
    document?: InteriorDesignDocument;
    assistantMaterials?: InteriorAssistantAttachment[];
};

export type CadPlanWorkspace = Pick<InteriorWorkingState, "floorPlanId" | "rooms" | "activeRoomId" | "wholeHomeLayoutScan" | "birdseyeAssetId" | "wholeHomeAssetId">
    & { appliedCadRoomScanId?: string };

const store = localforage.createInstance({ name: databaseName, storeName: "interior-workflows" });
const assistantStore = localforage.createInstance({ name: databaseName, storeName: "interior-assistant" });
export type InteriorAssistantSession = {
    messages: InteriorAssistantMessage[];
    continuation?: { question: string; results: InteriorAssistantToolResult[]; floorPlanId: string };
    retry?: { operations: InteriorAssistantWorkflowOp[]; floorPlanId: string };
};
const assistantWrites = new Map<string, Promise<unknown>>();
export async function loadInteriorAssistantSession(projectId: string) {
    await assistantWrites.get(projectId)?.catch(() => undefined);
    return assistantStore.getItem<InteriorAssistantSession>(projectId);
}
export function saveInteriorAssistantSession(projectId: string, session: InteriorAssistantSession) {
    const snapshot = structuredClone(session);
    const write = (assistantWrites.get(projectId) ?? Promise.resolve()).catch(() => undefined).then(() => assistantStore.setItem(projectId, snapshot));
    assistantWrites.set(projectId, write);
    const clear = () => { if (assistantWrites.get(projectId) === write) assistantWrites.delete(projectId); };
    void write.then(clear, clear);
    return write;
}
const writeQueues = new Map<string, Promise<unknown>>();

export async function loadInteriorWorkflow(projectId: string) {
    await writeQueues.get(projectId);
    return store.getItem<InteriorWorkflowState>(projectId);
}

export function saveInteriorWorkflow(projectId: string, state: InteriorWorkflowState) {
    const snapshot = structuredClone(state);
    const write = (writeQueues.get(projectId) || Promise.resolve()).catch(() => undefined).then(() => store.setItem(projectId, snapshot));
    writeQueues.set(projectId, write);
    const clear = () => { if (writeQueues.get(projectId) === write) writeQueues.delete(projectId); };
    void write.then(clear, clear);
    return write;
}

export function deleteInteriorWorkflow(projectId: string) {
    const write = (writeQueues.get(projectId) || Promise.resolve()).catch(() => undefined).then(async () => {
        await store.removeItem(projectId);
        await assistantWrites.get(projectId)?.catch(() => undefined);
        await assistantStore.removeItem(projectId);
        await deletePendingInteriorResults(projectId);
        await deleteRoomAppearanceDrafts(projectId);
    });
    writeQueues.set(projectId, write);
    const clear = () => { if (writeQueues.get(projectId) === write) writeQueues.delete(projectId); };
    void write.then(clear, clear);
    return write;
}
