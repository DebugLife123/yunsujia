import { expect, test } from "vitest";
import { applyOpeningEdits, projectedRoomWindows, roomOpeningMarks, roomStructureMarks, type OpeningEdit } from "../../../apps/canvas-demo/src/room-openings";
import { roomBoundaryText } from "../../../apps/canvas-demo/src/room-plan-relations";
import { birdseyeFurnitureInputs, birdseyeRoomLayouts, changedBirdseyeRooms } from "../../../apps/canvas-demo/src/whole-home-birdseye";
import type { InteriorWorkflowRoom } from "../../../apps/canvas-demo/src/interior-workflow-persistence";

const edge = (kind: "wall" | "open" | "door" | "window" | "glazing", x1: number, y1: number, x2: number, y2: number) =>
    ({ kind, from: { x: x1, y: y1 }, to: { x: x2, y: y2 } } as const);
const wall = edge("wall", 0.1, 0.2, 0.9, 0.2);
const door = edge("door", 0.4, 0.2, 0.6, 0.2);
const open = edge("open", 0.4, 0.2, 0.6, 0.2);
const image = { width: 1000, height: 600 };
const points = [wall.from, wall.to, { x: 0.9, y: 0.8 }, { x: 0.1, y: 0.8 }];
function roomWith(edits: OpeningEdit[]): InteriorWorkflowRoom {
    return { id: "room", type: "客厅", name: "客厅", brief: "", referenceAssetIds: [],
        location: { floorPlanId: "plan", origin: "manual", points },
        layoutAnalysis: { points, floorPlanId: "plan", roomName: "客厅", roomType: "客厅",
            camera: { origin: "manual", start: { x: 0.5, y: 0.75 }, end: { x: 0.5, y: 0.3 } },
            structureEdges: applyOpeningEdits([], edits), openingEdits: edits } };
}

test("editing a recognized wall into an open bay replaces the same edge", () => {
    expect(applyOpeningEdits([wall], [{ original: wall, replacement: open }])).toEqual([open]);
});

test("placing an opening over a long wall keeps the original wall for render-time splitting", () => {
    const edited = applyOpeningEdits([wall], [{ replacement: door }]);
    expect(edited).toEqual([wall, door]);
    expect(roomOpeningMarks(edited)).toHaveLength(1);
});

test("moving or changing an opening removes its old position", () => {
    const moved = edge("window", 0.7, 0.2, 0.82, 0.2);
    expect(applyOpeningEdits([wall, door], [{ original: door, replacement: moved }])).toEqual([wall, moved]);
});

test("removing an opening on a long wall does not erase the wall", () => {
    expect(applyOpeningEdits([wall, door], [{ original: door }])).toEqual([wall]);
});

test("a second edit is based on the prior edit result", () => {
    const edits: OpeningEdit[] = [
        { original: wall, replacement: open },
        { original: open, replacement: edge("wall", 0.4, 0.2, 0.6, 0.2) },
    ];
    expect(applyOpeningEdits([wall], edits)).toEqual([edge("wall", 0.4, 0.2, 0.6, 0.2)]);
});

test("replaying the saved wall-to-open correction reuses the refreshed open bay", () => {
    const refreshed = edge("open", 0.401, 0.201, 0.601, 0.201);
    expect(applyOpeningEdits([refreshed], [{ original: wall, replacement: open }])).toEqual([open]);
});

test("an exact selected wall is removed before a nearby parallel wall", () => {
    const nearby = edge("wall", 0.1, 0.202, 0.9, 0.202);
    expect(applyOpeningEdits([nearby, wall], [{ original: wall }])).toEqual([nearby]);
});

test("a manually removed wall matches reversed endpoints after cloning", () => {
    const reversed = edge("wall", 0.901, 0.201, 0.101, 0.201);
    expect(applyOpeningEdits([reversed], [{ original: wall }])).toEqual([]);
});

test("wall and open edits do not add extra door/window reference labels", () => {
    const marks = roomOpeningMarks([wall, open, door, edge("window", 0.1, 0.2, 0.2, 0.2)]);
    expect(marks.map(({ id }) => id)).toEqual(["D01", "W01"]);
});

test("floor-to-ceiling glazing keeps its type in the plan annotation", () => {
    const mark = roomOpeningMarks([edge("glazing", 0.1, 0.2, 0.9, 0.2)])[0];
    expect(mark).toMatchObject({ id: "W01", name: "落地窗" });
});

test("a saved floor-to-ceiling window replaces an overlapping recognized standard window", () => {
    const window = edge("window", 0.1, 0.2, 0.9, 0.2);
    const glazing = edge("glazing", 0.1, 0.2, 0.9, 0.2);
    expect(applyOpeningEdits([window], [{ replacement: glazing }])).toEqual([glazing]);
    const rescan = edge("window", 0.901, 0.201, 0.101, 0.201);
    expect(applyOpeningEdits([rescan], [{ original: window, replacement: glazing }])).toEqual([glazing]);
});

test("floor-to-ceiling correction is spelled out in the room structure description", () => {
    const glazing = edge("glazing", 0.1, 0.2, 0.9, 0.2);
    const room = roomWith([{ replacement: glazing }]);
    const camera = room.layoutAnalysis!.camera!;
    const toward = roomBoundaryText(room, image, [], true, camera);
    expect(toward).toContain("W01 落地窗（玻璃下沿接地，无实体窗台）");
    const away = roomBoundaryText(room, image, [], true, { ...camera, start: { x: 0.5, y: 0.199 }, end: camera.start });
    expect(away).toContain("W01 落地窗（机位后方）");
    expect(away).not.toContain("玻璃下沿接地");
    const overview = birdseyeFurnitureInputs([room], "plan", image, new Set());
    expect(overview.marks).toMatchObject([{ id: "客厅 W01", name: "落地窗" }]);
});

test("a minor correction keeps a nearby parallel wall", () => {
    const nearby = edge("wall", 0.1, 0.202, 0.9, 0.202);
    const moved = edge("wall", 0.1, 0.199, 0.9, 0.199);
    expect(applyOpeningEdits([nearby, wall], [{ original: wall, replacement: moved }])).toEqual([nearby, moved]);
});

test("hidden panes use exact endpoints, not the order of projected walls or W numbers", () => {
    const pane = edge("window", 0.1, 0.2, 0.32, 0.2);
    const glass = edge("glazing", 0.68, 0.2, 0.9, 0.2);
    const room = roomWith([pane, door, glass].map(replacement => ({ replacement })));
    const edges = room.layoutAnalysis!.structureEdges!;
    const hidden = { edge: { ...glass, from: glass.to, to: glass.from }, visible: false };
    const view = projectedRoomWindows(edges, [hidden, { edge: pane, visible: true }]);
    expect(view).toEqual({ hidden: new Set([2]), allHidden: false });
    const text = roomBoundaryText(room, image, [], true, room.layoutAnalysis!.camera, true, view?.hidden);
    expect(text).toContain("W02 落地窗（本机位不入画）");
    expect(text).not.toContain("玻璃下沿接地");
    expect(text).toContain("W01 窗");
    expect(text).toContain("D01 门洞");
    expect(projectedRoomWindows(edges, [hidden, { edge: pane, visible: false }])?.allHidden).toBe(true);
    expect(projectedRoomWindows(edges, [hidden])?.allHidden).toBe(false);
    expect(projectedRoomWindows(edges, [hidden, hidden])).toBeUndefined();
    expect(projectedRoomWindows(edges, [{ edge: { ...glass, kind: "window" }, visible: false }])).toBeUndefined();
    expect(projectedRoomWindows(edges, [{ edge: edge("glazing", 0.68, 0.202, 0.9, 0.202), visible: false }])).toBeUndefined();
});

test("adding a nearby parallel wall never moves an already drawn line", () => {
    const nearby = edge("wall", 0.1, 0.202, 0.9, 0.202);
    expect(applyOpeningEdits([wall], [{ replacement: nearby }], "manual")).toEqual([wall, nearby]);
    expect(applyOpeningEdits([], [{ replacement: wall }, { replacement: nearby }])).toEqual([wall, nearby]);
});

test("moving a door retains the other door's label", () => {
    const second = edge("door", 0.72, 0.2, 0.85, 0.2);
    const moved = edge("door", 0.42, 0.2, 0.62, 0.2);
    const result = applyOpeningEdits([wall, door, second], [{ original: door, replacement: moved }], "manual");
    expect(roomOpeningMarks(result)[1]).toMatchObject({ id: "D02", span: [second.from, second.to] });
});

test("manual structural labels split a long wall around an open bay, keeping both source indices", () => {
    expect(roomStructureMarks([wall, open], [], image)).toHaveLength(0);
    const marks = roomStructureMarks([wall, open], structuredClone([{ replacement: wall }, { replacement: open }]), image);
    expect(marks.map(({ id, edgeIndex }) => [id, edgeIndex])).toEqual([["S01", 0], ["S02", 0], ["O01", 1]]);
    expect(marks[0].span?.[1].x).toBeCloseTo(open.from.x);
    expect(marks[1].span?.[0].x).toBeCloseTo(open.to.x);
});

test("overview and room prompts share the corrected structural labels even when furniture analysis is pending", () => {
    const room = roomWith([{ replacement: wall }, { replacement: open }]);
    const { marks } = birdseyeFurnitureInputs([room], "plan", image, new Set(["room"]));
    expect(marks.map(({ id }) => id)).toEqual(["客厅 S01", "客厅 S02", "客厅 O01"]);
    expect(roomBoundaryText(room, image, [], true)).toContain("S01 墙段、S02 墙段、O01 开放口");
    expect(roomBoundaryText(room, image, [], false)).not.toContain("S01");
    expect(roomBoundaryText(room, image, [], true, undefined, false)).toBe("");
});

test("edited wall/open-bay locations invalidate a previous overview layout signature", () => {
    const before = roomWith([{ replacement: wall }, { replacement: open }]);
    const after = roomWith([{ replacement: wall }, { replacement: edge("open", 0.55, 0.2, 0.65, 0.2) }]);
    const layouts = birdseyeRoomLayouts([before], "plan");
    expect(changedBirdseyeRooms(layouts, birdseyeRoomLayouts([after], "plan"))).toEqual(["客厅"]);
});
