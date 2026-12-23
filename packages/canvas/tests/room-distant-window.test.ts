import { expect, test } from "vitest";
import { distantWindowTracks } from "../../../apps/canvas-demo/src/room-distant-window";

// An asymmetric strip makes accidental transposition or reversal visible.
const width = 360, height = 248;
const sample = (ink: (x: number, y: number) => number, scale = 1, reverse = false) => {
    const w = width * scale, h = height * scale;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (w * y + x) * 4;
        const gray = ink(Math.floor((reverse ? w - x - 1 : x) / scale), Math.floor(y / scale));
        data.fill(gray, i, i + 3);
    }
    return distantWindowTracks(data, w, h, 360 * scale);
};
const band = (highlights: number[]) => (x: number, y: number) => {
    if (y < 135 || y > 159) return 245;
    if (x <= 41 || x >= 302) return 120;
    if (y === 135 || y === 159) return 50;
    return highlights.includes(y) ? 230 : 174;
};

test("two channels in a filled window strip retain their jambs in either direction and at larger scale", () => {
    for (const scale of [1, 2]) for (const reverse of [false, true]) {
        const result = sample(band([145, 149]), scale, reverse);
        expect(result).toHaveLength(1);
        const [track] = result;
        expect(Math.floor(track.depth / scale)).toBe(135);
        expect(Math.floor(track.start / scale)).toBe(reverse ? width - 1 - 302 : 41);
        expect(Math.floor(track.end / scale)).toBe(reverse ? width - 1 - 41 : 302);
    }
});

test("parallel linework needs four equally spaced rails and both end caps", () => {
    const lines = (rows: number[], left: boolean, right: boolean) => sample((x, y) => {
        if (x < 44 || x > 289 || y < 126 || y > 150) return 255;
        return (left && x === 44 || right && x === 289 || rows.includes(y)) ? 42 : 255;
    });
    const frame = [126, 134, 142, 150];
    expect(lines(frame, true, true)).toEqual([{ depth: 126, start: 44, end: 289 }]);
    expect(lines(frame, true, false)).toEqual([]);
    expect(lines(frame, false, true)).toEqual([]);
    expect(lines([126, 129, 147, 150], true, true)).toEqual([]);
    expect(lines([126, 150], true, true)).toEqual([]);
    expect(lines([126], true, true)).toEqual([]);
});

test("uniform wall fill, a single highlight and a wide white band do not yield a window", () => {
    expect(sample(band([]))).toEqual([]);
    expect(sample(band([147]))).toEqual([]);
    expect(sample(band([145, 146, 147, 148, 149]))).toEqual([]);
    expect(sample((_, y) => y >= 124 && y <= 155 ? 122 : 250)).toEqual([]);
});

test("distant detection excludes nearby windows, shelves and subdivided cabinet fronts", () => {
    const near = band([145, 149]);
    expect(sample((x, y) => near(x, y + 120))).toEqual([]);
    expect(sample((x, y) => y >= 126 && y <= 156 && (x <= 40 || x >= 322 || y % 6 === 0) ? 50 : 252)).toEqual([]);
    expect(sample((x, y) => y >= 110 && y <= 169 && (y === 110 || y === 169 || x % 46 === 0) ? 35 : 252)).toEqual([]);
});
