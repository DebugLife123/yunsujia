import type { ReferenceImage } from "../../types/image";

export type CanvasImageComplexity = "low" | "medium" | "high";
export type CanvasImageSettings = { model: string; quality: string; size: string; background: string; complexity?: CanvasImageComplexity };
export type CanvasImageInput = Pick<ReferenceImage, "id" | "name" | "type" | "dataUrl">;
export type CanvasImageRequest = {
    projectId: string;
    requestId?: string;
    operation: "generate" | "edit";
    editIntent?: "edit" | "fill";
    /** The prompt already describes the order and roles of the input images. */
    referenceDescriptionsIncluded?: boolean;
    prompt: string;
    settings: CanvasImageSettings;
    references: CanvasImageInput[];
    mask?: CanvasImageInput;
    keepOutsideMask?: boolean;
};
export type CanvasImageGeneration = {
    execute(request: CanvasImageRequest, signal: AbortSignal): Promise<{ dataUrl: string; retryUrl?: string }>;
};

export type CanvasPluginImageRequest = Omit<CanvasImageRequest, "settings"> & {
    settings: CanvasImageSettings & { count: number };
};
export type CanvasPluginImageGeneration = {
    execute(request: CanvasPluginImageRequest, signal: AbortSignal): Promise<{ dataUrls: string[] }>;
};

// This synchronous-result port is not the queued task API and returns no asset/task identity.
export async function generateCanvasImage(adapter: CanvasImageGeneration | undefined, request: CanvasImageRequest, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!adapter) throw new Error("当前项目尚未配置图片生成服务，请先完成服务配置");
    const { model, quality, size, background } = request.settings;
    const complexity = request.settings.complexity === "low" || request.settings.complexity === "medium" || request.settings.complexity === "high"
        ? request.settings.complexity : undefined;
    const result = await adapter.execute({
        projectId: request.projectId, operation: request.operation, ...(request.editIntent ? { editIntent: request.editIntent } : {}), prompt: request.prompt,
        ...(request.requestId ? { requestId: request.requestId } : {}),
        ...(request.referenceDescriptionsIncluded ? { referenceDescriptionsIncluded: true } : {}),
        settings: { model, quality, size, background, ...(complexity ? { complexity } : {}) },
        references: request.references.map(({ id, name, type, dataUrl }) => ({ id, name, type, dataUrl })),
        ...(request.mask ? { mask: { id: request.mask.id, name: request.mask.name, type: request.mask.type, dataUrl: request.mask.dataUrl } } : {}),
        ...(request.mask && request.keepOutsideMask ? { keepOutsideMask: true } : {}),
    }, signal);
    signal.throwIfAborted();
    if (!result?.dataUrl) throw new Error("图片生成未返回可读取的结果");
    return result;
}
