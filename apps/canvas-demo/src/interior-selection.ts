import { getCanvasImageLineagePairs } from "@infinite-canvas/core/canvas/image-lineage";
import type { CanvasConnection, CanvasNodeData } from "@infinite-canvas/core/canvas/types/canvas";
import type { InteriorCandidate, InteriorRefinementTarget } from "./interior-candidates";
import type { InteriorWorkflowState } from "./interior-workflow-persistence";

export type InteriorSelectionOwner = { target: InteriorRefinementTarget; title: string; candidate: InteriorCandidate };
export type InteriorSelectionContext =
    | { kind: "floor-plan" }
    | { kind: "design"; owners: InteriorSelectionOwner[]; derived: boolean }
    | { kind: "reference"; roomIds: string[] }
    | { kind: "asset" };

export function resolveInteriorSelection(assetId: string, state: Pick<InteriorWorkflowState, "floorPlanId" | "birdseyeCandidates" | "wholeHomeCandidates" | "rooms">, nodes: CanvasNodeData[], connections: CanvasConnection[]): InteriorSelectionContext {
    if (assetId === state.floorPlanId) return { kind: "floor-plan" };
    const owners: InteriorSelectionOwner[] = [
        ...(state.birdseyeCandidates || []).map((candidate) => ({ target: { kind: "birdseye" } as const, title: "全屋鸟瞰", candidate })),
        ...(state.wholeHomeCandidates || []).map((candidate) => ({ target: { kind: "whole-home" } as const, title: "全屋鸟瞰汇总", candidate })),
        ...state.rooms.flatMap((room) => (room.candidates || []).map((candidate) => ({ target: { kind: "room", roomId: room.id } as const, title: room.name || "未命名房间", candidate }))),
    ];
    const direct = owners.filter((owner) => owner.candidate.assetId === assetId);
    if (direct.length) return { kind: "design", owners: direct, derived: false };

    // Walk backwards to the nearest recorded candidate, without assigning a shared source to an arbitrary room.
    const parents = new Map<string, Set<string>>();
    for (const { source, result } of getCanvasImageLineagePairs(nodes, connections)) {
        const sourceId = source.metadata?.assetId;
        if (!sourceId) continue;
        const resultIds = [result.metadata?.status === "success" ? result.metadata.assetId : undefined, ...(result.metadata?.images || []).filter((image) => image.status === "success").map((image) => image.assetId)];
        for (const id of resultIds) {
            if (!id) continue;
            if (!parents.has(id)) parents.set(id, new Set());
            parents.get(id)!.add(sourceId);
        }
    }
    const visited = new Set([assetId]);
    let frontier = [assetId];
    while (frontier.length) {
        const next = new Set<string>();
        for (const id of frontier) for (const parent of parents.get(id) || []) if (!visited.has(parent)) { visited.add(parent); next.add(parent); }
        const matches = owners.filter((owner) => next.has(owner.candidate.assetId));
        if (matches.length) return { kind: "design", owners: matches, derived: true };
        frontier = [...next];
    }
    const roomIds = state.rooms.filter((room) => room.referenceAssetIds.includes(assetId)).map((room) => room.id);
    return roomIds.length ? { kind: "reference", roomIds } : { kind: "asset" };
}
