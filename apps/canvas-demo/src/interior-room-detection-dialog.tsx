import { useState } from "react";
import { Checkbox, Input, Modal, Select } from "antd";
import { MapPin } from "lucide-react";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import { matchDetectedRoom, type InteriorRoomSuggestion } from "./interior-room-detection-ai";
import { roomLabelPoint, type RoomPoint } from "./room-location";
import { replacesCornersWithBox } from "./plan-polygon-overlap";

export type ReviewedRoomSuggestion = InteriorRoomSuggestion & { updateRoomId?: string };
type Props = { suggestions: InteriorRoomSuggestion[]; existingRooms: Array<{ id: string; name: string; canUpdate: boolean; points?: RoomPoint[] }>; floorPlan: { url: string; width: number; height: number }; theme: CanvasTheme; onConfirm: (rooms: ReviewedRoomSuggestion[]) => void; onCancel: () => void };
const roomTypes = ["客厅", "卧室", "餐厨", "书房", "卫生间", "阳台", "玄关", "其他"];

export function InteriorRoomDetectionDialog({ suggestions, existingRooms, floorPlan, theme, onConfirm, onCancel }: Props) {
    const [rooms, setRooms] = useState(() => {
        const assigned = new Set<string>();
        return suggestions.map((room) => {
            const match = matchDetectedRoom(room, existingRooms);
            const updateRoomId = match?.canUpdate && room.points && !assigned.has(match.id) ? match.id : undefined;
            if (updateRoomId) assigned.add(updateRoomId);
            const coarseBox = match?.points && room.points && replacesCornersWithBox(match.points, room.points);
            const changedOutline = !coarseBox && room.outlineKind !== "uncertain" && JSON.stringify(room.points) !== JSON.stringify(match?.points);
            return { ...room, updateRoomId, selected: !match || Boolean(updateRoomId && (!match?.points || changedOutline)) };
        });
    });
    const selected = rooms.filter((room) => room.selected && room.name.trim()).map(({ selected: _selected, name, ...room }) => ({ ...room, name: name.trim() }));
    return <Modal className="canvas-demo-modal canvas-overlay-modal" open title={<span className="canvas-demo-modal__title"><MapPin className="size-4" />识别到的房间</span>} okText={`应用 ${selected.length} 项`} cancelText="取消" okButtonProps={{ disabled: !selected.length }} onCancel={onCancel} onOk={() => onConfirm(selected)}>
        <p className="mb-3 text-sm" style={{ color: theme.node.muted }}>已勾选新房间、待补位置和已修正的 AI 轮廓。应用前可调整选项。</p>
        <div className="relative mx-auto mb-4 w-full max-w-[520px] overflow-hidden border" style={{ aspectRatio: `${floorPlan.width} / ${floorPlan.height}`, borderColor: theme.toolbar.border }}>
            <img src={floorPlan.url} alt="户型图与 AI 房间位置标注" className="absolute inset-0 size-full" />
            <svg className="absolute inset-0 size-full" viewBox="0 0 1 1" preserveAspectRatio="none" aria-label="AI 估计的房间范围和名称">
                {rooms.map((room, index) => {
                    if (!room.points) return null;
                    const label = roomLabelPoint(room.points);
                    return <g key={index} opacity={room.selected ? 1 : 0.42}>
                        <polygon points={room.points.map(({ x, y }) => `${x},${y}`).join(" ")} fill="rgba(37,99,235,0.16)" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" />
                        <text x={label.x} y={label.y} textAnchor="middle" dominantBaseline="central" fill="#ffffff" stroke="#1e40af" strokeWidth={0.007} paintOrder="stroke" fontSize={0.025} fontWeight={600}>{room.name}</text>
                    </g>;
                })}
            </svg>
        </div>
        <div className="space-y-2">
            {rooms.map((room, index) => <div key={`room-suggestion-${index}`} className="grid grid-cols-[20px_minmax(0,1fr)_110px] items-start gap-2 border-b pb-2" style={{ borderColor: theme.toolbar.border }}>
                <Checkbox checked={room.selected} aria-label={`选择${room.name}`} onChange={(event) => setRooms((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, selected: event.target.checked } : item))} />
                <div className="min-w-0">
                    <Input size="small" aria-label={`房间${index + 1}名称`} value={room.name} disabled={Boolean(room.updateRoomId)} onChange={(event) => setRooms((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} />
                    {room.updateRoomId || !room.points || room.outlineKind === "uncertain" ? <span className="text-xs" style={{ color: theme.node.muted }}>
                        {!room.points ? "待手动框选" : room.outlineKind === "uncertain" ? "粗略范围" : "更新房间轮廓"}</span> : null}
                </div>
                <Select size="small" aria-label={`房间${index + 1}类型`} value={room.type} disabled={Boolean(room.updateRoomId)} options={roomTypes.map((type) => ({ label: type, value: type }))} onChange={(type) => setRooms((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, type } : item))} />
            </div>)}
        </div>
    </Modal>;
}
