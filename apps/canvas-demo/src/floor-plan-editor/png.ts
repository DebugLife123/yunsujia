import { roomCameraGeometry, roomLabelPoint, type RoomCamera, type RoomLocation } from "../room-location";
import { dimensionDrawing, layoutDrawing, type PlanStroke } from "./drawing";
import { defaultDraftingStyle, draftDash, lineweightPixels, type DraftingLayer } from "./drafting-style";
import { planFurnitureLabels, scaleOf } from "./layout";
import type { FloorPlanLayout, PlanLayer, PlanPoint } from "./layout";

import { drawRoomCameraFan, roomCameraFan, type RoomFrame } from "../room-camera-frame";

type RoomOverlay = { frame?: RoomFrame; name: string; location: RoomLocation; camera?: RoomCamera };
export type PlanFrame = { left: number; top: number; right: number; bottom: number };

export function renderFloorPlanPng(layout: FloorPlanLayout, image: HTMLImageElement, options: {
    frame: PlanFrame; rooms: RoomOverlay[]; visible?: Record<PlanLayer, boolean>; opacity?: number; furnitureLabels?: ReadonlyMap<string, string>;
    forGeneration?: boolean; fitDimensions?: boolean;
}) {
    let { left, top, right, bottom } = options.frame;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法导出平面图。");
    const drafting = options.forGeneration ? defaultDraftingStyle : layout.draftingStyle ?? defaultDraftingStyle;
    const unit = scaleOf(layout.calibration);
    const drawings = unit ? layoutDrawing(layout, options.furnitureLabels) : [];
    if (unit && options.fitDimensions && options.visible?.dimensions !== false) {
        for (const { layer, strokes } of drawings) {
            if (layer !== "dimensions") continue;
            for (const shape of strokes) {
                if (shape.type !== "dimension") continue;
                const geometry = dimensionDrawing(shape, drafting.dimensions, unit);
                ctx.font = `${geometry.textSize}px sans-serif`;
                const textWidth = ctx.measureText(geometry.text).width;
                const textHalfWidth = (Math.abs(Math.cos(geometry.angle)) * textWidth + Math.abs(Math.sin(geometry.angle)) * geometry.textSize) / 2;
                const textHalfHeight = (Math.abs(Math.sin(geometry.angle)) * textWidth + Math.abs(Math.cos(geometry.angle)) * geometry.textSize) / 2;
                const { x, y } = geometry.textAt;
                const padding = geometry.textSize / 2;
                for (const point of [...geometry.line, ...geometry.extensions.flat(), ...geometry.markers.flat(),
                    { x: x - textHalfWidth, y: y - textHalfHeight }, { x: x + textHalfWidth, y: y + textHalfHeight }]) {
                    left = Math.min(left, point.x - padding);
                    top = Math.min(top, point.y - padding);
                    right = Math.max(right, point.x + padding);
                    bottom = Math.max(bottom, point.y + padding);
                }
            }
        }
    }
    const width = right - left, height = bottom - top;
    if (![width, height].every((value) => Number.isFinite(value) && value > 0)) throw new Error("平面图导出范围无效。");
    const scale = 1800 / Math.max(width, height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.translate(-left, -top);
    if (options.visible?.underlay !== false) {
        ctx.globalAlpha = options.opacity ?? 0.24;
        ctx.drawImage(image, 0, 0);
        ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = ctx.fillStyle = "#222";
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.font = `${15 / scale}px sans-serif`;
    const line = (points: PlanPoint[], close = false) => {
        ctx.beginPath();
        points.forEach(({ x, y }, index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        if (close) ctx.closePath();
        ctx.stroke();
    };
    const label = (value: string, at: PlanPoint, angle = 0, size = 15 / scale) => {
        ctx.save();
        ctx.translate(at.x, at.y);
        ctx.rotate(angle);
        ctx.font = `${size}px sans-serif`;
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 4 / scale;
        ctx.strokeText(value, 0, 0);
        ctx.fillText(value, 0, 0);
        ctx.restore();
    };
    const stroke = (shape: PlanStroke, layer: DraftingLayer, unit: number) => {
        ctx.save();
        const style = drafting.layers[layer];
        const isOpen = shape.type === "line" && shape.dashed;
        ctx.lineWidth = options.forGeneration ? 1.5 / scale : lineweightPixels(style.lineweight) / scale;
        ctx.setLineDash(options.forGeneration ? isOpen ? [5 / scale, 4 / scale] : [] : draftDash(style.lineType, unit, isOpen));
        if (shape.type === "wall-region") {
            ctx.beginPath();
            for (const ring of shape.rings) {
                ctx.moveTo(ring[0].x, ring[0].y);
                for (const { x, y } of ring.slice(1)) ctx.lineTo(x, y);
                ctx.closePath();
            }
            if (options.forGeneration) ctx.fill("evenodd");
            else ctx.stroke();
        } else if (shape.type === "line") {
            line(shape.points, shape.closed);
        } else if (shape.type === "text") {
            label(shape.value, shape.at);
        } else if (shape.type === "dimension") {
            const drawing = dimensionDrawing(shape, drafting.dimensions, unit);
            line(drawing.line);
            drawing.extensions.forEach((points) => line(points));
            ctx.setLineDash([]);
            for (const points of drawing.markers) {
                const arrow = drafting.dimensions.marker === "arrow";
                line(points, arrow);
                if (arrow) ctx.fill();
            }
            label(drawing.text, drawing.textAt, drawing.angle, drawing.textSize);
        } else {
            ctx.beginPath();
            ctx.arc(shape.center.x, shape.center.y, shape.radius, shape.type === "arc" ? shape.start : 0, shape.type === "arc" ? shape.end : Math.PI * 2, shape.type === "arc" && shape.counterclockwise);
            ctx.stroke();
        }
        ctx.restore();
    };
    if (unit) for (const { layer, strokes } of drawings) {
        if (options.visible?.[layer === "openings" ? "walls" : layer] !== false) strokes.forEach((shape) => stroke(shape, layer, unit));
    }
    if (options.visible?.rooms !== false) {
        const point = (p: PlanPoint) => ({ x: p.x * image.naturalWidth, y: p.y * image.naturalHeight });
        for (const room of options.rooms) {
            ctx.strokeStyle = "#37668a";
            ctx.lineWidth = 1.6 / scale;
            ctx.setLineDash([6 / scale, 4 / scale]);
            line(room.location.points.map(point), true);
            ctx.setLineDash([]);
            label(room.name, point(roomLabelPoint(room.location.points)));
            if (room.camera) {
                const arrow = roomCameraGeometry(room.camera, image.naturalWidth, image.naturalHeight, Math.min(width, height));
                if (room.frame) drawRoomCameraFan(ctx, roomCameraFan(room.camera, { width: image.naturalWidth, height: image.naturalHeight }, room.frame), 1 / scale);
                ctx.strokeStyle = ctx.fillStyle = "#b3261e";
                ctx.lineWidth = 2.5 / scale;
                line([arrow.start, arrow.end]);
                line([arrow.wings[0], arrow.end, arrow.wings[1]]);
                ctx.beginPath();
                ctx.arc(arrow.start.x, arrow.start.y, 3 / scale, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = "#222";
            }
        }
    }
    return canvas;
}

export async function roomPlanReference(layout: FloorPlanLayout, url: string, room: RoomOverlay, signal: AbortSignal, opacity?: number) {
    const image = new Image();
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const xs = room.location.points.map(({ x }) => x * image.naturalWidth), ys = room.location.points.map(({ y }) => y * image.naturalHeight);
    if (room.camera && room.frame) {
        for (const point of roomCameraFan(room.camera, { width: image.naturalWidth, height: image.naturalHeight }, room.frame)) {
            xs.push(point.x);
            ys.push(point.y);
        }
    }
    const left = Math.min(...xs), top = Math.min(...ys), right = Math.max(...xs), bottom = Math.max(...ys);
    const margin = Math.min(right - left, bottom - top) * 0.16;
    const furnitureLabels = planFurnitureLabels(layout.entities);
    return renderFloorPlanPng(layout, image, {
        frame: { left: left - margin, top: top - margin, right: right + margin, bottom: bottom + margin },
        rooms: [room],
        furnitureLabels,
        opacity,
        forGeneration: true,
    }).toDataURL("image/png");
}
