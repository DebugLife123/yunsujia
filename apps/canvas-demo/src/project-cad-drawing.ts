import { databaseName } from "./hosted";
import { nanoid } from "nanoid";
import { cadFloorPlanTransform, type CadFloorPlanRegistration } from "./cad-floor-plan-registration";
import { cadRoomLinkSources, type CadRoomLink } from "./cad-room-links";
import { cadFurnitureProductIds, type CadFurnitureProduct } from "./cad-furniture-product";
import type { CadRoomScan } from "./cad-room-scan";
import type { CadDivider } from "./cad-room-topology";
import { normalizeRoomPolygon } from "./room-location";

export type ProjectCadFloorPlanCrop = Pick<CadFloorPlanRegistration, "width" | "height" | "points"> & {
    id: string;
    name: string;
    planName?: string;
    content: Blob;
    retainedHandles?: string[];
    sourceHandles?: string[];
    sourceLayers?: string[];
    dividers?: CadDivider[];
};

export type ProjectCadPlanVariant = {
    id: string;
    name: string;
    crop: ProjectCadFloorPlanCrop;
    registration?: CadFloorPlanRegistration;
    roomLinks?: CadRoomLink[];
    roomScan?: CadRoomScan;
    adoptedFromRevision?: string;
};

export type ProjectCadDrawing = {
    name: string;
    revision: string;
    dxf: Blob;
    original?: { name: string; content: Blob };
    registration?: CadFloorPlanRegistration;
    roomLinks?: CadRoomLink[];
    roomScan?: CadRoomScan;
    furnitureProducts?: CadFurnitureProduct[];
    floorPlanCrop?: ProjectCadFloorPlanCrop;
    floorPlanVariants?: ProjectCadPlanVariant[];
    activeFloorPlanVariantId?: string;
    adoptedFromRevision?: string;
};

export function projectCadPlanVariants(drawing: ProjectCadDrawing | undefined): ProjectCadPlanVariant[] {
    if (!drawing) return [];
    if (drawing.floorPlanVariants?.length) return drawing.floorPlanVariants;
    if (!drawing.floorPlanCrop) return [];
    const crop = drawing.floorPlanCrop;
    return [{
        id: crop.id, name: crop.planName ?? crop.name, crop,
        ...(drawing.registration ? { registration: drawing.registration } : {}),
        ...(drawing.roomLinks ? { roomLinks: drawing.roomLinks } : {}),
        ...(drawing.roomScan ? { roomScan: drawing.roomScan } : {}),
        ...(drawing.adoptedFromRevision ? { adoptedFromRevision: drawing.adoptedFromRevision } : {}),
    }];
}

export function activeProjectCadPlanVariant(drawing: ProjectCadDrawing | undefined) {
    const variants = projectCadPlanVariants(drawing);
    return variants.find(({ id }) => id === drawing?.activeFloorPlanVariantId)
        ?? variants.find(({ crop }) => crop.id === drawing?.floorPlanCrop?.id)
        ?? variants[0];
}

const storeName = "drawings";
const changeChannel = databaseName + "-cad-changed";
type StoredDrawing = ProjectCadDrawing | { deleted: true };

export function subscribeToProjectCadDrawing(projectId: string, refresh: () => void) {
    if (typeof BroadcastChannel === "undefined") return () => {};
    const channel = new BroadcastChannel(changeChannel);
    channel.onmessage = ({ data }) => { if (data === projectId) refresh(); };
    return () => channel.close();
}

async function withDrawingStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, complete: (value: T) => void, fail: (error: Error) => void) => void) {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(databaseName + "-cad", 1);
        request.onupgradeneeded = () => request.result.createObjectStore(storeName);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
    try {
        return await new Promise<T>((resolve, reject) => {
            const transaction = database.transaction(storeName, mode);
            let value: T;
            let failure: Error | undefined;
            transaction.oncomplete = () => resolve(value);
            transaction.onabort = () => reject(failure ?? transaction.error ?? new Error("图纸存储已中止。"));
            run(transaction.objectStore(storeName), (result) => { value = result; }, (error) => {
                failure = error;
                transaction.abort();
            });
        });
    } finally {
        database.close();
    }
}

export function loadProjectCadDrawing(projectId: string) {
    return withDrawingStore<ProjectCadDrawing | undefined>("readonly", (store, complete) => {
        const request = store.get(projectId);
        request.onsuccess = () => {
            const drawing = request.result as StoredDrawing | undefined;
            complete(drawing && !("deleted" in drawing) ? drawing : undefined);
        };
    });
}

export function deleteProjectCadDrawing(projectId: string) {
    return withDrawingStore<void>("readwrite", (store, complete) => {
        // Keep a marker so a CAD tab already saving its first drawing cannot recreate it.
        store.put({ deleted: true }, projectId);
        complete();
    });
}

export async function saveProjectCadDrawing(projectId: string, drawing: Omit<ProjectCadDrawing, "revision">, expectedRevision?: string) {
    const saved = { ...drawing, revision: nanoid() };
    await withDrawingStore<ProjectCadDrawing>("readwrite", (store, complete, fail) => {
        const request = store.get(projectId);
        request.onsuccess = () => {
            const current = request.result as StoredDrawing | undefined;
            if (current && "deleted" in current) {
                fail(new Error("画布项目已删除，请下载当前图纸。"));
                return;
            }
            if (current?.revision !== expectedRevision) {
                fail(new Error("项目图纸已在另一个窗口保存。请先导出当前编辑，再重新打开项目图纸。"));
                return;
            }
            store.put(saved, projectId);
            complete(saved);
        };
    });
    if (typeof BroadcastChannel !== "undefined") {
        const channel = new BroadcastChannel(changeChannel);
        channel.postMessage(projectId);
        channel.close();
    }
    return saved;
}

export function restoreProjectCadDrawing(projectId: string, drawing: ProjectCadDrawing) {
    return withDrawingStore<void>("readwrite", (store, complete) => {
        store.add(drawing, projectId);
        complete();
    });
}

export async function adoptProjectCadFloorPlan(projectId: string, drawing: ProjectCadDrawing, floorPlanId: string) {
    const variant = activeProjectCadPlanVariant(drawing);
    const crop = variant?.crop ?? drawing.floorPlanCrop;
    if (!crop) throw new Error("请先在 CAD 中圈选项目户型。");
    const activeRegistration = variant?.registration;
    if ((variant?.adoptedFromRevision ?? drawing.adoptedFromRevision) && activeRegistration?.floorPlanId === floorPlanId) {
        const current = await loadProjectCadDrawing(projectId);
        if (current?.revision !== drawing.revision) throw new Error("项目图纸已更新，请重新选择 CAD 户型。");
        return current;
    }
    const registration: CadFloorPlanRegistration = { floorPlanId, source: "cad-crop", width: crop.width, height: crop.height, points: crop.points };
    const retained = crop.sourceHandles ?? crop.retainedHandles;
    const handles = retained && new Set(retained);
    const variantLinks = variant?.roomLinks ?? [];
    let roomLinks = variantLinks.filter((link) => !handles
        || cadRoomLinkSources(link).every(({ handle }) => handles.has(handle.toUpperCase())));
    if (activeRegistration && activeRegistration.source !== "cad-crop") {
        const { toCad } = cadFloorPlanTransform(activeRegistration);
        const { toImage } = cadFloorPlanTransform(registration);
        const invalidRooms = new Set<string>();
        roomLinks = roomLinks.flatMap((link): CadRoomLink[] => {
            if (link.role !== "boundary") return [link];
            const points = normalizeRoomPolygon(link.points?.map((point) => toImage(toCad(point))));
            if (points) return [{ ...link, points }];
            invalidRooms.add(link.roomId);
            return [];
        }).filter(({ roomId }) => !invalidRooms.has(roomId));
    }
    const roomScan = activeRegistration?.source === "cad-crop" && variant?.roomScan ? {
        ...variant.roomScan,
        rooms: variant.roomScan.rooms.map((room) => ({
            ...room, ...(room.location ? { location: { ...room.location, floorPlanId } } : {}),
        })),
    } : undefined;
    const variants = projectCadPlanVariants(drawing).map((current) => current.id === variant?.id ? {
        ...current, crop, registration, roomLinks, roomScan,
        adoptedFromRevision: drawing.revision,
    } : current);
    const productIds = cadFurnitureProductIds(variants.flatMap(({ roomLinks: links }) => links ?? []));
    return saveProjectCadDrawing(projectId, {
        name: drawing.name, dxf: drawing.dxf, original: drawing.original,
        registration, roomLinks, roomScan, floorPlanVariants: variants,
        activeFloorPlanVariantId: variant?.id ?? crop.id,
        furnitureProducts: drawing.furnitureProducts?.filter(({ catalogId }) => productIds.has(catalogId)),
        floorPlanCrop: crop,
        adoptedFromRevision: drawing.revision,
    }, drawing.revision);
}
