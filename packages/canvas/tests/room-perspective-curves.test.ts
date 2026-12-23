import { expect, test } from "vitest";
import type { RoomPoint } from "../../../apps/canvas-demo/src/room-location";
import { isConvexGuideQuad, roundedGuideFootprint } from "../../../apps/canvas-demo/src/room-perspective-curves";

const image = { width: 1600, height: 400 };
const px = (x: number, y: number): RoomPoint => ({ x: x / image.width, y: y / image.height });
const rect = [px(500, 100), px(700, 100), px(700, 180), px(500, 180)];
const distance = (p: RoomPoint, q: RoomPoint) => Math.hypot((p.x - q.x) * image.width, (p.y - q.y) * image.height);

test("rounding stays circular in plan pixels and leaves the inventory outline untouched", () => {
    const saved = rect.map(p => ({ ...p }));
    const rounded = roundedGuideFootprint(rect, image, 20);
    expect(rounded).toHaveLength(20);
    expect(rect).toEqual(saved);
    const centers = [px(520, 120), px(680, 120), px(680, 160), px(520, 160)];
    rounded.forEach((p, i) => expect(distance(p, centers[Math.floor(i / 5)])).toBeCloseTo(20, 8));
    expect(distance(rounded[0], px(500, 120))).toBeCloseTo(0);
    expect(distance(rounded[4], px(520, 100))).toBeCloseTo(0);
});

test("rotating in pixels or reversing the winding preserves the shape and vertex order", () => {
    const turn = (p: RoomPoint) => {
        const x = p.x * image.width - 600, y = p.y * image.height - 140;
        return px(600 + 0.8 * x - 0.6 * y, 140 + 0.6 * x + 0.8 * y);
    };
    const original = roundedGuideFootprint(rect, image, 12);
    const rotated = roundedGuideFootprint(rect.map(turn), image, 12);
    const reversed = roundedGuideFootprint([...rect].reverse(), image, 12);
    original.forEach((p, i) => {
        expect(distance(rotated[i], turn(p))).toBeCloseTo(0, 8);
        expect(distance(reversed[original.length - 1 - i], p)).toBeCloseTo(0, 8);
    });
});

test("large radii leave straight spans and compatible cap rings on a skewed cushion", () => {
    const shape = [px(500, 100), px(650, 120), px(690, 146), px(510, 144)];
    const rounded = roundedGuideFootprint(shape, image, 1000);
    expect(rounded).toHaveLength(20);
    expect(roundedGuideFootprint(shape, image, 3)).toHaveLength(rounded.length);
    shape.forEach((p, i) => {
        const q = shape[(i + 1) % 4], start = rounded[i * 5 + 4], end = rounded[(i * 5 + 5) % rounded.length];
        expect(distance(p, start) + distance(start, end) + distance(end, q)).toBeCloseTo(distance(p, q), 8);
        expect(distance(start, end)).toBeGreaterThan(0.09 * distance(p, q));
    });
});

test("invalid, crossed, concave, degenerate and non-quad outlines retain their original geometry", () => {
    const [a, b, c, d] = rect;
    for (const points of [[], [a, b, c], [...rect, a], [a, b, d, c], [a, b, px(550, 120), d],
        [a, a, c, d], [a, px(600, 100), b, d], [a, b, px(NaN, 5), d]]) {
        expect(isConvexGuideQuad(points)).toBe(false);
        expect(roundedGuideFootprint(points, image, 8)).toBe(points);
    }
    for (const n of [0, -1, Infinity, NaN]) {
        expect(roundedGuideFootprint(rect, image, n)).toBe(rect);
        expect(roundedGuideFootprint(rect, { ...image, width: n }, 8)).toBe(rect);
        expect(roundedGuideFootprint(rect, { ...image, height: n }, 8)).toBe(rect);
    }
});
