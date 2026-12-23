import { afterEach, expect, test, vi } from "vitest";
import { roomRectangle, type RoomLocation } from "../../../apps/canvas-demo/src/room-location";
import { createRoomPerspectiveGuide, type RoomPerspective } from "../../../apps/canvas-demo/src/room-perspective";
import { lightGuideSurfaces, type GuideWindow } from "../../../apps/canvas-demo/src/room-perspective-light";

const width = 97, height = 17, middle = Math.floor(width / 2), focal = 96, unit = 64, neutral = 160;
const pane: GuideWindow = { from: { x: -2 * unit, z: 2 * unit }, to: { x: -0.8 * unit, z: 2 * unit }, fullHeight: true };

// A neutral surface with controlled inverse depth in camera space.
function shade(inverse: (x: number, y: number) => number, windows: GuideWindow[] = []) {
    const depth = Float32Array.from({ length: width * height }, (_, i) => inverse(i % width, Math.floor(i / width)) / unit);
    const before = depth.slice();
    const data = new Uint8ClampedArray(width * height * 4).fill(neutral);
    lightGuideSurfaces({ data, width, height } as ImageData, depth, windows, unit, focal, 1.55, 2.7);
    expect(depth).toEqual(before);
    expect(data.every((value, i) => i % 4 !== 3 || value === neutral)).toBe(true);
    return Array.from({ length: width }, (_, x) => data[(Math.floor(height / 2) * width + x) * 4]);
}

test("window light falls off with distance and leaves the depth of openings untouched", () => {
    const plane = (_x: number, y: number) => y < 3 ? 0 : 0.5;
    const lit = shade(plane, [pane]);
    const reversed = shade(plane, [{ ...pane, from: pane.to, to: pane.from }]);
    expect(lit[0]).toBeGreaterThan(lit[width - 1]);
    expect(reversed[0]).toBeGreaterThan(reversed[width - 1]);
    expect(lit[0]).toBeGreaterThan(shade(plane, [{ ...pane, fullHeight: false }])[0]);
});

test("without a window a sloped plane stays neutral, including with a degenerate window segment", () => {
    const plane = (x: number) => 0.5 + x * 0.002;
    const unlit = shade(plane);
    expect(unlit.every((value) => value === neutral)).toBe(true);
    expect(shade(plane, [{ ...pane, to: pane.from }])).toEqual(unlit);
});

test("a recess has a local contact shadow that fades along the adjoining planes", () => {
    const profile = shade((x) => 0.5 + Math.abs(x - middle) * 0.002);
    for (const direction of [-1, 1]) {
        expect(profile[middle]).toBeLessThan(profile[middle + direction * 3]);
        expect(profile[middle + direction]).toBeLessThan(profile[middle + direction * 20]);
    }
});

test("a narrow foreground object leaves no offset silhouette on a distant surface", () => {
    const background = shade(() => 0.25, [pane]);
    const foreground = shade((x) => Math.abs(x - middle) <= 1 ? 1 : 0.25, [pane]);
    expect(foreground[middle]).not.toBe(background[middle]);
    for (let x = 0; x < width; x++) {
        if (Math.abs(x - middle) > 2) expect(foreground[x]).toBe(background[x]);
    }
});

afterEach(() => { vi.unstubAllGlobals(); });

test("the camera-side glass rail lights nearby furniture without blocking it or becoming visible", () => {
    const room: RoomLocation = { floorPlanId: "plan", origin: "manual", points: roomRectangle({ x: 0, y: 0.1 }, { x: 1, y: 0.9 }) };
    const view = { origin: "manual", start: { x: 0.5, y: 0.95 }, end: { x: 0.5, y: 0.2 } } as const;
    const furniture: RoomPerspective["furniture"] = [{ kind: "tall-cabinet", shape: "polygon", guideIndex: 0,
        footprint: roomRectangle({ x: 0.42, y: 0.68 }, { x: 0.58, y: 0.74 }) }];
    // A black backdrop isolates the cabinet's contribution to image brightness.
    let brightness = 0;
    vi.stubGlobal("document", { createElement: () => ({
        getContext: () => ({
            createLinearGradient: () => ({ addColorStop() {} }), fillRect() {},
            getImageData: (_x: number, _y: number, w: number, h: number) =>
                ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
            putImageData({ data }: ImageData) {
                brightness = 0;
                for (let i = 0; i < data.length; i += 4) brightness += data[i];
            },
        }),
        toDataURL: () => "data:image/png;base64,",
    }) });
    const render = (kind: "glazing" | "open") => {
        const guide = createRoomPerspectiveGuide(room, view, { furniture,
            boundaries: [{ kind, from: { x: 0.1, y: 0.9 }, to: { x: 0.9, y: 0.9 } }],
        }, { width: 1024, height: 1024 }, { width: 1024, height: 512 });
        expect(guide?.visibleStructure).toBe(false);
        expect(guide?.visibleFurniture.get(0)?.pixels).toBeGreaterThan(0);
        return { visible: guide?.visibleFurniture, brightness };
    };
    const open = render("open"), glass = render("glazing");
    expect(glass.visible).toEqual(open.visible);
    expect(glass.brightness).toBeGreaterThan(open.brightness);
});
