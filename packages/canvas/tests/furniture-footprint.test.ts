import { describe, expect, it } from "vitest";
import {
    footprintError, footprintFront, furnitureSymbolKind, rotateFurnitureQuarter, withFurnitureFront,
} from "../../../apps/canvas-demo/src/furniture-footprint";
import type { InteriorRoomFurniturePlan } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import { roomRectangle, type RoomPoint } from "../../../apps/canvas-demo/src/room-location";
import { applyFurnitureEdits } from "../../../apps/canvas-demo/src/room-furniture-editor";
import { roomFurnitureMarks } from "../../../apps/canvas-demo/src/interior-room-layout";
import { reconcileFurnitureInventory } from "../../../apps/canvas-demo/src/room-furniture-inventory";
import { roomFurnitureGuideGeometry } from "../../../apps/canvas-demo/src/room-perspective-guide-geometry";
import { pointInPlanPolygon } from "../../../apps/canvas-demo/src/floor-plan-editor/layout";

const image = { width: 200, height: 100 };
const room: RoomPoint[] = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];
const symbol: NonNullable<InteriorRoomFurniturePlan["symbol"]> = {
    kind: "chair", shape: "polygon",
    footprint: roomRectangle({ x: 0.3, y: 0.3 }, { x: 0.4, y: 0.5 }),
};

describe("furniture footprint edits", () => {
    it("maps desk and table names to table symbols", () => {
        expect(furnitureSymbolKind("长桌")).toBe("table");
        expect(furnitureSymbolKind("长方形书桌")).toBe("table");
        expect(furnitureSymbolKind("办公桌")).toBe("table");
        expect(furnitureSymbolKind("电视")).toBe("tv");
        expect(furnitureSymbolKind("书架")).toBe("tall-cabinet");
        expect(furnitureSymbolKind("书桌台灯")).toBe("other");
    });

    it("keeps chair front direction in image coordinates and rotates it clockwise", () => {
        const item: InteriorRoomFurniturePlan = {
            category: "椅子", count: 1, relativePosition: "", symbol: { ...symbol, backEdge: 3 },
        };
        expect(footprintFront(item, image)).toBe("右");
        const turned = rotateFurnitureQuarter(item as InteriorRoomFurniturePlan & { symbol: NonNullable<InteriorRoomFurniturePlan["symbol"]> }, image);
        expect(turned.orientation).toBe("图纸下方");
        expect(footprintFront({ ...item, ...turned }, image)).toBe("下");
        const [projection] = roomFurnitureGuideGeometry([{ ...item, ...turned }],
            { points: room, floorPlanId: "plan", origin: "manual" }, image, []).furniture;
        expect(footprintFront({ ...item, symbol: projection }, image)).toBe("下");
    });

    it("rejects footprints that mostly leave the room", () => {
        expect(footprintError(roomRectangle({ x: 0.4, y: 0.4 }, { x: 0.5, y: 0.5 }), room)).toBeUndefined();
        expect(footprintError(roomRectangle({ x: 0.05, y: 0.4 }, { x: 0.3, y: 0.5 }), room)).toBeUndefined();
        expect(footprintError(roomRectangle({ x: 0.02, y: 0.4 }, { x: 0.13, y: 0.5 }), room)).toContain("大部分占地");
        expect(footprintError(roomRectangle({ x: -0.1, y: 0.4 }, { x: 0.2, y: 0.5 }), room)).toContain("超出户型图");
    });

    it.each(["L", "U"])("keeps the %s-shaped low cabinet editable and anchors the original F label on its actual footprint", shape => {
        const footprint = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 },
            ...(shape === "U" ? [{ x: 0.9, y: 0.9 }, { x: 0.7, y: 0.9 }, { x: 0.7, y: 0.3 }] : [{ x: 0.9, y: 0.3 }]),
            { x: 0.3, y: 0.3 }, { x: 0.3, y: 0.9 }, { x: 0.1, y: 0.9 }];
        const location = { origin: "manual" as const, floorPlanId: "plan", points: footprint };
        const cabinet: InteriorRoomFurniturePlan = { category: "橱柜", count: 1, relativePosition: "",
            symbol: { kind: "low-cabinet", shape: "polygon", footprint } };
        expect(footprintError(footprint, location.points, "low-cabinet")).toBeUndefined();
        for (const kind of ["chair", "sofa", "tall-cabinet", "other"] as const) {
            expect(footprintError(footprint, location.points, kind)).toContain("大部分占地");
        }
        const partlyOutside = footprint.map(p => ({ ...p, x: p.x === 0.3 ? 0.38 : p.x }));
        expect(footprintError(partlyOutside, location.points, "low-cabinet")).toContain("大部分占地");
        const items = [{ ...cabinet, count: 2 }, cabinet];
        for (const points of [location.points, room]) {
            const [mark] = roomFurnitureMarks(items, { ...location, points }, image);
            expect(mark).toMatchObject({ id: "F02", index: 1, outline: footprint });
            expect(pointInPlanPolygon(mark.point, footprint, 0)).toBe(true);
            expect(pointInPlanPolygon(mark.point, points, 0)).toBe(true);
            expect(roomFurnitureGuideGeometry(items, { ...location, points }, image, []).furniture)
                .toMatchObject([{ guideIndex: 1, footprint }]);
        }
    });

    it("chooses a polygon back edge from the specified front", () => {
        const faced = withFurnitureFront(symbol, "右", image);
        expect(footprintFront({ category: "椅子", count: 1, relativePosition: "", symbol: faced }, image)).toBe("右");
    });

    it("orients a cabinet face away from the adjacent wall and preserves a specified facing", () => {
        const footprint = roomRectangle({ x: 0.74, y: 0.4 }, { x: 0.78, y: 0.85 });
        const item: InteriorRoomFurniturePlan = {
            category: "长柜", count: 1, relativePosition: "", symbol: { kind: "tall-cabinet", shape: "polygon", footprint },
        };
        const boundaries = [
            { kind: "wall" as const, from: { x: 0.78, y: 0.4 }, to: { x: 0.78, y: 0.85 } },
            { kind: "wall" as const, from: { x: 0.7, y: 0.4 }, to: { x: 0.78, y: 0.4 } },
        ];
        const plan = { points: room, floorPlanId: "plan", origin: "manual" as const };
        const againstWall = roomFurnitureGuideGeometry([item], plan, { width: 200, height: 100 }, boundaries).furniture[0];
        expect(againstWall.cabinetFrontEdge).toBe(3);

        const facingRight = roomFurnitureGuideGeometry([{ ...item, orientation: "图纸右方" }], plan,
            { width: 200, height: 100 }, boundaries).furniture[0];
        expect(facingRight.cabinetFrontEdge).toBe(1);
    });

    it("rejects a footprint that crosses a solid wall while allowing wall contact and every marked opening", () => {
        const plan = { points: room, floorPlanId: "plan", origin: "manual" as const };
        const wall = { kind: "wall" as const, from: { x: 0.5, y: 0.2 }, to: { x: 0.5, y: 0.8 } };
        const crossing: InteriorRoomFurniturePlan = { category: "椅子", count: 1, relativePosition: "",
            symbol: { ...symbol, footprint: roomRectangle({ x: 0.46, y: 0.4 }, { x: 0.54, y: 0.6 }) } };
        expect(roomFurnitureGuideGeometry([crossing], plan, image, [wall]).furniture).toEqual([]);

        const touching = { ...crossing, symbol: { ...crossing.symbol!, footprint: roomRectangle({ x: 0.4, y: 0.4 }, { x: 0.5, y: 0.6 }) } };
        expect(roomFurnitureGuideGeometry([touching], plan, image, [wall]).furniture).toHaveLength(1);

        const crossingDoor = { ...crossing, symbol: { ...crossing.symbol!, footprint: roomRectangle({ x: 0.46, y: 0.43 }, { x: 0.54, y: 0.57 }) } };
        for (const kind of ["door", "window", "glazing", "open"] as const) {
            const opening = { kind, from: { x: 0.5, y: 0.4 }, to: { x: 0.5, y: 0.6 } };
            expect(roomFurnitureGuideGeometry([crossingDoor], plan, image, [wall, opening]).furniture, kind).toHaveLength(1);
        }
    });

    it("preserves a renamed and reframed item for future AI scans and both plan views", () => {
        const prior: InteriorRoomFurniturePlan = {
            category: "椅子", count: 1, relativePosition: "原位置", symbol, designDescriptionSource: "ai", designDescription: "金属椅",
        };
        const source = { id: "a", name: "客厅", type: "living", brief: "", referenceAssetIds: [], furniturePlan: [prior],
            furniturePlanSource: "ai" as const, location: { floorPlanId: "image", origin: "manual" as const, points: room } };
        const footprint = roomRectangle({ x: 0.4, y: 0.2 }, { x: 0.6, y: 0.4 });
        const after = { ...prior, category: "书桌", relativePosition: "新位置", symbol: { ...symbol, footprint } };
        const [saved] = applyFurnitureEdits([source], source, [{ key: "F01", item: after, original: prior, roomId: "a" }]);
        expect(saved.furniturePlanSource).toBe("manual");
        expect(saved.furniturePlan![0].designDescription).toBeUndefined();
        expect(saved.furniturePlan![0]).toMatchObject({ symbol: { kind: "table", footprint }, recognizedAs: { category: "椅子" } });
        const refreshed = reconcileFurnitureInventory(saved, [prior]);
        expect(refreshed).toEqual(saved.furniturePlan);
        expect(reconcileFurnitureInventory(saved, [{ ...after, designDescription: undefined, designDescriptionSource: undefined }]))
            .toEqual(saved.furniturePlan);
        const [mark] = roomFurnitureMarks(refreshed, source.location, image);
        expect(mark).toMatchObject({ id: "F01", name: "书桌" });
        expect(mark.point.x).toBeCloseTo(0.5);
        expect(mark.point.y).toBeCloseTo(0.3);
    });

});

describe("inventory reconciliation after a new scan", () => {
    const source = (furniturePlan: InteriorRoomFurniturePlan[]) => ({
        id: "a", name: "客厅", type: "living", brief: "", referenceAssetIds: [], furniturePlan, furniturePlanSource: "ai" as const,
    });
    const chair = (x: number): InteriorRoomFurniturePlan => ({
        category: "椅子", count: 1, relativePosition: "桌旁",
        symbol: { ...symbol, footprint: roomRectangle({ x, y: 0.3 }, { x: x + 0.1, y: 0.5 }) },
    });
    const bound = { ...chair(0.1), reference: { assetId: "chair-product" } };

    it("keeps a linked chair through small recognition drift but does not bind a remote detection", () => {
        expect(reconcileFurnitureInventory(source([bound]), [chair(0.18)])).toEqual([bound]);
        expect(reconcileFurnitureInventory(source([bound]), [chair(0.72)])).toEqual([chair(0.72), bound]);
    });

    it("matches repeated categories by footprint and updates only the unprotected chair", () => {
        const styled = { ...chair(0.4), designDescription: "水曲柳木扶手", designDescriptionSource: "manual" as const };
        const next = { ...chair(0.72), designDescription: "软包椅", designDescriptionSource: "ai" as const };
        const detected = [next, { ...next, ...chair(0.42) }, { ...next, ...chair(0.12) }];
        expect(reconcileFurnitureInventory(source([bound, styled, chair(0.7)]), detected)).toEqual([next, styled, bound]);
    });

    it("keeps a new chair separate when its footprint is far from the only linked chair", () => {
        const existing = chair(0.1);
        const other = chair(0.72);
        expect(reconcileFurnitureInventory(source([bound]), [other, existing])).toEqual([other, bound]);
    });

    it("retains both linked items when nearby footprints also create weaker cross-matches", () => {
        const first = { ...chair(0.1), reference: { assetId: "chair-product-1" } };
        const second = { ...chair(0.14), reference: { assetId: "chair-product-2" } };
        expect(reconcileFurnitureInventory(source([first, second]), [chair(0.1), chair(0.14)]))
            .toEqual([first, second]);
    });

    it("keeps a renamed and moved item anchored to its manual footprint when both positions are detected", () => {
        const edited = { ...chair(0.4), category: "书桌", relativePosition: "房间右侧",
            symbol: { ...chair(0.4).symbol!, kind: "table" as const }, edited: true as const,
            recognizedAs: { category: "椅子", relativePosition: "桌旁", footprint: chair(0.1).symbol!.footprint } };
        const previous = source([edited]);
        const oldRecognition = chair(0.1);
        const currentRecognition = { ...chair(0.4), category: "书桌", relativePosition: "房间右侧", symbol: edited.symbol };

        expect(reconcileFurnitureInventory(previous, [oldRecognition, currentRecognition])).toEqual([edited]);
    });

    it("carries a product opt-out only to a matching item without freezing its geometry", () => {
        const previous = source([{ ...chair(0.1), reference: null }]);
        const near = chair(0.12), far = chair(0.72);
        expect(reconcileFurnitureInventory(previous, [near])).toEqual([{ ...near, reference: null }]);
        expect(reconcileFurnitureInventory(previous, [far])).toEqual([far]);
        expect(reconcileFurnitureInventory(previous, [])).toEqual([]);
    });

    it("ignores deleted furniture and retains missing manual entries without restoring missing AI furniture", () => {
        const removed = chair(0.4);
        const edited = { ...chair(0.7), edited: true as const };
        const styled = { ...chair(0.55), designDescription: "旧版人工款式" };
        const previous = { ...source([bound, styled, edited, chair(0.25)]), furniturePlanSource: "manual" as const,
            furnitureOmissions: [{ category: removed.category, relativePosition: removed.relativePosition, footprint: removed.symbol!.footprint }] };
        expect(reconcileFurnitureInventory(previous, [removed])).toEqual([bound, styled, edited]);
    });

    it("never fills a missing saved footprint by category alone when preserving inventory", () => {
        const unplaced = { ...bound, symbol: undefined, relativePosition: "左起 10%、上起 25%" };
        const other = { ...chair(0.72), relativePosition: "左起 80%、上起 25%" };
        expect(reconcileFurnitureInventory(source([unplaced]), [other], true)).toEqual([unplaced]);
        const matched = { ...chair(0.1), relativePosition: unplaced.relativePosition };
        expect(reconcileFurnitureInventory(source([unplaced]), [matched], true)).toEqual([{ ...unplaced, symbol: matched.symbol }]);
    });
});
