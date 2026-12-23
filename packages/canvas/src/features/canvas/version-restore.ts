import type { CanvasProjectDocument, CanvasVersionDocument } from "./contracts";
import type { CanvasMediaAdapter } from "./media";
import { restoreCanvasMedia } from "./media";
import type { CanvasProjectHost } from "./project-host";

export async function restoreCanvasVersionDocument(
    projectId: string,
    currentDocument: CanvasProjectDocument,
    version: CanvasVersionDocument,
    media: CanvasMediaAdapter,
    saveDocument: CanvasProjectHost["saveDocument"],
    signal: AbortSignal,
): Promise<CanvasProjectDocument> {
    if (currentDocument.projectId !== projectId) throw new Error("当前画布不属于请求项目");
    if (version.projectId !== projectId) throw new Error("版本不属于当前项目");
    const { nodes } = await restoreCanvasMedia(media, projectId, { nodes: version.nodes, chatSessions: [] }, signal);
    const document: CanvasProjectDocument = {
        ...currentDocument,
        nodes,
        connections: structuredClone(version.connections),
        backgroundMode: version.backgroundMode,
        showImageInfo: version.showImageInfo,
        viewport: { ...version.viewport },
        currentVersionId: version.versionId,
    };
    signal.throwIfAborted();
    await saveDocument(projectId, document);
    signal.throwIfAborted();
    return document;
}
