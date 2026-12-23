import { softenGuideShadow } from "./room-perspective-light";

export type GuideSurfaces = {
    wall?: string;
    ceiling?: string;
    skirting?: string | null;
    floor?: { color?: string; pattern?: "plank" | "tile"; alongY?: boolean; glossy?: boolean };
};

// Use only explicit finishes. A style name, a piece of furniture, or a
// feature wall cannot determine a whole surface in the perspective guide.
const surfaces = {
    wall: /墙面|墙壁|墙漆|四面墙|白墙|灰墙/,
    ceiling: /天花|吊顶|平顶|顶面/,
    skirting: /踢脚(?:线|板)?/,
    floor: /地面|地板|地砖|地坪|地铺/,
};
type Surface = keyof typeof surfaces;
const palette: [RegExp, string][] = [
    [/黑胡桃|深胡桃|深棕|深木色/, "#74533c"],
    [/浅橡木|浅木色|原木色|白橡木/, "#d9bb94"],
    [/暖白|奶白|乳白|米白|象牙白/, "#f4eddf"],
    [/(?<!暖|奶|乳|米|牙|灰)白(?:色|墙|顶)|纯白|雪白/, "#f9f9f7"],
    [/米灰|暖灰|灰米/, "#cfc7bb"],
    [/浅灰|淡灰|灰白/, "#d3d4d3"],
    [/深灰|炭灰/, "#757778"],
    [/米色|浅米|米黄/, "#e1d1b7"],
    [/黑色|哑黑/, "#393838"],
];

function surfaceClauses(text: string, wholeHome = false) {
    const result: Partial<Record<Surface, string[]>> = {};
    // Never apply a room-specific exception in the whole-home description
    // to all other rooms. Commas can continue the same room's instructions.
    let scoped = false;
    for (const clause of text.normalize("NFKC").replace(/[ \t]/g, "").split(/[。，,、;；\n]/)) {
        if (wholeHome) {
            if (/全屋|全宅|整屋|所有房间/.test(clause)) scoped = false;
            if (/客厅|会客|卧室|主卧|次卧|客卧|餐厅|厨房|厨卫|卫生间|浴室|洗手间|书房|阳台|过道|玄关|儿童房|衣帽间|女孩房|男孩房/.test(clause)) scoped = true;
            if (scoped) continue;
        }
        const keys = (Object.keys(surfaces) as Surface[]).filter(k => surfaces[k].test(clause));
        for (const key of keys) (result[key] ??= []).push(keys.length === 1 ? clause : "");
    }
    return result;
}

export function guideSurfaces(style: string, room: string): GuideSurfaces {
    const global = surfaceClauses(style, true), local = surfaceClauses(room);
    const result: GuideSurfaces = {};
    for (const key of Object.keys(surfaces) as Surface[]) {
        // An uncertain local override must also suppress a conflicting global default.
        const clauses = local[key] ?? global[key];
        if (!clauses || clauses.some(c => !c)) continue;
        const text = clauses.join(" ");
        if (key === "skirting" && clauses.length === 1 && /(?:^|:|全屋)(?:不做|不要|取消|无|去掉)踢脚(?:线|板)?$/.test(text)) {
            result.skirting = null;
            continue;
        }
        if (/不|非|无|取消|改为|避免|待定|可能|或|[?？/]|背景墙|局部|单面|一面墙|[左右前后东西南北]侧?墙|床头|电视|沙发|桌|柜|椅|地毯|窗帘|灯具|窗框|门框|靠墙|挂墙|地板上|地面上/.test(text)) continue;
        const colors = palette.filter(([pattern]) => pattern.test(text));
        const color = colors.length === 1 ? colors[0][1] : undefined;
        if (key !== "floor") {
            if (color) result[key] = color;
            continue;
        }
        const wood = /木地板|实木复合地板|(?:地板|地面).*(?:橡木|胡桃木|实木)/.test(text);
        const tile = /地砖|瓷砖|地面.*(?:抛光砖|通体砖|大板砖)/.test(text);
        const vertical = /纵向|竖铺|竖向|沿图纸上下/.test(text);
        const horizontal = /横向|横铺|沿图纸左右/.test(text);
        const gloss = /亮光|高光|镜面|抛光/.test(text), matte = /哑光|亚光|柔光|磨砂/.test(text);
        if (wood && tile || vertical && horizontal || gloss && matte || colors.length > 1) continue;
        const floor: NonNullable<GuideSurfaces["floor"]> = {};
        if (color) floor.color = color;
        if (!/人字|鱼骨|拼花|斜铺|斜向|菱形|工字|六角|木纹砖|拼接|无缝/.test(text)) {
            if (wood) floor.pattern = "plank";
            if (tile) floor.pattern = "tile";
            if (vertical || horizontal) floor.alongY = vertical;
        }
        if (gloss || matte) floor.glossy = gloss;
        if (floor.color || floor.pattern || floor.glossy !== undefined) result.floor = floor;
    }
    return result;
}

type FloorView = {
    // Camera position relative to the room's plan origin in guide units.
    x: number; y: number; dx: number; dy: number; focal: number; eye: number; unit: number;
    reach: Float32Array;
};

type ViewPoint = { x: number; z: number };

// A missing wall must not turn into an infinite parquet floor. Bound each
// column by the farthest room edge or verified extension along its ray.
export function guideFloorReach(width: number, focal: number, unit: number, polygon: ViewPoint[], extension: ViewPoint[][]) {
    const reach = new Float32Array(width);
    const edges = polygon.map((a, i) => [a, polygon[(i + 1) % polygon.length]]);
    for (const [a, b] of [...edges, ...extension]) {
        if (a.z <= 0 && b.z <= 0) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        for (let col = 0; col < width; col++) {
            const slope = (col + 0.5 - width / 2) / focal;
            const denom = dx - slope * dz;
            if (!denom) continue;
            const t = (slope * a.z - a.x) / denom;
            if (t >= 0 && t <= 1) reach[col] = Math.max(reach[col], (a.z + t * dz) / unit);
        }
    }
    return reach;
}

// Reflect the final visible luminance about the projected foot of each
// surface. Never project an occluded pane or add any depth/ownership.
function reflectedLight({ width, height, data }: ImageData, depth: Float32Array, view: FloorView) {
    const field = new Uint8Array(depth.length);
    field.fill(128);
    const scale = 2 * view.eye * view.focal * view.unit;
    for (let i = 0; i < depth.length; i++) {
        if (!depth[i]) continue;
        const y = height - 1 - Math.floor(i / width) + Math.round(scale * depth[i]);
        if (y >= height || y < height / 2) continue;
        field[y * width + i % width] = (data[4 * i] + 2 * data[4 * i + 1] + data[4 * i + 2]) / 4;
    }
    softenGuideShadow(field, width, height, Math.max(1, Math.round(view.focal * 0.009)), Math.floor(height / 2), 2);
    return field;
}

// The plan stays fixed when the camera moves. The inverse projection uses
// the same right vector, eye height and pixel centers as the furniture.
export function drawGuideFloor(image: ImageData, depth: Float32Array, floor: NonNullable<GuideSurfaces["floor"]>, view: FloorView) {
    const { width, height, data } = image;
    const { x, y, dx, dy, focal, eye } = view;
    const wood = floor.pattern === "plank";
    const color = parseInt((floor.color ?? (wood ? "#d6b790" : "#d7d2c8")).slice(1), 16);
    const r = color >> 16, g = (color >> 8) & 255, b = color & 255;
    const reflection = floor.glossy ? reflectedLight(image, depth, view) : undefined;
    // Approximate scale only, matching the uncalibrated bitmap room.
    const length = wood ? 1.22 : 0.8, span = wood ? 0.18 : 0.8;
    for (let row = Math.ceil(height / 2); row < height; row++) {
        const down = row + 0.5 - height / 2;
        const z = eye * focal / down;
        const step = z / focal;
        // Filter narrow joints in the receding direction to avoid aliasing.
        const along = Math.max(step, Math.abs(floor.alongY ? dy : dx) * z / down);
        const across = Math.max(step, Math.abs(floor.alongY ? dx : dy) * z / down);
        for (let col = 0; col < width; col++) {
            const i = row * width + col;
            if (depth[i] || !view.reach[col]) continue;
            const fade = Math.min(1, 1 + (view.reach[col] - z) / 0.6);
            if (fade <= 0) continue;
            const side = (col + 0.5 - width / 2) * step;
            const u = x + dx * z - dy * side, v = y + dy * z + dx * side;
            let shade = 1 - 0.075 * down / height;
            if (floor.pattern) {
                const a = floor.alongY ? v : u, b = floor.alongY ? u : v;
                const band = Math.floor(b / span);
                const offset = a + (wood ? band * length / 3 : 0);
                const da = Math.abs(offset - length * Math.round(offset / length));
                const db = Math.abs(b - span * Math.round(b / span));
                const joint = Math.max(0, 1 - Math.min(da / (0.002 + along), db / (0.002 + across)));
                const variation = ((band * 17 + Math.floor(offset / length) * 7) & 15) - 7.5;
                shade += variation * (wood ? 0.004 : 0.001) - 0.13 * joint;
                if (wood && across < 0.014) shade += 0.012 * Math.sin(211 * b + 0.9 * Math.sin(5 * a)) * (1 - across / 0.014);
            }
            const shine = reflection ? (reflection[i] - 128) * 0.24 : 0;
            const k = 4 * i;
            data[k] += (r * shade + shine - data[k]) * fade;
            data[k + 1] += (g * shade + shine - data[k + 1]) * fade;
            data[k + 2] += (b * shade + shine - data[k + 2]) * fade;
        }
    }
}
