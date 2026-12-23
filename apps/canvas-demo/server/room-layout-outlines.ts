import { planDistance, pointInPlanPolygon, projectToSegment } from "../src/floor-plan-editor/layout";
import { normalizeRoomPolygon, roomLocationBounds, type RoomLayoutEdgeSample, type RoomPoint } from "../src/room-location";
import type { normalizeRoomGeometry } from "../src/room-perspective";
import { fixtureKind } from "../src/room-fixture-kind";

type Entry = NonNullable<ReturnType<typeof normalizeRoomGeometry>>["furniture"][number];
type Match = { kind: RoomLayoutEdgeSample["kind"]; corners: RoomPoint[]; backEdge?: number };

// Match only objects already identified by the vision pass. Keep any ambiguous
// pair untouched, including two nearby chairs competing for the same outline.
export function alignRoomOutlines(items: Entry[], samples: RoomLayoutEdgeSample[], room: RoomPoint[], aspect: number, span: number) {
    const pixel = (p: RoomPoint) => ({ x: p.x * aspect, y: p.y });
    const candidates = samples.flatMap(({ kind, from, to, footprint, backEdge }): Match[] => {
        if (kind === "angled-chair") {
            if (!Array.isArray(footprint) || footprint.length !== 4 || backEdge === undefined || !Number.isInteger(backEdge) || !footprint[backEdge]) return [];
            const polygon = normalizeRoomPolygon(footprint);
            if (!polygon || polygon.length !== 4) return [];
            return [{ kind, corners: polygon, backEdge }];
        }
        if (!["box", "screen-strip", "casework"].includes(kind)) return [];
        const { left, right, top, bottom } = roomLocationBounds({ points: [from, to] });
        if (left >= right || top >= bottom) return [];
        return [{ kind, corners: [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }] }];
    }).filter(entry => entry.corners.every(p => pointInPlanPolygon(pixel(p), room, span * 0.003)));
    if (!candidates.length) return;
    const dimensions = (corners: RoomPoint[]) => {
        const points = corners.map(pixel);
        const { left, right, top, bottom } = roomLocationBounds({ points });
        const w = right - left, h = bottom - top;
        const center = { x: (left + right) / 2, y: (top + bottom) / 2 };
        return { points, w, h, center };
    };
    const boxes = candidates.map(entry => ({ ...entry, ...dimensions(entry.corners) }));
    const sources = items.map(item => ({ item, ...dimensions(item.footprint) }));
    const screens = boxes.filter(b => b.kind === "screen-strip" && Math.max(b.w, b.h) > 10 * Math.min(b.w, b.h)
        && boxes.some(c => c.kind === "casework" && (b.w > b.h) === (c.w > c.h)
            && b.points.every(p => pointInPlanPolygon(p, c.points, 0))));
    const links = sources.flatMap(source => {
        const { item, points, w, h, center } = source;
        if (item.shape !== "polygon" || points.length !== 4 || fixtureKind(item.visibleName ?? "")) return [];
        const axisAligned = points.every((p, i) => {
            const q = points[(i + 1) % 4];
            return Math.min(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) < planDistance(p, q) * 0.06;
        });
        return boxes.filter(box => {
            const dx = Math.abs(center.x - box.center.x), dy = Math.abs(center.y - box.center.y);
            if (box.kind === "angled-chair") {
                const size = Math.sqrt(planDistance(box.points[0], box.points[1]) * planDistance(box.points[1], box.points[2]));
                return item.kind === "chair" && Math.min(w, h) > size * 0.55 && Math.max(w, h) < size * 1.65
                    && Math.hypot(dx, dy) < size * 0.54;
            }
            if (!axisAligned) return false;
            if (box.kind === "box") {
                // An isolated square directly alongside a writing desk can
                // locate a chair whose coarse box missed the table edge.
                if (item.kind === "chair" && Math.min(box.w, box.h) >= Math.max(box.w, box.h) * 0.8
                    && Math.hypot(dx, dy) < Math.min(box.w, box.h) * 0.75
                    && Math.abs(w / box.w - 1) < 0.35 && Math.abs(h / box.h - 1) < 0.35) {
                    const desk = sources.filter(s => s.item.kind === "table" && /书桌|写字台|办公桌/.test(s.item.visibleName ?? ""));
                    if (desk.length !== 1 || sources.some(s => s !== source && s.item.kind === "chair")) return false;
                    const [prior] = desk;
                    const tables = boxes.filter(b => b.kind === "box" && b !== box
                        && Math.abs(prior.w / b.w - 1) <= 0.4 && Math.abs(prior.h / b.h - 1) <= 0.4
                        && planDistance(prior.center, b.center) < span * 0.12);
                    if (tables.length !== 1) return false;
                    const [table] = tables;
                    const horizontal = table.w > table.h;
                    const size = horizontal ? box.w : box.h;
                    const across = Math.abs(horizontal ? table.center.x - box.center.x : table.center.y - box.center.y);
                    const gap = (c: RoomPoint) => Math.abs(horizontal ? table.center.y - c.y : table.center.x - c.x)
                        - (horizontal ? table.h + box.h : table.w + box.w) / 2;
                    return across < size * 0.25 && gap(box.center) >= -size * 0.33 && gap(box.center) < size * 0.33
                        && gap(center) > gap(box.center) && Math.max(table.w, table.h) < size * 2.8;
                }
                if (item.kind === "tall-cabinet") {
                    const run = Math.max(box.w, box.h);
                    if (run < Math.min(box.w, box.h) * 1.8 || Math.max(Math.abs(w / box.w - 1), Math.abs(h / box.h - 1)) > 0.25
                        || dx > Math.min(span * 0.16, box.w * 0.28) || dy > Math.min(span * 0.16, box.h * 0.28)
                        || sources.some(s => s !== source && s.item.kind !== "rug" && pointInPlanPolygon(s.center, box.points, 0))) return false;
                    return samples.some(s => s.kind === "solid" && box.points.some((p, i) => {
                        const q = box.points[(i + 1) % 4];
                        return planDistance(p, q) >= run * 0.99 && [p, q].every(point =>
                            planDistance(point, projectToSegment(point, pixel(s.from), pixel(s.to)).point) < span * 0.02);
                    }));
                }
                if (!["bed", "coffee-table", "side-table", "table"].includes(item.kind)) return false;
                const tolerance = item.kind === "bed" ? 0.19 : 0.4;
                const desk = item.kind === "table" && /书桌|写字台|办公桌/.test(item.visibleName ?? "");
                const fits = (old: number, next: number, delta: number) =>
                    Math.abs(old - next) <= next * tolerance && delta <= Math.min(span * (item.kind === "bed" || desk ? 0.12 : 0.085), next * (desk ? 0.55 : 0.44));
                return fits(w, box.w, dx) && fits(h, box.h, dy)
                    && !sources.some(s => s !== source && !["other", "rug"].includes(s.item.kind)
                        && pointInPlanPolygon(s.center, box.points, 0));
            }
            const screen = box.kind === "screen-strip";
            if ((screen ? item.kind !== "tv" : item.kind !== "tv-console" && item.kind !== "low-cabinet") || (w > h) !== (box.w > box.h)) return false;
            const evidence = screens.filter(s => screen ? s === box : pointInPlanPolygon(s.center, box.points, 0));
            if (evidence.length !== 1) return false;
            if (item.kind === "low-cabinet" && !sources.some(s => s.item.kind === "tv" && pointInPlanPolygon(s.center, box.points, 0))) return false;
            const length = Math.max(box.w, box.h);
            return Math.max(w, h) >= length * 0.5 && Math.max(w, h) <= length * 1.35
                && Math.min(w, h) < length * 0.18 && (w > h ? dy : dx) < span * 0.04 && (w > h ? dx : dy) < length * 0.22
                && (screen || !sources.some(s => s !== source && s.item.kind !== "tv" && pointInPlanPolygon(s.center, box.points, 0)));
        }).map(box => ({ box, source }));
    });
    for (const link of links) {
        const { box, source } = link;
        if (links.some(other => other !== link && (other.box === box || other.source === source))) continue;
        const { item } = source;
        if (item.kind === "chair" && box.kind === "box") {
            // Preserve the original winding and back edge index.
            item.footprint = source.points.map(p => box.corners[p.y < source.center.y
                ? p.x < source.center.x ? 0 : 1 : p.x < source.center.x ? 3 : 2]);
        } else {
            item.footprint = box.corners;
            item.backEdge = box.backEdge;
        }
        if (box.kind === "box" && /圆形|圆桌|圆几|椭圆/.test(item.appearanceSuggestion ?? "")) item.appearanceSuggestion = undefined;
        if (box.kind === "angled-chair") item.armrests = true;
        if (box.kind === "screen-strip" && !item.tvEvidence) item.tvEvidence = "screen";
    }
    // A thin strip traced on top of the screen is not a second table. A
    // screen observation alone never adds a television to the inventory.
    for (const { item, w, h, center } of sources) {
        if (!["table", "coffee-table"].includes(item.kind) || Math.max(w, h) < Math.min(w, h) * 10) continue;
        if (screens.some(s => (w > h) === (s.w > s.h) && pointInPlanPolygon(center, s.points, 0)
            && Math.max(w, h) >= Math.max(s.w, s.h) * 0.8 && Math.max(w, h) <= Math.max(s.w, s.h) * 1.2)) {
            items.splice(items.indexOf(item), 1);
        }
    }
}
