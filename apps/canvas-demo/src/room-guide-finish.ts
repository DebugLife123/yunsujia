import type { InteriorRoomFurniturePlan as Item } from "./interior-workflow-persistence";
import type { RoomFurnitureMatch } from "./room-furniture-matching";
import type { RoomPerspective } from "./room-perspective";
import { fixtureKind } from "./room-fixture-kind";

// Only local drawing cues. Never parse heights, seat counts or footprints
// from style prose, or write any of these hints back into saved symbols.
type WoodTone = "dark" | "light" | "natural";
export type GuideFinish = {
    woodArms?: WoodTone;
    woodSofaBase?: WoodTone;
    keepSofaClearance?: boolean;
    woodChairFrame?: WoodTone;
    beigeUpholstery?: boolean;
    slimLegs?: boolean;
    darkLegs?: boolean;
    lightTop?: boolean;
    woodTop?: WoodTone;
    whiteShade?: boolean;
    metalLampBase?: boolean;
    floating?: boolean;
    lightDoors?: boolean;
    paleUpholstery?: boolean;
    fridgeDoors?: "side-by-side" | "stacked";
    basinMount?: "under" | "above";
    twinSink?: true;
    hobRings?: 1 | 2;
};

// Use only explicit part descriptions. A finish cannot supply a new
// appliance, its orientation, or the counter on which it is installed.
function applianceFinish(category: string, description: string): GuideFinish | undefined {
    const fixture = fixtureKind(category);
    if (fixture !== "fridge" && fixture !== "sink" && fixture !== "basin" && fixture !== "hob") return;
    const text = (category + "，" + description).normalize("NFKC").replace(/\s/g, "");
    if (/不(?!锈钢)|非|取消|去掉|改为|禁止|待定|可能|未确认|待确认|未确定|待核|避免|[?/]|或/.test(text)) return;
    if (fixture === "fridge") {
        const pair = /对开(?:式)?门|双开(?:式)?门|左右(?:双|两)?开门|左右对开|side-by-side/i.test(text);
        const stacked = /上下(?:分区|分体|分层|开|两|双|式){0,2}门/.test(text)
            || /[双两]门/.test(text) && /上冷藏下冷冻|上冷冻下冷藏/.test(text);
        if (pair === stacked || /单门|三门|四门|多门|十字|法式|上下双开门/.test(text)) return;
        return { fridgeDoors: pair ? "side-by-side" : "stacked" };
    }
    if (fixture === "sink" || fixture === "basin") {
        const under = /台下(?:式|安装|盆|水槽|洗手盆|面盆|台盆|嵌入)|undermount/i.test(text);
        const above = /台上(?:式|安装|盆|水槽|洗手盆|面盆|台盆|放置)|vesselbasin/i.test(text);
        const twin = fixture === "sink" && /双槽|双水槽|双盆水槽/.test(text) && !/单槽|单盆/.test(text);
        if (under === above || /半嵌|台中|齐平|一体式/.test(text)) return twin ? { twinSink: true } : undefined;
        return { basinMount: under ? "under" : "above", ...(twin ? { twinSink: true } : {}) };
    }
    if (fixture === "hob") {
        if (/\d{2,}(?:眼|头|灶|炉头)/.test(text)) return;
        const single = /(?:单|一|1)(?:眼|头|灶|炉头)/.test(text);
        const double = /(?:双|两|二|2)(?:眼|头|灶|炉头)/.test(text);
        if (single === double || /[三四五多345](?:眼|头|灶|炉头)/.test(text)) return;
        return { hobRings: single ? 1 : 2 };
    }
}

export function guideFinish(item: Item, kind: NonNullable<Item["symbol"]>["kind"]) {
    if (item.reference) return;
    const text = item.designDescription?.trim() ?? "";
    const appliance = applianceFinish(item.category, text);
    if (appliance) return appliance;
    if (!text) return;
    if (/不(?!锈钢)|未|无须|取消|去掉|改为|避免|禁止|待定|可能|或|[?？]/.test(text)) return;
    const finish: GuideFinish = {};
    if (kind === "chair" || kind === "sofa") {
        // Arm material is not evidence of a matching wooden base or frame.
        const wood = /(深色|深棕色?|深|黑胡桃|浅色?|原)?(?:实木|木质|木制|木色|木)(?:的)?(扶手|底座|框架)/g;
        for (const [, shade, part] of text.matchAll(wood)) {
            const tone = /深|黑/.test(shade ?? "") ? "dark" : shade?.startsWith("浅") ? "light" : "natural";
            if (part === "扶手" && !/无扶手|无木|软包扶手|金属扶手|扶手.*扶手/.test(text)) finish.woodArms = tone;
            if (part === "底座" && kind === "sofa" && !/无|非|悬空|脚|腿|底座.*底座/.test(text)) finish.woodSofaBase = tone;
            if (part === "框架" && kind === "chair" && !/无木|非|金属|钢|框架.*框架/.test(text)) finish.woodChairFrame = tone;
        }
        const pale = /浅灰色?(?:的)?(?:布艺|织物|面料|坐垫|座面)/.test(text);
        const beige = /米色(?:的)?(?:皮质|皮革|布艺|织物|软包|面料|坐垫|座面)/.test(text);
        if (pale && !beige) {
            finish.paleUpholstery = true;
            if (kind === "sofa" && !finish.woodSofaBase && /脚|腿|悬空|离地|底座/.test(text)) finish.keepSofaClearance = true;
        }
        if (kind === "chair" && beige && !pale) finish.beigeUpholstery = true;
    }
    if (kind === "table" || kind === "side-table" || kind === "coffee-table") {
        if (!/无[台桌几]面|非白|非木|[台桌几]面.*[台桌几]面/.test(text)) {
            const wood = /(浅色?|深色?|深棕色?|黑胡桃|白橡|原)(?:实木|木纹|木质|木色|木)(?:的)?[台桌几]面/.exec(text);
            if (wood) finish.woodTop = /深|黑/.test(wood[1]) ? "dark" : wood[1] === "原" ? "natural" : "light";
            else if (/白色?(?:岩板|石材|大理石|哑光|简约)?[台桌几]面/.test(text)) finish.lightTop = true;
        }
        if (/(?:细(?:长)?金属|金属细|纤细|细)(?:桌|几)?腿/.test(text)
            && !/单柱|中央|独脚|底座|无腿|三脚|三条|三根/.test(text)) {
            finish.slimLegs = true;
            if (/(?:黑色?|深灰色?)(?:细金属|金属细|细)(?:桌|几)?腿/.test(text)) finish.darkLegs = true;
        }
    }
    if (kind === "other" && /台灯|桌灯|table lamp/i.test(item.category) && !/无灯|非白|非金属|灯罩.*灯罩|[灯底]座.*[灯底]座/.test(text)) {
        if (/白色?(?:半透明|磨砂|玻璃|布艺){0,2}灯罩/.test(text)) finish.whiteShade = true;
        if (/(?:金属|不锈钢|银色)(?:圆形)?(?:灯座|底座)/.test(text)) finish.metalLampBase = true;
    }
    if (kind === "tv-console" && /悬空|悬浮|壁挂(?:式)?(?:电视柜|柜)/.test(text) && !/落地|带腿/.test(text)) finish.floating = true;
    if (kind === "tv-console" || kind === "low-cabinet" || kind === "tall-cabinet") {
        if (/白色(?:哑光|烤漆|亮光|的|平板){0,2}(?:柜[门体]|面板)/.test(text)) finish.lightDoors = true;
    }
    return Object.keys(finish).length ? finish : undefined;
}

// Fresh AI drafts arrive after the first visibility pass. Use the original
// inventory indices, never the order of cropped or product-matched rows.
export function withMatchedFinishes(geometry: RoomPerspective, items: Item[], marks: { index: number; id: string }[],
    matches: RoomFurnitureMatch[]) {
    const labels = new Map(marks.map(m => [m.index, m.id]));
    let changed = false;
    const furniture = geometry.furniture.map(part => {
        if (part.guideIndex === undefined) return part;
        const item = items[part.guideIndex], id = labels.get(part.guideIndex);
        if (!id || !item || item.reference || (item.designDescription?.trim() && item.designDescriptionSource !== "ai")) return part;
        const match = matches.find(m => m.planMark === id && m.category === item.category);
        if (!match || !match.reference && !match.designDescription?.trim()) return part;
        const finish = match.reference ? undefined : guideFinish({ ...item, designDescription: match.designDescription }, part.kind);
        if (JSON.stringify(finish) === JSON.stringify(part.finish)) return part;
        changed = true;
        return { ...part, finish };
    });
    if (changed) return { ...geometry, furniture };
}
