import { expect, test } from "vitest";
import { createCanvasMaskEditPlan } from "../src/features/canvas/mask-edit-plan";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";
import { metadataReferenceImages } from "../src/lib/canvas/canvas-generation-helpers";
import { resolveCanvasRetryImageMetadata } from "../src/features/canvas/generation-result";

const source: CanvasNodeData = { id: "source", type: CanvasNodeType.Image, title: "原图", position: { x: 10, y: 20 }, width: 320, height: 180, metadata: { content: "data:image/png;base64,source", assetId: "asset-source", mimeType: "image/png", storageKey: "source-key" } };
const maskDataUrl = "data:image/png;base64,mask";

test("builds edit references and a loading result node", () => {
    const plan = createCanvasMaskEditPlan({ source, maskDataUrl, childId: "result", title: "编辑结果", prompt: "编辑提示", buildGenerationMetadata: () => ({ model: "image-model", generationType: "edit" }), generate: true });
    expect(plan).toMatchObject({ references: [{ id: "source", assetId: "asset-source" }], mask: { id: "result", name: "mask.png", dataUrl: maskDataUrl }, node: { id: "result", position: { x: 426, y: 20 }, width: 320, height: 180, metadata: { prompt: "编辑提示", status: "loading", model: "image-model", sourceNodeId: "source", imageEditInputs: { source: { assetId: "asset-source" }, mask: { dataUrl: maskDataUrl } } } } });
});

test("does not mark a preview-only mask edit as loading", () => {
    const plan = createCanvasMaskEditPlan({ source, maskDataUrl, childId: "result", title: "预览结果", prompt: "预览", buildGenerationMetadata: () => ({ model: "image-model" }), generate: false });
    expect(plan?.node.metadata).toEqual({ prompt: "预览" });
});

test("rejects incomplete image references", () => {
    expect(createCanvasMaskEditPlan({ source: { ...source, metadata: {} }, maskDataUrl, childId: "result", title: "结果", prompt: "提示", buildGenerationMetadata: () => ({}), generate: true })).toBeNull();
});

test("retry retains the source asset and explicit mask after saving generation metadata", () => {
    const plan = createCanvasMaskEditPlan({ source, maskDataUrl, childId: "result", title: "编辑结果", prompt: "编辑提示", buildGenerationMetadata: () => ({ generationType: "edit" }), generate: true });
    if (!plan) throw new Error("Expected a mask edit plan");
    const saved = structuredClone(plan.generationMetadata);
    const references = metadataReferenceImages(saved);
    expect(references).toEqual([expect.objectContaining({ assetId: "asset-source", dataUrl: source.metadata?.content })]);
    const retried = resolveCanvasRetryImageMetadata(saved, { model: "image", size: "auto", quality: "auto", background: "" }, true, references!);
    expect(retried.imageEditInputs?.mask.dataUrl).toBe(maskDataUrl);
    expect(retried.imageEditInputs?.source.assetId).toBe("asset-source");
});
