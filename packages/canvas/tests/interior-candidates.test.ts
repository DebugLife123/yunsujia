import { expect, test } from "vitest";
import { appearanceReferenceWarning, birdseyeInputKey, cameraDirectionsDiffer, candidateRemovalReason, currentCandidate, perspectiveRenderLabel, removeInteriorCandidate, roomBirdseyeOnlyInputKey, roomInputKey, type InteriorCandidate } from "../../../apps/canvas-demo/src/interior-candidates";
import type { InteriorWorkflowRoom, InteriorWorkflowState } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { interiorAssetUsage } from "../../../apps/canvas-demo/src/interior-asset-references";

const room: InteriorWorkflowRoom = { id: "room", name: "客厅", type: "客厅", brief: "木地板", referenceAssetIds: ["chair"], location: { floorPlanId: "floor", origin: "manual", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] } };
const candidate: InteriorCandidate = { assetId: "result", inputKey: "key", prompt: "设计", model: "model", sourceAssetIds: ["floor"] };

test("appearance reference camera warning only flags a substantial direction change", () => {
    const view = (end: { x: number; y: number }) => ({ origin: "manual" as const, start: { x: 0.5, y: 0.5 }, end });
    const current = view({ x: 0.5, y: 0.1 });
    expect(cameraDirectionsDiffer(current, view({ x: 0.5, y: 0.11 }), { width: 1200, height: 800 })).toBe(false);
    expect(cameraDirectionsDiffer(current, view({ x: 0.1, y: 0.5 }), { width: 1200, height: 800 })).toBe(true);
    expect(cameraDirectionsDiffer(current, view({ x: 0.5, y: 0.9 }), { width: 1200, height: 800 })).toBe(true);
    expect(cameraDirectionsDiffer(current, undefined, { width: 1200, height: 800 })).toBe(false);
    expect(cameraDirectionsDiffer(current, view({ x: 0.75, y: 0.25 }), { width: 800, height: 800 })).toBe(false);
    expect(cameraDirectionsDiffer(current, view({ x: 0.75, y: 0.25 }), { width: 1200, height: 800 })).toBe(true);
    expect(cameraDirectionsDiffer(current, view(current.start), { width: 1200, height: 800 })).toBe(false);
});

test("same camera with a different recorded sill type warns without invalidating the selection", () => {
    const camera = { origin: "manual", start: { x: 0.5, y: 0.1 }, end: { x: 0.5, y: 0.8 } } as const;
    const image = { width: 1200, height: 800 };
    const from = { x: 0.15, y: 0.9 }, to = { x: 0.7, y: 0.9 };
    const layout = { floorPlanId: "floor", camera, points: room.location!.points, roomName: room.name, roomType: room.type };
    const previous: InteriorWorkflowRoom = { ...room, camera, layoutAnalysis: { ...layout, structureEdges: [{ kind: "window", from, to }] } };
    const inputKey = JSON.stringify([roomInputKey("floor", "", undefined, previous), []]);
    const current: InteriorWorkflowRoom = { ...previous, cameraReferenceAssetId: candidate.assetId,
        candidates: [{ ...candidate, inputKey, camera }],
        layoutAnalysis: { ...layout, structureEdges: [{ kind: "glazing", from: to, to: from }] } };
    expect(appearanceReferenceWarning(current, "floor", image)).toContain("已改为落地窗");
    expect(current.cameraReferenceAssetId).toBe(candidate.assetId);
    expect(appearanceReferenceWarning({ ...current, layoutAnalysis: previous.layoutAnalysis }, "floor", image)).toBeUndefined();
    expect(appearanceReferenceWarning({ ...current, cameraReferenceAssetId: undefined }, "floor", image)).toBeUndefined();
    expect(appearanceReferenceWarning({ ...current, layoutAnalysis: { ...layout, structureEdges: [
        { kind: "glazing", from, to: { x: 0.35, y: 0.9 } }] } }, "floor", image)).toBeUndefined();
    for (const key of ["legacy", roomBirdseyeOnlyInputKey("floor", "", "bird", previous), roomInputKey("other", "", undefined, previous)]) {
        expect(appearanceReferenceWarning({ ...current, candidates: [{ ...candidate, inputKey: key, camera }] }, "floor", image)).toBeUndefined();
    }
});

test("the input draft's local render time is independent of the image request and optional on old candidates", () => {
    const timed = { ...candidate, perspectiveRenderMs: 43.95, generationMs: 44427 };
    expect(perspectiveRenderLabel(timed.perspectiveRenderMs)).toBe("本地绘制透视底稿 44 毫秒");
    expect(perspectiveRenderLabel(0)).toBe("本地绘制透视底稿不足 1 毫秒");
    expect(perspectiveRenderLabel(candidate.perspectiveRenderMs)).toBeUndefined();
    for (const invalid of [NaN, Infinity, -1]) expect(perspectiveRenderLabel(invalid)).toBeUndefined();
});

test("new candidates never become adopted without an explicit selection", () => {
    const candidates = [candidate, { ...candidate, assetId: "new-result" }];
    const available = new Set(["floor", "result", "new-result"]);
    expect(currentCandidate(candidates, undefined, "key", available)).toBeUndefined();
    expect(currentCandidate(candidates, "result", "key", available)?.assetId).toBe("result");
});

test("changed inputs or missing source/output assets invalidate adoption", () => {
    expect(currentCandidate([candidate], "result", "changed", new Set(["floor", "result"]))).toBeUndefined();
    expect(currentCandidate([candidate], "result", "key", new Set(["result"]))).toBeUndefined();
    expect(currentCandidate([candidate], "result", "key", new Set(["floor"]))).toBeUndefined();
});

test("room design has no birdseye prerequisite and tracks optional style sketch and room inputs", () => {
    const key = roomInputKey("floor", "木色", undefined, room);
    expect(roomInputKey("floor", "木色", "style-sketch", room)).not.toBe(key);
    expect(roomInputKey("floor", "木色", undefined, { ...room, referenceAssetIds: ["table"] })).not.toBe(key);
    expect(roomInputKey("floor", "木色", undefined, { ...room, brief: "石材地面" })).not.toBe(key);
    expect(roomInputKey("floor", "木色", undefined, { ...room, location: undefined })).not.toBe(key);
    expect(roomInputKey("floor", "木色", undefined, { ...room, cameraReferenceAssetId: "other-view" })).not.toBe(key);
    expect(roomBirdseyeOnlyInputKey("floor", "木色", "bird", room)).not.toBe(
        roomBirdseyeOnlyInputKey("floor", "木色", "bird", { ...room, cameraReferenceAssetId: "other-view" }));
    const camera = { origin: "manual", start: { x: 0.3, y: 0.3 }, end: { x: 0.4, y: 0.3 } } as NonNullable<InteriorWorkflowRoom["camera"]>;
    expect(roomInputKey("floor", "木色", undefined, { ...room, camera, cameraReferenceAssetId: "other-view" }))
        .not.toBe(roomInputKey("floor", "木色", undefined, { ...room, camera }));
    expect(birdseyeInputKey("floor", "木色")).toBe(JSON.stringify(["floor", "木色"]));
});

test("removing a candidate does not rewrite snapshots or silently remove adoption", () => {
    const state: InteriorWorkflowState = { stage: 3, floorPlanId: "floor", style: "木色", rooms: [], birdseyeCandidates: [candidate], snapshots: [{ id: "snapshot", name: "定稿", title: "图册", createdAt: "fixture", complete: true, sections: [{ title: "鸟瞰", imageAssetId: "result", details: [] }], assetIds: ["result"] }] };
    const next = removeInteriorCandidate(state, { kind: "birdseye" }, "result");
    expect(next.birdseyeCandidates).toEqual([]);
    expect(state.birdseyeCandidates).toHaveLength(1);
    expect(interiorAssetUsage(next, "result")).toContain("定稿");
    expect(() => removeInteriorCandidate({ ...state, birdseyeAssetId: "result" }, { kind: "birdseye" }, "result")).toThrow("已被采用");
});

test("refinement inputs and pending edits must be retained until dependents are cleared", () => {
    const state: InteriorWorkflowState = { stage: 3, floorPlanId: "floor", style: "木色", rooms: [], birdseyeCandidates: [candidate, { ...candidate, assetId: "refined", sourceAssetIds: ["result"] }] };
    expect(() => removeInteriorCandidate(state, { kind: "birdseye" }, "result")).toThrow("其他候选仍依赖");
    const next = removeInteriorCandidate(state, { kind: "birdseye" }, "refined");
    expect(removeInteriorCandidate(next, { kind: "birdseye" }, "result").birdseyeCandidates).toEqual([]);
    expect(() => removeInteriorCandidate({ ...next, pendingRefinement: { target: { kind: "birdseye" }, sourceAssetId: "result" } }, { kind: "birdseye" }, "result")).toThrow("正在精修");
});

test("cross-camera appearance references keep their source candidate until cleared", () => {
    const state: InteriorWorkflowState = {
        stage: 4, floorPlanId: "floor", style: "木色", rooms: [{ ...room, candidates: [candidate], cameraReferenceAssetId: "result" }],
    };
    expect(candidateRemovalReason(state, "result")).toContain("跨机位外观参考");
    expect(() => removeInteriorCandidate(state, { kind: "room", roomId: "room" }, "result")).toThrow("跨机位外观参考");
    expect(interiorAssetUsage(state, "result")).toContain("房间「客厅」");
});
