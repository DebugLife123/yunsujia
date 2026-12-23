import { expect, test } from "vitest";
import { doorSwingSamples } from "../../../apps/canvas-demo/src/room-swing-evidence";

const width = 460, height = 400;
const corners = [{ x: 60, y: 120 }, { x: 380, y: 120 }, { x: 380, y: 380 }, { x: 60, y: 380 }];
type Plan = { hinge?: "left" | "right"; outward?: boolean; reverse?: boolean; arc?: boolean; leaf?: boolean; latch?: boolean;
    rail?: boolean; jambs?: boolean; colored?: boolean; radius?: number; cabinet?: boolean };

// Door jambs are 76 pixels apart on the top edge of a non-square image.
function samples({ hinge = "left", outward, reverse, arc = true, leaf = true, latch, rail, jambs = true, colored,
    radius = 76, cabinet }: Plan = {}) {
    const data = new Uint8ClampedArray(width * height * 4);
    const [left, right] = [150, 226];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const u = hinge === "left" ? x - left : right - x;
        const v = outward ? 120 - y : y - 120;
        const swept = arc && u >= 0 && v >= 0 && Math.abs(Math.hypot(u, v) - radius) < 0.8;
        const panel = leaf && Math.abs(u) <= 1 && v >= 0 && v <= 76;
        const cover = latch ? 5 : 0;
        const wall = jambs && (x <= left + cover || x >= right - cover) && y >= 110 && y <= 120;
        const frame = rail && (y === 115 || y === 119);
        const crossing = cabinet && u > 0 && v > 0 && u + v === 76;
        const light = wall || frame || crossing ? 32 : panel ? 105 : swept ? 194 : 230;
        const index = 4 * (y * width + x);
        data[index] = colored && (panel || swept) ? 240 : light;
        data[index + 1] = data[index + 2] = colored && (panel || swept) ? 56 : light;
        data[index + 3] = 255;
    }
    return doorSwingSamples(data, width, height, reverse ? [...corners].reverse() : corners, 260, reverse ? -1 : 1);
}

test("a neutral leaf and faint quarter arc locate the jambs, not the extended panel", () => {
    for (const hinge of ["left", "right"] as const) for (const outward of [true, false]) {
        const hints = samples({ hinge, outward });
        expect(hints).toHaveLength(1);
        const [door] = hints;
        expect(door.kind).toBe("swing");
        expect(Math.abs(door.from.x * width - 150)).toBeLessThanOrEqual(1);
        expect(Math.abs(door.to.x * width - 226)).toBeLessThanOrEqual(1);
        expect(door.from.y * height).toBeCloseTo(120);
        expect(door.to.y * height).toBeCloseTo(120);
    }
});

test("reversing the outline preserves the same normalized span in edge order", () => {
    const [door] = samples();
    expect(samples({ reverse: true })).toEqual([{ kind: "swing", from: door.to, to: door.from }]);
});

test("small frame marks at both jambs do not truncate a measured swing", () => {
    const [door] = samples({ latch: true });
    expect(Math.abs(door.from.x * width - 150)).toBeLessThanOrEqual(1);
    expect(Math.abs(door.to.x * width - 226)).toBeLessThanOrEqual(1);
});

test("a floor gap, a single leaf, an isolated arc and a cabinet diagonal are insufficient", () => {
    expect(samples({ leaf: false, arc: false })).toEqual([]);
    expect(samples({ arc: false })).toEqual([]);
    expect(samples({ leaf: false })).toEqual([]);
    expect(samples({ arc: false, cabinet: true })).toEqual([]);
});

test("require an opening with two jambs, a matching radius and neutral drawing strokes", () => {
    expect(samples({ jambs: false })).toEqual([]);
    expect(samples({ radius: 58 })).toEqual([]);
    expect(samples({ colored: true })).toEqual([]);
});

test("an outward casement arc with continuous window rails cannot become a door", () => {
    expect(samples({ rail: true, outward: true })).toEqual([]);
});
