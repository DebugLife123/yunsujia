import polygonClipping from "polygon-clipping";
import type { RoomFrame } from "./room-camera-frame";
import type { RoomPoint } from "./room-location";
import { perspectiveFootprint, type RoomPerspective } from "./room-perspective";
import { ringArea, toPolygon } from "./plan-polygon-overlap";

type Part = RoomPerspective["furniture"][number] & { guideIndex: number };

// Intersect first. Connecting cabinets outside the basin (such as the back of
// a U) must not bridge a cutout directly under the fixture. Keep the original
// cabinet rows and require the area beneath the insert to be one solid piece.
export function linkCounterSupports(parts: Part[], items: { category: string }[]) {
    const bases = parts.filter(p => p.kind === "low-cabinet" && (p.fixture === "counter" || p.fixture === "vanity"
        || /^(地柜|橱柜)$/.test(items[p.guideIndex]?.category.trim() ?? "")));
    for (const insert of parts) {
        if (insert.fixture !== "sink" && insert.fixture !== "hob" && insert.fixture !== "basin") continue;
        const shape = toPolygon(perspectiveFootprint(insert)), area = ringArea(shape[0]);
        const matches = bases.flatMap(base => {
            if ((insert.fixture === "basin") !== (base.fixture === "vanity")) return [];
            const clipped = polygonClipping.intersection(shape, toPolygon(perspectiveFootprint(base)));
            if (!clipped.length) return [];
            const covered = clipped.reduce((sum, [outer, ...holes]) =>
                sum + ringArea(outer) - holes.reduce((s, hole) => s + ringArea(hole), 0), 0);
            return covered > area * 1e-7 ? [{ base, clipped, covered }] : [];
        });
        if (!matches.length) continue;
        const [first, ...rest] = matches;
        const union = rest.length ? polygonClipping.union(first.clipped, ...rest.map(m => m.clipped)) : first.clipped;
        if (union.length !== 1 || union[0].length !== 1) continue;
        const supported = ringArea(union[0][0]);
        // Preserve the existing perimeter tolerance but never count two
        // overlapping cabinets twice or claim a duplicate as a second support.
        if (supported <= area * 0.85 || matches.reduce((sum, m) => sum + m.covered, 0) > supported + area * 1e-6) continue;
        for (const { base } of matches) base.fixture ??= "counter";
        insert.supportIndex = first.base.guideIndex;
        if (rest.length) insert.supportIndices = matches.map(m => m.base.guideIndex);
    }
    return parts;
}

// On a corner run the back of the overall cabinet does not tell us where
// the tap belongs. Only use a nearby parallel wall along the insert itself.
export function insertBackEdge(insert: Part, supports: Part[], walls: RoomPerspective["boundaries"], image: RoomFrame, unit: number) {
    const p = insert.footprint;
    const direction = (a: RoomPoint, b: RoomPoint) => {
        const x = (b.x - a.x) * image.width, y = (b.y - a.y) * image.height;
        const len = Math.hypot(x, y);
        return { x, y, len };
    };
    const candidates = p.flatMap((v, index) => {
        const q = p[(index + 1) % 4], edge = direction(v, q);
        const mid = { x: (v.x + q.x) / 2, y: (v.y + q.y) / 2 };
        if (!edge.len) return [];
        const behind = (a: RoomPoint, b: RoomPoint) => {
            const line = direction(a, b);
            if (!line.len || Math.abs(edge.x * line.y - edge.y * line.x) > 0.15 * line.len * edge.len) return;
            const delta = direction(a, mid);
            const along = (delta.x * line.x + delta.y * line.y) / line.len;
            const gap = Math.abs(delta.x * line.y - delta.y * line.x) / line.len;
            if (along < -1 || along > line.len + 1 || gap > 0.3 * unit) return;
            return gap;
        };
        const gaps = walls.flatMap(({ from, to }) => behind(from, to) ?? []);
        if (!gaps.length) return [];
        return [{ index, gap: Math.min(...gaps) }];
    }).sort((a, b) => a.gap - b.gap);
    if (candidates.length && (!candidates[1] || candidates[0].gap + unit * 0.035 < candidates[1].gap)) return candidates[0].index;
    const backs = new Set<number>();
    for (const s of supports) {
        const i = s.backEdge;
        if (s.footprint.length !== 4 || i === undefined || !s.footprint[i]) continue;
        const a = s.footprint[i], b = s.footprint[(i + 1) % 4];
        const distances = p.map((v, j) => {
            const q = p[(j + 1) % 4];
            return Math.abs(((v.x + q.x) / 2 - a.x) * (b.y - a.y) - ((v.y + q.y) / 2 - a.y) * (b.x - a.x));
        });
        backs.add(distances.indexOf(Math.min(...distances)));
    }
    return backs.size === 1 ? [...backs][0] : undefined;
}
