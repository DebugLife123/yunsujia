import type { FurnitureSymbol, PlanPath } from "./layout";

type Coordinate = [number, number];
export type FurnitureProfile = {
    id: string; label: string; symbol: FurnitureSymbol; widthMm: number; depthMm: number; paths: PlanPath[];
};

const path = (points: Coordinate[], closed = false): PlanPath => ({
    closed, points: points.map(([x, y]) => ({ x, y })),
});
const rect = (left: number, top: number, right: number, bottom: number) =>
    path([[left, top], [right, top], [right, bottom], [left, bottom]], true);
const outline = () => rect(-0.5, -0.5, 0.5, 0.5);
const oval = (x: number, y: number, rx: number, ry: number) => path(
    Array.from({ length: 48 }, (_, index): Coordinate => {
        const angle = index * Math.PI / 24;
        return [x + Math.cos(angle) * rx, y + Math.sin(angle) * ry];
    }), true,
);

// Coordinates describe the bounding box of each symbol, with its front toward positive Y.
export const furnitureProfiles: FurnitureProfile[] = [
    { id: "sofa-straight", label: "直排三人沙发", symbol: "sofa", widthMm: 2100, depthMm: 900, paths: [
        outline(), path([[-0.4, 0.41], [-0.4, -0.25], [0.4, -0.25], [0.4, 0.41]]),
        path([[-0.14, -0.25], [-0.14, 0.41]]), path([[0.14, -0.25], [0.14, 0.41]]),
        path([[-0.5, 0.41], [0.5, 0.41]]),
    ] },
    { id: "sofa-chaise", label: "贵妃位沙发", symbol: "sofa", widthMm: 2550, depthMm: 1550, paths: [
        path([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.08], [-0.14, 0.08], [-0.14, 0.5], [-0.5, 0.5]], true),
        path([[-0.41, 0.42], [-0.41, -0.34], [0.41, -0.34], [0.41, 0.08]]),
        path([[-0.14, -0.34], [-0.14, 0.08]]), path([[0.14, -0.34], [0.14, 0.08]]),
    ] },
    { id: "chair-dining", label: "餐椅", symbol: "chair", widthMm: 470, depthMm: 520, paths: [
        path([[-0.5, -0.5], [0.5, -0.5], [0.39, 0.5], [-0.39, 0.5]], true),
        path([[-0.47, -0.33], [0.47, -0.33]]), rect(-0.31, -0.24, 0.31, 0.40),
    ] },
    { id: "chair-lounge", label: "带扶手休闲椅", symbol: "chair", widthMm: 750, depthMm: 800, paths: [
        path([[-0.5, -0.31], [-0.37, -0.5], [0.37, -0.5], [0.5, -0.31], [0.5, 0.36], [0.35, 0.5], [-0.35, 0.5], [-0.5, 0.36]], true),
        rect(-0.34, -0.23, 0.34, 0.39), path([[-0.5, -0.23], [-0.34, -0.23]]), path([[0.34, -0.23], [0.5, -0.23]]),
    ] },
    { id: "bed-single", label: "单人床", symbol: "bed", widthMm: 1000, depthMm: 2050, paths: [
        outline(), rect(-0.35, -0.42, 0.35, -0.22), path([[-0.5, -0.15], [0.5, -0.15]]),
        rect(-0.42, -0.07, 0.42, 0.42),
    ] },
    { id: "bed-double", label: "双人床", symbol: "bed", widthMm: 1650, depthMm: 2100, paths: [
        outline(), rect(-0.42, -0.42, -0.04, -0.22), rect(0.04, -0.42, 0.42, -0.22),
        path([[-0.5, -0.14], [0.5, -0.14]]), rect(-0.44, -0.07, 0.44, 0.44),
    ] },
    { id: "table-dining", label: "长方餐桌", symbol: "table", widthMm: 1450, depthMm: 800, paths: [
        outline(), rect(-0.44, -0.42, 0.44, 0.42),
    ] },
    { id: "table-desk", label: "带侧柜书桌", symbol: "table", widthMm: 1200, depthMm: 600, paths: [
        outline(), rect(0.17, -0.41, 0.43, 0.44), path([[0.17, 0.14], [0.43, 0.14]]),
    ] },
    { id: "round-dining", label: "圆餐桌", symbol: "round", widthMm: 1100, depthMm: 1100, paths: [
        oval(0, 0, 0.5, 0.5), oval(0, 0, 0.43, 0.43),
    ] },
    { id: "round-coffee", label: "圆茶几", symbol: "round", widthMm: 650, depthMm: 650, paths: [
        oval(0, 0, 0.5, 0.5), oval(0, 0, 0.17, 0.17),
    ] },
    { id: "cabinet-wardrobe", label: "三门衣柜", symbol: "cabinet", widthMm: 1600, depthMm: 580, paths: [
        outline(), path([[-0.5, 0.38], [0.5, 0.38]]), path([[-0.17, -0.5], [-0.17, 0.38]]),
        path([[0.17, -0.5], [0.17, 0.38]]),
    ] },
    { id: "cabinet-low", label: "双门矮柜", symbol: "cabinet", widthMm: 1300, depthMm: 420, paths: [
        outline(), rect(-0.44, -0.37, 0.44, 0.42), path([[0, -0.37], [0, 0.42]]),
    ] },
];

const profilesById = new Map(furnitureProfiles.map((profile) => [profile.id, profile]));

export const furnitureProfile = (id: string | undefined) => id ? profilesById.get(id) : undefined;

export function furnitureProfileFromCadBlock(name: string | undefined) {
    return furnitureProfile(name?.match(/^JYZ_FURN_V1_([A-Z0-9-]+)_U\d+$/i)?.[1].toLowerCase());
}
