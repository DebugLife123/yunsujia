import { nanoid } from "nanoid";
import { cadFurnitureProductIds, isCadFurnitureProduct } from "./cad-furniture-product";
import { isCadFloorPlanRegistration } from "./cad-floor-plan-registration";
import { areCadRoomLinks, type CadRoomLink } from "./cad-room-links";
import type { ProjectCadDrawing, ProjectCadFloorPlanCrop, ProjectCadPlanVariant } from "./project-cad-drawing";
import { normalizeRoomPolygon } from "./room-location";

export const PROJECT_BACKUP_FORMAT = "infinite-canvas-interior-project";
export const PROJECT_BACKUP_VERSION = 1;

export type InteriorProjectBackup = {
    format: typeof PROJECT_BACKUP_FORMAT;
    version: typeof PROJECT_BACKUP_VERSION;
    exportedAt: string;
    project: Record<string, any>;
    assets: Array<{ asset: Record<string, any>; content: string }>;
    versions: Array<Record<string, any>>;
    tasks: Array<Record<string, any>>;
    workflow: any;
    assetTags: Record<string, string[]>;
    cadDrawing?: {
        name: string;
        revision: string;
        dxf: string;
        original?: { name: string; content: string };
        registration?: ProjectCadDrawing["registration"];
        roomLinks?: ProjectCadDrawing["roomLinks"];
        roomScan?: ProjectCadDrawing["roomScan"];
        furnitureProducts?: ProjectCadDrawing["furnitureProducts"];
        floorPlanCrop?: Omit<ProjectCadFloorPlanCrop, "content"> & { content: string };
        floorPlanVariants?: Array<Omit<ProjectCadPlanVariant, "crop"> & {
            crop: Omit<ProjectCadFloorPlanCrop, "content"> & { content: string };
        }>;
        activeFloorPlanVariantId?: string;
        adoptedFromRevision?: string;
    };
};

function blobToDataUrl(blob: Blob, mimeType: string) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("素材读取失败。"));
        reader.onerror = () => reject(new Error("素材读取失败。"));
        reader.readAsDataURL(blob.type ? blob : blob.slice(0, blob.size, mimeType));
    });
}

function fail(message: string): never { throw new Error(`项目备份无法导入：${message}`); }

export function remapInteriorCandidateInputKey(inputKey: string, remapAssetId: (id: unknown) => unknown, remap: (value: any) => any) {
    try {
        const parsed = JSON.parse(inputKey);
        if (Array.isArray(parsed) && parsed[0] === "birdseye-only") {
            parsed[1] = remapAssetId(parsed[1]);
            parsed[2] = remapAssetId(parsed[2]);
            parsed[6] = remap(parsed[6]);
            for (let index = 7; index < parsed.length; index++) parsed[index] = remap(parsed[index]);
            if (parsed.length > 11) parsed[11] = remapAssetId(parsed[11]);
            return JSON.stringify(parsed);
        }
        const [serializedConditions, referenceIds, ...extraConditions] = parsed;
        if (serializedConditions === "45°" && typeof referenceIds === "string" && Array.isArray(extraConditions[0])) {
            const [floorPlanId, style] = JSON.parse(referenceIds);
            const [birdReferences, planRevision, cadRooms] = extraConditions;
            return JSON.stringify(["45°", JSON.stringify([remapAssetId(floorPlanId), style]), birdReferences.map(remapAssetId), remap(planRevision), remap(cadRooms)]);
        }
        if (typeof serializedConditions !== "string" || !Array.isArray(referenceIds)) return inputKey;
        const conditions = JSON.parse(serializedConditions);
        if (!Array.isArray(conditions) || ![2, 4].includes(conditions.length) && conditions.length < 10) return inputKey;
        conditions[0] = remapAssetId(conditions[0]);
        if (conditions.length > 2) conditions[2] = remapAssetId(conditions[2]);
        if (conditions.length === 4 && Array.isArray(conditions[3])) conditions[3] = conditions[3].map(remapAssetId);
        if (conditions.length >= 10) {
            if (Array.isArray(conditions[6])) conditions[6] = conditions[6].map(remapAssetId);
            for (let index = 7; index < conditions.length; index++) conditions[index] = remap(conditions[index]);
        }
        return JSON.stringify([JSON.stringify(conditions), referenceIds.map(remapAssetId), ...extraConditions]);
    } catch (error) {
        if (error instanceof SyntaxError || error instanceof TypeError) return inputKey;
        throw error;
    }
}

export async function createInteriorProjectBackup(input: {
    project: any;
    assets: Array<{ asset: any; blob: Blob }>;
    versions: Array<Record<string, any>>;
    tasks: Array<Record<string, any>>;
    workflow: Record<string, any> | null;
    assetTags: Record<string, string[]>;
    cadDrawing?: ProjectCadDrawing;
}): Promise<InteriorProjectBackup> {
    const drawing = input.cadDrawing;
    const registration = drawing?.registration && input.assets.some(({ asset }) =>
        asset.kind === "IMAGE" && asset.assetId === drawing.registration?.floorPlanId) ? drawing.registration : undefined;
    const roomIds = new Set([
        ...(input.workflow?.rooms ?? []),
        ...(input.workflow?.cadPlanWorkspaces ?? []).flatMap((workspace: { rooms: Array<{ id: string }> }) => workspace.rooms),
    ].map((room: { id: string }) => room.id));
    const roomScan = registration && drawing?.roomScan && {
        ...drawing.roomScan,
        rooms: drawing.roomScan.rooms.filter(({ id, location, labelPoint }) => roomIds.has(id) || (!location && labelPoint)
            || (drawing.roomScan?.id !== input.workflow?.appliedCadRoomScanId && !!location)),
    };
    roomScan?.rooms.forEach(({ id }) => roomIds.add(id));
    const variants = (drawing?.floorPlanVariants ?? []).map((variant) => {
        const registration = variant.registration && input.assets.some(({ asset }) =>
            asset.kind === "IMAGE" && asset.assetId === variant.registration?.floorPlanId) ? variant.registration : undefined;
        const scan = registration ? variant.roomScan : undefined;
        const variantRoomIds = new Set([...roomIds, ...(scan?.rooms ?? []).map(({ id }) => id)]);
        const roomLinks = registration ? variant.roomLinks?.filter(({ roomId }) => variantRoomIds.has(roomId)) : undefined;
        return { ...variant, registration, roomLinks, roomScan: scan, adoptedFromRevision: registration ? variant.adoptedFromRevision : undefined };
    });
    const roomLinks = registration && drawing?.roomLinks?.filter(({ roomId }) => roomIds.has(roomId));
    const variantLinks = variants.flatMap(({ roomLinks }: ProjectCadPlanVariant) => roomLinks ?? []);
    const productIds = cadFurnitureProductIds([...(roomLinks ?? []), ...variantLinks]);
    const furnitureProducts = drawing?.furnitureProducts?.filter(({ catalogId }) => productIds.has(catalogId));
    if ((furnitureProducts?.length ?? 0) !== productIds.size) throw new Error("CAD 图纸缺少已绑定的家具商品图，无法导出完整备份。");
    return {
        format: PROJECT_BACKUP_FORMAT,
        version: PROJECT_BACKUP_VERSION,
        exportedAt: new Date().toISOString(),
        project: input.project,
        assets: await Promise.all(input.assets.map(async ({ asset, blob }) => ({ asset, content: await blobToDataUrl(blob, asset.mimeType) }))),
        versions: input.versions,
        tasks: input.tasks,
        workflow: input.workflow,
        assetTags: input.assetTags,
        ...(drawing ? { cadDrawing: {
            name: drawing.name, revision: drawing.revision, dxf: await blobToDataUrl(drawing.dxf, "application/dxf"),
            ...(drawing.original ? { original: { name: drawing.original.name, content: await blobToDataUrl(drawing.original.content, "application/octet-stream") } } : {}),
            ...(registration ? { registration } : {}),
            ...(roomLinks && roomLinks.length ? { roomLinks } : {}),
            ...(roomScan ? { roomScan } : {}),
            ...(furnitureProducts?.length ? { furnitureProducts } : {}),
            ...(drawing.floorPlanCrop ? { floorPlanCrop: { ...drawing.floorPlanCrop, content: await blobToDataUrl(drawing.floorPlanCrop.content, "image/png") } } : {}),
            ...(variants.length ? { floorPlanVariants: await Promise.all(variants.map(async (variant) => ({
                ...variant, crop: { ...variant.crop, content: await blobToDataUrl(variant.crop.content, "image/png") },
            }))) } : {}),
            ...(drawing.activeFloorPlanVariantId ? { activeFloorPlanVariantId: drawing.activeFloorPlanVariantId } : {}),
            ...(registration && drawing.adoptedFromRevision ? { adoptedFromRevision: drawing.adoptedFromRevision } : {}),
        } } : {}),
    };
}

function validateBackup(value: unknown): asserts value is InteriorProjectBackup {
    if (!value || typeof value !== "object" || Array.isArray(value)) fail("JSON 根节点无效。");
    const backup = value as Record<string, any>;
    if (backup.format !== PROJECT_BACKUP_FORMAT) fail("文件类型不受支持。");
    if (backup.version !== PROJECT_BACKUP_VERSION) fail(`不支持的格式版本：${String(backup.version)}。`);
    if (!(backup.workflow === null || (backup.workflow && typeof backup.workflow === "object" && !Array.isArray(backup.workflow)))) fail("设计工作流清单缺失或无效。");
    if (!backup.project || typeof backup.project.id !== "string" || typeof backup.project.title !== "string" || !Array.isArray(backup.project.nodes) || !Array.isArray(backup.project.connections) || !Array.isArray(backup.project.versions)) fail("项目画布数据缺失或无效。");
    if (!Array.isArray(backup.assets) || !Array.isArray(backup.versions) || !Array.isArray(backup.tasks) || !backup.assetTags || typeof backup.assetTags !== "object" || Array.isArray(backup.assetTags)) fail("素材、版本、任务或标签清单无效。");
    const projectId = backup.project.id;
    const assetIds = new Set<string>();
    for (const entry of backup.assets) {
        const asset = entry?.asset;
        if (!asset || typeof asset.assetId !== "string" || assetIds.has(asset.assetId) || asset.projectId !== projectId) fail("素材 ID 重复，或素材不属于备份项目。");
        assetIds.add(asset.assetId);
        if (typeof entry.content !== "string" || !/^data:[^;,]+;base64,/.test(entry.content)) fail(`素材“${asset.name || asset.assetId}”缺少有效二进制内容。`);
        if (!["IMAGE", "VIDEO", "AUDIO"].includes(asset.kind) || typeof asset.mimeType !== "string") fail(`素材“${asset.name || asset.assetId}”类型无效。`);
    }
    const versionIds = new Set<string>();
    const addVersionIds = (items: any[], key: "versionId" | "id") => {
        for (const item of items) {
            const id = item?.[key];
            if (typeof id !== "string" || versionIds.has(id)) fail("版本记录 ID 缺失或重复。");
            versionIds.add(id);
        }
    };
    addVersionIds(backup.versions, "versionId");
    const projectVersionIds = new Set<string>();
    for (const item of backup.project.versions) {
        const id = item?.id;
        if (typeof id !== "string" || projectVersionIds.has(id)) fail("画布版本 ID 缺失或重复。");
        projectVersionIds.add(id);
    }
    for (const id of projectVersionIds) versionIds.add(id);
    const assetRefKeys = new Set(["assetId", "projectAssetId", "floorPlanId", "birdseyeAssetId", "wholeHomeAssetId", "resultAssetId", "sourceAssetId", "imageAssetId", "referenceAssetIds"]);
    const versionRefKeys = new Set(["versionId", "currentVersionId", "parentVersionId", "sourceVersionId"]);
    const inspect = (item: unknown) => {
        if (!item || typeof item !== "object") return;
        if (Array.isArray(item)) { item.forEach(inspect); return; }
        for (const [key, nested] of Object.entries(item)) {
            if (assetRefKeys.has(key)) {
                const refs = Array.isArray(nested) ? nested : [nested];
                for (const id of refs) {
                    if (key === "floorPlanId" && id === "") continue;
                    if (typeof id === "string" && !assetIds.has(id)) fail(`引用了不存在的素材：${id}。`);
                }
            }
            if (versionRefKeys.has(key) && typeof nested === "string" && !versionIds.has(nested)) fail(`引用了不存在的版本：${nested}。`);
            inspect(nested);
        }
    };
    inspect(backup.project);
    inspect(backup.workflow);
    inspect(backup.versions);
    inspect(backup.tasks);
    for (const [assetId, tags] of Object.entries(backup.assetTags)) {
        if (!assetIds.has(assetId)) fail(`标签引用了不存在的素材：${assetId}。`);
        if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string")) fail(`素材“${assetId}”的标签格式无效。`);
    }
    if (backup.workflow && (!Array.isArray(backup.workflow.rooms) || !Array.isArray(backup.workflow.assistantMaterials || []) || (backup.workflow.document && !Array.isArray(backup.workflow.document.sections)))) fail("设计工作流数据无效。");
    if (backup.cadDrawing !== undefined) {
        const drawing = backup.cadDrawing;
        const isCadData = (value: unknown) => typeof value === "string" && /^data:[^;,]+;base64,/.test(value);
        if (!drawing || typeof drawing.name !== "string" || !/\.dxf$/i.test(drawing.name)
            || typeof drawing.revision !== "string" || !drawing.revision || !isCadData(drawing.dxf)
            || (drawing.original !== undefined && (!drawing.original || typeof drawing.original.name !== "string"
                || !/\.(dwg|dxf)$/i.test(drawing.original.name) || !isCadData(drawing.original.content)))) fail("CAD 图纸清单无效。");
        if (drawing.registration !== undefined && (!isCadFloorPlanRegistration(drawing.registration)
            || !backup.assets.some(({ asset }: InteriorProjectBackup["assets"][number]) =>
                asset.kind === "IMAGE" && asset.assetId === drawing.registration.floorPlanId))) fail("CAD 户型图配准数据无效。");
        const validPoint = (point: unknown): point is { x: number; y: number } => Boolean(point && typeof point === "object"
            && "x" in point && typeof point.x === "number" && Number.isFinite(point.x)
            && "y" in point && typeof point.y === "number" && Number.isFinite(point.y));
        const validDivider = (divider: unknown) => Boolean(divider && typeof divider === "object"
            && "start" in divider && validPoint(divider.start) && "end" in divider && validPoint(divider.end)
            && (divider.start.x !== divider.end.x || divider.start.y !== divider.end.y));
        const validCrop = (crop: any) => {
            if (!crop || typeof crop.id !== "string" || !crop.id || typeof crop.name !== "string" || !/\.png$/i.test(crop.name)
                || (crop.planName !== undefined && typeof crop.planName !== "string")
                || !isCadData(crop.content) || !crop.content.startsWith("data:image/png;base64,")
                || !isCadFloorPlanRegistration({ ...crop, floorPlanId: crop.id })
                || [crop.retainedHandles, crop.sourceHandles].some((handles) => handles !== undefined
                    && (!Array.isArray(handles) || handles.some((handle: unknown) => typeof handle !== "string" || !/^[0-9a-f]+$/i.test(handle))))
                || (crop.sourceLayers !== undefined && (!Array.isArray(crop.sourceLayers)
                    || crop.sourceLayers.some((layer: unknown) => typeof layer !== "string" || !layer)))) return false;
            if (crop.dividers === undefined) return true;
            return Array.isArray(crop.dividers) && crop.dividers.every(validDivider);
        };
        if (drawing.floorPlanCrop !== undefined && !validCrop(drawing.floorPlanCrop)) fail("CAD 户型圈选数据无效。");
        if (drawing.floorPlanVariants !== undefined) {
            if (!Array.isArray(drawing.floorPlanVariants) || !drawing.floorPlanVariants.length) fail("CAD 布置版本清单无效。");
            const ids = new Set<string>();
            for (const variant of drawing.floorPlanVariants) {
                if (!variant || typeof variant.id !== "string" || !variant.id || ids.has(variant.id)
                    || typeof variant.name !== "string" || !validCrop(variant.crop)) fail("CAD 布置版本无效。");
                ids.add(variant.id);
                if (variant.registration !== undefined && (!isCadFloorPlanRegistration(variant.registration)
                    || !backup.assets.some(({ asset }: InteriorProjectBackup["assets"][number]) =>
                        asset.kind === "IMAGE" && asset.assetId === variant.registration.floorPlanId))) fail("CAD 版本配准数据无效。");
                if (variant.adoptedFromRevision !== undefined && (typeof variant.adoptedFromRevision !== "string"
                    || !variant.adoptedFromRevision || variant.registration?.source !== "cad-crop")) fail("CAD 版本采用记录无效。");
            }
            if (drawing.activeFloorPlanVariantId !== undefined && !ids.has(drawing.activeFloorPlanVariantId)) fail("当前 CAD 布置版本不存在。");
        } else if (drawing.activeFloorPlanVariantId !== undefined) fail("CAD 当前布置版本缺少版本清单。");
        if (drawing.adoptedFromRevision !== undefined && (typeof drawing.adoptedFromRevision !== "string" || !drawing.adoptedFromRevision
            || !drawing.floorPlanCrop || drawing.registration?.source !== "cad-crop")) fail("CAD 户型采用记录无效。");
        const workspaces = backup.workflow?.cadPlanWorkspaces;
        if (workspaces !== undefined && (!Array.isArray(workspaces) || workspaces.some((workspace) =>
            !workspace || typeof workspace.floorPlanId !== "string" || !assetIds.has(workspace.floorPlanId)
            || !Array.isArray(workspace.rooms) || workspace.rooms.some((room: unknown) =>
                !room || typeof room !== "object" || !("id" in room) || typeof room.id !== "string")))) fail("CAD 版次房间数据无效。");
        const roomIds = new Set([
            ...(backup.workflow?.rooms ?? []), ...(workspaces ?? []).flatMap((workspace: { rooms: Array<{ id: string }> }) => workspace.rooms),
        ].map((room: { id?: string } | null) => room?.id));
        const validateRoomScan = (scan: any, registration: ProjectCadDrawing["registration"]) => {
            if (!registration || !scan || typeof scan.id !== "string" || !scan.id || !Array.isArray(scan.rooms)
                || (scan.labelsWithoutRange !== undefined && (!Array.isArray(scan.labelsWithoutRange)
                    || scan.labelsWithoutRange.some((label: unknown) => typeof label !== "string")))
                || (scan.issue !== undefined && typeof scan.issue !== "string")) return false;
            const scanIds = new Set<string>();
            for (const room of scan.rooms) {
                if (!room || typeof room.id !== "string" || !room.id || scanIds.has(room.id)
                    || typeof room.name !== "string" || typeof room.type !== "string") fail("CAD 识别房间无效。");
                if (room.location !== undefined && (!room.location || room.location.floorPlanId !== registration?.floorPlanId
                    || !["cad", "ai", "manual"].includes(room.location.origin) || !normalizeRoomPolygon(room.location.points)
                    || (room.location.approximate !== undefined && room.location.approximate !== true))) fail("CAD 识别房间范围无效。");
                if (room.labelPoint !== undefined && (!validPoint(room.labelPoint) || room.labelPoint.x < 0 || room.labelPoint.x > 1
                    || room.labelPoint.y < 0 || room.labelPoint.y > 1)) fail("CAD 房名位置无效。");
                if (room.data !== undefined) {
                    if (!room.data || typeof room.data.summary !== "string"
                        || !Array.isArray(room.data.details) || room.data.details.some((detail: unknown) => typeof detail !== "string")) fail("CAD 房间读取详情无效。");
                    const measured = room.data.measured;
                    if (measured !== undefined && (!measured || !["closed", "derived", "vision", "manual"].includes(measured.source)
                        || typeof measured.size !== "string" || !Number.isFinite(measured.scale) || measured.scale <= 0
                        || !["mm", "CAD 图纸单位"].includes(measured.unit)
                        || (measured.area !== undefined && (!Number.isFinite(measured.area) || measured.area < 0))
                        || !Array.isArray(measured.rows) || measured.rows.some((row: any) => !row || typeof row.id !== "string"
                            || !["wall", "door", "window", "open", "furniture"].includes(row.kind)
                            || !["linked", "block", "vision", "divider", "candidate", "unresolved"].includes(row.source)
                            || typeof row.name !== "string" || typeof row.size !== "string" || !validPoint(row.point)
                            || (row.end !== undefined && !validPoint(row.end))
                            || (row.direction !== undefined && typeof row.direction !== "string")
                            || (row.shape !== undefined && typeof row.shape !== "string")
                            || (row.canAssociate !== undefined && row.canAssociate !== true)
                            || !Array.isArray(row.handles) || row.handles.some((handle: unknown) => typeof handle !== "string" || !/^[\da-f]+$/i.test(handle))))) {
                        fail("CAD 房间量测数据无效。");
                    }
                }
                scanIds.add(room.id);
                roomIds.add(room.id);
            }
            return true;
        };
        if (drawing.roomScan !== undefined && !validateRoomScan(drawing.roomScan, drawing.registration)) fail("CAD 全屋识别数据无效。");
        if (drawing.floorPlanVariants !== undefined) for (const variant of drawing.floorPlanVariants) {
            if (variant.roomScan !== undefined && !validateRoomScan(variant.roomScan, variant.registration)) fail("CAD 版本的房间识别数据无效。");
        }
        for (const variant of drawing.floorPlanVariants ?? []) {
            if (variant.roomLinks !== undefined && (!variant.registration || !areCadRoomLinks(variant.roomLinks)
                || variant.roomLinks.some(({ roomId }: CadRoomLink) => !roomIds.has(roomId)))) fail("CAD 版本家具关联无效。");
        }
        if (drawing.roomLinks !== undefined) {
            if (!drawing.registration || !areCadRoomLinks(drawing.roomLinks)
                || drawing.roomLinks.some(({ roomId }: CadRoomLink) => !roomIds.has(roomId))) fail("CAD 房间图元关联无效。");
        }
        const productIds = cadFurnitureProductIds([...(drawing.roomLinks ?? []),
            ...(drawing.floorPlanVariants ?? []).flatMap(({ roomLinks }: ProjectCadPlanVariant) => roomLinks ?? [])]);
        const products = drawing.furnitureProducts === undefined ? [] : drawing.furnitureProducts;
        if (!Array.isArray(products) || products.length !== productIds.size
            || products.some((product) => !isCadFurnitureProduct(product) || !productIds.delete(product.catalogId))) {
            fail("CAD 家具商品图缺失、重复或格式无效。");
        }
    }
}

async function restoreCadBlob(content: string, name: string) {
    const response = await fetch(content).catch(() => fail(`CAD 图纸「${name}」的数据损坏。`));
    const blob = await response.blob();
    if (!response.ok || !blob.size) fail(`CAD 图纸「${name}」的数据损坏。`);
    if (/\.dwg$/i.test(name) && !/^AC10\d\d$/.test(await blob.slice(0, 6).text())) fail(`CAD 图纸「${name}」缺少有效的 DWG 文件头。`);
    return blob;
}

export async function readInteriorProjectBackup(file: File) {
    let parsed: unknown;
    try { parsed = JSON.parse(await file.text()); }
    catch { fail("文件不是有效 JSON。"); }
    validateBackup(parsed);
    const backup = structuredClone(parsed);
    const assetIds = new Map<string, string>(backup.assets.map(({ asset }) => [asset.assetId, nanoid()]));
    const versionIds = new Map<string, string>();
    for (const item of [...backup.versions, ...backup.project.versions]) {
        const id = item.versionId || item.id;
        if (!versionIds.has(id)) versionIds.set(id, nanoid());
    }
    const projectId = nanoid();
    const remapAssetId = (id: unknown) => typeof id === "string" ? assetIds.get(id) ?? id : id;
    const remap = (item: any): any => {
        if (Array.isArray(item)) return item.map(remap);
        if (!item || typeof item !== "object") return item;
        return Object.fromEntries(Object.entries(item).map(([key, value]) => {
            if (["assetId", "projectAssetId", "floorPlanId", "birdseyeAssetId", "wholeHomeAssetId", "resultAssetId", "sourceAssetId", "imageAssetId", "cameraReferenceAssetId"].includes(key)) return [key, remapAssetId(value)];
            if (["referenceAssetIds", "sourceAssetIds", "assetIds"].includes(key) && Array.isArray(value)) return [key, value.map(remapAssetId)];
            if (key === "inputKey" && typeof value === "string" && typeof item.assetId === "string" && Array.isArray(item.sourceAssetIds)) {
                return [key, remapInteriorCandidateInputKey(value, remapAssetId, remap)];
            }
            if (["versionId", "currentVersionId", "parentVersionId", "sourceVersionId"].includes(key) && typeof value === "string") return [key, versionIds.get(value) || value];
            if (key === "id" && versionIds.has(value as string)) return [key, versionIds.get(value as string)];
            if (key === "projectId" && value === backup.project.id) return [key, projectId];
            return [key, remap(value)];
        }));
    };
    const project = remap(backup.project);
    project.id = projectId;
    project.title = `${project.title}（导入）`;
    const assets = await Promise.all(backup.assets.map(async ({ asset, content }) => {
        const response = await fetch(content);
        if (!response.ok) fail(`素材“${asset.name}”的二进制内容损坏。`);
        const blob = await response.blob();
        if (blob.type !== asset.mimeType) fail(`素材“${asset.name}”的媒体类型与清单不一致。`);
        return { asset: { ...remap(asset), projectId }, blob };
    }));
    const versions = remap(backup.versions).map((item: any) => ({ ...item, projectId }));
    const tasks = remap(backup.tasks).map((item: any) => ({ ...item, projectId }));
    const assetTags = Object.fromEntries(Object.entries(backup.assetTags).map(([assetId, tags]) => [assetIds.get(assetId) || assetId, tags]));
    const workflow = remap(backup.workflow);
    const roomIds = new Map<string, string>((backup.workflow?.rooms ?? []).flatMap((room: { id?: string } | null, index: number) => {
        const restoredId = workflow?.rooms[index]?.id;
        return typeof room?.id === "string" && typeof restoredId === "string" ? [[room.id, restoredId]] : [];
    }));
    for (const [index, workspace] of (backup.workflow?.cadPlanWorkspaces ?? []).entries()) {
        workspace.rooms.forEach((room: { id: string }, roomIndex: number) =>
            roomIds.set(room.id, workflow.cadPlanWorkspaces[index].rooms[roomIndex].id));
    }
    const drawing = backup.cadDrawing;
    const scans = [drawing?.roomScan, ...(drawing?.floorPlanVariants ?? []).map(({ roomScan }) => roomScan)];
    scans.flatMap((scan) => scan?.rooms ?? []).forEach(({ id }) => { if (!roomIds.has(id)) roomIds.set(id, nanoid()); });
    const cadDrawing: ProjectCadDrawing | undefined = drawing && {
        name: drawing.name, revision: drawing.revision, dxf: await restoreCadBlob(drawing.dxf, drawing.name),
        ...(drawing.original ? { original: { name: drawing.original.name, content: await restoreCadBlob(drawing.original.content, drawing.original.name) } } : {}),
        ...(drawing.registration ? { registration: { ...drawing.registration, floorPlanId: assetIds.get(drawing.registration.floorPlanId)! } } : {}),
        ...(drawing.roomLinks ? { roomLinks: drawing.roomLinks.map((link) => ({ ...link, roomId: roomIds.get(link.roomId)! })) } : {}),
        ...(drawing.roomScan ? { roomScan: { ...drawing.roomScan, rooms: drawing.roomScan.rooms.map((room) => ({
            ...room, id: roomIds.get(room.id)!,
            ...(room.location ? { location: { ...room.location, floorPlanId: assetIds.get(room.location.floorPlanId)! } } : {}),
        })) } } : {}),
        ...(drawing.furnitureProducts ? { furnitureProducts: drawing.furnitureProducts } : {}),
        ...(drawing.floorPlanCrop ? { floorPlanCrop: { ...drawing.floorPlanCrop, content: await restoreCadBlob(drawing.floorPlanCrop.content, drawing.floorPlanCrop.name) } } : {}),
        ...(drawing.floorPlanVariants ? { floorPlanVariants: await Promise.all(drawing.floorPlanVariants.map(async (variant) => ({
            ...variant,
            crop: { ...variant.crop, content: await restoreCadBlob(variant.crop.content, variant.crop.name) },
            ...(variant.registration ? { registration: { ...variant.registration, floorPlanId: assetIds.get(variant.registration.floorPlanId)! } } : {}),
            ...(variant.roomLinks ? { roomLinks: variant.roomLinks.map((link) => ({ ...link, roomId: roomIds.get(link.roomId)! })) } : {}),
            ...(variant.roomScan ? { roomScan: { ...variant.roomScan, rooms: variant.roomScan.rooms.map((room) => ({
                ...room, id: roomIds.get(room.id)!,
                ...(room.location ? { location: { ...room.location, floorPlanId: assetIds.get(room.location.floorPlanId)! } } : {}),
            })) } } : {}),
        }))) } : {}),
        ...(drawing.activeFloorPlanVariantId ? { activeFloorPlanVariantId: drawing.activeFloorPlanVariantId } : {}),
        ...(drawing.adoptedFromRevision ? { adoptedFromRevision: drawing.adoptedFromRevision } : {}),
    };
    return { project: project as any, assets: assets as any, versions: versions as any, tasks: tasks as any, workflow, assetTags, cadDrawing };
}
