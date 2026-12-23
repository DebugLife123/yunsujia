import { DxfWriter, LWPolylineFlags, Units } from "@tarikjabiri/dxf";
import type { CanvasImageAsset } from "@infinite-canvas/core";
import { hasCurrentRoomLayout } from "./interior-room-layout";
import type { InteriorWorkflowRoom as Room } from "./interior-workflow-persistence";
import { isRoomLocationValid, roomLabelPoint, type RoomPoint } from "./room-location";
import { splitWallsAtOpenings } from "./room-perspective-guide-geometry";
import type { BirdseyeFurnitureMark } from "./whole-home-birdseye";
import { footprintFront } from "./furniture-footprint";

type ImageInfo = Pick<CanvasImageAsset, "assetId" | "width" | "height">;
const layers = {
    room: 8, wall: 7, open: 3, door: 30, window: 5, glazing: 151,
    furniture: 4, center: 6, label: 2, note: 7,
};
const layer = (key: keyof typeof layers) => ({ layerName: "JYZ-" + key.toUpperCase() });
const clean = (s: string) => s.replace(/[\r\n\t\0]/g, " ").trim().slice(0, 80);

// DXF Y is up. One drawing unit is one original image pixel, independent of preview zoom and padding.
export function roomDraftDxf(rooms: Room[], image: ImageInfo, marks: BirdseyeFurnitureMark[], cadRevision?: string) {
    const { assetId, width, height } = image;
    if (![width, height].every((side) => side > 0 && Number.isFinite(side))) throw new Error("无法读取户型原图尺寸。");
    const located = rooms.flatMap((room) => isRoomLocationValid(room.location, assetId) ? [{ room, location: room.location }] : []);
    if (!located.length) throw new Error("当前户型没有可导出的房间。");
    const point = ({ x, y }: RoomPoint) => ({ x: x * width, y: (1 - y) * height, z: 0 });
    const writer = new DxfWriter();
    writer.setUnits(Units.Unitless);
    const textSize = Math.min(width, height) / 115;
    writer.addLType("JYZ-DASHED", "Room selection and open passage", [0.8 * textSize, -0.45 * textSize]);
    for (const key of Object.keys(layers) as (keyof typeof layers)[]) {
        writer.addLayer(layer(key).layerName, layers[key], key === "open" || key === "room" ? "JYZ-DASHED" : "Continuous");
    }
    const closed = (points: RoomPoint[], key: "room" | "furniture") =>
        writer.addLWPolyline(points.map((p) => ({ point: point(p) })), { ...layer(key), flags: LWPolylineFlags.Closed });
    const boundaries = located.flatMap(({ room }) => {
        const analysis = room.layoutAnalysis;
        if (!analysis || !hasCurrentRoomLayout(room, assetId) || analysis.cadRevision && analysis.cadRevision !== cadRevision) return [];
        return analysis.structureEdges ?? analysis.perspective?.boundaries ?? [];
    });
    // Cut shared walls against both rooms' openings before dropping reversed duplicates.
    const drawn = new Set<string>();
    for (const { from, to, kind } of splitWallsAtOpenings(boundaries, image)) {
        const [a, b] = [from, to].map(point);
        const key = kind + [a, b].map(({ x, y }) => x.toFixed(4) + "," + y.toFixed(4)).sort().join("|");
        if (drawn.has(key)) continue;
        drawn.add(key);
        writer.addLine(a, b, layer(kind));
    }
    for (const { room, location } of located) {
        // A room selection is useful for editing, but cannot stand in for a real wall.
        closed(location.points, "room");
        writer.addText(point(roomLabelPoint(location.points)), textSize, clean(room.name), layer("label"));
        for (const mark of marks.filter((m) => m.roomId === room.id)) {
            const center = point(mark.point);
            if (mark.sourceIndex === undefined) {
                if (mark.edgeIndex !== undefined) writer.addText(center, textSize * 0.65, clean(mark.id), layer("label"));
                continue;
            }
            const item = room.furniturePlan?.[mark.sourceIndex];
            if (!item || item.count !== 1) continue;
            const symbol = item.symbol;
            if (symbol?.shape === "ellipse" && symbol.footprint.length === 4) {
                const [a, b, , d] = symbol.footprint.map(point);
                const axes = [b, d].map((end) => ({ x: (end.x - a.x) / 2, y: (end.y - a.y) / 2, z: 0 }));
                const length = (axis: RoomPoint) => Math.hypot(axis.x, axis.y);
                const [long, short] = axes.sort((u, v) => length(v) - length(u));
                if (length(short) > 0) writer.addEllipse(center, long, length(short) / length(long), 0, Math.PI * 2, layer("furniture"));
            } else if (symbol) {
                closed(symbol.footprint, "furniture");
            } else {
                // A center-only mark has no reliable size. Do not export an invented footprint.
                writer.addPoint(center.x, center.y, 0, layer("center"));
            }
            const front = footprintFront(item, image);
            const label = [mark.id, mark.name, front && "朝" + front, !symbol && "仅中心"].filter(Boolean).join(" ");
            writer.addText(center, textSize * 0.65, clean(label), layer("label"));
        }
    }
    writer.addText({ x: 0, y: height + textSize, z: 0 }, textSize,
        "户型草图 · 未标定 · 按原图像素绘制 · 不作施工尺寸依据", layer("note"));
    return writer.stringify();
}

export function downloadRoomDraftDxf(rooms: Room[], image: CanvasImageAsset, marks: BirdseyeFurnitureMark[], cadRevision?: string) {
    const content = roomDraftDxf(rooms, image, marks, cadRevision);
    const url = URL.createObjectURL(new Blob([content], { type: "application/dxf" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = (image.name.replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]/g, "-") || "户型") + "-未标定草图.dxf";
    try { anchor.click(); } finally { window.setTimeout(() => URL.revokeObjectURL(url), 30000); }
}
