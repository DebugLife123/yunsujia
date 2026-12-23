import { canvasFetch } from "./hosted";
import type { InteriorRoomFurniturePlan } from "./interior-workflow-persistence";

export type RoomFurnitureMatch = Omit<InteriorRoomFurniturePlan, "reference"> & {
    planMark?: string;
    reference?: { assetId: string; name: string; source: "manual" | "selected" | "catalog"; catalogId?: string; appearance?: string };
    issue?: string;
};

export type FurnitureMatchRequest = {
    requirements: string;
    floorPlan?: string;
    furniture: Array<{ slot: number; category: string; count: number | null; position: string; orientation?: string; appearance?: string }>;
    images: Array<{
        dataUrl: string;
        products: Array<{ id: string; description: string; category?: string; slots?: number[] }>;
    }>;
};

type MatchDecision = { slot: number; id?: string; status: "matched" | "missing" | "conflict"; detail?: string };

const furnitureCategoryAliases = [
    { key: "tv-cabinet", names: ["电视机柜", "电视机矮柜", "电视柜", "电视矮柜", "电视组合柜", "tv cabinet", "tv bench", "tv unit", "tv stand", "television cabinet", "television stand", "tv storage", "media console"] },
    { key: "side-table", names: ["边几", "角几", "边桌", "side table", "end table"] },
    { key: "coffee-table", names: ["茶几", "coffee table"] },
    { key: "armchair", names: ["休闲椅", "扶手椅", "单人椅", "沙发椅", "armchair", "easy chair", "lounge chair"] },
    { key: "bar-stool", names: ["吧凳", "酒吧凳", "吧椅", "bar stool", "bar chair", "counter stool"] },
    { key: "footstool", names: ["脚凳", "footstool", "ottoman"] },
    { key: "sofa", names: ["沙发", "sofa", "sectional", "chaise longue"] },
    { key: "dining-chair", names: ["餐椅", "dining chair"] },
    { key: "tv", names: ["电视机", "电视", "tv", "television"] },
    { key: "bedside-table", names: ["床头柜", "床边柜", "床边矮柜", "床头矮柜", "床侧矮柜", "bedside table", "nightstand"] },
    { key: "bed", names: ["床具", "双人床", "单人床", "床", "bed"] },
    { key: "rug", names: ["地毯", "rug"] },
    { key: "floor-lamp", names: ["落地灯", "floor lamp"] },
    { key: "table-lamp", names: ["台灯", "table lamp"] },
    { key: "pendant-lamp", names: ["吊灯", "pendant lamp"] },
];

export function furnitureCategoryKey(value: string, exact = false) {
    const normalized = value.toLocaleLowerCase().replace(/[-_/]/g, " ").trim();
    const words = " " + normalized.replace(/[^a-z0-9]+/g, " ").trim() + " ";
    return furnitureCategoryAliases.find(({ names }) => names.some((name) => {
        if (exact) return normalized === name;
        return /^[a-z]/.test(name) ? words.includes(" " + name + " ") : normalized.includes(name);
    }))?.key;
}

export function productFurnitureCategoryKey(type: string, group: string) {
    const primaryType = type.split(/\s+with\s+/i)[0].trim();
    return furnitureCategoryKey(primaryType) || ((!primaryType || primaryType === "家具") && (group === "sofa" || group === "rug") ? furnitureCategoryKey(group) : undefined);
}

const appearanceRequirements = [
    [/转角|l[型形]|corner sofa|sectional/i, /直排|straight sofa/i],
    [/无扶手|不带扶手|armless|without armrests/i, /有扶手|(?<!不)带扶手|with armrests/i],
    [/落地(?:式|柜|电视)|有柜脚|(?<!不)带柜脚|freestanding|with legs|with underframe/i, /悬空|悬挂|壁挂|wall[- ]mounted|wall[- ]hung|floating/i],
    [/(?<!椭)圆形|(?<!椭)圆桌|\bround\b|circular/i, /椭圆|oval/i, /长方形|矩形|长方桌|rectangular|\brect\b/i, /(?<!长)方形|(?<!长)方桌|square/i],
    [/黑色|black/i, /白色|white/i, /灰色|grey|gray/i, /米色|米白|beige/i],
];

export function canBindFurnitureByCategory(item: FurnitureMatchRequest["furniture"][number], requirements: string, description: string) {
    const key = furnitureCategoryKey(item.category);
    const specificRequirements = requirements.split(/[，。；、\n]/).filter((part) => furnitureCategoryKey(part) === key);
    const requested = [item.category, item.appearance, ...specificRequirements].filter(Boolean).join(" ");
    return appearanceRequirements.every((alternatives) => {
        const required = alternatives.filter((feature) => feature.test(requested));
        return !required.length || (required.length === 1 && required[0].test(description)
            && !alternatives.some((feature) => feature !== required[0] && feature.test(description)));
    });
}

export function parseFurnitureMatches(value: unknown, request: FurnitureMatchRequest): MatchDecision[] {
    if (!value || typeof value !== "object" || !("matches" in value) || !Array.isArray(value.matches)) {
        throw new Error("AI 未返回有效的家具匹配结果。");
    }
    const decisions = new Map<number, MatchDecision>();
    const duplicateSlots = new Set<number>();
    const allowed = new Map(request.furniture.map(({ slot }) => [slot, new Set<string>()]));
    for (const { products } of request.images) {
        for (const { id, slots } of products) {
            for (const slot of slots ?? allowed.keys()) allowed.get(slot)?.add(id);
        }
    }
    for (const item of value.matches) {
        if (!item || !allowed.has(item.slot)) continue;
        if (decisions.has(item.slot) || duplicateSlots.has(item.slot)) {
            decisions.delete(item.slot);
            duplicateSlots.add(item.slot);
            continue;
        }
        const detail = typeof item.detail === "string" ? item.detail.trim() : "";
        if (item.status === "matched" && typeof item.id === "string" && allowed.get(item.slot)?.has(item.id)) {
            decisions.set(item.slot, { slot: item.slot, id: item.id, status: "matched", detail });
        } else if (item.status === "missing" || item.status === "conflict") {
            decisions.set(item.slot, { slot: item.slot, status: item.status, detail });
        } else {
            decisions.set(item.slot, { slot: item.slot, status: "missing", detail: "AI 返回的家具图片不在该项的候选中。" });
        }
    }
    return request.furniture.map(({ slot }) => duplicateSlots.has(slot)
        ? { slot, status: "missing", detail: "AI 返回了重复的匹配项。" }
        : decisions.get(slot) || { slot, status: "missing", detail: "AI 未返回这件家具的匹配结果。" });
}

export async function requestFurnitureMatches(input: FurnitureMatchRequest, signal: AbortSignal) {
    const response = await canvasFetch("/api/ai/match-room-furniture", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input), signal,
    }).catch(() => {
        signal.throwIfAborted();
        throw new Error("无法连接 3100 的家具视觉匹配服务，请检查页面服务是否正在运行。");
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : "家具匹配服务返回 HTTP " + response.status + "。");
    if (!result) throw new Error("家具匹配服务未返回有效数据，请确认 3100 已加载当前版本。");
    return parseFurnitureMatches(result, input);
}

export function matchedFurniturePrompt(items: RoomFurnitureMatch[], referenceNumbers: ReadonlyMap<string, number>, numbered = false,
    { concise = false } = {}) {
    const lines = items.flatMap(({ category, reference, planMark }) => {
        const number = reference && referenceNumbers.get(reference.assetId);
        if (!reference || !number) return [];
        const label = planMark ? planMark + " " + category : category;
        if (concise) return [`- ${label}外观参考第${number}张。`];
        return [`- ${label}对应第 ${number} 张图的${reference.name}${reference.appearance ? `（${reference.appearance}）` : ""}。`];
    });
    return lines.length ? [
        concise ? "商品图仅用于外观、颜色和材质。忽略背景和展示道具。"
            : numbered ? "逐个家具编号使用指定商品图，同类家具也要分别匹配。商品图用于外观、颜色和材质，家具位置、数量、占地与朝向按平面布置。忽略商品图的背景和展示道具。"
            : "对应到房间提示词中保留的家具时，商品图仅用于外观。具体的修改要求优先，商品图的背景和展示道具忽略。",
        ...lines,
    ].join("\n") : "";
}
