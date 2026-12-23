import { expect, test } from "vitest";
import { remapInteriorCandidateInputKey } from "../../../apps/canvas-demo/src/project-backup";

const replacements = new Map([["floor", "new-floor"], ["bird", "new-bird"], ["camera", "new-camera"]]);
const remapAssetId = (id: unknown) => typeof id === "string" ? replacements.get(id) ?? id : id;
const remap = (value: any): any => Array.isArray(value) ? value.map(remap)
    : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, entry]) =>
        [key, ["assetId", "cameraReferenceAssetId", "floorPlanId", "birdseyeAssetId", "resultAssetId"].includes(key) ? remapAssetId(entry) : remap(entry)]))
        : value;

test("backup import remaps floor-plan and cross-camera references in birdseye-only keys", () => {
    const key = JSON.stringify(["birdseye-only", "floor", "bird", "room", "客厅", "客厅", { floorPlanId: "floor" },
        undefined, { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } }, "木色", undefined, "camera"]);
    const mapped = JSON.parse(remapInteriorCandidateInputKey(key, remapAssetId, remap));
    expect(mapped[1]).toBe("new-floor");
    expect(mapped[2]).toBe("new-bird");
    expect(mapped[6].floorPlanId).toBe("new-floor");
    expect(mapped[11]).toBe("new-camera");
});
