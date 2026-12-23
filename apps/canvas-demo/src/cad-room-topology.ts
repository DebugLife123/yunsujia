import type { DxfOutline, DxfPoint } from "./dxf-floor-plan";
import { wallSegmentsFromDxf } from "./floor-plan-editor/cad-wall";
import { planDistance, pointInPlanPolygon, projectToSegment, segmentIntersection } from "./floor-plan-editor/layout";

export type CadDivider = { start: DxfPoint; end: DxfPoint };
export type CadRoomLabel = { name: string; point: DxfPoint };

function cadStructureLayer(layer: string) {
    const name = layer.trim().replace(/^\d+[-_]/, "");
    if (/^(?:A[-_])?WALL(?:S|[-_]EXT|[-_]INT)?$|^(?:墙|墙体|墙线|承重墙|隔墙|新建墙体)$/i.test(name)) return "wall";
    if (/^(?:A[-_])?DOORS?$|^(?:门|门线|门洞)$/i.test(name)) return "door";
    if (/^(?:A[-_])?(?:WIN|WINDOW|WINDOWS|GLAZ)$|^(?:窗|窗线|窗户)$/i.test(name)) return "window";
}

export function cadOutlineStructureLayer(outline: DxfOutline) {
    if ((outline.source?.type === "HATCH" || outline.source?.type === "LINE") && /^FC[-_]深灰填充$/i.test(outline.layer.trim())) return "wall";
    return cadStructureLayer(outline.layer);
}

export function cadEnclosedRooms(outlines: DxfOutline[], roots: ReadonlyMap<string, string>,
    labels: CadRoomLabel[], unit: number, dividers: CadDivider[]) {
    if (!labels.length) return [];
    const walls = outlines.filter((outline) => {
        const structure = cadOutlineStructureLayer(outline);
        const threshold = /^(?:A[-_]DOOR[-_]THRESHOLD|门槛(?:线)?)$/i.test(outline.layer.trim());
        if (structure !== "wall" && !threshold) return false;
        const root = outline.source?.within?.[0]?.handle;
        return !outline.blockId || (root && cadStructureLayer(roots.get(root) ?? "") === "wall");
    });
    const segments: CadDivider[] = [...wallSegmentsFromDxf(walls, (point) => point, unit), ...dividers];
    const tolerance = 2 / unit;
    const bounded = segments.map(({ start, end }) => ({
        start, end, left: Math.min(start.x, end.x), right: Math.max(start.x, end.x),
        bottom: Math.min(start.y, end.y), top: Math.max(start.y, end.y), nodes: [start, end],
    })).sort((a, b) => a.left - b.left);
    // Split at intersections and at endpoints landing on another wall.
    for (const [index, a] of bounded.entries()) {
        for (let j = index + 1; j < bounded.length; j++) {
            const b = bounded[j];
            if (b.left > a.right + tolerance) break;
            if (b.bottom > a.top + tolerance || b.top < a.bottom - tolerance) continue;
            const cross = segmentIntersection(a.start, a.end, b.start, b.end);
            if (cross) { a.nodes.push(cross); b.nodes.push(cross); }
            for (const [target, endpoints] of [[a, b], [b, a]]) {
                for (const point of [endpoints.start, endpoints.end]) {
                    const projected = projectToSegment(point, target.start, target.end).point;
                    if (planDistance(point, projected) <= tolerance) target.nodes.push(projected);
                }
            }
        }
    }
    const vertices: { point: DxfPoint; neighbors: Set<number> }[] = [];
    const buckets = new Map<string, number[]>();
    function vertexIndex(point: DxfPoint) {
        const x = Math.floor(point.x / tolerance), y = Math.floor(point.y / tolerance);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
            const nearby = buckets.get([x + dx, y + dy].join(","));
            const match = nearby?.find((index) => planDistance(point, vertices[index].point) <= tolerance);
            if (match !== undefined) return match;
        }
        const key = [x, y].join(",");
        const index = vertices.length;
        vertices.push({ point, neighbors: new Set() });
        const bucket = buckets.get(key);
        if (bucket) bucket.push(index);
        else buckets.set(key, [index]);
        return index;
    }
    for (const { start, nodes } of bounded) {
        nodes.sort((a, b) => planDistance(start, a) - planDistance(start, b));
        const indices = [...new Set(nodes.map(vertexIndex))];
        for (let i = 1; i < indices.length; i++) {
            const a = indices[i - 1], b = indices[i];
            vertices[a].neighbors.add(b);
            vertices[b].neighbors.add(a);
        }
    }
    // Dangling wall ends cannot bound a face.
    const ends = vertices.flatMap(({ neighbors }, index) => neighbors.size === 1 ? [index] : []);
    while (ends.length) {
        const index = ends.pop()!;
        const [neighbor] = vertices[index].neighbors;
        if (neighbor === undefined) continue;
        vertices[index].neighbors.clear();
        const neighbors = vertices[neighbor].neighbors;
        neighbors.delete(index);
        if (neighbors.size === 1) ends.push(neighbor);
    }
    const adjacency = vertices.map(({ point, neighbors }) => {
        const angle = (index: number) => Math.atan2(vertices[index].point.y - point.y, vertices[index].point.x - point.x);
        return [...neighbors].sort((a, b) => angle(a) - angle(b));
    });
    const visited = new Set<string>();
    const matched = new Map<number, { points: DxfPoint[]; area: number }>();
    for (const [origin, neighbors] of adjacency.entries()) for (const first of neighbors) {
        let from = origin, to = first;
        const face: number[] = [];
        while (true) {
            const edge = from + ":" + to;
            if (visited.has(edge)) break;
            visited.add(edge);
            face.push(from);
            const adjacent = adjacency[to];
            const next = adjacent[(adjacent.indexOf(from) + adjacent.length - 1) % adjacent.length];
            from = to;
            to = next;
        }
        if (from !== origin || to !== first || face.length < 3 || new Set(face).size !== face.length) continue;
        const points = face.map((index) => vertices[index].point);
        const anchor = points[0];
        const area = points.reduce((total, point, index) => {
            const next = points[(index + 1) % points.length];
            return total + (point.x - anchor.x) * (next.y - anchor.y) - (point.y - anchor.y) * (next.x - anchor.x);
        }, 0) / 2;
        if (area * unit * unit < 500_000) continue;
        const inside = labels.flatMap(({ point }, index) => pointInPlanPolygon(point, points) ? [index] : []);
        if (inside.length !== 1) continue;
        const [label] = inside;
        if (area < (matched.get(label)?.area ?? Infinity)) matched.set(label, { points, area });
    }
    return [...matched].map(([index, { points }]) => ({ name: labels[index].name, points }));
}
