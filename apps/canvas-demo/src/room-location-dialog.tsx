import { useRef, useState, type PointerEvent } from "react";
import { Alert, Button, InputNumber, Modal } from "antd";
import { MapPin } from "lucide-react";
import type { CanvasImageAsset } from "@infinite-canvas/core";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import { isRoomCameraValid, isRoomLocationValid, normalizeRoomPolygon, roomCameraColor, roomCameraGeometry, roomLabelPoint, roomRectangle, type RoomCamera, type RoomLocation, type RoomLocationAnnotation, type RoomPoint } from "./room-location";

import { roomCameraFan, type RoomFrame } from "./room-camera-frame";

export type RoomLocationMode = "rectangle" | "polygon" | "camera";
type Props = { frame: RoomFrame; floorPlan: CanvasImageAsset; roomName: string; theme: CanvasTheme; initial?: RoomLocation; initialMode?: RoomLocationMode; initialCamera?: RoomCamera; cadLocation?: RoomLocation; cadBoundary?: boolean; annotations?: RoomLocationAnnotation[]; onConfirm: (location: RoomLocation, camera?: RoomCamera) => void; onCancel: () => void };

export function RoomCameraOverlay({ camera, width, height, frame }: { camera?: RoomCamera; frame: RoomFrame; width: number; height: number }) {
    if (!camera || !width || !height) return null;
    const { start, end, wings, strokeWidth } = roomCameraGeometry(camera, width, height);
    const fan = roomCameraFan(camera, { width, height }, frame);
    const path = `M ${start.x} ${start.y} L ${end.x} ${end.y} M ${wings[0].x} ${wings[0].y} L ${end.x} ${end.y} L ${wings[1].x} ${wings[1].y}`;
    return <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label="拍摄方向，圆点为站位">
        <polygon points={fan.map(({ x, y }) => `${x},${y}`).join(" ")} fill="rgba(239,68,68,0.09)" stroke="rgba(185,28,28,0.62)" strokeWidth={strokeWidth * 0.35} />
        <path d={path} fill="none" stroke="#ffffff" strokeWidth={strokeWidth * 1.6} strokeLinecap="round" strokeLinejoin="round" />
        <path d={path} fill="none" stroke={roomCameraColor} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={start.x} cy={start.y} r={strokeWidth} fill={roomCameraColor} stroke="#ffffff" strokeWidth={strokeWidth * 0.3} />
    </svg>;
}

export function RoomLocationDialog({ frame, floorPlan, roomName, theme, initial, initialMode, initialCamera, cadLocation, cadBoundary, annotations = [], onConfirm, onCancel }: Props) {
    const [draft, setDraft] = useState(initial || cadLocation);
    const [camera, setCamera] = useState(initialCamera);
    const [mode, setMode] = useState<RoomLocationMode>(cadBoundary ? "camera" : initialMode === "camera" && !initial && !cadLocation ? "polygon" : initialMode ?? "rectangle");
    const [vertices, setVertices] = useState<RoomPoint[]>([]);
    const [dragEnd, setDragEnd] = useState<RoomPoint>();
    const [imageReady, setImageReady] = useState(false);
    const [error, setError] = useState("");
    const dragRef = useRef<{ start: RoomPoint; pointerId: number } | undefined>(undefined);
    const point = (event: PointerEvent<HTMLDivElement>) => {
        const rect = event.currentTarget.getBoundingClientRect();
        return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
    };
    const updateBounds = (location?: RoomLocation) => {
        setDraft(location);
        setCamera((current) => current?.origin === "manual" ? current : undefined);
    };
    const manual = (points: RoomPoint[]) => updateBounds({ floorPlanId: floorPlan.assetId, origin: "manual", points });
    const closePolygon = () => {
        const points = normalizeRoomPolygon(vertices);
        if (!points) { setError("轮廓需要至少三个拐角，边线不能交叉。可撤回拐角后重试。"); return; }
        manual(points);
        setVertices([]);
        setError("");
    };
    const switchMode = (next: RoomLocationMode) => { setMode(next); setError(""); };
    const arrowEnd = (from: RoomPoint, to: RoomPoint, snap: boolean) => {
        if (!snap) return to;
        return Math.abs(to.x - from.x) * floorPlan.width >= Math.abs(to.y - from.y) * floorPlan.height
            ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
    };
    const start = dragRef.current?.start;
    const preview = start && dragEnd && mode === "rectangle" ? { floorPlanId: floorPlan.assetId, origin: "manual" as const, points: roomRectangle(start, dragEnd) } : draft;
    const previewCamera = start && dragEnd && mode === "camera" ? { start, end: dragEnd, origin: "manual" as const } : camera;
    const locationReady = isRoomLocationValid(draft, floorPlan.assetId);
    const bounds = preview ? {
        left: Math.min(...preview.points.map(({ x }) => x)) * 100,
        top: Math.min(...preview.points.map(({ y }) => y)) * 100,
        right: Math.max(...preview.points.map(({ x }) => x)) * 100,
        bottom: Math.max(...preview.points.map(({ y }) => y)) * 100,
    } : { left: 0, top: 0, right: 100, bottom: 100 };
    const label = preview ? roomLabelPoint(preview.points) : undefined;
    const polygonInProgress = vertices.length > 0;
    return <Modal className="canvas-demo-modal canvas-overlay-modal" open width="min(1000px, 94vw)" title={<span className="canvas-demo-modal__title"><MapPin className="size-4" />房间范围和拍摄方向 · {roomName}</span>} onCancel={onCancel} onOk={() => { if (imageReady && !polygonInProgress && isRoomLocationValid(draft, floorPlan.assetId)) onConfirm(draft, camera?.origin === "manual" ? camera : undefined); }} okText="保存" cancelText="取消" okButtonProps={{ disabled: !imageReady || !locationReady || polygonInProgress }}>
        <div className="mb-2 flex flex-wrap gap-1">
            {!cadBoundary ? <>
                <Button size="small" type={mode === "rectangle" ? "default" : "text"} aria-pressed={mode === "rectangle"} disabled={polygonInProgress} onClick={() => switchMode("rectangle")}>矩形框选</Button>
                <Button size="small" type={mode === "polygon" ? "default" : "text"} aria-pressed={mode === "polygon"} onClick={() => switchMode("polygon")}>多边形框选</Button>
            </> : null}
            <Button size="small" type={mode === "camera" ? "default" : "text"} aria-pressed={mode === "camera"} disabled={!locationReady || polygonInProgress} onClick={() => switchMode("camera")}>拍摄方向</Button>
        </div>
        {cadBoundary ? <p className="mb-1 text-xs" style={{ color: theme.node.muted }}>房间范围取自 CAD，修改轮廓请打开 CAD 平面编辑。</p> : null}
        <p className="mb-3 text-sm" style={{ color: theme.node.muted }}>{mode === "camera" ? "从站位向拍摄方向拖出箭头。红色扇形表示当前画幅的水平视角。按住 Shift 可画水平或垂直箭头。" : mode === "polygon" ? "沿房间边界依次点击拐角，点起点或「闭合轮廓」结束。" : "在图上拖拽框选房间范围。"}</p>
        {error ? <Alert type="error" showIcon message={error} /> : null}
        <div className="relative mx-auto max-w-full touch-none select-none" style={{ width: `min(100%, ${54 * floorPlan.width / floorPlan.height}vh)`, cursor: imageReady ? "crosshair" : "default" }}
            onPointerDown={(event) => {
                if (!imageReady || event.button !== 0 || dragRef.current) return;
                event.preventDefault();
                if (mode === "polygon") {
                    const next = point(event);
                    const first = vertices[0];
                    const rect = event.currentTarget.getBoundingClientRect();
                    if (first && vertices.length >= 3 && Math.hypot((first.x - next.x) * rect.width, (first.y - next.y) * rect.height) <= 10) {
                        closePolygon();
                    } else {
                        setVertices((items) => [...items, next]);
                        setError("");
                    }
                    return;
                }
                dragRef.current = { start: point(event), pointerId: event.pointerId };
                event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
                const drag = dragRef.current;
                if (drag?.pointerId === event.pointerId) setDragEnd(arrowEnd(drag.start, point(event), mode === "camera" && event.shiftKey));
            }}
            onPointerUp={(event) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                dragRef.current = undefined;
                setDragEnd(undefined);
                const end = point(event);
                if (mode === "camera") {
                    const next: RoomCamera = { start: drag.start, end: arrowEnd(drag.start, end, event.shiftKey), origin: "manual" };
                    if (isRoomCameraValid(next)) setCamera(next);
                } else {
                    const next: RoomLocation = { floorPlanId: floorPlan.assetId, origin: "manual", points: roomRectangle(drag.start, end) };
                    if (isRoomLocationValid(next, floorPlan.assetId)) updateBounds(next);
                }
            }}
            onLostPointerCapture={(event) => { if (dragRef.current?.pointerId === event.pointerId) { dragRef.current = undefined; setDragEnd(undefined); } }}>
            <img src={floorPlan.url} alt={`${roomName}对应的户型图`} draggable={false} className="block h-auto w-full" onLoad={() => setImageReady(true)} onError={() => { setImageReady(false); setError("户型图片读取失败，请重新选择图片。"); }} />
            <svg className="pointer-events-none absolute inset-0 size-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-label="户型图与房间名称标注">
                {annotations.filter((item) => isRoomLocationValid(item.location, floorPlan.assetId)).map((item, index) => {
                    const label = roomLabelPoint(item.location.points);
                    const estimated = item.location.origin === "ai";
                    return <g key={`${item.name}-${index}`} opacity={estimated ? 0.68 : 0.88}>
                        <polygon points={item.location.points.map(({ x, y }) => `${x},${y}`).join(" ")} fill={estimated ? "rgba(14,165,233,0.06)" : "rgba(14,165,233,0.1)"} stroke="#0e7490" strokeWidth={2} strokeDasharray={estimated ? "5 4" : undefined} vectorEffect="non-scaling-stroke" />
                        <text x={label.x} y={label.y} textAnchor="middle" fill="#ffffff" fontSize="0.022" fontWeight="600" stroke="#0f172a" strokeWidth="0.006" paintOrder="stroke">{item.name}</text>
                    </g>;
                })}
                {preview && label && !polygonInProgress ? <g>
                    <polygon points={preview.points.map(({ x, y }) => `${x},${y}`).join(" ")} fill="none" stroke="#111827" strokeWidth={5} vectorEffect="non-scaling-stroke" />
                    <polygon points={preview.points.map(({ x, y }) => `${x},${y}`).join(" ")} fill="rgba(37,99,235,0.06)" stroke="#2563eb" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                    <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="central" fill="#ffffff" fontSize="0.028" fontWeight="600" stroke="#111827" strokeWidth="0.008" paintOrder="stroke">{roomName}</text>
                </g> : null}
                {polygonInProgress ? <g>
                    <polyline points={vertices.map(({ x, y }) => `${x},${y}`).join(" ")} fill="none" stroke="#111827" strokeWidth={5} vectorEffect="non-scaling-stroke" />
                    <polyline points={vertices.map(({ x, y }) => `${x},${y}`).join(" ")} fill="none" stroke="#2563eb" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                    {vertices.map(({ x, y }, index) => <ellipse key={index} cx={x} cy={y} rx={index === 0 ? 0.009 : 0.005} ry={(index === 0 ? 0.009 : 0.005) * floorPlan.width / floorPlan.height} fill="#2563eb" stroke="white" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
                </g> : null}
            </svg>
            <RoomCameraOverlay frame={frame} camera={previewCamera} width={floorPlan.width} height={floorPlan.height} />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
            {mode === "polygon" ? <>
                <Button size="small" disabled={vertices.length < 3} onClick={closePolygon}>闭合轮廓</Button>
                <Button type="text" size="small" disabled={!polygonInProgress} onClick={() => { setVertices((items) => items.slice(0, -1)); setError(""); }}>撤回拐角</Button>
                {polygonInProgress ? <Button type="text" size="small" onClick={() => { setVertices([]); setError(""); }}>取消绘制</Button> : null}
            </> : null}
            {mode !== "camera" && !polygonInProgress && cadLocation ? <Button type="text" size="small" onClick={() => updateBounds(cadLocation)}>恢复 CAD 边界</Button> : null}
            {mode !== "camera" && !polygonInProgress ? <Button type="text" size="small" disabled={!draft} onClick={() => { updateBounds(); setCamera(undefined); }}>清除选区</Button> : null}
            {mode === "camera" && camera?.origin === "manual" ? <Button type="text" onClick={() => setCamera(undefined)}>恢复自动机位</Button> : null}
        </div>
        {mode === "rectangle" ? <details className="mt-3 text-sm">
            <summary className="cursor-pointer">用数值框选</summary>
            <div className="mt-3 grid grid-cols-2 gap-3">{([{ key: "left", label: "左边界" }, { key: "top", label: "上边界" }, { key: "right", label: "右边界" }, { key: "bottom", label: "下边界" }] as const).map(({ key, label }) => <label key={key} className="flex flex-col gap-1">{label}（%）<InputNumber className="w-full" aria-label={`${label}百分比`} min={0} max={100} value={bounds[key]} disabled={!imageReady} onChange={(value) => { if (value === null) return; const next = { ...bounds, [key]: value }; manual(roomRectangle({ x: next.left / 100, y: next.top / 100 }, { x: next.right / 100, y: next.bottom / 100 })); }} /></label>)}</div>
            <Button type="text" disabled={!imageReady} onClick={() => manual(roomRectangle({ x: bounds.left / 100, y: bounds.top / 100 }, { x: bounds.right / 100, y: bounds.bottom / 100 }))}>使用此框选范围</Button>
        </details> : null}
    </Modal>;
}
