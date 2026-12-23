import { expect, test } from "vitest";
import { adjacentViewEdges } from "../../../apps/canvas-demo/src/room-adjacent-view";
import type { RoomCamera, RoomLocation } from "../../../apps/canvas-demo/src/room-location";
import type { OpeningEdit } from "../../../apps/canvas-demo/src/room-openings";
import type { RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";

type Edge = RoomPerspective["boundaries"][number];
const image = { width: 1024, height: 512 }, frame = { width: 1536, height: 1024 };
const p = (x: number, y: number) => ({ x: x / image.width, y: y / image.height });
const points = [p(352, 96), p(672, 96), p(672, 416), p(352, 416)];
const location: RoomLocation = { origin: "manual", floorPlanId: "plan", points };
const camera: RoomCamera = { start: p(608, 256), end: p(352, 256), origin: "manual" };
const walls: Edge[] = points.slice(0, 3).map((from, i) => ({ kind: "wall", from, to: points[i + 1] }));
const near = (kind: Edge["kind"]): Edge => ({ kind, from: points[3], to: points[0] });
const remote: Edge = { kind: "window", from: p(222, 368), to: p(222, 132) };

// Use the actual strip transform on a plan with an asymmetric window left
// of the room. Diagram coordinates refer to centers of source pixels.
function scan(options: { room?: RoomLocation; view?: RoomCamera; extra?: Edge[]; panels?: RoomPerspective["panelFaces"];
    edits?: OpeningEdit[]; floor?: number; partition?: boolean; returns?: boolean } = {}) {
    const geometry: RoomPerspective = { boundaries: [...walls, ...options.extra ?? []], furniture: [], panelFaces: options.panels };
    return adjacentViewEdges(options.room ?? location, options.view ?? camera, geometry, image, frame,
        ({ width, height, transform: [a, b, c, d, e, f] }) => {
            const data = new Uint8ClampedArray(width * height * 4).fill(255);
            for (let i = 0; i < data.length; i += 4) data.fill(options.floor ?? 226, i, i + 3);
            function ink(left: number, top: number, right: number, bottom: number) {
                for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
                    const u = Math.floor(a * (x + 0.5) + c * (y + 0.5) + e);
                    const v = Math.floor(b * (x + 0.5) + d * (y + 0.5) + f);
                    if (u < 0 || u >= width || v < 0 || v >= height) continue;
                    const i = (v * width + u) * 4;
                    data.fill(50, i, i + 3);
                }
            }
            for (const x of [204, 210, 216, 222]) ink(x, 132, x, 368);
            for (const y of [132, 368]) ink(204, y, 222, y);
            if (options.partition) ink(280, 96, 284, 416);
            if (options.returns) {
                ink(204, 96, 222, 132);
                ink(204, 368, 222, 416);
                ink(222, 90, 352, 96);
                ink(222, 416, 352, 422);
            }
            return data;
        }, options.edits);
}

test("a continuous floor preserves the measured window beyond the selection for either winding", () => {
    expect(scan()).toEqual([remote]);
    expect(scan({ room: { ...location, points: [...points].reverse() } }))
        .toEqual([{ ...remote, from: remote.to, to: remote.from }]);
});

test("only visible wall strokes can extend the side walls and form the jambs", () => {
    const edges = scan({ returns: true });
    expect(edges).toHaveLength(5);
    expect(edges).toContainEqual(remote);
    for (const [from, corner, jamb] of [[points[0], p(222, 96), remote.to], [points[3], p(222, 416), remote.from]]) {
        expect(edges).toContainEqual({ kind: "wall", from, to: corner });
        expect(edges).toContainEqual({ kind: "wall", from: corner, to: jamb });
    }
});

test("blank paper needs an explicit open edge and a drawn partition still blocks it", () => {
    const extra = [near("open")];
    expect(scan({ floor: 255 })).toEqual([]);
    expect(scan({ floor: 255, extra })).toEqual([remote]);
    expect(scan({ partition: true, extra })).toEqual([]);
});

test("existing openings, walls, cabinet faces and manual deletions prevent a second window", () => {
    for (const kind of ["wall", "door", "window", "glazing"] as const) expect(scan({ extra: [near(kind)] })).toEqual([]);
    expect(scan({ panels: [near("wall")] })).toEqual([]);
    expect(scan({ edits: [{ original: near("open") }] })).toEqual([]);
    expect(scan({ edits: [{ original: remote }] })).toEqual([]);
});

test("an existing span on the far line suppresses even a partially overlapping candidate", () => {
    const partial = { ...remote, to: p(222, 344) };
    expect(scan({ extra: [partial] })).toEqual([]);
    expect(scan({ extra: [{ ...partial, from: partial.to, to: partial.from }] })).toEqual([]);
    expect(scan({ edits: [{ original: { ...remote, from: p(216, 368), to: p(216, 132) } }] })).toEqual([]);
});

test("a marked opening on a return wall stays open even when the source plan still shows a solid stroke", () => {
    const opening: Edge = { kind: "open", from: p(258, 96), to: p(314, 96) };
    const edges = scan({ returns: true, extra: [opening] });
    expect(edges).toContainEqual(remote);
    expect(edges).not.toContainEqual({ kind: "wall", from: points[0], to: p(222, 96) });
    expect(edges).toHaveLength(4);
});

test("a window behind the camera and CAD source rooms never acquire a bitmap extension", () => {
    expect(scan({ view: { ...camera, end: points[1] } })).toEqual([]);
    expect(scan({ room: { ...location, origin: "cad" } })).toEqual([]);
});
