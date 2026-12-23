import { canvasFetch } from "./hosted";
import type { CanvasAgentOp } from "@infinite-canvas/core";
import type { InteriorRoomFurniturePlan } from "./interior-workflow-persistence";
import type { RoomCamera } from "./room-location";

export type InteriorAssistantClarification = { question: string; options: Array<{ label: string; description?: string; recommended?: boolean }> };
export type InteriorAssistantRoomVariant = { name: string; style: string; prompt: string; catalogIds: string[] };
export type InteriorAssistantMessage = { role: "user" | "assistant"; content: string; analysis?: InteriorAssistantAnalysis; promptFloorPlanId?: string; clarification?: InteriorAssistantClarification; attachments?: InteriorAssistantAttachment[]; visualContext?: Array<{ assetId: string; name: string; role?: string; tags: string[] }>; toolCalls?: InteriorAssistantToolCall[] };
export type InteriorAssistantAnalysis = { summary?: string; prompt?: string; promptRoomId?: string; findings: Array<{ category: string; title: string; detail: string; roomName?: string; assetName?: string; priority?: "info" | "warning" | "risk" }>; nextSteps: string[] };
export type InteriorAssistantAttachment = { id: string; name: string; kind: "image" | "document"; mimeType: string; size: number; dataUrl?: string; pages?: string[]; pageCount?: number; text?: string; status?: "ready" | "unsupported" | "too-large" | "empty"; projectAssetId?: string };
export type InteriorAssistantImage = { assetId: string; name: string; role?: string; tags: string[]; dataUrl: string };
export type InteriorAssistantWorkflowOp =
    | { type: "detect_rooms" }
    | { type: "search_furniture"; roomId: string; roomName: string; query: string; group?: string; preferences?: string[]; maxWidthM?: number; maxDepthM?: number }
    | { type: "add_furniture_to_room"; roomId: string; roomName: string; catalogId: string }
    | { type: "select_room"; roomId: string; roomName: string }
    | { type: "update_room"; roomId: string; roomName: string; patch: { name?: string; type?: string; brief?: string } }
    | { type: "attach_asset_to_room"; roomId: string; roomName: string; assetId: string; assetName: string }
    | { type: "import_attachment_to_room"; roomId: string; roomName: string; attachmentId: string; attachmentName: string }
    | { type: "archive_selected_result_to_room"; roomId: string; roomName: string }
    | { type: "open_local_repaint"; assetId: string; prompt: string; targetRoomId?: string }
    | { type: "generate_room"; roomId: string; roomName: string; prompt?: string }
    | { type: "generate_room_variants"; roomId: string; roomName: string; variants: InteriorAssistantRoomVariant[] }
    | { type: "adopt_room_candidate"; roomId: string; roomName: string; assetId: string }
    | { type: "generate_concept"; count?: number }
    | { type: "generate_whole_home"; count?: number };
export type InteriorAssistantRoomGeneration = Extract<InteriorAssistantWorkflowOp, { type: "generate_room" }>;
export type InteriorAssistantToolResult = { operation: string; status: "applied" | "failed"; toolCallId?: string; stepIndex?: number; result?: Record<string, unknown>; error?: string };
export type InteriorAssistantToolStep = InteriorAssistantToolResult;
export type InteriorAssistantToolCall = { id: string; name: "canvas_ops" | "document_patch" | "interior_ops"; title: string; ops?: CanvasAgentOp[]; workflowOps?: InteriorAssistantWorkflowOp[]; patch?: { title?: string; replaceSections?: boolean; sections?: Array<{ sourceTitle?: string; title: string; details?: string[]; imageAssetId?: string }> }; status?: "running" | "applied" | "partial" | "failed" | "interrupted"; steps?: InteriorAssistantToolStep[]; error?: string };
export type InteriorAssistantResponse = { text: string; analysis?: InteriorAssistantAnalysis; clarification?: InteriorAssistantClarification; toolCalls: InteriorAssistantToolCall[]; visualContext?: Array<{ assetId: string; name: string; role?: string; tags: string[] }> };
export type InteriorAssistantFurniture = { name: string; category: string; variant: string; dimensions: string; styleTags?: string[]; materialTags?: string[]; colorTags?: string[]; roomTags?: string[]; functionTags?: string[]; visualDescription?: string; assetId: string };
export type InteriorAssistantRequest = {
    projectTitle: string;
    style: string;
    workflowStage: string;
    currentRoom?: { id: string; name: string; type: string; brief: string; status: string; locationStatus: string; location?: { origin: string; points: Array<{ x: number; y: number }> }; furniturePlan?: InteriorRoomFurniturePlan[]; furniturePlanSource?: "ai" | "manual"; camera?: RoomCamera; references: Array<{ name: string; tags: string[] }>; furniture: InteriorAssistantFurniture[]; candidates: Array<{ assetId: string; name: string }>; adoptedImageName?: string };
    floorPlanAnnotations: Array<{ roomId: string; roomName: string; origin: string; points: Array<{ x: number; y: number }> }>;
    generationSettings: { model: string; quality: string; size: string; count: number; background: string };
    floorPlanName?: string;
    roomLayout?: { space?: string; source?: string; selectedReferences: string[]; preparedReferences?: string[]; currentPrompt?: string };
    wholeHomeLayout?: { located: number; analyzed: number; unlocatedNames: string[] };
    cad?: { fileName: string; layer?: string; skippedEntities: number; outlines: Array<{ layer: string; closed: boolean; area: number }> };
    birdseye: { status: string; candidateNames: string[]; adoptedImageName?: string };
    wholeHome: { status: string; candidateNames: string[]; adoptedImageName?: string };
    rooms: Array<{ id: string; name: string; type: string; brief: string; furniturePlan?: InteriorRoomFurniturePlan[]; furniturePlanSource?: "ai" | "manual"; referenceNames: string[]; referenceTags: string[]; furniture: InteriorAssistantFurniture[]; status: string; candidateCount: number; candidates: Array<{ assetId: string; name: string }>; adoptedImageName?: string }>;
    assets: Array<{ assetId: string; name: string; kind: string; tags: string[]; role?: string }>;
    selectedAsset?: { assetId: string; name: string; role?: string; tags: string[] };
    canvas: { title: string; nodeCount: number; connectionCount: number; selectedNodeIds: string[]; selectedNodeTitles: string[]; selectedNodes: Array<{ id: string; type: string; title: string; prompt?: string; assetIds: string[] }>; connections: Array<{ fromNodeId: string; toNodeId: string }>; viewport: { x: number; y: number; k: number } };
    document: { title: string; sections: Array<{ title: string; details: string[]; imageAssetId?: string }> };
    question: string;
    history: InteriorAssistantMessage[];
    images: InteriorAssistantImage[];
    attachments: InteriorAssistantAttachment[];
    toolResults?: InteriorAssistantToolResult[];
};

export async function generateInteriorDesignAdvice(request: InteriorAssistantRequest, signal: AbortSignal): Promise<InteriorAssistantResponse> {
    const response = await canvasFetch("/api/ai/design-assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request), signal });
    const result = await response.json() as Partial<InteriorAssistantResponse> & { error?: string };
    if (!response.ok) throw new Error(result.error || "方案设计助手请求失败，请重试。");
    if (typeof result.text !== "string" || !result.text.trim()) throw new Error("AI 没有返回有效建议，请重试。");
    const analysis = result.analysis && typeof result.analysis === "object" && Array.isArray(result.analysis.findings) && Array.isArray(result.analysis.nextSteps)
        ? { ...result.analysis, findings: result.analysis.findings.filter((finding) => typeof finding?.title === "string" && typeof finding.detail === "string"), nextSteps: result.analysis.nextSteps.filter((step) => typeof step === "string") }
        : undefined;
    return { text: result.text, ...(analysis ? { analysis } : {}), ...(result.clarification ? { clarification: result.clarification } : {}), toolCalls: Array.isArray(result.toolCalls) ? result.toolCalls : [], visualContext: request.images.map(({ assetId, name, role, tags }) => ({ assetId, name, role, tags })) };
}

const MAX_ATTACHMENT_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_CHARS = 80_000;
const MAX_PDF_VISION_PAGES = 5;
const MAX_PDF_PAGE_EDGE = 1600;
const imageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const imageExtensions = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const textTypes = new Set(["text/plain", "text/markdown", "text/csv", "application/json"]);
const supportedDocuments = new Set(["pdf", "docx", "txt", "md", "csv", "json"]);

function dataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("附件读取失败。"));
        reader.onerror = () => reject(new Error("附件读取失败。"));
        reader.readAsDataURL(blob);
    });
}

export async function prepareInteriorAssistantAttachment(file: File): Promise<InteriorAssistantAttachment> {
    const id = `${file.name}:${file.size}:${file.lastModified}`;
    const extension = file.name.split(".").pop()?.toLowerCase();
    const mimeType = file.type || (extension === "md" ? "text/markdown" : extension === "txt" ? "text/plain" : "application/octet-stream");
    if (file.size > MAX_ATTACHMENT_BYTES) return { id, name: file.name, kind: imageTypes.has(mimeType) ? "image" : "document", mimeType, size: file.size, status: "too-large" };
    if (imageTypes.has(mimeType) || imageExtensions.has(extension || "")) return { id, name: file.name, kind: "image", mimeType: imageTypes.has(mimeType) ? mimeType : `image/${extension === "jpg" ? "jpeg" : extension}`, size: file.size, dataUrl: await dataUrl(file), status: "ready" };
    if (textTypes.has(mimeType) || ["txt", "md", "csv", "json"].includes(extension || "")) return { id, name: file.name, kind: "document", mimeType: mimeType === "application/octet-stream" ? "text/plain" : mimeType, size: file.size, text: (await file.text()).slice(0, MAX_TEXT_CHARS), status: "ready" };
    if (extension === "docx") {
        const mammoth = await import("mammoth");
        const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        const text = result.value.slice(0, MAX_TEXT_CHARS);
        return { id, name: file.name, kind: "document", mimeType, size: file.size, text, status: text.trim() ? "ready" : "empty" };
    }
    if (extension === "pdf") {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const worker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url");
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
        const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, index) => {
            const page = await pdf.getPage(index + 1);
            const content = await page.getTextContent();
            return content.items.flatMap((item) => "str" in item && item.str ? [item.str] : []).join(" ");
        }));
        const text = pages.join("\n\n").slice(0, MAX_TEXT_CHARS);
        if (text.trim()) return { id, name: file.name, kind: "document", mimeType, size: file.size, text, status: "ready" };
        const renderedPages = await Promise.all(Array.from({ length: Math.min(pdf.numPages, MAX_PDF_VISION_PAGES) }, async (_, index) => {
            const page = await pdf.getPage(index + 1);
            const baseViewport = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(1, MAX_PDF_PAGE_EDGE / Math.max(baseViewport.width, baseViewport.height)) });
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext("2d");
            if (!context) throw new Error("无法渲染扫描版 PDF 页面。");
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: context, viewport }).promise;
            const image = canvas.toDataURL("image/jpeg", 0.8);
            canvas.width = 0;
            canvas.height = 0;
            return image;
        }));
        return { id, name: file.name, kind: "document", mimeType, size: file.size, pages: renderedPages, pageCount: pdf.numPages, status: renderedPages.length ? "ready" : "empty" };
    }
    return { id, name: file.name, kind: "document", mimeType, size: file.size, status: "unsupported" };
}

export function isSupportedInteriorAssistantFile(file: File) {
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    return imageTypes.has(file.type) || imageExtensions.has(extension) || supportedDocuments.has(extension);
}
