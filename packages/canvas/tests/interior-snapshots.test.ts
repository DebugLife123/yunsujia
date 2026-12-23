import { expect, test } from "vitest";
import { createInteriorSnapshot, forkInteriorSnapshot } from "../../../apps/canvas-demo/src/interior-document";
import { interiorAssetUsage } from "../../../apps/canvas-demo/src/interior-asset-references";
import type { InteriorWorkflowState } from "../../../apps/canvas-demo/src/interior-workflow-persistence";

const state = (): InteriorWorkflowState => ({ stage: 5, floorPlanId: "floor", style: "木色", rooms: [{ id: "room", name: "客厅", type: "客厅", brief: "", referenceAssetIds: ["chair"], candidates: [{ assetId: "result", inputKey: "inputs", prompt: "design", model: "model", sourceAssetIds: ["original"], refinement: { sourceAssetId: "original", relation: "manual", note: "color" } }] }] });

test("snapshot keeps an independent copy of document text and image identities", () => {
    const sections = [{ title: "客厅", imageAssetId: "result", details: ["木色"] }];
    const snapshot = createInteriorSnapshot({ id: "snapshot", name: "  初稿  ", title: "设计草案", createdAt: "fixture", complete: false, sections, assetIds: ["floor", "floor", "original"] });
    sections[0].details[0] = "石材";
    sections[0].imageAssetId = "other";
    expect(snapshot.name).toBe("初稿");
    expect(snapshot.sections[0]).toEqual({ title: "客厅", imageAssetId: "result", details: ["木色"] });
    expect(snapshot.assetIds).toEqual(["floor", "original", "result"]);
});

test("workflow protects floor plans, furniture, candidates and refinement sources", () => {
    const workflow = state();
    for (const id of ["floor", "chair", "result", "original"]) expect(interiorAssetUsage(workflow, id)).toBeTruthy();
    expect(interiorAssetUsage(workflow, "unused")).toBeUndefined();
    expect(interiorAssetUsage(null, "unused")).toBeUndefined();
});

test("snapshot references stay protected after current design changes", () => {
    const workflow = state();
    workflow.snapshots = [createInteriorSnapshot({ id: "snapshot", name: "方向 A", title: "图册", createdAt: "fixture", complete: true, sections: [{ title: "鸟瞰", imageAssetId: "old-bird", details: [] }], assetIds: ["old-floor"] })];
    expect(interiorAssetUsage(workflow, "old-bird")).toContain("方向 A");
    expect(interiorAssetUsage(workflow, "old-floor")).toContain("方向 A");
    workflow.snapshots = [];
    expect(interiorAssetUsage(workflow, "old-bird")).toBeUndefined();
});

test("editable snapshot protects every working input and forks without changing its saved state", () => {
    const workspace = state();
    const snapshot = createInteriorSnapshot({ id: "snapshot", name: "方向 B", title: "图册", createdAt: "fixture", complete: false, sections: [], assetIds: [], workspace });
    const copy = forkInteriorSnapshot(snapshot, new Set(["floor", "chair", "result", "original"]));
    copy.rooms[0].brief = "新的需求";
    copy.rooms[0].candidates = [];
    expect(snapshot.workspace?.rooms[0].brief).toBe("");
    expect(snapshot.workspace?.rooms[0].candidates).toHaveLength(1);
    expect(snapshot.assetIds).toEqual(expect.arrayContaining(["floor", "chair", "result", "original"]));
    expect(copy.workingCopyName).toBe("方向 B · 工作副本");
    expect(copy.sourceSnapshotId).toBe("snapshot");
});

test("document-only snapshots and missing floor plans cannot masquerade as editable copies", () => {
    const snapshot = createInteriorSnapshot({ id: "snapshot", name: "图册", title: "图册", createdAt: "fixture", complete: false, sections: [], assetIds: [] });
    expect(() => forkInteriorSnapshot(snapshot, new Set())).toThrow("不包含可继续编辑");
    expect(() => forkInteriorSnapshot({ ...snapshot, workspace: state() }, new Set())).toThrow("户型图已不可用");
});
