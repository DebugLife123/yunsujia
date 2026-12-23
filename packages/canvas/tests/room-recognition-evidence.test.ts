import { expect, test } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import { sampleRoomEdges, type RoomLayoutEdgeSample as Hint } from "../../../apps/canvas-demo/src/room-location";
import { normalizeRoomGeometry, normalizeRoomPerspective, roomPerspectiveVersion, type RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";
import { bitmapGuideGeometry } from "../../../apps/canvas-demo/src/room-guide-input";

type Edge = RoomPerspective["boundaries"][number];
const p = (x: number, y: number) => ({ x, y });
const rect = (l: number, t: number, r: number, b: number) => [p(l, t), p(r, t), p(r, b), p(l, b)];
const points = rect(0.2, 0.2, 0.8, 0.8);
const camera = { origin: "manual", start: p(0.5, 0.7), end: p(0.5, 0.3) } as const;
const layout = (boundaries: Edge[], hints: Hint[], furniture: RoomPerspective["furniture"] = []) =>
    describeRoomLayoutGeometry({ boundaries, furniture }, points, camera, 1, hints);
const sample = (ink: (x: number, y: number) => number, reversed = false) => {
    const data = new Uint8ClampedArray(500 * 500 * 4).fill(255);
    for (let y = 0; y < 500; y++) for (let x = 0; x < 500; x++) {
        const i = 4 * (y * 500 + x);
        data.fill(ink(x, y), i, i + 3);
    }
    return sampleRoomEdges({ canvas: { width: 500, height: 500 }, getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D,
        reversed ? [...points].reverse() : points);
};

test("a swing upgrades a single matching passage to a door and leaves an unrelated passage alone", () => {
    const swing: Hint = { kind: "swing", from: p(0.2, 0.74), to: p(0.2, 0.56) };
    const open: Edge = { kind: "open", from: p(0.2, 0.72), to: p(0.2, 0.59) };
    const other: Edge = { kind: "open", from: p(0.2, 0.38), to: p(0.2, 0.22) };
    const floor: Hint[] = [open, other].map(e => ({ ...e, kind: "continuous-floor" }));
    const result = layout([open, other], [swing, ...floor]);
    expect(result.structureEdges).toContainEqual({ ...swing, kind: "door" });
    expect(result.structureEdges.filter(e => e.kind === "open")).toEqual([other]);
    expect(result.perspective.boundaries).toEqual(result.structureEdges);
    expect(layout([open], floor).structureEdges).toEqual([open]);
    expect(layout([], [swing]).structureEdges).toEqual([]);
    expect(layout([open], [...floor, swing, { ...swing, kind: "rails" }]).structureEdges).toEqual([open]);
    expect(layout([open], [swing, { ...swing, kind: "solid" }]).structureEdges.some(e => e.kind === "door")).toBe(false);
});

test("a rail-supported short window expands to the actual segment without upgrading the sill", () => {
    const short: Edge = { kind: "window", from: p(0.4, 0.2), to: p(0.5, 0.2) };
    const rail: Hint = { kind: "rails", from: p(0.31, 0.2), to: p(0.68, 0.2) };
    const hints: Hint[] = [rail, { kind: "solid", from: p(0.68, 0.2), to: p(0.8, 0.2) }];
    const data = layout([short], hints);
    expect(data.structureEdges).toContainEqual({ ...rail, kind: "window" });
    expect(data.perspective.boundaries).toEqual(data.structureEdges);
    expect(layout([], hints).structureEdges.some(e => e.kind === "window")).toBe(false);
    for (const kind of ["window", "door", "open"] as const) {
        const conflict = { kind, from: p(0.55, 0.2), to: p(0.67, 0.2) };
        expect(layout([short, conflict], hints).structureEdges).toContainEqual(short);
    }
});

test("partial capped rails in a real wall break are sampled in either winding", () => {
    for (const reversed of [true, false]) {
        const hints = sample((x, y) => {
            if (y < 82 || y > 100) return 255;
            if (x <= 170 || x >= 315) return 40;
            return [82, 88, 94, 100].includes(y) ? 32 : 255;
        }, reversed);
        const rails = hints.filter(e => e.kind === "rails");
        expect(rails).toHaveLength(1);
        expect([rails[0].from.x, rails[0].to.x].sort()).toEqual([0.34, 0.63]);
    }
});

test("a gray casement with two bright tracks is distinct from uniform fill and single highlights", () => {
    const run = (highlights: number[]) => sample((x, y) => {
        if (x < 400 || x > 424) return 245;
        if (y < 160 || y > 340 || x === 400 || x === 424) return 50;
        return highlights.includes(x) ? 232 : 146;
    }).filter(e => e.kind === "rails");
    expect(run([])).toHaveLength(0);
    expect(run([410])).toHaveLength(0);
    expect(run([410, 414])).toHaveLength(1);
});

test("solid piers between two capped openings cannot add a third full-width rail", () => {
    for (const reversed of [true, false]) {
        const hints = sample((x, y) => {
            if (y < 82 || y > 100) return 255;
            if (x <= 145 || x >= 355 || (x >= 225 && x <= 275)) return 40;
            return [82, 88, 94, 100].includes(y) ? 32 : 255;
        }, reversed);
        const rails = hints.filter(e => e.kind === "rails").map(e => [e.from.x, e.to.x].sort()).sort();
        expect(rails).toEqual([[0.29, 0.45], [0.55, 0.71]]);
    }
});

test("a supported external cabinet face only screens the perspective, and never covers an edited opening", () => {
    const face: Hint = { kind: "panel-face", from: p(0.2, 0.8), to: p(0.8, 0.8) };
    const hints: Hint[] = [face, { kind: "solid", from: p(0.2, 0.86), to: p(0.44, 0.86) },
        { kind: "solid", from: p(0.56, 0.86), to: p(0.8, 0.86) }];
    const result = layout([], hints);
    expect(result.furniturePlan).toEqual([]);
    expect(result.structureEdges).toHaveLength(2);
    expect(result.structureEdges.every(e => e.from.y === 0.86)).toBe(true);
    expect(layout([], hints.slice(0, 2)).perspective.panelFaces).toBeUndefined();
    const perspective = normalizeRoomPerspective(result.perspective)!;
    expect(perspective.panelFaces).toEqual([{ from: face.from, to: face.to }]);
    expect(normalizeRoomGeometry(perspective, "recognition")).not.toHaveProperty("panelFaces");
    const location = { floorPlanId: "plan", origin: "manual" as const, points };
    const room = { id: "room", name: "卧室", type: "卧室", brief: "", referenceAssetIds: [], camera, location };
    const project = (boundaries: Edge[]) => bitmapGuideGeometry({ ...room, layoutAnalysis: {
        floorPlanId: "plan", roomName: "卧室", roomType: "卧室", points, camera, perspectiveVersion: roomPerspectiveVersion,
        perspective: { ...perspective, boundaries },
    } }, [], location, { width: 1000, height: 800 });
    expect(project(perspective.boundaries)).toHaveProperty("panelFaces");
    const opening: Edge = { kind: "door", from: p(0.44, 0.8), to: p(0.56, 0.8) };
    expect(project([...perspective.boundaries, opening])).not.toHaveProperty("panelFaces");
    expect(layout([opening], hints).perspective.panelFaces).toBeUndefined();
});

test("a seat hint expands a unique clipped sofa in both views without manufacturing an inventory row", () => {
    const hint: Hint = { kind: "seat-outline", from: p(0.3, 0.59), to: p(0.7, 0.77), backEdge: 2 };
    const sofa = { kind: "sofa", shape: "polygon", footprint: rect(0.31, 0.59, 0.69, 0.7) } as const;
    const result = layout([], [hint], [sofa]);
    expect(result.furniturePlan[0].symbol).toMatchObject({ backEdge: 2, footprint: rect(0.3, 0.59, 0.7, 0.77) });
    expect(result.furniturePlan[0].symbol.footprint).toEqual(result.perspective.furniture[0].footprint);
    expect(layout([], [hint]).furniturePlan).toEqual([]);
    for (const other of [{ ...sofa, armrests: false }, { ...sofa, kind: "table" as const }]) {
        expect(layout([], [hint], [other]).furniturePlan[0].symbol.footprint).toEqual(sofa.footprint);
    }
    expect(layout([], [hint, hint], [sofa]).furniturePlan[0].symbol.footprint).toEqual(sofa.footprint);
    const chair = { ...sofa, kind: "chair" as const, footprint: rect(0.4, 0.7, 0.46, 0.76) };
    expect(layout([], [hint], [sofa, chair]).furniturePlan[0].symbol.footprint).toEqual(sofa.footprint);
});
