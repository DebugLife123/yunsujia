import type { InteriorRoomFurniturePlan } from "./interior-workflow-persistence";

// Preserve an item when the designer changed its placement, linked a catalog
// reference, or supplied a description that did not come from AI.
export function isRoomFurniturePlanLocked(item: Pick<InteriorRoomFurniturePlan,
    "edited" | "reference" | "designDescription" | "designDescriptionSource">) {
    return Boolean(item.edited || item.reference || item.designDescriptionSource === "manual"
        || item.designDescription?.trim() && item.designDescriptionSource !== "ai");
}
