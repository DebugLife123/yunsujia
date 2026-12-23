import { Alert, Button, Input, InputNumber, Segmented, Select } from "antd";
import { useState } from "react";
import { furniturePresets, planDistance, planEntityLabel, type FurnitureSymbol, type PlanDimensionAnchor, type PlanEntity, type PlanPoint } from "./layout";
import type { WallEndpoint } from "./wall-edit";
import { draftingLayerIds, draftingLayers, draftingLineTypes, draftingLineweights, paperFormats, paperScales, type DraftingLayer, type DraftingLayerStyle, type DraftingLineType, type DraftingStyle, type PaperSettings } from "./drafting-style";

export const furnitureOptions = Object.entries(furniturePresets).map(([value, item]) => ({ value, label: item.label }));

export function PlanNumber({ label, value, onCommit, min, suffix = "mm" }: {
    label: string; value: number; onCommit: (value: number) => void; min?: number; suffix?: string;
}) {
    const [edit, setEdit] = useState<{ value: number | null }>();
    return <label className="block space-y-1 text-xs">
        <span>{label}</span>
        <InputNumber size="small" className="w-full" aria-label={label} value={edit ? edit.value : Number(value.toFixed(2))} min={min} suffix={suffix}
            onChange={(value) => setEdit({ value })}
            onPressEnter={(event) => event.currentTarget.blur()}
            onBlur={() => {
                if (typeof edit?.value === "number" && Number.isFinite(edit.value) && (min === undefined || edit.value >= min) && edit.value !== Number(value.toFixed(2))) onCommit(edit.value);
                setEdit(undefined);
            }} />
    </label>;
}

export function WallMoveFields({ onMove }: { onMove: (x: number, y: number) => boolean }) {
    const [x, setX] = useState(0);
    const [y, setY] = useState(0);
    return <form className="space-y-2" onSubmit={(event) => {
        event.preventDefault();
        if ((x || y) && onMove(x, y)) { setX(0); setY(0); }
    }}>
        <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs">
                <span>横向位移</span>
                <InputNumber aria-label="横向位移" size="small" className="w-full" value={x} suffix="mm" onChange={(value) => setX(value ?? 0)} />
            </label>
            <label className="space-y-1 text-xs">
                <span>纵向位移</span>
                <InputNumber aria-label="纵向位移" size="small" className="w-full" value={y} suffix="mm" onChange={(value) => setY(value ?? 0)} />
            </label>
        </div>
        <Button size="small" type="text" htmlType="submit" disabled={!x && !y}>移动整墙</Button>
    </form>;
}

const draftingLayerOptions = draftingLayerIds.map((value) => ({ value, label: draftingLayers[value].label }));
const draftingLineOptions: { value: DraftingLineType; label: string }[] = Object.entries(draftingLineTypes)
    .map(([value, { label }]) => ({ value: value as keyof typeof draftingLineTypes, label }));
const draftingWeightOptions = draftingLineweights.map((value) => ({ value, label: `${value.toFixed(2)} mm` }));

export function DraftingFields({ style, onChange }: { style: DraftingStyle; onChange: (style: DraftingStyle) => void }) {
    const [layer, setLayer] = useState<DraftingLayer>("walls");
    const changeLayer = (patch: Partial<DraftingLayerStyle>) =>
        onChange({ ...style, layers: { ...style.layers, [layer]: { ...style.layers[layer], ...patch } } });
    return <div className="w-64 max-w-[75vw] space-y-3">
        <Select size="small" className="w-full" aria-label="出图图层" value={layer} onChange={setLayer} options={draftingLayerOptions} />
        <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1 text-xs">
                <span>线型</span>
                <Select size="small" className="w-full" aria-label="线型" value={style.layers[layer].lineType}
                    options={layer === "openings" ? [{ value: "symbol", label: "按图例" }, ...draftingLineOptions] : draftingLineOptions}
                    onChange={(lineType) => changeLayer({ lineType })} />
            </div>
            <div className="space-y-1 text-xs">
                <span>线宽</span>
                <Select size="small" className="w-full" aria-label="线宽" value={style.layers[layer].lineweight}
                    options={draftingWeightOptions} onChange={(lineweight) => changeLayer({ lineweight })} />
            </div>
        </div>
        {layer === "dimensions" ? <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
                <PlanNumber label="字高" min={1} value={style.dimensions.textMm}
                    onCommit={(textMm) => onChange({ ...style, dimensions: { ...style.dimensions, textMm } })} />
                <PlanNumber label="标注线偏移" min={0} value={style.dimensions.offsetMm}
                    onCommit={(offsetMm) => onChange({ ...style, dimensions: { ...style.dimensions, offsetMm } })} />
                <PlanNumber label="端点大小" min={1} value={style.dimensions.markerMm}
                    onCommit={(markerMm) => onChange({ ...style, dimensions: { ...style.dimensions, markerMm } })} />
                <div className="space-y-1 text-xs">
                    <span>端点样式</span>
                    <Select size="small" className="w-full" aria-label="端点样式" value={style.dimensions.marker}
                        options={[{ value: "tick", label: "斜线" }, { value: "arrow", label: "实心箭头" }]}
                        onChange={(marker) => onChange({ ...style, dimensions: { ...style.dimensions, marker } })} />
                </div>
            </div>
            <p className="text-xs">标注尺寸以模型空间的毫米为单位。</p>
        </div> : null}
    </div>;
}

const defaultPaper: PaperSettings = { format: "A3", orientation: "landscape", scale: 50 };
export function PaperExportFields({ busy, onExport }: { busy: boolean; onExport: (format: "dwg" | "pdf", settings: PaperSettings) => void }) {
    const [settings, setSettings] = useState(defaultPaper);
    return <div className="w-52 max-w-[75vw] space-y-3">
        <div className="grid grid-cols-2 gap-2">
            <Select<PaperSettings["format"]> size="small" aria-label="纸幅" value={settings.format} disabled={busy}
                options={(Object.keys(paperFormats) as PaperSettings["format"][]).map((value) => ({ value, label: value }))}
                onChange={(format) => setSettings({ ...settings, format })} />
            <Select<PaperSettings["orientation"]> size="small" aria-label="纸张方向" value={settings.orientation} disabled={busy}
                options={[{ value: "landscape", label: "横向" }, { value: "portrait", label: "纵向" }]}
                onChange={(orientation) => setSettings({ ...settings, orientation })} />
        </div>
        <Select<PaperSettings["scale"]> size="small" className="w-full" aria-label="出图比例" value={settings.scale} disabled={busy}
            options={paperScales.map((value) => ({ value, label: `1:${value}` }))}
            onChange={(scale) => setSettings({ ...settings, scale })} />
        <div className="flex flex-wrap gap-1">
            <Button size="small" type="primary" disabled={busy} onClick={() => onExport("pdf", settings)}>下载 PDF</Button>
            <Button size="small" type="text" disabled={busy} onClick={() => onExport("dwg", settings)}>下载 DWG</Button>
        </div>
    </div>;
}

export type WallCommand = "split" | "extend" | "offset" | "join-l" | "join-t" | "split-crossing";
const wallCommands: { value: WallCommand; label: string }[] = [
    { value: "split", label: "断墙" }, { value: "extend", label: "延伸" }, { value: "offset", label: "平行偏移" },
    { value: "join-l", label: "L 角接合" }, { value: "join-t", label: "T 接合" }, { value: "split-crossing", label: "十字拆分" },
];
export function WallCommandFields({ command, distance, endpoint, targetWallId, targetWalls, targetEndpoint, targetError, onCommand, onDistance, onEndpoint, onTargetWall, onTargetEndpoint, onApply }: {
    command?: WallCommand; distance: number | null; endpoint: WallEndpoint; targetWallId?: string;
    targetWalls: { value: string; label: string }[]; targetEndpoint: WallEndpoint; targetError?: string;
    onCommand: (command?: WallCommand) => void; onDistance: (distance: number | null) => void;
    onEndpoint: (endpoint: WallEndpoint) => void; onTargetWall: (wallId?: string) => void;
    onTargetEndpoint: (endpoint: WallEndpoint) => void; onApply: (copy: boolean) => void;
}) {
    return <div className="space-y-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="墙体命令">
            {wallCommands.map(({ value, label }) => <Button key={value} size="small" type={command === value ? "default" : "text"}
                aria-pressed={command === value} htmlType="button" onClick={() => onCommand(command === value ? undefined : value)}>{label}</Button>)}
        </div>
        {command ? <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); onApply(false); }}>
            {command === "join-l" || command === "join-t" || command === "split-crossing" ? <>
                {command !== "split-crossing" ? <Segmented block size="small" aria-label="当前墙接合端" value={endpoint}
                    onChange={(value) => onEndpoint(value as WallEndpoint)}
                    options={[{ value: "start", label: "接合起点" }, { value: "end", label: "接合终点" }]} /> : null}
                <Select size="small" className="w-full" aria-label="目标墙段" placeholder="选择目标墙段" allowClear
                    value={targetWallId} options={targetWalls} onChange={onTargetWall} />
                {command === "join-l" ? <Segmented block size="small" aria-label="目标墙接合端" value={targetEndpoint}
                    onChange={(value) => onTargetEndpoint(value as WallEndpoint)}
                    options={[{ value: "start", label: "目标起点" }, { value: "end", label: "目标终点" }]} /> : null}
                {targetError ? <Alert type="warning" showIcon message={targetError} /> : null}
                <Button size="small" type="text" htmlType="submit" disabled={!targetWallId || Boolean(targetError)}>
                    {command === "split-crossing" ? "在交点拆分两墙" : command === "join-l" ? "修整 L 形转角" : "修整 T 形接头"}
                </Button>
            </> : null}
            {command === "extend" ? <Segmented block size="small" aria-label="延伸墙端" value={endpoint} onChange={onEndpoint}
                options={[{ value: "start", label: "延伸起点" }, { value: "end", label: "延伸终点" }]} /> : null}
            {command === "split" || command === "extend" || command === "offset" ? <>
                <InputNumber className="w-full" size="small" suffix="mm" value={distance} onChange={onDistance}
                    min={command === "offset" ? undefined : 1} aria-label="墙体命令距离"
                    placeholder={command === "split" ? "距起点" : command === "extend" ? "延伸距离" : "偏移距离（正右、负左）"} />
                <div className="flex flex-wrap gap-1">
                    <Button size="small" type="text" htmlType="submit" disabled={!distance}>
                        {command === "split" ? "按距离断开" : command === "extend" ? "按距离延伸" : "偏移原墙"}
                    </Button>
                    {command === "offset" ? <Button size="small" type="text" htmlType="button" disabled={!distance} onClick={() => onApply(true)}>复制墙段</Button> : null}
                </div>
            </> : null}
            <Button size="small" type="text" htmlType="button" onClick={() => onCommand(undefined)}>取消</Button>
        </form> : null}
    </div>;
}

export function EntityProperties({ entity, unit, dimensionSourceLabel, dimensionOffsetMm, onSelectChain, onChange }: {
    entity: PlanEntity; unit: number; dimensionSourceLabel: (anchor: PlanDimensionAnchor) => string; dimensionOffsetMm: number;
    onSelectChain: (chainId: string) => void; onChange: (entity: PlanEntity) => void;
}) {
    const isCircle = entity.kind === "furniture" && entity.symbol === "round" && !entity.cadPaths;
    const chainId = entity.kind === "dimension" ? entity.chainId : undefined;
    const pointInputs = (point: PlanPoint, label: string, change: (point: PlanPoint) => void) => <div className="grid grid-cols-2 gap-2">
        <PlanNumber label={`${label} X`} value={point.x * unit} onCommit={(x) => change({ ...point, x: x / unit })} />
        <PlanNumber label={`${label} Y`} value={point.y * unit} onCommit={(y) => change({ ...point, y: y / unit })} />
    </div>;
    return <div className="space-y-2">
        <h3 className="text-xs font-semibold">{planEntityLabel[entity.kind]}属性</h3>
        {entity.kind === "dimension" ? <div className="space-y-1">
            <PlanNumber label="标注偏移（负值换侧）" value={entity.offsetMm ?? dimensionOffsetMm}
                onCommit={(offsetMm) => onChange({ ...entity, offsetMm })} />
            <div className="flex flex-wrap gap-1">
                {entity.offsetMm !== undefined ? <Button size="small" type="text"
                    onClick={() => onChange({ ...entity, offsetMm: undefined })}>恢复图层偏移</Button> : null}
                {chainId ? <Button size="small" type="text" onClick={() => onSelectChain(chainId)}>选择整组</Button> : null}
            </div>
        </div> : null}
        {entity.kind === "furniture" ? <>
            <label className="block space-y-1 text-xs">
                <span>名称</span>
                <Input key={entity.name} size="small" defaultValue={entity.name} aria-label="家具名称" onPressEnter={(event) => event.currentTarget.blur()}
                    onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== entity.name) onChange({ ...entity, name }); else event.target.value = entity.name; }} />
            </label>
            {entity.cadPaths ? <Select size="small" className="w-full" aria-label="家具品类" value={entity.symbol} options={furnitureOptions}
                onChange={(symbol: FurnitureSymbol) => onChange({
                    ...entity, symbol,
                    name: entity.name === furniturePresets[entity.symbol].label ? furniturePresets[symbol].label : entity.name,
                })} /> : null}
            {entity.product ? <p className="text-xs">货号 {entity.product.catalogId}</p> : null}
            {pointInputs(entity.center, "中心", (center) => onChange({ ...entity, center }))}
            <div className="grid grid-cols-2 gap-2">
                <PlanNumber label={isCircle ? "直径" : "宽度"} min={1} value={entity.widthMm}
                    onCommit={(widthMm) => onChange({ ...entity, widthMm, ...(isCircle ? { depthMm: widthMm } : {}) })} />
                {isCircle ? null : <PlanNumber label="深度" min={1} value={entity.depthMm} onCommit={(depthMm) => onChange({ ...entity, depthMm })} />}
            </div>
            <PlanNumber label="旋转角度" suffix="°" value={entity.angle} onCommit={(angle) => onChange({ ...entity, angle: ((angle % 360) + 360) % 360 })} />
            {entity.cadPaths ? <div className="grid grid-cols-2 gap-2">
                <PlanNumber label="插入点 X" value={(entity.insertionPoint?.x ?? 0) * entity.widthMm}
                    onCommit={(x) => onChange({ ...entity, insertionPoint: { x: x / entity.widthMm, y: entity.insertionPoint?.y ?? 0 } })} />
                <PlanNumber label="插入点 Y" value={(entity.insertionPoint?.y ?? 0) * entity.depthMm}
                    onCommit={(y) => onChange({ ...entity, insertionPoint: { x: entity.insertionPoint?.x ?? 0, y: y / entity.depthMm } })} />
                <p className="col-span-2 text-xs">以家具中心为原点，Y 正方向为家具正面。</p>
            </div> : null}
        </> : entity.kind === "dimension" && (entity.anchors?.start || entity.anchors?.end) ? <>
            {entity.sourceMissing ? <Alert type="warning" showIcon message="关联来源已失效，可转为普通尺寸继续编辑。" />
                : <p className="text-sm tabular-nums">{Math.round(planDistance(entity.start, entity.end) * unit)} mm</p>}
            <p className="text-xs">起点 · {entity.anchors?.start ? dimensionSourceLabel(entity.anchors.start) : "自由点"}</p>
            <p className="text-xs">终点 · {entity.anchors?.end ? dimensionSourceLabel(entity.anchors.end) : "自由点"}</p>
            <Button size="small" type="text" onClick={() => onChange({ ...entity, anchors: {}, sourceMissing: undefined })}>转为普通尺寸</Button>
        </> : entity.kind === "wall" || entity.kind === "dimension" ? <>
            {pointInputs(entity.start, "起点", (start) => onChange({ ...entity, start }))}
            {pointInputs(entity.end, "终点", (end) => onChange({ ...entity, end }))}
            <PlanNumber label="长度" min={1} value={planDistance(entity.start, entity.end) * unit} onCommit={(length) => {
                const ratio = length / (planDistance(entity.start, entity.end) * unit);
                onChange({ ...entity, end: { x: entity.start.x + (entity.end.x - entity.start.x) * ratio, y: entity.start.y + (entity.end.y - entity.start.y) * ratio } });
            }} />
            {entity.kind === "wall" ? <PlanNumber label="墙厚" min={1} value={entity.thicknessMm} onCommit={(thicknessMm) => onChange({ ...entity, thicknessMm })} /> : null}
        </> : <>
            <Select size="small" className="w-full" aria-label="开口类型" value={entity.kind}
                options={([{ value: "door", label: "门" }, { value: "window", label: "窗" }, { value: "open", label: "开放口" }] as const).map((item) => ({ ...item }))}
                onChange={(kind: "door" | "window" | "open") => onChange({ ...entity, kind })} />
            <PlanNumber label="距墙起点" min={0} value={entity.offsetMm} onCommit={(offsetMm) => onChange({ ...entity, offsetMm })} />
            <PlanNumber label="开口宽度" min={1} value={entity.widthMm} onCommit={(widthMm) => onChange({ ...entity, widthMm })} />
            {entity.kind === "door" ? <>
                <Segmented size="small" block aria-label="门轴位置" value={entity.hinge}
                    options={[{ value: "start", label: "起点铰链" }, { value: "end", label: "终点铰链" }]}
                    onChange={(hinge: "start" | "end") => onChange({ ...entity, hinge })} />
                <Button type="text" size="small" onClick={() => onChange({ ...entity, swing: entity.swing === 1 ? -1 : 1 })}>翻转开门方向</Button>
            </> : null}
        </>}
    </div>;
}
