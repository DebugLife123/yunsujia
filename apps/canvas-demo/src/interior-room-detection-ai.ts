import { canvasFetch } from "./hosted";
import type { InteriorRoomFurniturePlan } from "./interior-workflow-persistence";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { roomOutlineOverlap } from "./plan-polygon-overlap";
import { normalizeRoomPolygon, roomLabelPoint, type RoomPoint } from "./room-location";

export type InteriorRoomSuggestion = { name: string; type: string; brief: string; evidence?: string; locationHint?: string; confidence?: number; points?: RoomPoint[]; outlineKind?: "rectangle" | "polygon" | "uncertain"; furniturePlan?: InteriorRoomFurniturePlan[] };

export type InteriorRoomDetectionRequest = { imageDataUrl: string; source?: "cad"; cadLabels?: { name: string; point: RoomPoint }[] };
export type RoomOutlineReviewTarget = { index: number; name: string; imageDataUrl: string; points: RoomPoint[]; neighbors: { index: number; name: string; points: RoomPoint[] }[] };
export type RoomGapReviewTarget = { index: number; imageDataUrl: string; point: RoomPoint };
export type RoomReviewResult = {
    outlines?: { index: number; points?: RoomPoint[]; duplicateOf?: number; fixtureOnly?: boolean; label?: { name: string; type: string; point: RoomPoint } }[];
    additions?: (InteriorRoomSuggestion & { index: number })[];
};

export function normalizeDetectedRoomName(value: string) {
    const locationSuffix = /(?:\s*[（(]\s*(?:空间\s*\d+|[左右上下中]{1,3}|[^（）()]*(?:左|右|上|下|中)(?:侧|边|部|方|角|间|上|下)[^（）()]*)\s*[）)])+$/u;
    return value.trim().replace(locationSuffix, "").trim();
}

export function matchDetectedRoom<T extends { name: string; points?: RoomPoint[] }>(suggestion: InteriorRoomSuggestion, rooms: T[]) {
    const name = normalizeDetectedRoomName(suggestion.name).toLocaleLowerCase();
    const namesakes = rooms.filter((room) => normalizeDetectedRoomName(room.name).toLocaleLowerCase() === name);
    const points = suggestion.points;
    if (!points) return namesakes.length === 1 ? namesakes[0] : undefined;
    const anchor = roomLabelPoint(points);
    const located = namesakes.filter((room) => room.points && pointInPlanPolygon(anchor, room.points)
        && pointInPlanPolygon(roomLabelPoint(room.points), points));
    if (located.length === 1) return located[0];
    const overlapping = namesakes.filter((room) => room.points && roomOutlineOverlap(points, room.points) >= 0.5);
    if (overlapping.length === 1) return overlapping[0];
    const onlyMatch = namesakes.length === 1 ? namesakes[0] : undefined;
    return onlyMatch && !onlyMatch.points ? onlyMatch : undefined;
}

export async function detectInteriorRooms(input: InteriorRoomDetectionRequest, signal: AbortSignal) {
    const response = await canvasFetch("/api/ai/detect-rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal }).catch((cause: unknown) => {
        signal.throwIfAborted();
        throw new Error("浏览器未收到户型识别网关的响应。", { cause });
    });
    const requestId = response.headers.get("X-Request-Id");
    const requestNote = requestId ? `（请求 ${requestId}）` : "";
    const result = await response.json().catch(() => {
        signal.throwIfAborted();
        throw new Error(`户型识别网关响应无法读取（HTTP ${response.status}）。${requestNote}`);
    }) as { rooms?: InteriorRoomSuggestion[]; error?: string } | null;
    signal.throwIfAborted();
    if (!response.ok) throw new Error((result?.error || `户型房间识别失败（HTTP ${response.status}）。`) + requestNote);
    const items = result?.rooms;
    const rooms = Array.isArray(items) ? items.filter((room) => typeof room?.name === "string" && room.name.trim())
        .map((room) => ({ ...room, name: normalizeDetectedRoomName(room.name), points: normalizeRoomPolygon(room.points) }))
        .filter(({ name }) => name) : [];
    if (!rooms.length) throw new Error("AI 没有识别到可确认的房间。" + requestNote);
    return rooms;
}
