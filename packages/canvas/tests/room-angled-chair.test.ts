import { expect, test } from "vitest";
import { angledChairSamples } from "../../../apps/canvas-demo/src/room-angled-chair";

function plan(angle: number, options: { noBack?: boolean; arms?: number; gap?: boolean; clipped?: boolean; fill?: number } = {}) {
    const width = 400, height = 330;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const pixels = [{ x: 20, y: 20 }, { x: 380, y: 20 }, { x: 380, y: 310 }, { x: 20, y: 310 }];
    if (options.clipped) pixels.splice(2, 0, { x: 380, y: 140 }, { x: 216, y: 140 }, { x: 216, y: 148 }, { x: 380, y: 148 });
    const c = Math.cos(angle * Math.PI / 180), s = Math.sin(angle * Math.PI / 180);
    for (let y = 105; y <= 225; y++) for (let x = 140; x <= 260; x++) {
        const u = (x - 200) * c + (y - 165) * s, v = (y - 165) * c - (x - 200) * s;
        if (Math.abs(u) > 34 || Math.abs(v) > 37) continue;
        const edge = Math.abs(u) >= 32 || v >= 35 || (!options.gap && v <= -35);
        const arm = (options.arms ?? 2) >= (u < 0 ? 1 : 2) && Math.abs(Math.abs(u) - 24) < 1.1 && v >= -35 && v <= 13;
        const seam = !options.noBack && Math.abs(v - 22) < 1.1 && Math.abs(u) < 26;
        const index = 4 * (y * width + x);
        data[index] = data[index + 1] = data[index + 2] = edge || arm ? 65 : seam ? 196 : options.fill ?? 255;
    }
    return angledChairSamples(data, width, height, pixels, 290);
}

test("the chair retains its rotated corners and the unique back edge", () => {
    for (const [angle, back] of [[45, 2], [135, 3], [225, 0], [315, 1]]) {
        const samples = plan(angle);
        expect(samples).toHaveLength(1);
        const { footprint, backEdge } = samples[0];
        expect(backEdge).toBe(back);
        expect(footprint).toHaveLength(4);
        for (const { x, y } of footprint) {
            expect(Math.abs(Math.hypot(x * 400 - 200, y * 330 - 165) - 50)).toBeLessThan(2);
        }
    }
});

test("plain boxes, missing arms or seams, and open frames are ignored", () => {
    expect(plan(45, { arms: 0, noBack: true })).toEqual([]);
    expect(plan(45, { arms: 1 })).toEqual([]);
    expect(plan(45, { noBack: true })).toEqual([]);
    expect(plan(45, { noBack: true, fill: 207 })).toEqual([]);
    expect(plan(45, { gap: true })).toEqual([]);
});

test("axis-aligned symbols and a chair outside the room are ignored", () => {
    expect(plan(0)).toEqual([]);
    expect(plan(45, { clipped: true })).toEqual([]);
});
