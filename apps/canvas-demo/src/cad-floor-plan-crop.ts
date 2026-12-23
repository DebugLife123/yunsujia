import type { AcDbDatabase } from "@mlightcad/data-model";
import { nanoid } from "nanoid";
import { isCadRoomEntity } from "./cad-room-links";
import { readTextDxf } from "./dxf-floor-plan";
import { dxfFloorPlanPng, strokeDxfOutlines } from "./dxf-floor-plan-image";
import type { ProjectCadFloorPlanCrop } from "./project-cad-drawing";
import type { RoomPoint } from "./room-location";

export function cadFloorPlanSourceHandles(db: AcDbDatabase, points: Array<{ cad: RoomPoint }>, sourceLayers?: string[]) {
    const left = Math.min(...points.map(({ cad }) => cad.x)), right = Math.max(...points.map(({ cad }) => cad.x));
    const bottom = Math.min(...points.map(({ cad }) => cad.y)), top = Math.max(...points.map(({ cad }) => cad.y));
    const handles: string[] = [];
    const allowedLayers = sourceLayers && new Set(sourceLayers.map((name) => name.toUpperCase()));
    for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
        if (!entity.visibility || !/^[0-9a-f]+$/i.test(entity.objectId)) continue;
        const layer = db.tables.layerTable.getAt(entity.layer);
        if (allowedLayers ? !allowedLayers.has(entity.layer.toUpperCase()) : layer?.isOff || layer?.isFrozen) continue;
        const { min, max } = entity.geometricExtents;
        const x = min.x + (max.x - min.x) / 2, y = min.y + (max.y - min.y) / 2;
        if (x >= left && x <= right && y >= bottom && y <= top) handles.push(entity.objectId.toUpperCase());
    }
    return handles;
}

export async function cropCadFloorPlan(db: AcDbDatabase, name: string, first: RoomPoint, second: RoomPoint,
    viewport: { width: number; height: number }): Promise<ProjectCadFloorPlanCrop> {
    const left = Math.min(first.x, second.x), right = Math.max(first.x, second.x);
    const bottom = Math.min(first.y, second.y), top = Math.max(first.y, second.y);
    const spanX = right - left, spanY = top - bottom;
    const scale = Math.min(viewport.width / spanX, viewport.height / spanY);
    if (!(spanX > 0 && spanY > 0 && scale > 0) || ![spanX, spanY, scale].every(Number.isFinite)) {
        throw new Error("请在模型空间取两个不同的对角点，圈出有效的户型范围。");
    }
    const ids = [];
    const sourceLayers = [...db.tables.layerTable.newIterator()].filter(({ isOff, isFrozen }) => !isOff && !isFrozen).map(({ name }) => name);
    const sourceHandles = cadFloorPlanSourceHandles(db, [{ cad: { x: left, y: top } }, { cad: { x: right, y: bottom } }], sourceLayers);
    const includedHandles = new Set(sourceHandles);
    for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
        if (includedHandles.has(entity.objectId.toUpperCase())
            && (isCadRoomEntity(entity.objectId, entity.dxfTypeName) || entity.dxfTypeName === "HATCH")) ids.push(entity.objectId);
    }
    if (!ids.length) throw new Error("圈选范围内没有可转换的线稿，请重新取点。");
    const dxf = db.wblock(ids).dxfOut(undefined, 16, undefined, { format: "ascii" });
    const [drawing, { collectDxfOutlines }] = await Promise.all([
        readTextDxf(new Blob([typeof dxf === "string" ? dxf : new Uint8Array(dxf)])), import("./dxf-floor-plan-geometry"),
    ]);
    const { outlines } = collectDxfOutlines(drawing);
    const canvas = document.createElement("canvas");
    const drawingWidth = spanX * scale, drawingHeight = spanY * scale;
    const width = canvas.width = Math.ceil(drawingWidth), height = canvas.height = Math.ceil(drawingHeight);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context || !width || !height) throw new Error("无法创建户型线稿图片，请重新圈选。");
    const x = (width - drawingWidth) / 2, y = (height - drawingHeight) / 2;
    context.save();
    context.beginPath();
    context.rect(x, y, drawingWidth, drawingHeight);
    context.clip();
    context.translate(x - left * scale, y + top * scale);
    context.scale(scale, scale);
    context.strokeStyle = "#000";
    context.lineWidth = (window.devicePixelRatio || 1) / scale;
    strokeDxfOutlines(context, outlines);
    context.restore();
    if (!new Uint32Array(context.getImageData(0, 0, width, height).data.buffer).some(Boolean)) {
        throw new Error("圈选范围内没有可转换的线稿，请重新取点。");
    }
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    const id = nanoid();
    return {
        id,
        name: `${name.replace(/\.(dxf|dwg)$/i, "")}-户型线稿-${id}.png`.replace(/[\\/:*?"<>|]/g, "-"),
        content: await dxfFloorPlanPng(canvas), width, height, sourceHandles, sourceLayers,
        points: [
            { cad: { x: left, y: top }, image: { x: x / width, y: y / height } },
            { cad: { x: right, y: top }, image: { x: (x + drawingWidth) / width, y: y / height } },
            { cad: { x: left, y: bottom }, image: { x: x / width, y: (y + drawingHeight) / height } },
        ],
    };
}
