// Camera-relative coordinates in the same approximate units as the furniture.
type ViewPoint = { x: number; z: number };
export type GuideWindow = { from: ViewPoint; to: ViewPoint; fullHeight: boolean };

// An ambient daylight cue only. Never add a window, mullion or sun direction.
function windowSources(windows: GuideWindow[], unit: number) {
    return windows.flatMap(({ from, to, fullHeight }) => {
        const dx = (to.x - from.x) / unit, dz = (to.z - from.z) / unit;
        const size = Math.hypot(dx, dz);
        if (size < 0.06) return [];
        return [{ x: from.x / unit, z: from.z / unit, dx, dz, inverseLength2: 1 / (size * size),
            weight: Math.min(1, size / 2.3) * (fullHeight ? 1 : 0.64) }];
    }).sort((a, b) => b.weight - a.weight).slice(0, 4);
}

// Inverse depth is affine on a plane. Two opposing samples cancel its slope,
// leaving the inside corner at a wall, a cushion seam or a leg touching the floor.
// Reject large jumps so a distant wall does not get a halo around a near chair.
function crease(a: number, mid: number, b: number, scale: number) {
    const bend = (a + b - 2 * mid) * scale;
    if (bend <= 0) return 0;
    const span = Math.max(Math.abs(a - mid), Math.abs(b - mid)) * scale;
    return Math.min(1, bend) * Math.max(0, 1 - span / 5);
}

// Only filter the scalar shadow mask. Keep depth IDs and projected edges sharp.
export function softenGuideShadow(shade: Uint8Array, width: number, height: number, radius: number,
    startRow = 0, passes = 1) {
    const temp = new Uint8Array(shade.length);
    const blur = (src: Uint8Array, dst: Uint8Array, offset: number, step: number, count: number) => {
        let sum = 0;
        for (let i = 0; i < Math.min(radius, count); i++) sum += src[offset + i * step];
        for (let i = 0; i < count; i++) {
            if (i + radius < count) sum += src[offset + (i + radius) * step];
            if (i > radius) sum -= src[offset + (i - radius - 1) * step];
            dst[offset + i * step] = Math.round(sum / (2 * radius + 1));
        }
    };
    for (let pass = 0; pass < passes; pass++) {
        for (let y = startRow; y < height; y++) blur(shade, temp, y * width, 1, width);
        for (let x = 0; x < width; x++) blur(temp, shade, startRow * width + x, width, height - startRow);
    }
}

// Start at actual edges. Spreading a contact outwards avoids duplicating the
// silhouette of a lamp or a chair at fixed screen-space sampling intervals.
function contactShading(inverse: Float32Array, width: number, height: number, focal: number) {
    const shadow = new Uint8Array(inverse.length);
    const decay = Math.exp(-1 / Math.max(1, focal * 0.013));
    function line(start: number, step: number, count: number) {
        let value = 0;
        for (let x = 1, i = start + step; x < count - 1; x++, i += step) {
            const mid = inverse[i];
            const c = mid > 0.025 ? crease(inverse[i - step], mid, inverse[i + step], focal / mid) : 0;
            const gap = Math.abs(mid - inverse[i - step]) > 0.04 * mid;
            value = Math.max(gap ? 0 : value * decay, c);
            shadow[i] = Math.max(shadow[i], Math.round(38 * value));
        }
    }
    for (let i = 0; i < inverse.length; i += width) {
        line(i, 1, width);
        line(i + width - 1, -1, width);
    }
    for (let i = 0; i < width; i++) {
        line(i, width, height);
        line(i + width * (height - 1), -width, height);
    }
    // An oblique joint lands between different samples in each scanline.
    // Blend the responses across adjacent rows to suppress vertical bands.
    softenGuideShadow(shadow, width, height, Math.max(1, Math.round(focal * 0.004)), 0, 2);
    return shadow;
}

export function lightGuideSurfaces(image: ImageData, depth: Float32Array, windows: GuideWindow[],
    unit: number, focal: number, eye: number, ceiling: number) {
    const { data, width, height } = image;
    const sources = windowSources(windows, unit);
    // Work on a private copy after visibility has been finalized. The neutral
    // backdrop continues through openings and never becomes structural evidence.
    const inverse = new Float32Array(depth.length);
    for (let y = 0; y < height; y++) {
        const dy = y + 0.5 - height / 2;
        const plane = Math.abs(dy) / (focal * (dy > 0 ? eye : ceiling - eye));
        for (let i = y * width; i < (y + 1) * width; i++) inverse[i] = depth[i] ? depth[i] * unit : plane;
    }
    const shadow = contactShading(inverse, width, height, focal);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x, mid = inverse[i];
            const z = 1 / Math.max(0.001, mid), side = (x + 0.5 - width / 2) * z / focal;
            let exposure = 1;
            if (sources.length) {
                let daylight = 0;
                for (const source of sources) {
                    const u = side - source.x, v = z - source.z;
                    const t = Math.min(1, Math.max(0, (u * source.dx + v * source.dz) * source.inverseLength2));
                    const along = u - source.dx * t, across = v - source.dz * t;
                    daylight += source.weight / (1 + (along * along + across * across) / 5);
                }
                exposure = 0.90 + 0.21 * Math.min(1, daylight);
            }
            const light = exposure * (1 - shadow[i] / 255);
            const offset = 4 * i;
            data[offset] *= light;
            data[offset + 1] *= light;
            data[offset + 2] *= light;
        }
    }
}
