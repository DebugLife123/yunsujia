import type { InteriorWorkflowState, InteriorWorkingState } from "./interior-workflow-persistence";
import type { InteriorCandidate } from "./interior-candidates";

export function interiorWorkingAssetIds(state: InteriorWorkingState): string[] {
    const candidates = [...(state.birdseyeCandidates || []), ...(state.wholeHomeCandidates || []), ...state.rooms.flatMap((room) => room.candidates || [])];
    return [...new Set([
        state.floorPlanId, state.birdseyeAssetId, state.wholeHomeAssetId, state.cadReference?.assetId, ...(state.referenceAssetIds || []),
        ...(state.floorPlanLayouts || []).flatMap((layout) => [layout.floorPlanId, ...layout.entities.flatMap((entity) => entity.kind === "furniture" && entity.product ? [entity.product.assetId] : [])]),
        ...state.rooms.flatMap((room) => [room.resultAssetId, room.cameraReferenceAssetId, room.location?.floorPlanId, ...room.referenceAssetIds]),
        ...candidates.flatMap((candidate) => [candidate.assetId, ...candidate.sourceAssetIds, candidate.refinement?.sourceAssetId]),
    ].filter((id): id is string => Boolean(id)))];
}

export function interiorAssetUsage(state: InteriorWorkflowState | null, assetId: string): string | undefined {
    if (!state) return;
    const refers = (candidate: InteriorCandidate) => candidate.assetId === assetId || candidate.sourceAssetIds.includes(assetId) || candidate.refinement?.sourceAssetId === assetId;
    const usages = [
        ...(state.snapshots || []).filter((item) => item.assetIds.includes(assetId) || item.sections.some((section) => section.imageAssetId === assetId) || (item.workspace && interiorWorkingAssetIds(item.workspace).includes(assetId))).map((item) => `方案快照「${item.name}」`),
        ...(state.floorPlanId === assetId || state.cadReference?.assetId === assetId ? ["工作流户型图"] : []),
        ...((state.cadPlanWorkspaces ?? []).some((workspace) => workspace.floorPlanId === assetId
            || workspace.birdseyeAssetId === assetId || workspace.wholeHomeAssetId === assetId
            || workspace.rooms.some((room) => room.resultAssetId === assetId || room.cameraReferenceAssetId === assetId
                || room.referenceAssetIds.includes(assetId) || room.candidates?.some(refers))) ? ["CAD 户型版次的底图或房间素材"] : []),
        ...((state.floorPlanLayouts || []).some((layout) => layout.floorPlanId === assetId || layout.entities.some((entity) => entity.kind === "furniture" && entity.product?.assetId === assetId)) ? ["2D 平面布置"] : []),
        ...(state.referenceAssetIds?.includes(assetId) ? ["全屋设计参考素材"] : []),
        ...(state.pendingRefinement?.sourceAssetId === assetId ? ["待归入的精修来源"] : []),
        ...(state.birdseyeAssetId === assetId || state.birdseyeCandidates?.some(refers) ? ["全屋鸟瞰或候选来源"] : []),
        ...(state.wholeHomeAssetId === assetId || state.wholeHomeCandidates?.some(refers) ? ["全屋鸟瞰汇总或候选来源"] : []),
        ...(state.assistantMaterials || []).filter((item) => item.projectAssetId === assetId).map((item) => `助手材料「${item.name}」的导入图片`),
        ...state.rooms.filter((item) => item.resultAssetId === assetId || item.cameraReferenceAssetId === assetId || item.referenceAssetIds.includes(assetId) || item.candidates?.some(refers)).map((room) => `房间「${room.name}」的候选或参考素材`),
    ];
    if (usages.length) return usages.join("；");
}
