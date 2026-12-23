import { AcDbBlockReference, AcDbMText, AcDbPolyline, AcDbText, type AcDbDatabase } from "@mlightcad/data-model";
import { dxfUnitMillimeters, plainCadText } from "./dxf-floor-plan";
import type { RoomPoint } from "./room-location";

type Bounds = { min: RoomPoint; max: RoomPoint };
export type CadSheetEntry = { id: string; title: string; point: RoomPoint; source: "layout" | "structure" | "other"; bounds: Bounds };

function titleKind(title: string): CadSheetEntry["source"] | undefined {
    if (/^(?:平面(?:布置|方案)|家具布置)图(?:[一二三四五六七八九十\dA-Z]+)?$/i.test(title)) return "layout";
    if (/^(?:原始(?:结构|平面)|原建(?:结构|平面)|墙体(?:拆除|新建))图$/.test(title)) return "structure";
    if (/^(?:平面说明|家具尺寸|地面铺贴|天花(?:吊顶|尺寸)|灯具定位|开关布置|插座布置|给排水|立面索引)图$/.test(title)) return "other";
}

export function indexCadSheets(db: AcDbDatabase): CadSheetEntry[] {
    const unit = dxfUnitMillimeters(db.insunits) ?? 1;
    const frames: Bounds[] = [];
    const titles: Omit<CadSheetEntry, "bounds">[] = [];
    for (const entity of db.tables.blockTable.modelSpace.newIterator()) {
        const layer = db.tables.layerTable.getAt(entity.layer);
        if (!entity.visibility || layer?.isOff || layer?.isFrozen) continue;
        if (entity instanceof AcDbText || entity instanceof AcDbMText) {
            const title = plainCadText(entity instanceof AcDbText ? entity.textString : entity.contents).replace(/\s/g, "");
            const source = titleKind(title);
            if (!source) continue;
            const { x, y } = entity instanceof AcDbText ? entity.position : entity.location;
            if (Number.isFinite(x) && Number.isFinite(y)) titles.push({ id: entity.objectId, title, source, point: { x, y } });
        } else if ((entity instanceof AcDbPolyline && entity.closed && entity.numberOfVertices === 4)
            || (entity instanceof AcDbBlockReference && /图框|图签|title[-_ ]?block/i.test(entity.blockName))) {
            const { min, max } = entity.geometricExtents;
            const width = max.x - min.x, height = max.y - min.y;
            if (width * unit >= 6000 && height * unit >= 4000 && width / height >= 1.15 && width / height <= 2.1) {
                frames.push({ min: { x: min.x, y: min.y }, max: { x: max.x, y: max.y } });
            }
        }
    }
    const contains = ({ min, max }: Bounds, { x, y }: RoomPoint) => x >= min.x && x <= max.x && y >= min.y && y <= max.y;
    const area = ({ min, max }: Bounds) => (max.x - min.x) * (max.y - min.y);
    const order = { layout: 0, structure: 1, other: 2 };
    return titles.map((entry) => {
        const { x, y } = entry.point;
        const frame = frames.filter((bounds) => contains(bounds, entry.point)
            && !titles.some((other) => other.id !== entry.id && contains(bounds, other.point))).sort((a, b) => area(a) - area(b))[0];
        const nearest = titles.reduce((span, other) => {
            if (other.id === entry.id || Math.abs(other.point.y - y) > 2000 / unit) return span;
            return Math.min(span, Math.abs(other.point.x - x));
        }, 30_000 / unit);
        const span = Math.max(nearest, 16_000 / unit);
        return { ...entry, bounds: frame ?? { min: { x: x - span * 0.55, y: y - span * 0.13 }, max: { x: x + span * 0.55, y: y + span * 0.65 } } };
    }).sort((a, b) => order[a.source] - order[b.source] || b.point.y - a.point.y || a.point.x - b.point.x);
}
