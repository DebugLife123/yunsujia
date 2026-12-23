import { expect, test } from "vitest";
import { drawGuideFloor, guideFloorReach, guideSurfaces } from "../../../apps/canvas-demo/src/room-guide-surfaces";

test("bitmap finishes follow the room before whole-home defaults and keep unmentioned finishes", () => {
    const shared = "暖白色墙面，白色平顶，深胡桃木踢脚线，亮光地砖";
    expect(guideSurfaces(shared, "浅橡木哑光木地板沿图纸横向通铺")).toEqual({
        wall: "#f4eddf", ceiling: "#f9f9f7", skirting: "#74533c",
        floor: { color: "#d9bb94", pattern: "plank", glossy: false, alongY: false },
    });
    expect(guideSurfaces(shared, "无踢脚线，地板颜色待定")).toEqual({
        wall: "#f4eddf", ceiling: "#f9f9f7", skirting: null,
    });
    expect(guideSurfaces("奶油风", "白色平顶，地面用浅灰亮光瓷砖")).toEqual({
        ceiling: "#f9f9f7", floor: { color: "#d3d4d3", pattern: "tile", glossy: true },
    });
});

test("ambiguous, partial and furniture-only text cannot set finishes for the entire room", () => {
    for (const brief of ["深色木质扶手，白色电视柜靠墙，床头墙面用浅灰色", "窗框白色，墙面不要深灰色",
        "地砖或木地板", "地面用木地板，地面用瓷砖", "墙面浅灰色，墙面深灰色", "墙面和地面待定",
        "地板哑光和亮光待定", "墙面局部米色", "白色天花灯具"]) {
        expect(guideSurfaces("现代简约", brief)).toEqual({});
    }
    expect(guideSurfaces("", "浅橡木人字拼木地板").floor?.pattern).toBeUndefined();
    expect(guideSurfaces("客厅用木地板，浅灰色墙面。全屋白色平顶", "")).toEqual({ ceiling: "#f9f9f7" });
    expect(guideSurfaces("全屋风格：无踢脚线", "右侧墙面米色，地面上放白色花瓶")).toEqual({ skirting: null });
});

test("floor coverage stops at the room boundary except on rays into the verified extension", () => {
    const polygon = [{ x: -4, z: -1 }, { x: 4, z: -1 }, { x: 4, z: 4 }, { x: -4, z: 4 }];
    const distant = [{ x: -0.5, z: 6 }, { x: 0.5, z: 6 }];
    const reach = guideFloorReach(5, 4, 2, polygon, [distant]);
    expect([...reach]).toEqual([2, 2, 3, 2, 2]);
    expect(guideFloorReach(5, 4, 2, polygon.reverse(), [distant.reverse()])).toEqual(reach);
});

const width = 101, height = 80, focal = 45, eye = 1.55;
function render(x: number, y: number, dx: number, dy: number, glossy = false) {
    const data = new Uint8ClampedArray(width * height * 4).fill(225);
    const depth = new Float32Array(width * height);
    for (let row = 12; row < 52; row++) for (let col = 10; col < 30; col++) {
        const i = row * width + col;
        depth[i] = 1 / 5;
        data.fill(30, 4 * i, 4 * i + 3);
    }
    const before = depth.slice();
    drawGuideFloor({ data, width, height } as ImageData, depth, { pattern: "plank", glossy },
        { x, y, dx, dy, unit: 1, focal, eye, reach: new Float32Array(width).fill(6) });
    expect(depth).toEqual(before);
    return (col: number, row: number) => data.slice(4 * (row * width + col), 4 * (row * width + col + 1));
}

test("two opposing cameras see the same floor joint at the same plan point", () => {
    const z = eye * focal / (64.5 - height / 2);
    const front = render(1.3, 3.24 - z, 0, 1), back = render(1.3, 3.24 + z, 0, -1);
    expect(front(50, 64)).toEqual(back(50, 64));
    expect(front(50, 64)[0]).toBeLessThan(front(50, 65)[0]);
    expect(front(50, 44)[0]).toBe(225); // No receding joints beyond the supplied bounds.
});

test("gloss uses the visible surface's reflected height without covering foreground pixels", () => {
    const matte = render(0, 0, 1, 0), gloss = render(0, 0, 1, 0, true);
    expect(gloss(18, 50)).toEqual(new Uint8ClampedArray([30, 30, 30, 225]));
    expect(gloss(18, 68)[0]).toBeLessThan(matte(18, 68)[0]);
    expect(gloss(50, 68)).toEqual(matte(50, 68));
    expect(gloss(18, 11)).toEqual(matte(18, 11));
});
