import type { InteriorWorkingState } from "./interior-workflow-persistence";
import { interiorWorkingAssetIds } from "./interior-asset-references";
import { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from "docx";

export type InteriorDocumentWorkflowRef = { kind: "birdseye" } | { kind: "whole-home" } | { kind: "room"; roomId: string };
export type InteriorDocumentSection = { title: string; imageAssetId?: string; workflowRef?: InteriorDocumentWorkflowRef; details: string[] };

export type InteriorDesignDocument = {
    title: string;
    sections: InteriorDocumentSection[];
    updatedAt: string;
};

export function createInteriorDesignDocument(title: string, sections: InteriorDocumentSection[]): InteriorDesignDocument {
    return structuredClone({ title: title.trim(), sections, updatedAt: new Date().toISOString() });
}

export function attachInteriorDocumentWorkflowRefs(document: InteriorDesignDocument, state: InteriorWorkingState): InteriorDesignDocument {
    const refs = new Map<string, InteriorDocumentWorkflowRef>();
    for (const candidate of state.birdseyeCandidates || []) refs.set(candidate.assetId, { kind: "birdseye" });
    for (const candidate of state.wholeHomeCandidates || []) refs.set(candidate.assetId, { kind: "whole-home" });
    for (const room of state.rooms) for (const candidate of room.candidates || []) refs.set(candidate.assetId, { kind: "room", roomId: room.id });
    let changed = false;
    const sections = document.sections.map((section) => {
        if (section.workflowRef || !section.imageAssetId) return section;
        const workflowRef = refs.get(section.imageAssetId);
        if (!workflowRef) return section;
        changed = true;
        return { ...section, workflowRef };
    });
    return changed ? createInteriorDesignDocument(document.title, sections) : document;
}

export function updateInteriorDocumentSection(document: InteriorDesignDocument, index: number, patch: Partial<InteriorDocumentSection>): InteriorDesignDocument {
    return createInteriorDesignDocument(document.title, document.sections.map((section, currentIndex) => currentIndex === index ? { ...section, ...patch } : section));
}

export type InteriorSchemeSnapshot = {
    id: string;
    name: string;
    title: string;
    createdAt: string;
    complete: boolean;
    sections: InteriorDocumentSection[];
    assetIds: string[];
    workspace?: InteriorWorkingState;
};

export function createInteriorSnapshot(input: InteriorSchemeSnapshot): InteriorSchemeSnapshot {
    if (!input.name.trim()) throw new Error("请填写方案快照名称。");
    return structuredClone({ ...input, name: input.name.trim(), assetIds: [...new Set([...input.assetIds, ...input.sections.flatMap((section) => section.imageAssetId ? [section.imageAssetId] : []), ...(input.workspace ? interiorWorkingAssetIds(input.workspace) : [])])] });
}

export function forkInteriorSnapshot(snapshot: InteriorSchemeSnapshot, availableIds: Set<string>): InteriorWorkingState {
    if (!snapshot.workspace) throw new Error("这份历史记录仅保存设计文档，不包含可继续编辑的工作数据。");
    const workspace = structuredClone(snapshot.workspace);
    if (!workspace.floorPlanId || !availableIds.has(workspace.floorPlanId)) throw new Error("快照户型图已不可用，无法建立工作副本。");
    // Historical candidates may have missing inputs; adoption checks continue to mark them unavailable.
    return { ...workspace, workingCopyName: `${snapshot.name} · 工作副本`, sourceSnapshotId: snapshot.id };
}

function escapeHtml(value: string) { return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char] || char)); }

export async function downloadInteriorDocument(title: string, sections: InteriorDocumentSection[], imageUrls: Map<string, string>, signal: AbortSignal) {
    signal.throwIfAborted();
    const images = new Map(await Promise.all([...new Set(sections.flatMap((section) => section.imageAssetId ? [section.imageAssetId] : []))].map(async (id) => {
        const url = imageUrls.get(id);
        if (!url) throw new Error("设计文档图片已不可用，无法导出完整文档。");
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error("设计文档图片读取失败，请重试。");
        const blob = await response.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error("设计文档图片读取失败，请重试。"));
            reader.readAsDataURL(blob);
        });
        return [id, dataUrl] as const;
    })));
    signal.throwIfAborted();
    const body = sections.map((section) => `<section><h2>${escapeHtml(section.title)}</h2>${section.imageAssetId ? `<img src="${escapeHtml(images.get(section.imageAssetId)!)}" alt="${escapeHtml(section.title)}">` : ""}<ul>${section.details.map((detail) => `<li>${escapeHtml(detail)}</li>`).join("")}</ul></section>`).join("");
    const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{max-width:900px;margin:32px auto;padding:36px;color:#252723;font:15px/1.65 Arial,"Microsoft YaHei"}h1{border-bottom:2px solid #333;padding-bottom:18px}section{border-top:1px solid #ddd;padding:24px 0;break-inside:avoid}img{display:block;max-width:100%;max-height:720px;object-fit:contain}@media print{section{page-break-inside:avoid}img{max-height:245mm}}</style><h1>${escapeHtml(title)}</h1>${body}</html>`;
    const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = `${title.replace(/[\\/:*?"<>|]/g, "-")}.html`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type DocxImage = { data: Uint8Array; type: "png" | "jpg" | "gif" | "bmp"; width: number; height: number };

async function readImageElement(blob: Blob): Promise<HTMLImageElement> {
    const url = URL.createObjectURL(blob);
    try {
        return await new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error("设计文档图片读取失败，请重试。"));
            image.src = url;
        });
    } finally {
        URL.revokeObjectURL(url);
    }
}

async function readDocxImage(url: string, signal: AbortSignal): Promise<DocxImage> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("设计文档图片读取失败，请重试。");
    const blob = await response.blob();
    const supportedType = blob.type === "image/jpeg" ? "jpg" : blob.type === "image/gif" ? "gif" : blob.type === "image/bmp" ? "bmp" : blob.type === "image/png" ? "png" : undefined;
    let bitmap: ImageBitmap | undefined;
    if (typeof createImageBitmap === "function") {
        try { bitmap = await createImageBitmap(blob); } catch { bitmap = undefined; }
    }
    if (supportedType) {
        const data = new Uint8Array(await blob.arrayBuffer());
        const image = bitmap ? undefined : await readImageElement(blob);
        const width = bitmap?.width || image?.naturalWidth || image?.width || 1;
        const height = bitmap?.height || image?.naturalHeight || image?.height || 1;
        bitmap?.close();
        return { data, type: supportedType, width, height };
    }
    const image = bitmap ? undefined : await readImageElement(blob);
    if (!bitmap && !image) throw new Error("当前图片格式无法导出 Word，请改用 PNG 或 JPEG。");
    const canvas = document.createElement("canvas");
    canvas.width = bitmap?.width || image?.naturalWidth || image?.width || 1;
    canvas.height = bitmap?.height || image?.naturalHeight || image?.height || 1;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("设计文档图片转换失败，请重试。");
    if (bitmap) context.drawImage(bitmap, 0, 0);
    else context.drawImage(image!, 0, 0);
    bitmap?.close();
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("设计文档图片转换失败，请重试。");
    return { data: new Uint8Array(await png.arrayBuffer()), type: "png", width: canvas.width, height: canvas.height };
}

function downloadBlob(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = name; anchor.style.display = "none";
    document.body.append(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadInteriorDocumentDocx(title: string, sections: InteriorDocumentSection[], imageUrls: Map<string, string>, signal: AbortSignal) {
    signal.throwIfAborted();
    const name = `${title.replace(/[\\/:*?"<>|]/g, "-")}.docx`;
    const images = new Map(await Promise.all([...new Set(sections.flatMap((section) => section.imageAssetId ? [section.imageAssetId] : []))].map(async (id) => {
        const url = imageUrls.get(id);
        if (!url) throw new Error("设计文档图片已不可用，无法导出 Word。");
        return [id, await readDocxImage(url, signal)] as const;
    })));
    signal.throwIfAborted();
    const children = [new Paragraph({ text: title, heading: HeadingLevel.TITLE }), new Paragraph({ children: [new TextRun({ text: "方案设计文档", italics: true, color: "77716A" })] })];
    for (const section of sections) {
        children.push(new Paragraph({ text: section.title, heading: HeadingLevel.HEADING_1 }));
        if (section.imageAssetId) {
            const image = images.get(section.imageAssetId);
            if (image) {
                const scale = Math.min(560 / image.width, 720 / image.height, 1);
                const width = Math.max(1, Math.round(image.width * scale));
                const height = Math.max(1, Math.round(image.height * scale));
                children.push(new Paragraph({ children: [new ImageRun({ data: image.data, type: image.type, transformation: { width, height } })] }));
            }
        }
        for (const detail of section.details) children.push(new Paragraph({ text: detail, spacing: { after: 120 } }));
    }
    const blob = await Packer.toBlob(new Document({ sections: [{ children }] }));
    signal.throwIfAborted();
    downloadBlob(blob, name);
}
