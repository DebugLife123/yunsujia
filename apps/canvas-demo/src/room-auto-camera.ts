import { planDistance, planInterpolate, pointInPlanPolygon, projectToSegment, segmentIntersection } from "./floor-plan-editor/layout";
import type { InteriorRoomLayoutResult } from "./interior-room-layout";
import type { RoomFrame } from "./room-camera-frame";
import { roomLocationBounds, type RoomCamera, type RoomLocation, type RoomPoint } from "./room-location";
import { measureRoomView } from "./room-perspective";
import { roomFurnitureGuideGeometry } from "./room-perspective-guide-geometry";

// The recognizer occasionally aims into an open area with no visible structure.
// Only propose a different first view when a wall can be seen along with the
// furniture. Never turn a saved view or a plan arrow during guide rendering.
export function chooseFirstRoomCamera(layout: InteriorRoomLayoutResult, location: RoomLocation, image: RoomFrame,
    frame: RoomFrame, clearFloor: (point: RoomPoint, radius: number) => boolean) {
    const { camera, furniturePlan, structureEdges } = layout;
    if (location.origin !== "ai" || camera.origin !== "ai" || !layout.perspective || !structureEdges?.length
        || !furniturePlan.length || furniturePlan.length > 40 || location.points.length > 64) return layout;
    // A view through a doorway or toward an adjacent window can be correct
    // even if this room has no front wall. Leave those views alone.
    const edges = layout.perspective.boundaries;
    if (!edges.length || edges.some(e => e.kind !== "wall") || structureEdges.some(e => e.kind !== "wall")
        || layout.perspective.panelFaces?.length) return layout;
    const px = (p: RoomPoint) => ({ x: p.x * image.width, y: p.y * image.height });
    const norm = (p: RoomPoint) => ({ x: p.x / image.width, y: p.y / image.height });
    const polygon = location.points.map(px);
    const { left, right, top, bottom } = roomLocationBounds({ points: polygon });
    const span = Math.min(right - left, bottom - top);
    // Aim only at walls present in both the inventory and the actual projection.
    // Normalize end order so tracing a wall in reverse won't change the camera.
    const walls = edges.map(e => ({ a: px(e.from), b: px(e.to) }));
    const targets = walls.flatMap(({ a, b }) => {
        const length = planDistance(a, b);
        if (length < 0.5 * span || Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) >= 1) return [];
        if (!structureEdges.some(e => [a, b].every(p => planDistance(p, projectToSegment(p, px(e.from), px(e.to)).point) < 1))) return [];
        const vertical = Math.abs(a.x - b.x) < 1;
        if (vertical ? a.y > b.y : a.x > b.x) [a, b] = [b, a];
        const range = vertical ? right - left : bottom - top;
        const direction = vertical ? Math.sign(a.x + b.x - left - right) : Math.sign(a.y + b.y - top - bottom);
        return direction ? [{ a, b, vertical, range, direction, length }] : [];
    }).sort((a, b) => b.length - a.length || a.a.y - b.a.y || a.a.x - b.a.x).slice(0, 3);
    if (!targets.length || span < 90) return layout;
    const geometry = roomFurnitureGuideGeometry(furniturePlan, location, image, edges);
    if (geometry.wallConflicts?.length || geometry.furniture.length !== furniturePlan.length) return layout;
    const furniture = geometry.furniture.filter(f => f.kind !== "rug");
    if (!furniture.length) return layout;
    const original = measureRoomView(location, camera, geometry, image, frame);
    if (original?.visibleStructure) return layout;
    const evaluate = (view: ReturnType<typeof measureRoomView>) => {
        let count = 0, score = 0;
        if (view) for (const item of furniture) {
            const visible = view.visibleFurniture.get(item.guideIndex);
            if (!visible || visible.pixels < view.pixelCount * 0.0008) continue;
            count++;
            // A cropped corner should not win over a complete seat. A nearby
            // object filling most of the frame should not dominate the score.
            const area = visible.pixels / view.pixelCount;
            score += Math.min(1, Math.sqrt(area / 0.012)) * (visible.croppedEdges?.length ? 0.6 : 1);
            if (area > 0.35) score -= 1;
        }
        return { count, score };
    };
    const baseline = evaluate(original);
    const occupied = furniture.map(item => item.footprint.map(px));
    const clearance = span * 0.06;
    const safe = (start: RoomPoint, end: RoomPoint, aim: RoomPoint) =>
        pointInPlanPolygon(start, polygon, 0) && pointInPlanPolygon(end, polygon, 0)
        && !polygon.some((p, i) => segmentIntersection(start, end, p, polygon[(i + 1) % polygon.length]))
        // The arrow ends inside the selection. Check the remaining line of
        // sight up to the wall face too, without hitting the target itself.
        && !walls.some(({ a, b }) => planDistance(start, projectToSegment(start, a, b).point) < clearance
            || segmentIntersection(start, planInterpolate(aim, end, 0.001), a, b))
        && !occupied.some(ring => pointInPlanPolygon(start, ring, clearance))
        && clearFloor(start, clearance);
    let best: { camera: RoomCamera; score: number } | undefined;
    let attempts = 0;
    // Try every wall and both off-centre axes before moving closer.
    search: for (const fraction of [0.93, 0.84, 0.75, 0.66, 0.57]) {
        for (const t of [0.5, 0.35, 0.65]) {
            for (const { a, b, vertical, range, direction } of targets) {
                const aim = planInterpolate(a, b, t);
                const at = (depth: number) => vertical ? { x: aim.x - direction * depth, y: aim.y }
                    : { x: aim.x, y: aim.y - direction * depth };
                const end = at(span * 0.2);
                const start = at(fraction * range);
                if (!safe(start, end, aim)) continue;
                const candidate: RoomCamera = { origin: "ai", start: norm(start), end: norm(end) };
                const view = measureRoomView(location, candidate, geometry, image, frame);
                attempts++;
                if (view && view.structureShare >= 0.05) {
                    const { count, score } = evaluate(view);
                    const merit = score + Math.min(0.3, view.structureShare) - Math.abs(t - 0.5);
                    if (count >= Math.max(1, baseline.count) && score >= baseline.score * 0.9
                        && (!best || merit > best.score)) best = { camera: candidate, score: merit };
                }
                if (attempts >= 9) break search;
            }
        }
    }
    return best ? { ...layout, camera: best.camera, landmarks: {} } : layout;
}
