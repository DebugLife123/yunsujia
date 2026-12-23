import { normalizeRoomPolygon, roomLocationBounds, type RoomCamera, type RoomLocation, type RoomPoint } from "./room-location";
import { roomCameraLens, type RoomFrame } from "./room-camera-frame";
import { isConvexGuideQuad, roundedGuideFootprint } from "./room-perspective-curves";
import type { GuideFinish } from "./room-guide-finish";
import { defaultGuideUnit } from "./room-guide-scale";
import type { FixtureKind } from "./room-fixture-kind";
import { counterHeight, drawGuideFixture } from "./room-guide-fixtures";
import { drawGuideFloor, guideFloorReach, type GuideSurfaces } from "./room-guide-surfaces";
import { lightGuideSurfaces, softenGuideShadow, type GuideWindow } from "./room-perspective-light";
import { planDistance, pointInPlanPolygon, projectToSegment } from "./floor-plan-editor/layout";

const boundaryKinds = ["wall", "window", "glazing", "door", "open"] as const;
const furnitureKinds = ["sofa", "chair", "stool", "bar-stool", "bar-counter", "bed", "table", "coffee-table", "side-table", "tv", "tv-console", "low-cabinet", "tall-cabinet", "rug", "other"] as const;
type BoundaryKind = typeof boundaryKinds[number];
type FurnitureKind = typeof furnitureKinds[number];
export const roomPerspectiveVersion = 9;
export type RoomPerspective = {
    // Derived from current plan geometry, never accepted from model or saved input.
    guideScale?: { unit: number; sources: string[] };
    // A cabinet run outside the inventory can mask the recess behind it.
    // This surface is never counted or exported as a structural wall.
    panelFaces?: Array<{ from: RoomPoint; to: RoomPoint }>;
    boundaries: Array<{ kind: BoundaryKind; from: RoomPoint; to: RoomPoint; glazingLabel?: string }>;
    furniture: Array<{
        kind: FurnitureKind; shape: "ellipse" | "polygon"; footprint: RoomPoint[]; backEdge?: number; appearanceSuggestion?: string;
        armrests?: boolean;
        // Assigned locally for a single projection. The model cannot assign inventory indices or elevations.
        guideIndex?: number;
        finish?: GuideFinish;
        fixture?: FixtureKind;
        screenPanels?: RoomPoint[][];
        supportIndex?: number;
        supportIndices?: number[];
        lampBase?: number;
        cabinetFrontEdge?: number;
        cushionCount?: number;
        doubleBed?: boolean;
    }>;
};
type RoomGeometry = {
    boundaries: RoomPerspective["boundaries"];
    furniture: Array<RoomPerspective["furniture"][number] & { seatCenters?: RoomPoint[]; visibleName?: string; tvEvidence?: "label" | "screen" }>;
};

function explicitGlazingLabel(label: string) {
    // Only accept a complete zero value. 900 mm and 0.9 m both contain a zero.
    const value = label.normalize("NFKC").replace(/\s/g, "");
    if (/非落地|不是|并非|疑似|可能|待定|[?？]/.test(value)) return false;
    if (/^(?:落地窗|落地玻璃窗?|无窗台|零窗台|0窗台)$/.test(value)) return true;
    const zero = "(?:零|[±+\\-]?0+(?:\\.0+)?)(?:毫米|厘米|米|mm|cm|m)?";
    return new RegExp("^(?:窗台(?:高度?|标高|距地)?(?:为|:|=)?" + zero + "|" + zero + "窗台)$", "i").test(value);
}

function readPlanPoint(raw: unknown): RoomPoint | undefined {
    if (!raw || typeof raw !== "object") return;
    const { x, y } = raw as Partial<RoomPoint>;
    if (typeof x === "number" && typeof y === "number" && x >= 0 && x <= 1 && y >= 0 && y <= 1) return { x, y };
}

export function normalizeRoomGeometry(value: unknown, source: "saved" | "recognition" = "saved"): RoomGeometry | null {
    if (!value || typeof value !== "object") return null;
    const raw = value as Partial<RoomGeometry>;
    if (!Array.isArray(raw.boundaries) || !Array.isArray(raw.furniture)) return null;
    const boundaries = raw.boundaries.flatMap((entry) => {
        const from = readPlanPoint(entry?.from), to = readPlanPoint(entry?.to);
        if (!from || !to || !boundaryKinds.includes(entry.kind) || (from.x === to.x && from.y === to.y)) return [];
        // A plan can show the width of the opening without establishing the sill height.
        // Only AI output needs a label. Persisted designer edits are already explicit.
        const label = "glazingLabel" in entry && typeof entry.glazingLabel === "string" ? entry.glazingLabel.trim() : "";
        const kind = source === "recognition" && entry.kind === "glazing" && !explicitGlazingLabel(label)
            ? "window" : entry.kind;
        return [{ kind, from, to }];
    });
    const furniture = raw.furniture.flatMap((entry): RoomGeometry["furniture"] => {
        if (!furnitureKinds.includes(entry?.kind) || (entry.shape !== "ellipse" && entry.shape !== "polygon")
            || !Array.isArray(entry.footprint) || entry.footprint.length > 32) return [];
        const footprint = normalizeRoomPolygon(entry.footprint);
        if (!footprint || (entry.shape === "ellipse" && footprint.length !== 4)) return [];
        const { backEdge, armrests, visibleName } = entry;
        const name = typeof visibleName === "string" ? visibleName.trim() : "";
        const appearanceSuggestion = typeof entry.appearanceSuggestion === "string" ? entry.appearanceSuggestion.trim() : "";
        const seatCenters = entry.kind === "sofa" && Array.isArray(entry.seatCenters)
            && entry.seatCenters.length >= 2 && entry.seatCenters.length <= 8 ? entry.seatCenters.map(readPlanPoint) : [];
        return [{ kind: entry.kind, shape: entry.shape, footprint,
            ...(entry.kind === "tv" && (entry.tvEvidence === "label" || entry.tvEvidence === "screen") ? { tvEvidence: entry.tvEvidence } : {}),
            ...(name && name.length <= 24 && !/[\r\n]/.test(name) ? { visibleName: name } : {}),
            ...(appearanceSuggestion && appearanceSuggestion.length <= 140 && !/[\r\n]/.test(appearanceSuggestion) ? { appearanceSuggestion } : {}),
            ...(seatCenters.length && seatCenters.every((point): point is RoomPoint => Boolean(point)) ? { seatCenters } : {}),
            ...((entry.kind === "sofa" || entry.kind === "chair") && typeof armrests === "boolean" ? { armrests } : {}),
            ...(entry.shape === "polygon" && footprint.length === entry.footprint.length && typeof backEdge === "number"
                && Number.isInteger(backEdge) && backEdge >= 0 && backEdge < footprint.length ? { backEdge } : {}),
        }];
    });
    return { boundaries, furniture };
}

export function normalizeRoomPerspective(value: unknown): RoomPerspective | null {
    const geometry = normalizeRoomGeometry(value);
    if (!geometry || (!geometry.furniture.length && !geometry.boundaries.some(({ kind }) => kind !== "open"))) return null;
    const faces = (value as Partial<RoomPerspective>).panelFaces;
    const panelFaces = Array.isArray(faces) ? faces.slice(0, 16).flatMap(face => {
        const from = readPlanPoint(face?.from), to = readPlanPoint(face?.to);
        return from && to && (from.x !== to.x || from.y !== to.y) ? [{ from, to }] : [];
    }) : [];
    return panelFaces.length ? { ...geometry, panelFaces } : geometry;
}

export function perspectiveFootprint({ footprint, shape }: RoomPerspective["furniture"][number]) {
    if (shape !== "ellipse") return footprint;
    const [a, b, c, d] = footprint;
    const centerX = (a.x + b.x + c.x + d.x) / 4;
    const centerY = (a.y + b.y + c.y + d.y) / 4;
    return Array.from({ length: 32 }, (_, index) => {
        const angle = index * Math.PI / 16;
        const u = Math.cos(angle) / 2, v = Math.sin(angle) / 2;
        return { x: centerX + (b.x - a.x) * u + (d.x - a.x) * v, y: centerY + (b.y - a.y) * u + (d.y - a.y) * v };
    });
}

type ViewPoint = { x: number; z: number; height: number };
type ScreenPoint = RoomPoint & { inverseDepth: number };

const wallHeight = 2.7;
const openingHeight = 2.1;
const furnitureStyles: Record<FurnitureKind, { top: number; bottom: number; fill: string; side: string }> = {
    sofa: { top: 0.47, bottom: 0.06, fill: "#c8b6a5", side: "#aa9582" },
    chair: { top: 0.47, bottom: 0.40, fill: "#c5c2b9", side: "#97958e" },
    stool: { top: 0.46, bottom: 0.07, fill: "#cfbdab", side: "#ae9984" },
    "bar-stool": { top: 0.72, bottom: 0.65, fill: "#cfbdab", side: "#ae9984" },
    "bar-counter": { top: 1.0, bottom: 0.06, fill: "#c6aa87", side: "#997c5d" },
    bed: { top: 0.55, bottom: 0.08, fill: "#d5cbbe", side: "#ac9c89" },
    table: { top: 0.75, bottom: 0.704, fill: "#ceb599", side: "#957b61" },
    "coffee-table": { top: 0.44, bottom: 0.38, fill: "#cfb699", side: "#a48a6c" },
    "side-table": { top: 0.53, bottom: 0.47, fill: "#c6aa87", side: "#997c5d" },
    tv: { top: 1.57, bottom: 0.86, fill: "#3c4549", side: "#536064" },
    "tv-console": { top: 0.50, bottom: 0.06, fill: "#bfae98", side: "#a38f77" },
    "low-cabinet": { top: 0.55, bottom: 0.06, fill: "#bfae98", side: "#a38f77" },
    "tall-cabinet": { top: 2.04, bottom: 0.03, fill: "#c7baa7", side: "#a29482" },
    rug: { top: 0.01, bottom: 0.01, fill: "#e6ded0", side: "#d2c5b3" },
    other: { top: 0, bottom: 0, fill: "#e1ddd4", side: "#c9c2b5" },
};

export function furnitureGuideHeight(kind: FurnitureKind, footprint: RoomPoint[], image: RoomFrame, unit: number) {
    if (kind !== "coffee-table") return furnitureStyles[kind].top;
    const bounds = roomLocationBounds({ points: footprint });
    const span = Math.min((bounds.right - bounds.left) * image.width, (bounds.bottom - bounds.top) * image.height) / unit;
    return Math.max(0.36, Math.min(0.53, 0.31 + span * 0.16));
}

const interpolate = (a: RoomPoint, b: RoomPoint, ratio: number): RoomPoint =>
    ({ x: a.x + (b.x - a.x) * ratio, y: a.y + (b.y - a.y) * ratio });

// Work in plan pixels so a traced chair keeps the same supports when the
// outline is reversed, or a different vertex is picked as its starting point.
function chairLegs(points: RoomPoint[], center: RoomPoint, image: RoomFrame, unit: number, back?: number) {
    const local = points.map(p => ({ x: (p.x - center.x) * image.width, y: (p.y - center.y) * image.height }));
    const distances = local.map((a, i) => {
        const b = local[(i + 1) % local.length];
        return (a.x * b.y - a.y * b.x) / planDistance(a, b);
    });
    // The inscribed disc stays inside every edge. Keep the generic support
    // if a notch crosses the centre or the symbol has a degenerate edge.
    const radius = Math.max(Math.min(...distances), -Math.max(...distances));
    if (!(radius > 0)) return;
    const a = back !== undefined && local[back], b = back !== undefined && local[(back + 1) % local.length];
    const angle = a && b ? Math.atan2(b.y - a.y, b.x - a.x) : 0;
    const c = Math.cos(angle), s = Math.sin(angle);
    const half = Math.min(0.11 * radius, 0.018 * unit);
    return [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([sx, sy]) => {
        const section = (spread: number) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
            const x = sx * radius * spread + half * u, y = sy * radius * spread + half * v;
            return { x: center.x + (c * x - s * y) / image.width, y: center.y + (s * x + c * y) / image.height };
        });
        return { foot: section(0.55), joint: section(0.45) };
    });
}

function clipNear(points: ViewPoint[], near: number) {
    return points.flatMap((point, index) => {
        const prior = points[(index + points.length - 1) % points.length];
        if ((prior.z >= near) === (point.z >= near)) return point.z >= near ? [point] : [];
        const fraction = (near - prior.z) / (point.z - prior.z);
        const intersection = { z: near, x: prior.x + (point.x - prior.x) * fraction,
            height: prior.height + (point.height - prior.height) * fraction };
        return point.z >= near ? [intersection, point] : [intersection];
    });
}

// Interpolate the height along a vertical face in world space, including oblique walls.
type VerticalTone = { horizon: number; scale: number; rise: number };

type Raster = { image: Pick<ImageData, "width" | "height" | "data">; depth: Float32Array; owners: Int32Array; shade: Uint8Array };

// Negative owners are structure (-1 for walls, -2-index for window joinery/glass).
// Zero is the backdrop. Positive owners refer to the projection's furniture array.
function paintSurface({ image, depth, owners, shade }: Raster, owner: number, points: ScreenPoint[], fill: string, light: number, tone?: VerticalTone, tint = false) {
    const { width, height, data } = image;
    const color = Number.parseInt(fill.slice(1), 16);
    const r = (color >> 16) * light, g = ((color >> 8) & 255) * light, b = (color & 255) * light;
    const { top, bottom } = roomLocationBounds({ points });
    const edges = points.map((from, index) => {
        const to = points[(index + 1) % points.length];
        return from.y <= to.y ? { from, to } : { from: to, to: from };
    });
    // Reciprocal depth is linear across a projected planar surface.
    for (let y = Math.max(0, Math.ceil(top - 0.5)); y < Math.min(height, Math.ceil(bottom - 0.5)); y++) {
        const scan = y + 0.5;
        const intersections = edges.flatMap(({ from, to }) => {
            if (scan < from.y || scan >= to.y) return [];
            const t = (scan - from.y) / (to.y - from.y);
            return [{ x: from.x + t * (to.x - from.x), inverseDepth: from.inverseDepth + t * (to.inverseDepth - from.inverseDepth) }];
        }).sort((a, b) => a.x - b.x);
        for (let index = 0; index + 1 < intersections.length; index += 2) {
            const left = intersections[index], right = intersections[index + 1];
            if (right.x <= left.x) continue;
            const slope = (right.inverseDepth - left.inverseDepth) / (right.x - left.x);
            for (let x = Math.max(0, Math.ceil(left.x - 0.5)); x < Math.min(width, Math.ceil(right.x - 0.5)); x++) {
                const pixel = y * width + x;
                const offset = pixel * 4;
                if (owner === 0) {
                    // Contacts never write to the depth buffer. Overlapping feet cannot double the shadow.
                    shade[pixel] = Math.max(shade[pixel], Math.round(255 * (1 - light)));
                    continue;
                }
                const inverseDepth = Math.fround(left.inverseDepth + (x + 0.5 - left.x) * slope);
                const priorDepth = depth[pixel];
                if (tint) {
                    if (inverseDepth > priorDepth) {
                        data[offset] += (r - data[offset]) * 0.17;
                        data[offset + 1] += (g - data[offset + 1]) * 0.17;
                        data[offset + 2] += (b - data[offset + 2]) * 0.17;
                    }
                    continue;
                }
                const overlayTie = Math.abs(inverseDepth - priorDepth) <= 1e-7 && owners[pixel] !== 0 && owner > 0
                    && (owners[pixel] < 0 || owners[pixel] === owner);
                if (inverseDepth < priorDepth || inverseDepth === priorDepth && !overlayTie) continue;
                depth[pixel] = inverseDepth;
                owners[pixel] = owner;
                const value = tone ? 1 + (tone.horizon - scan) * tone.rise / (inverseDepth * tone.scale) : 1;
                data[offset] = r * value;
                data[offset + 1] = g * value;
                data[offset + 2] = b * value;
            }
        }
    }
}

function softenFloorContacts({ image: { width, height, data }, owners, shade }: Raster) {
    const start = Math.floor(height / 2);
    // Two box passes approximate a soft falloff. Blur only the lower half and
    // composite after depth testing, so no shadow is painted across a nearer surface.
    const radius = Math.min(width, height - start, Math.max(2, Math.round(Math.min(width, height) / 145)));
    softenGuideShadow(shade, width, height, radius, start, 2);
    for (let i = start * width; i < shade.length; i++) {
        if (owners[i] || !shade[i]) continue;
        const light = 1 - shade[i] / 255;
        data[4 * i] *= light;
        data[4 * i + 1] *= light;
        data[4 * i + 2] *= light;
    }
}

type GuideCropEdge = "上" | "下" | "左" | "右";
type VisibleFurniture = { left: number; right: number; pixels: number; croppedEdges?: GuideCropEdge[] };

function guideVisibility(geometry: RoomPerspective, owners: Int32Array, width: number, height: number, windows: number[], roomEdgeCount: number) {
    // Count only the final depth winner. A wall, a nearer seat or a tabletop can hide a previously painted item.
    const visibleFurniture = new Map<number, VisibleFurniture>();
    const cropEdges = new Map<number, Set<GuideCropEdge>>();
    const visiblePanes = new Uint8Array(geometry.boundaries.length);
    let visibleStructure = false, hasFurniture = false;
    for (let i = 0; i < owners.length; i++) {
        const owner = owners[i];
        if (owner < 0) visibleStructure = true;
        if (owner <= -2) visiblePanes[-2 - owner] = 1;
        if (owner <= 0) continue;
        hasFurniture = true;
        const id = geometry.furniture[owner - 1].guideIndex;
        if (id === undefined) continue;
        const x = i % width;
        if (x === 0 || x === width - 1 || i < width || i >= owners.length - width) {
            const crop = cropEdges.get(id) ?? new Set<GuideCropEdge>();
            if (x === 0) crop.add("左");
            if (x === width - 1) crop.add("右");
            if (i < width) crop.add("上");
            if (i >= (height - 1) * width) crop.add("下");
            cropEdges.set(id, crop);
        }
        const span = visibleFurniture.get(id);
        if (span) {
            span.pixels++;
            span.left = Math.min(span.left, x / width);
            span.right = Math.max(span.right, (x + 1) / width);
        } else visibleFurniture.set(id, { left: x / width, right: (x + 1) / width, pixels: 1 });
    }
    for (const [id, edges] of cropEdges) {
        const visible = visibleFurniture.get(id);
        if (visible) visible.croppedEdges = [...edges];
    }
    if (!visibleStructure && !hasFurniture) return;
    // Skip uncertain, furniture-only projections. A wall above or below a
    // window can be visible even when the actual glass and frame are not.
    const panes = visibleStructure && windows.length ? windows.map(index => ({
        edge: geometry.boundaries[index], visible: Boolean(visiblePanes[index]),
        ...(index >= roomEdgeCount ? { throughOpening: true } : {}),
    })) : undefined;
    return { visibleFurniture, visibleStructure, ...(panes ? { panes } : {}) };
}

// A camera drawn on the outer rail can be a few pixels behind the inner rail.
// Cull only the window at the camera's back, never a window across the room.
export function cameraBacksOntoWindow(edge: RoomPerspective["boundaries"][number], location: RoomLocation, camera: RoomCamera, image: RoomFrame) {
    if (edge.kind !== "window" && edge.kind !== "glazing") return false;
    const px = ({ x, y }: RoomPoint) => ({ x: x * image.width, y: y * image.height });
    const polygon = location.points.map(px);
    const bounds = roomLocationBounds({ points: polygon });
    const span = Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top);
    const a = px(edge.from), b = px(edge.to), start = px(camera.start), end = px(camera.end);
    const foot = projectToSegment(start, a, b);
    if (foot.fraction === 0 || foot.fraction === 1 || planDistance(foot.point, start) > span * 0.08) return false;
    const nx = (a.y - b.y) / planDistance(a, b), ny = (b.x - a.x) / planDistance(a, b);
    const facing = ((end.x - start.x) * nx + (end.y - start.y) * ny) / planDistance(start, end);
    if (Math.abs(facing) < 0.5) return false;
    const inside = (offset: number) => pointInPlanPolygon({
        x: foot.point.x + nx * offset, y: foot.point.y + ny * offset,
    }, polygon);
    const step = Math.sign(facing) * span * 0.1;
    return inside(step) && !inside(-step);
}

export function createRoomPerspectiveGuide(location: RoomLocation, camera: RoomCamera, room: RoomPerspective, image: RoomFrame,
    frame: RoomFrame, adjacent: RoomPerspective["boundaries"] = [], surfaces: GuideSurfaces = {}) {
    const result = projectRoomView(location, camera, room, image, frame, adjacent, surfaces, false);
    if (result?.dataUrl) return { dataUrl: result.dataUrl, ...result.visibility,
        ...(result.passages?.length ? { passages: result.passages } : {}) };
}

// Shade the unobstructed background seen past each end of a partition.
// The floor and ceiling recede beyond its face. No synthetic walls, windows
// or furniture are inserted into the depth buffer or counted as visible.
function shadePassages(raster: Raster, gaps: ViewPoint[][], focal: number, eye: number, unit: number) {
    const { width, height, data } = raster.image;
    const horizon = Math.floor(height / 2);
    const project = (p: ViewPoint) => width / 2 + focal * p.x / p.z;
    const intervals = gaps.map(([a, b]) => {
        if (Math.min(a.z, b.z) < unit * 0.15) return;
        const left = Math.max(0, Math.ceil(Math.min(project(a), project(b)) - 0.5));
        const right = Math.min(width, Math.ceil(Math.max(project(a), project(b)) - 0.5));
        let clear = 0;
        for (let x = left; x < right; x++) if (!raster.depth[horizon * width + x]) clear++;
        if (clear >= width * 0.022) return { left, right, z: a.z };
    });
    if (intervals.length !== 2 || !intervals[0] || !intervals[1]) return false;
    for (const { left, right, z } of [intervals[0], intervals[1]]) {
        // Use camera-space distance, leaving nearby floor and ceiling intact.
        // Feather the far side where there is no solid surface at the jamb.
        const farLeft = left < width / 2;
        for (let y = 0; y < height; y++) {
            const dy = y + 0.5 - height / 2;
            const distance = focal * (dy > 0 ? eye : wallHeight * unit - eye) / Math.abs(dy);
            const fade = Math.min(1, (distance - z) / (unit * 1.6));
            if (fade <= 0) continue;
            for (let x = left; x < right; x++) {
                const i = y * width + x;
                if (raster.depth[i]) continue;
                const side = Math.min(1, (farLeft ? x - left : right - 1 - x) / (right - left) * 2);
                const light = 1 - 0.32 * fade * side;
                for (let k = 4 * i; k < 4 * i + 3; k++) data[k] *= light;
            }
        }
    }
    return true;
}

// Use the same lens, clipping and depth winners as the actual guide. Comparing
// a few small buffers needs neither a DOM canvas nor the lighting and PNG passes.
export function measureRoomView(location: RoomLocation, camera: RoomCamera, room: RoomPerspective, image: RoomFrame, frame: RoomFrame) {
    const result = projectRoomView(location, camera, room, image, frame, [], {}, true);
    if (result?.pixelCount) return { ...result.visibility, pixelCount: result.pixelCount, structureShare: result.structureShare };
}

function projectRoomView(location: RoomLocation, camera: RoomCamera, room: RoomPerspective, image: RoomFrame,
    frame: RoomFrame, adjacent: RoomPerspective["boundaries"], surfaces: GuideSurfaces, preview: boolean) {
    // Only this camera sees the extension. Keep inventory geometry and opening numbers unchanged.
    const geometry = adjacent.length ? { ...room, boundaries: [...room.boundaries, ...adjacent] } : room;
    const dx = (camera.end.x - camera.start.x) * image.width, dy = (camera.end.y - camera.start.y) * image.height;
    const distance = Math.hypot(dx, dy);
    const { left, top } = roomLocationBounds(location);
    const unit = room.guideScale?.unit ?? defaultGuideUnit(location, image);
    if (![distance, unit, frame.width, frame.height].every((n) => Number.isFinite(n) && n > 0)) return;
    const resolution = preview ? 144 : Math.min(1536, Math.max(1024, frame.width, frame.height));
    const { width, height, focal } = roomCameraLens(frame, resolution);
    const canvas = preview ? undefined : document.createElement("canvas");
    let context: CanvasRenderingContext2D | null = null;
    if (canvas) {
        canvas.width = width;
        canvas.height = height;
        context = canvas.getContext("2d");
        if (!context) return;
        const backdrop = context.createLinearGradient(0, 0, 0, height);
        backdrop.addColorStop(0, surfaces.ceiling ?? "#fbfaf7");
        backdrop.addColorStop(0.46, surfaces.ceiling ?? "#efece4");
        backdrop.addColorStop(0.58, "#e1d8c9");
        backdrop.addColorStop(1, "#cbbda9");
        context.fillStyle = backdrop;
        context.fillRect(0, 0, width, height);
    }
    const pixels = context?.getImageData(0, 0, width, height);
    const raster: Raster = { image: pixels ?? { width, height, data: new Uint8ClampedArray(width * height * 4) },
        depth: new Float32Array(width * height),
        owners: new Int32Array(width * height), shade: new Uint8Array(width * height) };
    const toView = (point: RoomPoint, height = 0): ViewPoint => {
        const x = (point.x - camera.start.x) * image.width, y = (point.y - camera.start.y) * image.height;
        return { x: (-x * dy + y * dx) / distance, z: (x * dx + y * dy) / distance, height };
    };
    const eye = 1.55 * unit;
    const near = unit * 0.15;
    const addSurface = (corners: ViewPoint[], fill: string, owner: number, light = 1, rise = 0, tint = false) => {
        const clipped = clipNear(corners, near);
        if (clipped.length < 3) return;
        const points = clipped.map((point) => ({
            x: width / 2 + focal * point.x / point.z, y: height / 2 + focal * (eye - point.height) / point.z,
            inverseDepth: 1 / point.z,
        }));
        const bounds = roomLocationBounds({ points });
        if (bounds.right <= 0 || bounds.left >= width || bounds.bottom <= 0 || bounds.top >= height) return;
        if (preview && !owner) return;
        paintSurface(raster, owner, points, fill, light,
            rise ? { horizon: height / 2, scale: focal * unit, rise } : undefined, tint);
    };
    const windows: GuideWindow[] = [];
    const windowIndices: number[] = [];
    for (const [edgeIndex, edge] of geometry.boundaries.entries()) {
        const { kind, from, to } = edge;
        if (kind === "open") continue;
        const length = Math.hypot((to.x - from.x) * image.width, (to.y - from.y) * image.height);
        if (length < unit * 0.06) continue;
        const a = toView(from), b = toView(to);
        if (kind === "glazing" || kind === "window") {
            windowIndices.push(edgeIndex);
            windows.push({ from: a, to: b, fullHeight: kind === "glazing" });
            if (cameraBacksOntoWindow(edge, location, camera, image)) continue;
        }
        const wallLight = 1 - 0.10 * Math.abs(b.z - a.z) / length;
        let owner = -1;
        const strip = (start: RoomPoint, end: RoomPoint, base: number, top: number, fill: string, light = 1, rise = 0) =>
            addSurface([toView(start, base * unit), toView(end, base * unit),
                toView(end, top * unit), toView(start, top * unit)], fill, owner, light, rise);
        const wall = (base: number, top: number) => {
            if (top <= base) return;
            const skirting = surfaces.skirting === null ? 0 : 0.075;
            if (base === 0 && skirting) {
                strip(from, to, 0, 0.012, "#928979", wallLight);
                strip(from, to, 0.012, skirting, surfaces.skirting ?? "#cec6b9", wallLight);
            }
            strip(from, to, Math.max(skirting, base), top, surfaces.wall ?? "#e3ded6", wallLight, 0.017);
            if (base === 0) {
                const inset = (p: ViewPoint) => {
                    const side = Math.sign(a.x * b.z - b.x * a.z) * unit * 0.08 / length;
                    return { ...p, x: p.x - side * (b.z - a.z), z: p.z + side * (b.x - a.x) };
                };
                addSurface([a, b, inset(b), inset(a)], "#000000", 0, 0.87);
            }
        };
        const base = kind === "window" ? 0.85 : 0;
        const top = kind === "glazing" ? wallHeight : openingHeight;
        if (kind === "wall") {
            wall(0, wallHeight);
            continue;
        }
        wall(top, wallHeight);
        if (base) wall(0, base);
        if (kind === "window" || kind === "glazing") owner = -2 - edgeIndex;
        // Recess the joinery away from the viewer along the wall normal. Swapping
        // the endpoints must not change the reveal or move it into the room.
        const nx = (from.y - to.y) * image.height / length, ny = (to.x - from.x) * image.width / length;
        const facing = (from.x - camera.start.x) * image.width * nx + (from.y - camera.start.y) * image.height * ny;
        const recess = Math.sign(facing) * Math.min(unit * 0.105, length * 0.16);
        const behind = (p: RoomPoint) => ({ x: p.x + nx * recess / image.width, y: p.y + ny * recess / image.height });
        const farA = behind(from), farB = behind(to);
        const reveal = (h: number, fill: string) => addSurface([from, to, farB, farA].map(p => toView(p, h * unit)), fill, owner);
        strip(from, farA, base, top, "#b6b2a9", wallLight);
        strip(to, farB, base, top, "#b6b2a9", wallLight);
        reveal(top, "#a6a39b");
        if (base > 0) reveal(base, "#fcfaf4");
        else if (kind === "glazing") reveal(0, "#b4b2aa");
        const frameHeight = kind === "door" ? 0.055 : 0.04;
        const frameRatio = Math.min(0.12, frameHeight * unit / length);
        const innerFrom = interpolate(farA, farB, frameRatio);
        const innerTo = interpolate(farB, farA, frameRatio);
        const frameColor = kind === "door" ? "#867864" : "#596670";
        strip(farA, innerFrom, base, top, frameColor);
        strip(innerTo, farB, base, top, frameColor);
        strip(innerFrom, innerTo, top - frameHeight, top, frameColor);
        if (kind === "door") continue;
        strip(innerFrom, innerTo, base, base + frameHeight, frameColor);
        strip(innerFrom, innerTo, base + frameHeight, top - frameHeight, "#d2e7f0", 1, 0.088);
    }
    const length = (a: RoomPoint, b: RoomPoint) => Math.hypot((a.x - b.x) * image.width, (a.y - b.y) * image.height);
    for (const { from, to } of geometry.panelFaces ?? []) {
        const a = toView(from), b = toView(to);
        if (!length(from, to)) continue;
        const light = 1 - 0.1 * Math.abs(b.z - a.z) / length(from, to);
        // Height is schematic. Keep the face neutral without inventing
        // handles or an extra piece of furniture in the adjacent room.
        addSurface([a, b, toView(to, wallHeight * unit), toView(from, wallHeight * unit)], "#ddd8d0", -1, light, 0.017);
    }
    const screens: ViewPoint[][] = [];
    for (const [index, item] of geometry.furniture.entries()) {
        const owner = index + 1;
        const solid = (base: RoomPoint[], bottom: number, top: number, color: string, side: string, cap = base, visibleSides?: Set<number>) => {
            const upper = cap.map((p) => toView(p, top * unit));
            if (top * unit <= eye) addSurface(upper, color, owner);
            if (bottom === top) return;
            const lower = base.map((p) => toView(p, bottom * unit));
            if (bottom * unit > eye) addSurface(lower, side, owner, 0.8);
            upper.forEach((a, i) => {
                if (visibleSides && !visibleSides.has(i)) return;
                const j = (i + 1) % upper.length, b = upper[j];
                const span = Math.hypot(b.x - a.x, b.z - a.z);
                if (!span) return;
                const light = 1 - 0.18 * Math.abs(b.z - a.z) / span;
                addSurface([a, lower[i], lower[j], b], side, owner, light, 0.055);
            });
        };
        // Only the projected upholstery is rounded. Plan symbols, table extents
        // and the footprint used to determine the front retain their original corners.
        const cushion = (base: RoomPoint[], bottom: number, top: number, fill: string, side: string,
            radius: number, cap = base) => {
            const lower = roundedGuideFootprint(base, image, radius * unit);
            const upper = cap === base ? lower : roundedGuideFootprint(cap, image, radius * unit);
            if (upper.length === lower.length) solid(lower, bottom, top, fill, side, upper);
            else solid(base, bottom, top, fill, side, cap);
        };
        const footprint = perspectiveFootprint(item);
        const { kind, shape, backEdge, finish } = item;
        const style = finish?.paleUpholstery ? { ...furnitureStyles[kind], fill: "#cfccc7", side: "#a7a39d" }
            : finish?.beigeUpholstery ? { ...furnitureStyles[kind], fill: "#ded1bd", side: "#b6a48e" }
            : finish?.lightTop ? { ...furnitureStyles[kind], fill: "#eeeae1", side: "#bdb6aa" } : furnitureStyles[kind];
        const wood = (tone: NonNullable<GuideFinish["woodArms"]>) =>
            tone === "dark" ? { top: "#806552", side: "#584438" } :
                tone === "light" ? { top: "#d2bc9e", side: "#ae9170" } : { top: "#b49d84", side: "#806d59" };
        const frameWood = finish?.woodChairFrame && wood(finish.woodChairFrame);
        const seatSupport = frameWood?.side ?? "#675f57";
        const counter = item.fixture === "counter" || item.fixture === "vanity";
        const top = counter ? counterHeight(item.fixture) : furnitureGuideHeight(kind, footprint, image, unit);
        const curved = shape === "ellipse";
        const quad = !curved && isConvexGuideQuad(footprint);
        const center = {
            x: footprint.reduce((sum, point) => sum + point.x, 0) / footprint.length,
            y: footprint.reduce((sum, point) => sum + point.y, 0) / footprint.length,
        };
        const legs = kind === "chair" && footprint.length > 4 ? chairLegs(footprint, center, image, unit, backEdge) : undefined;
        const bottom = finish?.floating ? 0.18 : kind === "coffee-table" ? top - 0.06 : legs ? top - 0.13 : style.bottom;
        if (item.lampBase !== undefined && Number.isFinite(item.lampBase)) {
            // Fit the shade to the symbol in image pixels so a wide source plan still gives a round lamp.
            const base = item.lampBase;
            const radius = Math.min(...item.footprint.map((a, i) =>
                length(a, item.footprint[(i + 1) % item.footprint.length]))) / 2;
            const ring = (scale: number) => Array.from({ length: 24 }, (_, i) => ({
                x: center.x + Math.cos(i * Math.PI / 12) * radius * scale / image.width,
                y: center.y + Math.sin(i * Math.PI / 12) * radius * scale / image.height,
            }));
            solid(ring(0.57), base, base + 0.025, finish?.metalLampBase ? "#b5b8ba" : "#928a7a",
                finish?.metalLampBase ? "#555b60" : "#746f63");
            solid(ring(0.08), base + 0.025, base + 0.35, "#8e877e", "#736d62");
            solid(ring(1), base + 0.30, base + 0.49, finish?.whiteShade ? "#ffffff" : "#faf6ed",
                finish?.whiteShade ? "#eeeeed" : "#e5d6bd", ring(0.72));
            continue;
        }
        const contact = (shape: RoomPoint[], opacity: number) => addSurface(shape.map(p => toView(p)), "#000000", 0, 1 - opacity);
        if (item.fixture && drawGuideFixture(item,
            item.supportIndex === undefined ? undefined : geometry.furniture.find(f => f.guideIndex === item.supportIndex),
            { solid, cushion, contact, length, unit, glass: (a, b, h) => {
                screens.push([toView(a), toView(b), toView(b, h * unit), toView(a, h * unit)]);
            } })) continue;
        if (kind !== "rug" && kind !== "other" && kind !== "tv") contact(footprint, 0.11);
        const scaled = (scale: number) => footprint.map((p) => interpolate(center, p, scale));
        const seat = kind === "chair" || kind === "bar-stool";
        const sofaCount = kind === "sofa" && quad && backEdge !== undefined && footprint[backEdge]
            && item.cushionCount && Number.isInteger(item.cushionCount) && item.cushionCount >= 2 && item.cushionCount <= 8
            ? item.cushionCount : undefined;
        const split = legs ? top - 0.095 : seat ? top - 0.048 : kind === "bed" ? top - 0.22 : top - 0.16;
        const table = kind === "table" || kind === "side-table" || kind === "coffee-table";
        const cabinet = kind === "low-cabinet" || kind === "tall-cabinet" || kind === "tv-console";
        const cabinetFront = item.cabinetFrontEdge;
        const hasCabinetFront = cabinet && cabinetFront !== undefined && Number.isInteger(cabinetFront)
            && cabinetFront >= 0 && cabinetFront < 4 && quad;
        if (hasCabinetFront) {
            const winding = Math.sign(footprint.reduce((sum, p, i) => {
                const q = footprint[(i + 1) % 4];
                return sum + p.x * q.y - q.x * p.y;
            }, 0));
            const cabinetVisibleSides = new Set(footprint.flatMap((point, index) => {
                const next = footprint[(index + 1) % 4];
                const side = (next.y - point.y) * (camera.start.x - point.x) - (next.x - point.x) * (camera.start.y - point.y);
                return side * winding > 0 ? [index] : [];
            }));
            const toeTop = Math.min(top - 0.04, Math.max(bottom, 0.12));
            const toe = footprint.map((p, i) => {
                const offset = (i - cabinetFront + 4) % 4;
                return offset < 2 ? interpolate(p, footprint[(i + (offset ? 1 : 3)) % 4], 0.08) : p;
            });
            if (!finish?.floating) solid(toe, 0, toeTop, "#948876", "#766c5e", toe, cabinetVisibleSides);
            solid(footprint, toeTop, top, style.fill, finish?.lightDoors ? "#ada9a1" : style.side, footprint, cabinetVisibleSides);
            const a = footprint[cabinetFront], b = footprint[(cabinetFront + 1) % 4];
            const faceLength = length(a, b);
            const doorTop = Math.max(toeTop + 0.03, top - 0.05);
            const doors = Math.max(1, Math.min(12, Math.round(faceLength / (unit * 0.72))));
            const inset = Math.min(0.018, unit * 0.008 / faceLength);
            // Door panels are parallel to the front, never offset along the optical axis.
            const c = footprint[(cabinetFront + 2) % 4], d = footprint[(cabinetFront + 3) % 4];
            const panelDepth = Math.min(0.08, unit * 0.016 / length(a, d));
            for (let index = 0; index < doors && cabinetVisibleSides.has(cabinetFront); index++) {
                const start = index / doors + inset, end = (index + 1) / doors - inset;
                const from = interpolate(a, b, start), to = interpolate(a, b, end);
                const panel = [from, to, interpolate(to, interpolate(d, c, end), -panelDepth),
                    interpolate(from, interpolate(d, c, start), -panelDepth)];
                const color = finish?.lightDoors ? "#ebe9e3" : kind === "tall-cabinet" ? "#dbd6cd" : "#cfc3b0";
                solid(panel, toeTop + 0.012, doorTop, color, color);
            }
            const cap = scaled(1.006);
            solid(cap, top, top + 0.018, counter || finish?.lightDoors ? "#f4f2ed" : "#d9d2c7", "#aaa08f", cap);
        } else if (counter) {
            solid(footprint, 0, 0.105, style.fill, "#776f65");
            solid(footprint, 0.105, top, style.fill, finish?.lightDoors ? "#ada9a1" : style.side);
            // Follow each exposed inner run of a corner counter. A convex
            // end panel or the back against the wall has no door divisions.
            if (footprint.length > 4) {
                const n = footprint.length;
                const turn = (a: RoomPoint, b: RoomPoint, c: RoomPoint) => (b.x-a.x)*(c.y-a.y) - (c.x-a.x)*(b.y-a.y);
                const winding = Math.sign(footprint.reduce((sum,a,i) => sum + turn(center,a,footprint[(i+1)%n]),0));
                footprint.forEach((a,i) => {
                    const b = footprint[(i+1)%n], span = length(a,b);
                    if (span < unit * 0.38 || winding * turn(a,b,camera.start) >= 0) return;
                    if (winding * turn(footprint[(i+n-1)%n],a,b) >= 0 && winding * turn(a,b,footprint[(i+2)%n]) >= 0) return;
                    const count = Math.max(1,Math.min(12,Math.round(span / (unit * 0.65))));
                    const offset = (p: RoomPoint) => ({
                        x: p.x + winding * (b.y-a.y) * image.height / image.width * unit * 0.012 / span,
                        y: p.y - winding * (b.x-a.x) * image.width / image.height * unit * 0.012 / span,
                    });
                    const color = finish?.lightDoors ? "#ebe9e3" : "#cfc3b0";
                    for (let j = 0; j < count; j++) {
                        const from = interpolate(a,b,j/count + 0.006 * unit/span);
                        const to = interpolate(a,b,(j+1)/count - 0.006 * unit/span);
                        solid([from,to,offset(to),offset(from)],0.115,top-0.045,color,color);
                    }
                });
            }
            solid(footprint, top, top + 0.018, "#f4f2ed", "#aaa08f");
        } else if (seat || kind === "sofa" || kind === "bed") {
            // Keep the mattress/seat at its original height. A recessed base and a
            // shallow bevel distinguish soft upholstery from a table or a cabinet.
            const radius = seat ? 0.048 : 0.075;
            if (kind === "sofa" && quad && (finish?.paleUpholstery || finish?.woodSofaBase) && !finish.keepSofaClearance) {
                // The inset follows the entire footprint, so side and front views see the same reveal.
                // A wooden arm alone must never turn the apron into wood.
                const apron = finish.woodSofaBase && wood(finish.woodSofaBase);
                cushion(scaled(0.91), 0, bottom, "#807e79", "#645f58", 0.025);
                cushion(scaled(0.965), bottom, split - 0.015, apron?.top ?? style.fill, apron?.side ?? "#99958f", 0.035);
                cushion(scaled(0.95), split - 0.015, split, style.side, "#726b63", 0.03);
            } else cushion(scaled(0.955), bottom, split, style.side, seat ? frameWood?.side ?? "#665e54" : "#94877a", radius);
            if (legs) {
                // Thicken the pad below the normal seat height. Its raised
                // centre is neutral when the drawing supplies no back edge.
                solid(scaled(0.94), split, top - 0.067, style.fill, style.side, footprint);
                solid(footprint, top - 0.067, top - 0.033, style.fill, style.fill);
                solid(footprint, top - 0.033, top, style.fill, style.fill, scaled(0.8));
            } else if (!sofaCount) {
                cushion(footprint, split, top - 0.018, style.fill, kind === "bed" ? "#cfc7bb" : style.side, radius);
                cushion(footprint, top - 0.018, top, kind === "bed" ? "#eee9df" : style.fill, style.fill, radius, scaled(0.96));
            }
        } else if (table) {
            // A sliver of side table behind an armrest should read as a
            // separate object. Change only its local tones, never its height.
            const material = finish?.woodTop ? wood(finish.woodTop)
                : kind === "side-table" && !finish?.lightTop ? { top: "#deddd7", side: "#646568" }
                : { top: style.fill, side: style.side };
            solid(footprint, bottom, top - 0.009, material.top, material.side);
            const rim = finish?.lightTop ? "#faf9f5" : finish?.woodTop || kind === "side-table" ? material.top : "#e5ceb2";
            solid(footprint, top - 0.009, top, material.top, rim, scaled(0.993));
        } else solid(footprint, bottom, top, style.fill, style.side);
        if (table || seat) {
            if (legs) {
                for (const { foot, joint } of legs) {
                    const base = interpolate(foot[0], foot[2], 0.5);
                    contact(foot.map(p => interpolate(base, p, 2.4)), 0.38);
                    solid(foot, 0, bottom, style.side, seatSupport, joint);
                }
            } else if (quad && (kind !== "coffee-table" || finish?.slimLegs)) {
                // Keep leg cross-sections roughly square even on very long tables.
                for (const [i, corner] of footprint.entries()) {
                    const u = footprint[(i + 1) % 4], v = footprint[(i + 3) % 4];
                    const along = (end: RoomPoint) => Math.min(0.09, unit * (seat ? 0.036 : finish?.slimLegs ? 0.028 : 0.055) / length(corner, end));
                    const du = along(u), dv = along(v);
                    const leg = [[1, 1], [2, 1], [2, 2], [1, 2]].map(([x, y]) => ({
                        x: corner.x + x * du * (u.x - corner.x) + y * dv * (v.x - corner.x),
                        y: corner.y + x * du * (u.y - corner.y) + y * dv * (v.y - corner.y),
                    }));
                    const foot = interpolate(leg[0], leg[2], 0.5);
                    contact(leg.map((p) => interpolate(foot, p, 2.4)), 0.38);
                    const support = seat ? seatSupport : finish?.darkLegs ? "#484746" : finish?.slimLegs ? "#848582"
                        : kind === "side-table" ? "#625f5b" : "#826d59";
                    solid(leg, 0, bottom, style.side, support);
                }
            } else {
                solid(footprint.map((point) => interpolate(center, point, 0.29)), 0, bottom, style.side, style.side);
            }
        }
        if (quad && backEdge !== undefined && footprint[backEdge] && (kind === "sofa" || kind === "chair" || kind === "bed")) {
            // The same local coordinates work for a turned chair and a reversed winding.
            const a = footprint[backEdge], b = footprint[(backEdge + 1) % 4];
            const c = footprint[(backEdge + 2) % 4], d = footprint[(backEdge + 3) % 4];
            const at = (x: number, y: number) => interpolate(interpolate(a, b, x), interpolate(d, c, x), y);
            const rect = (x: number, y: number, w: number, h: number) =>
                [at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)];
            if (kind === "bed") {
                cushion(rect(0, 0, 1, 0.045), top, 1.03, "#c2b5a4", "#b3a999", 0.035);
                const pillowWidth = item.doubleBed ? 0.445 : 0.92;
                for (const x of item.doubleBed ? [0.04, 0.515] : [0.04]) {
                    cushion(rect(x, 0.06, pillowWidth, 0.18), top, top + 0.085, "#fbf9f4", "#d0c9bd", 0.095,
                        rect(x + 0.03, 0.08, pillowWidth - 0.06, 0.14));
                }
                cushion(rect(0, 0.31, 1, 0.67), top, top + 0.046, "#dbd4c9", "#bdb6ab", 0.065, rect(0.012, 0.32, 0.976, 0.65));
                continue;
            }
            if (seat) {
                for (const x of [0.09, 0.83]) {
                    solid(rect(x, 0.1, 0.08, 0.08), top, 0.62, style.side, seatSupport);
                }
                const upholstered = finish?.beigeUpholstery || finish?.paleUpholstery;
                cushion(rect(0, 0.07, 1, 0.14), 0.61, 0.895, style.fill, upholstered ? style.side : "#908e87", 0.026, rect(0.025, 0, 0.95, 0.14));
                cushion(rect(0.025, 0, 0.95, 0.14), 0.895, 0.92, style.fill, upholstered ? style.fill : "#b6b4ab", 0.026, rect(0.06, 0.01, 0.88, 0.11));
            } else {
                cushion(rect(0, 0, 1, 0.26), sofaCount ? split : top, 0.88, style.fill, style.side, 0.064, rect(0.01, 0, 0.98, 0.2));
                if (sofaCount) {
                    const count = sofaCount;
                    const margin = item.armrests ? Math.min(0.18, 0.15 * unit / length(a, b)) : 0;
                    const span = (1 - 2 * margin) / count;
                    const gap = Math.min(0.008 * unit / length(a, b), span * 0.05);
                    for (let i = 0; i < count; i++) {
                        const x = margin + span * i + gap;
                        const width = span - gap * 2;
                        const cloth = finish?.paleUpholstery ? "#d9d6d1" : "#d7c8b8";
                        const seam = finish?.paleUpholstery ? "#aeaaa3" : "#ab9988";
                        // Separate the full cushion fronts as well as their upper surfaces.
                        cushion(rect(x, 0.22, width, 0.78), split, top + 0.01, cloth, seam, 0.05);
                        cushion(rect(x, 0.22, width, 0.78), top + 0.01, top + 0.035, cloth, style.fill, 0.05,
                            rect(x + gap, 0.23, width - 2 * gap, 0.755));
                        // Aligned back and seat cushions share a single footprint
                        // and ID. A narrow bevel makes the division visible head-on.
                        cushion(rect(x, 0.18, width, 0.11), top + 0.035, 0.85, cloth, style.fill, 0.042,
                            rect(x + gap, 0.115, width - 2 * gap, 0.115));
                        cushion(rect(x + gap, 0.115, width - 2 * gap, 0.115), 0.85, 0.88, cloth, cloth, 0.04,
                            rect(x + 2 * gap, 0.11, width - 4 * gap, 0.1));
                    }
                }
            }
            if (item.armrests) {
                const w = Math.min(0.18, (seat ? 0.045 : 0.15) * unit / length(a, b));
                for (const x of [0, 1 - w]) {
                    const start = sofaCount ? split : top;
                    if (seat) solid(rect(x, 0.7, w, 0.09), top, 0.65, style.side, seatSupport);
                    if (finish?.woodArms) {
                        const arm = wood(finish.woodArms);
                        if (!seat) cushion(rect(x, 0.1, w, 0.88), start, 0.62, arm.top, arm.side, 0.014);
                        cushion(rect(x, 0.1, w, seat ? 0.75 : 0.88), seat ? 0.635 : 0.62, seat ? 0.675 : 0.66,
                            arm.top, arm.side, 0.009);
                        continue;
                    }
                    cushion(rect(x, 0.1, w, seat ? 0.75 : 0.88), seat ? 0.635 : start, seat ? 0.675 : 0.66,
                        seat ? "#b49d84" : style.fill, seat ? "#806d59" : style.side, seat ? 0.016 : 0.05);
                }
            }
        } else if (!curved && backEdge !== undefined && footprint[backEdge] && (kind === "sofa" || kind === "chair")) {
            const a = footprint[backEdge], b = footprint[(backEdge + 1) % footprint.length];
            const seat = kind === "chair";
            const toward = (p: RoomPoint) => interpolate(p, center, seat ? 0.21 : 0.34);
            if (seat) {
                for (const t of [0.1, 0.9]) {
                    const p = interpolate(a, b, t - 0.04), q = interpolate(a, b, t + 0.04);
                    solid([p, q, toward(q), toward(p)], top, 0.61, style.side, "#75685e");
                }
            }
            solid([a, b, toward(b), toward(a)], seat ? 0.61 : top, seat ? 0.92 : 0.88, style.fill, style.side);
        }
    }

    const visibility = guideVisibility(geometry, raster.owners, width, height, windowIndices, room.boundaries.length);
    if (!visibility) return;
    if (!canvas || !context || !pixels) {
        let structure = 0;
        for (const owner of raster.owners) if (owner < 0) structure++;
        return { visibility, pixelCount: width * height, structureShare: structure / (width * height) };
    }
    const openings = adjacent.filter(e => e.kind === "open");
    const passages = openings.length === 2 && shadePassages(raster,
        openings.map(e => [toView(e.from), toView(e.to)]), focal, eye, unit) ? openings : undefined;
    const floor = surfaces.floor ?? (passages ? { color: "#ded3c2" } : undefined);
    if (floor) drawGuideFloor(pixels, raster.depth, floor, {
        reach: guideFloorReach(width, focal, unit, location.points.map(p => toView(p)),
            adjacent.map(({ from, to }) => [toView(from), toView(to)])),
        x: (camera.start.x - left) * image.width / unit, y: (camera.start.y - top) * image.height / unit,
        dx: dx / distance, dy: dy / distance, focal, eye: eye / unit, unit,
    });
    softenFloorContacts(raster);
    // Room windows can light the scene from behind the camera. A more distant
    // window contributes only if a clear line of sight survives the depth test.
    const lights = windows.filter((_, i) => windowIndices[i] < room.boundaries.length || visibility.panes?.[i].visible);
    lightGuideSurfaces(pixels, raster.depth, lights, unit, focal, eye / unit, wallHeight);
    // Transparent partitions tint the completed image, never hiding fixtures or windows behind them.
    for (const screen of screens) addSurface(screen, "#82b1c0", -1, 1, 0, true);
    context.putImageData(pixels, 0, 0);
    return { dataUrl: canvas.toDataURL("image/png"), visibility, passages };
}
