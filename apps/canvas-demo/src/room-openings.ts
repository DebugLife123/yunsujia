import type { RoomPerspective } from "./room-perspective";
import type { PlanLabel, RoomPoint } from "./room-location";
import type { RoomFrame } from "./room-camera-frame";
import { splitWallsAtOpenings } from "./room-perspective-guide-geometry";

type Edge = RoomPerspective["boundaries"][number];
export type OpeningEdit = { original?: Edge; replacement?: Edge };
export const isOpening = ({ kind }: Edge) => kind === "door" || kind === "window" || kind === "glazing";
const isWindow = ({ kind }: Edge) => kind === "window" || kind === "glazing";
const distance = (a: RoomPoint, b: RoomPoint) => Math.hypot(a.x - b.x, a.y - b.y);
const edgeError = (a: Edge, b: Edge) => Math.min(
    Math.max(distance(a.from, b.from), distance(a.to, b.to)),
    Math.max(distance(a.from, b.to), distance(a.to, b.from)));

// Perspective edges can include neighboring walls and split wall pieces.
// Only an unambiguous geometric match can transfer visibility to a W label.
export function projectedRoomWindows(edges?: Edge[], panes?: { edge: Edge; visible: boolean }[]) {
    if (!edges?.length || !panes?.length) return;
    const hidden = new Set<number>();
    let total = 0;
    edges.forEach((edge, index) => {
        if (!isWindow(edge)) return;
        total++;
        const matches = panes.filter(pane => pane.edge.kind === edge.kind && edgeError(pane.edge, edge) < 1e-8);
        if (matches.length === 1 && !matches[0].visible) hidden.add(index);
    });
    if (hidden.size) return { hidden, allHidden: hidden.size === total && !panes.some(pane => pane.visible) };
}

// Only compare openings with the same endpoints. W numbers can change after another scan.
export function changedWindowType(current: Edge[], previous: Edge[]) {
    return current.find((edge) => {
        if (!isWindow(edge)) return false;
        const tolerance = Math.min(0.005, distance(edge.from, edge.to) * 0.1);
        const matches = previous.filter((other) => isWindow(other) && edgeError(edge, other) <= tolerance);
        return matches.length === 1 && matches[0].kind !== edge.kind;
    })?.kind;
}

export function roomOpeningMarks(edges: Edge[] | undefined) {
    let doors = 0, windows = 0;
    return (edges ?? []).flatMap((edge, edgeIndex) => {
        if (!isOpening(edge)) return [];
        const door = edge.kind === "door";
        const id = (door ? "D" : "W") + String(door ? ++doors : ++windows).padStart(2, "0");
        return [{ id, name: door ? "门洞" : edge.kind === "glazing" ? "落地窗" : "窗", edgeIndex, span: [edge.from, edge.to],
            point: { x: (edge.from.x + edge.to.x) / 2, y: (edge.from.y + edge.to.y) / 2 } }];
    });
}

// Label only explicit wall and open-bay corrections. An AI room outline alone
// is never evidence of a wall. Keep the source index even for split wall runs.
export function roomStructureMarks(edges: Edge[] | undefined, edits: OpeningEdit[] | undefined, image: RoomFrame) {
    const marks: Array<PlanLabel & { edgeIndex: number }> = roomOpeningMarks(edges);
    if (!edges?.length || !edits?.length) return marks;
    const gaps = edges.filter((edge) => edge.kind !== "wall");
    let walls = 0, bays = 0;
    edges.forEach((edge, edgeIndex) => {
        const kind = edge.kind;
        if (kind !== "wall" && kind !== "open") return;
        // Compare values, since persisted edits can be deserialized separately.
        if (!edits.some(({ replacement }) => replacement?.kind === kind && edgeError(edge, replacement) < 1e-8)) return;
        const parts = kind === "open" ? [edge] : splitWallsAtOpenings([edge, ...gaps], image).filter((part) => part.kind === "wall");
        for (const { from, to } of parts) {
            const id = (kind === "wall" ? "S" : "O") + String(kind === "wall" ? ++walls : ++bays).padStart(2, "0");
            marks.push({ id, name: kind === "wall" ? "墙段" : "开放口", edgeIndex, structureKind: kind, span: [from, to],
                point: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } });
        }
    });
    return marks;
}

export function applyOpeningEdits(edges: Edge[] | undefined, edits: OpeningEdit[] | undefined, mode: "replay" | "manual" = "replay") {
    if (!edits?.length) return edges;
    const result = [...(edges ?? [])];
    // Door/window marks may sit on top of a longer wall. Replaying a correction
    // must not erase that wall, or a nearby parallel segment, by array order.
    const manual = new Set<Edge>();
    const removeClosest = (target: Edge, allowDrift: boolean, allowOpeningKindChange = true) => {
        let best = -1;
        let limit = allowDrift ? Math.min(0.015, distance(target.from, target.to) * 0.28) : 1e-8;
        for (const [index, edge] of result.entries()) {
            if (edge === target) { best = index; break; }
            // A new manual W can coincide with a window only found on the next scan.
            // Its sill type is a correction to that window, not a second opening.
            if (target.kind !== edge.kind && !(isWindow(target) && isWindow(edge))
                && !(allowOpeningKindChange && isOpening(target) && isOpening(edge))) continue;
            const error = edgeError(edge, target);
            if (error <= limit && (error <= 1e-8 || !manual.has(edge))) { best = index; limit = error; }
        }
        if (best >= 0) result.splice(best, 1);
        return best;
    };
    for (const { original, replacement } of edits) {
        const removed = original ? removeClosest(original, mode === "replay") : -1;
        if (replacement) {
            const duplicate = removeClosest(replacement, removed < 0 && mode === "replay", false);
            // Retain the item's position in the numbered D/W series when moving it.
            const index = removed < 0 ? duplicate : duplicate >= 0 && duplicate < removed ? removed - 1 : removed;
            result.splice(index < 0 ? result.length : index, 0, replacement);
            manual.add(replacement);
        }
    }
    return result;
}
