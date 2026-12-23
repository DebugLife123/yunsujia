import type { CanvasNodeData } from "../../types/canvas";
import type { ReferenceImage } from "../../types/image";

export function createCanvasImageReference(node: CanvasNodeData, name = `${node.title || node.id}.png`): ReferenceImage | null {
    const dataUrl = node.metadata?.content;
    if (!dataUrl) return null;
    return {
        id: node.id,
        assetId: node.metadata?.assetId,
        name,
        type: node.metadata?.mimeType || "image/png",
        dataUrl,
        storageKey: node.metadata?.storageKey,
    };
}

// Resolve through the project media adapter, never through a global asset store.
export async function readCanvasNodeImage(media: Pick<import('./media').CanvasMediaAdapter, 'readImage'>, projectId: string, node: CanvasNodeData, signal: AbortSignal) {
    const reference = createCanvasImageReference(node);
    if (!reference) throw new Error('原图不存在，无法完善遮罩。');
    return media.readImage(projectId, reference, signal);
}
