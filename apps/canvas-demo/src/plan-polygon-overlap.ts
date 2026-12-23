import polygonClipping, { type Polygon, type Ring } from "polygon-clipping";
import type { RoomPoint } from "./room-location";

export const toPolygon = (points: RoomPoint[]): Polygon => [points.map(({ x, y }) => [x, y])];

export function ringArea(ring: Ring) {
    return Math.abs(ring.reduce((sum, [x, y], index) => {
        const [nextX, nextY] = ring[(index + 1) % ring.length];
        return sum + x * nextY - y * nextX;
    }, 0)) / 2;
}

export function intersectionArea(first: Polygon, second: Polygon) {
    return polygonClipping.intersection(first, second).reduce((sum, [outer, ...holes]) =>
        sum + ringArea(outer) - holes.reduce((area, hole) => area + ringArea(hole), 0), 0);
}

export function roomOutlineOverlap(first: RoomPoint[], second: RoomPoint[]) {
    const a = toPolygon(first), b = toPolygon(second);
    const overlap = intersectionArea(a, b);
    return overlap / (ringArea(a[0]) + ringArea(b[0]) - overlap);
}

export function replacesCornersWithBox(original: RoomPoint[], proposed: RoomPoint[]) {
    if (proposed.length !== 4) return false;
    const xs = proposed.map(({ x }) => x), ys = proposed.map(({ y }) => y);
    const boxArea = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    const before = toPolygon(original), after = toPolygon(proposed);
    const originalArea = ringArea(before[0]), afterArea = ringArea(after[0]);
    return original.length > 4 && afterArea >= boxArea * 0.98 && afterArea > originalArea * 1.04
        && intersectionArea(before, after) >= originalArea * 0.94;
}
