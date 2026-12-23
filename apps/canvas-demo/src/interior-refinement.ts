import { getCanvasImageLineagePairs } from "@infinite-canvas/core/canvas/image-lineage";
import type { CanvasNodeData, CanvasConnection, CanvasNodeMetadata } from "@infinite-canvas/core/canvas/types/canvas";
import { currentCandidate, type InteriorCandidate, type InteriorCandidateInputKeys } from "./interior-candidates";

export function refinementAssetIds(sourceAssetId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const edges = getCanvasImageLineagePairs(nodes, connections).flatMap(({ source, result }) => {
        const sourceAssetId = source.metadata?.assetId;
        if (!sourceAssetId) return [];
        const results = [result.metadata?.status === "success" ? result.metadata.assetId : undefined, ...(result.metadata?.images || []).filter((image) => image.status === "success").map((image) => image.assetId)];
        return results.filter((id): id is string => Boolean(id)).map((id) => [sourceAssetId, id] as const);
    });
    const visited = new Set([sourceAssetId]);
    const queue = [sourceAssetId];
    for (let index = 0; index < queue.length; index++) {
        for (const [from, to] of edges) if (from === queue[index] && !visited.has(to)) { visited.add(to); queue.push(to); }
    }
    visited.delete(sourceAssetId);
    return visited;
}

export function createRefinementCandidate(source: InteriorCandidate, assetId: string, inputKey: InteriorCandidateInputKeys, existing: InteriorCandidate[], availableIds: Set<string>, refinement: NonNullable<InteriorCandidate["refinement"]>, model: string, { candidateInputKey = source.inputKey, editMetadata }: { candidateInputKey?: string; editMetadata?: CanvasNodeMetadata } = {}): InteriorCandidate {
    if (!currentCandidate([source], source.assetId, inputKey, availableIds)) throw new Error("来源方案已失效，请选择当前设计条件下的来源方案。");
    if (!availableIds.has(assetId) || assetId === source.assetId) throw new Error("请选择已保存的精修结果图片，不能选择来源图本身。");
    if (existing.some((candidate) => candidate.assetId === assetId)) throw new Error("这张图片已在当前候选中。");
    const edit = refinement.relation === "recorded" ? editMetadata?.imageEditInputs : undefined;
    const generationReferences = [edit?.source, edit?.reference, edit?.layoutReference].flatMap((reference) => reference?.assetId && availableIds.has(reference.assetId)
        ? [{ assetId: reference.assetId, label: reference.name }] : []);
    const prompt = [edit && editMetadata?.prompt ? editMetadata.prompt : source.prompt,
        edit?.options?.cropToSelection && edit?.keepOutsideMask ? "局部裁切重绘后原位合成。" : "",
        edit?.keepOutsideMask ? "保存时保留选区外原图。" : "", `精修说明：${refinement.note || "未填写"}`].filter(Boolean).join("\n");
    return {
        assetId, inputKey: candidateInputKey, prompt, model, refinement,
        ...(source.roomLayouts ? { roomLayouts: source.roomLayouts } : {}),
        sourceAssetIds: [...new Set([...source.sourceAssetIds, source.assetId, ...generationReferences.map((reference) => reference.assetId)])],
        ...(generationReferences.length ? { generationReferences } : {}),
        ...(source.designVariant ? { designVariant: source.designVariant } : {}),
        ...(source.camera ? { camera: source.camera } : {}),
        ...(source.cameraView ? { cameraView: source.cameraView } : {}),
        ...(source.cameraReferenceAssetId ? { cameraReferenceAssetId: source.cameraReferenceAssetId } : {}),
    };
}
