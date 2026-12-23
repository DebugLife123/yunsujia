import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Select } from "antd";
import { Upload } from "lucide-react";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import { getDxfRoomCandidates, getDxfViewBox, readDxfFloorPlan, type DxfFloorPlan, type DxfOutline } from "./dxf-floor-plan";
import type { DxfPreviewSize } from "./dxf-floor-plan-image";

type Props = {
    theme: CanvasTheme;
    plan?: DxfFloorPlan;
    onChange: (plan?: DxfFloorPlan) => void;
    addedCandidateIds?: string[];
    onAddRoom?: (candidate: DxfOutline) => void;
    onAdopt?: (layer: string | undefined, size: DxfPreviewSize) => Promise<void>;
    adoptedLayer?: string;
    busy?: boolean;
};

function outlinePath({ points, closed }: DxfOutline) {
    return `M${points.map(({ x, y }) => `${x},${y}`).join("L")}${closed ? "Z" : ""}`;
}

export function DxfFloorPlanPanel({ theme, plan, onChange, addedCandidateIds = [], onAddRoom, onAdopt, adoptedLayer, busy = false }: Props) {
    const inputRef = useRef<HTMLInputElement>(null);
    const previewRef = useRef<SVGSVGElement>(null);
    const onChangeRef = useRef(onChange);
    const requestRef = useRef(0);
    const requestController = useRef<AbortController>(null);
    const [reading, setReading] = useState(false);
    const [error, setError] = useState("");
    const [layer, setLayer] = useState<string>();
    const [selectedId, setSelectedId] = useState<string>();
    useEffect(() => () => { requestRef.current++; requestController.current?.abort(); }, []);
    useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
    useEffect(() => { setLayer(undefined); setSelectedId(undefined); }, [plan?.id]);
    const candidates = useMemo(() => plan ? getDxfRoomCandidates(plan) : [], [plan]);
    const visibleOutlines = useMemo(() => plan?.outlines.filter((outline) => !layer || outline.layer === layer) || [], [layer, plan]);
    const previewPath = useMemo(() => visibleOutlines.map(outlinePath).join(" "), [visibleOutlines]);
    const visibleCandidates = candidates.filter((candidate) => !layer || candidate.layer === layer);
    const addedIds = new Set(addedCandidateIds);
    const highlighted = visibleCandidates.filter(({ id }) => id === selectedId || addedIds.has(id));
    const readFile = async (file: File) => {
        const request = ++requestRef.current;
        requestController.current?.abort();
        const controller = new AbortController();
        requestController.current = controller;
        setReading(true); setError("");
        try {
            const next = await readDxfFloorPlan(file, controller.signal);
            if (request === requestRef.current) onChangeRef.current(next);
        } catch (cause) {
            if (request === requestRef.current) setError(cause instanceof Error ? cause.message : "CAD 读取失败");
        } finally { if (request === requestRef.current) setReading(false); }
    };
    const box = plan ? getDxfViewBox(plan) : undefined;
    const adopted = adoptedLayer !== undefined && adoptedLayer === (layer || "");
    return <div className="mt-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium">{onAddRoom ? "从 CAD 选择房间边界" : "导入 CAD 边界（可选）"}</h3>
            {!onAddRoom || onAdopt ? <div className="flex gap-2">
                <input ref={inputRef} type="file" accept=".dxf,.dwg" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void readFile(file); }} />
                <Button type="text" disabled={busy} loading={reading} icon={<Upload className="size-4" />} onClick={() => inputRef.current?.click()}>{plan ? "重新导入 CAD" : "导入 DWG / DXF"}</Button>
                {plan ? <Button type="text" disabled={reading || busy} onClick={() => onChange(undefined)}>移除 CAD</Button> : null}
            </div> : null}
        </div>
        {!onAddRoom || onAdopt ? <p className="text-sm" style={{ color: theme.node.muted }}>采用线稿后可用于房间定位和 2D 平面布置。DWG 通过本地转换服务读取。</p> : null}
        {error ? <Alert type="error" showIcon message={error} /> : null}
        {plan ? <>
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="min-w-0 break-all">{plan.fileName} · {candidates.length} 个闭合边界候选</span>
                <Select aria-label="筛选 CAD 图层" className="w-48" disabled={reading || busy} allowClear placeholder="全部图层" value={layer} options={[...new Set(plan.outlines.map((outline) => outline.layer))].map((value) => ({ value, label: value }))} onChange={setLayer} />
            </div>
            <svg ref={previewRef} role="img" aria-label="CAD 二维线稿预览" className="h-72 w-full" style={{ background: theme.canvas.background }} viewBox={box ? `${box.x} ${box.y} ${box.width} ${box.height}` : undefined}>
                <g transform="scale(1,-1)">
                    <path d={previewPath} fill="none" stroke={theme.node.muted} vectorEffect="non-scaling-stroke" />
                    {highlighted.map((outline) => <path key={outline.id} d={outlinePath(outline)} fill={theme.canvas.selectionFill}
                        stroke={outline.id === selectedId ? theme.node.activeStroke : theme.node.muted}
                        strokeWidth={outline.id === selectedId ? 2 : 1} vectorEffect="non-scaling-stroke" />)}
                </g>
            </svg>
            <p className="text-sm" style={{ color: theme.node.muted }}>预览支持二维直线、多段线、圆弧、圆、椭圆和图内块引用。请选择实际的房间边界，闭合线也可能来自家具或图框。</p>
            {plan.skippedEntities ? <Alert type="warning" showIcon message={`有 ${plan.skippedEntities} 个图元不支持预览，已跳过。`} /> : null}
            {onAdopt ? <div className="space-y-2">
                <p className="text-sm" style={{ color: theme.node.muted }}>请先核对线稿是否包含所需墙体和门窗。采用后只将当前可见图层保存为黑白 PNG，不会补画缺失内容。</p>
                <Button type="text" loading={busy} disabled={reading || adopted || !visibleOutlines.length} onClick={() => {
                    const preview = previewRef.current;
                    if (preview) void onAdopt(layer, { width: preview.clientWidth, height: preview.clientHeight, pixelRatio: window.devicePixelRatio || 1 });
                }}>{adopted ? "当前线稿已采用" : "采用当前线稿作为户型图"}</Button>
            </div> : null}
            {onAddRoom ? visibleCandidates.length ? <div className="max-h-72 space-y-1 overflow-auto">
                {visibleCandidates.map((candidate) => <div key={candidate.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <button type="button" className="min-w-0 flex-1 text-left text-sm hover:underline" aria-pressed={selectedId === candidate.id} onClick={() => setSelectedId(candidate.id)}>
                        边界 {candidates.indexOf(candidate) + 1} · {candidate.layer} · 面积 {candidate.area.toLocaleString(undefined, { maximumFractionDigits: 2 })} 图纸单位²
                    </button>
                    <Button type="text" disabled={busy || reading || addedIds.has(candidate.id)} onClick={() => { setSelectedId(candidate.id); onAddRoom(candidate); }}>{addedIds.has(candidate.id) ? "已加入" : "加入房间清单"}</Button>
                </div>)}
            </div> : <Alert type="info" message="当前图层没有闭合边界候选，可在画布左侧手动添加房间。" /> : null}
        </> : null}
    </div>;
}
