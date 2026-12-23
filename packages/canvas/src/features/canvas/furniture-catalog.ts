export type CanvasFurnitureCatalogItem = {
    id: string;
    name: string;
    type: string;
    group: string;
    variant: string;
    colorCodes?: string;
    styleTags?: string[];
    materialTags?: string[];
    colorTags?: string[];
    roomTags?: string[];
    functionTags?: string[];
    searchAliases?: string[];
    visualDescription?: string;
    productUrl?: string;
    widthM?: number;
    depthM?: number;
    heightM?: number;
    diameterM?: number;
    shape?: string;
    imageUrl: string;
};

export type CanvasFurnitureCatalog = {
    list(signal?: AbortSignal): Promise<CanvasFurnitureCatalogItem[]>;
    readImage(item: CanvasFurnitureCatalogItem, signal?: AbortSignal): Promise<Blob>;
};

export const furnitureGroups = ["sofa", "chair", "bench", "dining_table", "coffee_table", "desk", "bed", "storage", "lighting", "rug", "plant", "decor", "kitchen", "bath"] as const;
export const furnitureGroupLabels: Record<string, string> = {
    sofa: "沙发", chair: "椅子", bench: "长凳", dining_table: "餐桌", coffee_table: "茶几 / 边几", desk: "书桌", bed: "床具", storage: "收纳柜", lighting: "灯具", rug: "地毯", plant: "绿植", decor: "装饰", kitchen: "厨房", bath: "卫浴",
};
export const FURNITURE_SEARCH_RESULT_LIMIT = 12;

export function furnitureDimensions(item: Pick<CanvasFurnitureCatalogItem, "widthM" | "depthM" | "heightM" | "diameterM">) {
    const footprint = item.diameterM ? `直径 ${item.diameterM} m` : [item.widthM, item.depthM].filter((value): value is number => Boolean(value)).map((value) => `${value} m`).join(" × ");
    return [footprint, item.heightM ? `高 ${item.heightM} m` : ""].filter(Boolean).join(" · ");
}

export function furnitureImageUrl(item: CanvasFurnitureCatalogItem) {
    return item.imageUrl;
}

const furnitureKinds = [
    { names: ["休闲椅", "扶手椅", "沙发椅", "armchair", "easy chair", "lounge chair"], type: /armchair|easy chair|lounge chair/i, label: "休闲椅", group: "chair" },
    { names: ["脚凳", "footstool", "ottoman"], type: /footstool|ottoman/i, label: "脚凳", group: "bench" },
    { names: ["落地灯", "floor lamp"], type: /floor lamp/i, label: "落地灯", group: "lighting" },
    { names: ["台灯", "table lamp"], type: /table lamp/i, label: "台灯", group: "lighting" },
    { names: ["吊灯", "pendant lamp"], type: /pendant lamp/i, label: "吊灯", group: "lighting" },
    { names: ["茶几", "coffee table"], type: /coffee table/i, label: "茶几", group: "coffee_table" },
    { names: ["边几", "角几", "边桌", "side table", "end table"], type: /\b(?:side|end) table\b/i, label: "边几", group: "coffee_table" },
    { names: ["沙发", "sofa"], type: /sofa|chaise longue/i, label: "沙发", group: "sofa" },
    { names: ["电视柜", "电视机柜", "电视机矮柜", "电视矮柜", "电视组合柜", "tv cabinet", "tv bench", "tv unit", "tv stand", "tv storage", "media console"], type: /tv (cabinet|bench|unit|stand|storage)|media console/i, label: "电视柜", group: "storage" },
    { names: ["地毯", "rug"], type: /rug/i, label: "地毯", group: "rug" },
];
const featureAliases = [
    ["原木", "木色", "木质", "wood", "oak", "ash", "acacia", "bamboo", "pine", "birch"],
    ["藤", "藤编", "rattan", "wicker"], ["布艺", "织物", "fabric", "gunnared", "knisa", "hakebo", "hillared"],
    ["米色", "米白", "beige", "off white"], ["灰色", "浅灰", "grey", "gray"],
    ["白色", "white"], ["黑色", "black"], ["绿色", "green"], ["棕色", "brown"],
    ["皮革", "真皮", "leather"], ["金属", "metal", "steel", "aluminium"],
    ["圆形", "round", "circular"], ["长方形", "rectangular", "rect"],
    ["转角", "l形", "l型", "corner sofa", "sectional", "chaise longue"],
    ["直排", "straight sofa"], ["无扶手", "armless", "without armrests"],
    ["落地式", "落地电视柜", "freestanding", "with legs"], ["悬挂式", "壁挂式", "wall mounted", "wall hung"],
];
const normalizeSearch = (value: string) => value.toLocaleLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[-_/，、。；·]/g, " ");

function matchesFurnitureKind(item: Pick<CanvasFurnitureCatalogItem, "type">, kind: (typeof furnitureKinds)[number]) {
    const primaryType = item.type.split(/\s+with\s+/i)[0];
    const type = " " + normalizeSearch(primaryType).trim() + " ";
    return kind.type.test(primaryType) || kind.names.some((name) => /^[a-z]/i.test(name) ? type.includes(" " + normalizeSearch(name) + " ") : type.includes(name));
}

export function furnitureCategory(item: Pick<CanvasFurnitureCatalogItem, "type" | "group">) {
    return furnitureKinds.find((kind) => matchesFurnitureKind(item, kind))?.label || furnitureGroupLabels[item.group] || item.type;
}

export function furnitureGroup(item: Pick<CanvasFurnitureCatalogItem, "type" | "group">) {
    return furnitureKinds.find((kind) => matchesFurnitureKind(item, kind))?.group || item.group;
}

export function searchFurnitureCatalog(items: CanvasFurnitureCatalogItem[], options: { query: string; group?: string; preferences?: string[]; maxWidthM?: number; maxDepthM?: number }) {
    const query = normalizeSearch(options.query.trim());
    const kind = furnitureKinds.find((kind) => kind.names.some((name) => /^[a-z]/i.test(name) ? (" " + query + " ").includes(" " + normalizeSearch(name) + " ") : query.includes(name)));
    const preferences = normalizeSearch([options.query, ...(options.preferences || [])].join(" "));
    const tokens = preferences.split(/\s+/).filter(Boolean);
    const features = featureAliases.filter((aliases) => aliases.some((alias) => preferences.includes(alias)));
    const matches = items.flatMap((item) => {
        const itemKind = furnitureKinds.find((kind) => matchesFurnitureKind(item, kind));
        const group = itemKind?.group || item.group;
        if (options.group && group !== options.group) return [];
        if (kind && itemKind !== kind) return [];
        const width = item.widthM ?? item.diameterM;
        const depth = item.depthM ?? item.diameterM;
        if (options.maxWidthM !== undefined && (width === undefined || width > options.maxWidthM)) return [];
        if (options.maxDepthM !== undefined && (depth === undefined || depth > options.maxDepthM)) return [];
        const searchable = normalizeSearch([
            item.id, item.name, item.type, group, furnitureGroupLabels[group] || "", item.variant, item.shape || "", item.colorCodes || "",
            ...(item.styleTags || []), ...(item.materialTags || []), ...(item.colorTags || []), ...(item.roomTags || []), ...(item.functionTags || []), ...(item.searchAliases || []), item.visualDescription || "",
        ].join(" "));
        const matched = tokens.filter((token) => searchable.includes(token)).length;
        const featureMatches = features.filter((aliases) => aliases.some((alias) => searchable.includes(alias))).length;
        if (query && !kind && !options.group && !matched && !featureMatches) return [];
        const exact = query && [normalizeSearch(item.id), normalizeSearch(item.name)].includes(query);
        return [{ item, score: (exact ? 100 : 0) + featureMatches * 10 + matched, relaxed: Boolean(query && !searchable.includes(query)) }];
    });
    matches.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
    const seen = new Set<string>();
    const unique = matches.filter(({ item }) => {
        const key = JSON.stringify([item.name, item.type, item.variant, item.widthM, item.depthM, item.heightM, item.diameterM]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    return { totalMatches: unique.length, items: unique.slice(0, FURNITURE_SEARCH_RESULT_LIMIT).map(({ item }) => item), truncated: unique.length > FURNITURE_SEARCH_RESULT_LIMIT, rankedByCategory: Boolean(kind || options.group), relaxed: unique.some((item) => item.relaxed) };
}
