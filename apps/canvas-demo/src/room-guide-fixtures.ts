import type { RoomPoint } from "./room-location";
import type { RoomPerspective } from "./room-perspective";
import { isConvexGuideQuad } from "./room-perspective-curves";

type Part = RoomPerspective["furniture"][number];
type Solid = (base: RoomPoint[], bottom: number, top: number, color: string, side: string, cap?: RoomPoint[]) => void;
type Cushion = (base: RoomPoint[], bottom: number, top: number, color: string, side: string, radius: number, cap?: RoomPoint[]) => void;
type Tools = {
    solid: Solid; cushion: Cushion; length: (a: RoomPoint, b: RoomPoint) => number;
    contact: (poly: RoomPoint[], opacity: number) => void;
    glass: (a: RoomPoint, b: RoomPoint, top: number) => void;
    unit: number;
};

export const counterHeight = (fixture: Part["fixture"]) => fixture === "vanity" ? 0.81 : 0.87;
const mix = (a: RoomPoint, b: RoomPoint, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// Build parts in footprint coordinates. All parts keep the same owner's F
// index, including the toilet tank, hob rings and the transparent screen trim.
export function drawGuideFixture(item: Part, support: Part | undefined, tools: Tools): boolean {
    const { fixture, footprint: p, backEdge } = item;
    if (fixture === "screen" && item.screenPanels?.length) {
        // All panes, trim and glazing share the same inventory owner.
        for (const footprint of item.screenPanels) drawGuideFixture({ ...item, footprint, screenPanels: undefined }, support, tools);
        return true;
    }
    if (!fixture || fixture === "counter" || fixture === "vanity" || !isConvexGuideQuad(p)) return false;
    const { solid, cushion, length, contact, glass, unit } = tools;
    const firstLong = length(p[0], p[1]) >= length(p[1], p[2]);
    const long = firstLong ? 0 : 1;
    const facing = backEdge !== undefined && Number.isInteger(backEdge) && !!p[backEdge];
    const start = fixture === "screen" || fixture === "tub" ? long
        : facing ? backEdge! : fixture === "wc" ? 1 - long : long;
    const [a, b, c, d] = [0, 1, 2, 3].map(i => p[(start + i) % 4]);
    const at = (x: number, y: number) => mix(mix(a, b, x), mix(d, c, x), y);
    const rect = (x: number, y: number, w: number, h: number) => [at(x,y), at(x+w,y), at(x+w,y+h), at(x,y+h)];
    const ring = (x: number, y: number, rx: number, ry: number) =>
        Array.from({ length: 36 }, (_, i) => at(x + rx * Math.cos(i * Math.PI / 18), y + ry * Math.sin(i * Math.PI / 18)));
    const width = length(a, b) / unit, depth = length(a, d) / unit;
    const full = rect(0,0,1,1), white = "#fbfaf6", enamel = "#d7d8d4", seam = "#8c9699";
    if (fixture === "screen") {
        const trim = Math.min(0.08, 0.021 / width);
        for (const x of [0, 1 - trim]) solid(rect(x, 0, trim, 1), 0, 2.03, seam, "#56636b");
        solid(full, 2.012, 2.03, "#859198", "#647178");
        solid(full, 0, 0.023, "#a3abae", seam);
        glass(at(0,0.5), at(1,0.5), 2.012);
    } else if (fixture === "fridge") {
        contact(full, 0.16);
        solid(rect(0.03,0.03,0.94,0.94), 0, 0.08, seam, "#474b4b");
        // Recess the carcass before drawing the doors so no two faces
        // compete for the same depth. Do not guess which side is front.
        cushion(facing ? rect(0,0,1,0.96) : full, 0.08, 1.85, "#bec3c6", "#acb4b7", 0.022);
        if (facing) {
            const panel = (x: number, w: number, lo: number, hi: number) =>
                cushion(rect(x,0.955,w,0.045), lo, hi, "#e3e6e5", "#d2d6d5", 0.008);
            if (item.finish?.fridgeDoors === "side-by-side") {
                const gap = Math.min(0.032, 0.014 / width);
                const half = (0.984 - gap) / 2;
                panel(0.008, half, 0.09, 1.838);
                panel(0.5 + gap / 2, half, 0.09, 1.838);
                solid(rect(0.5 - gap / 2,0.96,gap,0.036), 0.09, 1.838, seam, "#4e5557");
            } else if (item.finish?.fridgeDoors === "stacked") {
                panel(0.008, 0.984, 0.09, 0.63);
                panel(0.008, 0.984, 0.647, 1.838);
                solid(rect(0.008,0.96,0.984,0.036), 0.63, 0.647, seam, "#4e5557");
            } else panel(0.008, 0.984, 0.09, 1.838);
        }
    } else if (fixture === "wc") {
        const offset = facing ? 0.22 : 0;
        const bowl = ring(0.5, 0.5 + offset / 2, 0.475, (1 - offset) / 2);
        const pedestal = ring(0.5, 0.43 + offset / 2, 0.34, (1 - offset) * 0.37);
        contact(pedestal, 0.16);
        solid(pedestal, 0, 0.27, white, enamel, bowl);
        solid(bowl, 0.27, 0.385, white, "#e4e3de");
        solid(bowl, 0.385, 0.397, white, seam);
        solid(bowl, 0.397, 0.43, white, enamel, ring(0.5, 0.5 + offset / 2, 0.44, (1 - offset) * 0.48));
        if (facing) {
            cushion(rect(0.12,0.015,0.76,0.36), 0.015, 0.38, white, enamel, 0.045);
            cushion(rect(0,0,1,0.24), 0.32, 0.76, white, enamel, 0.048);
            cushion(rect(0,0,1,0.24), 0.76, 0.785, white, "#e2e2dd", 0.027);
            solid(ring(0.5,0.12,0.064,0.06), 0.785, 0.79, seam, seam);
        }
    } else if (fixture === "tub") {
        const oval = item.shape === "ellipse";
        const outer = oval ? ring(0.5,0.5,0.5,0.5) : full;
        const inner = oval ? ring(0.5,0.5,0.44,0.405) : rect(0.05,0.095,0.9,0.81);
        contact(outer, 0.15);
        cushion(outer, 0, 0.56, white, enamel, 0.08);
        cushion(inner, 0.56, 0.565, "#a4b3bb", seam, 0.16);
        cushion(oval ? ring(0.5,0.5,0.406,0.35) : rect(0.08,0.16,0.84,0.68),
            0.565, 0.569, "#d4dfe1", seam, 0.16);
    } else {
        // The insert sits just above the same cabinet cap in both passes.
        if (!support) return true;
        const top = counterHeight(support.fixture) + 0.02;
        if (fixture === "hob") {
            cushion(rect(0.025,0.03,0.95,0.94), top, top+0.025, "#353b3c", "#222526", 0.024);
            const count = item.finish?.hobRings;
            if (!count) return true;
            const radius = Math.min(Math.min(width, depth) * 0.31, Math.max(width, depth) * (count === 2 ? 0.18 : 0.31));
            for (const center of count === 1 ? [0.5] : [0.275,0.725]) {
                const x = width >= depth ? center : 0.5, y = width >= depth ? 0.5 : center;
                solid(ring(x,y,radius/width,radius/depth), top+0.025, top+0.031, "#989d9c", "#333736");
                solid(ring(x,y,radius*0.91/width,radius*0.91/depth), top+0.031, top+0.034, "#242829", "#454948");
            }
        } else {
            const basin = fixture === "basin", oval = item.shape === "ellipse";
            const shape = (margin: number) => oval ? ring(0.5,0.5,0.5-margin,0.5-margin)
                : rect(margin,margin,1-2*margin,1-2*margin);
            const mount = item.finish?.basinMount;
            const lip = top + (mount === "under" ? 0.002 : mount === "above" ? (basin ? 0.13 : 0.025) : 0.014);
            const raised = mount === "above" && basin;
            // The recessed opening is a shading cue on the existing cap.
            // A raised basin tapers from its foot to the original outline.
            cushion(shape(raised ? 0.105 : 0.018), top, lip, mount === "under" ? "#f4f2ed" : basin ? white : "#d0d5d5",
                raised ? enamel : seam, 0.046, shape(0.018));
            if (item.finish?.twinSink && !oval && !basin && width > depth * 1.25) {
                for (const x of [0.28,0.72]) {
                    cushion(rect(x-0.20,0.105,0.4,0.79), lip, lip+0.004, "#69767e", seam, 0.036);
                    cushion(rect(x-0.17,0.16,0.34,0.68), lip+0.004, lip+0.007, "#94a2aa", seam, 0.037);
                    solid(ring(x,0.51,0.026,0.04), lip+0.007, lip+0.009, "#586166", seam);
                }
            } else {
                cushion(shape(0.105), lip, lip+0.004, basin ? "#b2bcbc" : "#69767e", seam, 0.036);
                cushion(shape(0.16), lip+0.004, lip+0.007, basin ? "#e4ebea" : "#94a2aa", seam, 0.037);
                solid(ring(0.5,0.51,0.037,0.04), lip+0.007, lip+0.009, "#586166", seam);
            }
            if (facing) {
                const high = lip + (basin ? 0.155 : 0.285);
                solid(ring(0.5,0.07,0.027,0.032), top, high, "#b6bfc1", "#656e71");
                solid(rect(0.478,0.062,0.044,0.27), high-0.026, high, "#e1e6e7", "#737e82");
                solid(rect(0.478,0.29,0.044,0.042), high-0.058, high, "#b3babb", "#737e82");
            }
        }
    }
    return true;
}
