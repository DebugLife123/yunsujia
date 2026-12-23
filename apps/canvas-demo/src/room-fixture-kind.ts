// Derived from the inventory name only. Preserve the original symbol and F number.
export type FixtureKind = "counter" | "vanity" | "sink" | "basin" | "hob" | "fridge" | "wc" | "tub" | "screen";

export function fixtureKind(name: string): FixtureKind | undefined {
    const key = name.trim().toLowerCase();
    if (/疑似|待定|未确认|不明|待核|待确认|可能|或|[?？]|预留|镜柜|吊柜|上柜|边柜|冰箱柜|冰箱位|冰箱上|水箱$|马桶盖|龙头$|油烟机/.test(key)) return;
    if (/洗手台柜|洗漱台柜|洗手台面|洗漱台面|台盆柜|浴室柜|洗手盆柜|洗脸盆柜|盥洗柜|洗面柜|vanity/.test(key)) return "vanity";
    if (/厨房地柜|橱柜地柜|厨房下柜|厨房底柜|厨房台面|厨房操作台|水槽柜|灶台柜|地橱|橱柜底柜|kitchen base cabinet/.test(key)) return "counter";
    if (/淋浴.*(?:玻璃隔断|玻璃屏|隔断|挡水玻璃)|玻璃淋浴隔断|shower (?:screen|partition)/.test(key)) return "screen";
    if (/冰箱|冰柜|refrigerator|fridge/.test(key)) return "fridge";
    if (/洗手台|洗漱台|台[上下]?盆|面盆|洗手盆|洗脸盆|盥洗盆|洗面盆|洗面台|washbasin|wash basin|bathroom sink/.test(key)) return "basin";
    if (/水槽|洗菜池|洗碗池|洗菜盆|厨房水池|kitchen sink|^sink$/.test(key)) return "sink";
    if (/灶台|炉灶|燃气灶|电磁灶|灶具|煤气灶|[单双两一二][眼头]灶|cooktop|stovetop|\bhob\b/.test(key)) return "hob";
    if (/马桶|坐便器|座便器|坐厕|\btoilet\b|^wc$/.test(key)) return "wc";
    if (/浴缸|浴盆|bathtub|bath tub/.test(key)) return "tub";
}

export function fixtureSymbolKind(fixture: FixtureKind) {
    return fixture === "fridge" ? "tall-cabinet" : fixture === "counter" || fixture === "vanity" ? "low-cabinet" : "other";
}
