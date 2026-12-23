import type { InteriorRoomFurniturePlan, InteriorWorkflowRoom } from "./interior-workflow-persistence";
import { adjacentSide, furnitureBox, furnitureRole } from "./birdseye-furniture-groups";
import { planDistance, planInterpolate, pointInPlanPolygon, projectToSegment } from "./floor-plan-editor/layout";
import { cameraBacksOntoWindow, perspectiveFootprint } from "./room-perspective";
import { roomStructureMarks } from "./room-openings";
import { roomLocationBounds, type RoomCamera, type RoomLocation, type RoomLocationAnnotation, type RoomPoint } from "./room-location";
import { roomCameraLens, type RoomFrame } from "./room-camera-frame";

type BoundarySpan = { start: number; end: number; kind: "wall" | "open" | "door" | "window" | "glazing"; label: string };

function boundaryDetails(spans: BoundarySpan[], horizontal: boolean) {
    // An edited opening can overlap an older, longer wall. Only describe the solid portions.
    const openings = spans.filter((part) => part.kind !== "wall").sort((a, b) => a.start - b.start);
    const pieces = openings.filter((part) => part.kind !== "open" || !openings.some((other) =>
        other.kind !== "open" && Math.min(part.end, other.end) > Math.max(part.start, other.start)));
    for (const wall of spans.filter((part) => part.kind === "wall")) {
        let start = wall.start;
        for (const opening of openings) {
            if (opening.end <= start) continue;
            if (opening.start >= wall.end) break;
            if (opening.start > start) pieces.push({ ...wall, start, end: opening.start });
            start = Math.max(start, opening.end);
        }
        if (start < wall.end) pieces.push({ ...wall, start });
    }
    const position = ({ start, end }: BoundarySpan) => {
        if (start <= 0.05 && end >= 0.95) return "整段";
        const mid = (start + end) / 2;
        if (mid < 0.35) return horizontal ? "左段" : "上段";
        if (mid > 0.65) return horizontal ? "右段" : "下段";
        return "中段";
    };
    const occupied = new Set(openings.map(position));
    const details = pieces.sort((a, b) => a.start - b.start).flatMap((part) => {
        const section = position(part);
        if (part.kind === "wall" && (occupied.has(section) || openings.length && section === "整段")) return [];
        return [section + "为" + part.label];
    });
    return [...new Set(details)].join("，");
}

// Compare lengths and angles in image pixels, including for non-square plans.
export function roomBoundaryText(room: InteriorWorkflowRoom, image: RoomFrame, neighbors: RoomLocationAnnotation[], marked: boolean,
    camera?: RoomCamera, hasPlanImage = true, hiddenWindows?: ReadonlySet<number>) {
    const edges = room.layoutAnalysis?.structureEdges;
    if (!room.location || !hasPlanImage) return "";
    const marks = marked ? roomStructureMarks(edges, room.layoutAnalysis?.openingEdits, image) : [];
    const corrections = marks.filter(({ structureKind }) => structureKind);
    const fallback = [
        corrections.length && "按标注范围保留人工校正的" + corrections.map(({ id, name }) => id + " " + name).join("、") + "。",
        "未确认的边界按本次平面参考中的墙线和开口判断。",
    ].filter(Boolean).join("");
    if (!edges?.length) return fallback;
    const px = (p: RoomPoint) => ({ x: p.x * image.width, y: p.y * image.height });
    const points = room.location.points.map(px);
    const bounds = roomLocationBounds({ points });
    const span = Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top);
    const area = points.reduce((sum, p, i) => {
        const q = points[(i + 1) % points.length];
        return sum + p.x * q.y - q.x * p.y;
    }, 0);
    const sides = points.map((p, i) => {
        const q = points[(i + 1) % points.length];
        const length = planDistance(p, q);
        const nx = (q.y - p.y) * Math.sign(area) / length, ny = (p.x - q.x) * Math.sign(area) / length;
        const side = (Math.abs(ny) > Math.abs(nx) * 0.45 ? ny < 0 ? "上" : "下" : "")
            + (Math.abs(nx) > Math.abs(ny) * 0.45 ? nx < 0 ? "左" : "右" : "");
        return { p, q, nx, ny, side, horizontal: Math.abs(nx) < Math.abs(ny), spans: [] as BoundarySpan[] };
    });
    // A long wall can map to more than one S label, one on each side of an
    // opening. Keep those IDs in the correction note rather than on both spans.
    const ids = new Map(marks.filter(({ structureKind }) => !structureKind).map((mark) => [mark.edgeIndex, mark.id]));
    const labels = { wall: "墙体", door: "门洞", open: "开放口", glazing: "落地窗", window: "窗" };
    const outside = new Set<string>();
    edges.forEach((edge, i) => {
        const a = px(edge.from), b = px(edge.to);
        const candidates = sides.map((s) => ({ ...s, error: Math.max(...[a, b].map((v) => planDistance(v, projectToSegment(v, s.p, s.q).point))),
            alignment: Math.abs((b.x - a.x) * s.nx + (b.y - a.y) * s.ny) / planDistance(a, b) }));
        const side = candidates.filter((s) => s.error < span * 0.12 && s.alignment < 0.5).sort((u, v) => u.error - v.error)[0];
        if (!side && room.location?.origin === "ai" && edge.kind === "wall" && planDistance(a, b) >= span * 0.55) {
            const matches = candidates.filter(s => s.alignment < 0.01 && s.error <= span * 0.161
                && (a.x - s.p.x) * s.nx + (a.y - s.p.y) * s.ny > 0);
            if (matches.length === 1) outside.add("图纸" + matches[0].side + "侧的实墙在圈选线外，按原图保留墙段两端的位置。");
        }
        if (!side) return;
        const along = (p: RoomPoint) => side.horizontal ? p.x : p.y;
        const [start, end] = [a, b].map((point) => {
            const { fraction } = projectToSegment(point, side.p, side.q);
            return along(side.p) < along(side.q) ? fraction : 1 - fraction;
        }).sort((u, v) => u - v);
        if (end <= start) return;
        let connection = "";
        if (edge.kind === "open" || edge.kind === "door") {
            const adjacent = neighbors.filter(({ location }) => [0.3, 0.5, 0.7].every((fraction) => {
                const foot = projectToSegment(planInterpolate(a, b, fraction), side.p, side.q).point;
                return [0.015, 0.04].some((step) => {
                    const probe = { x: (foot.x + side.nx * span * step) / image.width, y: (foot.y + side.ny * span * step) / image.height };
                    return !pointInPlanPolygon(probe, room.location!.points, 0.00001) && pointInPlanPolygon(probe, location.points, 0.00001);
                });
            }));
            if (adjacent.length === 1) connection = "，通往「" + adjacent[0].name + "」";
        }
        const id = marked && ids.get(i);
        const behind = camera && edge.kind !== "wall" && (cameraBacksOntoWindow(edge, room.location!, camera, image) || [edge.from, edge.to].every((p) =>
            (p.x - camera.start.x) * (camera.end.x - camera.start.x) * image.width ** 2
            + (p.y - camera.start.y) * (camera.end.y - camera.start.y) * image.height ** 2 < 0));
        const detail = behind ? "（机位后方）" : hiddenWindows?.has(i) ? "（本机位不入画）"
            : edge.kind === "glazing" ? "（玻璃下沿接地，无实体窗台）" : "";
        const label = (id ? id + " " : "") + labels[edge.kind] + connection + detail;
        side.spans.push({ start, end, kind: edge.kind, label });
    });
    if (["wall", "open"].some((kind) => sides.every(({ spans }) => spans.some((s) => s.start <= 0.05 && s.end >= 0.95)
        && spans.every((s) => s.kind === kind)))) return fallback;
    // Separate parallel runs at different corners of an irregular room.
    const runs = sides.filter((s) => s.spans.length && (planDistance(s.p, s.q) >= span * 0.03
        || s.spans.some((part) => part.kind !== "wall")));
    const descriptions = runs.flatMap((s) => {
        const details = boundaryDetails(s.spans, s.horizontal);
        if (!details) return [];
        const peers = runs.filter((other) => other.side === s.side);
        const along = (run: typeof s) => s.horizontal ? run.p.x + run.q.x : run.p.y + run.q.y;
        peers.sort((a, b) => along(a) - along(b));
        const first = peers[0] === s;
        const segment = peers.length === 1 ? "" : peers.length === 2
            ? (s.horizontal ? first ? "靠左" : "靠右" : first ? "靠上" : "靠下") + "的一段"
            : (s.horizontal ? "自左" : "自上") + "第" + (peers.indexOf(s) + 1) + "段";
        return ["图纸" + s.side + "侧" + segment + "，" + details + "。"];
    });
    return [...descriptions, ...outside, fallback].join("\n");
}

// With an eye-level guide, keep both positions and seat directions in the
// camera frame. A seat on the plan's left can be on the right of the photo.
function seatView(camera: RoomCamera, image: RoomFrame, frame: RoomFrame) {
    const dx = (camera.end.x - camera.start.x) * image.width, dy = (camera.end.y - camera.start.y) * image.height;
    const slope = Math.tan(roomCameraLens(frame).halfAngle);
    const screen = (point: RoomPoint) => {
        const x = (point.x - camera.start.x) * image.width, y = (point.y - camera.start.y) * image.height;
        const forward = x * dx + y * dy;
        if (forward <= 0) return;
        const u = (y * dx - x * dy) / (2 * slope * forward);
        if (Math.abs(u) <= 0.5) return u;
    };
    return {
        relative(seat: RoomPoint, table: RoomPoint) {
            const a = screen(seat), b = screen(table);
            if (a === undefined || b === undefined || Math.abs(a - b) < 0.06) return;
            return a < b ? "左侧" : "右侧";
        },
        facing(direction: string) {
            const x = Number(direction.includes("右")) - Number(direction.includes("左"));
            const y = Number(direction.includes("下")) - Number(direction.includes("上"));
            const forward = x * dx + y * dy, right = y * dx - x * dy;
            if (Math.abs(forward) < Math.abs(right) * 0.35) return right < 0 ? "座面朝画面左侧" : "座面朝画面右侧";
            const oblique = Math.abs(right) > Math.abs(forward) * 0.35;
            if (forward > 0) return oblique ? "座面斜朝远处" : "座面朝向远处";
            return oblique ? "座面斜朝镜头" : "座面朝向镜头";
        },
    };
}

export function markedFurnitureRelations(items: InteriorRoomFurniturePlan[], marks: { index: number; id: string; point: RoomPoint }[],
    location: RoomLocation, image: RoomFrame, camera?: RoomCamera, frame?: RoomFrame, projected = false) {
    const bounds = roomLocationBounds(location);
    const parts = marks.flatMap((mark) => {
        const item = items[mark.index];
        const box = item && furnitureBox(item, bounds, image);
        return box && item.count === 1 ? [{ ...mark, item, box, role: furnitureRole(item), label: mark.id + " " + item.category }] : [];
    });
    const tables = parts.filter((p) => p.role === "table" || p.role === "coffee-table" || p.role === "nightstand" || /边几|书桌/.test(p.item.category));
    const lines: string[] = [];
    // Distinguish desks from other tables in screen depth only if their full
    // footprints are separated along the viewing axis. Avoid a false ordering
    // for side-by-side tables or partial geometry.
    const placement = new Map<string, string>();
    if (projected && camera && tables.length === 2) {
        const dx = (camera.end.x - camera.start.x) * image.width, dy = (camera.end.y - camera.start.y) * image.height;
        const distances = tables.flatMap(({ id, item, label }) => {
            if (!item.symbol) return [];
            const depth = perspectiveFootprint(item.symbol).map((p) =>
                (p.x - camera.start.x) * image.width * dx + (p.y - camera.start.y) * image.height * dy);
            return [{ id, label, start: Math.min(...depth), end: Math.max(...depth) }];
        }).sort((a, b) => a.start - b.start);
        if (distances.length === 2 && distances[0].end > 0 && distances[0].end < distances[1].start) {
            const [near, far] = distances;
            placement.set(near.id, "近处的");
            placement.set(far.id, "远处的");
            const bothTables = tables.every(part => part.role !== "nightstand");
            lines.push("从镜头向前，先是" + near.label + "，再是" + far.label + "。" + (bothTables ? "两张桌子分开摆放。" : ""));
        }
    }
    const view = projected && camera && frame ? seatView(camera, image, frame) : undefined;
    for (const part of parts) {
        if (/台灯|桌灯/.test(part.item.category)) {
            const supports = tables.filter(({ item, box }) => item.symbol?.footprint.length
                ? pointInPlanPolygon(part.point, perspectiveFootprint(item.symbol), 0.00001)
                : Math.abs(part.box.x - box.x) < box.width / 2 && Math.abs(part.box.y - box.y) < box.height / 2);
            if (supports.length === 1) {
                const support = supports[0];
                lines.push(part.label + "只放在" + (placement.get(support.id) ?? "") + support.label + "的台面上。");
            }
        }
        if (part.role !== "seat") continue;
        const direction = /^(?:朝|朝向|面向)?(?:图纸|图面)([上下左右]{1,2})(?:方|侧)?(?:（按(?:同侧椅列|书桌与椅子占地)推定）)?$/.exec(part.item.orientation?.trim() ?? "")?.[1];
        const adjacent = tables.flatMap((table) => {
            if (table.role !== "table" && table.role !== "coffee-table") return [];
            const match = adjacentSide(table.box, part.box);
            return match ? [{ table, ...match }] : [];
        });
        const inferred = part.item.orientation?.includes("推定");
        if (view) {
            const neighbor = adjacent.length === 1 ? adjacent[0] : undefined;
            const side = neighbor && view.relative(part.point, neighbor.table.point);
            const position = side && neighbor ? "在画面中位于" + neighbor.table.label + "的" + side : "";
            const towardDesk = neighbor && direction && direction === ({ 上: "下", 下: "上", 左: "右", 右: "左" }[neighbor.side]);
            const facing = towardDesk ? (position ? "面向桌面" : "面向" + neighbor.table.label) : direction && view.facing(direction);
            const details = [position, facing && (inferred ? "推定" : "") + facing].filter(Boolean);
            if (details.length) lines.push(part.label + details.join("，") + "。");
            continue;
        }
        const facing = direction ? (inferred ? "推定座面朝图纸" : "座面朝图纸") + direction + "方" : "";
        if (adjacent.length === 1) {
            const { table, side } = adjacent[0];
            const opposite = { 上: "下", 下: "上", 左: "右", 右: "左" }[side];
            lines.push(part.label + "位于" + table.label + "的图纸" + side + "侧" + (facing && "，" + facing) + (direction === opposite ? "，面向桌面" : "") + "。");
        } else if (facing) lines.push(part.label + (inferred ? "，" : "的") + facing + "。");
    }
    if (camera && !projected) {
        const dx = (camera.end.x - camera.start.x) * image.width, dy = (camera.end.y - camera.start.y) * image.height;
        const slope = frame ? Math.tan(roomCameraLens(frame).halfAngle) : undefined;
        const roomDepth = Math.max(0, ...location.points.map(({ x, y }) =>
            (x - camera.start.x) * image.width * dx + (y - camera.start.y) * image.height * dy));
        const placements: Array<{ id: string; view: string; depth?: string }> = [];
        const rearPoints: string[] = [];
        for (const { id, box, item } of parts) {
            // A manually placed pin locates a point, not the whole object's silhouette.
            if (box.width <= 0 || box.height <= 0) {
                const forward = (box.x - camera.start.x * image.width) * dx + (box.y - camera.start.y * image.height) * dy;
                if (forward < 0) rearPoints.push(id);
                continue;
            }
            const corners = item.symbol?.footprint.map((point) => ({ x: point.x * image.width, y: point.y * image.height })) ?? [
                { x: box.x - box.width / 2, y: box.y - box.height / 2 },
                { x: box.x + box.width / 2, y: box.y - box.height / 2 },
                { x: box.x + box.width / 2, y: box.y + box.height / 2 },
                { x: box.x - box.width / 2, y: box.y + box.height / 2 },
            ];
            const projection = corners.map(({ x, y }) => {
                const relativeX = x - camera.start.x * image.width, relativeY = y - camera.start.y * image.height;
                const forward = relativeX * dx + relativeY * dy;
                const lateral = relativeY * dx - relativeX * dy;
                return { forward, screenX: forward > 1e-6 && slope !== undefined ? 0.5 + lateral / (2 * forward * slope) : undefined };
            });
            const near = Math.min(...projection.map((p) => p.forward));
            const far = Math.max(...projection.map((p) => p.forward));
            if (far < 0) {
                placements.push({ id, view: "机位后方" });
                continue;
            }
            if (slope === undefined || near <= 1e-6) continue;
            let depth: string | undefined;
            if (roomDepth > 0) {
                if (far < roomDepth * 0.38) depth = "近景";
                else if (near > roomDepth * 0.72) depth = "远景";
                else if (near >= roomDepth * 0.38 && far <= roomDepth * 0.72) depth = "中景";
            }
            const visible = projection.flatMap(({ screenX }) => screenX === undefined ? [] : [screenX]);
            if (!visible.length) continue;
            const left = Math.min(...visible), right = Math.max(...visible);
            if (right < 0 || left > 1) {
                placements.push({ id, view: right < 0 ? "左画边外" : "右画边外" });
            } else {
                const view = right <= 0.5 ? "画面左侧" : left >= 0.5 ? "画面右侧" : "跨拍摄中轴";
                placements.push({ id, depth, view });
            }
        }
        if (rearPoints.length) lines.push(rearPoints.join("、") + "的标注落点在机位后方。");
        for (const view of ["画面左侧", "跨拍摄中轴", "画面右侧", "左画边外", "右画边外", "机位后方"]) {
            for (const depth of ["近景", "中景", "远景", undefined]) {
                const group = placements.filter((part) => part.view === view && part.depth === depth).map((part) => part.id);
                if (!group.length) continue;
                const position = view === "跨拍摄中轴" ? view : "位于" + view;
                lines.push(group.join("、") + position + (depth ? "、" + depth : "") + "。");
            }
        }
    }
    return lines.join("\n");
}
