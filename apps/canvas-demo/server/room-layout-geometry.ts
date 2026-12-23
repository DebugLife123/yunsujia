import { planDistance, planInterpolate, pointInPlanPolygon, projectToSegment, segmentIntersection } from "../src/floor-plan-editor/layout";
import { planDirection, reconcileRecognizedSofa } from "../src/interior-room-layout";
import { roomLocationBounds, type RoomCamera, type RoomLayoutEdgeSample, type RoomPoint } from "../src/room-location";
import { normalizeRoomGeometry, type RoomPerspective } from "../src/room-perspective";
import { intersectionArea, ringArea, toPolygon } from "../src/plan-polygon-overlap";
import { alignRoomOutlines } from "./room-layout-outlines";
import { fixtureKind, fixtureSymbolKind } from "../src/room-fixture-kind";
import { mergeAdjacentWcTanks } from "./room-fixture-tank";

type Boundary = RoomPerspective["boundaries"][number];
type Furniture = RoomPerspective["furniture"][number];

const boundaryNames: Record<Boundary["kind"], string> = {
    wall: "墙体", door: "门洞", window: "窗", glazing: "落地窗", open: "开放口",
};

const furnitureNames: Record<Furniture["kind"], string> = {
    sofa: "沙发", chair: "椅子", stool: "凳子", "bar-stool": "吧凳", "bar-counter": "吧台",
    bed: "床", table: "桌子", "coffee-table": "茶几", "side-table": "边几",
    tv: "电视", "tv-console": "电视柜", "low-cabinet": "矮柜", "tall-cabinet": "高柜", rug: "地毯", other: "用途待辨认的家具",
};

function signedArea(points: RoomPoint[]) {
    return points.reduce((area, point, index) => {
        const next = points[(index + 1) % points.length];
        return area + point.x * next.y - point.y * next.x;
    }, 0) / 2;
}

function cornerAt(points: RoomPoint[], index: number) {
    const prior = points[(index + points.length - 1) % points.length];
    const point = points[index], next = points[(index + 1) % points.length];
    const incoming = { x: point.x - prior.x, y: point.y - prior.y };
    const outgoing = { x: next.x - point.x, y: next.y - point.y };
    const length = Math.hypot(incoming.x, incoming.y) * Math.hypot(outgoing.x, outgoing.y);
    return { turn: (incoming.x * outgoing.y - incoming.y * outgoing.x) / length,
        alignment: (incoming.x * outgoing.x + incoming.y * outgoing.y) / length };
}

function furnitureAxes(points: RoomPoint[]) {
    return points.map((a, index) => {
        const b = points[(index + 1) % points.length];
        const length = planDistance(a, b);
        const x = (b.x - a.x) / length, y = (b.y - a.y) / length;
        const along = points.map((point) => point.x * x + point.y * y);
        const across = points.map((point) => point.y * x - point.x * y);
        const width = Math.max(...along) - Math.min(...along);
        const depth = Math.max(...across) - Math.min(...across);
        return { width, depth, x, y, area: width * depth };
    }).sort((a, b) => a.area - b.area)[0];
}

function furnitureAppearance(item: Furniture, points: RoomPoint[]) {
    if (item.shape === "ellipse") {
        const { width, depth } = furnitureAxes(points);
        const ratio = Math.min(width, depth) / Math.max(width, depth);
        return ratio >= 0.84 ? "近圆形" : ratio <= 0.70 ? "椭圆形" : "圆弧形轮廓";
    }
    // A segmented straight edge can have extra vertices in the observed contour.
    const corners = points.filter((_, index) => cornerAt(points, index).alignment < 0.97);
    const turns = corners.map((_, index) => cornerAt(corners, index));
    const axes = furnitureAxes(points);
    const area = signedArea(points);
    const fill = Math.abs(area) / axes.area;
    const ratio = Math.min(axes.width, axes.depth) / Math.max(axes.width, axes.depth);
    if (item.kind === "sofa" && corners.length === 6 && turns.every(({ alignment }) => Math.abs(alignment) <= 0.3)
        && turns.filter(({ turn }) => turn * area < 0).length === 1 && fill < 0.9) {
        return "L 形转角沙发轮廓";
    }
    if (item.kind === "sofa" && fill >= 0.85 && ratio <= 0.68) {
        const alongLongSide = axes.width >= axes.depth ? { x: axes.x, y: axes.y } : { x: -axes.y, y: axes.x };
        const alignment = Math.abs(alongLongSide.x) >= Math.abs(alongLongSide.y) * 2 ? "沿图纸横向"
            : Math.abs(alongLongSide.y) >= Math.abs(alongLongSide.x) * 2 ? "沿图纸纵向" : "斜向";
        return `直排沙发，${alignment}摆放`;
    }
    if (corners.length === 4 && turns.every(({ alignment }) => Math.abs(alignment) <= 0.3)) return ratio >= 0.9 ? "近方形" : "长方形";
    return "不规则轮廓";
}

function checkedSofaSeatCount(seats: RoomPoint[] | undefined, points: RoomPoint[]) {
    if (!seats?.length || !seats.every((seat) => pointInPlanPolygon(seat, points, 0))) return;
    const axes = furnitureAxes(points);
    const horizontal = axes.width >= axes.depth;
    const { x, y } = horizontal ? axes : { x: -axes.y, y: axes.x };
    const length = Math.max(axes.width, axes.depth), depth = Math.min(axes.width, axes.depth);
    const along = seats.map((seat) => seat.x * x + seat.y * y).sort((a, b) => a - b);
    const across = seats.map((seat) => seat.y * x - seat.x * y);
    if (along.at(-1)! - along[0] < length * 0.28 || Math.max(...across) - Math.min(...across) > depth * 0.4
        || along.slice(1).some((coordinate, index) => coordinate - along[index] < length / (2.5 * seats.length))) return;
    return seats.length;
}

function checkedBackEdge(item: Furniture, points: RoomPoint[], appearance: string) {
    const { backEdge } = item;
    if (backEdge === undefined || (item.kind !== "sofa" && item.kind !== "chair")) return;
    const a = points[backEdge], b = points[(backEdge + 1) % points.length];
    if (item.kind === "sofa" && !appearance.startsWith("L 形")) {
        const axes = furnitureAxes(points);
        const along = Math.abs((b.x - a.x) * axes.x + (b.y - a.y) * axes.y) / planDistance(a, b);
        const longAxisAlignment = axes.width >= axes.depth ? along : Math.sqrt(Math.max(0, 1 - along ** 2));
        const shortToLong = Math.min(axes.width, axes.depth) / Math.max(axes.width, axes.depth);
        if (shortToLong < 0.8 && longAxisAlignment < 0.8) return;
    }
    return backEdge;
}

// Some vision responses use a specific noun as kind. Only repair these rows
// with an explicit, supported visible name before validating the polygon.
function normalizeRecognizedFixtures(raw: unknown) {
    if (!raw || typeof raw !== "object" || !("furniture" in raw) || !Array.isArray(raw.furniture)) return raw;
    return { ...raw, furniture: raw.furniture.map((entry: unknown) => {
        if (!entry || typeof entry !== "object" || !("visibleName" in entry) || typeof entry.visibleName !== "string"
            || entry.visibleName.length > 24 || /[\r\n]/.test(entry.visibleName)) return entry;
        const fixture = fixtureKind(entry.visibleName);
        return fixture ? { ...entry, kind: fixtureSymbolKind(fixture) } : entry;
    }) };
}

function edgeFront(backEdge: number, points: RoomPoint[]) {
    const a = points[backEdge], b = points[(backEdge + 1) % points.length];
    const winding = Math.sign(signedArea(points));
    const length = planDistance(a, b);
    return { x: (a.y - b.y) * winding / length, y: (b.x - a.x) * winding / length };
}

export function describeRoomLayoutGeometry(raw: unknown, outline: RoomPoint[], camera: RoomCamera, aspect = 1, edgeSamples: RoomLayoutEdgeSample[] = []) {
    const geometry = normalizeRoomGeometry(normalizeRecognizedFixtures(raw), "recognition");
    if (!geometry) throw new Error("AI 未返回可校验的墙线和家具轮廓，请重试布局识别。");

    const toImage = ({ x, y }: RoomPoint) => ({ x: x * aspect, y });
    const room = outline.map(toImage);
    const winding = Math.sign(signedArea(room));
    const sides = room.map((from, index) => ({ from, to: room[(index + 1) % room.length] }));
    const { left, right, top, bottom } = roomLocationBounds({ points: room });
    const width = right - left, height = bottom - top;
    const span = Math.min(width, height);
    const spanTolerance = span * 0.12;
    const edges = geometry.boundaries.map((boundary) => ({ boundary, from: toImage(boundary.from), to: toImage(boundary.to) }));
    const hints = edgeSamples.map(({ kind, from, to, backEdge, cushionCount, insetFrame }) =>
        ({ kind, from: toImage(from), to: toImage(to), backEdge, cushionCount, insetFrame }));
    const samples = hints.filter(({ kind }) => kind === "solid" || kind === "continuous-floor");
    const near = (point: RoomPoint, edge: { from: RoomPoint; to: RoomPoint }, tolerance: number) =>
        planDistance(point, projectToSegment(point, edge.from, edge.to).point) <= tolerance;
    type Segment = { from: RoomPoint; to: RoomPoint };
    const coverage = (source: Segment[], target: Segment, tolerance: number, samples = 5, start = 0.15, end = 0.85) =>
        Array.from({ length: samples }, (_, index) => start + (end - start) * index / (samples - 1)).filter((t) => {
            const point = planInterpolate(target.from, target.to, t);
            return source.some((edge) => near(point, edge, tolerance));
        }).length;
    const onSide = (from: RoomPoint, to: RoomPoint, tolerance: number) => sides.find((side) => {
        const alignment = Math.abs((to.x - from.x) * (side.to.x - side.from.x) + (to.y - from.y) * (side.to.y - side.from.y))
            / (planDistance(from, to) * planDistance(side.from, side.to));
        return alignment >= 0.85 && [from, to].every((point) => near(point, side, tolerance));
    });
    const floor = samples.filter(({ kind }) => kind === "continuous-floor");
    const solid = samples.filter(({ kind }) => kind === "solid");
    const solidAtBoundary = solid.flatMap(({ from, to }) => {
        const side = onSide(from, to, spanTolerance);
        return side ? [{ from: projectToSegment(from, side.from, side.to).point, to: projectToSegment(to, side.from, side.to).point }] : [];
    });
    const supported = (source: Segment[], target: Segment, tolerance: number) => {
        const side = onSide(target.from, target.to, spanTolerance);
        if (!side) return 0;
        return coverage(source.filter(({ from, to }) => onSide(from, to, spanTolerance) === side), target, tolerance);
    };
    const clippedToRoomSide = (edge: Segment) => {
        const side = onSide(edge.from, edge.to, spanTolerance);
        if (!side) return;
        const dx = side.to.x - side.from.x, dy = side.to.y - side.from.y;
        const lengthSquared = dx * dx + dy * dy;
        if (lengthSquared <= 0) return;
        const fraction = (point: RoomPoint) => ((point.x - side.from.x) * dx + (point.y - side.from.y) * dy) / lengthSquared;
        const values = [fraction(edge.from), fraction(edge.to)];
        const start = Math.max(0, Math.min(...values)), end = Math.min(1, Math.max(...values));
        if (end <= start) return;
        return { from: planInterpolate(side.from, side.to, start), to: planInterpolate(side.from, side.to, end) };
    };
    // Snap a measured jamb or frame only to adjoining strokes along this
    // same wall. Wall samples are quantized into bins, so their ends may
    // miss the actual frame by a few pixels.
    const measuredOpening = (kind: Boundary["kind"], sample: Segment): typeof edges[number] => {
        const side = onSide(sample.from, sample.to, spanTolerance);
        const ends = solid.filter(w => side && onSide(w.from, w.to, spanTolerance) === side).flatMap(w => [w.from, w.to]);
        const join = (p: RoomPoint) => ends.filter(q => planDistance(q, p) < span * 0.032)
            .sort((a, b) => planDistance(a, p) - planDistance(b, p))[0] ?? p;
        const from = join(sample.from), to = join(sample.to);
        return { from, to, boundary: { kind, from: { x: from.x / aspect, y: from.y }, to: { x: to.x / aspect, y: to.y } } };
    };
    const modelWindows = edges.filter(({ boundary }) => boundary.kind === "window" || boundary.kind === "glazing");
    const swings = hints.filter(h => h.kind === "swing" && onSide(h.from, h.to, span * 0.025)
        && supported(solidAtBoundary, h, span * 0.02) === 0
        && ![...modelWindows, ...hints.filter(t => t.kind === "rails")].some(w => supported([w], h, span * 0.02) > 0));
    const matchesGap = (swing: Segment, gap: Segment) =>
        supported([swing], gap, span * 0.035) >= 4 && supported([gap], swing, span * 0.035) >= 3;
    const confirmedSwings = swings.filter(s => {
        const matches = edges.filter(e => (e.boundary.kind === "open" || e.boundary.kind === "door") && matchesGap(s, e));
        if (matches.length) return matches.length === 1 && swings.filter(other => matchesGap(other, matches[0])).length === 1;
        // The vision pass may skip a doorway entirely. Require the leaf and
        // arc, an unobstructed floor crossing and both measured jambs.
        const side = onSide(s.from, s.to, span * 0.025);
        const overlaps = (gap: Segment) => supported([gap], s, span * 0.01) > 0 || supported([s], gap, span * 0.01) > 0;
        return supported(floor, s, span * 0.025) >= 3
            && !swings.some(other => other !== s && overlaps(other))
            && !edges.some(e => e.boundary.kind !== "wall" && overlaps(e))
            && [s.from, s.to].every(p => solid.some(w => onSide(w.from, w.to, span * 0.025) === side
                && Math.min(planDistance(p, w.from), planDistance(p, w.to)) < span * 0.032));
    });
    const framed = hints.filter((hint) => hint.kind === "rails" && onSide(hint.from, hint.to, spanTolerance)
        && [hint.from, hint.to].every((p) => solid.some((wall) => near(p, wall, span * 0.045)))
        && supported(samples, hint, span * 0.025) === 0 && !edges.some((other) =>
            (other.boundary.kind === "door" || other.boundary.kind === "open") && supported([hint], other, span * 0.04) > 0));
    // Sometimes the model reports the solid span ending at a jamb instead of
    // the short frame starting there. Require the same measured wall end for
    // all three segments. A rail turning the corner belongs to another side.
    const adjoiningFrame = (edge: typeof edges[number]) => {
        const tolerance = span * 0.032;
        const side = onSide(edge.from, edge.to, tolerance);
        if (!side) return;
        const jambs = solid.filter(w => onSide(w.from, w.to, tolerance) === side
            && [edge.from, edge.to].every(p => near(p, w, tolerance)))
            .flatMap(w => [w.from, w.to]).filter(p => Math.min(planDistance(edge.from, p), planDistance(edge.to, p)) <= tolerance);
        if (!jambs.length) return;
        const candidates = hints.filter(h => h.kind === "rails" && onSide(h.from, h.to, tolerance) === side
            && jambs.some(p => Math.min(planDistance(h.from, p), planDistance(h.to, p)) <= tolerance)
            && supported(samples, h, span * 0.01) === 0);
        if (candidates.length !== 1) return;
        const [frame] = candidates;
        if (edges.some(other => other !== edge && other.boundary.kind !== "wall" && onSide(other.from, other.to, spanTolerance) === side
            && (near(frame.from, other, tolerance) || near(frame.to, other, tolerance)
                || near(other.from, frame, tolerance) || near(other.to, frame, tolerance)))) return;
        return frame;
    };
    // Two dark returns in a filled wall are stronger evidence than a
    // sliding track. Check both against independently sampled wall ends.
    const piers = new Set<Segment>();
    const intersectsFrame = (frame: Segment, other: Segment) =>
        supported([other], frame, span * 0.035) > 0 || supported([frame], other, span * 0.035) > 0;
    const insets = framed.filter(frame => {
        if (frame.insetFrame !== true) return false;
        const tolerance = span * 0.035;
        const side = onSide(frame.from, frame.to, tolerance);
        if (!side || hints.some(h => h !== frame && (h.kind === "swing" || h.kind === "rails") && intersectsFrame(frame, h))
            || edges.some(e => (e.boundary.kind === "door" || e.boundary.kind === "open") && intersectsFrame(frame, e))) return false;
        const jamb = (p: RoomPoint) => solid.find(s => onSide(s.from, s.to, tolerance) === side
            && Math.min(planDistance(p, s.from), planDistance(p, s.to)) <= tolerance);
        const start = jamb(frame.from), end = jamb(frame.to);
        if (!start || !end || start === end) return false;
        piers.add(start);
        piers.add(end);
        return true;
    });
    const fixed = edges.filter(({ boundary }) => boundary.kind !== "wall" && boundary.kind !== "open")
        .filter(edge => edge.boundary.kind !== "door" || !confirmedSwings.some(s => matchesGap(s, edge)))
        .filter((edge) => edge.boundary.kind === "door"
            ? (() => {
                const clipped = clippedToRoomSide(edge);
                const sameSideSolid = clipped && solid.filter(({ from, to }) => onSide(from, to, spanTolerance) === onSide(clipped.from, clipped.to, spanTolerance));
                return !clipped || coverage(sameSideSolid ?? [], clipped, span * 0.015, 41, 0, 1) < 41;
            })()
            : supported(floor, edge, span * 0.04) < 3)
        .flatMap((edge) => {
            if (edge.boundary.kind === "door") return [edge];
            // A model may span the whole wall, including both piers.
            // Only a unique, verified inset can shorten such an opening.
            const rails = hints.filter(hint => hint.kind === "rails"
                && (supported([hint], edge, span * 0.04) === 5 || insets.includes(hint) && supported([edge], hint, span * 0.04) === 5)
                && (supported([edge], hint, span * 0.04) === 5 || planDistance(edge.from, edge.to) >= planDistance(hint.from, hint.to) * 0.22)
                && !edges.some(other => other !== edge && other.boundary.kind !== "wall"
                    && (supported([hint], other, span * 0.02) > 0 || supported([other], hint, span * 0.02) > 0)));
            let rail = rails.length === 1 ? rails[0] : rails.length === 0 ? adjoiningFrame(edge) : undefined;
            // A full-width window contradicts continuous wall strokes behind
            // a segmented cabinet. Only a single framed opening sharing the
            // corner can resolve that conflict. Do not invent a cabinet.
            if (!rail && supported(solid, edge, span * 0.035) === 5
                && hints.some((candidate) => {
                    if (candidate.kind !== "casework" || !near(candidate.from, edge, span * 0.03)) return false;
                    const projection = projectToSegment(candidate.to, edge.from, edge.to);
                    const depth = planDistance(candidate.to, projection.point);
                    return depth > span * 0.06 && depth < span * 0.25
                        && planDistance(candidate.from, projection.point) > planDistance(edge.from, edge.to) * 0.8;
                })) {
                if (modelWindows.length !== 1 || framed.length !== 1
                    || ![framed[0].from, framed[0].to].some((p) => near(p, edge, span * 0.045))) return [];
                rail = framed[0];
            }
            if (!rail) return [edge];
            return [measuredOpening(edge.boundary.kind, rail)];
        });
    fixed.push(...confirmedSwings.map(s => measuredOpening("door", s)));
    for (const frame of insets) if (!fixed.some(e => intersectsFrame(frame, e))) fixed.push(measuredOpening("window", frame));
    // A single track could be a sliding door. Recover a missed corner window
    // only where two tracks meet at a convex corner and both stop at wall ends.
    for (const [index, corner] of room.entries()) {
        const prev = sides[(index + sides.length - 1) % sides.length], next = sides[index];
        const ax = prev.to.x - prev.from.x, ay = prev.to.y - prev.from.y;
        const bx = next.to.x - next.from.x, by = next.to.y - next.from.y;
        if ((ax * by - ay * bx) * winding < Math.hypot(ax, ay) * Math.hypot(bx, by) * 0.98) continue;
        const join = span * 0.032;
        const pair = [prev, next].map(side => {
            const rails = hints.filter(h => h.kind === "rails" && onSide(h.from, h.to, join) === side
                && Math.min(planDistance(h.from, corner), planDistance(h.to, corner)) < span * 0.01);
            if (rails.length !== 1) return;
            const track = rails[0];
            const end = planDistance(track.from, corner) > planDistance(track.to, corner) ? track.from : track.to;
            if (!solid.some(s => onSide(s.from, s.to, join) === side && Math.min(planDistance(end, s.from), planDistance(end, s.to)) <= join)
                || supported(samples, track, span * 0.01) > 0) return;
            const touches = (s: Segment) => supported([s], track, span * 0.01) > 0 || supported([track], s, span * 0.01) > 0;
            if (edges.some(e => (e.boundary.kind === "open" || e.boundary.kind === "door") && touches(e))
                || swings.some(touches)) return;
            return { track, taken: fixed.some(touches) };
        });
        if (pair[0] && pair[1]) for (const entry of pair) {
            if (entry && !entry.taken) fixed.push(measuredOpening("window", entry.track));
        }
    }
    const wallEdge = (from: RoomPoint, to: RoomPoint): typeof edges[number] => ({
        from, to, boundary: { kind: "wall", from: { x: from.x / aspect, y: from.y }, to: { x: to.x / aspect, y: to.y } },
    });
    const modelWalls = edges.filter(({ boundary }) => boundary.kind === "wall");
    const modelOpen = edges.filter(e => e.boundary.kind === "open" && !confirmedSwings.some(s => matchesGap(s, e)));
    const meets = (a: Segment, b: Segment) => [a.from, a.to].some((p) =>
        [b.from, b.to].some((q) => planDistance(p, q) <= span * 0.04));
    // Without raster samples, keep a model segment supported by a break
    // on the same side. Do not promote a traced selection rectangle to walls.
    const anchored = (edge: Segment, others: Segment[]) => {
        const side = onSide(edge.from, edge.to, spanTolerance);
        return side && others.some((other) => onSide(other.from, other.to, spanTolerance) === side
            && meets(edge, other) && coverage([other], edge, span * 0.02) < 2);
    };
    const recoveredWalls = solid.filter((sample) => onSide(sample.from, sample.to, spanTolerance)
        && (planDistance(sample.from, sample.to) >= span * 0.2 || piers.has(sample) || confirmedSwings.some(s => meets(sample, s)))
        && supported(fixed, sample, Math.min(span * 0.05, planDistance(sample.from, sample.to) * 0.2)) < 3)
        .map(({ from, to }) => wallEdge(from, to));
    const remainingWalls = modelWalls.filter((wall) => supported(recoveredWalls, wall, span * 0.05) < 3);
    const wallParts = [...remainingWalls, ...recoveredWalls].flatMap((wall) => {
        const side = onSide(wall.from, wall.to, spanTolerance);
        if (!side) return [wall];
        const floorGaps = floor.filter((gap) => onSide(gap.from, gap.to, spanTolerance) === side
            && near(planInterpolate(gap.from, gap.to, 0.5), wall, span * 0.06)
            && coverage(solidAtBoundary, gap, span * 0.04) < 2);
        const gaps = [...floorGaps, ...fixed, ...(!samples.length ? modelOpen : [])].flatMap((gap) => {
            if (onSide(gap.from, gap.to, spanTolerance) !== side) return [];
            const midpoint = planInterpolate(gap.from, gap.to, 0.5);
            if (!near(midpoint, wall, span * 0.06)) return [];
            const ends = [gap.from, gap.to].map((point) => projectToSegment(point, wall.from, wall.to).fraction).sort((a, b) => a - b);
            return ends[1] > ends[0] ? [ends] : [];
        }).sort((a, b) => a[0] - b[0]);
        if (!gaps.length) return [wall];
        const parts: typeof edges = [];
        const addPart = (start: number, end: number) => {
            if ((end - start) * planDistance(wall.from, wall.to) < span * 0.05) return;
            const from = planInterpolate(wall.from, wall.to, start);
            const to = planInterpolate(wall.from, wall.to, end);
            parts.push(wallEdge(from, to));
        };
        let cursor = 0;
        for (const [from, to] of gaps) {
            addPart(cursor, from);
            cursor = Math.max(cursor, to);
        }
        addPart(cursor, 1);
        return parts;
    }).filter((wall) => !onSide(wall.from, wall.to, spanTolerance)
        || supported(solid, wall, span * 0.05) >= 4
        || !samples.length && anchored(wall, [...fixed, ...modelOpen]));
    // On a TV wall a screen or shelf can produce a short second stroke.
    // Discard only fully contained, nearly coincident spans on the same side.
    const walls = wallParts.filter((wall, i) => {
        const side = onSide(wall.from, wall.to, spanTolerance);
        if (!side || !samples.length) return true;
        const length = planDistance(wall.from, wall.to);
        return !wallParts.some((other, j) => i !== j && onSide(other.from, other.to, spanTolerance) === side
            && (planDistance(other.from, other.to) > length || (planDistance(other.from, other.to) === length && j < i))
            && [wall.from, wall.to].every(p => near(p, other, span * 0.012)));
    });
    const barriers = [...walls, ...fixed, ...solidAtBoundary];
    const open = modelOpen.filter((edge) => planDistance(edge.from, edge.to) >= span * 0.04
        && onSide(edge.from, edge.to, spanTolerance)
        && (supported(floor, edge, span * 0.04) >= 4 || !samples.length && anchored(edge, walls))
        && supported(barriers, edge, span * 0.04) < 2);
    // A clear gap at a re-entrant corner between verified walls is often
    // omitted by the model. Do not extend this to empty outer page margins.
    for (const gap of floor) {
        const side = onSide(gap.from, gap.to, spanTolerance);
        if (!side || supported([...barriers, ...open], gap, span * 0.04) >= 2) continue;
        const index = sides.indexOf(side);
        const previous = sides[(index + sides.length - 1) % sides.length], next = sides[(index + 1) % sides.length];
        const concave = (a: Segment, b: Segment) =>
            ((a.to.x - a.from.x) * (b.to.y - b.from.y) - (a.to.y - a.from.y) * (b.to.x - b.from.x)) * winding < 0;
        if ((!concave(previous, side) && !concave(side, next))
            || !solid.some((line) => meets(line, gap)) && !floor.some((other) => other !== gap && meets(gap, other)
                && solid.some((line) => meets(other, line)))) continue;
        const from = gap.from, to = gap.to;
        open.push({ from, to, boundary: { kind: "open", from: { x: from.x / aspect, y: from.y }, to: { x: to.x / aspect, y: to.y } } });
    }
    const acceptedEdges = [...walls, ...fixed, ...open];
    const space = sides.flatMap((side) => {
        const direction = planDirection((side.to.y - side.from.y) * winding, (side.from.x - side.to.x) * winding);
        const alongX = Math.abs(side.to.x - side.from.x) >= Math.abs(side.to.y - side.from.y);
        const forward = alongX ? side.from.x < side.to.x : side.from.y < side.to.y;
        const describe = (edge: { from: RoomPoint; to: RoomPoint }, label: string) => {
            const positions = [edge.from, edge.to].map((point) => {
                const { fraction } = projectToSegment(point, side.from, side.to);
                return Math.round((forward ? fraction : 1 - fraction) * 20) * 5;
            }).sort((a, b) => a - b);
            if (positions[0] <= 5 && positions[1] >= 95) return `沿边为${label}`;
            const position = (positions[0] + positions[1]) / 2;
            const segment = position < 33 ? (alongX ? "左段" : "上段") : position > 67 ? (alongX ? "右段" : "下段") : "中段";
            return `${segment}为${label}（约从${alongX ? "左" : "上"}起 ${positions[0]}–${positions[1]}%）`;
        };
        const details = acceptedEdges.filter(({ from, to }) => onSide(from, to, spanTolerance) === side)
            .map((edge) => describe(edge, boundaryNames[edge.boundary.kind]));
        const floorDetails = floor.filter((edge) => onSide(edge.from, edge.to, spanTolerance) === side
            && coverage([...acceptedEdges, ...solidAtBoundary], edge, span * 0.04) < 3)
            .map((edge) => describe(edge, "连续地面，疑似与相邻空间相通"));
        const phrases = [...new Set([...details, ...floorDetails])];
        return phrases.length ? [`图纸${direction}侧，${phrases.join("，")}`] : [];
    }).join("。\n");

    const eye = toImage(camera.start), target = toImage(camera.end);
    const dx = target.x - eye.x, dy = target.y - eye.y;
    const reach = 2 * Math.hypot(aspect, 1) / Math.hypot(dx, dy);
    const landmarks: { front?: string; left?: string; right?: string } = {};
    // Sample the left and right of the forward view, inside the standard camera fan.
    const turn = Math.tan(Math.PI / 6);
    for (const [key, x, y] of [["front", dx, dy], ["left", dx + dy * turn, dy - dx * turn], ["right", dx - dy * turn, dy + dx * turn]] as const) {
        const rayEnd = { x: eye.x + x * reach, y: eye.y + y * reach };
        const first = acceptedEdges.flatMap(({ boundary, from, to }) => {
            const hit = segmentIntersection(eye, rayEnd, from, to);
            if (!hit) return [];
            const distance = planDistance(eye, hit);
            return distance > span * 0.02 ? [{ kind: boundary.kind, distance }] : [];
        }).sort((a, b) => a.distance - b.distance)[0];
        if (first) landmarks[key] = boundaryNames[first.kind];
    }

    alignRoomOutlines(geometry.furniture, edgeSamples, room, aspect, span);
    // A large rectangular "lamp" can be a merged desk and lamp. Require
    // a distinct round detail, a seat alongside, and no other desk there.
    for (const item of geometry.furniture.slice()) {
        const lamp = /台灯|桌灯/.test(item.visibleName ?? "");
        if (!["other", "side-table"].includes(item.kind) || (!lamp && !/边几|边桌/.test(item.visibleName ?? ""))
            || item.footprint.length !== 4 || item.shape !== "polygon") continue;
        const desk = item.footprint.map(toImage);
        const bounds = roomLocationBounds({ points: desk });
        const a = bounds.right - bounds.left, b = bounds.bottom - bounds.top;
        if (Math.min(a, b) < span * 0.12 || Math.max(a, b) < span * 0.24 || Math.max(a, b) > span * 0.6
            || Math.abs(signedArea(desk)) < a * b * 0.95) continue;
        const circles = hints.filter((hint) => hint.kind === "round" && planDistance(hint.from, hint.to) < Math.min(a, b) * 0.8
            && [hint.from, hint.to].every((p) => pointInPlanPolygon(p, desk, span * 0.008)));
        if (circles.length !== 1) continue;
        const center = planInterpolate(circles[0].from, circles[0].to, 0.5);
        const sides = desk.map((from, i) => ({ from, to: desk[(i + 1) % 4] })).filter((s) => planDistance(s.from, s.to) >= Math.max(a, b) * 0.9);
        const seats = geometry.furniture.filter((s) => s.kind === "chair" && sides.some((side) =>
            s.footprint.filter((p) => near(toImage(p), side, span * 0.09)).length >= 2));
        if (seats.length !== 1) continue;
        const overlap = geometry.furniture.filter((other) => other !== item
            && pointInPlanPolygon(center, other.footprint.map(toImage), span * 0.005));
        if (!lamp) {
            if (overlap.length === 1 && /台灯|桌灯/.test(overlap[0].visibleName ?? "")
                && Math.max(a, b) > Math.min(a, b) * 1.55) {
                item.kind = "table";
                item.visibleName = "书桌";
                item.appearanceSuggestion = undefined;
            }
            continue;
        }
        if (overlap.length) continue;
        geometry.furniture.push({ kind: "table", visibleName: "书桌", shape: "polygon", footprint: item.footprint });
        const { from, to } = circles[0];
        item.footprint = [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }].map(({ x, y }) => ({ x: x / aspect, y }));
        item.shape = "ellipse";
    }
    // A cropped sofa can miss its back strip. Only refine a unique straight
    // sofa with agreeing long edges and overlapping seating, never a sectional.
    const seats = hints.filter(hint => hint.kind === "seat-outline");
    const matchesSeat = (hint: typeof hints[number], item: typeof geometry.furniture[number]) => {
        if (item.kind !== "sofa" || item.shape !== "polygon" || item.footprint.length !== 4
            || item.armrests === false || /转角|组合|贵妃|[LU]\s*[型形]/i.test(item.visibleName ?? "")) return false;
        const points = item.footprint.map(toImage);
        const { left, top, bottom, right } = roomLocationBounds({ points });
        if (Math.abs(signedArea(points)) < (right - left) * (bottom - top) * 0.95) return false;
        const w = hint.to.x - hint.from.x, h = hint.to.y - hint.from.y;
        const along = (start: number, end: number, p: number, q: number) =>
            Math.max(Math.abs(start - p), Math.abs(end - q)) <= (end - start) * 0.12;
        const across = (start: number, end: number, p: number, q: number) =>
            Math.min(end, q) - Math.max(start, p) >= Math.max(end - start, q - p) * 0.55;
        return w > 0 && h > 0 && (w > h ? along : across)(hint.from.x, hint.to.x, left, right)
            && (w > h ? across : along)(hint.from.y, hint.to.y, top, bottom);
    };
    const measuredCushions = new Map<typeof geometry.furniture[number], number>();
    for (const hint of seats) {
        const matched = geometry.furniture.filter(item => matchesSeat(hint, item));
        if (matched.length !== 1 || seats.filter(h => matchesSeat(h, matched[0])).length !== 1) continue;
        const { from, to, backEdge } = hint;
        const points = [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }];
        if (backEdge === undefined || !Number.isInteger(backEdge) || !points[backEdge]
            || !points.every(p => pointInPlanPolygon(p, room, span * 0.003))) continue;
        if (geometry.furniture.some(item => {
            if (item === matched[0] || item.kind === "rug") return false;
            const { left, right, top, bottom } = roomLocationBounds({ points: item.footprint.map(toImage) });
            return pointInPlanPolygon({ x: (left + right) / 2, y: (top + bottom) / 2 }, points, 0);
        })) continue;
        matched[0].footprint = points.map(({ x, y }) => ({ x: x / aspect, y }));
        matched[0].backEdge = backEdge;
        const count = hint.cushionCount;
        if (count !== undefined && Number.isInteger(count) && count >= 2 && count <= 4) measuredCushions.set(matched[0], count);
    }
    // Hints refine recognized objects only. Never move a lamp to a different tabletop.
    for (const hint of hints) {
        const lamp = hint.kind === "round";
        if (!lamp && hint.kind !== "casework") continue;
        const box = roomLocationBounds({ points: [hint.from, hint.to] });
        const w = box.right - box.left, h = box.bottom - box.top;
        if (w <= 0 || h <= 0) continue;
        const center = planInterpolate(hint.from, hint.to, 0.5);
        const matches = geometry.furniture.filter((item) => {
            // A nearby generic cabinet outline can be a basin surround or
            // an adjacent section. Keep fixture footprints and back edges intact.
            if (fixtureKind(item.visibleName ?? "")) return false;
            if (lamp ? item.kind !== "other" || !/台灯|桌灯/.test(item.visibleName ?? "")
                : !["low-cabinet", "tall-cabinet"].includes(item.kind) || item.footprint.length !== 4) return false;
            const current = roomLocationBounds({ points: item.footprint.map(toImage) });
            const sizeX = current.right - current.left, sizeY = current.bottom - current.top;
            const prior = { x: (current.left + current.right) / 2, y: (current.top + current.bottom) / 2 };
            if (lamp) return Math.max(sizeX, sizeY) <= span * 0.2 && planDistance(center, prior) < Math.max(w, h)
                && geometry.furniture.some((table) => ["table", "side-table"].includes(table.kind)
                    && [prior, center].every((p) => pointInPlanPolygon(p, table.footprint.map(toImage), span * 0.004)));
            return sizeX > w * 0.55 && sizeY > h * 0.55 && sizeX < w * 1.4 && sizeY < h * 1.4
                && Math.abs(prior.x - center.x) < w * 0.25 && Math.abs(prior.y - center.y) < h * 0.25;
        });
        if (matches.length !== 1 || !pointInPlanPolygon(center, room, span * 0.003)) continue;
        const item = matches[0];
        item.footprint = [{ x: box.left / aspect, y: box.top }, { x: box.right / aspect, y: box.top },
            { x: box.right / aspect, y: box.bottom }, { x: box.left / aspect, y: box.bottom }];
        item.backEdge = undefined;
        if (lamp) item.shape = "ellipse";
    }
    const allFurniture = mergeAdjacentWcTanks(geometry.furniture, aspect, outline).map((source) => {
        const { seatCenters, armrests, ...item } = source;
        const points = item.footprint.map(toImage);
        const bounds = roomLocationBounds({ points });
        const center = { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 };
        const appearance = furnitureAppearance(item, points);
        const fixture = fixtureKind(item.visibleName ?? "");
        const backEdge = fixture && fixture !== "screen" ? item.backEdge : checkedBackEdge(item, points, appearance);
        const seatCount = item.kind === "sofa" && appearance.startsWith("直排沙发")
            ? measuredCushions.get(source) ?? checkedSofaSeatCount(seatCenters?.map(toImage), points) : undefined;
        return { item: { ...item, backEdge, ...(armrests !== undefined ? { armrests } : {}) }, fixture, points, center, bounds, appearance, seatCount, armrests };
    });
    const withinRoom = (point: RoomPoint) => pointInPlanPolygon(point, room, span * 0.003);
    const roomPolygon = toPolygon(room);
    const locatedFurniture = allFurniture.filter(({ item, points, bounds }) => {
        if (item.visibleName && /^(?:单开|双开|推拉|平开|入户|房间|卧室|卫生间|厨房|阳台|落地|飘|玻璃|移)?(?:门|窗|门扇|门洞|窗户|窗框|窗台)$/.test(item.visibleName)) return false;
        // A thin unclassified outline tracing a recognized window frame is the frame itself.
        if (item.kind === "other" && !item.visibleName) {
            const w = bounds.right - bounds.left, h = bounds.bottom - bounds.top;
            if (Math.min(w, h) < Math.max(w, h) * 0.12 && fixed.some(({ boundary, from, to }) =>
                (boundary.kind === "window" || boundary.kind === "glazing")
                && points.every((p) => near(p, { from, to }, span * 0.025)))) return false;
        }
        const footprint = toPolygon(points);
        return intersectionArea(footprint, roomPolygon) > ringArea(footprint[0]) * 0.5;
    });
    // A separately labelled tank can duplicate the rectangle at the back
    // of a WC. Keep independent, adjacent or ambiguous tanks in the inventory.
    const toilets = locatedFurniture.filter(({ fixture }) => fixture === "wc");
    const distinctFurniture: typeof locatedFurniture = [];
    for (const entry of locatedFurniture) {
        const { item, bounds } = entry;
        if (/^(?:马桶|坐便器|座便器)?水箱$/.test(item.visibleName ?? "") && toilets.length) {
            const tank = toPolygon(entry.points), area = ringArea(tank[0]);
            const contained = toilets.filter(wc => area < Math.abs(signedArea(wc.points)) * 0.45
                && intersectionArea(tank, toPolygon(wc.points)) >= area * 0.95);
            if (contained.length === 1) continue;
        }
        const tolerance = 0.08 * Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top);
        const duplicate = distinctFurniture.some((other) => other.item.kind === item.kind && other.item.shape === item.shape
            && other.fixture === entry.fixture
            && (["left", "right", "top", "bottom"] as const).every((side) => Math.abs(bounds[side] - other.bounds[side]) <= tolerance));
        if (!duplicate) distinctFurniture.push(entry);
    }
    const sofas = distinctFurniture.filter(({ item }) => item.kind === "sofa");
    const tables = distinctFurniture.filter(({ item }) => item.kind === "coffee-table");
    const tvs = distinctFurniture.filter(({ item }) => item.kind === "tv");
    const media = tvs.length ? tvs : distinctFurniture.filter(({ item }) => item.kind === "tv-console");
    const barCounters = allFurniture.filter(({ item }) => item.kind === "bar-counter");
    const roundTables = tables.filter(({ appearance }) => appearance === "近圆形");
    const tableRadii = new Map(roundTables.map((table) => {
        const axes = furnitureAxes(table.points);
        return [table, Math.min(axes.width, axes.depth) / 2] as const;
    }));
    const overlappingTables = new Map(roundTables.map((table) => {
        const radius = tableRadii.get(table)!;
        const overlap = roundTables.filter((other) => {
            if (table === other) return false;
            const otherRadius = tableRadii.get(other)!;
            const distance = planDistance(table.center, other.center);
            const tolerance = 0.05 * Math.min(radius, otherRadius);
            return distance > Math.abs(radius - otherRadius) + tolerance && distance < radius + otherRadius - tolerance;
        });
        return [table, overlap] as const;
    }));
    const alignmentTo = (from: RoomPoint, to: RoomPoint, heading: RoomPoint) => {
        const distance = planDistance(from, to);
        return distance > span * 0.08 ? ((to.x - from.x) * heading.x + (to.y - from.y) * heading.y) / distance : 0;
    };
    const sofa = sofas.length === 1 ? sofas[0] : undefined;
    let estimatedSofaBack: number | undefined;
    if (sofa && sofa.appearance.startsWith("直排沙发")) {
        const { points, center, item } = sofa;
        const longEdges = points.map((point, index) => ({ index, length: planDistance(point, points[(index + 1) % points.length]) }));
        const maxLength = Math.max(...longEdges.map(({ length }) => length));
        const candidates = longEdges.filter(({ length }) => length >= maxLength * 0.72).map(({ index }) => {
            const front = edgeFront(index, points);
            const a = points[index], b = points[(index + 1) % points.length];
            const againstWall = walls.some((wall) => [a, b].every((point) => near(point, wall, span * 0.085))
                && alignmentTo(center, projectToSegment(center, wall.from, wall.to).point, front) < -0.65);
            const towardTables = tables.length > 0 && tables.every((table) => planDistance(center, table.center) <= span * 1.1
                && alignmentTo(center, table.center, front) > 0.6);
            const towardMedia = media.length === 1 && alignmentTo(center, media[0].center, front) > 0.75;
            return { index, towardTables, againstWall, towardMedia };
        });
        const supported = candidates.filter(({ towardTables, againstWall, towardMedia }) => towardTables && (againstWall || towardMedia));
        if (supported.length === 1) {
            estimatedSofaBack = supported[0].index;
        } else if (item.backEdge !== undefined) {
            const front = edgeFront(item.backEdge, points);
            const contradictsTables = tables.length > 0 && tables.every((table) => planDistance(center, table.center) <= span * 1.1
                && alignmentTo(center, table.center, front) < -0.65);
            const facesWall = candidates.some(({ againstWall, index }) => againstWall && alignmentTo(center,
                planInterpolate(points[index], points[(index + 1) % points.length], 0.5), front) > 0.65);
            if (contradictsTables || facesWall) item.backEdge = undefined;
        }
        if (estimatedSofaBack !== undefined) item.backEdge = estimatedSofaBack;
    }
    const percent = (fraction: number) => Math.round(fraction * 20) * 5;
    const furniturePlan = distinctFurniture.map((entry) => {
        const { item, points, center, appearance, bounds, seatCount, armrests } = entry;
        const x = (center.x - left) / width, y = (center.y - top) / height;
        const column = x < 1 / 3 ? "左" : x > 2 / 3 ? "右" : "";
        const row = y < 1 / 3 ? "上" : y > 2 / 3 ? "下" : "";
        const side = row || column ? `房间靠图纸${row}${column}侧` : "房间中部";
        const adjacentWall = walls.flatMap((wall) => {
            if (!onSide(wall.from, wall.to, spanTolerance)) return [];
            const contact = points.reduce((length, p, i) => {
                const q = points[(i + 1) % points.length];
                return near(p, wall, span * 0.05) && near(q, wall, span * 0.05) ? length + planDistance(p, q) : length;
            }, 0);
            return contact > 0 ? [{ wall, contact }] : [];
        }).sort((a, b) => b.contact - a.contact)[0]?.wall;
        const wallSide = adjacentWall && onSide(adjacentWall.from, adjacentWall.to, spanTolerance);
        const wallDirection = wallSide && planDirection((wallSide.to.y - wallSide.from.y) * winding, (wallSide.from.x - wallSide.to.x) * winding);
        const sofaDirection = sofa && item !== sofa.item && planDistance(center, sofa.center) < span * 0.7
            ? planDirection(center.x - sofa.center.x, center.y - sofa.center.y) : undefined;
        const overlaps = overlappingTables.get(entry);
        const pairedTable = overlaps?.length === 1 && overlappingTables.get(overlaps[0])?.length === 1 ? overlaps[0] : undefined;
        const overlappingEllipse = !overlaps && !entry.fixture && item.shape === "ellipse" && distinctFurniture.find((other) => !other.fixture && other.item !== item && other.item.kind === item.kind
            && other.item.shape === "ellipse" && planDistance(center, other.center) < (Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top)
                + Math.min(other.bounds.right - other.bounds.left, other.bounds.bottom - other.bounds.top)) / 2);
        const overlapsSelection = points.some((point) => !withinRoom(point));
        const front = item.backEdge === undefined ? undefined : edgeFront(item.backEdge, points);
        const direction = front && planDirection(front.x, front.y);
        const towardMedia = front && item === sofa?.item && media.length === 1 && alignmentTo(center, media[0].center, front) > 0.75;
        const orientation = direction ? `图纸${direction}方${item === sofa?.item && estimatedSofaBack !== undefined ? "（按墙线或电视与茶几的位置共同推定）" : ""}` : undefined;
        const locationDetail = x >= 0 && x <= 1 && y >= 0 && y <= 1 ? `中心约在选区左起 ${percent(x)}%、上起 ${percent(y)}%` : "";
        const footprintWidth = percent((bounds.right - bounds.left) / width);
        const footprintHeight = percent((bounds.bottom - bounds.top) / height);
        const extent = [
            footprintWidth > 0 && `横向约占选区宽度 ${footprintWidth}%`,
            footprintHeight > 0 && `纵向约占选区进深 ${footprintHeight}%`,
        ].filter(Boolean).join("，");
        const sofaRelation = sofaDirection && item.kind !== "rug" ? `位于沙发的图纸${sofaDirection}方` : "";
        const rugRelation = item.kind === "rug" && tables.length > 0 && tables.every((table) => pointInPlanPolygon(table.center, points, span * 0.003))
            ? "铺在茶几下方" : "";
        const barRelation = item.kind === "bar-stool" && barCounters.some((counter) => counter.points.some((from, index) => {
            const to = counter.points[(index + 1) % counter.points.length];
            if (planDistance(from, to) < span * 0.2) return false;
            const projection = projectToSegment(center, from, to);
            return projection.fraction > 0 && projection.fraction < 1 && planDistance(center, projection.point) < span * 0.12;
        })) ? "沿吧台一侧摆放" : "";
        const relatedTables = overlaps?.length ? overlaps : overlappingEllipse ? [overlappingEllipse] : [];
        const overlapRelation = relatedTables.length
            ? `与清单第 ${relatedTables.map((other) => distinctFurniture.indexOf(other) + 1).join("、")} 项台面投影相叠` : "";
        const sizePeer = pairedTable || overlappingEllipse;
        const sizeRatio = sizePeer ? Math.abs(signedArea(points) / signedArea(sizePeer.points)) : 1;
        const pairSize = sizeRatio > 1.22 ? "两件中较大" : sizeRatio < 1 / 1.22 ? "两件中较小" : "";
        const seatLabel = seatCount ? `${"双三四五六七八"[seatCount - 2]}座` : "";
        const isStool = item.kind === "stool" || item.kind === "bar-stool";
        const outlines = pairedTable ? "双圆形组合茶几中的一张圆几"
            : isStool && item.shape === "ellipse" ? `${appearance}座面` : `${seatLabel}${appearance}`;
        const armrestLabel = armrests === undefined ? "" : armrests ? "带扶手" : "无扶手";
        const unknownFront = (item.kind === "sofa" || item.kind === "chair") && !orientation ? "正面待确认" : "";
        const relativePosition = [side, wallDirection ? `贴近图纸${wallDirection}侧墙线` : "", sofaRelation, rugRelation,
            towardMedia ? `面向${furnitureNames[media[0].item.kind]}` : "", barRelation, pairSize, overlapRelation, locationDetail,
            overlapsSelection ? "轮廓部分跨过选区边缘" : ""].filter(Boolean).join("，");
        const furniture = { category: item.visibleName || furnitureNames[item.kind], count: 1, relativePosition, orientation,
            symbol: { kind: item.kind, shape: item.shape, footprint: item.footprint, backEdge: item.backEdge,
                ...(armrests !== undefined ? { armrests } : {}) },
            appearance: [outlines, armrestLabel, unknownFront, item.tvEvidence === "label" ? "电视标注" : item.tvEvidence === "screen" ? "薄屏轮廓" : "", extent].filter(Boolean).join("，"),
            ...(item.appearanceSuggestion ? { designDescription: item.appearanceSuggestion, designDescriptionSource: "ai" as const } : {}) };
        return item.kind === "sofa" ? reconcileRecognizedSofa(furniture) : furniture;
    });

    const structureEdges = acceptedEdges.filter(({ from, to }) => onSide(from, to, spanTolerance))
        .map(({ boundary }) => boundary);
    const surroundingEdges = acceptedEdges.filter((edge) => !onSide(edge.from, edge.to, spanTolerance)).map(({ boundary }) => boundary);
    const perspectiveBoundaries = [...structureEdges, ...surroundingEdges];
    // A row of panels outside the room can hide a recess between fragments
    // of backing wall. Keep both actual wall segments in the structure list.
    const panelFaces = hints.flatMap(hint => {
        if (hint.kind !== "panel-face") return [];
        const side = onSide(hint.from, hint.to, span * 0.02);
        if (!side || [...fixed, ...modelOpen, ...floor].some(edge => onSide(edge.from, edge.to, spanTolerance) === side)) return [];
        const support = solid.filter(s => onSide(s.from, s.to, spanTolerance) === side && [s.from, s.to].every(p => {
            const depth = planDistance(p, projectToSegment(p, side.from, side.to).point);
            return depth >= span * 0.05 && !pointInPlanPolygon(p, room, 0);
        }));
        if (support.length < 2 || coverage(support, hint, spanTolerance, 15, 0, 1) < 8) return [];
        return [{ from: { x: hint.from.x / aspect, y: hint.from.y }, to: { x: hint.to.x / aspect, y: hint.to.y } }];
    });
    return { furniturePlan, space: space ? `${space}。` : "", landmarks, structureEdges,
        perspective: { boundaries: perspectiveBoundaries, furniture: distinctFurniture.map(({ item }) => item),
            ...(panelFaces.length ? { panelFaces } : {}) } };
}
