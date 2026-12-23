import { nanoid } from "nanoid";
import { convertDwgToDxf } from "./dwg-import";

export type DxfPoint = { x: number; y: number };
const millimetersByDxfUnit = new Map([[1, 25.4], [2, 304.8], [4, 1], [5, 10], [6, 1000]]);

export function plainCadText(text: string) {
    return text.replace(/\\[P~]/g, " ").replace(/\\[A-Za-z][^;]*;/g, "").replace(/[{}]/g, "").trim();
}

export type DxfInsertPath = { handle: string; cell?: number }[];
export type DxfEntitySource = {
    handle: string; type: "LINE" | "ARC" | "CIRCLE" | "ELLIPSE" | "LWPOLYLINE" | "POLYLINE" | "INSERT" | "HATCH";
    edge?: number; cell?: number; within?: DxfInsertPath;
};

export function dxfSourceKey({ handle, within }: DxfEntitySource) {
    return within ? [...within.map((step) => step.cell === undefined ? step.handle : `${step.handle}[${step.cell}]`), handle].join("/") : handle;
}
export type DxfOutline = {
    id: string; layer: string; points: DxfPoint[]; closed: boolean; area: number; straightEdges?: number[];
    arcs?: { center: DxfPoint; path: DxfPoint[]; sweep: number; sourceEdge?: number }[];
    circle?: { center: DxfPoint; radius: number };
    source?: DxfEntitySource;
    sourceEdges?: Record<number, number>;
    blockId?: string;
};
export type DxfBlockInstance = { id: string; name: string; layer: string; angle: number; source?: DxfEntitySource };
export type DxfFloorPlan = {
    id: string;
    fileName: string;
    outlines: DxfOutline[];
    blockInstances?: DxfBlockInstance[];
    bounds: { x: number; y: number; width: number; height: number };
    skippedEntities: number;
    insertionUnits?: number;
    sourceDxf?: string;
};

async function cadFileBase64(file: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",", 2)[1]);
        reader.onerror = () => reject(new Error("无法保留原始 CAD 文件。"));
        reader.readAsDataURL(file);
    });
}

export async function readDxfFloorPlan(file: File, signal?: AbortSignal): Promise<DxfFloorPlan> {
    const originalName = file.name;
    if (/\.dwg$/i.test(originalName)) {
        file = new File([await convertDwgToDxf(file, signal)], file.name.replace(/\.dwg$/i, ".dxf"));
    }
    if (!file.name.toLowerCase().endsWith(".dxf")) throw new Error("请选择 DWG 或 DXF 文件。");
    const [drawing, { collectDxfOutlines }] = await Promise.all([readTextDxf(file, signal), import("./dxf-floor-plan-geometry")]);
    if (!drawing.entities?.length) throw new Error("DXF 中没有可读取的模型空间图元。");
    const { outlines, blockInstances, skippedEntities } = collectDxfOutlines(drawing);
    if (!outlines.length) throw new Error("没有可预览的二维线段、曲线或多段线，请在 CAD 软件中核对模型空间图层。");
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const outline of outlines) for (const { x, y } of outline.points) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    }
    const width = maxX - minX, height = maxY - minY;
    if (!Number.isFinite(width) || !Number.isFinite(height) || (!width && !height)) throw new Error("图元没有有效的二维范围。");
    const insertionUnits = drawing.header?.["$INSUNITS"];
    const sourceDxf = await cadFileBase64(file);
    signal?.throwIfAborted();
    return { id: nanoid(), fileName: originalName, outlines, blockInstances, bounds: { x: minX, y: minY, width, height }, skippedEntities,
        ...(typeof insertionUnits === "number" ? { insertionUnits } : {}), sourceDxf };
}

export async function readTextDxf(file: Blob, signal?: AbortSignal) {
    const buffer = await file.arrayBuffer();
    if (new TextDecoder().decode(buffer.slice(0, 22)).startsWith("AutoCAD Binary DXF")) throw new Error("暂不支持二进制 DXF，请另存为文本 DXF 后导入。");
    let source: string;
    try { source = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
    catch {
        try { source = new TextDecoder("gb18030", { fatal: true }).decode(buffer); }
        catch { throw new Error("无法读取 DXF 文本编码，请另存为 UTF-8 文本 DXF 后重试。"); }
    }
    const [{ default: DxfParser }, { DxfPlanEllipseParser }, { DxfPlanHatchParser }] = await Promise.all([
        import("dxf-parser"),
        import("./dxf-plan-ellipse"),
        import("./dxf-plan-hatch"),
    ]);
    signal?.throwIfAborted();
    let drawing;
    try {
        const parser = new DxfParser();
        parser.registerEntityHandler(DxfPlanEllipseParser);
        // The parser's Handler type lists its built-in entity names only.
        parser.registerEntityHandler(DxfPlanHatchParser as unknown as Parameters<typeof parser.registerEntityHandler>[0]);
        drawing = parser.parseSync(source);
    }
    catch { throw new Error("DXF 解析失败，请确认文件完整，并在 CAD 软件中另存为文本 DXF 后重试。"); }
    if (!drawing) throw new Error("DXF 解析结果为空。");
    return drawing;
}

export function dxfUnitMillimeters(unit: unknown) {
    return typeof unit === "number" ? millimetersByDxfUnit.get(unit) : undefined;
}
export function getDxfRoomCandidates(plan: DxfFloorPlan) {
    return plan.outlines.filter((outline) => outline.closed && outline.points.length >= 3 && outline.area > 0);
}

export function getDxfViewBox(plan: Pick<DxfFloorPlan, "bounds">) {
    const padding = Math.max(plan.bounds.width, plan.bounds.height) * 0.03;
    return { x: plan.bounds.x - padding, y: -plan.bounds.y - plan.bounds.height - padding, width: plan.bounds.width + padding * 2, height: plan.bounds.height + padding * 2 };
}

export function getDxfImageTransform(plan: Pick<DxfFloorPlan, "bounds">, width: number, height: number) {
    const box = getDxfViewBox(plan);
    const scale = Math.min(width / box.width, height / box.height);
    return { scale, x: (width - box.width * scale) / 2 - box.x * scale, y: (height - box.height * scale) / 2 - box.y * scale };
}

export function dxfPointToImage(point: DxfPoint, transform: ReturnType<typeof getDxfImageTransform>) {
    return { x: point.x * transform.scale + transform.x, y: transform.y - point.y * transform.scale };
}
