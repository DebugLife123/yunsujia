import { nanoid } from "nanoid";
import i18n from "../../i18n";
import { dataUrlToFile } from "../../lib/image-utils";
import { CanvasNodeType, type CanvasNodeData, type CanvasMaskEditOptions, type CanvasPendingMaskResult } from "../../types/canvas";
import type { ReferenceImage } from "../../types/image";
import { generateCanvasImage, type CanvasImageGeneration, type CanvasImageSettings } from "./image-generation";
import { canvasAssetMetadata } from "./asset-import";
import type { CanvasImageImporter } from "./contracts";

export const maskOverlayColor = "#2563eb";
export const maskOverlayAlpha = 0.4;

export async function createMaskImageNode(importImage: CanvasImageImporter, projectId: string, source: CanvasNodeData, maskDataUrl: string, title: string, signal?: AbortSignal): Promise<CanvasNodeData> {
    if (!source.metadata?.content) throw new Error("源图片不存在");
    const file = dataUrlToFile({ id: source.id, name: "mask.png", type: "image/png", dataUrl: maskDataUrl });
    const asset = await importImage(projectId, file, signal);
    signal?.throwIfAborted();
    if (asset.projectId !== projectId) throw new Error("蒙版结果不属于当前项目");
    return {
        id: nanoid(), type: CanvasNodeType.Image, title,
        position: { x: source.position.x, y: source.position.y + source.height + 96 },
        width: source.width, height: source.width * asset.height / asset.width,
        metadata: canvasAssetMetadata(asset),
    };
}

// Preserve the existing blue-overlay reference format for the canvas preview.
export function buildMaskOverlay(image: HTMLImageElement, selectionCanvas: HTMLCanvasElement) {
    const canvas = document.createElement("canvas");
    canvas.width = selectionCanvas.width;
    canvas.height = selectionCanvas.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法创建蒙版合成画布");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const overlay = document.createElement("canvas");
    overlay.width = canvas.width;
    overlay.height = canvas.height;
    const overlayContext = overlay.getContext("2d");
    if (!overlayContext) throw new Error("无法创建蒙版标注画布");
    overlayContext.drawImage(selectionCanvas, 0, 0);
    overlayContext.globalCompositeOperation = "source-in";
    overlayContext.fillStyle = maskOverlayColor;
    overlayContext.fillRect(0, 0, overlay.width, overlay.height);
    context.globalAlpha = maskOverlayAlpha;
    context.drawImage(overlay, 0, 0);
    return canvas.toDataURL("image/png");
}

export function buildMaskBinary(selectionCanvas: HTMLCanvasElement) {
    const canvas = document.createElement("canvas");
    canvas.width = selectionCanvas.width;
    canvas.height = selectionCanvas.height;
    const sourceContext = selectionCanvas.getContext("2d", { willReadFrequently: true });
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) throw new Error("无法读取蒙版标注画布");
    if (!context) throw new Error("无法创建二值蒙版画布");
    const source = sourceContext.getImageData(0, 0, canvas.width, canvas.height).data;
    const output = context.createImageData(canvas.width, canvas.height);
    for (let index = 0; index < source.length; index += 4) {
        // The main-project image gateway follows the OpenAI convention:
        // transparent pixels are regenerated and opaque white pixels stay unchanged.
        output.data[index] = 255;
        output.data[index + 1] = 255;
        output.data[index + 2] = 255;
        output.data[index + 3] = source[index + 3] > 0 ? 0 : 255;
    }
    context.putImageData(output, 0, 0);
    return canvas.toDataURL("image/png");
}

async function decodeMaskImage(url: string) {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.src = url;
    await image.decode();
    return image;
}

type PixelRect = { x: number; y: number; width: number; height: number };

export function maskSelectionBounds(data: ImageData, transparent = false): PixelRect | undefined {
    let left = data.width, top = data.height, right = -1, bottom = -1;
    for (let y = 0; y < data.height; y++) {
        for (let x = 0; x < data.width; x++) {
            const alpha = data.data[(y * data.width + x) * 4 + 3];
            if (transparent ? alpha >= 128 : alpha === 0) continue;
            left = Math.min(left, x); top = Math.min(top, y);
            right = Math.max(right, x); bottom = Math.max(bottom, y);
        }
    }
    if (right >= left) return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

function maskLayer(width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error(i18n.t("canvas.projectPage.maskFailed"));
    return { canvas, context };
}

async function prepareMaskCrop(sourceUrl: string, maskUrl: string, signal: AbortSignal) {
    const [source, mask] = await Promise.all([decodeMaskImage(sourceUrl), decodeMaskImage(maskUrl)]);
    signal.throwIfAborted();
    const width = source.naturalWidth, height = source.naturalHeight;
    if (mask.naturalWidth !== width || mask.naturalHeight !== height) throw new Error(i18n.t("canvas.editors.maskSourceSizeMismatch"));
    const fullMask = maskLayer(width, height);
    fullMask.context.drawImage(mask, 0, 0);
    const bounds = maskSelectionBounds(fullMask.context.getImageData(0, 0, width, height), true);
    if (!bounds) throw new Error(i18n.t("canvas.editors.maskRequired"));
    const extent = Math.max(bounds.width, bounds.height);
    const side = Math.min(Math.max(width, height), Math.max(extent, Math.ceil(extent * 1.6), 128));
    const position = (start: number, length: number, total: number) => total >= side
        ? Math.max(0, Math.min(total - side, Math.round(start + (length - side) / 2)))
        : Math.floor((total - side) / 2);
    const rect = { x: position(bounds.x, bounds.width, width), y: position(bounds.y, bounds.height, height), width: side, height: side };
    const pixels = Math.min(1536, Math.max(512, side));
    const crop = maskLayer(pixels, pixels), cropMask = maskLayer(pixels, pixels);
    const scale = pixels / side;
    crop.context.fillStyle = "#fff";
    crop.context.fillRect(0, 0, pixels, pixels);
    crop.context.drawImage(source, -rect.x * scale, -rect.y * scale, width * scale, height * scale);
    cropMask.context.imageSmoothingEnabled = false;
    cropMask.context.fillStyle = "#fff";
    cropMask.context.fillRect(0, 0, pixels, pixels);
    // Clear only the original image's footprint. Padding stays opaque.
    const x = -rect.x * scale, y = -rect.y * scale;
    cropMask.context.clearRect(x, y, width * scale, height * scale);
    cropMask.context.drawImage(mask, x, y, width * scale, height * scale);
    return { rect, image: crop.canvas.toDataURL("image/png"), mask: cropMask.canvas.toDataURL("image/png") };
}

export async function compositeCanvasMaskEdit(sourceUrl: string, editedUrl: string, maskUrl: string, signal: AbortSignal, featherRadius = 3, region?: PixelRect) {
    signal.throwIfAborted();
    const [source, edited, mask] = await Promise.all([decodeMaskImage(sourceUrl), decodeMaskImage(editedUrl), decodeMaskImage(maskUrl)]);
    signal.throwIfAborted();
    const { naturalWidth: width, naturalHeight: height } = source;
    if (mask.naturalWidth !== width || mask.naturalHeight !== height) {
        throw new Error(i18n.t("canvas.editors.maskSourceSizeMismatch"));
    }
    const rect = region ?? { x: 0, y: 0, width, height };
    const scaledEditHeight = edited.naturalHeight * rect.width / edited.naturalWidth;
    if (Math.abs(scaledEditHeight - rect.height) > 1) {
        throw new Error(i18n.t("canvas.editors.maskResultRatioMismatch"));
    }
    const createLayer = () => maskLayer(width, height);
    const selection = createLayer();
    selection.context.fillRect(0, 0, width, height);
    selection.context.globalCompositeOperation = "destination-out";
    selection.context.drawImage(mask, 0, 0);

    const feather = createLayer();
    feather.context.filter = `blur(${Math.max(0, Math.min(30, featherRadius))}px)`;
    feather.context.drawImage(selection.canvas, 0, 0);
    feather.context.filter = "none";
    // Keep the feather within the selection so pixels beyond it receive no contribution.
    feather.context.globalCompositeOperation = "destination-in";
    feather.context.drawImage(selection.canvas, 0, 0);

    const patch = createLayer();
    patch.context.drawImage(edited, rect.x, rect.y, rect.width, rect.height);
    patch.context.globalCompositeOperation = "destination-in";
    patch.context.drawImage(feather.canvas, 0, 0);

    const result = createLayer();
    result.context.drawImage(source, 0, 0);
    result.context.globalCompositeOperation = "destination-out";
    result.context.drawImage(feather.canvas, 0, 0);
    result.context.globalCompositeOperation = "lighter";
    result.context.drawImage(patch.canvas, 0, 0);

    const blob = await new Promise<Blob>((resolve, reject) => result.canvas.toBlob((value) => {
        if (value) resolve(value);
        else reject(new Error(i18n.t("canvas.projectPage.maskFailed")));
    }, "image/png"));
    signal.throwIfAborted();
    return blob;
}

export async function executeMaskImageEdit({ projectId, generation, settings, prompt, references, mask, keepOutsideMask, options, pending, signal, onResultAvailable }: {
    projectId: string; generation: CanvasImageGeneration | undefined; settings: CanvasImageSettings; prompt: string;
    references: ReferenceImage[]; mask: ReferenceImage; keepOutsideMask?: boolean; options?: CanvasMaskEditOptions;
    pending?: CanvasPendingMaskResult; signal: AbortSignal; onResultAvailable?: (result: CanvasPendingMaskResult | undefined) => void;
}) {
    const crop = keepOutsideMask && options?.cropToSelection ? await prepareMaskCrop(references[0].dataUrl, mask.dataUrl, signal) : undefined;
    const editPrompt = [
        crop && "在第1张局部裁片中完成修改，保留裁片四边、比例、相机及周边参照物的位置，输出相同的正方形画幅。",
        keepOutsideMask && "本次按蓝色选区边界合成，只在蓝色覆盖范围内完成修改，新物件和阴影也应落在该范围内。",
        prompt,
    ].filter(Boolean).join("\n");
    const image = pending ?? await generateCanvasImage(generation, {
        projectId, operation: "edit", editIntent: "edit",
        prompt: editPrompt,
        settings: crop ? { ...settings, size: "1024x1024" } : settings,
        references: crop ? [{ ...references[0], name: "局部原图.png", type: "image/png", dataUrl: crop.image }, ...references.slice(1)] : references,
        mask: crop ? { ...mask, dataUrl: crop.mask } : mask,
        keepOutsideMask,
    }, signal);
    if (!pending && /^https?:\/\//i.test(image.dataUrl)) {
        onResultAvailable?.({ ...image, expiresAt: Date.now() + 600_000 });
    }
    if (!keepOutsideMask && !/^https?:\/\//i.test(image.dataUrl)) return image.dataUrl;
    let resultUrl = image.dataUrl;
    let objectUrl: string | undefined;
    try {
        if (/^https?:\/\//i.test(resultUrl)) {
            let blob: Blob | undefined;
            let expired = false;
            const downloadUrls = pending ? [image.retryUrl, resultUrl] : [resultUrl, image.retryUrl];
            for (const url of new Set(downloadUrls.filter((value): value is string => Boolean(value)))) {
                try {
                    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(75_000)]) });
                    if (response.status === 410) expired = true;
                    if (response.ok) {
                        const content = await response.blob();
                        if (content.size && content.type.startsWith("image/")) { blob = content; break; }
                    }
                } catch { signal.throwIfAborted(); }
            }
            if (!blob && expired) {
                onResultAvailable?.(undefined);
                throw new Error(i18n.t("canvas.editors.maskDownloadExpired"));
            }
            if (!blob) throw new Error("成图已生成但下载失败。再次重试将重新下载本次结果。");
            if (!keepOutsideMask) return blob;
            objectUrl = URL.createObjectURL(blob);
            resultUrl = objectUrl;
        }
        if (!keepOutsideMask) return resultUrl;
        try {
            return await compositeCanvasMaskEdit(references[0].dataUrl, resultUrl, mask.dataUrl, signal, options?.featherRadius, crop?.rect);
        } catch (error) {
            // Download succeeded. A failed composition needs a new result rather than another download.
            if (!signal.aborted) onResultAvailable?.(undefined);
            throw error;
        }
    } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
}
