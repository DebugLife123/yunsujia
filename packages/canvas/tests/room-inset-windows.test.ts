import { expect, test } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import { sampleRoomEdges, type RoomLayoutEdgeSample, type RoomPoint } from "../../../apps/canvas-demo/src/room-location";
import { applyOpeningEdits } from "../../../apps/canvas-demo/src/room-openings";
import type { RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";

type Edge = RoomPerspective["boundaries"][number];
const size = 320;
const p = (x: number, y: number): RoomPoint => ({ x: x / size, y: y / size });
const camera = { origin: "manual", start: p(125, 182), end: p(125, 60) } as const;
const layout = (outline: RoomPoint[], hints: RoomLayoutEdgeSample[], boundaries: Edge[] = []) =>
    describeRoomLayoutGeometry({ boundaries, furniture: [] }, outline, camera, 1, hints);

// Two anti-aliased bright channels in a thick exterior wall, with a darker
// thin line crossing the inside face. Use both wall directions and windings.
function sample(rotated = false, reverse = false, variant = "window") {
    const orient = (x: number, y: number) => rotated ? p(size - y, x) : p(x, y);
    const width = rotated ? 182 : 154;
    const start = 36, end = rotated ? 170 : 116;
    const outline = [orient(50, 50), orient(50 + width, 50), orient(50 + width, 210), orient(50, 210)];
    if (reverse) outline.reverse();
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    for (let u = 0; u <= width; u++) for (let v = -2; v <= 24; v++) {
        const pt = orient(50 + u, 50 - v);
        const offset = 4 * (Math.round(pt.y * size) * size + Math.round(pt.x * size));
        const inset = u > start && u < end;
        let level = inset ? 151 : 128;
        if (v < 0) level = v === -1 && u > 68 && u < 76 ? 32 : 250;
        else if (v === 2 || v === 3 || v === 24) level = v === 3 ? 60 : 88;
        else if (u === start || u === end) level = variant === "no caps" ? 144 : 64;
        else if (inset && variant !== "solid") {
            const track = variant === "sliding" && u > 80 ? 14 : 10;
            if (v === track || v === track + 1) level = v === track ? 212 : 227;
            if (variant !== "single" && variant !== "sliding" && (v === 14 || v === 15)) level = v === 14 ? 218 : 226;
        }
        data.fill(level, offset, offset + 3);
    }
    const ctx = { canvas: { width: size, height: size }, getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D;
    const expected = [orient(50 + start, 50), orient(50 + end, 50)];
    if (reverse) expected.reverse();
    const frame: Edge = { kind: "window", from: expected[0], to: expected[1] };
    return { hints: sampleRoomEdges(ctx, outline), outline, frame, from: orient(50, 50), to: orient(50 + width, 50) };
}

test("a missed window in a thick gray wall retains its measured piers and spans both image directions", () => {
    for (const rotated of [true, false]) for (const reverse of [true, false]) {
        const { outline, hints, frame, from, to } = sample(rotated, reverse);
        expect(hints.filter(h => h.insetFrame)).toHaveLength(1);
        const result = layout(outline, hints, [{ kind: "wall", from, to }]);
        expect(result.structureEdges.filter(e => e.kind === "window")).toEqual([frame]);
        expect(result.structureEdges.filter(e => e.kind === "wall")).toHaveLength(2);
        expect(result.perspective.boundaries).toEqual(result.structureEdges);
    }
});

test("an oversized model window or a partial casement snaps to the unique measured recess", () => {
    const { outline, hints, frame, from, to } = sample(true);
    for (const opening of [{ kind: "window" as const, from, to }, { kind: "window" as const, from: p(270, 120), to: p(270, 170) }]) {
        const result = layout(outline, hints, [opening]);
        expect(result.structureEdges.filter(e => e.kind === "window")).toEqual([frame]);
        expect(result.structureEdges.filter(e => e.kind === "wall")).toHaveLength(2);
        const marked = { ...frame, kind: "glazing" as const };
        const edited = applyOpeningEdits(result.structureEdges, [{ replacement: marked }])!;
        expect(edited.filter(e => e.kind !== "wall")).toEqual([marked]);
    }
});

test("solid fills, a lone highlight, offset sliding leaves and uncapped rails cannot create windows", () => {
    for (const variant of ["solid", "single", "sliding", "no caps"]) {
        const { outline, hints } = sample(false, false, variant);
        expect(hints.some(h => h.insetFrame)).toBe(false);
        expect(layout(outline, hints).structureEdges.some(e => e.kind === "window")).toBe(false);
    }
});

test("a competing door, opening, swing, floor or missing pier blocks automatic window restoration", () => {
    const { outline, hints, frame } = sample();
    for (const kind of ["door", "open"] as const) {
        expect(layout(outline, hints, [{ ...frame, kind }]).structureEdges.some(e => e.kind === "window")).toBe(false);
    }
    for (const kind of ["swing", "continuous-floor", "solid", "rails"] as const) {
        expect(layout(outline, [...hints, { ...frame, kind }]).structureEdges.some(e => e.kind === "window")).toBe(false);
    }
    const onlyRails = hints.filter(h => h.kind === "rails");
    expect(layout(outline, onlyRails).structureEdges.some(e => e.kind === "window")).toBe(false);
});
