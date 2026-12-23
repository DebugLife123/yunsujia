import { expect, test } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import type { RoomLayoutEdgeSample as Hint } from "../../../apps/canvas-demo/src/room-location";
import type { RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";

type Edge = RoomPerspective["boundaries"][number];
const p = (x: number, y = 0.2) => ({ x, y });
const outline = [p(0.18), p(0.76), p(0.76, 0.7), p(0.18, 0.7)];
const camera = { origin: "manual", start: p(0.48, 0.66), end: p(0.48, 0.25) } as const;
const layout = (boundaries: Edge[], hints: Hint[]) =>
    describeRoomLayoutGeometry({ boundaries, furniture: [] }, outline, camera, 1.28, hints);
const wall: Hint = { kind: "solid", from: outline[0], to: p(0.672) };
const windowOnWall: Edge = { kind: "window", from: p(0.35), to: p(0.673) };
const frame: Hint = { kind: "rails", from: p(0.68), to: outline[1] };
const corner: Hint = { kind: "rails", from: outline[1], to: p(0.76, 0.5) };
const corrected: Edge = { kind: "window", from: wall.to, to: frame.to };

test("a misplaced window touching a single same-side frame returns to the measured jamb", () => {
    const result = layout([windowOnWall, { ...corner, kind: "window" }], [wall, frame, corner]);
    expect(result.structureEdges).toContainEqual(corrected);
    expect(result.structureEdges).toContainEqual({ ...wall, kind: "wall" });
    expect(result.structureEdges).toContainEqual({ ...corner, kind: "window" });
    expect(result.perspective.boundaries).toEqual(result.structureEdges);
    expect(result.landmarks.front).toBe("墙体");
    const reversed = layout([{ ...windowOnWall, from: windowOnWall.to, to: windowOnWall.from }],
        [wall, { ...frame, from: frame.to, to: frame.from }]);
    expect(reversed.structureEdges).toContainEqual({ ...corrected, from: corrected.to, to: corrected.from });
});

test("a side change, an unmeasured jamb or partial support cannot relocate a window", () => {
    const fullWall: Hint = { ...wall, to: outline[1] };
    const atCorner = { ...windowOnWall, to: outline[1] };
    expect(layout([atCorner], [fullWall, corner]).structureEdges).toContainEqual(atCorner);
    for (const hints of [[frame], [{ ...wall, from: p(0.42) }, frame], [wall, { ...frame, from: p(0.72) }],
        [fullWall, frame], [wall, { ...frame, kind: "continuous-floor" as const }, frame]]) {
        expect(layout([windowOnWall], hints).structureEdges).toContainEqual(windowOnWall);
    }
    expect(layout([], [wall, frame]).structureEdges.some(e => e.kind === "window")).toBe(false);
});

test("two adjoining frames remain ambiguous regardless of their order", () => {
    const inner = { ...wall, from: windowOnWall.from };
    const other: Hint = { kind: "rails", from: outline[0], to: p(0.345) };
    for (const pair of [[frame, other], [other, frame]]) {
        expect(layout([windowOnWall], [inner, ...pair]).structureEdges).toContainEqual(windowOnWall);
    }
});

test("another opening occupying the rail prevents relocation, even when it covers only a small part", () => {
    for (const kind of ["window", "door", "open"] as const) {
        const occupied = { kind, from: p(0.701), to: p(0.711) };
        expect(layout([windowOnWall, occupied], [wall, frame]).structureEdges).toContainEqual(windowOnWall);
    }
});
