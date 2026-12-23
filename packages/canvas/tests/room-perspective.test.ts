import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cameraBacksOntoWindow, createRoomPerspectiveGuide, normalizeRoomGeometry, normalizeRoomPerspective, type RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";
import { roomRectangle, type RoomCamera, type RoomLocation } from "../../../apps/canvas-demo/src/room-location";

const rect = (x: number, y: number, right: number, bottom: number) => roomRectangle({ x, y }, { x: right, y: bottom });
const location: RoomLocation = { floorPlanId: "plan", origin: "manual", points: rect(0, 0, 1, 1) };
const camera: RoomCamera = { origin: "manual", start: { x: 0.5, y: 0.9 }, end: { x: 0.5, y: 0.1 } };
const frame = { width: 1024, height: 1024 };
const chair = { kind: "chair", shape: "polygon", footprint: rect(0.34, 0.22, 0.45, 0.33), backEdge: 3, guideIndex: 0 } as const;
const wall = { kind: "wall", from: { x: 0, y: 0.5 }, to: { x: 1, y: 0.5 } } as const;
const render = (furniture: RoomPerspective["furniture"], boundaries: RoomPerspective["boundaries"] = [], view = camera) =>
    createRoomPerspectiveGuide(location, view, { boundaries, furniture }, frame, frame);

// Keep the real rasterizer and depth buffer, stub only the browser canvas and PNG encoder.
let pixels: ImageData;
beforeEach(() => {
    vi.stubGlobal("document", { createElement: () => ({
        getContext: () => ({
            createLinearGradient: () => ({ addColorStop() {} }), fillRect() {}, putImageData(data: ImageData) { pixels = data; },
            getImageData: (_x: number, _y: number, width: number, height: number) =>
                ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
        }),
        toDataURL: () => "data:image/png;base64,",
    }) });
});
afterEach(() => { vi.unstubAllGlobals(); });

test("passages guide the backdrop only while both sides of the partition remain visible", () => {
    const partition = { ...wall, from: { x: 0.4, y: 0.3 }, to: { x: 0.6, y: 0.3 } };
    const gaps = [0.4, 0.6].map((x, i) => ({ kind: "open" as const, from: { x, y: 0.3 },
        to: { x: x + (i ? 0.23 : -0.23), y: 0.3 } }));
    const room = { boundaries: [partition], furniture: [chair] };
    const baseline = createRoomPerspectiveGuide(location, camera, room, frame, frame);
    const guided = createRoomPerspectiveGuide(location, camera, room, frame, frame, gaps);
    expect(guided?.passages).toEqual(gaps);
    expect(guided?.panes).toBeUndefined();
    expect(guided?.visibleFurniture).toEqual(baseline?.visibleFurniture);
    expect(room.boundaries).toEqual([partition]);
    const cabinet = { kind: "tall-cabinet" as const, shape: "polygon" as const, guideIndex: 1,
        footprint: rect(0.2, 0.48, 0.49, 0.58) };
    const blocked = createRoomPerspectiveGuide(location, camera, { ...room, furniture: [cabinet] }, frame, frame, gaps);
    expect(blocked?.visibleFurniture.has(1)).toBe(true);
    expect(blocked?.passages).toBeUndefined();
});

test("the window sill is solid and a full-height pane reaches the floor, independent of endpoint order", () => {
    const from = { x: 0.2, y: 0.2 }, to = { x: 0.8, y: 0.2 };
    const at = (x: number, y: number) => {
        const i = (y * pixels.width + x) * 4;
        return { red: pixels.data[i], blue: pixels.data[i + 2] };
    };
    render([], [{ kind: "window", from, to }]);
    expect(at(512, 735).red).toBeGreaterThan(at(512, 735).blue);
    expect(at(512, 512).blue).toBeGreaterThan(at(512, 512).red);
    for (const [a, b] of [[from, to], [to, from]]) {
        render([], [{ kind: "glazing", from: a, to: b }]);
        expect(at(512, 735).blue).toBeGreaterThan(at(512, 735).red);
        expect(at(282, 512).red).toBeGreaterThan(0);
    }
    render([], [{ kind: "door", from, to }]);
    expect(at(512, 735)).toEqual({ red: 0, blue: 0 });
});

test("only oriented seats with armrest evidence gain extra parts, which remain behind an intervening wall", () => {
    const count = (armrests: boolean, backEdge?: number) =>
        render([{ ...chair, armrests, backEdge }])?.visibleFurniture.get(0)?.pixels;
    expect(count(true, 3)).toBeGreaterThan(count(false, 3)!);
    expect(count(true)).toBe(count(false));
    expect(render([{ ...chair, armrests: true }], [wall])?.visibleFurniture.size).toBe(0);
});

test("traced and round seats have separate feet, while a round side table keeps its pedestal", () => {
    const sample = (x: number, y: number) => pixels.data[(y * pixels.width + x) * 4];
    const polygon = (n: number) => Array.from({ length: n }, (_, i) => ({
        x: 0.5 + Math.cos(i * 2 * Math.PI / n) * 0.06, y: 0.36 + Math.sin(i * 2 * Math.PI / n) * 0.075,
    }));
    const ellipse = rect(0.44, 0.285, 0.56, 0.435);
    for (const footprint of [polygon(6), polygon(8).reverse(), ellipse]) {
        const seat = { kind: "chair", shape: footprint === ellipse ? "ellipse" : "polygon", footprint, guideIndex: 5 } as const;
        expect([...render([seat])!.visibleFurniture.keys()]).toEqual([5]);
        // Sample below the seat and above the floor. The canvas stub leaves
        // uncovered pixels at zero, including above a seat without a known back.
        expect(sample(480, 900)).toBeGreaterThan(0);
        expect(sample(512, 900)).toBe(0);
        expect(sample(544, 900)).toBeGreaterThan(0);
        expect(sample(512, 705)).toBe(0);
    }
    render([{ kind: "side-table", shape: "ellipse", footprint: ellipse, guideIndex: 6 }]);
    expect(sample(512, 900)).toBeGreaterThan(0);
    expect(sample(480, 900)).toBe(0);
    expect(sample(544, 900)).toBe(0);
});

test("sofa apron finishes stay below the upholstery from both viewing axes", () => {
    const sofa = { kind: "sofa", shape: "polygon", footprint: rect(0.26, 0.2, 0.60, 0.38),
        backEdge: 0, guideIndex: 2, cushionCount: 2, armrests: true } as const;
    const finish = { paleUpholstery: true, woodArms: "dark" } as const;
    const views = [
        { ...camera, start: { x: 0.43, y: 0.95 }, end: { x: 0.43, y: 0.1 } },
        { ...camera, start: { x: 0.98, y: 0.29 }, end: { x: 0.1, y: 0.29 } },
    ];
    for (const view of views) {
        const plain = render([{ ...sofa, finish }], [], view);
        const before = pixels.data.slice();
        const wood = render([{ ...sofa, finish: { ...finish, woodSofaBase: "dark" } }], [], view);
        expect(wood?.visibleFurniture).toEqual(plain?.visibleFurniture);
        expect([...wood!.visibleFurniture.keys()]).toEqual([2]);
        const index = (row: number) => (row * pixels.width + pixels.width / 2) * 4;
        expect(pixels.data[index(775)]).toBe(before[index(775)]);
        const apron = index(view === views[0] ? 830 : 985);
        expect(pixels.data[apron]).toBeLessThan(before[apron] - 30);
    }
});

test("large horizontal and vertical outputs retain their aspect ratio within the raster budget", () => {
    for (const [width, height] of [[1536, 1024], [1024, 1536]]) {
        const result = createRoomPerspectiveGuide(location, camera, { boundaries: [wall], furniture: [] },
            frame, { width: width * 2, height: height * 2 });
        expect(result?.visibleStructure).toBe(true);
        expect([pixels.width, pixels.height]).toEqual([width, height]);
    }
});

test("final pixels determine visibility independently of paint order or inventory numbering", () => {
    const cabinet = { kind: "tall-cabinet", shape: "polygon", footprint: rect(0.35, 0.48, 0.65, 0.55), guideIndex: 7 } as const;
    expect(render([chair])?.visibleFurniture.get(0)?.pixels).toBeGreaterThan(0);
    const first = render([chair, cabinet]);
    const second = render([cabinet, chair]);
    expect(first?.visibleFurniture).toEqual(second?.visibleFurniture);
    expect([...first!.visibleFurniture.keys()]).toEqual([7]);
    expect(first?.visibleStructure).toBe(false);
});

test("a wall blocks a chair, but a door or an open boundary lets it show", () => {
    const blocked = render([chair], [wall]);
    expect(blocked?.visibleStructure).toBe(true);
    expect(blocked?.visibleFurniture.size).toBe(0);
    const door = render([chair], [{ ...wall, kind: "door" }]);
    expect(door?.visibleStructure).toBe(true);
    expect(door?.visibleFurniture.get(0)?.right).toBeLessThan(0.5);
    const open = render([chair], [{ ...wall, kind: "open" }]);
    expect(open?.visibleStructure).toBe(false);
    expect(open?.visibleFurniture.get(0)).toEqual(door?.visibleFurniture.get(0));
});

test("window visibility uses final glass and frame pixels, independent of paint order and wall cutouts", () => {
    const pane = { kind: "window", from: { x: 0.4, y: 0.2 }, to: { x: 0.6, y: 0.2 } } as const;
    for (const boundaries of [[wall, pane], [pane, wall]]) {
        expect(render([], boundaries)?.panes).toEqual([{ edge: pane, visible: false }]);
    }
    expect(render([], [pane, { ...wall, kind: "door" }])?.panes).toEqual([{ edge: pane, visible: true }]);
    // An occluded window's lintel still belongs to the wall. It cannot make the window visible.
    const cabinet = { kind: "tall-cabinet", shape: "polygon", footprint: rect(0.36, 0.34, 0.64, 0.42), guideIndex: 1 } as const;
    expect(render([cabinet], [pane])?.panes).toEqual([{ edge: pane, visible: false }]);
});

test("only a visible neighboring pane contributes light and the room geometry stays reusable", () => {
    const window = { kind: "window", from: { x: 0.4, y: 0.2 }, to: { x: 0.6, y: 0.2 } } as const;
    const room: RoomPerspective = { furniture: [], boundaries: [wall] };
    const draw = (adjacent: RoomPerspective["boundaries"]) =>
        createRoomPerspectiveGuide(location, camera, room, frame, frame, adjacent);
    draw([]);
    const baseline = pixels.data.slice();
    expect(draw([window])?.panes).toEqual([{ edge: window, throughOpening: true, visible: false }]);
    expect(pixels.data.every((v, i) => v === baseline[i])).toBe(true);
    expect(room.boundaries).toEqual([wall]);
    room.boundaries = [{ ...wall, kind: "open" }];
    expect(draw([window])?.panes).toEqual([{ edge: window, throughOpening: true, visible: true }]);
    const lit = pixels.data.slice();
    expect(draw([])).toBeUndefined();
    expect(render([], [window])?.panes).toEqual([{ edge: window, visible: true }]);
    expect(pixels.data.every((v, i) => v === lit[i])).toBe(true);
});

test("a window outside the horizontal field of view can still be in front of the camera", () => {
    const side = { kind: "glazing", from: { x: 1, y: 0.63 }, to: { x: 1, y: 0.77 } } as const;
    const front = { kind: "window", from: { x: 0.1, y: 0.2 }, to: { x: 0.6, y: 0.2 } } as const;
    const guide = render([], [side, front]);
    expect(guide?.panes).toEqual([{ edge: side, visible: false }, { edge: front, visible: true }]);
    expect(render([chair], [side])?.panes).toBeUndefined();
});

test("the perspective reports all four crop edges for partially visible furniture", () => {
    const nearCamera: RoomCamera = { origin: "manual", start: { x: 0.5, y: 0.99 }, end: { x: 0.5, y: 0.1 } };
    const cabinet = { kind: "tall-cabinet", shape: "polygon", guideIndex: 0,
        footprint: rect(0.42, 0.9, 0.58, 0.94) } as const;
    const guide = createRoomPerspectiveGuide(location, nearCamera, { boundaries: [], furniture: [cabinet] }, frame, frame);
    expect(guide?.visibleFurniture.get(0)?.croppedEdges).toEqual(expect.arrayContaining(["上", "下", "左", "右"]));
});

test("a side table and supported lamp retain their exact visible footprint when their tones change", () => {
    const side = { kind: "side-table", shape: "polygon", footprint: rect(0.4, 0.13, 0.6, 0.33), guideIndex: 0 } as const;
    const lamp = { kind: "other", shape: "ellipse", footprint: rect(0.47, 0.2, 0.53, 0.26), lampBase: 0.53, guideIndex: 1 } as const;
    const before = render([side, lamp]);
    const neutral = pixels.data.slice();
    const after = render([{ ...side, finish: { woodTop: "dark" } }, { ...lamp, finish: { whiteShade: true, metalLampBase: true } }]);
    expect(before?.visibleFurniture.size).toBe(2);
    expect(after?.visibleFurniture).toEqual(before?.visibleFurniture);
    expect(pixels.data.some((v, i) => v > neutral[i])).toBe(true);
    expect(pixels.data.some((v, i) => v < neutral[i])).toBe(true);
});

test("near clipping can leave a lampshade while the supporting table is below the frame", () => {
    const table = { kind: "table", shape: "polygon", footprint: rect(0.4, 0.71, 0.6, 0.95), guideIndex: 3 } as const;
    const lamp = { kind: "other", shape: "ellipse", footprint: rect(0.46, 0.75, 0.54, 0.83), lampBase: 0.75, guideIndex: 5 } as const;
    expect(render([table, { ...lamp, lampBase: 0 }])).toBeUndefined();
    const guide = render([table, lamp]);
    expect([...guide!.visibleFurniture.keys()]).toEqual([5]);
    expect(guide?.visibleFurniture.get(5)?.pixels).toBeGreaterThan(0);
    expect(normalizeRoomPerspective({ boundaries: [], furniture: [lamp] })?.furniture[0]).toEqual({
        kind: "other", shape: "ellipse", footprint: lamp.footprint,
    });
});

test("camera reversal mirrors screen positions while an object behind the camera disappears", () => {
    const seat = { ...chair, footprint: rect(0.32, 0.43, 0.42, 0.57) };
    const reversed = { ...camera, start: camera.end, end: camera.start };
    expect(render([seat])?.visibleFurniture.get(0)?.right).toBeLessThan(0.5);
    expect(render([seat], [], reversed)?.visibleFurniture.get(0)?.left).toBeGreaterThan(0.5);
    expect(render([{ ...seat, footprint: rect(0.32, 0.91, 0.42, 0.99) }])).toBeUndefined();
});

test("surface finishes cannot cover glass, recolor a seat, or change projected visibility", () => {
    const glazing = { kind: "glazing", from: { x: 0.5, y: 0.1 }, to: { x: 1, y: 0.1 } } as const;
    const room = { boundaries: [{ ...wall, from: { x: 0, y: 0.1 }, to: glazing.from }, glazing], furniture: [chair] };
    const initial = createRoomPerspectiveGuide(location, camera, room, frame, frame);
    const before = pixels.data.slice();
    const updated = createRoomPerspectiveGuide(location, camera, room, frame, frame, [], {
        wall: "#999999", skirting: null, floor: { pattern: "tile", glossy: true },
    });
    expect(updated).toEqual(initial);
    const red = (x: number, y: number) => 4 * (x + y * pixels.width);
    const seat = red(420, 760), pane = red(725, 743), floor = red(725, 970), paintedWall = red(180, 580);
    expect(before[seat]).toBeGreaterThan(0);
    expect(pixels.data[seat]).toBe(before[seat]);
    expect(pixels.data[pane]).toBe(before[pane]);
    expect(pixels.data[floor]).toBeGreaterThan(before[floor]);
    expect(pixels.data[paintedWall]).toBeLessThan(before[paintedWall]);
});

test("a camera at the room-side glass rail does not treat its floor-to-ceiling window as a foreground wall", () => {
    const room = { ...location, points: rect(0, 0.1, 1, 0.9) };
    const window = { kind: "glazing", from: { x: 0.1, y: 0.9 }, to: { x: 0.9, y: 0.9 } } as const;
    const inward = { origin: "manual", start: { x: 0.5, y: 0.901 }, end: { x: 0.5, y: 0.1 } } as const;
    expect(cameraBacksOntoWindow(window, room, inward, frame)).toBe(true);
    const guide = createRoomPerspectiveGuide(room, inward, { boundaries: [window], furniture: [chair] }, frame, frame);
    expect(guide?.visibleFurniture.get(0)?.pixels).toBeGreaterThan(0);
    expect(guide?.visibleStructure).toBe(false);
});

test("a floor-to-ceiling window remains visible when the camera looks toward it from inside", () => {
    const room = { ...location, points: rect(0, 0.1, 1, 0.9) };
    const window = { kind: "glazing", from: { x: 0.1, y: 0.9 }, to: { x: 0.9, y: 0.9 } } as const;
    const outward = { origin: "manual", start: { x: 0.5, y: 0.65 }, end: { x: 0.5, y: 0.95 } } as const;
    expect(cameraBacksOntoWindow(window, room, outward, frame)).toBe(false);
    const seat = { ...chair, footprint: rect(0.46, 0.7, 0.54, 0.78) };
    const guide = createRoomPerspectiveGuide(room, outward, { boundaries: [window], furniture: [seat] }, frame, frame);
    expect(guide?.visibleStructure).toBe(true);
});

test("AI-only glazing labels require explicit floor-height evidence", () => {
    const boundary = { kind: "glazing", from: { x: 0.1, y: 0.9 }, to: { x: 0.9, y: 0.9 } };
    const raw = { boundaries: [boundary], furniture: [] };
    expect(normalizeRoomGeometry(raw, "recognition")?.boundaries[0].kind).toBe("window");
    for (const glazingLabel of ["落地窗", "无窗台", "窗台高度为零", "窗台标高 0mm", "窗台高：０.００ 米", "窗台标高±0.000"]) {
        expect(normalizeRoomGeometry({ boundaries: [{ ...boundary, glazingLabel }], furniture: [] }, "recognition")
            ?.boundaries[0].kind).toBe("glazing");
    }
    for (const glazingLabel of ["窗台高900毫米", "窗台高0.9m", "窗台高 0.01 米", "非落地窗", "疑似落地窗", "900mm窗台", "窗台高度未知"]) {
        expect(normalizeRoomGeometry({ boundaries: [{ ...boundary, glazingLabel }], furniture: [] }, "recognition")
            ?.boundaries[0].kind).toBe("window");
    }
    expect(normalizeRoomGeometry(raw)?.boundaries[0].kind).toBe("glazing");
});
