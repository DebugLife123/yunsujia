import { getDxfImageTransform, type DxfFloorPlan, type DxfOutline } from "./dxf-floor-plan";

export type DxfPreviewSize = { width: number; height: number; pixelRatio: number };

export async function createDxfFloorPlanImage(plan: DxfFloorPlan, layer: string | undefined, size: DxfPreviewSize): Promise<File> {
    const outlines = plan.outlines.filter((outline) => !layer || outline.layer === layer);
    if (!outlines.length) throw new Error("当前图层没有可转换的线稿，请重新选择图层。");
    if (![size.width, size.height, size.pixelRatio].every((value) => Number.isFinite(value) && value > 0)) throw new Error("无法读取线稿预览尺寸，请重新打开工作流后重试。");
    // Rasterize the visible preview at the device's pixel ratio, never CAD units.
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(size.width * size.pixelRatio);
    canvas.height = Math.round(size.height * size.pixelRatio);
    const context = canvas.getContext("2d");
    if (!context || !canvas.width || !canvas.height) throw new Error("浏览器无法创建线稿图片。");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const { scale, x, y } = getDxfImageTransform(plan, canvas.width, canvas.height);
    context.translate(x, y);
    context.scale(scale, scale);
    context.strokeStyle = "#000";
    context.lineWidth = size.pixelRatio / scale;
    strokeDxfOutlines(context, outlines);
    const name = `${plan.fileName.replace(/\.(dxf|dwg)$/i, "")}${layer ? `-${layer}` : ""}-户型线稿.png`.replace(/[\\/:*?"<>|]/g, "-");
    return new File([await dxfFloorPlanPng(canvas)], name, { type: "image/png" });
}

export function strokeDxfOutlines(context: CanvasRenderingContext2D, outlines: DxfOutline[]) {
    for (const outline of outlines) {
        context.beginPath();
        outline.points.forEach((point, index) => {
            if (index === 0) context.moveTo(point.x, -point.y);
            else context.lineTo(point.x, -point.y);
        });
        if (outline.closed) context.closePath();
        context.stroke();
    }
}

export function dxfFloorPlanPng(canvas: HTMLCanvasElement) {
    return new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("线稿图片转换失败，请重试。")), "image/png"));
}
