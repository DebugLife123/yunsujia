import type { AcApDocument } from "@mlightcad/cad-simple-viewer";
import type { DxfEntitySource } from "./dxf-floor-plan";
import { furniturePresets, type FurnitureSymbol, type PlanPoint } from "./floor-plan-editor/layout";
import { normalizeRoomPolygon, type RoomPoint } from "./room-location";

export const cadRoomRoles = { boundary: "房间边界", wall: "墙体", door: "门", window: "窗", furniture: "家具" } as const;
export type CadRoomRole = keyof typeof cadRoomRoles;
type CadRoomSource = { handle: string; type: Exclude<DxfEntitySource["type"], "HATCH"> };
type CadRoomEntity = { roomId: string } & CadRoomSource;
type CadFurnitureType = "INSERT" | "CIRCLE" | "ELLIPSE" | "LWPOLYLINE" | "POLYLINE";
export type CadFurnitureLine = CadRoomSource & { type: Exclude<CadRoomSource["type"], "INSERT"> };
export type CadFurnitureLink = CadRoomEntity & { role: "furniture"; symbol: FurnitureSymbol; name?: string; front?: PlanPoint; catalogId?: string; identifiedBy?: "vision" | "block" }
    & ({ type: CadFurnitureType; members?: undefined } | { type: CadFurnitureLine["type"]; members: CadFurnitureLine[] });
export type CadRoomBoundaryLink = CadRoomEntity & { role: "boundary"; type: "LWPOLYLINE" | "POLYLINE"; points?: RoomPoint[] };
export type CadRoomLink = CadFurnitureLink | CadRoomBoundaryLink | (CadRoomEntity & { role: Exclude<CadRoomRole, "furniture" | "boundary"> });

export function isCadBoundaryType(type: string | undefined): type is CadRoomBoundaryLink["type"] {
    return type === "LWPOLYLINE" || type === "POLYLINE";
}

export function isCadFurnitureType(type: string): type is CadFurnitureType {
    return type === "INSERT" || type === "CIRCLE" || type === "ELLIPSE" || isCadBoundaryType(type);
}

const entityTypes = new Set<string>(["LINE", "ARC", "LWPOLYLINE", "POLYLINE", "INSERT", "ELLIPSE", "CIRCLE"]);

export function isCadFurnitureLineType(type: string): type is CadFurnitureLine["type"] {
    return type !== "INSERT" && entityTypes.has(type);
}

export function isCadRoomEntity(handle: string, type: string): type is CadRoomLink["type"] {
    return /^[0-9a-f]+$/i.test(handle) && entityTypes.has(type);
}

export function cadRoomLinkSources(link: CadRoomLink): CadRoomSource[] {
    return link.role === "furniture" && link.members ? [link, ...link.members] : [link];
}

export function resolveCadRoomEntity(doc: AcApDocument, { handle, type }: CadRoomSource) {
    const entity = doc.database.tables.blockTable.modelSpace.getIdAt(handle);
    return entity?.dxfTypeName === type ? entity : undefined;
}

export function hasCadRoomLinkSources(doc: AcApDocument, link: CadRoomLink) {
    return cadRoomLinkSources(link).every((source) => resolveCadRoomEntity(doc, source));
}

export function areCadRoomLinks(value: unknown): value is CadRoomLink[] {
    if (!Array.isArray(value)) return false;
    const seen = new Set<string>();
    const furniture = new Set<string>();
    const boundaryHandles = new Set<string>();
    const boundaryRooms = new Set<string>();
    for (const link of value) {
        if (!link || typeof link.roomId !== "string" || !link.roomId
            || typeof link.role !== "string" || !Object.hasOwn(cadRoomRoles, link.role) || typeof link.handle !== "string"
            || !isCadRoomEntity(link.handle, link.type)) return false;
        const handle = link.handle.toUpperCase();
        if (link.role === "boundary") {
            const points = normalizeRoomPolygon(link.points);
            if (!isCadBoundaryType(link.type) || boundaryRooms.has(link.roomId) || boundaryHandles.has(handle)
                || !points || points.length !== link.points.length) return false;
            boundaryRooms.add(link.roomId);
            boundaryHandles.add(handle);
            continue;
        }
        if (link.role === "furniture") {
            const grouped = link.members !== undefined;
            if (grouped ? !isCadFurnitureLineType(link.type) || !Array.isArray(link.members) || !link.members.length
                || link.members.some((member: CadRoomSource | null) => !member || typeof member.handle !== "string"
                    || !isCadFurnitureLineType(member.type) || !isCadRoomEntity(member.handle, member.type))
                : !isCadFurnitureType(link.type)) return false;
            if (typeof link.symbol !== "string" || !Object.hasOwn(furniturePresets, link.symbol)
                || (link.name !== undefined && (typeof link.name !== "string" || !link.name.trim() || link.name.length > 60))
                || (link.catalogId !== undefined && (typeof link.catalogId !== "string" || !link.catalogId.trim()))
                || (link.identifiedBy !== undefined && link.identifiedBy !== "vision" && link.identifiedBy !== "block")) return false;
            const { front } = link;
            if (front !== undefined && ((!grouped && link.type === "CIRCLE") || !front || ![front.x, front.y].every((value) => Number.isFinite(value) && Math.abs(value) <= 1)
                || !Math.hypot(front.x, front.y))) return false;
        }
        for (const source of cadRoomLinkSources(link)) {
            const sourceHandle = source.handle.toUpperCase();
            const key = JSON.stringify([link.roomId, sourceHandle]);
            if (seen.has(key) || (link.role === "furniture" && furniture.has(sourceHandle))) return false;
            seen.add(key);
            if (link.role === "furniture") furniture.add(sourceHandle);
        }
    }
    return true;
}
