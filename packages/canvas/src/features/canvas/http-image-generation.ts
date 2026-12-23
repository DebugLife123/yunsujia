import type { CanvasImageGeneration, CanvasImageRequest } from "./image-generation";

export type CanvasHttpImageGenerationOptions = {
    fetch?: typeof globalThis.fetch;
    generateUrl?: string;
    editUrl?: string;
    headers?: Record<string, string> | (() => Record<string, string>);
    buildBody?: (request: CanvasImageRequest) => Record<string, unknown>;
    pollJob?: (jobId: string, request: CanvasImageRequest, signal: AbortSignal) => Promise<string>;
};

type CanvasImageResponse = { dataUrl?: string; imageUrl?: string; retryPath?: string; jobId?: string; error?: string; detail?: string };

export function createCanvasHttpImageGeneration(options: CanvasHttpImageGenerationOptions = {}): CanvasImageGeneration {
    const requestFetch = options.fetch || globalThis.fetch;
    const generateUrl = options.generateUrl || "/api/ai/generate";
    const editUrl = options.editUrl || "/api/ai/edit-room-image";
    return {
        async execute(request, signal) {
            signal.throwIfAborted();
            const body = JSON.stringify(options.buildBody ? options.buildBody(request) : defaultBody(request));
            const endpoint = request.operation === "edit" ? editUrl : generateUrl;
            let response: Response;
            let responseText: string;
            try {
                response = await requestFetch(endpoint, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", ...(typeof options.headers === "function" ? options.headers() : options.headers) },
                    body,
                    signal,
                });
            } catch (error) {
                if (signal.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
                if (error instanceof TypeError) throw new Error("无法连接生图网关，请检查网络连接或稍后重试。", { cause: error });
                throw error;
            }
            try {
                responseText = await response.text();
            } catch (error) {
                signal.throwIfAborted();
                throw new Error(`已收到网关 HTTP ${response.status} 响应，但未能读完响应内容。`, { cause: error });
            }
            signal.throwIfAborted();
            let payload: CanvasImageResponse = {};
            try {
                const parsed: unknown = JSON.parse(responseText);
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid image gateway response");
                payload = parsed as CanvasImageResponse;
            } catch {
                if (!response.ok) throw new Error(`生图网关返回 HTTP ${response.status}，且响应无法读取；请检查网关服务后重试。`);
                throw new Error("生图网关响应格式异常，请检查服务日志后重试。");
            }
            const errorMessage = typeof payload.error === "string" ? payload.error : typeof payload.detail === "string" ? payload.detail : undefined;
            if (!response.ok) throw new Error(errorMessage || `生图网关请求失败（HTTP ${response.status}），请检查服务状态后重试。`);
            const immediateResult = payload.dataUrl || payload.imageUrl;
            if (immediateResult) {
                const retryPath = payload.retryPath;
                if (typeof retryPath === "string" && /^\/api\/ai\/image-results\/[a-f\d]{32}$/.test(retryPath)) {
                    const service = /^https?:\/\//i.test(endpoint) ? new URL(endpoint).origin : "";
                    return { dataUrl: immediateResult, retryUrl: service + retryPath };
                }
                return { dataUrl: immediateResult };
            }
            if (payload.jobId && options.pollJob) return { dataUrl: await options.pollJob(payload.jobId, request, signal) };
            throw new Error(payload.jobId ? "图像任务已创建，但宿主未配置任务查询器" : errorMessage || "图像服务未返回结果");
        },
    };
}

function defaultBody(request: CanvasImageRequest) {
    const references = request.references;
    const additionalReferences = references.slice(1).map(({ name, dataUrl }) => ({ name, dataUrl }));
    const referenceGuidance = {
        ...(request.settings.complexity ? { complexity: request.settings.complexity } : {}),
        ...(request.referenceDescriptionsIncluded ? { referenceDescriptionsIncluded: true } : {}),
        ...(request.requestId ? { requestId: request.requestId } : {}),
        ...(request.mask && request.keepOutsideMask ? { keepOutsideMask: true } : {}),
    };
    return request.operation === "edit"
        ? { image: references[0]?.dataUrl, mask: request.mask?.dataUrl, references: additionalReferences, instruction: request.prompt, intent: request.editIntent || "edit", roomName: "画布空间", style: "modern", ...referenceGuidance }
        : { mode: "photo", style: "modern", prompt: request.prompt, photo: references[0]?.dataUrl, references: additionalReferences, ...referenceGuidance };
}
