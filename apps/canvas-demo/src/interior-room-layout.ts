import { canvasFetch } from "./hosted";
import type { InteriorRoomFurniturePlan, InteriorWorkflowRoom } from "./interior-workflow-persistence";
import { isRoomCameraValid, isRoomLocationValid, roomLocationBounds, type RoomCamera, type RoomLayoutEdgeSample, type RoomPoint } from "./room-location";
import { cornerCabinetAnchor, footprintCenter, footprintFront, furnitureSymbolKind, withFurnitureFront } from "./furniture-footprint";
import { fixtureKind } from "./room-fixture-kind";
import { showerPanels } from "./room-shower-traces";
import { cameraBacksOntoWindow, normalizeRoomGeometry, normalizeRoomPerspective, perspectiveFootprint, roomPerspectiveVersion, type RoomPerspective } from "./room-perspective";
import { roomCameraLens, type RoomFrame } from "./room-camera-frame";
import { adjacentSide, furnitureBox, furnitureRole, roomFurnitureGroups } from "./birdseye-furniture-groups";
import { pointInPlanPolygon, segmentIntersection } from "./floor-plan-editor/layout";
import { furnitureCategoryKey } from "./room-furniture-matching";
import { positionPercent } from "./room-furniture-inventory";

export type InteriorRoomCameraView = { name: string; prompt: string; note?: string; designerEdited?: boolean };
type RoomViewLandmarks = { front?: string; left?: string; right?: string };
export type InteriorRoomLayoutAnalysis = {
    floorPlanId: string;
    appearanceRequirements?: string;
    cadRevision?: string;
    roomName: string;
    roomType: string;
    points: RoomPoint[];
    camera?: RoomCamera;
    space?: string;
    structureEdges?: RoomPerspective["boundaries"];
    openingEdits?: import("./room-openings").OpeningEdit[];
    landmarks?: RoomViewLandmarks;
    perspective?: RoomPerspective | null;
    perspectiveVersion?: number;
    views?: InteriorRoomCameraView[];
};
export type InteriorRoomLayoutResult = { furniturePlan: InteriorRoomFurniturePlan[]; camera: RoomCamera; space: string; structureEdges?: RoomPerspective["boundaries"]; landmarks: RoomViewLandmarks; perspective?: RoomPerspective | null; perspectiveVersion?: number };
export type InteriorRoomLayoutRequest = { imageDataUrl: string; imageAspect?: number; edgeSamples?: RoomLayoutEdgeSample[]; roomName: string; roomType: string; designDirection?: string; points: RoomPoint[]; camera?: RoomCamera; furniturePlan?: InteriorRoomFurniturePlan[]; preserveFurniturePlan?: boolean; includePerspective?: boolean; cadCrop?: boolean; imageScope?: "room-crop" | "full-plan"; furnitureFocus?: string };

export function isRoomCameraAxisAligned({ start, end }: RoomCamera) {
    return start.x === end.x || start.y === end.y;
}

export function sameRoomGeometry(room: InteriorWorkflowRoom, floorPlanId: string) {
    const analysis = room.layoutAnalysis;
    return Boolean(analysis && analysis.floorPlanId === floorPlanId && analysis.roomName === room.name && analysis.roomType === room.type
        && JSON.stringify(analysis.points) === JSON.stringify(room.location?.points));
}

export function hasCurrentRoomLayout(room: InteriorWorkflowRoom, floorPlanId: string) {
    return sameRoomGeometry(room, floorPlanId) && isRoomCameraValid(room.layoutAnalysis?.camera);
}

export function layoutAfterCameraChange(room: InteriorWorkflowRoom, floorPlanId: string, camera?: RoomCamera) {
    const analysis = room.layoutAnalysis;
    if (!analysis || !sameRoomGeometry(room, floorPlanId)) return;
    return { ...analysis, camera, landmarks: undefined, views: analysis.views?.filter((view) => view.designerEdited) };
}

export function getRoomCamera(room: InteriorWorkflowRoom, floorPlanId: string) {
    if (!isRoomLocationValid(room.location, floorPlanId)) return;
    if (room.camera?.origin === "manual" && isRoomCameraValid(room.camera)) return room.camera;
    if (hasCurrentRoomLayout(room, floorPlanId)) return room.layoutAnalysis?.camera;
    if (isRoomCameraValid(room.camera)) return room.camera;
}

export function planDirection(dx: number, dy: number) {
    const span = Math.max(Math.abs(dx), Math.abs(dy));
    if (span === 0) return "";
    const vertical = Math.abs(dy) >= span * 0.35 ? dy < 0 ? "上" : "下" : "";
    const horizontal = Math.abs(dx) >= span * 0.35 ? dx < 0 ? "左" : "右" : "";
    return vertical + horizontal;
}

export function roomCameraDirection({ start, end }: RoomCamera, image: RoomFrame) {
    return { dx: (end.x - start.x) * image.width, dy: (end.y - start.y) * image.height };
}

export function roomCameraPrompt(camera: RoomCamera, image: RoomFrame, options: { planNumber?: number; station?: RoomPoint; landmarks?: RoomViewLandmarks } = {}) {
    const { planNumber, station, landmarks } = options;
    const { dx, dy } = roomCameraDirection(camera, image);
    const front = planDirection(dx, dy);
    const left = planDirection(dy, -dx);
    const right = planDirection(-dy, dx);
    return [
        planNumber ? `相机固定在第${planNumber}张图的红点，沿箭头朝图纸${front}方水平取景。`
            : `相机朝图纸${front}方水平取景。${station ? `站位约在选区左起 ${Math.round(station.x * 100)}%、上起 ${Math.round(station.y * 100)}%。` : ""}`,
        `画面中心沿箭头中轴。画面左侧对应图纸${left}方，画面右侧对应图纸${right}方。`,
        landmarks?.front && `画面正前方是${landmarks.front}。`,
        landmarks?.left && `画面左侧是${landmarks.left}。`,
        landmarks?.right && `画面右侧是${landmarks.right}。`,
        "保持眼平高度和原取景中轴，相机光轴与地面平行。家具可以被遮挡或出画。禁止俯拍、低头看地面、转向家具正面或移到房间中央重新构图。",
    ].filter(Boolean).join("\n");
}

export function recognizedRoomSpaceForGeneration(space: string | undefined) {
    const lines = space?.split("\n").map((line) => line.trim()).filter(Boolean) ?? [];
    const openSides = lines.map((line) => /^图纸([上下左右])侧，沿边为开放口。?$/.exec(line)?.[1]);
    if (openSides.every(Boolean) && new Set(openSides).size === 4) {
        return "房间圈选边缘的结构未确认。沿拍摄方向按原户型可见的墙、窗和真实开口还原。";
    }
    const wallSides = lines.map((line) => /^图纸([上下左右])侧，沿边为墙体。?$/.exec(line)?.[1]);
    if (wallSides.every(Boolean) && new Set(wallSides).size === 4) {
        return "房间圈选边缘的结构未确认。";
    }
    return space;
}

export function cameraSpaceText(room: InteriorWorkflowRoom, camera: RoomCamera | undefined, image: RoomFrame, frame: RoomFrame) {
    const analysis = room.layoutAnalysis;
    const edges = analysis?.structureEdges;
    if (!edges) {
        // Older layouts have side descriptions but no segments to match to a W/D label or neighbor.
        return recognizedRoomSpaceForGeneration(analysis?.space)?.split("\n").filter((line) => /^图纸[上下左右]{1,2}侧，/.test(line)
            && /(?:段|沿边)为(?:门洞|窗|落地窗|落地玻璃|墙体|开放口)/.test(line))
            .map((line) => line.replace(/落地玻璃窗?/g, "落地窗").replace(/（约从[^）]+）/g, "")).join("\n");
    }
    if (!camera || !edges.length || !room.location) return "";
    const { dx, dy } = roomCameraDirection(camera, image);
    const reach = 2 * Math.hypot(image.width, image.height) / Math.hypot(dx, dy);
    const slope = Math.tan(roomCameraLens(frame).halfAngle);
    const outline = room.location.points;
    const bounds = roomLocationBounds(room.location);
    const tolerance = 0.12 * Math.min((bounds.right - bounds.left) * image.width, (bounds.bottom - bounds.top) * image.height);
    const distanceToHit = (end: RoomPoint, from: RoomPoint, to: RoomPoint) => {
        const hit = segmentIntersection(camera.start, end, from, to);
        if (!hit) return Infinity;
        const distance = Math.hypot((hit.x - camera.start.x) * image.width, (hit.y - camera.start.y) * image.height);
        return distance > 1 ? distance : Infinity;
    };
    const seen = new Map<RoomPerspective["boundaries"][number], number>();
    const forwardEdges = edges.filter((edge) => !cameraBacksOntoWindow(edge, room.location!, camera, image));
    for (let sample = -8; sample <= 8; sample++) {
        const offset = sample / 8;
        const end = { x: camera.start.x + (dx - dy * slope * offset) * reach / image.width,
            y: camera.start.y + (dy + dx * slope * offset) * reach / image.height };
        const firstExit = Math.min(...outline.map((from, i) => distanceToHit(end, from, outline[(i + 1) % outline.length])));
        const closest = forwardEdges.map((edge) => ({ edge, distance: distanceToHit(end, edge.from, edge.to) }))
            .filter(({ distance }) => Number.isFinite(distance) && distance <= firstExit + tolerance)
            .sort((a, b) => a.distance - b.distance)[0];
        if (closest && Math.abs(offset) < Math.abs(seen.get(closest.edge) ?? Infinity)) seen.set(closest.edge, offset);
    }
    const labels = { wall: "墙段", door: "门洞", open: "与邻区相通的开口", window: "窗", glazing: "落地窗" };
    return [...new Set(Array.from(seen, ([edge, offset]) =>
        (offset < -0.24 ? "画面左侧" : offset > 0.24 ? "画面右侧" : "正前方") + "可见" + labels[edge.kind]))].join("。");
}

type SofaLabels = { category: string; appearance?: string };

function sofaSeatLabels(item: SofaLabels) {
    const category = /^([一二两双三四五六七八1-8])(?:人(?:位)?|座|位)\s*(.*沙发)$/.exec(item.category);
    const appearance = /^([一二两双三四五六七八1-8])(?:人(?:位)?|座|位)\s*(?=(?:直排|L\s*形|组合)?沙发)/.exec(item.appearance ?? "");
    const number = (label: string) => "两双二".includes(label) ? 2 : "一二三四五六七八".includes(label) ? "一二三四五六七八".indexOf(label) + 1 : Number(label);
    const claimed = category ? number(category[1]) : undefined;
    const observed = appearance ? number(appearance[1]) : undefined;
    return { category, appearance, claimed, observed };
}

export function reconcileRecognizedSofa<T extends SofaLabels>(item: T): T {
    const { category, appearance, claimed, observed } = sofaSeatLabels(item);
    if (!category || !appearance || !item.appearance || claimed === observed) return item;
    return { ...item, category: category[2], appearance: item.appearance.slice(appearance[0].length) };
}

// The recognition service validates the seat centers before adding a seat count
// to the shape label. Styling suggestions and the inventory quantity are separate.
export function straightSofaSeatCount(item: SofaLabels) {
    const category = item.category.normalize("NFKC").trim().replace(/^直排\s*/, "");
    const appearance = item.appearance?.normalize("NFKC").trim();
    const labels = category + " " + (appearance ?? "");
    if (/[LU]\s*[型形]|转角|组合|弧形|贵妃|异形|不规则|单人|单座|疑似|可能|待定|待核|\?|sectional/i.test(labels)) return;
    const { claimed, observed } = sofaSeatLabels({ category, appearance });
    if (claimed !== undefined && observed !== undefined && claimed !== observed) return;
    // Extra or unsupported counts such as “三人/四人沙发” cannot resolve to one layout.
    const mentions = labels.match(/[一二两双三四五六七八九十0-9]+\s*(?:人|座|位)/g);
    if (mentions?.length !== Number(claimed !== undefined) + Number(observed !== undefined)) return;
    const count = claimed ?? observed;
    return count && count >= 2 ? count : undefined;
}

// A compact symbol drawn on a larger surface can be a tabletop detail. Treat the
// automatic media labels as conditional for this pair, without changing the inventory.
export function eyeLevelFurniture(items: InteriorRoomFurniturePlan[], room: InteriorWorkflowRoom, image: RoomFrame) {
    if (!room.location || room.furniturePlanSource === "manual" && !room.furnitureOmissions) return items;
    const bounds = roomLocationBounds(room.location);
    const uncertain = new Set<InteriorRoomFurniturePlan>();
    const automatic = items.filter((item) => !item.edited && !item.reference && (!item.designDescription || item.designDescriptionSource === "ai"));
    const consoles = items.filter((item) => furnitureCategoryKey(item.category) === "tv-cabinet");
    for (const item of automatic) {
        if (item.count !== 1 || furnitureCategoryKey(item.category) !== "tv" || /屏幕标注|电视标注|薄屏轮廓/.test(item.appearance ?? "")) continue;
        const box = furnitureBox(item, bounds, image);
        if (!box || !box.width || !box.height || Math.max(box.width, box.height) > Math.min(box.width, box.height) * 1.8) continue;
        const matches = consoles.filter((cabinet) => {
            const base = furnitureBox(cabinet, bounds, image);
            return base && box.width * box.height < base.width * base.height * 0.45
                && Math.abs(box.x - base.x) <= base.width / 2 && Math.abs(box.y - base.y) <= base.height / 2;
        });
        if (matches.length === 1) {
            uncertain.add(item);
            if (automatic.includes(matches[0])) uncertain.add(matches[0]);
        }
    }
    if (!uncertain.size) return items;
    const hasMedia = items.some((item) => !uncertain.has(item) && ["tv", "tv-cabinet"].includes(furnitureCategoryKey(item.category) ?? ""));
    return items.filter((item) => !uncertain.has(item) || furnitureCategoryKey(item.category) !== "tv").map((item) => {
        if (!uncertain.has(item)) {
            if (hasMedia || item.edited || item.reference) return item;
            // Old automatic layouts may also point a sofa at the discarded media label.
            const relativePosition = item.relativePosition.split("，").filter((part) => !/^面向电视(?:柜)?$/.test(part)).join("，");
            const inferred = item.orientation?.includes("按墙线或电视与茶几的位置共同推定");
            return !inferred && relativePosition === item.relativePosition ? item : { ...item, relativePosition,
                orientation: inferred ? undefined : item.orientation, symbol: inferred && item.symbol ? { ...item.symbol, backEdge: undefined } : item.symbol };
        }
        return { ...item, category: "矩形家具（用途待核）", orientation: undefined, designDescription: undefined, designDescriptionSource: undefined,
            symbol: item.symbol && { ...item.symbol, kind: "other" as const, backEdge: undefined } };
    });
}

export function roomPromptRequirements(style: string, room: InteriorWorkflowRoom) {
    const roomRequirement = (room.designPrompt ?? room.brief).trim();
    return [style.trim() && "全屋风格：" + style.trim(), roomRequirement && "房间要求：" + roomRequirement].filter(Boolean).join("\n");
}

// Old layouts can disagree about a chair's arrow and its back edge. Follow
// the designer's arrow for edits, and the observed back for automatic rows.
function alignedChair(item: InteriorRoomFurniturePlan, manual: boolean, image: RoomFrame) {
    const symbol = item.symbol;
    if (!item.orientation || symbol?.kind !== "chair" || symbol.shape !== "polygon" || symbol.backEdge === undefined) return item;
    const arrow = footprintFront(item, image), back = footprintFront({ ...item, orientation: undefined }, image);
    if (!arrow || !back || arrow === back) return item;
    return manual || item.edited ? { ...item, symbol: withFurnitureFront(symbol, arrow, image) }
        : { ...item, orientation: "图纸" + back + "方" };
}

// Keep inferred fronts on the generation copy shared by the two plan labels
// and the perspective renderer. Never resize a clipped seat or edit its source.
function inferChairFronts(items: InteriorRoomFurniturePlan[], room: InteriorWorkflowRoom, image: RoomFrame) {
    if (!room.location || room.furniturePlanSource !== "ai") return items;
    const bounds = roomLocationBounds(room.location);
    const boxes = items.map((item) => item.count === 1 && item.symbol?.shape === "polygon" && item.symbol.footprint.length === 4
        ? furnitureBox(item, bounds, image) : undefined);
    const lamps = items.flatMap(item => item.count === 1 && item.symbol && /台灯|桌灯/.test(item.category)
        ? [footprintCenter(item.symbol.footprint)] : []);
    const aligned = (points: RoomPoint[]) => points.every((p, i) => {
        const q = points[(i + 1) % points.length];
        const x = Math.abs(p.x - q.x) * image.width, y = Math.abs(p.y - q.y) * image.height;
        return Math.min(x, y) < Math.max(x, y) * 0.05;
    });
    const seats = items.map((item, index) => {
        const box = boxes[index];
        if (!box || item.edited || item.reference || item.symbol?.kind !== "chair" || /凳|休闲|单人沙发/.test(item.category)) return;
        const front = footprintFront(item, image);
        if (item.orientation?.trim() && (!front || item.symbol.backEdge === undefined)) return;
        const near = items.flatMap((other, i) => {
            const table = boxes[i];
            if (!table || other.symbol?.kind !== "table" || furnitureRole(other) !== "table") return [];
            const info = adjacentSide(table, box);
            return info ? [{ i, table, desk: other, footprint: other.symbol.footprint, ...info }] : [];
        });
        if (near.length !== 1) return;
        const { i, table, desk, footprint, gap, side } = near[0];
        const horizontal = side === "左" || side === "右";
        const axis = horizontal ? "y" : "x";
        const extent = horizontal ? "height" : "width";
        const along = box[axis], size = box[extent], offset = Math.abs(along - table[axis]);
        if (offset > table[extent] / 2) return;
        const parallel = !front || (horizontal ? /^[上下]$/.test(front) : /^[左右]$/.test(front));
        // A partially tucked desk chair can be traced as a narrow strip.
        // Only correct a short-edge back when the whole seat is alongside
        // the long edge of a writing desk with an observed lamp on it.
        const across = horizontal ? "width" : "height";
        const clipped = parallel && box[across] < size * 0.6 && gap <= size * 0.5
            && lamps.some(p => pointInPlanPolygon(p, footprint, 0.00001));
        // A regular single desk chair can have its back on the wrong side.
        // Require a centered seat close to the long edge of a one-place desk.
        const reversed = front === side && box[across] >= size * 0.6 && box[across] <= size * 1.4
            && gap <= box[across] * 0.35 && offset <= size * 0.3 && table[extent] <= size * 2.6;
        const deskChair = Boolean(front) && (clipped || reversed) && /^(?:椅子|办公椅|书桌椅|书椅)$/.test(item.category)
            && /书桌|办公桌|写字台/.test(desk.category) && !/双人|多人|长桌|会议/.test(desk.category)
            && !desk.edited && aligned(item.symbol.footprint) && aligned(footprint)
            && table[extent] > table[across] * 1.3 && offset + size / 2 <= table[extent] / 2
            && !items.some((other, j) => {
                if (j === index || furnitureRole(other) !== "seat") return false;
                const neighbor = furnitureBox(other, bounds, image);
                return !neighbor || Boolean(adjacentSide(table, neighbor));
            });
        const row = parallel && gap <= (front ? size : Math.max(box.width, box.height)) * 0.4;
        if (row || deskChair) return { i, side, along, size, gap, front, row, deskChair };
    });
    return items.map((item, index) => {
        const seat = seats[index];
        if (!seat || !item.symbol) return item;
        const row = seat.row && seats.some((other) => other?.row && other.i === seat.i && other.side === seat.side
            && other.front === seat.front && Math.abs(other.along - seat.along) > 0.8 * Math.max(seat.size, other.size)
            && Math.abs(other.gap - seat.gap) < Math.min(seat.size, other.size) * 0.25);
        if (!row && !seat.deskChair) return item;
        const direction = { 左: "右", 右: "左", 上: "下", 下: "上" }[seat.side];
        const reason = row ? "同侧椅列" : "书桌与椅子占地";
        return { ...item, orientation: "图纸" + direction + "方（按" + reason + "推定）", symbol: withFurnitureFront(item.symbol, direction, image) };
    });
}

export function generationRoomFurniture(room: InteriorWorkflowRoom, image: RoomFrame, imageLayout: boolean, requirements?: string) {
    const currentStyle = room.layoutAnalysis?.appearanceRequirements === requirements;
    const items = room.furniturePlan?.map((entry) => {
        const aligned = imageLayout ? alignedChair(entry, room.furniturePlanSource !== "ai", image) : entry;
        const item = room.furniturePlanSource === "ai" ? reconcileRecognizedSofa(aligned) : aligned;
        if (item.designDescriptionSource !== "ai" || (currentStyle && !item.reference)) return item;
        return { ...item, designDescription: undefined, designDescriptionSource: undefined };
    });
    return imageLayout && items ? inferChairFronts(eyeLevelFurniture(items, room, image), room, image) : items;
}

export function eyeLevelInventoryText(items: InteriorRoomFurniturePlan[]) {
    return items.map((item, index) => {
        const center = positionPercent(item.relativePosition);
        const description = item.relativePosition.replace(/(?:中心约在选区)?左起\s*\d+%[、，, ]*上起\s*\d+%/g, "");
        const side = center && (center.y < 33 ? "上" : center.y > 67 ? "下" : "") + (center.x < 33 ? "左" : center.x > 67 ? "右" : "");
        const position = description.replace(/[，,\s]+$/u, "") || (center ? side ? "图纸" + side + "侧" : "房间中部" : "");
        const detail = [item.appearance, position].flatMap((value) => value?.split(/[，,]/u) ?? [])
            .filter((text) => text && !/约占选区|正面待确认|中心约在选区|^上起\s*\d+%/.test(text));
        return [`${index + 1}. ${item.category}`, item.count !== null && `数量 ${item.count}`, ...detail, item.orientation].filter(Boolean).join("，");
    }).join("\n");
}

function furnitureCameraPositions(furniture: InteriorRoomFurniturePlan[] | undefined,
    camera: RoomCamera, image: RoomFrame, frame: RoomFrame, bounds: { left: number; top: number; right: number; bottom: number }) {
    const { dx, dy } = roomCameraDirection(camera, image);
    const { halfAngle } = roomCameraLens(frame);
    const maxSlope = Math.tan(halfAngle);
    const roomCorners = [
        { x: bounds.left, y: bounds.top }, { x: bounds.right, y: bounds.top },
        { x: bounds.right, y: bounds.bottom }, { x: bounds.left, y: bounds.bottom },
    ];
    const roomDepth = Math.max(Number.EPSILON, ...roomCorners.map((point) => {
        const x = (point.x - camera.start.x) * image.width;
        const y = (point.y - camera.start.y) * image.height;
        return Math.max(0, x * dx + y * dy);
    }));
    const rows = (furniture ?? []).filter((item) => item.category.trim());
    const positions = new Map<InteriorRoomFurniturePlan, string>();
    for (const item of rows) {
        const { category, count, appearance } = item;
        if (count !== 1) continue;
        const box = furnitureBox(item, bounds, image);
        if (!box) continue;
        const x = box.x - camera.start.x * image.width;
        const y = box.y - camera.start.y * image.height;
        const forward = x * dx + y * dy;
        const lateral = y * dx - x * dy;
        const screenX = forward > 0 ? 0.5 + lateral / (2 * forward * maxSlope) : undefined;
        const position = screenX === undefined ? "在机位侧方或后方"
            : screenX < 0 ? "在左画边以外" : screenX > 1 ? "在右画边以外"
                : screenX < 0.38 ? "在画面左侧" : screenX > 0.62 ? "在画面右侧" : "靠近拍摄中轴";
        const depth = forward <= 0 ? "" : forward / roomDepth < 0.38 ? "近景"
            : forward / roomDepth > 0.72 ? "远景" : "中景";
        const sofaEndView = screenX !== undefined && /沙发/.test(category) && (appearance?.includes("沿图纸横向摆放") && Math.abs(x) > Math.abs(y) * 1.5
            || appearance?.includes("沿图纸纵向摆放") && Math.abs(y) > Math.abs(x) * 1.5);
        positions.set(item, ["中心" + position, depth, sofaEndView && "若入画，保留从沙发一端看过去的侧向透视"].filter(Boolean).join("，"));
    }
    return positions;
}

export function roomFurnitureInCameraText(...args: Parameters<typeof furnitureCameraPositions>) {
    return Array.from(furnitureCameraPositions(...args), ([item, position]) => item.category + position).join("；");
}

export function roomFurnitureCameraLayoutText(items: InteriorRoomFurniturePlan[] | undefined, room: InteriorWorkflowRoom,
    image: RoomFrame, frame: RoomFrame, camera?: RoomCamera) {
    if (!camera || !room.location) return "";
    const positions = furnitureCameraPositions(items, camera, image, frame, roomLocationBounds(room.location));
    return (items ?? []).flatMap((item, index) => {
        const position = positions.get(item);
        return position ? [`${item.category} × 1，${position}。`] : item.count === 1 ? [] : [`${item.category}${item.count === null ? "" : " × " + item.count}，依房间参考中的家具关系安排。`];
    }).join("\n");
}

export function eyeLevelLayoutText(items: InteriorRoomFurniturePlan[], room: InteriorWorkflowRoom, image: RoomFrame, frame: RoomFrame, camera?: RoomCamera) {
    if (!camera || !room.location) return eyeLevelInventoryText(items);
    const bounds = roomLocationBounds(room.location);
    const positions = furnitureCameraPositions(items, camera, image, frame, bounds);
    const legacyManual = room.furniturePlanSource === "manual" && !room.furnitureOmissions;
    const detail = (item: InteriorRoomFurniturePlan) => {
        return [item.appearance, item.relativePosition, item.orientation].flatMap((value) => value?.split(/[，,]/u) ?? [])
            .filter((part) => part && !/约占选区|正面待确认/.test(part)
                && !(positions.has(item) && /左起\s*\d+%|上起\s*\d+%/.test(part))
                && !(positions.has(item) && /^(房间靠图纸.+侧|房间中部)$/.test(part)))
            .map((part) => part.replace(/与清单第 [\d、]+ 项台面投影相叠/g, "与另一台面投影相叠")
                .replace(/^贴近图纸([上下左右]+)侧墙线$/, "靠图纸$1侧")).join("，");
    };
    const groups = roomFurnitureGroups(items, bounds, image, /就餐|餐厅|餐区|餐厨/.test(room.name), legacyManual, camera,
        (item) => positions.get(item) ?? "", detail);
    const remaining = items.filter((item) => !groups.covered.has(item)).map((item) => [
        item.category + (item.count === null ? "" : " × " + item.count), positions.get(item), detail(item),
    ].filter(Boolean).join("，"));
    return [...groups.descriptions, ...remaining].join("。\n");
}

export function normalizeRoomFurniturePlan(value: unknown): InteriorRoomFurniturePlan[] {
    if (!Array.isArray(value)) throw new Error("AI 未返回房间家具清单，请重试识别。");
    return value.map((entry) => {
        if (!entry || typeof entry !== "object") throw new Error("AI 返回的房间家具格式不完整，请重试识别。");
        const item = entry as Record<string, unknown>;
        if (typeof item.category !== "string" || !item.category.trim() || typeof item.relativePosition !== "string" || !item.relativePosition.trim()
            || !(item.count === null || (typeof item.count === "number" && Number.isInteger(item.count) && item.count > 0))) {
            throw new Error("AI 返回的家具品类、数量或相对位置无效，请重试识别。");
        }
        const symbol = item.symbol ? normalizeRoomGeometry({ boundaries: [], furniture: [item.symbol] })?.furniture[0] : undefined;
        return { category: item.category.trim(), count: item.count as number | null, relativePosition: item.relativePosition.trim(),
            ...(symbol ? { symbol } : {}),
            ...(typeof item.orientation === "string" && item.orientation.trim() ? { orientation: item.orientation.trim() } : {}),
            ...(typeof item.appearance === "string" && item.appearance.trim() ? { appearance: item.appearance.trim() } : {}),
            ...(typeof item.designDescription === "string" && item.designDescription.trim() ? { designDescription: item.designDescription.trim().slice(0, 140) } : {}),
            ...(item.designDescriptionSource === "ai" || item.designDescriptionSource === "manual" ? { designDescriptionSource: item.designDescriptionSource } : {}) };
    });
}

export function roomFurniturePlanValidationError(items: InteriorRoomFurniturePlan[] | undefined) {
    if (!items) return "房间家具布局尚未完成识别。";
    if (items.some((item) => !item.category.trim() || !item.relativePosition.trim())) return "请补全每件家具的类别和位置，再开始生图。";
    if (items.some((item) => item.count !== null && (!Number.isInteger(item.count) || item.count < 1))) return "家具数量必须为正整数，或留空表示数量待辨认。";
    return undefined;
}

export function normalizeRoomLayout(value: unknown): InteriorRoomLayoutResult {
    if (!value || typeof value !== "object") throw new Error("AI 返回的房间布局格式不完整，请重试。");
    const result = value as Record<string, unknown>;
    const furniturePlan = normalizeRoomFurniturePlan(result.furniturePlan);
    if (!isRoomCameraValid(result.camera)) throw new Error("AI 未返回有效的拍摄方向，请重试或在户型图上画箭头。");
    const { start, end, origin } = result.camera;
    const tip = { x: end.x, y: end.y };
    const needsAlignment = origin === "ai" && !isRoomCameraAxisAligned(result.camera);
    if (needsAlignment) {
        if (Math.abs(end.x - start.x) >= Math.abs(end.y - start.y)) tip.y = start.y;
        else tip.x = start.x;
    }
    const landmarks: RoomViewLandmarks = {};
    if (!needsAlignment && result.landmarks && typeof result.landmarks === "object") {
        const values = result.landmarks as Record<string, unknown>;
        for (const key of ["front", "left", "right"] as const) {
            const value = values[key];
            if (typeof value === "string" && value.trim()) landmarks[key] = value.trim();
        }
    }
    return {
        furniturePlan, camera: { start: { x: start.x, y: start.y }, end: tip, origin },
        space: typeof result.space === "string" ? result.space.trim() : "", landmarks,
        ...(Array.isArray(result.structureEdges) ? { structureEdges: normalizeRoomGeometry({ boundaries: result.structureEdges, furniture: [] })!.boundaries } : {}),
        ...(result.perspectiveVersion === roomPerspectiveVersion ? {
            perspective: normalizeRoomPerspective(result.perspective), perspectiveVersion: roomPerspectiveVersion,
        } : {}),
    };
}

export function roomFurnitureMarks(items: InteriorRoomFurniturePlan[] | undefined, location: NonNullable<InteriorWorkflowRoom["location"]>, image: RoomFrame) {
    const bounds = roomLocationBounds(location);
    return (items ?? []).flatMap((item, index) => {
        if (item.count !== 1 || !item.category.trim() || /待核|待确认|待辨认/.test(item.category)) return [];
        const box = furnitureBox(item, bounds, image);
        if (!box) return [];
        const shape = item.symbol;
        const bevel = shape?.footprint.length === 8 && fixtureKind(item.category) === "screen"
            ? showerPanels(shape.footprint, image)?.[1] : undefined;
        const anchor = bevel ? footprintCenter(bevel) : shape && shape.footprint.length > 4 && cornerCabinetAnchor(shape.footprint, location.points,
            shape.kind === "other" ? furnitureSymbolKind(item.category) : shape.kind);
        const point = anchor || { x: box.x / image.width, y: box.y / image.height };
        if (!pointInPlanPolygon(point, location.points, 0.0001)) return [];
        const outline = shape && (shape.shape !== "ellipse" || shape.footprint.length === 4) ? perspectiveFootprint(shape) : undefined;
        const front = shape && footprintFront(item, image);
        return [{ index, id: "F" + String(index + 1).padStart(2, "0"), name: item.category, point,
            ...(outline ? { outline, ...(front ? { front } : {}) } : {}) }];
    });
}

// A side table can be almost entirely hidden by a sofa. Retain only the
// verified contour word, never the crop percentages from the layout report.
function tableTopShape(item: InteriorRoomFurniturePlan, style?: string) {
    const symbol = item.symbol;
    if (item.edited || item.reference || !symbol || symbol.footprint.length !== 4
        || !["table", "coffee-table", "side-table"].includes(symbol.kind)
        || /柜|圆|方形|方桌|方几|矩形|异形|不规则|三角|弧形|多边形/.test(item.category + (style ?? ""))) return "";
    const shape = item.appearance?.split(/[，,]/, 1)[0];
    if (symbol.shape === "ellipse") return shape === "近圆形" || shape === "椭圆形" ? shape + "桌面。" : "";
    return shape === "近方形" || shape === "长方形" ? shape + "桌面，四边平直。" : "";
}

export function roomFurnitureStyleText(items: InteriorRoomFurniturePlan[] | undefined, marks: ReturnType<typeof roomFurnitureMarks> = [], planNumber?: number,
    styles?: { planMark?: string; category: string; designDescription?: string; designDescriptionSource?: "ai" | "manual"; reference?: unknown }[],
    includeUnmarkedPositions = true, guide?: "complete" | "partial", clipped?: ReadonlySet<string>) {
    const ids = new Map(marks.map((mark) => [mark.index, mark.id]));
    const lines = (items ?? []).flatMap((item, index) => {
        const id = ids.get(index);
        const match = id ? styles?.find((entry) => entry.planMark === id && entry.category === item.category) : undefined;
        const manual = item.designDescriptionSource !== "ai" && item.designDescription?.trim();
        const value = manual || (match?.reference ? undefined : match?.designDescription?.trim() || item.designDescription?.trim());
        const suggested = !manual && (match?.designDescription?.trim() ? match : item).designDescriptionSource === "ai";
        if (id && clipped?.has(id) && !manual && !match?.reference && (!value || suggested)) return [];
        const description = value && suggested ? "款式建议为" + value.replace(/^(?:款式|设计)?建议(?:采用|使用|为)?[：: ]*/, "") : value;
        if (marks.length) {
            if (id) {
                const shape = guide && !match?.reference && (!value || suggested)
                    ? tableTopShape(item, value) : "";
                const detail = shape + (description || "") || (match?.reference ? "按对应商品图。" : "按图中标注。");
                return [`${id} ${item.category}：${detail}`];
            }
            return [`未标号：${item.category}${item.count === null ? "" : " × " + item.count}${description ? "，" + description : ""}。`];
        }
        if (!description) return [];
        const position = includeUnmarkedPositions && items?.some((other, i) => i !== index && other.category === item.category)
            ? "（清单第" + (index + 1) + "项）" : "";
        const label = [id, item.category, position].filter(Boolean).join(" ");
        return [label + "：" + description];
    });
    const legend = [marks.some((mark) => mark.outline?.length) && "青色轮廓表示占地", marks.some((mark) => mark.front) && "青色小箭头表示正面"].filter(Boolean).join("，");
    const visibility = guide === "complete" ? "仅渲染眼平底稿可见部分，不补全画外物品。"
        : "已绘制的家具保留底稿中的位置和遮挡。底稿未绘制的条目按户型标注和固定机位判断是否入画，只呈现可见部分。";
    const guideText = guide && marks.length ? `按第${planNumber}张标注核对下列家具。${legend ? legend + "。" : ""}${visibility}指定款式优先。` : "";
    return [guideText || (marks.length ? `以${planNumber ? `第${planNumber}张` : ""}标注户型为家具布置依据。按 F 编号、引线落点与占地摆放清单中的家具，仅呈现固定机位可见部分。优先采用指定款式、绑定商品图和已采用鸟瞰中的外观，未指定处采用同号 AI 草案。成图去除引线和编号。` : ""),
        ...lines].filter(Boolean).join("\n");
}

export function roomFurniturePlanText(furniturePlan: InteriorRoomFurniturePlan[] | undefined) {
    return (furniturePlan ?? []).filter((item) => item.category.trim()).map((item) => [
        item.category,
        item.count === null ? "" : `数量 ${item.count}`,
        item.appearance,
        item.relativePosition,
        item.orientation && `朝向 ${item.orientation}`,
    ].filter(Boolean).join("，")).map((line, index) => `${index + 1}. ${line}`).join("\n");
}

export function roomFurnitureTypesText(furniturePlan: InteriorRoomFurniturePlan[] | undefined) {
    return (furniturePlan ?? []).filter((item) => item.category.trim()).map((item) =>
        item.category + (item.count === null ? "" : ` × ${item.count}`)).join("\n");
}

export function roomDesignPromptDraft(room: InteriorWorkflowRoom) {
    const layout = roomFurniturePlanText(room.furniturePlan);
    return [
        room.layoutAnalysis?.space && `空间结构：${room.layoutAnalysis.space}`,
        layout ? `家具布局：\n${layout}` : "",
        room.furniturePlanSource === "manual" && room.furniturePlan?.length === 0 ? "家具按设计要求布置，图纸上的家具符号仅供参考。" : "",
        room.brief.trim(),
    ].filter(Boolean).join("\n\n");
}

export class InteriorRoomLayoutTimeout extends Error {}

export async function analyzeInteriorRoomLayout(input: InteriorRoomLayoutRequest, signal: AbortSignal) {
    const response = await canvasFetch("/api/ai/analyze-room-layout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal });
    if (response.status === 404) throw new Error("房间家具与机位分析接口未加载，请重启画布模块的 Demo 服务后重试；本次未开始生图。");
    const requestId = response.headers.get("X-Request-Id");
    const requestNote = requestId ? `（请求编号 ${requestId}）` : "";
    const result = await response.json().catch(() => undefined) as (InteriorRoomLayoutResult & { error?: string }) | undefined;
    signal.throwIfAborted();
    if (response.status === 504) throw new InteriorRoomLayoutTimeout((result?.error || "房间布局分析超时。") + requestNote);
    if (!response.ok || !result) throw new Error((result?.error || "房间家具与机位分析失败，请重试。") + requestNote);
    return normalizeRoomLayout(result);
}
