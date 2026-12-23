import { expect, test } from "vitest";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";
import { createRefinementCandidate, refinementAssetIds } from "../../../apps/canvas-demo/src/interior-refinement";
import type { InteriorCandidate } from "../../../apps/canvas-demo/src/interior-candidates";

const node = (id: string, assetId: string, sourceNodeId?: string): CanvasNodeData => ({ id, type: CanvasNodeType.Image, title: id, position: { x: 0, y: 0 }, width: 200, height: 200, metadata: { assetId, content: `data:image/png;base64,${assetId}`, status: "success", ...(sourceNodeId ? { sourceNodeId, generationType: "edit" } : {}) } });
const source: InteriorCandidate = { assetId: "original", inputKey: "current", prompt: "room design", model: "model", sourceAssetIds: ["floor"] };
const provenance = { sourceAssetId: "original", nodeId: "refined-node", relation: "recorded" as const, note: "chair color adjusted" };

test("only recorded image descendants are preferred, including multi-step refinement", () => {
    const nodes = [node("source", "original"), node("first", "refined", "source"), node("second", "final", "first"), node("unrelated", "other")];
    expect([...refinementAssetIds("original", nodes, [])]).toEqual(["refined", "final"]);
    expect(refinementAssetIds("missing", nodes, []).size).toBe(0);
});

test("failed image results and circular links do not become unlimited ancestry", () => {
    const a = node("a", "original", "b"), b = node("b", "refined", "a");
    const failed = node("failed", "bad", "a");
    failed.metadata!.status = "error";
    expect([...refinementAssetIds("original", [a, b, failed], [])]).toEqual(["refined"]);
});

test("refinement records its source and unchanged design conditions without mutating adoption", () => {
    const result = createRefinementCandidate(source, "refined", "current", [source], new Set(["floor", "original", "refined"]), provenance, "edit-model");
    expect(result).toMatchObject({ assetId: "refined", inputKey: "current", sourceAssetIds: ["floor", "original"], refinement: provenance, model: "edit-model" });
    expect(result.prompt).toContain("chair color adjusted");
    expect(source.assetId).toBe("original");
});

test("refinements retain the original camera reference separately from images sent for each edit", () => {
    const original: InteriorCandidate = {
        ...source, cameraReferenceAssetId: "other-view", sourceAssetIds: ["floor", "other-view"],
        generationReferences: [{ assetId: "other-view", label: "跨机位外观参考" }],
    };
    const available = new Set(["floor", "other-view", "original", "finish", "refined", "final"]);
    const picture = (assetId: string) => ({ id: assetId, assetId, name: assetId, type: "image/png", dataUrl: "data:image/png;base64,AA==" });
    const refined = createRefinementCandidate(original, "refined", "current", [original], available, provenance, "edit-model", {
        editMetadata: { imageEditInputs: { source: picture("original"), mask: picture("mask"), reference: picture("finish") } },
    });
    expect(refined.cameraReferenceAssetId).toBe("other-view");
    expect(refined.sourceAssetIds).toContain("other-view");
    expect(refined.generationReferences?.map(({ assetId }) => assetId)).toEqual(["original", "finish"]);

    const manual = createRefinementCandidate(refined, "final", "current", [original, refined], available,
        { sourceAssetId: "refined", relation: "manual", note: "" }, "edit-model");
    expect(manual.cameraReferenceAssetId).toBe("other-view");
    expect(manual.generationReferences).toBeUndefined();
});

test("outdated, missing and repeated refinement inputs are rejected", () => {
    const available = new Set(["floor", "original", "refined"]);
    expect(() => createRefinementCandidate(source, "refined", "changed", [], available, provenance, "")).toThrow("来源方案已失效");
    expect(() => createRefinementCandidate(source, "missing", "current", [], available, provenance, "")).toThrow("精修结果图片");
    expect(() => createRefinementCandidate(source, "original", "current", [], available, provenance, "")).toThrow("来源图本身");
    expect(() => createRefinementCandidate(source, "refined", "current", [{ ...source, assetId: "refined" }], available, provenance, "")).toThrow("已在当前候选");
});
