import { normalizeRoomPolygon, roomLocationBounds, roomRectangle, type RoomLocation, type RoomPoint } from "./room-location";
import type { RoomFrame } from "./room-camera-frame";
import { furnitureBox, furnitureRole } from "./birdseye-furniture-groups";
import type { InteriorRoomFurniturePlan as Item } from "./interior-workflow-persistence";
import { furnitureGuideHeight, perspectiveFootprint, type RoomPerspective } from "./room-perspective";
import { cornerCabinetAnchor, footprintCenter, furnitureSymbolKind, withFurnitureFront } from "./furniture-footprint";
import { pointInPlanPolygon, segmentIntersection } from "./floor-plan-editor/layout";
import { straightSofaSeatCount } from "./interior-room-layout";
import { isConvexGuideQuad } from "./room-perspective-curves";
import { guideFinish } from "./room-guide-finish";
import { fixtureKind } from "./room-fixture-kind";
import { showerPanels } from "./room-shower-traces";
import { insertBackEdge, linkCounterSupports } from "./room-counter-support";
import { ringArea, toPolygon } from "./plan-polygon-overlap";
import { defaultGuideUnit, estimatedGuideScale } from "./room-guide-scale";

type GuideFurniture = RoomPerspective["furniture"][number] & { guideIndex: number };
type GuideGeometry = { boundaries: RoomPerspective["boundaries"]; furniture: GuideFurniture[]; wallConflicts?: number[];
    guideScale?: RoomPerspective["guideScale"] };

function wallBackEdge(footprint: RoomPoint[], boundaries: RoomPerspective["boundaries"], image: RoomFrame, unit: number, bed = false) {
    if (footprint.length !== 4) return;
    const edges = footprint.map((from, index) => ({ from, to: footprint[(index + 1) % footprint.length] }));
    const length = (a: RoomPoint, b: RoomPoint) => Math.hypot((a.x - b.x) * image.width, (a.y - b.y) * image.height);
    const edgeVector = (from: RoomPoint, to: RoomPoint) => ({ x: (to.x - from.x) * image.width, y: (to.y - from.y) * image.height });
    const candidates = edges.flatMap(({ from, to }, index) => {
        const size = length(from, to);
        const depth = length(to, footprint[(index + 2) % 4]);
        if (!size || !depth || (bed && size > depth * 0.93)) return [];
        // The plan may trace the wall axis rather than the face. Allow a small
        // gap on the long edge of a cabinet, capped by the actual cabinet depth.
        const tolerance = unit * (bed || size > depth * 1.5 ? 0.16 : 0.07);
        const edge = edgeVector(from, to);
        const wall = boundaries.flatMap(({ kind, from: a, to: b }) => {
            if (kind !== "wall") return [];
            const segment = edgeVector(a, b);
            const segmentLength = Math.hypot(segment.x, segment.y);
            if (!segmentLength || Math.abs(edge.x * segment.y - edge.y * segment.x) / (size * segmentLength) > 0.12) return [];
            const project = (point: RoomPoint) => {
                const offset = edgeVector(from, point);
                return (offset.x * edge.x + offset.y * edge.y) / size;
            };
            const start = Math.max(0, Math.min(size, Math.min(project(a), project(b))));
            const end = Math.max(0, Math.min(size, Math.max(project(a), project(b))));
            if (end <= start) return [];
            const midpoint = (start + end) / (2 * size);
            const wallOffset = edgeVector({ x: from.x + (to.x - from.x) * midpoint, y: from.y + (to.y - from.y) * midpoint }, a);
            const distance = Math.abs(wallOffset.x * segment.y - wallOffset.y * segment.x) / segmentLength;
            const overlap = (end - start) / size;
            return overlap >= (bed ? 0.8 : 0.5) && distance <= Math.min(tolerance, depth * 0.25)
                ? [{ index, overlap, distance, size }] : [];
        });
        return wall;
    }).sort((a, b) => b.size - a.size || b.overlap - a.overlap || a.distance - b.distance);
    if (bed && new Set(candidates.map(({ index }) => index)).size !== 1) return;
    return candidates[0]?.index;
}

// Legacy positions and extents are already aligned to the image axes. A rotation
// here would turn a longitudinal table sideways a second time.
function inventorySymbol(item: Item, location: RoomLocation, image: RoomFrame, unit: number): Item["symbol"] {
    const lamp = /台灯|桌灯|table lamp/i.test(item.category);
    const category = furnitureSymbolKind(item.category);
    // A length label does not specify cabinet height. Retain the stored type
    // unless the designer has actually chosen a different height category.
    const cabinet = item.symbol?.kind === "tall-cabinet" || item.symbol?.kind === "low-cabinet";
    const kind = lamp ? "other" : fixtureKind(item.category) ? category : cabinet && /^(?:通长柜|长柜|柜体|柜子)$/.test(item.category.trim())
        ? item.symbol?.kind : category !== "other" ? category : item.symbol?.kind;
    if (!kind || (kind === "other" && !lamp && !fixtureKind(item.category)) || /待核|待确认|待辨认/.test(item.category)) return;
    let footprint = item.symbol?.footprint;
    if (!footprint) {
        const box = furnitureBox(item, roomLocationBounds(location), image);
        if (!box) return;
        // A lamp pin can be used only after identifying a unique support below.
        // Never infer a table, cabinet or chair footprint from a center alone.
        const dx = (box.width || (lamp ? unit * 0.28 : 0)) / 2;
        const dy = (box.height || (lamp ? unit * 0.28 : 0)) / 2;
        if (!(dx > 0 && dy > 0)) return;
        footprint = roomRectangle({ x: (box.x - dx) / image.width, y: (box.y - dy) / image.height },
            { x: (box.x + dx) / image.width, y: (box.y + dy) / image.height });
    }
    const normalized = normalizeRoomPolygon(footprint);
    if (!normalized || normalized.length !== footprint.length) return;
    if (!pointInPlanPolygon(footprintCenter(footprint), location.points, 0.0001)
        && !cornerCabinetAnchor(footprint, location.points, kind)) return;
    const shape = item.symbol?.shape ?? (lamp || /圆桌|圆形/.test(item.category) ? "ellipse" : "polygon");
    if (shape === "ellipse" && footprint.length !== 4) return;
    // Older inventories stored the observed armrests only in the shape description.
    // A generated style suggestion cannot establish extra geometry.
    const seat = kind === "chair" || kind === "sofa";
    const arms = (text: string) => /无扶手|没有扶手|不带扶手/.test(text) ? false
        : /带扶手|有扶手|扶手椅|扶手沙发/.test(text) ? true : undefined;
    const armrests = seat ? arms(item.category) ?? (item.symbol?.kind === kind ? item.symbol.armrests : undefined)
        ?? arms(item.appearance ?? "") : undefined;
    const doubleBed = kind === "bed" && /双人床/.test(item.category) && !/单人|非双人|疑似|可能|待定|[?？]/.test(item.category);
    const symbol = { kind, shape, footprint, ...(armrests !== undefined ? { armrests } : {}), ...(doubleBed ? { doubleBed: true } : {}) };
    const direction = /图[纸面]([上下左右]{1,2})/.exec(item.orientation ?? "")?.[1];
    const oriented = direction && (item.edited || item.symbol?.backEdge === undefined) ? withFurnitureFront(symbol, direction, image, item.category)
        : { ...symbol, backEdge: item.symbol && (item.symbol.kind === kind || fixtureKind(item.category))
            ? item.symbol.backEdge : undefined };
    const { backEdge } = oriented;
    if (kind !== "sofa" || shape !== "polygon" || !isConvexGuideQuad(footprint)
        || backEdge === undefined || !Number.isInteger(backEdge) || !footprint[backEdge]) return oriented;
    const cushionCount = straightSofaSeatCount(item);
    if (!cushionCount) return oriented;
    // Check the back against the long axis in plan pixels. A rotated or skewed
    // bounding rectangle must not place the seats along the sofa's depth.
    const sides = footprint.map((a, i) => {
        const b = footprint[(i + 1) % 4];
        return Math.hypot((b.x - a.x) * image.width, (b.y - a.y) * image.height);
    });
    const width = Math.min(sides[backEdge], sides[(backEdge + 2) % 4]);
    const depth = Math.max(sides[(backEdge + 1) % 4], sides[(backEdge + 3) % 4]);
    return depth <= width * 0.68 ? { ...oriented, cushionCount } : oriented;
}

export function splitWallsAtOpenings(boundaries: RoomPerspective["boundaries"], image: RoomFrame) {
    const openings = boundaries.filter(({ kind }) => kind !== "wall");
    const result: RoomPerspective["boundaries"] = [];
    const distance = (a: RoomPoint, b: RoomPoint) => Math.hypot((a.x - b.x) * image.width, (a.y - b.y) * image.height);
    for (const wall of boundaries) {
        if (wall.kind !== "wall") { result.push(wall); continue; }
        const length = distance(wall.from, wall.to);
        if (length <= 0) continue;
        const dx = (wall.to.x - wall.from.x) * image.width, dy = (wall.to.y - wall.from.y) * image.height;
        const cuts: Array<[number, number]> = [];
        for (const opening of openings) {
            const points = [opening.from, opening.to];
            const projected = points.map((point) => {
                const px = (point.x - wall.from.x) * image.width, py = (point.y - wall.from.y) * image.height;
                return { t: (px * dx + py * dy) / (length * length), error: Math.abs(px * dy - py * dx) / length };
            });
            if (projected.some(({ error }) => error > Math.max(2, length * 0.012))) continue;
            const start = Math.max(0, Math.min(...projected.map(({ t }) => t)));
            const end = Math.min(1, Math.max(...projected.map(({ t }) => t)));
            if (end > start) cuts.push([start, end]);
        }
        cuts.sort((a, b) => a[0] - b[0]);
        let cursor = 0;
        const at = (t: number) => ({ x: wall.from.x + (wall.to.x - wall.from.x) * t, y: wall.from.y + (wall.to.y - wall.from.y) * t });
        for (const [start, end] of cuts) {
            if (start > cursor) result.push({ kind: "wall", from: at(cursor), to: at(start) });
            cursor = Math.max(cursor, end);
        }
        if (cursor < 1) result.push({ kind: "wall", from: at(cursor), to: wall.to });
    }
    return result;
}

// Centers alone do not prevent a footprint from straddling a wall. Check
// whether any solid wall passes through the polygon's interior. Offset samples
// on both sides keep furniture that is simply set against a wall.
function footprintCrossesWall(footprint: RoomPoint[], wall: RoomPerspective["boundaries"][number], image: RoomFrame, pixelTolerance = 0) {
    const px = (p: RoomPoint) => ({ x: p.x * image.width, y: p.y * image.height });
    const a = px(wall.from), b = px(wall.to);
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (length < 2) return false;
    const normal = { x: -dy / length, y: dx / length }, epsilon = Math.max(pixelTolerance, Math.min(1.5, length * 0.02));
    const cuts = [0, 1, ...footprint.flatMap((from, index) => {
        const to = footprint[(index + 1) % footprint.length];
        const hit = segmentIntersection(wall.from, wall.to, from, to);
        if (!hit) return [];
        const point = px(hit);
        return [(dx * (point.x - a.x) + dy * (point.y - a.y)) / (length * length)];
    })].filter(t => t >= 0 && t <= 1).sort((x, y) => x - y)
        .filter((t, index, all) => !index || t - all[index - 1] > 1e-7);
    const inside = (point: RoomPoint) => pointInPlanPolygon({
        x: point.x / image.width, y: point.y / image.height,
    }, footprint, 0);
    for (let i = 1; i < cuts.length; i++) {
        if ((cuts[i] - cuts[i - 1]) * length < epsilon * 2) continue;
        const t = (cuts[i] + cuts[i - 1]) / 2;
        const center = { x: a.x + dx * t, y: a.y + dy * t };
        if (inside({ x: center.x + normal.x * epsilon, y: center.y + normal.y * epsilon })
            && inside({ x: center.x - normal.x * epsilon, y: center.y - normal.y * epsilon })) return true;
    }
    return false;
}

// A rounded bowl can have many observed vertices. Fit the renderer's four
// corners to its tank edge in image pixels, retaining the original contour
// for wall checks and plan marks. The first edge of the box is the back.
function wcGuideBox(p: RoomPoint[], back: number, image: RoomFrame) {
    if (!Number.isInteger(back) || !p[back] || p.length < 5) return;
    const a = p[back], b = p[(back + 1) % p.length];
    const dx = (b.x - a.x) * image.width, dy = (b.y - a.y) * image.height;
    const length = Math.hypot(dx, dy);
    if (!length) return;
    const winding = Math.sign(p.reduce((sum, v, i) => {
        const next = p[(i + 1) % p.length];
        return sum + v.x * next.y - v.y * next.x;
    }, 0));
    const ux = dx / length, uy = dy / length, vx = -uy * winding, vy = ux * winding;
    const local = p.map(v => {
        const x = (v.x - a.x) * image.width, y = (v.y - a.y) * image.height;
        return { x: x * ux + y * uy, y: x * vx + y * vy };
    });
    const { left, right, top, bottom } = roomLocationBounds({ points: local });
    const width = right - left, depth = bottom - top;
    // A short segment on the curved front or an interior notch is not a
    // reliable tank axis. Avoid projecting a reversed or oversized fixture.
    if (length < width * 0.45 || top < -depth * 0.1 || depth < width * 0.95
        || ringArea(toPolygon(local)[0]) < width * depth * 0.55) return;
    return roomRectangle({ x: left, y: top }, { x: right, y: bottom }).map(({ x, y }) => ({
        x: a.x + (x * ux + y * vx) / image.width,
        y: a.y + (x * uy + y * vy) / image.height,
    }));
}

export function roomFurnitureGuideGeometry(items: Item[] | undefined, location: RoomLocation, image: RoomFrame,
    boundaries: RoomPerspective["boundaries"]): GuideGeometry {
    const baseline = defaultGuideUnit(location, image);
    const split = splitWallsAtOpenings(boundaries, image);
    const walls = split.filter(edge => edge.kind === "wall");
    const wallConflicts: number[] = [];
    const collect = (unit: number) => (items ?? []).flatMap((item, guideIndex): GuideFurniture[] => {
        if (item.count !== 1) return [];
        const symbol = inventorySymbol(item, location, image, unit);
        if (!symbol) return [];
        const contour = perspectiveFootprint(symbol);
        // A sampled short wall can be one source pixel inside a traced
        // cabinet. Keep the stricter wall check for thin objects and edits.
        const tolerance = symbol.kind === "low-cabinet" && !item.edited && location.origin !== "cad" ? 1.25 : 0;
        if (walls.some(wall => footprintCrossesWall(contour, wall, image, tolerance))) {
            wallConflicts.push(guideIndex);
            return [];
        }
        const finish = guideFinish(item, symbol.kind);
        const fixture = fixtureKind(item.category);
        if (fixture === "wc" && symbol.footprint.length > 4 && symbol.backEdge !== undefined) {
            const footprint = wcGuideBox(symbol.footprint, symbol.backEdge, image);
            if (footprint && isConvexGuideQuad(footprint)) {
                return [{ ...symbol, footprint, backEdge: 0, fixture, guideIndex }];
            }
        }
        if (fixture === "screen" && symbol.shape === "polygon" && symbol.footprint.length > 4) {
            const screenPanels = showerPanels(symbol.footprint, image);
            return screenPanels ? [{ ...symbol, screenPanels, fixture, guideIndex }] : [];
        }
        if (fixture && !isConvexGuideQuad(symbol.footprint) && fixture !== "counter" && fixture !== "vanity") return [];
        if (fixture === "screen") {
            const lengths = symbol.footprint.map((a, i) => {
                const b = symbol.footprint[(i + 1) % 4];
                return Math.hypot((a.x - b.x) * image.width, (a.y - b.y) * image.height);
            });
            if (symbol.shape !== "polygon" || Math.min(...lengths) > Math.max(...lengths) * 0.16) return [];
        }
        return [{ ...symbol, guideIndex, ...(finish ? { finish } : {}), ...(fixture ? { fixture } : {}) }];
    });
    let mapped = linkCounterSupports(collect(baseline), items ?? []);
    const guideScale = estimatedGuideScale(baseline, image, split, mapped, items ?? []);
    const unit = guideScale?.unit ?? baseline;
    if (guideScale && items?.some(item => !item.symbol && /台灯|桌灯|table lamp/i.test(item.category))) {
        wallConflicts.length = 0;
        mapped = linkCounterSupports(collect(unit), items ?? []);
    }
    // Keep the original indices. A sink and its enclosing counter can share
    // a footprint but own different pixels and independent inventory labels.
    for (const part of mapped) {
        if (!part.fixture || part.supportIndex !== undefined) continue;
        part.backEdge ??= wallBackEdge(part.footprint, split, image, unit);
    }
    for (const part of mapped) {
        if (part.supportIndex === undefined || part.backEdge !== undefined) continue;
        const ids = part.supportIndices ?? [part.supportIndex];
        // A sink often backs directly onto the window over its counter.
        part.backEdge = insertBackEdge(part, mapped.filter(s => ids.includes(s.guideIndex)),
            split.filter(s => s.kind === "wall" || s.kind === "window"), image, unit);
    }
    const tables = mapped.filter(({ kind, guideIndex }) => ["table", "side-table", "coffee-table", "tv-console"].includes(kind)
        || (kind === "low-cabinet" && items && furnitureRole(items[guideIndex]) === "nightstand"));
    const furniture = mapped.flatMap((item): GuideFurniture[] => {
        // Without a continuous supporting surface the mark remains available
        // to the generator; don't suspend an appliance in empty space.
        if ((item.fixture === "sink" || item.fixture === "basin" || item.fixture === "hob")
            && item.supportIndex === undefined) return [];
        if (item.kind === "low-cabinet" || item.kind === "tall-cabinet" || item.kind === "tv-console") {
            const manualFront = /图[纸面]([上下左右]{1,2})/.exec(items?.[item.guideIndex]?.orientation ?? "")?.[1];
            const backEdge = (manualFront ? withFurnitureFront(item, manualFront, image).backEdge : item.backEdge)
                ?? wallBackEdge(item.footprint, split, image, unit);
            const frontEdge = backEdge === undefined ? undefined : (backEdge + 2) % 4;
            return [{ ...item, cabinetFrontEdge: frontEdge }];
        }
        if (item.kind === "bed" && item.shape === "polygon" && item.backEdge === undefined) {
            return [{ ...item, backEdge: wallBackEdge(item.footprint, split, image, unit, true) }];
        }
        if (item.kind !== "other" || item.fixture) return [item];
        const center = footprintCenter(item.footprint);
        const supports = tables.filter((table) => pointInPlanPolygon(center, perspectiveFootprint(table), 0.00001));
        if (supports.length !== 1) return [];
        const [support] = supports;
        return [{ ...item, lampBase: furnitureGuideHeight(support.kind, perspectiveFootprint(support), image, unit) }];
    });
    return { boundaries: split, furniture, ...(guideScale ? { guideScale } : {}), ...(wallConflicts.length ? { wallConflicts } : {}) };
}
