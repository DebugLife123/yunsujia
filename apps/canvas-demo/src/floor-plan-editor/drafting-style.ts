export const draftingLayers = {
    walls: { label: "墙体", cadName: "JYZ-WALL" },
    openings: { label: "门窗与开放口", cadName: "JYZ-OPENING" },
    furniture: { label: "家具", cadName: "JYZ-FURNITURE" },
    dimensions: { label: "尺寸标注", cadName: "JYZ-DIM" },
} as const;
export type DraftingLayer = keyof typeof draftingLayers;
export const draftingLayerIds = Object.keys(draftingLayers) as DraftingLayer[];

export const draftingLineTypes = {
    solid: { label: "实线", pattern: [] as number[] },
    dashed: { label: "虚线", pattern: [120, 60] },
    center: { label: "点划线", pattern: [200, 45, 30, 45] },
};
export const draftingLineweights = [0.13, 0.18, 0.25, 0.35, 0.5, 0.7] as const;
export type DraftingLineweight = (typeof draftingLineweights)[number];
export type DraftingLineType = keyof typeof draftingLineTypes | "symbol";
export type DraftingLayerStyle = { lineType: DraftingLineType; lineweight: DraftingLineweight };
export type DimensionStyle = { textMm: number; offsetMm: number; markerMm: number; marker: "tick" | "arrow" };
export type DraftingStyle = { layers: Record<DraftingLayer, DraftingLayerStyle>; dimensions: DimensionStyle };
export const paperFormats = { A4: [210, 297], A3: [297, 420] } as const;
export const paperScales = [25, 50, 75, 100, 150, 200] as const;
export type PaperSettings = { format: keyof typeof paperFormats; orientation: "portrait" | "landscape"; scale: (typeof paperScales)[number] };
export const paperInsets = { margin: 10, inset: 2, footer: 8 };

export function paperSize({ format, orientation }: PaperSettings) {
    const [short, long] = paperFormats[format];
    return orientation === "landscape" ? [long, short] : [short, long];
}

export const defaultDraftingStyle: DraftingStyle = {
    layers: {
        walls: { lineType: "solid", lineweight: 0.5 },
        openings: { lineType: "symbol", lineweight: 0.25 },
        furniture: { lineType: "solid", lineweight: 0.18 },
        dimensions: { lineType: "solid", lineweight: 0.18 },
    },
    dimensions: { textMm: 120, offsetMm: 150, markerMm: 60, marker: "tick" },
};

export function resolveDraftLineType(lineType: DraftingLineType, open = false) {
    return lineType === "symbol" ? open ? "dashed" : "solid" : lineType;
}

export function draftDash(lineType: DraftingLineType, mmPerPixel: number, open = false) {
    return draftingLineTypes[resolveDraftLineType(lineType, open)].pattern.map((length) => length / mmPerPixel);
}

// A nominal 96 dpi keeps lineweight readable while zooming. Lengths and dash pitches use model units.
export const lineweightPixels = (lineweight: number) => lineweight * 96 / 25.4;
