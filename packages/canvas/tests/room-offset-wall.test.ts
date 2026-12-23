import { expect, test } from "vitest";
import { needsOffsetWallCheck, offsetWallEvidence, recoverOffsetWalls } from "../../../apps/canvas-demo/src/room-offset-wall";

const p = (x: number, y: number) => ({ x, y });
const outline = [p(60, 55), p(325, 55), p(325, 255), p(60, 255)];
const location = { floorPlanId: "plan", origin: "ai" as const, points: outline.map(q => p(q.x / 420, q.y / 330)) };

// Room short side 200 px. Its right edge stops 29 px before the actual
// inner wall face. Transposing the entire drawing gives a horizontal wall.
function drawing(horizontal = false, paperWidth = 420) {
    const width = horizontal ? 330 : paperWidth, height = horizontal ? paperWidth : 330;
    const data = new Uint8ClampedArray(width * height * 4).fill(255);
    const at = (x: number, y: number) => horizontal ? p(y, x) : p(x, y);
    const points = outline.map(({ x, y }) => at(x, y));
    const ink = [20, 20, 20, 255], white = [255, 255, 255, 255];
    function paint(left: number, top: number, right: number, bottom: number, color = ink) {
        for (let y = top; y <= bottom; y++) for (let x = left; x <= right && x < paperWidth; x++) {
            const q = at(x, y);
            data.set(color, 4 * (q.y * width + q.x));
        }
    }
    paint(354, 67, 354, 160);
    paint(365, 67, 365, 160);
    paint(354, 161, 365, 229);
    paint(337, 230, 365, 241);
    const scan = (reverse = false) => offsetWallEvidence(data, width, height, reverse ? [...points].reverse() : points);
    return { paint, white, scan, data, width, height };
}

test.each([false, true])("follows both wall faces up to the solid return in either winding (horizontal=%s)", horizontal => {
    const { scan } = drawing(horizontal);
    const from = horizontal ? p(67 / 330, 354 / 420) : p(354 / 420, 67 / 330);
    const to = horizontal ? p(229 / 330, 354 / 420) : p(354 / 420, 229 / 330);
    expect(scan()).toEqual([{ kind: "wall", from, to }]);
    expect(scan(true)).toEqual([{ kind: "wall", from: to, to: from }]);
});

test("isolated double lines, a solid band alone and a missing corner are insufficient", () => {
    const { scan, paint, white } = drawing();
    paint(337, 230, 365, 241, white);
    expect(scan()).toEqual([]);
    paint(355, 161, 364, 229, white);
    expect(scan()).toEqual([]);
    paint(355, 67, 364, 229);
    paint(337, 230, 365, 241);
    expect(scan()).toEqual([]);
});

test("a cabinet divider or an extra track interrupts the hollow section", () => {
    const { scan, paint, white } = drawing();
    paint(354, 133, 365, 134);
    expect(scan()).toEqual([]);
    paint(355, 133, 364, 134, white);
    paint(360, 67, 360, 160);
    expect(scan()).toEqual([]);
});

test("does not bridge a doorway or follow a single face across a gap", () => {
    const { scan, paint, white } = drawing();
    paint(354, 105, 365, 143, white);
    expect(scan()).toEqual([]);
    paint(354, 105, 354, 143);
    expect(scan(true)).toEqual([]);
});

test("a crop ending in the filled band cannot establish its thickness", () => {
    expect(drawing(false, 364).scan()).toEqual([]);
    expect(drawing(true, 364).scan()).toEqual([]);
});

test("an identical run inside the room cannot establish an exterior wall", () => {
    const { data, width, height, scan } = drawing();
    for (let y = 0; y < height; y++) {
        const row = 4 * y * width;
        data.copyWithin(row + 4 * 277, row + 4 * 337, row + 4 * 366);
        data.fill(255, row + 4 * 337, row + 4 * 366);
    }
    expect(scan()).toEqual([]);
    expect(scan(true)).toEqual([]);
});

test("colored annotations and transparent ink cannot seed a wall", () => {
    const { scan, paint } = drawing();
    paint(354, 161, 365, 229, [4, 30, 110, 255]);
    expect(scan()).toEqual([]);
    paint(354, 161, 365, 229, [0, 0, 0, 0]);
    expect(scan()).toEqual([]);
});

test("only an AI selection with no prior structure or manual opening history is eligible", () => {
    const span = { from: p(0.6, 0.3), to: p(0.6, 0.7) };
    const door = { kind: "door" as const, ...span };
    const perspective = { boundaries: [], furniture: [] };
    expect(needsOffsetWallCheck(location, { structureEdges: [], openingEdits: [], perspective })).toBe(true);
    expect(needsOffsetWallCheck({ ...location, origin: "manual" }, {})).toBe(false);
    expect(needsOffsetWallCheck({ ...location, origin: "cad" }, {})).toBe(false);
    expect(needsOffsetWallCheck(location, { cadRevision: "abc" })).toBe(false);
    expect(needsOffsetWallCheck(location, { openingEdits: [{ original: door }] })).toBe(false);
    expect(needsOffsetWallCheck(location, { openingEdits: [{ replacement: door }] })).toBe(false);
    expect(needsOffsetWallCheck(location, { structureEdges: [door] })).toBe(false);
    expect(needsOffsetWallCheck(location, { perspective: { ...perspective, boundaries: [door] } })).toBe(false);
    expect(needsOffsetWallCheck(location, { perspective: { ...perspective, panelFaces: [span] } })).toBe(false);
});

test("maps the measured wall from crop to plan once and leaves the source record untouched", () => {
    const { width, height, data } = drawing();
    const context = { canvas: { width, height }, getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D;
    const source = { structureEdges: [], perspective: { boundaries: [], furniture: [] } };
    const toPlan = (q: { x: number; y: number }) => p(0.1 + q.x / 2, 0.2 + q.y / 3);
    expect(recoverOffsetWalls(source, { ...location, origin: "manual" }, context, location.points, toPlan)).toBe(source);
    const result = recoverOffsetWalls(source, location, context, location.points, toPlan);
    const wall = { kind: "wall", from: toPlan(p(354 / 420, 67 / 330)), to: toPlan(p(354 / 420, 229 / 330)) };
    expect(result.structureEdges).toEqual([wall]);
    expect(result.perspective.boundaries).toEqual([wall]);
    expect(source.structureEdges).toEqual([]);
    expect(source.perspective.boundaries).toEqual([]);
    data.fill(255);
    expect(recoverOffsetWalls(source, location, context, location.points, toPlan)).toBe(source);
});
