import { expect, test } from "vitest";
import { describeRoomLayoutGeometry } from "../../../apps/canvas-demo/server/room-layout-geometry";
import { sampleRoomEdges, type RoomCamera, type RoomLayoutEdgeSample } from "../../../apps/canvas-demo/src/room-location";

const point = (x: number, y: number) => ({ x, y });
const room = [point(0.2, 0.2), point(0.8, 0.2), point(0.8, 0.8), point(0.2, 0.8)];
const camera: RoomCamera = { origin: "manual", start: point(0.5, 0.7), end: point(0.5, 0.3) };
const rgbaPlan = (size: number, pixel: (x: number, y: number) => [number, number, number]) => {
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const [r, g, b] = pixel(x, y), offset = (y * size + x) * 4;
        data[offset] = r; data[offset + 1] = g; data[offset + 2] = b; data[offset + 3] = 255;
    }
    return { canvas: { width: size, height: size }, getImageData: () => ({ data }) } as unknown as CanvasRenderingContext2D;
};
const layout = (boundaries: unknown[], samples: RoomLayoutEdgeSample[]) =>
    describeRoomLayoutGeometry({ boundaries, furniture: [] }, room, camera, 1, samples);

test("a neutral filled wall with a thin outline supplies solid evidence", () => {
    const plan = rgbaPlan(500, (x) => x > 400 && x <= 402 ? [40, 40, 40]
        : x >= 380 && x <= 400 ? [128, 128, 128] : [230, 230, 230]);
    const samples = sampleRoomEdges(plan, room).filter(({ kind }) => kind === "solid");
    expect(samples.length).toBeGreaterThan(0);
    expect(samples.some(({ from, to }) => Math.abs(from.x - 0.8) < 0.01 && Math.abs(to.x - 0.8) < 0.01)).toBe(true);
});

test("solid evidence over a door segment that extends beyond the room removes only that false door", () => {
    const rightWall: RoomLayoutEdgeSample = { kind: "solid", from: point(0.8, 0.2), to: point(0.8, 0.8) };
    const falseDoor = { kind: "door", from: point(0.8, 0.62), to: point(0.8, 0.85) };
    expect(layout([falseDoor], [rightWall]).structureEdges.some(({ kind }) => kind === "door")).toBe(false);
    expect(layout([falseDoor], [rightWall]).structureEdges.some(({ kind }) => kind === "wall")).toBe(true);
});

test("a narrow real door gap between the former five probes is not erased by surrounding wall evidence", () => {
    const rightSide = (fromY: number, toY: number): RoomLayoutEdgeSample => ({ kind: "solid", from: point(0.8, fromY), to: point(0.8, toY) });
    const door = { kind: "door", from: point(0.8, 0.62), to: point(0.8, 0.85) };
    const samples = [rightSide(0.2, 0.705), rightSide(0.735, 0.8)];
    expect(layout([door], samples).structureEdges.some(({ kind }) => kind === "door")).toBe(true);
});

test("a real opening at the end of an overlong door segment is retained", () => {
    const rightSide = (fromY: number, toY: number): RoomLayoutEdgeSample => ({ kind: "solid", from: point(0.8, fromY), to: point(0.8, toY) });
    const door = { kind: "door", from: point(0.8, 0.62), to: point(0.8, 0.85) };
    const samples = [rightSide(0.2, 0.62), rightSide(0.66, 0.8)];
    expect(layout([door], samples).structureEdges.some(({ kind }) => kind === "door")).toBe(true);
});
