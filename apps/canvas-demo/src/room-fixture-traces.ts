import type { InteriorRoomLayoutResult } from "./interior-room-layout";
import { fixtureKind } from "./room-fixture-kind";
import type { RoomLayoutEdgeSample, RoomPoint } from "./room-location";
import { refineCornerCounter } from "./room-counter-traces";
import { refineShowerTraces } from "./room-shower-traces";
import { refineBasinTraces } from "./room-basin-traces";
import { joinShortWallReturns } from "./room-wall-returns";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { isRoomFurniturePlanLocked } from "./room-fixture-edit-lock";

// Work in crop coordinates before mapping both copies of the geometry
// back to the original plan. Preserve edits and bound product descriptions.
export function refineFixtureTraces(layout: InteriorRoomLayoutResult, context: CanvasRenderingContext2D, outline: RoomPoint[], hints: RoomLayoutEdgeSample[] = []) {
    layout = joinShortWallReturns(layout, context, outline);
    layout = refineCornerCounter(layout, context, outline, hints);
    layout = refineShowerTraces(layout, context, outline);
    layout = refineBasinTraces(layout, context, outline);
    const { width, height } = context.canvas;
    let ink: Uint8ClampedArray | undefined;
    const changes = new Map<string, RoomPoint[]>();
    const furniturePlan = layout.furniturePlan.map(item => {
        const symbol = item.symbol;
        if (!symbol || isRoomFurniturePlanLocked(item) || symbol.shape !== "polygon" || symbol.footprint.length !== 4) return item;
        const kind = fixtureKind(item.category), screen = kind === "screen";
        if (!screen && kind !== "counter" && item.category !== "地柜") return item;
        const xs = symbol.footprint.map(p => p.x * width), ys = symbol.footprint.map(p => p.y * height);
        const upright = Math.max(...ys) - Math.min(...ys) > Math.max(...xs) - Math.min(...xs);
        const along = (p: RoomPoint) => upright ? p.y * height : p.x * width;
        const across = (p: RoomPoint) => upright ? p.x * width : p.y * height;
        const range = (points: RoomPoint[]) => {
            const x = points.map(across), y = points.map(along);
            return { low: Math.min(...x), high: Math.max(...x), start: Math.min(...y), end: Math.max(...y) };
        };
        const { start, end, low, high } = range(symbol.footprint);
        const run = end - start, thickness = high - low;
        if (run < 40 || thickness > run * 0.095 || symbol.footprint.some(p =>
            Math.min(Math.abs(low - across(p)), Math.abs(high - across(p))) > 1.5
            || Math.min(Math.abs(start - along(p)), Math.abs(end - along(p))) > 1.5)) return item;
        const center = (low + high) / 2;
        let from = center - run * 0.50, to = center + run * 0.50;
        if (!screen) {
            const insets = layout.furniturePlan.flatMap(part => {
                const type = fixtureKind(part.category);
                if (!part.symbol || (type !== "sink" && type !== "hob")) return [];
                const box = range(part.symbol.footprint);
                const size = box.high - box.low;
                if (box.start < start || box.end > end || size < thickness * 1.7
                    || Math.min(Math.abs(box.low - high), Math.abs(box.high - low)) > size * 0.28) return [];
                return [{ ...box, type, size }];
            });
            if (insets.length !== 2 || insets[0].type === insets[1].type
                || Math.max(insets[0].start, insets[1].start) < Math.min(insets[0].end, insets[1].end)) return item;
            const size = Math.min(...insets.map(i => i.size));
            if (insets.every(i => i.low > center)) {
                from = Math.max(...insets.map(i => i.high));
                to = from + size * 0.36;
            } else if (insets.every(i => i.high < center)) {
                to = Math.min(...insets.map(i => i.low));
                from = to - size * 0.36;
            } else return item;
        }
        ink ??= context.getImageData(0, 0, width, height).data;
        const lines: number[] = [];
        for (let x = Math.max(0, Math.ceil(from)); x <= Math.min((upright ? width : height) - 1, to); x++) {
            let hits = 0;
            for (let i = 0; i < 80; i++) {
                const y = Math.round(start + (i + 0.5) * run / 80);
                const k = (upright ? y * width + x : x * width + y) * 4;
                if (ink[k] + ink[k + 1] + ink[k + 2] < 555) hits++;
            }
            if (hits < 71) continue;
            if (screen) {
                // Reject a wall line which continues on both sides of the screen.
                const continues = (pos: number) => {
                    if (pos < 0 || pos >= (upright ? height : width)) return false;
                    const k = (upright ? Math.round(pos) * width + x : x * width + Math.round(pos)) * 4;
                    return ink![k] + ink![k+1] + ink![k+2] < 555;
                };
                if (continues(start - run * 0.08) && continues(end + run * 0.08)) continue;
            }
            lines.push(x);
        }
        if (!lines.length || lines[lines.length - 1] - lines[0] > (screen ? Math.max(5, thickness * 1.6) : run * 0.025)) return item;
        const target = (lines[0] + lines[lines.length - 1]) / 2;
        if (screen && Math.abs(target - center) < thickness) return item;
        const footprint = symbol.footprint.map(p => {
            const value = across(p);
            const next = screen ? value + target - center : (value > center) === (target > center) ? target : value;
            return upright ? { x: next / width, y: p.y } : { x: p.x, y: next / height };
        });
        if (footprint.some(p => p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1
            || !pointInPlanPolygon(p, outline, 0.005))) return item;
        changes.set(JSON.stringify(symbol.footprint), footprint);
        return { ...item, symbol: { ...symbol, footprint } };
    });
    if (!changes.size) return layout;
    const perspective = layout.perspective;
    return { ...layout, furniturePlan, ...(perspective ? { perspective: { ...perspective,
        furniture: perspective.furniture.map(f => ({ ...f, footprint: changes.get(JSON.stringify(f.footprint)) ?? f.footprint })),
    } } : {}) };
}
