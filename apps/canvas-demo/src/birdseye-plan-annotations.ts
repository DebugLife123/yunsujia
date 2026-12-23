type Point = { x: number; y: number };
type Segment = { start: Point; end: Point };
type Stroke = { points: Point[]; trim: number; doorArc?: true };
type DoorSwing = { center: Point; radius: number; from: number; sweep: number; score: number };

const interpolate = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function traceSegment({ start, end }: Segment) {
    const samples = Math.max(1, Math.ceil(distance(start, end)));
    return Array.from({ length: samples + 1 }, (_, index) => interpolate(start, end, index / samples));
}

function traceArc(center: Point, radius: number, from: number, sweep: number, count = Math.ceil(radius * Math.abs(sweep))) {
    return Array.from({ length: count + 1 }, (_, index) => {
        const angle = from + sweep * index / count;
        return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
    });
}

function nearbyInk(point: Point, thin: (x: number, y: number) => boolean, reach: number) {
    const x = Math.round(point.x), y = Math.round(point.y);
    for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
            if (thin(x + dx, y + dy)) return true;
        }
    }
    return false;
}

function doorSwings(width: number, height: number, ink: (x: number, y: number) => boolean, thin: (x: number, y: number) => boolean) {
    const scale = Math.max(width, height);
    const minLength = Math.max(16, Math.round(scale * 0.017));
    const maxLength = Math.round(scale * 0.068);
    const found: DoorSwing[] = [];
    for (const vertical of [false, true]) {
        const along = vertical ? height : width, across = vertical ? width : height;
        const point = (i: number, j: number) => vertical ? { x: j, y: i } : { x: i, y: j };
        const dark = (i: number, j: number) => vertical ? ink(j, i) : ink(i, j);
        for (let row = 4; row < across - 4; row++) {
            for (let col = 0; col < along;) {
                if (!dark(col, row)) { col++; continue; }
                const first = col;
                while (col < along && dark(col, row)) col++;
                const length = col - first - 1;
                if (length < minLength || length > maxLength) continue;
                const middle = first + Math.round(length / 2);
                if (dark(middle, row - 3) && dark(middle, row + 3)) continue;
                for (const direction of [-1, 1]) {
                    const hinge = direction === 1 ? first : col - 1;
                    const from = vertical ? direction * Math.PI / 2 : direction === 1 ? 0 : Math.PI;
                    for (const quadrant of [-1, 1]) {
                        const sweep = quadrant * Math.PI / 2;
                        const seed = traceArc(point(hinge, row), length, from, sweep, 6).slice(1, -1);
                        if (seed.filter((sample) => nearbyInk(sample, thin, 5)).length < 3) continue;
                        let best: DoorSwing | undefined;
                        for (let offset = -2; offset <= 2; offset++) {
                            const center = point(hinge, row + offset);
                            for (let delta = -4; delta <= 4; delta++) {
                                const radius = length + delta;
                                const samples = traceArc(center, radius, from, sweep, 24).slice(3, -3);
                                // Dashed swing arcs leave regular gaps. Require support in all
                                // three parts of the arc and a jamb at its far end.
                                const support = samples.map((sample) => nearbyInk(sample, thin, 1));
                                const hits = support.filter(Boolean).length;
                                if (hits < 10) continue;
                                if (hits < 17) {
                                    if ([0, 6, 12].some((start) => support.slice(start, start + 6).filter(Boolean).length < 2)) continue;
                                    const end = { x: center.x + radius * Math.cos(from + sweep), y: center.y + radius * Math.sin(from + sweep) };
                                    if (!nearbyInk(end, ink, 5)) continue;
                                }
                                const score = hits * 2 + samples.filter((sample) => nearbyInk(sample, thin, 0)).length;
                                if (!best || score > best.score) best = { center, radius, from, sweep, score };
                            }
                        }
                        if (!best) continue;
                        const candidate = best;
                        const duplicate = found.findIndex((match) => distance(match.center, candidate.center) <= 9
                            && Math.abs(match.radius - candidate.radius) <= 12
                            && Math.cos(match.from + match.sweep / 2 - from - sweep / 2) > 0.99);
                        if (duplicate < 0) found.push(candidate);
                        else if (candidate.score > found[duplicate].score) found[duplicate] = candidate;
                    }
                }
            }
        }
    }
    return found;
}

function diagonalSegments(width: number, height: number, thin: (x: number, y: number) => boolean): Segment[] {
    const points: Point[] = [];
    for (let y = 4; y < height - 4; y++) {
        for (let x = 4; x < width - 4; x++) {
            if (thin(x, y) && !thin(x - 3, y) && !thin(x + 3, y) && !thin(x, y - 3) && !thin(x, y + 3)) {
                points.push({ x, y });
                // Dense textures do not provide a reliable basis for matching drafting symbols.
                if (points.length > 50_000) return [];
            }
        }
    }
    const minimum = Math.max(48, Math.round(Math.min(width, height) * 0.052));
    const diagonal = Math.ceil(Math.hypot(width, height));
    const segments: Segment[] = [];
    for (let degrees = 17; degrees <= 163; degrees++) {
        if (degrees > 73 && degrees < 107) continue;
        const angle = degrees * Math.PI / 180, dx = Math.cos(angle), dy = Math.sin(angle);
        const bins = new Uint32Array(2 * diagonal + 1);
        const offsets = points.map(({ x, y }) => Math.round(y * dx - x * dy) + diagonal);
        for (const offset of offsets) bins[offset]++;
        const peaks: Array<{ index: number; count: number }> = [];
        for (let index = 2; index < bins.length - 2; index++) {
            if (bins[index] < bins[index - 1] || bins[index] < bins[index + 1]) continue;
            const count = bins[index - 1] + bins[index] + bins[index + 1];
            if (count >= minimum * 0.34) peaks.push({ index, count });
        }
        for (const { index } of peaks.sort((a, b) => b.count - a.count).slice(0, 8)) {
            const along = new Set<number>();
            points.forEach(({ x, y }, pointIndex) => {
                if (Math.abs(offsets[pointIndex] - index) <= 2) along.add(Math.round(x * dx + y * dy));
            });
            const ordered = [...along].sort((a, b) => a - b);
            let start = 0;
            for (let end = 1; end <= ordered.length; end++) {
                if (end < ordered.length && ordered[end] - ordered[end - 1] <= 14) continue;
                const length = ordered[end - 1] - ordered[start];
                if (length >= minimum && length <= Math.max(width, height) * 0.3 && end - start >= length * 0.38) {
                    const cross = index - diagonal;
                    const position = (value: number) => ({ x: value * dx - cross * dy, y: value * dy + cross * dx });
                    segments.push({ start: position(ordered[start]), end: position(ordered[end - 1]) });
                }
                start = end;
            }
        }
    }
    return segments;
}

function sightLines(width: number, height: number, thin: (x: number, y: number) => boolean) {
    const segments = diagonalSegments(width, height, thin);
    const tolerance = Math.max(9, Math.round(Math.max(width, height) * 0.01));
    const fans: Array<{ tip: Point; strokes: Stroke[]; score: number }> = [];
    const byStart = new Map<string, Segment[]>();
    const key = (x: number, y: number) => `${x},${y}`;
    const coordinate = (value: number) => Math.floor(value / tolerance);
    for (const segment of segments) {
        for (const ray of [segment, { start: segment.end, end: segment.start }]) {
            const id = key(coordinate(ray.start.x), coordinate(ray.start.y));
            const group = byStart.get(id);
            if (group) group.push(ray);
            else byStart.set(id, [ray]);
        }
    }
    for (const rays of byStart.values()) {
        for (const first of rays) {
            const x = coordinate(first.start.x), y = coordinate(first.start.y);
            const nearby: Segment[] = [];
            for (let row = y - 1; row <= y + 1; row++) {
                for (let col = x - 1; col <= x + 1; col++) {
                    const group = byStart.get(key(col, row));
                    if (group) nearby.push(...group);
                }
            }
            for (const second of nearby) {
                if (second.end.x <= first.end.x || distance(first.start, second.start) > tolerance) continue;
                const tip = interpolate(first.start, second.start, 0.5);
                const length = distance(tip, first.end), other = distance(tip, second.end);
                if (Math.abs(length - other) > Math.max(length, other) * 0.3) continue;
                const from = Math.atan2(first.end.y - tip.y, first.end.x - tip.x);
                const to = Math.atan2(second.end.y - tip.y, second.end.x - tip.x);
                const sweep = Math.atan2(Math.sin(to - from), Math.cos(to - from));
                if (Math.abs(sweep) < 0.35 || Math.abs(sweep) > 1.85) continue;
                // Require a dotted arc or chord, so ordinary diagonals that meet do not form a match.
                const chord = traceSegment({ start: first.end, end: second.end });
                const arc = traceArc(tip, (length + other) / 2, from, sweep);
                const connector = [arc, chord].map((points) => {
                    const samples = points.slice(8, -8);
                    const hits = samples.filter((point) => nearbyInk(point, thin, 2)).length;
                    return { points, ratio: hits / samples.length };
                }).filter(({ ratio }) => ratio >= 0.24 && ratio <= 0.84).sort((left, right) => right.ratio - left.ratio)[0];
                if (!connector) continue;
                const fan = { tip, strokes: [traceSegment(first), traceSegment(second), connector.points].map((points) => ({ points, trim: 2 })), score: connector.ratio };
                const duplicate = fans.findIndex((match) => distance(match.tip, tip) < tolerance * 2);
                if (duplicate < 0) fans.push(fan);
                else if (fan.score > fans[duplicate].score) fans[duplicate] = fan;
            }
        }
    }
    return fans.flatMap(({ strokes }) => strokes);
}

export function removeBirdseyePlanAnnotations(image: ImageData, signal: AbortSignal) {
    signal.throwIfAborted();
    const { width, height, data } = image;
    const luminance = new Uint8Array(width * height);
    for (let pixel = 0; pixel < luminance.length; pixel++) {
        const channel = pixel * 4;
        luminance[pixel] = Math.round((data[channel] * 3 + data[channel + 1] * 6 + data[channel + 2]) / 10);
    }
    const light = (x: number, y: number) => x < 0 || x >= width || y < 0 || y >= height ? 255 : luminance[y * width + x];
    const ink = (x: number, y: number) => light(x, y) < 147;
    const thin = (x: number, y: number) => {
        const value = light(x, y);
        return value < 174 && (
            Math.min(light(x - 3, y), light(x + 3, y)) >= value + 36
            || Math.min(light(x, y - 3), light(x, y + 3)) >= value + 36
        );
    };
    // Fine, antialiased drafting lines can be much lighter than wall or camera strokes.
    const doorLine = (x: number, y: number) => light(x, y) < 226
        && (Math.min(light(x - 3, y), light(x + 3, y)) > light(x, y) + 16
            || Math.min(light(x, y - 3), light(x, y + 3)) > light(x, y) + 16);
    const doors = doorSwings(width, height, (x, y) => ink(x, y) || doorLine(x, y), doorLine);
    const strokes: Stroke[] = doors.map(({ center, radius, from, sweep }) => ({ points: traceArc(center, radius, from, sweep), trim: 3, doorArc: true }));
    signal.throwIfAborted();
    strokes.push(...sightLines(width, height, thin));
    signal.throwIfAborted();
    // Fill only thin dark pixels near a confirmed stroke. Bright, similar samples
    // on both sides prevent the cleanup from painting across an object boundary.
    const onStraightEdge = (x: number, y: number) => {
        const continuous = (dx: number, dy: number) => {
            let length = 1;
            for (const direction of [-1, 1]) {
                for (let step = 1; step <= 6 && ink(x + step * dx * direction, y + step * dy * direction); step++) length++;
            }
            return length >= 7;
        };
        return ink(x, y) && (continuous(1, 0) || continuous(0, 1));
    };
    for (const { points, trim, doorArc } of strokes) {
        for (let index = trim; index < points.length - trim; index++) {
            const point = points[index], before = points[index - 1], after = points[index + 1];
            const size = distance(before, after);
            if (!size) continue;
            const nx = (after.y - before.y) / size, ny = (before.x - after.x) / size;
            const x1 = Math.round(point.x + nx * 4), y1 = Math.round(point.y + ny * 4);
            const x2 = Math.round(point.x - nx * 4), y2 = Math.round(point.y - ny * 4);
            const left = light(x1, y1), right = light(x2, y2);
            if (Math.min(left, right) < 155 || Math.abs(left - right) > 26) continue;
            if ([x1, x2].some((x) => x < 0 || x >= width) || [y1, y2].some((y) => y < 0 || y >= height)) continue;
            for (let offset = -3; offset <= 3; offset++) {
                const x = Math.round(point.x + nx * offset), y = Math.round(point.y + ny * offset);
                if (x < 0 || y < 0 || x >= width || y >= height || light(x, y) >= (left + right) / 2 - 4) continue;
                if (doorArc && onStraightEdge(x, y)) continue;
                const pixel = (y * width + x) * 4;
                for (let channel = 0; channel < 3; channel++) {
                    data[pixel + channel] = (data[(y1 * width + x1) * 4 + channel] + data[(y2 * width + x2) * 4 + channel]) / 2;
                }
            }
        }
    }
}
