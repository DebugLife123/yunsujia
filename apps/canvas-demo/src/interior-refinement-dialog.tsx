import { useMemo, useState } from "react";
import { Alert, Checkbox, Input, Modal, Select } from "antd";
import { Sparkles } from "lucide-react";
import type { CanvasProjectAsset } from "@infinite-canvas/core";
import type { CanvasNodeData, CanvasConnection } from "@infinite-canvas/core/canvas/types/canvas";
import { currentCandidate, matchesCandidateInput, type InteriorCandidate, type InteriorCandidateInputKeys } from "./interior-candidates";
import { refinementAssetIds } from "./interior-refinement";

type Props = { title: string; projectId: string; assets: CanvasProjectAsset[]; nodes: CanvasNodeData[]; connections: CanvasConnection[]; candidates: InteriorCandidate[]; inputKey: InteriorCandidateInputKeys; preferredSourceId?: string; preferredResultId?: string; excludedIds: Set<string>; error: string; onConfirm: (sourceId: string, resultId: string, note: string, manualConfirmed: boolean) => void; onCancel: () => void };

export function InteriorRefinementDialog({ title, projectId, assets, nodes, connections, candidates, inputKey, preferredSourceId, preferredResultId, excludedIds, error, onConfirm, onCancel }: Props) {
    const availableIds = new Set(assets.map((asset) => asset.assetId));
    const sources = candidates.filter((candidate) => currentCandidate([candidate], candidate.assetId, inputKey, availableIds));
    const [sourceId, setSourceId] = useState(preferredSourceId || sources.at(-1)?.assetId);
    const [resultId, setResultId] = useState(preferredResultId);
    const [note, setNote] = useState("");
    const [manualConfirmed, setManualConfirmed] = useState(false);
    const relatedIds = useMemo(() => sourceId ? refinementAssetIds(sourceId, nodes, connections) : new Set<string>(), [sourceId, nodes, connections]);
    const results = assets.filter((asset) => asset.kind === "IMAGE" && asset.projectId === projectId && asset.assetId !== sourceId && !excludedIds.has(asset.assetId)).sort((a, b) => Number(relatedIds.has(b.assetId)) - Number(relatedIds.has(a.assetId)));
    const selected = results.find((asset) => asset.assetId === resultId);
    const sourceValid = sources.some((source) => source.assetId === sourceId);
    const linked = resultId ? relatedIds.has(resultId) : false;
    return <Modal className="canvas-demo-modal canvas-overlay-modal" open title={<span className="canvas-demo-modal__title"><Sparkles className="size-4" />从画布加入候选 · {title}</span>} okText="加入候选" cancelText="取消" onCancel={onCancel} okButtonProps={{ disabled: !sourceValid || !selected || (!linked && !manualConfirmed) }} onOk={() => { if (sourceId && sourceValid && selected && (linked || manualConfirmed)) onConfirm(sourceId, selected.assetId, note.trim(), manualConfirmed); }}>
        <p className="mb-4 text-sm">选择精修来源和结果图片。加入后可与其他方案对比，不会自动采用。</p>
        {error ? <Alert className="mb-3" type="error" showIcon message={error} /> : null}
        <label className="mb-4 flex flex-col gap-2 text-sm">精修来源<Select aria-label="精修来源方案" value={sourceId} placeholder="选择当前条件下的来源方案" options={candidates.map((candidate, index) => ({ value: candidate.assetId, label: `方案 ${index + 1}${!matchesCandidateInput(candidate, inputKey) ? " · 条件已变化" : ""}`, disabled: !sources.includes(candidate) }))} onChange={(value) => { setSourceId(value); setResultId(undefined); setManualConfirmed(false); }} /></label>
        {!sourceValid ? <Alert className="mb-3" type="warning" showIcon message="先选择仍适用于当前设计条件的来源方案。" /> : null}
        <label className="mb-4 flex flex-col gap-2 text-sm">精修结果<Select aria-label="画布精修结果" showSearch optionFilterProp="label" value={resultId} placeholder="选择已保存的项目图片" options={results.map((asset) => ({ value: asset.assetId, label: `${asset.name}${relatedIds.has(asset.assetId) ? " · 已记录来源关系" : " · 需人工确认来源"}` }))} onChange={(value) => { setResultId(value); setManualConfirmed(false); }} /></label>
        {!results.length ? <Alert className="mb-3" type="info" message="尚无可加入的结果，请先在画布中精修并保存图片。" /> : null}
        {selected ? <img className="mb-3 max-h-64 w-full object-contain" src={selected.url} alt={selected.name} /> : null}
        {selected && !linked ? <Checkbox className="mb-3" checked={manualConfirmed} onChange={(event) => setManualConfirmed(event.target.checked)}>我确认此图片是所选来源的精修结果</Checkbox> : null}
        <label className="flex flex-col gap-2 text-sm">修改说明（可选）<Input.TextArea aria-label="精修修改说明" value={note} onChange={(event) => setNote(event.target.value)} placeholder="例如：调整沙发颜色，保留布局和机位" /></label>
    </Modal>;
}
