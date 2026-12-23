import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { callAiChat, missingAiKeyMessage, parseAiJsonObject, type AiGatewayConfig } from "./ai-gateway";
import type { InteriorDesignDocument } from "../src/interior-document";
type DocumentRequest = {
    projectTitle: string;
    style: string;
    floorPlanName?: string;
    rooms: Array<{ name: string; type: string; brief: string; referenceNames: string[]; referenceTags: string[] }>;
    assetTags: Record<string, string[]>;
    visualReferences?: Array<{ sourceId: string; assetId: string; sectionTitle: string; name: string; role: string; mimeType: string; dataUrl: string }>;
    currentDocument: InteriorDesignDocument;
};

function sendJson(res: ServerResponse, status: number, body: unknown) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage) {
    const decoder = new TextDecoder();
    let body = "";
    for await (const chunk of req) body += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    body += decoder.decode();
    return JSON.parse(body) as DocumentRequest;
}

function responseText(payload: any) {
    const content = payload?.choices?.[0]?.message?.content;
    return Array.isArray(content) ? content.map((item: { text?: string }) => item.text || "").join("") : typeof content === "string" ? content : "";
}

function normalizeDocument(raw: string, request: DocumentRequest) {
    const parsed = parseAiJsonObject(raw);
    if (typeof parsed.title !== "string" || !Array.isArray(parsed.sections)) throw new Error("AI 返回的文档结构不完整。");
    const sources = new Map(request.currentDocument.sections.map((section, index) => [`section-${index}`, section]));
    const updates = new Map<string, { title: string; details: string[] }>();
    for (const item of parsed.sections) {
        const section = item as { sourceId?: unknown; title?: unknown; details?: unknown } | null;
        const details = section && Array.isArray(section.details) ? section.details.filter((line): line is string => typeof line === "string") : [];
        if (!section || typeof section.sourceId !== "string" || !sources.has(section.sourceId) || updates.has(section.sourceId)
            || typeof section.title !== "string" || !section.title.trim() || !Array.isArray(section.details) || details.length !== section.details.length) {
            throw new Error("AI 返回的章节来源无效或重复，当前文档未替换，请重试。");
        }
        updates.set(section.sourceId, { title: section.title.trim(), details });
    }
    if (!updates.size || updates.size !== sources.size) throw new Error("AI 返回的章节不完整，当前文档未替换，请重试。");
    const sections = [...sources].map(([sourceId, source]) => ({ ...source, ...updates.get(sourceId)! }));
    return { title: parsed.title, sections, updatedAt: new Date().toISOString() };
}

export function createDocumentAiGateway(config: AiGatewayConfig): Plugin {
    const install = (server: { middlewares: { use: (path: string, handler: (...args: any[]) => void) => void } }) => {
        server.middlewares.use("/api/ai/design-document", async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            if (req.method !== "POST") return next();
            if (!config.apiKey) return sendJson(res, 503, { error: missingAiKeyMessage(config) });
            try {
                const input = await readBody(req);
                const visualReferences = (input.visualReferences || []).filter((item) => input.currentDocument.sections.some((section, index) => `section-${index}` === item.sourceId && section.imageAssetId === item.assetId) && typeof item.dataUrl === "string" && item.dataUrl.startsWith("data:image/"));
                const prompt = [
                    "你是室内设计师的文档助手。根据用户已确认的项目资料和实际发送的视觉参考，润色并补齐设计文档初稿。不得虚构户型尺寸、未确认结构、未提供的图片内容或已经完成的设计决策。",
                    "保留输入章节数量，每个章节必须原样返回 sourceId，不能遗漏、重复或创建来源 ID；标题可以润色。每个章节输出简洁、可编辑的中文段落，details 每项为一段正文。素材名称仅用于说明引用关系；视觉判断只能来自本次实际发送的图片，并优先依据绑定到该章节 sourceId 的图片。房间要求和风格是设计意图，不是已验证事实。",
                    "素材标签是设计师确认的素材归属，可用于判断户型、房间、家具或材质等用途；标签不代表图片中未经描述的具体视觉细节。",
                    "仅返回 JSON：{\"title\":string,\"sections\":[{\"sourceId\":string,\"title\":string,\"details\":[string]}]}，不要 Markdown。",
                    JSON.stringify({ ...input, visualReferences: visualReferences.map(({ dataUrl: _dataUrl, ...item }) => item), currentDocument: { ...input.currentDocument, sections: input.currentDocument.sections.map((section, index) => ({ ...section, sourceId: `section-${index}` })) } }),
                ].join("\n\n");
                const payload = await callAiChat(config, { model: config.model, temperature: 0.4, messages: [{ role: "user", content: [{ type: "text", text: prompt }, ...visualReferences.map((item) => ({ type: "image_url", image_url: { url: item.dataUrl, detail: "high" } }))] }] });
                sendJson(res, 200, normalizeDocument(responseText(payload), input));
            } catch (error) {
                sendJson(res, 502, { error: error instanceof Error ? error.message : "AI 文档生成失败，请稍后重试。" });
            }
        });
    };
    return { name: "canvas-document-ai-gateway", configureServer: install, configurePreviewServer: install };
}
