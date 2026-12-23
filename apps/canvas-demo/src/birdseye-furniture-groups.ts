import type { InteriorRoomFurniturePlan as Item } from "./interior-workflow-persistence";
import { furnitureCategoryKey } from "./room-furniture-matching";
import { positionPercent } from "./room-furniture-inventory";
import { roomLocationBounds, type RoomCamera, type RoomLocationBounds } from "./room-location";

type Size = { width: number; height: number };
type Box = Size & { x: number; y: number };
type Role = "table" | "coffee-table" | "bed" | "seat" | "nightstand";
type Part = { item: Item; role: Role; box: Box };
type Side = "左" | "右" | "上" | "下";

export function furnitureRole(item: Item): Role | undefined {
    const key = furnitureCategoryKey(item.category);
    if (key === "bedside-table") return "nightstand";
    if (key === "coffee-table") return "coffee-table";
    if (key === "bed" || item.symbol?.kind === "bed") return "bed";
    if (/椅|凳/.test(item.category) || item.symbol?.kind === "chair") return "seat";
    if (item.symbol?.kind === "coffee-table") return "coffee-table";
    if (item.symbol?.kind === "table" || /餐桌|长桌|书桌|办公桌|桌子/.test(item.category)) return "table";
}

export function furnitureBox(item: Item, room: RoomLocationBounds, image: Size): Box | undefined {
    const points = item.symbol?.footprint;
    if (points && points.length >= 3) {
        const bounds = roomLocationBounds({ points });
        return { x: (bounds.left + bounds.right) / 2 * image.width, y: (bounds.top + bounds.bottom) / 2 * image.height,
            width: (bounds.right - bounds.left) * image.width, height: (bounds.bottom - bounds.top) * image.height };
    }
    const center = positionPercent(item.relativePosition);
    if (!center || center.x > 100 || center.y > 100) return;
    // Older inventories stored the center and extents in room-relative text.
    const width = (room.right - room.left) * image.width, height = (room.bottom - room.top) * image.height;
    const extentX = /横向约占选区宽度\s*(\d+)%/.exec(item.appearance ?? "");
    const extentY = /纵向约占选区进深\s*(\d+)%/.exec(item.appearance ?? "");
    return { x: room.left * image.width + width * center.x / 100, y: room.top * image.height + height * center.y / 100,
        width: width * Number(extentX?.[1] ?? 0) / 100, height: height * Number(extentY?.[1] ?? 0) / 100 };
}

// Use image pixels so that a long narrow room or a non-square plan cannot swap the sides.
export function adjacentSide(anchor: Box, part: Box) {
    if (anchor.width <= 0 || anchor.height <= 0) return;
    const dx = part.x - anchor.x, dy = part.y - anchor.y;
    const gapX = Math.abs(dx) - anchor.width / 2, gapY = Math.abs(dy) - anchor.height / 2;
    const reach = Math.max(part.width, part.height, Math.min(anchor.width, anchor.height) * 0.5);
    const horizontal = gapX >= -part.width * 0.25 && gapX <= reach && gapY <= part.height * 0.25;
    const vertical = gapY >= -part.height * 0.25 && gapY <= reach && gapX <= part.width * 0.25;
    if (horizontal === vertical) return;
    const side: Side = horizontal ? (dx < 0 ? "左" : "右") : (dy < 0 ? "上" : "下");
    return { side, gap: Math.max(0, horizontal ? gapX - part.width / 2 : gapY - part.height / 2) };
}

export function roomFurnitureGroups(items: Item[], room: RoomLocationBounds, image: Size, diningArea: boolean, legacyManual: boolean, camera?: RoomCamera,
    cameraPosition?: (item: Item) => string, detailFor?: (item: Item) => string) {
    const dx = camera ? (camera.end.x - camera.start.x) * image.width : 0;
    const dy = camera ? (camera.end.y - camera.start.y) * image.height : 0;
    const sideOf = (side: Side) => {
        if (!camera) return side + "侧";
        const x = Number(side === "右") - Number(side === "左"), y = Number(side === "下") - Number(side === "上");
        const right = dx * y - dy * x, forward = dx * x + dy * y;
        const scale = Math.max(Math.abs(right), Math.abs(forward));
        const lateral = Math.abs(right) > scale * 0.38 ? (right > 0 ? "右" : "左") : "";
        const depth = Math.abs(forward) > scale * 0.38 ? (forward > 0 ? "远" : "近") : "";
        return "从机位看" + lateral + depth + "侧";
    };
    const parts: Part[] = [];
    let unlocatedSeat = false;
    for (const item of items) {
        const role = furnitureRole(item);
        if (!role) continue;
        const box = furnitureBox(item, room, image);
        if (box) parts.push({ item, role, box });
        else if (role === "seat") unlocatedSeat = true;
    }
    const anchors = parts.filter(({ role, item }) => role !== "seat" && role !== "nightstand" && item.count === 1);
    const groups = new Map<Part, { part: Part; side: Side }[]>();
    const uncertain = new Set<Part>();
    for (const part of parts.filter(({ role }) => role === "seat" || role === "nightstand")) {
        const matches = anchors.flatMap((anchor) => {
            if ((part.role === "nightstand") !== (anchor.role === "bed")) return [];
            const match = adjacentSide(anchor.box, part.box);
            return match ? [{ anchor, ...match }] : [];
        }).sort((a, b) => a.gap - b.gap);
        const best = matches[0];
        if (!best) {
            if (part.role === "seat") {
                for (const anchor of anchors) {
                    const margin = Math.max(part.box.width, part.box.height, Math.min(anchor.box.width, anchor.box.height) / 2);
                    if (Math.abs(part.box.x - anchor.box.x) <= anchor.box.width / 2 + margin
                        && Math.abs(part.box.y - anchor.box.y) <= anchor.box.height / 2 + margin) uncertain.add(anchor);
                }
            }
            continue;
        }
        if (matches[1] && matches[1].gap - best.gap < Math.max(part.box.width, part.box.height, 1) / 3) {
            for (const match of matches) uncertain.add(match.anchor);
            continue;
        }
        const group = groups.get(best.anchor) ?? [];
        group.push({ part, side: best.side });
        groups.set(best.anchor, group);
    }
    const descriptions: string[] = [];
    const covered = new Set<Item>();
    for (const [anchor, group] of groups) {
        const { item, box, role } = anchor;
        const axis = box.height > box.width * 1.4 ? "纵向" : box.width > box.height * 1.4 ? "横向" : "";
        const genericTable = !camera && !legacyManual && !item.edited && !item.reference && !diningArea && role === "table" && /^(餐桌|桌子)$/.test(item.category);
        const name = genericTable ? (axis ? "长桌" : "桌子") : item.category;
        const sides = new Map<Side, Map<string, number | null>>();
        for (const { part, side } of group) {
            const label = genericTable && !part.item.edited && !part.item.reference && part.item.category === "餐椅" ? "椅子" : part.item.category;
            const detail = camera && detailFor?.(part.item);
            const category = detail ? label + "（" + detail + "）" : label;
            const counts = sides.get(side) ?? new Map<string, number | null>();
            const prev = counts.get(category);
            counts.set(category, prev === null || part.item.count === null ? null : (prev ?? 0) + part.item.count);
            sides.set(side, counts);
        }
        const layout = Array.from(sides, ([side, counts]) => sideOf(side) + Array.from(counts, ([category, count]) =>
            (count === null ? "有" : count + (role === "bed" ? "个" : "把")) + category).join("、"));
        if (role === "table" && sides.size === 1 && !unlocatedSeat && !uncertain.has(anchor) && group.every(({ part }) => part.item.count !== null)) {
            const opposite = { 左: "右", 右: "左", 上: "下", 下: "上" } as const;
            layout.push(sideOf(opposite[group[0].side]) + "不配椅");
        }
        const x = (box.x / image.width - room.left) / (room.right - room.left);
        const y = (box.y / image.height - room.top) / (room.bottom - room.top);
        const area = (y < 0.33 ? "上" : y > 0.67 ? "下" : "") + (x < 0.33 ? "左" : x > 0.67 ? "右" : "");
        const along = axis === "纵向" ? Math.abs(dy) : Math.abs(dx);
        const across = axis === "纵向" ? Math.abs(dx) : Math.abs(dy);
        const orientation = camera && axis && role === "table"
            ? (along > across * 1.5 ? "桌面长边从镜头近处向远处延伸" : across > along * 1.5 ? "桌面长边横过画面" : "桌面长边斜向入画")
            : axis && (camera ? "沿图纸" : "") + axis + "摆放";
        if (camera && role === "table" && anchors.filter((other) => other.role === "table").length === 1) {
            const depthSpan = Math.abs(dx) * (room.right - room.left) * image.width + Math.abs(dy) * (room.bottom - room.top) * image.height;
            const members = new Set(Array.from(groups.values()).flatMap((parts) => parts.map(({ part }) => part)));
            const distant = parts.filter((part) => part.role === "seat" && part.item.count === 1 && !members.has(part)
                && (part.box.x - box.x) * dx + (part.box.y - box.y) * dy > depthSpan * 0.32);
            if (distant.length === 1) {
                const seat = distant[0].item;
                layout.push(["桌组更远处另有一把独立的" + seat.category, cameraPosition?.(seat), detailFor?.(seat)].filter(Boolean).join("，"));
                covered.add(seat);
            }
            if (/长桌|餐桌|书桌|办公桌/.test(name)) layout.push("桌面高于椅面，保留桌下腿部空间");
        }
        const location = cameraPosition?.(item);
        descriptions.push([area && !location ? (camera ? "图纸" : "") + area + "部的" + name : name, location, camera && detailFor?.(item), orientation, ...layout].filter(Boolean).join("，"));
        covered.add(item);
        group.forEach(({ part }) => covered.add(part.item));
    }
    return { descriptions, covered };
}
