import type { RoomPerspective } from "./room-perspective";
import type { RoomFrame } from "./room-camera-frame";
import { roomLocationBounds, type RoomLocation, type RoomPoint } from "./room-location";

export function defaultGuideUnit(location: RoomLocation, image: RoomFrame) {
    const bounds = roomLocationBounds(location);
    return Math.min((bounds.right - bounds.left) * image.width, (bounds.bottom - bounds.top) * image.height) / 4;
}

// A guide-only pixels-per-metre estimate. No inferred measurements are
// written to a drawing. Count categories, not repeated copies of a symbol.
export function estimatedGuideScale(baseline: number, image: RoomFrame, edges: RoomPerspective["boundaries"],
    furniture: RoomPerspective["furniture"], items: { category: string }[]) {
    const length = (a: RoomPoint, b: RoomPoint) => Math.hypot((a.x - b.x) * image.width, (a.y - b.y) * image.height);
    const samples = new Map<string, number[]>();
    function record(label: string, unit: number) {
        if (!(unit > 0 && Number.isFinite(unit))) return;
        const group = samples.get(label) ?? [];
        group.push(unit);
        samples.set(label, group);
    }
    const washroom = furniture.some(p => p.fixture === "wc") && furniture.some(p => p.fixture === "vanity");
    // A partly traced door or cistern is a poor scale reference. A round
    // bowl, the cabinet under it and the enclosing shower have independent
    // observed outlines. Use them only if all three fit the same scale.
    function compactVanityScale() {
        if (!washroom) return;
        const bowls = furniture.filter(p => p.fixture === "basin" && p.shape === "ellipse" && p.footprint.length === 4
            && p.supportIndex !== undefined && !p.supportIndices);
        const screens = furniture.filter(p => p.screenPanels?.length === 3);
        if (bowls.length !== 1 || screens.length !== 1) return;
        const cabinet = furniture.find(p => p.guideIndex === bowls[0].supportIndex && p.fixture === "vanity");
        if (!cabinet || cabinet.footprint.length !== 4) return;
        const [a,b,c] = bowls[0].footprint;
        const diameter = length(a,b), unit = diameter / 0.4;
        const depth = Math.min(...cabinet.footprint.map((p,i) => length(p,cabinet.footprint[(i+1)%4])));
        const rails = screens[0].footprint;
        if (rails.length !== 8 || Math.abs(diameter-length(b,c)) > diameter * 0.04
            || depth < unit * 0.50 || depth > unit * 0.65 || unit < baseline * 1.75 || unit > baseline * 2.5) return;
        const x = rails.map(p => p.x*image.width), y = rails.map(p => p.y*image.height);
        if ([Math.max(...x)-Math.min(...x),Math.max(...y)-Math.min(...y)].every(v => v >= unit * 0.8 && v <= unit * 1.6))
            return { unit, sources:["圆形台盆","洗手台柜","淋浴隔断"] };
    }
    for (const edge of edges) {
        if (edge.kind === "door") record("门洞", length(edge.from, edge.to) / (washroom ? 0.8 : 0.9));
    }
    for (const part of furniture) {
        const { footprint: p, guideIndex, kind } = part;
        if (part.shape !== "polygon" || p.length !== 4 || guideIndex === undefined) continue;
        const name = items[guideIndex]?.category ?? "";
        if (/儿童|婴儿|榻榻米|折叠|沙发床|转角|异形|疑似|待定|待确认/.test(name)) continue;
        // Check the actual edges and diagonals in source pixels. Axis-aligned
        // bounding boxes inflate the footprint of a rotated item.
        const [a, b, c, d] = p.map((v, i) => length(v, p[(i + 1) % 4]));
        const diag = length(p[0], p[2]);
        if (Math.abs(a - c) > 0.07 * a || Math.abs(b - d) > 0.07 * b
            || Math.abs(diag - length(p[1], p[3])) > 0.05 * diag) continue;
        const long = Math.max(a + c, b + d) / 2, short = Math.min(a + c, b + d) / 2;
        if (kind === "bed" && short > 0.36 * long && short < 0.96 * long) record("床", long / 2.1);
        if (kind === "tall-cabinet" && /衣柜|衣橱/.test(name) && long > short * 1.55) record("衣柜", short / 0.6);
        if (part.fixture === "counter" && long > short * 1.45) record("厨房地柜", short / 0.6);
        if (part.fixture === "vanity" && long > short * 1.3) record("洗手台柜", short / 0.55);
        if (part.fixture === "tub" && long > short * 1.7) record("浴缸", long / 1.7);
        if (washroom && part.fixture === "wc" && part.backEdge !== undefined && short > long * 0.45 && short < long * 0.66)
            record("马桶", (short / 0.38 + long / 0.7) / 2);
        // Use the independent short and long edges of supported rectangular
        // inserts. Exclude square, single-burner and oversize appliances.
        if (part.supportIndex !== undefined && short > long * 0.51 && short < long * 0.69) {
            if (part.fixture === "hob" && !/单眼|单头/.test(name)) record("灶台", (short / 0.45 + long / 0.76) / 2);
            if (part.fixture === "sink") record("水槽", (short / 0.45 + long / 0.78) / 2);
        }
    }
    const estimates: number[] = [], sources: string[] = [];
    for (const [name, values] of samples) {
        const min = Math.min(...values), max = Math.max(...values);
        if (max > min * 1.18) continue;
        estimates.push((min + max) / 2);
        sources.push(name);
    }
    // Exclude a tiny false door at a column when both independent inserts
    // agree that the supposed doorway would be under 40 cm across.
    if (sources.length === 3 && ["门洞","水槽","灶台"].every(s => sources.includes(s))) {
        const door = sources.indexOf("门洞");
        const units = estimates.filter((_,i) => i !== door);
        if (Math.max(...units) <= Math.min(...units) * 1.08 && estimates[door] * 0.9 < Math.min(...units) * 0.4) {
            estimates.splice(door,1);
            sources.splice(door,1);
        }
    }
    if (estimates.length < 2 || Math.max(...estimates) > Math.min(...estimates) * 1.18) return compactVanityScale();
    estimates.sort((a, b) => a - b);
    const mid = Math.floor(estimates.length / 2);
    const unit = estimates.length % 2 ? estimates[mid] : (estimates[mid - 1] + estimates[mid]) / 2;
    // Avoid extreme estimates and insignificant changes to existing views.
    const ratio = unit / baseline;
    // A 4 m short side can substantially overstate a compact service room.
    // Allow the larger adjustment only for corroborated fixture sets.
    const compact = ["灶台", "水槽"].every(s => sources.includes(s)) && estimates.at(-1)! <= estimates[0] * 1.08
        || ["门洞", "马桶", "洗手台柜"].every(s => sources.includes(s));
    if (ratio > 1.75 && !compact) return compactVanityScale();
    if (!(ratio >= 0.65 && ratio <= 2.5) || Math.abs(ratio - 1) < 0.08) return;
    return { unit, sources };
}
