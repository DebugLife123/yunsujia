import { expect, test } from "vitest";
import { seatOutlineSamples } from "../../../apps/canvas-demo/src/room-upholstery-evidence";

function plan(options: { vertical?: boolean; reverse?: boolean; fill?: number; skipArm?: boolean;
    seams?: number[]; through?: boolean; gap?: boolean; noBack?: boolean; clipped?: boolean } = {}) {
    const width = options.vertical ? 300 : 450, height = options.vertical ? 450 : 300;
    const xy = (x: number, y: number) => options.vertical ? { x: y, y: x } : { x, y };
    const pixels = [xy(10, 10), xy(440, 10), xy(440, 290), xy(10, 290)];
    if (options.clipped) pixels.splice(2, 0, xy(440, 135), xy(276, 135), xy(276, 146), xy(440, 146));
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    function line(left: number, top: number, right: number, bottom: number, value: number) {
        for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
            const p = xy(i, options.reverse ? 280 - j : j);
            const index = (p.y * width + p.x) * 4;
            data[index] = data[index + 1] = data[index + 2] = value;
        }
    }
    line(0, 0, 449, 299, options.fill ?? 246);
    // Black rectangle with narrow end rectangles and lighter seat seams.
    for (const x of [120, 130, 310, 320]) {
        if (!options.skipArm || x !== 310) line(x, 100, x, 180, 120);
    }
    line(120, 100, 320, 100, 110);
    if (!options.gap) line(120, 180, 320, 180, 110);
    if (!options.noBack) line(131, 162, 309, 162, 207);
    for (const x of options.seams ?? [220]) line(x, 101, x, options.through ? 179 : 161, 213);
    return seatOutlineSamples(data, width, height, pixels, 280).map(({ kind, from, to, backEdge }) =>
        [kind, Math.round(from.x * width), Math.round(from.y * height), Math.round(to.x * width), Math.round(to.y * height), backEdge]);
}

test("a pair of matching armrests and a terminating seat seam give the full outer box", () => {
    expect(plan()).toEqual([["seat-outline", 120, 100, 320, 180, 2]]);
    expect(plan({ reverse: true })).toEqual([["seat-outline", 120, 100, 320, 180, 0]]);
    expect(plan({ vertical: true })).toEqual([["seat-outline", 100, 120, 180, 320, 1]]);
    expect(plan({ vertical: true, reverse: true, seams: [190, 250] })).toEqual([["seat-outline", 100, 120, 180, 320, 3]]);
});

test("walls, incomplete caps and unsegmented cabinets provide no upholstery hint", () => {
    expect(plan({ skipArm: true })).toEqual([]);
    expect(plan({ noBack: true })).toEqual([]);
    expect(plan({ gap: true })).toEqual([]);
    expect(plan({ seams: [] })).toEqual([]);
    expect(plan({ through: true })).toEqual([]);
    expect(plan({ seams: [165, 205, 245, 285], through: true })).toEqual([]);
});

test("avoid guessing on weak contrast, uneven dividers or an excluded part of an irregular room", () => {
    expect(plan({ fill: 224 })).toEqual([]);
    expect(plan({ seams: [161] })).toEqual([]);
    expect(plan({ clipped: true })).toEqual([]);
});
