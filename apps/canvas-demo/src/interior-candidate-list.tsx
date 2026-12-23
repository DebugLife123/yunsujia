import { useState } from "react";
import { Button, Image, Modal, Popconfirm, Select } from "antd";
import { Columns2 } from "lucide-react";
import type { CanvasProjectAsset } from "@infinite-canvas/core";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import { matchesCandidateInput, perspectiveRenderLabel, type InteriorCandidate, type InteriorCandidateInputKeys } from "./interior-candidates";
import type { RoomFurnitureMatch } from "./room-furniture-matching";

export type GenerationEvidenceReference = { id: string; label: string; url?: string };

export function InteriorGenerationEvidence({ references, furnitureMatches, geometryEvidence, prompt, theme }: {
    references?: GenerationEvidenceReference[];
    furnitureMatches?: RoomFurnitureMatch[];
    prompt: string;
    geometryEvidence?: string;
    theme: CanvasTheme;
}) {
    const referenceNumbers = new Map<string, number>(references?.map(({ id }, index) => [id, index + 1]));
    return <>
        {references?.length ? <ol aria-label="参考图顺序" className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {references.map(({ id, label, url }, index) => <li key={`${index}:${id}`} className="min-w-0">
                {url ? <Image src={url} alt={label} decoding="async" width="100%" classNames={{ image: "aspect-[4/3] object-contain" }} /> : <p>图片已不可用</p>}
                <p className="mt-1 break-words text-xs" style={{ color: theme.node.muted }}>第{index + 1}张 · {label}</p>
            </li>)}
        </ol> : null}
        {furnitureMatches?.length ? <ul aria-label="家具与参考图对应关系" className="mt-3 space-y-1 text-xs">
            {furnitureMatches.map((item, index) => {
                const number = item.reference ? referenceNumbers.get(item.reference.assetId) : undefined;
                return <li key={index} className="break-words">
                    <span className="font-medium">{item.planMark && item.planMark + " "}{item.category}{item.count === null ? "" : ` × ${item.count}`}</span>
                    <span style={{ color: theme.node.muted }}> · {item.reference
                        ? `${number ? `第${number}张 · ` : ""}${item.reference.source === "catalog" ? "家具库补图 · " : ""}${item.reference.name}`
                        : item.issue || "缺少匹配的商品图"}</span>
                    {item.planMark ? item.designDescription && <p>{item.designDescriptionSource === "ai" ? "AI 建议 · " : ""}{item.designDescription}</p> : item.appearance || item.relativePosition || item.orientation ? <details style={{ color: theme.node.muted }}>
                        <summary className="cursor-pointer">家具详情</summary>
                        <p>{[item.appearance, item.relativePosition, item.orientation].filter(Boolean).join(" · ")}</p>
                    </details> : null}
                </li>;
            })}
        </ul> : null}
        {geometryEvidence ? <details className="mt-3 text-xs">
            <summary className="cursor-pointer">查看平面尺寸与机位依据</summary>
            <p className="mt-2 whitespace-pre-wrap break-words">{geometryEvidence}</p>
        </details> : null}
        {prompt ? <section className="mt-3 text-xs" aria-label="生图提示词">
            <p className="font-medium">生图提示词</p>
            <p className="mt-2 whitespace-pre-wrap break-words">{prompt}</p>
        </section> : null}
    </>;
}

type Props = { candidates: InteriorCandidate[]; assets: CanvasProjectAsset[]; inputKey: InteriorCandidateInputKeys; adoptedId?: string; busy: boolean; theme: CanvasTheme; onAdopt: (candidate: InteriorCandidate) => void; onRefine: (candidate: InteriorCandidate) => void; onUnadopt: () => void; removalReason: (assetId: string) => string | undefined; onRemove: (assetId: string) => Promise<void> };

export function InteriorCandidateList({ candidates, assets, inputKey, adoptedId, busy, theme, onAdopt, onRefine, onUnadopt, removalReason, onRemove }: Props) {
    const [comparison, setComparison] = useState<[string, string] | null>(null);
    const findAsset = (id: string) => assets.find((asset) => asset.assetId === id);
    const isAdopted = (candidate: InteriorCandidate) => candidate.assetId === adoptedId && matchesCandidateInput(candidate, inputKey) && Boolean(findAsset(candidate.assetId)) && candidate.sourceAssetIds.every((id) => Boolean(findAsset(id)));
    const options = candidates.map((candidate, index) => ({ value: candidate.assetId, label: `${candidate.designVariant?.name || `方案 ${index + 1}`}${isAdopted(candidate) ? " · 已采用" : ""}`, disabled: !findAsset(candidate.assetId) }));
    if (!candidates.length) return <p className="mt-3 text-xs" style={{ color: theme.node.muted }}>生成后预览、比较并采用方案。</p>;
    return <>
        <div className="mt-3 grid grid-cols-2 gap-2.5">{candidates.map((candidate, index) => {
            const asset = findAsset(candidate.assetId);
            const current = matchesCandidateInput(candidate, inputKey);
            const sourcesAvailable = candidate.sourceAssetIds.every((id) => Boolean(findAsset(id)));
            const adopted = isAdopted(candidate);
            const removeReason = removalReason(candidate.assetId);
            return <div key={candidate.assetId} className="min-w-0">
                {candidate.designVariant ? <p className="mb-1 break-words text-xs font-medium">{candidate.designVariant.name} · {candidate.designVariant.style}</p> : null}
                {candidate.cameraView ? <p className="mb-1 break-words text-[11px]" style={{ color: theme.node.muted }}>机位建议：{candidate.cameraView.name}{candidate.cameraView.note ? ` · ${candidate.cameraView.note}` : ""}</p> : null}
                <button type="button" className="block w-full" disabled={!asset} aria-label={`查看方案 ${index + 1}`} onClick={() => setComparison([candidate.assetId, candidates.find((item) => item.assetId === adoptedId && item.assetId !== candidate.assetId && findAsset(item.assetId))?.assetId || candidates.find((item) => item.assetId !== candidate.assetId && findAsset(item.assetId))?.assetId || candidate.assetId])}>
                    {asset ? <img className="aspect-[4/3] w-full object-contain" src={asset.url} alt={`方案 ${index + 1}`} /> : <div className="flex aspect-[4/3] items-center justify-center text-xs">图片已不可用</div>}
                </button>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 text-xs"><span>方案 {index + 1}{candidate.refinement ? " · 精修" : ""}{adopted ? " · 已采用" : !sourcesAvailable ? " · 引用缺失" : !current ? " · 条件已变化" : " · 待采用"}</span><div className="flex flex-wrap gap-1"><Button type="text" size="small" disabled={busy || !asset || !sourcesAvailable || !current} onClick={() => onRefine(candidate)}>去画布精修</Button><Button type="text" size="small" disabled={busy || !asset || !sourcesAvailable || !current || adopted} onClick={() => onAdopt(candidate)}>{adopted ? "已采用" : "采用"}</Button></div></div>
                <div className="flex flex-wrap gap-1">
                    {candidate.assetId === adoptedId ? <Button type="text" size="small" disabled={busy} onClick={onUnadopt}>取消采用</Button> : null}
                    <Popconfirm title="移出这个候选？" description="只移除当前候选记录，图片、画布节点和快照保留。" okText="移出候选" cancelText="取消" disabled={busy || Boolean(removeReason)} onConfirm={async () => { await onRemove(candidate.assetId); setComparison(null); }}>
                        <span title={removeReason}><Button type="text" size="small" disabled={busy || Boolean(removeReason)}>移出候选</Button></span>
                    </Popconfirm>
                </div>
            </div>;
        })}</div>
        {comparison ? <Modal className="canvas-demo-modal canvas-overlay-modal" open title={<span className="canvas-demo-modal__title"><Columns2 className="size-4" />方案查看与对比</span>} footer={null} width="min(1100px, 94vw)" onCancel={() => setComparison(null)}>
            <div className={`grid gap-5 ${candidates.length > 1 ? "md:grid-cols-2" : ""}`}>{(candidates.length > 1 ? comparison : [comparison[0]]).map((assetId, side) => {
                const asset = findAsset(assetId);
                const candidate = candidates.find((item) => item.assetId === assetId);
                return <div key={side} className="min-w-0">
                    <Select className="mb-3 w-full" aria-label={side === 0 ? "左侧方案" : "右侧方案"} value={assetId} options={options} onChange={(value) => setComparison((current) => current ? (side === 0 ? [value, current[1]] : [current[0], value]) : null)} />
                    {asset ? <img className="max-h-[65vh] w-full object-contain" src={asset.url} alt={asset.name} /> : <p>图片已不可用</p>}
                    {candidate?.designVariant ? <div className="mt-2 space-y-1 text-xs" style={{ color: theme.node.muted }}><p>{candidate.designVariant.name} · {candidate.designVariant.style}</p><p>本套家具：{candidate.designVariant.furniture.map((item) => `${item.name}（${item.catalogId}）`).join("、") || "未指定家具库单品"}</p></div> : null}
                    {candidate?.camera ? <p className="mt-2 text-xs" style={{ color: theme.node.muted }}>机位来源：{candidate.camera.origin === "manual" ? "手动画箭头" : candidate.camera.origin === "plan" ? "原图箭头" : "AI 选定机位"}</p> : null}
                    {candidate?.cameraView ? <div className="mt-2 space-y-1 break-words text-xs" style={{ color: theme.node.muted }}><p>机位：{candidate.cameraView.name}</p>{candidate.cameraView.note ? <p>构图备注：{candidate.cameraView.note}</p> : null}<p>AI 建议：{candidate.cameraView.prompt}（明确的角度要求优先，实际效果以图片为准）</p></div> : null}
                    {candidate?.cameraReferenceAssetId ? <p className="mt-2 break-words text-xs" style={{ color: theme.node.muted }}>
                        {candidate.refinement ? "原方案的同房间外观参考" : "同房间外观参考"} · {findAsset(candidate.cameraReferenceAssetId)?.name || "参考图不可用"}
                    </p> : null}
                    {candidate ? <>
                        <p className="mt-3 text-sm" style={{ color: theme.node.muted }}>{matchesCandidateInput(candidate, inputKey) ? "对应当前设计条件" : "历史条件下生成，仅供回看"}{candidate.sourceAssetIds.some((id) => !findAsset(id)) ? " · 引用素材缺失" : ""}</p>
                        <Button className="mt-2" type="text" disabled={busy || !asset || candidate.sourceAssetIds.some((id) => !findAsset(id)) || !matchesCandidateInput(candidate, inputKey) || candidate.assetId === adoptedId} onClick={() => onAdopt(candidate)}>{isAdopted(candidate) ? "已采用" : "采用此方案"}</Button>
                        <CandidateGenerationEvidence key={candidate.assetId} candidate={candidate} findAsset={findAsset} theme={theme} />
                    </> : null}
                </div>;
            })}</div>
        </Modal> : null}
    </>;
}

function CandidateGenerationEvidence({ candidate, findAsset, theme }: { candidate: InteriorCandidate; findAsset: (id: string) => CanvasProjectAsset | undefined; theme: CanvasTheme }) {
    const [expanded, setExpanded] = useState(false);
    const draftTime = perspectiveRenderLabel(candidate.perspectiveRenderMs);
    return <details className="mt-3 text-sm" onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary className="cursor-pointer">生成依据</summary>
        {expanded ? <>
            {candidate.requestId ? <p className="mt-2 break-all text-xs" style={{ color: theme.node.muted }}>生图请求编号 {candidate.requestId}</p> : null}
            <p className="mt-2 text-xs" style={{ color: theme.node.muted }}>图像复杂度：{candidate.complexity === "low" ? "低" : candidate.complexity === "medium" ? "中" : candidate.complexity === "high" ? "高" : "模型默认"}
                {draftTime ? <span className="whitespace-nowrap"> · {draftTime}</span> : null}
                {candidate.generationMs !== undefined && Number.isFinite(candidate.generationMs) && candidate.generationMs >= 0
                    ? <span className="whitespace-nowrap"> · 生图请求 {(candidate.generationMs / 1000).toFixed(1)} 秒</span> : null}
            </p>
            {candidate.layoutAnalysisTimedOut ? <p className="mt-2 text-xs" style={{ color: theme.node.muted }}>布局分析超时，本次沿用标注户型和已有机位。</p> : null}
            <InteriorGenerationEvidence
                references={candidate.generationReferences?.map(({ assetId, label }) => ({ id: assetId, label, url: findAsset(assetId)?.url }))}
                furnitureMatches={candidate.furnitureMatches}
                geometryEvidence={candidate.geometryEvidence}
                prompt={candidate.prompt}
                theme={theme}
            />
            {candidate.refinement ? <p className="mt-2">精修来源：{findAsset(candidate.refinement.sourceAssetId)?.name || "来源图片已不可用"}（{candidate.refinement.relation === "recorded" ? "已记录来源关系" : "设计师人工确认"}）</p> : null}
        </> : null}
    </details>;
}
