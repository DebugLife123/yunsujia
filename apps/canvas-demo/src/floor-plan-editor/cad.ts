import { canvasFetch } from "../hosted";
import { DxfWriter, LWPolylineFlags, Units } from "@tarikjabiri/dxf";
import { getDxfImageTransform } from "../dxf-floor-plan";
import { dimensionDrawing, layoutDrawing } from "./drawing";
import { defaultDraftingStyle, draftingLayerIds, draftingLayers, draftingLineTypes, resolveDraftLineType, type DraftingStyle, type PaperSettings } from "./drafting-style";
import { scaleOf, type FloorPlanLayout, type PlanPoint } from "./layout";

const cadLineTypes = { solid: "Continuous", dashed: "JYZ-DASHED", center: "JYZ-CENTER" };

export function layoutDxf(layout: FloorPlanLayout, width: number, height: number) {
    const unit = scaleOf(layout.calibration);
    if (!unit || !layout.entities.length) throw new Error("请先校准比例并绘制平面对象。");
    const source = layout.cadSource;
    const transform = source ? getDxfImageTransform(source, width, height) : undefined;
    const coordinateScale = transform ? 1 / transform.scale : unit;
    const modelMm = coordinateScale / unit;
    const origin = { x: transform?.x ?? 0, y: transform?.y ?? height };
    const point = ({ x, y }: PlanPoint) => ({ x: (x - origin.x) * coordinateScale, y: (origin.y - y) * coordinateScale, z: 0 });
    const angle = (radians: number) => ((-radians * 180 / Math.PI) % 360 + 360) % 360;
    const writer = new DxfWriter();
    writer.setUnits(source ? (source.insertionUnits ?? Units.Unitless) as Units : Units.Millimeters);
    const drafting = layout.draftingStyle ?? defaultDraftingStyle;
    const sources = source?.sourceDxf ? layout.entities.flatMap((item) => item.kind === "dimension" ? [] : item.cadSources ?? []) : [];
    for (const type of ["dashed", "center"] as const) {
        writer.addLType(cadLineTypes[type], draftingLineTypes[type].label,
            draftingLineTypes[type].pattern.map((length, index) => length * modelMm * (index % 2 ? -1 : 1)));
    }
    for (const layer of draftingLayerIds) {
        writer.addLayer(draftingLayers[layer].cadName, 7, cadLineTypes[resolveDraftLineType(drafting.layers[layer].lineType)]);
    }
    const settings = drafting.dimensions;
    const dimensionStyle = writer.addDimStyle("JYZ-DIM");
    Object.assign(dimensionStyle, {
        DIMSCALE: 1, DIMTXT: settings.textMm * modelMm, DIMASZ: settings.markerMm * modelMm,
        DIMTSZ: settings.marker === "tick" ? settings.markerMm * modelMm / 2 : 0,
        DIMEXO: 0,
        DIMEXE: settings.markerMm / 2 * modelMm, DIMGAP: settings.textMm * 0.2 * modelMm,
        DIMTAD: 1, DIMLUNIT: 2, DIMDEC: 0, DIMLFAC: 1 / modelMm, DIMPOST: "<> mm",
        DIMLWD: Math.round(drafting.layers.dimensions.lineweight * 100), DIMLWE: Math.round(drafting.layers.dimensions.lineweight * 100),
    });
    for (const { layer, strokes } of layoutDrawing(layout)) {
        const attrs = { layerName: draftingLayers[layer].cadName };
        for (const stroke of strokes) {
            if (stroke.type === "wall-region") {
                for (const ring of stroke.rings) writer.addLWPolyline(ring.map((vertex) => ({ point: point(vertex) })), {
                    ...attrs, flags: LWPolylineFlags.Closed | LWPolylineFlags.Plinegen,
                });
            } else if (stroke.type === "line") {
                const points = stroke.points.map(point);
                const symbolType = stroke.dashed && drafting.layers[layer].lineType === "symbol" ? cadLineTypes.dashed : undefined;
                const lineAttrs = symbolType ? { ...attrs, lineType: symbolType } : attrs;
                if (points.length === 2 && !stroke.closed) writer.addLine(points[0], points[1], lineAttrs);
                else writer.addLWPolyline(points.map((vertex) => ({ point: vertex })), {
                    ...lineAttrs, flags: LWPolylineFlags.Plinegen | (stroke.closed ? LWPolylineFlags.Closed : LWPolylineFlags.None),
                });
            } else if (stroke.type === "circle") {
                writer.addCircle(point(stroke.center), stroke.radius * coordinateScale, attrs);
            } else if (stroke.type === "arc") {
                writer.addArc(point(stroke.center), stroke.radius * coordinateScale,
                    angle(stroke.counterclockwise ? stroke.start : stroke.end), angle(stroke.counterclockwise ? stroke.end : stroke.start), attrs);
            } else if (stroke.type === "text") {
                writer.addText(point(stroke.at), 120 / unit * coordinateScale, stroke.value, attrs);
            } else {
                const drawing = dimensionDrawing(stroke, settings, unit);
                writer.addAlignedDim(point(drawing.first), point(drawing.second), {
                    ...attrs, definitionPoint: point(drawing.a), styleName: dimensionStyle.name, text: "<>",
                });
            }
        }
    }
    return { overlay: writer.stringify(), modelUnitsPerMm: modelMm, sources };
}

export async function requestDwgExport(model: ReturnType<typeof layoutDxf>, original: string | undefined, drafting: DraftingStyle, signal: AbortSignal, paper?: PaperSettings) {
    const lineweights = Object.fromEntries(draftingLayerIds.map((layer) => [
        draftingLayers[layer].cadName, Math.round(drafting.layers[layer].lineweight * 100),
    ]));
    const result = await canvasFetch("/api/cad/convert?to=dwg", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...model, original, lineweights, paper }), signal,
    });
    if (!result.ok) throw new Error(await result.text() || "DWG 导出失败。");
    return result.blob();
}
