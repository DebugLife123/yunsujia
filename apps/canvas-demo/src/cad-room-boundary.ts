import { cadFloorPlanTransform, type CadFloorPlanRegistration } from "./cad-floor-plan-registration";
import type { CadRoomLink } from "./cad-room-links";
import type { CadRoomScan } from "./cad-room-scan";
import { readTextDxf } from "./dxf-floor-plan";
import type { InteriorWorkflowRoom } from "./interior-workflow-persistence";
import type { ProjectCadDrawing } from "./project-cad-drawing";
import { isRoomLocationValid, normalizeRoomPolygon, type RoomLocation } from "./room-location";

export function roomsFromCadScan(rooms: InteriorWorkflowRoom[], floorPlanId: string, scan?: CadRoomScan) {
    if (!scan) return rooms;
    const located = scan.rooms.flatMap((room) =>
        isRoomLocationValid(room.location, floorPlanId) ? [{ ...room, location: room.location }] : []);
    const scanned = new Map(located.map((room) => [room.id, room]));
    const existing = new Set(rooms.map(({ id }) => id));
    return [
        ...rooms.map((room) => {
            const location = scanned.get(room.id)?.location;
            if (!location) return room;
            if (isRoomLocationValid(room.location, floorPlanId) && (location.origin === "ai"
                || (location.origin === "cad" && room.location.origin !== "cad")
                || (room.location.origin === location.origin && room.location.approximate === location.approximate
                    && JSON.stringify(room.location.points) === JSON.stringify(location.points)))) return room;
            return {
                ...room, location, layoutAnalysis: undefined, resultAssetId: undefined,
                ...(room.furniturePlanSource === "ai" ? { furniturePlan: undefined, furniturePlanSource: undefined } : {}),
            };
        }),
        ...located.flatMap(({ id, name, type, location }) =>
            !existing.has(id) ? [{ id, name, type, location, brief: "", referenceAssetIds: [] }] : []),
    ];
}

export async function projectCadRoomBoundaries(dxf: Blob, registration: CadFloorPlanRegistration, links: CadRoomLink[]) {
    const boundaries = new Map(links.flatMap((link) => link.role === "boundary" ? [[link.handle.toUpperCase(), link] as const] : []));
    if (!boundaries.size) return links;
    const [source, { collectDxfOutlines }] = await Promise.all([readTextDxf(dxf), import("./dxf-floor-plan-geometry")]);
    const entities = (source.entities ?? []).filter((entity) => {
        const handle: unknown = entity.handle;
        return typeof handle === "string" && boundaries.get(handle.toUpperCase())?.type === entity.type
            && "shape" in entity && entity.shape === true;
    });
    const { outlines } = collectDxfOutlines({ ...source, entities });
    const closed = new Map(outlines.flatMap(({ closed, source, points }) => closed && source ? [[source.handle, points] as const] : []));
    const { toImage } = cadFloorPlanTransform(registration);
    return links.map((link): CadRoomLink => {
        if (link.role !== "boundary") return link;
        const outline = closed.get(link.handle.toUpperCase());
        const points = normalizeRoomPolygon(outline?.map(toImage));
        if (!points) throw new Error(`房间边界 ${link.handle} 无效。请使用完全位于已配准户型内、无自交的二维闭合多段线，或移除该关联。`);
        return { ...link, points };
    });
}

export function cadRoomBoundaries(drawing: ProjectCadDrawing | undefined, floorPlanId: string) {
    const locations = new Map<string, RoomLocation>();
    if (drawing?.registration?.floorPlanId === floorPlanId) {
        for (const link of drawing.roomLinks ?? []) {
            if (link.role === "boundary" && link.points) locations.set(link.roomId, { floorPlanId, origin: "cad", points: link.points });
        }
    }
    return locations;
}

export function roomWithCadBoundary(room: InteriorWorkflowRoom, boundary?: RoomLocation): InteriorWorkflowRoom {
    const location = boundary ?? room.location;
    const analyzed = room.layoutAnalysis;
    const baseline = analyzed?.points ?? room.location?.points;
    const geometryChanged = (boundary || analyzed) && (JSON.stringify(baseline) !== JSON.stringify(location?.points)
        || Boolean(analyzed && analyzed.floorPlanId !== location?.floorPlanId));
    if (!boundary && !geometryChanged) return room;
    return { ...room, location, ...(geometryChanged ? {
        layoutAnalysis: undefined,
        ...(room.furniturePlanSource === "manual" ? {} : { furniturePlan: undefined, furniturePlanSource: undefined }),
    } : {}) };
}
