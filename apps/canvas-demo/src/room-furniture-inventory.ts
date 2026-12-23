import type { FurnitureAnchor, InteriorRoomFurniturePlan as Item, InteriorWorkflowRoom as Room } from "./interior-workflow-persistence";
import { roomOutlineOverlap } from "./plan-polygon-overlap";
import { isRoomFurniturePlanLocked } from "./room-fixture-edit-lock";

export function furnitureAnchor(item: Item): FurnitureAnchor {
    return item.recognizedAs ?? { category: item.category, relativePosition: item.relativePosition, footprint: item.symbol?.footprint };
}

// Descriptions saved before source tracking were entered by the designer.
function hasManualAppearance(item: Item) {
    return Boolean(item.designDescription?.trim() && item.designDescriptionSource !== "ai");
}

export function withoutAiAppearance(item: Item): Item {
    if (item.designDescriptionSource !== "ai") return item;
    return { ...item, designDescription: undefined, designDescriptionSource: undefined };
}

export function positionPercent(position: string) {
    const match = /左起\s*(\d+)%[、，, ]*上起\s*(\d+)%/.exec(position);
    return match && { x: Number(match[1]), y: Number(match[2]) };
}

function matchScore(anchor: FurnitureAnchor, item: Item, allowShift = false) {
    const sameCategory = anchor.category === item.category;
    if (anchor.footprint && item.symbol) {
        const overlap = roomOutlineOverlap(anchor.footprint, item.symbol.footprint);
        if (overlap >= (sameCategory ? 0.35 : 0.78)) return overlap + (sameCategory ? 1 : 0);
        // When a single protected item is the only detection of its category,
        // its product or appearance can follow that item through a changed
        // recognition footprint. Multiple same-category detections stay
        // spatially matched so newly added items keep their own identity.
        return allowShift && sameCategory && overlap >= 0.1 ? overlap : 0;
    }
    if (!sameCategory) return 0;
    if (anchor.relativePosition.trim() && anchor.relativePosition === item.relativePosition) return 1;
    const a = positionPercent(anchor.relativePosition), b = positionPercent(item.relativePosition);
    if (!a || !b) return 0;
    const distance = Math.hypot(a.x - b.x, a.y - b.y);
    return distance <= 10 ? 0.9 - distance / 100 : 0;
}

export function reconcileFurnitureInventory(room: Room, detected: Item[], preserveList = false) {
    const previous = room.furniturePlan ?? [];
    const keepList = preserveList || (room.furniturePlanSource === "manual" && !room.furnitureOmissions);
    const anchors = [...previous.map(furnitureAnchor), ...(room.furnitureOmissions ?? [])];
    const matches = detected.flatMap((item, index) => anchors.flatMap((anchor, prior) => {
        const original = previous[prior];
        const allowShift = !keepList && original && isRoomFurniturePlanLocked(original) && anchor.category === item.category
            && anchors.filter((entry) => entry.category === item.category).length === 1
            && detected.filter((entry) => entry.category === item.category).length === 1;
        let score = matchScore(anchor, item, allowShift);
        if (original?.edited && original.symbol && original.category === item.category) {
            const current = matchScore({ category: original.category, relativePosition: original.relativePosition,
                footprint: original.symbol.footprint }, item);
            if (current) score = Math.max(score, current + 3);
        }
        // A rescan may recognize the corrected category at the hand-edited
        // position. Keep the saved item as the main anchor when both positions
        // appear in the latest scan.
        if (!score && original?.edited && original.recognizedAs && original.category === item.category) {
            score = matchScore({ ...original, footprint: original.symbol?.footprint }, item);
        }
        return score > 0 ? [{ index, prior, score }] : [];
    })).sort((a, b) => b.score - a.score);
    const claimed = new Set<number>();
    const byDetection = new Map<number, number>();
    const chosenScore = new Map<number, number>();
    for (const { index, prior, score } of matches) {
        if (claimed.has(prior) || byDetection.has(index)) continue;
        claimed.add(prior);
        byDetection.set(index, prior);
        chosenScore.set(index, score);
    }
    const assignedByPrior = new Map([...byDetection].map(([index, prior]) => [prior, index]));
    const ignoredAlternates = new Set<number>();
    for (const { index, prior, score } of matches) {
        // A detection already assigned to another inventory row is a distinct
        // observed item, even when its footprint also overlaps a locked item.
        if (byDetection.has(index)) continue;
        const chosen = assignedByPrior.get(prior);
        if (previous[prior] && chosen !== undefined && chosen !== index && isRoomFurniturePlanLocked(previous[prior])
            && score < (chosenScore.get(chosen) ?? 0)) ignoredAlternates.add(index);
    }
    const keepOriginal = (original: Item, observed: Item | undefined): Item => {
        const item = withoutAiAppearance(original);
        if (!observed || observed.category !== item.category) return item;
        const moved = item.recognizedAs && item.recognizedAs.relativePosition !== item.relativePosition;
        const withShape = !moved && !item.symbol && observed.symbol ? { ...item, symbol: observed.symbol } : item;
        if (item.reference || item.designDescriptionSource === "manual" || hasManualAppearance(item) || observed.designDescriptionSource !== "ai") return withShape;
        return { ...withShape, designDescription: observed.designDescription, designDescriptionSource: "ai" };
    };
    if (keepList) {
        const byOriginal = new Map([...byDetection].map(([index, prior]) => [prior, detected[index]]));
        return previous.map((item, index) => keepOriginal(item, byOriginal.get(index)));
    }
    const result = detected.flatMap((item, index) => {
        if (ignoredAlternates.has(index)) return [];
        const prior = byDetection.get(index);
        if (prior === undefined) return [item];
        const original = previous[prior];
        if (!original) return [];
        if (isRoomFurniturePlanLocked(original)) return [keepOriginal(original, item)];
        return [original.reference === null && original.category === item.category ? { ...item, reference: null } : item];
    });
    const retained = previous.filter((item, index) => isRoomFurniturePlanLocked(item) && !claimed.has(index));
    return [...result, ...retained.map(withoutAiAppearance)];
}

export function furnitureSummary(items: Item[]) {
    const counts = new Map<string, number | null>();
    for (const { category, count } of items) {
        const previous = counts.get(category);
        counts.set(category, count === null || previous === null ? null : (previous ?? 0) + count);
    }
    return Array.from(counts, ([name, count]) => count === null ? name : `${name} × ${count}`).join("、");
}

export function editedInventoryText(room: Room) {
    if (room.furniturePlanSource !== "manual") return "";
    if (!room.furniturePlan?.length) return "设计师已清空本房间的家具保留清单。";
    return "按设计师修订后的家具清单安排品类、数量与位置。原图中已移出清单的同批家具不再补回。";
}
