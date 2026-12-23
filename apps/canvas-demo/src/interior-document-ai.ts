import { canvasFetch } from "./hosted";
import type { InteriorDesignDocument } from "./interior-document";

type Context = {
    projectTitle: string;
    style: string;
    floorPlanName?: string;
    rooms: Array<{ name: string; type: string; brief: string; referenceNames: string[]; referenceTags: string[] }>;
    assetTags: Record<string, string[]>;
    visualReferences: Array<{ sourceId: string; assetId: string; sectionTitle: string; name: string; role: string; mimeType: string; dataUrl: string }>;
    currentDocument: InteriorDesignDocument;
};

export async function generateInteriorDocument(context: Context, signal: AbortSignal): Promise<InteriorDesignDocument> {
    const response = await canvasFetch("/api/ai/design-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(context),
        signal,
    });
    const result = await response.json() as InteriorDesignDocument | { error?: string };
    if (!response.ok) throw new Error("error" in result && result.error ? result.error : "AI 文档生成失败，请重试。");
    if (!("sections" in result) || !Array.isArray(result.sections) || typeof result.title !== "string") throw new Error("AI 返回的文档格式无效，请重试。");
    return result;
}
