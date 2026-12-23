import { normalizeRoomPolygon, type RoomLocationBounds, type RoomPoint } from "./room-location";

export type PlanRaster = { width: number; height: number; dark: Uint8Array };
export type UncoveredPlanArea = { bounds: RoomLocationBounds; point: RoomPoint };

export function readPlanRaster(image: ImageBitmap): PlanRaster | undefined {
    const scale = Math.min(1, 640 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    const width = canvas.width = Math.max(1, Math.round(image.width * scale));
    const height = canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const rgba = context.getImageData(0, 0, width, height).data;
    const dark = Uint8Array.from({ length: width * height }, (_, cell) =>
        Number(0.299 * rgba[cell * 4] + 0.587 * rgba[cell * 4 + 1] + 0.114 * rgba[cell * 4 + 2] <= 90));
    return { width, height, dark };
}

// Look for a continuous parallel stroke at a single offset, allowing for a door opening.
export function hasPlanWallStroke(a: RoomPoint, b: RoomPoint, raster: PlanRaster) {
    const { width, height, dark } = raster;
    const dx = (b.x - a.x) * width, dy = (b.y - a.y) * height;
    const length = Math.hypot(dx, dy);
    if (length < 12) return false;
    const samples = Math.min(48, Math.ceil(length / 2));
    for (let offset = -4; offset <= 4; offset++) {
        let hits = 0;
        for (let i = 0; i < samples; i++) {
            const t = (i + 0.5) / samples;
            const x = Math.round(a.x * width + t * dx - offset * dy / length);
            const y = Math.round(a.y * height + t * dy + offset * dx / length);
            if (x >= 0 && x < width && y >= 0 && y < height) hits += dark[y * width + x];
        }
        if (hits >= samples * 0.74) return true;
    }
    return false;
}

// Only long strokes supported by a dark wall on the exterior side can move an edge.
export function snapRoomOutline(points: RoomPoint[], { width, height, dark }: PlanRaster) {
    const pixels = points.map(({ x, y }) => ({ x: x * width, y: y * height }));
    const signedArea = pixels.reduce((sum, { x, y }, index) => {
        const end = pixels[(index + 1) % pixels.length];
        return sum + x * end.y - y * end.x;
    }, 0);
    const segments = pixels.map((start, index) => {
        const end = pixels[(index + 1) % pixels.length];
        const dx = end.x - start.x, dy = end.y - start.y;
        if (Math.abs(dy) <= 1.5 && Math.abs(dx) >= 16) return { axis: "x" as const, start: start.x, end: end.x, line: (start.y + end.y) / 2 };
        if (Math.abs(dx) <= 1.5 && Math.abs(dy) >= 16) return { axis: "y" as const, start: start.y, end: end.y, line: (start.x + end.x) / 2 };
    });
    if (segments.some((segment, i) => !segment || segment.axis === segments[(i + 1) % segments.length]?.axis)) return;
    const at = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && dark[y * width + x] === 1;
    const snapped = segments.map((segment) => {
        if (!segment) return;
        const { axis, start, end, line } = segment;
        if (Math.abs(end - start) < 40) return;
        const inside = Math.sign(signedArea * (end - start)) * (axis === "x" ? 1 : -1);
        const wall = (along: number, across: number) => axis === "x" ? at(along, across) : at(across, along);
        const score = (across: number) => {
            let support = 0;
            for (let step = 1; step <= 12; step++) {
                const along = Math.round(start + (end - start) * (0.1 + step * 0.8 / 13));
                if (!wall(along, across + inside) && wall(along, across - 2 * inside) && wall(along, across - 4 * inside)) support++;
            }
            return support;
        };
        const current = Math.round(line);
        let best = current;
        let bestScore = Math.max(8, score(current) + 2);
        for (let shift = 1; shift <= 7; shift++) for (const direction of [-1, 1]) {
            const candidate = current + shift * direction;
            const support = score(candidate);
            if (support > bestScore) { best = candidate; bestScore = support; }
        }
        return best === current ? undefined : best;
    });
    if (!snapped.some((line) => line !== undefined)) return;
    return normalizeRoomPolygon(pixels.map(({ x, y }, index) => {
        const previous = (index + pixels.length - 1) % pixels.length;
        const horizontal = segments[index]?.axis === "x" ? index : previous;
        const vertical = horizontal === index ? previous : index;
        return { x: (snapped[vertical] ?? x) / width, y: (snapped[horizontal] ?? y) / height };
    }));
}

export function uncoveredPlanAreas({ width, height, dark }: PlanRaster, rooms: RoomPoint[][]): UncoveredPlanArea[] {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return [];
    context.lineWidth = 10;
    for (const points of rooms) {
        context.beginPath();
        points.forEach(({ x, y }, index) => index ? context.lineTo(x * width, y * height) : context.moveTo(x * width, y * height));
        context.closePath();
        context.fill();
        context.stroke();
    }
    const coverage = context.getImageData(0, 0, width, height).data;
    const rows = Array.from({ length: height }, () => ({ min: width, max: -1 }));
    const columns = Array.from({ length: width }, () => ({ min: height, max: -1 }));
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (!(dark[i] && dark[i - width] && dark[i + width] && dark[i - 1] && dark[i + 1])) continue;
        rows[y].min = Math.min(rows[y].min, x);
        rows[y].max = x;
        columns[x].min = Math.min(columns[x].min, y);
        columns[x].max = y;
    }
    const free = new Uint8Array(width * height);
    const squares = new Uint16Array(free.length);
    let footprint = 0;
    // Exclude the exterior margin. A gap is only a hint for visual review.
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        if (x <= rows[y].min || x >= rows[y].max || y <= columns[x].min || y >= columns[x].max) continue;
        footprint++;
        const i = y * width + x;
        if (dark[i] || coverage[i * 4 + 3]) continue;
        free[i] = 1;
        squares[i] = 1 + Math.min(squares[i - 1], squares[i - width], squares[i - width - 1]);
    }
    const queue = new Int32Array(free.length);
    const largest: (UncoveredPlanArea & { area: number })[] = [];
    for (let i = 0; i < free.length; i++) {
        if (!free[i]) continue;
        let size = 1, best = i;
        let left = width, top = height, right = 0, bottom = 0;
        queue[0] = i;
        free[i] = 0;
        for (let j = 0; j < size; j++) {
            const cell = queue[j], x = cell % width, y = Math.floor(cell / width);
            left = Math.min(left, x); right = Math.max(right, x);
            top = Math.min(top, y); bottom = Math.max(bottom, y);
            if (squares[cell] > squares[best]) best = cell;
            for (const adjacent of [cell - 1, cell + 1, cell - width, cell + width]) {
                if (!free[adjacent]) continue;
                free[adjacent] = 0;
                queue[size++] = adjacent;
            }
        }
        const square = squares[best];
        if (square < Math.max(10, Math.round(Math.max(width, height) * 0.02)) || size < footprint * 0.004
            || size < (right - left) * (bottom - top) * 0.2) continue;
        const centerX = best % width - (square - 1) / 2;
        const centerY = Math.floor(best / width) - (square - 1) / 2;
        largest.push({ area: size, point: { x: centerX / width, y: centerY / height },
            bounds: { left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height } });
    }
    return largest.sort((a, b) => b.area - a.area).slice(0, 3).map(({ bounds, point }) => ({ bounds, point }));
}
