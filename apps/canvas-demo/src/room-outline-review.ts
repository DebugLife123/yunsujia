import { canvasFetch } from "./hosted";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { toPolygon, ringArea, intersectionArea } from "./plan-polygon-overlap";
export { roomOutlineOverlap } from "./plan-polygon-overlap";
import type { InteriorRoomSuggestion, RoomGapReviewTarget, RoomOutlineReviewTarget, RoomReviewResult } from "./interior-room-detection-ai";
import { normalizeRoomPolygon, roomLocationBounds, type RoomLocationBounds, type RoomPoint } from "./room-location";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { hasPlanWallStroke, readPlanRaster, snapRoomOutline, uncoveredPlanAreas, type PlanRaster, type UncoveredPlanArea } from "./room-detection-raster";

type LocatedRoom = { index: number; room: InteriorRoomSuggestion; points: RoomPoint[]; bounds: RoomLocationBounds; polygon: Polygon; area: number };

const roomBoundsPolygon = ({ left, right, top, bottom }: RoomLocationBounds) =>
    toPolygon([{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]);

function alignRoomWithWalls(points: RoomPoint[], raster: PlanRaster | undefined, rooms: InteriorRoomSuggestion[], index: number) {
    const aligned = raster && snapRoomOutline(points, raster);
    if (!aligned) return points;
    const prior = toPolygon(points);
    const candidate = toPolygon(aligned);
    const area = ringArea(prior[0]);
    if (Math.abs(ringArea(candidate[0]) - area) > area * 0.15) return points;
    const crossesNeighbor = rooms.some((other, neighborIndex) => {
        if (neighborIndex === index || !other.points) return false;
        const neighbor = toPolygon(other.points);
        const overlap = intersectionArea(candidate, neighbor);
        const smallerArea = Math.min(area, ringArea(neighbor[0]));
        return overlap > smallerArea * 0.08 && overlap > intersectionArea(prior, neighbor) + smallerArea * 0.03;
    });
    return crossesNeighbor ? points : aligned;
}

function isRectangle(points: RoomPoint[], { left, right, top, bottom }: RoomLocationBounds) {
    if (right <= left || bottom <= top) return false;
    const dx = (right - left) * 0.008, dy = (bottom - top) * 0.008;
    return points.every((start, index) => {
        const end = points[(index + 1) % points.length];
        return [left, right].some((x) => Math.abs(start.x - x) <= dx && Math.abs(end.x - x) <= dx)
            || [top, bottom].some((y) => Math.abs(start.y - y) <= dy && Math.abs(end.y - y) <= dy);
    });
}

function simpleOutline(result: MultiPolygon) {
    if (result.length !== 1 || result[0].length !== 1) return;
    return normalizeRoomPolygon(result[0][0].map(([x, y]) => ({ x, y })));
}

function overlaps(room: LocatedRoom, rooms: LocatedRoom[]) {
    return rooms.filter((other) => other.index !== room.index).flatMap((other) => {
        if (other.bounds.right <= room.bounds.left || other.bounds.left >= room.bounds.right
            || other.bounds.bottom <= room.bounds.top || other.bounds.top >= room.bounds.bottom) return [];
        const area = intersectionArea(room.polygon, other.polygon);
        return area >= 0.12 * Math.min(room.area, other.area) ? [{ other, area }] : [];
    });
}

function wallSupportedCorners(room: LocatedRoom, neighbors: ReturnType<typeof overlaps>, raster: PlanRaster) {
    if (!isRectangle(room.points, room.bounds)) return;
    const { left, right, top, bottom } = room.bounds;
    const slopX = (right - left) * 0.055, slopY = (bottom - top) * 0.055;
    const cutouts = neighbors.flatMap(({ other, area }) => {
        if (other.room.name === room.room.name || area < other.area * 0.75 || area < room.area * 0.045
            || area > room.area * 0.42 || !isRectangle(other.points, other.bounds)) return [];
        const box = other.bounds;
        const atLeft = box.left <= left + slopX && box.right < right - slopX;
        const atRight = box.right >= right - slopX && box.left > left + slopX;
        const atTop = box.top <= top + slopY && box.bottom < bottom - slopY;
        const atBottom = box.bottom >= bottom - slopY && box.top > top + slopY;
        if (atLeft === atRight || atTop === atBottom) return [];
        const x1 = atLeft ? left : box.left, x2 = atRight ? right : box.right;
        const y1 = atTop ? top : box.top, y2 = atBottom ? bottom : box.bottom;
        const corner = { x: atLeft ? x2 : x1, y: atTop ? y2 : y1 };
        if (!hasPlanWallStroke(corner, { x: atLeft ? x1 : x2, y: corner.y }, raster)
            || !hasPlanWallStroke(corner, { x: corner.x, y: atTop ? y1 : y2 }, raster)) return [];
        return [roomBoundsPolygon({ left: x1, right: x2, top: y1, bottom: y2 })];
    });
    if (!cutouts.length) return;
    const outline = simpleOutline(polygonClipping.difference(room.polygon, ...cutouts));
    return outline && outline.length > 4 ? outline : undefined;
}

function cropPlan(image: ImageBitmap, { left, right, top, bottom }: RoomLocationBounds, margin: number) {
    const marginX = (right - left) * margin, marginY = (bottom - top) * margin;
    const x = Math.floor(Math.max(0, left - marginX) * image.width);
    const y = Math.floor(Math.max(0, top - marginY) * image.height);
    const width = Math.ceil(Math.min(1, right + marginX) * image.width) - x;
    const height = Math.ceil(Math.min(1, bottom + marginY) * image.height) - y;
    const scale = Math.min(1, 1800 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
    const { width: imageWidth, height: imageHeight } = image;
    const toCrop = (point: RoomPoint) => ({
        x: +((point.x * imageWidth - x) / width).toFixed(4), y: +((point.y * imageHeight - y) / height).toFixed(4),
    });
    const toPlan = (point: RoomPoint) => ({
        x: (x + point.x * width) / imageWidth, y: (y + point.y * height) / imageHeight,
    });
    return { canvas, context, toCrop, toPlan };
}

function reviewCrop(image: ImageBitmap, room: LocatedRoom, nearby: LocatedRoom[]) {
    const neighbors = nearby.slice(0, 4);
    const bounds = roomLocationBounds({ points: [...room.points, ...neighbors.flatMap((other) => other.points)] });
    const crop = cropPlan(image, bounds, 0.45);
    if (!crop) return;
    const { canvas } = crop;
    const points = room.points.map(crop.toCrop);
    // Keep the source wall corners visible. A drawn estimate can look like an actual wall.
    const request: RoomOutlineReviewTarget = {
        index: room.index, name: room.room.name, imageDataUrl: canvas.toDataURL("image/jpeg", 0.93), points,
        neighbors: neighbors.map((other) => ({ index: other.index, name: other.room.name, points: other.points.map(crop.toCrop) })),
    };
    return { request, toPlan: crop.toPlan };
}

function gapCrop(image: ImageBitmap, gap: UncoveredPlanArea, index: number) {
    const { left, top, right, bottom } = gap.bounds;
    const padding = 0.025;
    const crop = cropPlan(image, { left: Math.max(0, left - padding), top: Math.max(0, top - padding),
        right: Math.min(1, right + padding), bottom: Math.min(1, bottom + padding) }, 0.26);
    if (!crop) return;
    const { canvas, context } = crop;
    const point = crop.toCrop(gap.point);
    const radius = Math.max(7, Math.min(canvas.width, canvas.height) * 0.025);
    context.beginPath();
    context.arc(point.x * canvas.width, point.y * canvas.height, radius, 0, Math.PI * 2);
    context.strokeStyle = "#c2410c";
    context.lineWidth = 3;
    context.stroke();
    const request: RoomGapReviewTarget = { index, point, imageDataUrl: canvas.toDataURL("image/jpeg", 0.93) };
    return { request, gap, toPlan: crop.toPlan };
}

function isGenericRoomName(name: string) {
    return /^(?:(?:左|右|上|下|中){1,3}(?:卧|卫|房|阳|厅)|主卧|次卧|卧室|书房|客卫|卫生间|客厅|阳台|休闲区|衣帽间|其他|房间[\s\d]*)$/u.test(name.trim());
}

async function requestReview(input: { targets: RoomOutlineReviewTarget[] } | { gaps: RoomGapReviewTarget[] }, signal: AbortSignal) {
    const response = await canvasFetch("/api/ai/refine-room-outlines", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal,
    });
    if (response.ok) return await response.json() as RoomReviewResult;
}

export type RoomOutlineReviewCache = { results: Map<string, RoomReviewResult>; incomplete: string[] };
const reviewWaitMs = 25_000;

export async function reviewRoomOutlines(image: Blob, suggestions: InteriorRoomSuggestion[], signal: AbortSignal,
    onReview: (done: number, total: number) => void, cache: RoomOutlineReviewCache = { results: new Map(), incomplete: [] }) {
    const resolved = suggestions.slice();
    const discarded = new Set<number>();
    cache.incomplete = [];
    try {
        signal.throwIfAborted();
        const rooms = suggestions.flatMap((room, index): LocatedRoom[] => {
            const { points } = room;
            if (!points?.length || points.length > 32) return [];
            const polygon = toPolygon(points);
            return [{ index, room, points, bounds: roomLocationBounds({ points }), polygon, area: ringArea(polygon[0]) }];
        });
        const checks = rooms.flatMap((room) => {
            const neighbors = overlaps(room, rooms);
            const rectangle = isRectangle(room.points, room.bounds);
            const nearby = neighbors.map(({ other }) => other);
            const margin = Math.min(room.bounds.right - room.bounds.left, room.bounds.bottom - room.bounds.top) * 0.4;
            for (const other of rooms) {
                if (room.index === other.index || nearby.includes(other) || other.room.name !== room.room.name) continue;
                const dx = Math.max(room.bounds.left - other.bounds.right, other.bounds.left - room.bounds.right, 0);
                const dy = Math.max(room.bounds.top - other.bounds.bottom, other.bounds.top - room.bounds.bottom, 0);
                if (Math.hypot(dx, dy) <= margin) nearby.push(other);
            }
            const hasConflict = nearby.length > 0;
            const guessedName = isGenericRoomName(room.room.name);
            const checkShape = rectangle || room.points.length === 4 || room.room.outlineKind === "rectangle";
            const priority = (hasConflict ? 10 : 0) + (guessedName ? 2 : 0) + (checkShape ? 4 : 0)
                + (room.room.outlineKind === "uncertain" || rectangle && room.room.outlineKind === "polygon" ? 3 : 0)
                + (rectangle && room.room.type === "卧室" ? 1 : 0);
            return priority ? [{ room, priority, nearby }] : [];
        }).sort((a, b) => b.priority - a.priority || b.room.area - a.room.area);

        const imageBitmap = await createImageBitmap(image);
        try {
            signal.throwIfAborted();
            const raster = readPlanRaster(imageBitmap);
            if (raster) {
                for (const room of rooms) {
                    const current = resolved[room.index];
                    if (!current.points) continue;
                    const inset = wallSupportedCorners(room, overlaps(room, rooms), raster);
                    const points = alignRoomWithWalls(inset ?? current.points, raster, resolved, room.index);
                    if (points !== current.points) resolved[room.index] = { ...current, points, ...(inset ? { outlineKind: "polygon" } : {}) };
                }
            }
            const gaps = raster ? uncoveredPlanAreas(raster, resolved.flatMap(({ points }) => points ? [points] : [])) : [];
            const roomCrops = checks.flatMap((entry) => {
                const crop = reviewCrop(imageBitmap, entry.room, entry.nearby);
                return crop ? [{ ...entry, ...crop }] : [];
            });
            const gapCrops = gaps.flatMap((gap, index) => {
                const crop = gapCrop(imageBitmap, gap, index);
                return crop ? [crop] : [];
            });
            if (!roomCrops.length && !gapCrops.length) return resolved;
            // A review deadline returns the successful subset. Leaving the plan cancels the whole operation.
            const reviewSignal = AbortSignal.any([signal, AbortSignal.timeout(reviewWaitMs)]);
            const review = async (key: string, input: Parameters<typeof requestReview>[0]) => {
                const result = await requestReview(input, reviewSignal).catch(() => undefined);
                signal.throwIfAborted();
                if (result) cache.results.set(key, result);
            };
            const pending = roomCrops.filter(({ request }) => !cache.results.has(String(request.index)));
            let next = 0, done = roomCrops.length - pending.length;
            onReview(done, roomCrops.length);
            const runWorker = async () => {
                while (next < pending.length && !reviewSignal.aborted) {
                    const { request } = pending[next++];
                    await review(String(request.index), { targets: [request] });
                    if (!reviewSignal.aborted) onReview(++done, roomCrops.length);
                }
            };
            const jobs = Array.from({ length: Math.min(3, pending.length) }, runWorker);
            if (gapCrops.length && !cache.results.has("gaps")) jobs.push(review("gaps", { gaps: gapCrops.map(({ request }) => request) }));
            await Promise.all(jobs);
            signal.throwIfAborted();
            for (const { request } of roomCrops) {
                if (cache.results.has(String(request.index))) continue;
                cache.incomplete.push(request.name);
                resolved[request.index] = { ...resolved[request.index], outlineKind: "uncertain" };
            }
            const gapResult = cache.results.get("gaps");
            if (gapCrops.length && !gapResult) cache.incomplete.push("遗漏区域");

            const outlines = roomCrops.flatMap(({ request }) => cache.results.get(String(request.index))?.outlines ?? []);
            for (const outline of outlines) {
                const room = rooms.find((entry) => entry.index === outline.index);
                const other = rooms.find((entry) => entry.index === outline.duplicateOf);
                if (outline.fixtureOnly) discarded.add(outline.index);
                if (room && other && !discarded.has(other.index) && other.index !== room.index && room.room.name === other.room.name
                    && intersectionArea(room.polygon, other.polygon) > Math.min(room.area, other.area) * 0.5) discarded.add(room.index);
            }
            // Apply cut-ins before extensions so a neighboring room's old box doesn't block the corrected wall.
            const proposals = outlines.flatMap((outline) => {
                const entry = roomCrops.find(({ request }) => request.index === outline.index);
                if (!entry || discarded.has(outline.index)) return [];
                const refined = outline.points && normalizeRoomPolygon(outline.points.map(entry.toPlan));
                const ratio = refined ? ringArea(toPolygon(refined)[0]) / entry.room.area : 1;
                return [{ outline, entry, refined, ratio }];
            }).sort((a, b) => a.ratio - b.ratio);
            for (const { outline, entry: { room, toPlan }, refined } of proposals) {
                const current = resolved[room.index];
                const priorPoints = current.points ?? room.points;
                const prior = toPolygon(priorPoints);
                const anchor = outline.label && toPlan(outline.label.point);
                const anchorInRoom = anchor && (pointInPlanPolygon(anchor, priorPoints)
                    || refined && pointInPlanPolygon(anchor, refined));
                const anchorInNeighbor = anchor && rooms.some((other) => other.index !== room.index
                    && !discarded.has(other.index) && pointInPlanPolygon(anchor, resolved[other.index].points ?? other.points));
                const label = anchorInRoom && !anchorInNeighbor ? outline.label : undefined;

                if (refined) {
                    const rectangular = isRectangle(refined, roomLocationBounds({ points: refined }));
                    const polygon = toPolygon(refined);
                    const area = ringArea(polygon[0]);
                    const crossesNeighbor = rooms.some((other) => {
                        if (other.index === room.index || discarded.has(other.index)) return false;
                        const currentPolygon = toPolygon(resolved[other.index].points ?? other.points);
                        const newOverlap = intersectionArea(polygon, currentPolygon);
                        const smallerArea = Math.min(area, ringArea(currentPolygon[0]));
                        return newOverlap > smallerArea * 0.1 && newOverlap > intersectionArea(prior, currentPolygon) + smallerArea * 0.02;
                    });
                    const correctingBox = !rectangular && isRectangle(priorPoints, roomLocationBounds({ points: priorPoints }));
                    if (area >= room.area * (correctingBox ? 0.3 : 0.45) && area <= room.area * (correctingBox ? 2.1 : 1.65)
                        && intersectionArea(prior, polygon) >= Math.min(room.area, area) * 0.65 && !crossesNeighbor
                        && (!rectangular || isRectangle(priorPoints, roomLocationBounds({ points: priorPoints })))) {
                        const points = alignRoomWithWalls(refined, raster, resolved, room.index);
                        resolved[room.index] = { ...current, points, outlineKind: rectangular ? "rectangle" : "polygon" };
                    }
                }
                const finalRoom = resolved[room.index];
                if (label && anchor && pointInPlanPolygon(anchor, finalRoom.points ?? room.points)) {
                    resolved[room.index] = { ...finalRoom, name: label.name, type: label.type };
                }
            }
            for (const addition of gapResult?.additions ?? []) {
                const crop = gapCrops.find(({ request }) => request.index === addition.index);
                if (!crop || !addition.points) continue;
                const points = normalizeRoomPolygon(addition.points.map(crop.toPlan));
                if (!points) continue;
                const { gap } = crop;
                const polygon = toPolygon(points);
                const area = ringArea(polygon[0]);
                if (area < 0.0008 || (!pointInPlanPolygon(gap.point, points)
                    && intersectionArea(polygon, roomBoundsPolygon(gap.bounds)) < area * 0.5)) continue;
                const duplicate = resolved.some(({ points }) => {
                    if (!points) return false;
                    const other = toPolygon(points);
                    return intersectionArea(polygon, other) > Math.min(area, ringArea(other[0])) * 0.22;
                });
                if (duplicate) continue;
                const matching = resolved.findIndex((room) => !room.points && room.name === addition.name);
                const { index, ...suggestion } = addition;
                const room = { ...suggestion, points: alignRoomWithWalls(points, raster, resolved, matching) };
                if (matching >= 0) resolved[matching] = room;
                else resolved.push(room);
            }
        } finally {
            imageBitmap.close();
        }
    } catch {
        signal.throwIfAborted();
        cache.incomplete.push("户型轮廓");
    }
    return resolved.filter((_, index) => !discarded.has(index));
}
