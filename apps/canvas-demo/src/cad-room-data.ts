import type { CadReferenceMark, readCadRoomLinework } from "./cad-room-linework";
import { cadRoomLinkSources, cadRoomRoles, type CadRoomLink } from "./cad-room-links";
import { furniturePresets, planDistance, planInterpolate, planPositionMm, planViewPosition, type FloorPlanLayout } from "./floor-plan-editor/layout";
import { planDirection } from "./interior-room-layout";
import { roomLocationBounds, type RoomCamera, type RoomLocation, type RoomPoint } from "./room-location";

type CadLocation = { point: RoomPoint; end?: RoomPoint };
type CadDataKind = "wall" | "door" | "window" | "open" | "furniture";
export type CadRoomDataRow = CadLocation & {
    id: string;
    kind: CadDataKind;
    name: string;
    size: string;
    handles: string[];
    source: "linked" | "block" | "vision" | "divider" | "candidate" | "unresolved";
    direction?: string;
    shape?: string;
    canAssociate?: true;
};
export type CadRoomData = {
    source: "closed" | "derived" | "vision" | "manual";
    size: string;
    area?: number;
    scale: number;
    unit: string;
    rows: CadRoomDataRow[];
};

type Linework = Awaited<ReturnType<typeof readCadRoomLinework>>;
export const cadDataSourceLabels = {
    linked: "已关联 · CAD 实测", block: "图块库 · CAD 实测", vision: "AI 判读 · CAD 实测",
    divider: "已标记分界", candidate: "图元候选", unresolved: "已关联 · 未能量测",
};

const kinds = {
    wall: { prefix: "W", color: "#273a54", name: "墙段" },
    door: { prefix: "D", color: "#0e7490", name: "门洞" },
    window: { prefix: "N", color: "#6d28d9", name: "窗洞" },
    open: { prefix: "O", color: "#047857", name: "开放分界" },
    furniture: { prefix: "F", color: "#92400e", name: "家具" },
};

export function cadRoomData(layout: FloorPlanLayout | undefined, links: CadRoomLink[], location: RoomLocation,
    image: { width: number; height: number }, scale: number, unit: string, linework?: Linework): CadRoomData {
    const bounds = roomLocationBounds(location);
    const points = location.points.map(({ x, y }) => ({ x: x * image.width, y: y * image.height }));
    const area = points.reduce((sum, { x, y }, index) => {
        const next = points[(index + 1) % points.length];
        return sum + x * next.y - y * next.x;
    }, 0);
    const boundarySource = links.some(({ role }) => role === "boundary") ? "closed"
        : location.origin === "cad" ? location.approximate ? "derived" : "closed" : location.origin === "ai" ? "vision" : "manual";
    const measure = (value: number) => Math.round(value) + " " + unit;
    const spanning = (width: number, height: number) => `${Math.round(width)} × ${measure(height)}`;
    const rows: CadRoomDataRow[] = [];
    const walls = new Map((layout?.entities ?? []).flatMap((entity) => entity.kind === "wall" ? [[entity.id, entity] as const] : []));
    const openingHosts = new Set((layout?.entities ?? []).flatMap((entity) =>
        "wallId" in entity && walls.get(entity.wallId)?.id.startsWith("cad-gap-") ? [entity.wallId] : []));
    const furnitureLinks = new Map(links.flatMap((link) =>
        link.role === "furniture" ? [[link.handle.toUpperCase(), link] as const] : []));
    const numbered: Partial<Record<CadDataKind, number>> = {};
    const add = (row: Omit<CadRoomDataRow, "id">) => {
        const next = (numbered[row.kind] ?? 0) + 1;
        numbered[row.kind] = next;
        rows.push({ ...row, id: kinds[row.kind].prefix + next });
    };
    const represented = new Set<string>();
    for (const entity of layout?.entities ?? []) {
        if (entity.kind === "dimension" || openingHosts.has(entity.id)) continue;
        const handles = [...new Set(entity.cadSources?.map(({ within, handle }) => (within?.[0]?.handle ?? handle).toUpperCase()))];
        handles.forEach((handle) => represented.add(handle));
        if (entity.kind === "furniture") {
            const link = furnitureLinks.get(handles[0]);
            const direction = entity.frontUnknown || entity.symbol === "round" ? undefined : entity.angle * Math.PI / 180;
            const circle = link?.type === "CIRCLE" && !link.members;
            const ellipse = link?.type === "ELLIPSE" && !link.members;
            add({ kind: "furniture", point: entity.center, name: entity.name, handles,
                size: circle ? "直径 " + measure(entity.widthMm) : spanning(entity.widthMm, entity.depthMm),
                source: link?.identifiedBy ?? "linked",
                ...(circle || ellipse ? { shape: circle ? "圆形" : "椭圆形" } : {}),
                ...(direction === undefined ? {} : { direction: "正面朝图纸" + planDirection(-Math.sin(direction), Math.cos(direction)) + "方" }),
            });
        } else if (entity.kind === "wall") {
            add({ kind: "wall", point: entity.start, end: entity.end, name: kinds.wall.name, handles, source: "linked",
                size: `长 ${measure(planDistance(entity.start, entity.end) * scale)}，厚 ${measure(entity.thicknessMm)}` });
        } else {
            const wall = walls.get(entity.wallId);
            if (!wall) continue;
            const length = planDistance(wall.start, wall.end) * scale;
            add({ kind: entity.kind, point: planInterpolate(wall.start, wall.end, entity.offsetMm / length),
                end: planInterpolate(wall.start, wall.end, (entity.offsetMm + entity.widthMm) / length),
                name: kinds[entity.kind].name, size: "宽 " + measure(entity.widthMm), handles, source: "linked" });
        }
    }
    for (const [index, { start, end }] of (linework?.dividers ?? []).entries()) {
        rows.push({ id: "O" + ((numbered.open ?? 0) + index + 1), kind: "open", point: start, end, name: kinds.open.name,
            size: "宽 " + measure(planDistance(start, end) * scale), handles: [], source: "divider" });
    }
    const associated = new Set(links.flatMap(cadRoomLinkSources).map(({ handle }) => handle.toUpperCase()));
    for (const link of links) {
        if (link.role === "boundary") continue;
        const handles = cadRoomLinkSources(link).map(({ handle }) => handle.toUpperCase());
        if (handles.every((handle) => represented.has(handle))) continue;
        rows.push({ id: "U-" + link.role + "-" + handles[0], kind: link.role, name: link.role === "furniture" ? link.name ?? furniturePresets[link.symbol].label : cadRoomRoles[link.role],
            size: "", handles, source: "unresolved", point: { x: 0, y: 0 } });
    }
    const structureHandles = new Set<string>();
    for (const kind of ["wall", "door", "window"] as const) {
        for (const [handle, { start, end, length }] of linework?.structure[kind] ?? []) {
            if (associated.has(handle) || structureHandles.has(handle)) continue;
            structureHandles.add(handle);
            rows.push({ id: `S-${handle}`, kind, name: cadRoomRoles[kind] + "层线条", point: start, end, size: "可见线长 " + measure(length),
                handles: [handle], source: "candidate" });
        }
    }
    let candidateIndex = 0;
    for (const { category, rootHandle, center, width, depth, diameterMm, canAssociate } of linework?.furniture ?? []) {
        const handle = rootHandle.toUpperCase();
        if (associated.has(handle) || structureHandles.has(handle)) continue;
        rows.push({ id: `C${++candidateIndex}`, kind: "furniture", name: category, point: center, size: diameterMm === undefined ? spanning(width, depth) : "直径 " + measure(diameterMm),
            handles: [handle], source: "candidate", ...(canAssociate ? { canAssociate: true } : {}) });
    }
    return { source: boundarySource, rows, scale, unit,
        size: spanning((bounds.right - bounds.left) * image.width * scale, (bounds.bottom - bounds.top) * image.height * scale),
        ...(unit === "mm" ? { area: Math.abs(area) / 2 * scale ** 2 / 1_000_000 } : {}) };
}

export function cadRoomAllowsFurnitureCandidates(data: CadRoomData) {
    return data.source !== "derived" && data.source !== "vision";
}

export function cadRoomDataMarks(data: CadRoomData): CadReferenceMark[] {
    return data.rows.flatMap(({ id, kind, point, end, source }) =>
        source === "unresolved" || source === "candidate" && (kind !== "furniture" || !cadRoomAllowsFurnitureCandidates(data)) ? []
            : [{ label: id, point, end, color: kinds[kind].color, labelOnly: kind === "wall" }]);
}

export function cadRoomDataPosition(row: CadRoomDataRow, data: CadRoomData) {
    const start = planPositionMm(row.point, data.scale);
    return row.end ? `${start} → ${planPositionMm(row.end, data.scale)} ${data.unit}` : `中心 ${start} ${data.unit}`;
}

export function cadRoomOriginPosition(location: RoomLocation, image: { width: number; height: number }, data: CadRoomData) {
    const { left, top } = roomLocationBounds(location);
    return planPositionMm({ x: left * image.width, y: top * image.height }, data.scale) + " " + data.unit;
}

export function cadRoomDataPrompt(data: CadRoomData, location: RoomLocation, image: { width: number; height: number },
    reference: "cad" | "layout" | "unmarked", camera?: RoomCamera) {
    const bounds = roomLocationBounds(location);
    const { width, height } = image;
    const describe = (row: CadRoomDataRow) => {
        const center = row.end ? planInterpolate(row.point, row.end, 0.5) : row.point;
        const left = Math.round((center.x / width - bounds.left) / (bounds.right - bounds.left) * 100 / 5) * 5;
        const top = Math.round((center.y / height - bounds.top) / (bounds.bottom - bounds.top) * 100 / 5) * 5;
        const axis = row.end ? "沿图纸" + planDirection(row.end.x - row.point.x, row.end.y - row.point.y) + "方延伸" : "";
        const numbered = reference === "cad" || (reference === "layout" && row.kind === "furniture");
        return "- " + [`${numbered ? row.id + " " : ""}${row.name}`, row.size, row.shape, axis,
            `中心约在房间外接范围左起 ${left}%、上起 ${top}%`, row.direction,
            camera ? planViewPosition(center, camera, width, height) : "",
        ].filter(Boolean).join("，") + "。";
    };
    const reliable = data.rows.filter(({ source }) => source !== "candidate" && source !== "unresolved");
    const structure = reliable.filter(({ kind }) => kind !== "furniture");
    const furniture = reliable.filter(({ kind }) => kind === "furniture");
    const candidates = cadRoomAllowsFurnitureCandidates(data)
        ? data.rows.filter(({ kind, source }) => kind === "furniture" && source === "candidate") : [];
    const scope = data.source === "closed" ? "CAD 闭合范围" : data.source === "derived" ? "CAD 推算选区" : "房间选区";
    return {
        space: [`${scope}横纵跨度 ${data.size}。其余墙体、门窗和开口按户型核对。`,
            reference === "cad" && structure.length ? "墙段和洞口编号对应 CAD 局部图。" : "", ...structure.map(describe)].filter(Boolean).join("\n"),
        furniture: [furniture.length ? "按平面保留以下家具，每行一件。" : "", ...furniture.map(describe),
            candidates.length && reference === "cad" ? "C 编号提供占地和形状，具体用途按户型符号辨认。保留相叠轮廓各自的位置。" : "",
            ...(reference === "cad" ? candidates.map(describe) : []),
        ].filter(Boolean).join("\n"),
    };
}
