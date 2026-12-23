import type { InteriorRoomFurniturePlan as Item } from "./interior-workflow-persistence";
import { furnitureCategoryKey } from "./room-furniture-matching";
import { fixtureKind, fixtureSymbolKind } from "./room-fixture-kind";
import { roomLabelPoint, roomLocationBounds, type RoomPoint } from "./room-location";
import type { RoomFrame } from "./room-camera-frame";
import { intersectionArea, ringArea, toPolygon } from "./plan-polygon-overlap";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";

type Symbol = NonNullable<Item["symbol"]>;
const aliases: Record<string, Symbol["kind"]> = {
    sofa: "sofa", armchair: "chair", "dining-chair": "chair", "bar-stool": "bar-stool", footstool: "stool",
    "tv-cabinet": "tv-console", "side-table": "side-table", "coffee-table": "coffee-table", "bedside-table": "side-table",
    bed: "bed", rug: "rug", tv: "tv", "table-lamp": "other",
};

export function furnitureSymbolKind(category: string): Symbol["kind"] {
    const fixture = fixtureKind(category);
    if (fixture) return fixtureSymbolKind(fixture);
    if (/台灯|桌灯|\b(?:table|desk) lamp\b/i.test(category)) return "other";
    if (/床[边头侧]矮?柜/.test(category)) return "low-cabinet";
    const alias = aliases[furnitureCategoryKey(category) ?? ""];
    if (alias) return alias;
    if (/椅|\bchair\b/i.test(category)) return "chair";
    if (/凳|\bstool\b/i.test(category)) return "stool";
    if (/吧台|岛台/.test(category)) return "bar-counter";
    if (/高柜|衣柜|书柜|书架|墙柜|通顶|整面柜|\bwardrobe\b/i.test(category)) return "tall-cabinet";
    if (/矮柜|地柜|斗柜|边柜|餐柜|长柜|低柜/.test(category)) return "low-cabinet";
    if (/桌|工作台|写字台|\b(table|desk)\b/i.test(category)) return "table";
    return "other";
}

export function footprintCenter(footprint: RoomPoint[]) {
    const { left, right, top, bottom } = roomLocationBounds({ points: footprint });
    return { x: (left + right) / 2, y: (top + bottom) / 2 };
}

// The bounding-box centre of an L/U-shaped base cabinet can be in the
// adjoining room. Keep that centre for rotations, but place the leader on
// an actual run of the cabinet and use the same exception in the guide.
export function cornerCabinetAnchor(footprint: RoomPoint[], room: RoomPoint[], kind?: Symbol["kind"]) {
    if (kind !== "low-cabinet" || footprint.length <= 4 || pointInPlanPolygon(footprintCenter(footprint), footprint, 0.0001)) return;
    const outline = toPolygon(footprint), area = ringArea(outline[0]);
    if (!area || intersectionArea(outline, toPolygon(room)) < area * 0.98) return;
    const point = roomLabelPoint(footprint);
    if (pointInPlanPolygon(point, room, 0.0001)) return point;
}

export function footprintError(footprint: RoomPoint[], room: RoomPoint[], kind?: Symbol["kind"]) {
    if (!footprint.every(({ x, y }) => x >= 0 && y >= 0 && x <= 1 && y <= 1)) return "家具轮廓超出户型图，请重新选点。";
    if (cornerCabinetAnchor(footprint, room, kind)) return;
    const outline = toPolygon(footprint);
    if (!pointInPlanPolygon(footprintCenter(footprint), room, 0.0001)
        || intersectionArea(outline, toPolygon(room)) <= ringArea(outline[0]) / 2) return "请将家具中心和大部分占地放在所选房间内。";
}

export const furnitureFronts = ["上", "右", "下", "左"] as const;
export type FurnitureFront = typeof furnitureFronts[number];

// A polygon's inward normal at its back edge points toward the seated person's front.
function inward(points: RoomPoint[], i: number, image: RoomFrame) {
    const a = points[i], b = points[(i + 1) % points.length];
    const winding = Math.sign(points.reduce((sum, p, j) => {
        const q = points[(j + 1) % points.length];
        return sum + p.x * q.y - q.x * p.y;
    }, 0));
    const x = (a.y - b.y) * image.height * winding, y = (b.x - a.x) * image.width * winding;
    const length = Math.hypot(x, y) || 1;
    return { x: x / length, y: y / length };
}

export function footprintFront(item: Item, image: RoomFrame) {
    const orientation = /图[纸面]([上下左右]{1,2})/.exec(item.orientation ?? "")?.[1];
    if (orientation) return orientation;
    const shape = item.symbol;
    if (shape?.backEdge === undefined || !shape.footprint[shape.backEdge]) return "";
    const { x, y } = inward(shape.footprint, shape.backEdge, image);
    const size = Math.max(Math.abs(x), Math.abs(y));
    return (Math.abs(y) > size * 0.35 ? y > 0 ? "下" : "上" : "") + (Math.abs(x) > size * 0.35 ? x > 0 ? "右" : "左" : "");
}

export function withFurnitureFront(symbol: Symbol, direction: string, image: RoomFrame, category = ""): Symbol {
    let backEdge: number | undefined;
    const fixture = symbol.kind === "other" && fixtureKind(category);
    if (direction && symbol.shape === "polygon" && (symbol.kind === "chair" || symbol.kind === "sofa" || symbol.kind === "bed"
        || symbol.kind === "low-cabinet" || symbol.kind === "tall-cabinet" || symbol.kind === "tv-console"
        || (fixture && fixture !== "screen"))) {
        const dx = Number(direction.includes("右")) - Number(direction.includes("左"));
        const dy = Number(direction.includes("下")) - Number(direction.includes("上"));
        const scores = symbol.footprint.map((_, i) => {
            const n = inward(symbol.footprint, i, image);
            return n.x * dx + n.y * dy;
        });
        backEdge = scores.indexOf(Math.max(...scores));
    }
    return { ...symbol, backEdge };
}

// Rotate in the actual image plane. Normalized coordinates alone stretch a non-square plan.
export function rotateFurnitureQuarter(item: Item & { symbol: Symbol }, image: RoomFrame) {
    const { symbol } = item;
    const center = footprintCenter(symbol.footprint);
    const footprint = symbol.footprint.map((p) => ({
        x: center.x - (p.y - center.y) * image.height / image.width,
        y: center.y + (p.x - center.x) * image.width / image.height,
    }));
    const front = footprintFront(item, image);
    const turned = (front.includes("左") ? "上" : front.includes("右") ? "下" : "")
        + (front.includes("上") ? "右" : front.includes("下") ? "左" : "");
    return { symbol: { ...symbol, footprint }, orientation: turned ? "图纸" + turned + "方" : undefined };
}
