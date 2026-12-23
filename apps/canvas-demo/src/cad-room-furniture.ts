import type { IInsertEntity } from "dxf-parser";
import { cadRoomLinkSources, type CadFurnitureLink } from "./cad-room-links";
import { cadFurnitureReferenceId } from "./cad-furniture-product";
import type { DxfOutline, DxfPoint } from "./dxf-floor-plan";
import { cadFurnitureShapeFromDxf, fitCadFurniture } from "./floor-plan-editor/cad-furniture";
import { furniturePresets, type PlanFurniture } from "./floor-plan-editor/layout";
import { furnitureProfileFromCadBlock } from "./floor-plan-editor/furniture-symbols";

export const cadFurnitureDefaultFront = { x: 0, y: 1 };

export function cadBlockLocalFront(from: DxfPoint, to: DxfPoint, rotation: number, scale: DxfPoint): DxfPoint | undefined {
    const dx = to.x - from.x, dy = to.y - from.y;
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    const x = (dx * cos + dy * sin) / scale.x, y = (dy * cos - dx * sin) / scale.y;
    const length = Math.hypot(x, y);
    if (Number.isFinite(length) && length > 0) return { x: x / length, y: y / length };
}

export function cadPlacedFurniture(link: CadFurnitureLink, insert: IInsertEntity | undefined, outlines: DxfOutline[],
    project: (point: DxfPoint) => DxfPoint, unit: number): PlanFurniture {
    if (insert && (new Set(outlines.map(({ blockId }) => blockId)).size !== 1 || (insert.rowCount ?? 1) > 1 || (insert.columnCount ?? 1) > 1)) {
        throw new Error(`家具块 ${link.handle} 含多个阵列实例，请关联单件家具。`);
    }
    if (!insert && !link.members && (outlines.length !== 1 || !outlines[0].closed)) throw new Error(`家具图元 ${link.handle} 需要一条闭合轮廓。`);
    let angle: number | undefined;
    if (insert) {
        const local = link.front ?? cadFurnitureDefaultFront;
        const rotation = (insert.rotation ?? 0) * Math.PI / 180;
        const x = local.x * (insert.xScale ?? 1), y = local.y * (insert.yScale ?? 1);
        const origin = project(insert.position);
        const tip = project({ x: insert.position.x + x * Math.cos(rotation) - y * Math.sin(rotation),
            y: insert.position.y + x * Math.sin(rotation) + y * Math.cos(rotation) });
        if (origin.x === tip.x && origin.y === tip.y) throw new Error(`家具块 ${link.handle} 的方向变换无效。`);
        angle = Math.atan2(origin.x - tip.x, tip.y - origin.y) * 180 / Math.PI;
    } else if (link.members || link.front) {
        angle = 0;
        if (link.front) {
            // Direct outlines use model-space axes. Block directions use the instance's local axes.
            const anchor = outlines[0].points[0];
            const origin = project(anchor);
            const tip = project({ x: anchor.x + link.front.x, y: anchor.y + link.front.y });
            if (origin.x === tip.x && origin.y === tip.y) throw new Error(`家具 ${link.name ?? link.handle} 的方向变换无效。`);
            angle = Math.atan2(origin.x - tip.x, tip.y - origin.y) * 180 / Math.PI;
        }
    }
    const id = `cad-furniture-${link.handle}`;
    const shape = cadFurnitureShapeFromDxf({ id, outlines, angle }, project);
    const fitted = shape && fitCadFurniture(shape, unit, shape.angle);
    if (!fitted || ![fitted.widthMm, fitted.depthMm, fitted.center.x, fitted.center.y, fitted.angle].every(Number.isFinite)) {
        throw new Error(`无法读取家具 ${link.name ?? link.handle} 的平面占地。`);
    }
    const profile = furnitureProfileFromCadBlock(insert?.name);
    const matchingProfile = profile?.symbol === link.symbol ? profile : undefined;
    return { ...fitted, id, kind: "furniture", symbol: link.symbol, name: link.name ?? matchingProfile?.label ?? furniturePresets[link.symbol].label,
        cadSources: cadRoomLinkSources(link).map(({ handle, type }) => ({ handle, type })),
        ...(matchingProfile ? { profileId: matchingProfile.id } : {}),
        ...(link.catalogId ? { product: { catalogId: link.catalogId, assetId: cadFurnitureReferenceId(link.catalogId) } } : {}),
        ...(!link.front ? { frontUnknown: true } : {}) };
}
