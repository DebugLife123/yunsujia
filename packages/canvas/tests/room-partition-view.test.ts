import { expect, test } from "vitest";
import { adjacentViewEdges } from "../../../apps/canvas-demo/src/room-adjacent-view";
import type { RoomCamera, RoomLocation } from "../../../apps/canvas-demo/src/room-location";
import type { OpeningEdit } from "../../../apps/canvas-demo/src/room-openings";
import type { RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";

type Edge = RoomPerspective["boundaries"][number];

// A loose selection ends at x=500. The measured partition sits at x=540.
// Two separate corridors cross that line, bounded by the end caps of the
// partition and double strokes beyond the selected room on the white plan.
function scan(options: {
    transpose?: boolean; reverse?: boolean; mirror?: boolean; away?: boolean; cad?: boolean;
    omit?: "caps" | "far"; blocked?: boolean; edit?: "remove" | "add"; faint?: "double" | "single";
} = {}) {
    const image = options.transpose ? { width: 680, height: 850 } : { width: 850, height: 680 };
    const across = (x: number) => options.mirror ? 849 - x : x;
    const point = (x: number, y: number) => options.transpose ? { x: y / 680, y: across(x) / 850 } : { x: across(x) / 850, y: y / 680 };
    const location: RoomLocation = {
        origin: options.cad ? "cad" : "ai", floorPlanId: "plan",
        points: [point(130, 180), point(500, 180), point(500, 460), point(130, 460)],
    };
    const camera: RoomCamera = { origin: "ai", start: point(200, 320), end: point(options.away ? 150 : 450, 320) };
    const wall: Edge = { kind: "wall", from: point(540, 190), to: point(540, 440) };
    if (options.reverse) [wall.from, wall.to] = [wall.to, wall.from];
    const geometry: RoomPerspective = { boundaries: [wall], furniture: [] };
    const edits: OpeningEdit[] = options.edit === "remove"
        ? [{ original: { kind: "door", from: point(540, 105), to: point(540, 182) } }]
        : options.edit === "add" ? [{ replacement: { kind: "window", from: point(540, 456), to: point(540, 555) } }] : [];
    const before = structuredClone({ geometry, location, camera, edits });
    const result = adjacentViewEdges(location, camera, geometry, image, { width: 1024, height: 1024 },
        ({ width, height, transform: [a, b, c, d, e, f] }) => {
            const data = new Uint8ClampedArray(width * height * 4).fill(255);
            function ink(left: number, top: number, right: number, bottom: number, tone = 40) {
                for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
                    const u = (options.transpose ? y : across(x)) + 0.5, v = (options.transpose ? across(x) : y) + 0.5;
                    const col = Math.floor(a * u + c * v + e), row = Math.floor(b * u + d * v + f);
                    if (col < 0 || col >= width || row < 0 || row >= height) continue;
                    const offset = 4 * (row * width + col);
                    data.fill(tone, offset, offset + 3);
                }
            }
            for (const x of [540, 554]) ink(x, 182, x + 1, 456);
            if (options.omit !== "caps") for (const y of [182, 456]) ink(520, y - 1, 556, y + 1);
            if (options.omit !== "far") {
                for (const y of [91, 105]) ink(480, y - 1, 640, y + 1);
                for (const y of options.faint === "single" ? [555] : [555, 569]) {
                    ink(480, y - 1, 640, y + 1, options.faint ? 199 : 40);
                }
            }
            if (options.blocked) ink(538, 456, 542, 555);
            return data;
        }, edits);
    expect({ geometry, location, camera, edits }).toEqual(before);
    expect(result.every(e => e.kind === "open" || e.kind === "wall")).toBe(true);
    // Compare intervals in source pixels, independently of traversal direction.
    return result.filter(e => e.kind === "open").map(({ from, to }) =>
        [from, to].map(p => Math.round(680 * (options.transpose ? p.x : p.y))).sort((a, b) => a - b)
    ).sort((a, b) => a[0] - b[0]);
}

test.each([false, true])("only the proven gaps beside a partition are open (transposed=%s)", transpose => {
    const gaps = scan({ transpose });
    expect(gaps).toHaveLength(2);
    expect(gaps[0][0]).toBeLessThan(130);
    expect(gaps[0][1]).toBeGreaterThan(165);
    expect(gaps[0][1]).toBeLessThanOrEqual(190);
    expect(gaps[1][0]).toBeGreaterThanOrEqual(440);
    expect(gaps[1][0]).toBeLessThan(475);
    expect(gaps[1][1]).toBeGreaterThan(530);
    expect(scan({ transpose, reverse: true })).toEqual(gaps);
    expect(scan({ transpose, mirror: true })).toEqual(gaps);
});

test.each(["caps", "far"] as const)("blank paper without the %s evidence is insufficient", omit => {
    expect(scan({ omit })).toEqual([]);
});

test("a faint pair can bound a passage without identifying a window, a lone faint line cannot", () => {
    expect(scan({ faint: "double" })).toEqual(scan());
    expect(scan({ faint: "single" })).toEqual([]);
});

test("a wall across the second passage invalidates the entire partition inference", () => {
    expect(scan({ blocked: true })).toEqual([]);
});

test.each(["remove", "add"] as const)("a manual opening edit (%s) blocks automatic passage inference", edit => {
    expect(scan({ edit })).toEqual([]);
});

test("neither a rear partition nor CAD geometry contributes automatic passages", () => {
    expect(scan({ away: true })).toEqual([]);
    expect(scan({ cad: true })).toEqual([]);
});
