import { PDFDocument, StandardFonts, radians, rgb } from "pdf-lib";
import { defaultDraftingStyle, draftDash, paperInsets, paperSize, type PaperSettings } from "./drafting-style";
import { dimensionDrawing, layoutDrawing, type PlanStroke } from "./drawing";
import { scaleOf, type FloorPlanLayout, type PlanPoint } from "./layout";

type Arc = Extract<PlanStroke, { type: "arc" }>;
type Pen = { lineweight: number; dash: number[] };
type Mark =
    | { kind: "line"; points: PlanPoint[]; closed?: boolean; filled?: boolean; pen: Pen }
    | { kind: "circle"; center: PlanPoint; radius: number; pen: Pen }
    | { kind: "arc"; arc: Arc; pen: Pen }
    | { kind: "label"; point: PlanPoint; text: string; size: number; angle: number };

const fullTurn = Math.PI * 2;
const wrapAngle = (angle: number) => (angle % fullTurn + fullTurn) % fullTurn;
const arcPoint = ({ center, radius }: Arc, angle: number) =>
    ({ x: center.x + Math.cos(angle) * radius, y: center.y + Math.sin(angle) * radius });
const arcSweep = ({ start, end, counterclockwise }: Arc) => wrapAngle(counterclockwise ? start - end : end - start);
const fullCircleBounds = ({ x, y }: PlanPoint, r: number) => [{ x: x - r, y: y - r }, { x: x + r, y: y + r }];
const ptPerMm = 72 / 25.4;
const ink = rgb(0.13, 0.13, 0.13);

function diagramMarks(layout: FloorPlanLayout, unit: number): Mark[] {
    const style = layout.draftingStyle ?? defaultDraftingStyle;
    const marks: Mark[] = [];
    for (const { layer, strokes } of layoutDrawing(layout)) for (const stroke of strokes) {
        const { lineType, lineweight } = style.layers[layer];
        const pen = { lineweight, dash: draftDash(lineType, unit, stroke.type === "line" && stroke.dashed) };
        if (stroke.type === "wall-region") {
            for (const points of stroke.rings) marks.push({ kind: "line", points, closed: true, pen });
        } else if (stroke.type === "line") {
            if (stroke.points.length >= 2) marks.push({ kind: "line", points: stroke.points, closed: stroke.closed, pen });
        } else if (stroke.type === "circle") {
            marks.push({ kind: "circle", center: stroke.center, radius: stroke.radius, pen });
        } else if (stroke.type === "arc") {
            marks.push({ kind: "arc", arc: stroke, pen });
        } else if (stroke.type === "text") {
            marks.push({ kind: "label", point: stroke.at, text: stroke.value, size: 120 / unit, angle: 0 });
        } else {
            const drawing = dimensionDrawing(stroke, style.dimensions, unit);
            for (const points of [drawing.line, ...drawing.extensions]) marks.push({ kind: "line", points, pen });
            for (const points of drawing.markers) {
                const filled = style.dimensions.marker === "arrow";
                marks.push({ kind: "line", points, closed: filled, filled, pen: { ...pen, dash: [] } });
            }
            marks.push({ kind: "label", point: drawing.textAt, text: drawing.text, size: drawing.textSize, angle: drawing.angle });
        }
    }
    return marks;
}

export async function planPdf(layout: FloorPlanLayout, paper: PaperSettings, signal: AbortSignal) {
    const unit = scaleOf(layout.calibration);
    if (!unit) throw new Error("请先校准比例。");
    const marks = diagramMarks(layout, unit);
    if (!marks.length) throw new Error("没有可排入图纸的有效平面图元。");

    const pdf = await PDFDocument.create();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    signal.throwIfAborted();
    const glyphs = document.createElement("canvas");
    const context = glyphs.getContext("2d");
    if (!context) throw new Error("无法绘制 PDF 标签。");
    const referenceFontSize = 48;
    const labelMetrics = (text: string, size: number) => {
        if (/^[ -~]*$/.test(text)) return { width: font.widthOfTextAtSize(text, size), height: size * 1.2, raster: false };
        context.font = `${referenceFontSize}px sans-serif`;
        return { width: (Math.ceil(context.measureText(text).width) + 4) / referenceFontSize * size, height: size * 1.25, raster: true };
    };
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const mark of marks) {
        let points: PlanPoint[];
        if (mark.kind === "line") points = mark.points;
        else if (mark.kind === "circle") points = fullCircleBounds(mark.center, mark.radius);
        else if (mark.kind === "arc") {
            const arc = mark.arc;
            const sweep = arcSweep(arc);
            const angles = [0, Math.PI / 2, Math.PI, Math.PI * 1.5].filter((angle) =>
                wrapAngle(arc.counterclockwise ? arc.start - angle : angle - arc.start) <= sweep);
            points = [arc.start, arc.end, ...angles].map((angle) => arcPoint(arc, angle));
        } else {
            const { width, height } = labelMetrics(mark.text, mark.size);
            const cos = Math.abs(Math.cos(mark.angle)), sin = Math.abs(Math.sin(mark.angle));
            const x = (cos * width + sin * height) / 2;
            const y = (sin * width + cos * height) / 2;
            points = [{ x: mark.point.x - x, y: mark.point.y - y }, { x: mark.point.x + x, y: mark.point.y + y }];
        }
        const pad = mark.kind === "label" ? 0 : mark.pen.lineweight * paper.scale / unit / 2;
        for (const point of points) {
            left = Math.min(left, point.x - pad);
            top = Math.min(top, point.y - pad);
            right = Math.max(right, point.x + pad);
            bottom = Math.max(bottom, point.y + pad);
        }
    }
    const [width, height] = paperSize(paper);
    const { margin, inset, footer } = paperInsets;
    const viewWidth = width - 2 * (margin + inset), viewHeight = height - 2 * (margin + inset) - footer;
    const drawingScale = unit / paper.scale;
    if (!Number.isFinite((right - left) * drawingScale) || !Number.isFinite((bottom - top) * drawingScale)) {
        throw new Error("平面布置的图纸范围无效。");
    }
    if ((right - left) * drawingScale > viewWidth || (bottom - top) * drawingScale > viewHeight) {
        throw new Error("该比例下图纸放不进所选纸幅，请选更大纸幅或更大的比例分母。");
    }
    const modelToPt = drawingScale * ptPerMm;
    const sheetHeight = height * ptPerMm;
    const xOrigin = (width / 2) * ptPerMm - (left + right) / 2 * modelToPt;
    const yOrigin = (margin + inset + viewHeight / 2) * ptPerMm - (top + bottom) / 2 * modelToPt;
    const paperPoint = ({ x, y }: PlanPoint) => ({ x: xOrigin + x * modelToPt, y: yOrigin + y * modelToPt });
    const coords = (point: PlanPoint) => {
        const { x, y } = paperPoint(point);
        return `${x.toFixed(6)} ${y.toFixed(6)}`;
    };
    const page = pdf.addPage([width * ptPerMm, sheetHeight]);
    page.drawRectangle({ x: margin * ptPerMm, y: margin * ptPerMm, width: (width - 2 * margin) * ptPerMm,
        height: (height - 2 * margin) * ptPerMm, borderColor: ink, borderWidth: 0.25 * ptPerMm });
    const footerY = (margin + footer) * ptPerMm;
    page.drawLine({ start: { x: margin * ptPerMm, y: footerY }, end: { x: (width - margin) * ptPerMm, y: footerY }, color: ink, thickness: 0.25 * ptPerMm });
    page.drawText(`${paper.format}   |   1:${paper.scale}`, { x: (margin + inset) * ptPerMm, y: (margin + 2) * ptPerMm, size: 3 * ptPerMm, font, color: ink });

    for (const mark of marks) {
        signal.throwIfAborted();
        if (mark.kind === "label") {
            const point = paperPoint(mark.point);
            const size = mark.size * modelToPt;
            const metrics = labelMetrics(mark.text, size);
            const angle = -mark.angle;
            const cos = Math.cos(angle), sin = Math.sin(angle);
            const descent = metrics.raster ? metrics.height / 2 : font.heightAtSize(size, { descender: false }) / 2;
            const x = point.x - metrics.width / 2 * cos + descent * sin;
            const y = sheetHeight - point.y - metrics.width / 2 * sin - descent * cos;
            if (metrics.raster) {
                glyphs.width = Math.max(1, Math.round(metrics.width / size * referenceFontSize));
                glyphs.height = Math.round(metrics.height / size * referenceFontSize);
                context.font = `${referenceFontSize}px sans-serif`;
                context.textAlign = "center";
                context.textBaseline = "middle";
                context.fillStyle = "#222";
                context.fillText(mark.text, glyphs.width / 2, glyphs.height / 2);
                const image = await pdf.embedPng(glyphs.toDataURL("image/png"));
                page.drawImage(image, { x, y, width: metrics.width, height: metrics.height, rotate: radians(angle) });
            } else {
                page.drawText(mark.text, { x, y, size, font, color: ink, rotate: radians(angle) });
            }
            continue;
        }
        const stroke = { borderColor: ink, borderWidth: mark.pen.lineweight * ptPerMm, borderDashArray: mark.pen.dash.map((n) => n * modelToPt) };
        if (mark.kind === "circle") {
            const { x, y } = paperPoint(mark.center);
            page.drawCircle({ x, y: sheetHeight - y, size: mark.radius * modelToPt, ...stroke });
        } else if (mark.kind === "arc") {
            const arc = mark.arc;
            const radius = (arc.radius * modelToPt).toFixed(6);
            const path = `M ${coords(arcPoint(arc, arc.start))} A ${radius} ${radius} 0 ${arcSweep(arc) > Math.PI ? 1 : 0} ${arc.counterclockwise ? 0 : 1} ${coords(arcPoint(arc, arc.end))}`;
            page.drawSvgPath(path, { x: 0, y: sheetHeight, ...stroke });
        } else {
            const path = `M ${mark.points.map(coords).join(" L ")}${mark.closed ? " Z" : ""}`;
            page.drawSvgPath(path, { x: 0, y: sheetHeight, ...stroke, color: mark.filled ? ink : undefined });
        }
    }
    const bytes = await pdf.save();
    signal.throwIfAborted();
    return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
