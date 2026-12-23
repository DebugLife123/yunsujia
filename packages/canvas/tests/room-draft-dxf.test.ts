import DxfParser, { type ILineEntity, type ILwpolylineEntity, type ITextEntity } from "dxf-parser";
import { describe, expect, it } from "vitest";
import { roomDraftDxf } from "../../../apps/canvas-demo/src/room-draft-dxf";
import { roomRectangle } from "../../../apps/canvas-demo/src/room-location";
import type { InteriorWorkflowRoom as Room } from "../../../apps/canvas-demo/src/interior-workflow-persistence";
import type { BirdseyeFurnitureMark } from "../../../apps/canvas-demo/src/whole-home-birdseye";

const image = { assetId: "plan", width: 800, height: 400 };
const points = roomRectangle({ x: 0, y: 0 }, { x: 1, y: 1 });
const room: Room = {
    id: "a", name: "客厅", type: "living", brief: "", referenceAssetIds: [],
    location: { points, floorPlanId: "plan", origin: "manual" },
    layoutAnalysis: {
        roomName: "客厅", roomType: "living", floorPlanId: "plan", points,
        camera: { start: { x: 0.5, y: 0.8 }, end: { x: 0.5, y: 0.2 }, origin: "manual" },
        structureEdges: [
            { kind: "wall", from: points[0], to: points[1] },
            { kind: "wall", from: points[1], to: points[0] },
            { kind: "door", from: { x: 0.5, y: 0 }, to: { x: 0.75, y: 0 } },
        ],
    },
    furniturePlan: [
        { category: "书桌", count: 1, relativePosition: "", symbol: {
            kind: "table", shape: "polygon", footprint: roomRectangle({ x: 0.25, y: 0.25 }, { x: 0.5, y: 0.5 }),
        } },
        { category: "椅子", count: 1, relativePosition: "中心约在选区左起 10%、上起 20%" },
        { category: "台灯", count: 1, relativePosition: "", symbol: {
            kind: "other", shape: "ellipse", footprint: roomRectangle({ x: 0.375, y: 0.25 }, { x: 0.5, y: 0.375 }),
        } },
    ],
};
const marks: BirdseyeFurnitureMark[] = [
    { id: "客厅 F01", name: "书桌", roomId: "a", sourceIndex: 0, point: { x: 0.375, y: 0.375 } },
    { id: "客厅 F02", name: "椅子", roomId: "a", sourceIndex: 1, point: { x: 0.1, y: 0.2 } },
    { id: "客厅 F03", name: "台灯", roomId: "a", sourceIndex: 2, point: { x: 0.4375, y: 0.3125 } },
];

describe("unscaled room sketch DXF", () => {
    it("preserves non-square image coordinates and mark IDs without creating footprints from points", () => {
        const dxf = new DxfParser().parseSync(roomDraftDxf([room], image, marks))!;
        expect(dxf.header.$INSUNITS).toBe(0);
        const furniture = dxf.entities.filter((entry) => entry.layer === "JYZ-FURNITURE");
        expect(furniture.map(({ type }) => type)).toEqual(["LWPOLYLINE", "ELLIPSE"]);
        const table = furniture[0] as ILwpolylineEntity;
        expect(table.shape).toBe(true);
        expect(table.vertices[0]).toMatchObject({ x: 200, y: 300 });
        expect(table.vertices[2]).toMatchObject({ x: 400, y: 200 });
        expect(furniture[1]).toMatchObject({ center: { x: 350, y: 275 }, axisRatio: 0.5 });
        expect(dxf.entities.find((entry) => entry.layer === "JYZ-CENTER")).toMatchObject({ type: "POINT", position: { x: 80, y: 320 } });
        const texts = dxf.entities.filter((entry) => entry.type === "TEXT").map((entry) => (entry as ITextEntity).text);
        expect(texts).toContain("客厅 F01 书桌");
        expect(texts).toContain("客厅 F02 椅子 仅中心");
        expect(texts.join(" ")).toContain("未标定");
    });

    it("cuts the door out of both copies of a shared wall and retains one copy of each segment", () => {
        const { entities } = new DxfParser().parseSync(roomDraftDxf([room], image, []))!;
        const walls = entities.filter(({ layer }) => layer === "JYZ-WALL") as ILineEntity[];
        expect(walls.map(({ vertices }) => vertices.map(({ x }) => x))).toEqual([[0, 400], [600, 800]]);
        expect(entities.filter(({ layer }) => layer === "JYZ-DOOR")).toHaveLength(1);
    });

    it("keeps room outlines separate from structural walls and ignores stale structures", () => {
        const { entities } = new DxfParser().parseSync(roomDraftDxf([{ ...room, name: "书房" }], image, []))!;
        expect(entities.some(({ layer }) => layer === "JYZ-ROOM")).toBe(true);
        expect(entities.some(({ layer }) => layer === "JYZ-WALL" || layer === "JYZ-DOOR")).toBe(false);
        expect(() => roomDraftDxf([room], { ...image, assetId: "other" }, [])).toThrow("没有可导出的房间");
    });
});
