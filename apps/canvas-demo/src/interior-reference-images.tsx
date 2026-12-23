import { useState } from "react";
import { Button, Input, Modal } from "antd";
import { Check, Plus, Search, Upload, X } from "lucide-react";
import type { CanvasProjectAsset } from "@infinite-canvas/core";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";

type Props = {
    label: string;
    theme: CanvasTheme;
    assets: CanvasProjectAsset[];
    excludedIds: Set<string>;
    value: string[];
    disabled: boolean;
    onChange: (ids: string[]) => void;
    onUpload: () => void;
    extraChoices?: Array<{ assetId: string; name: string; url?: string; description?: string }>;
    showSelection?: boolean;
};

export function InteriorReferenceImages({ label, theme, assets, excludedIds, value, disabled, onChange, onUpload, extraChoices = [], showSelection = true }: Props) {
    const [pickerOpen, setPickerOpen] = useState(false);
    const [query, setQuery] = useState("");
    const [draft, setDraft] = useState<string[]>([]);
    const [previewId, setPreviewId] = useState<string>();
    const preview = assets.find((asset) => asset.assetId === previewId);
    const choices = [...extraChoices, ...assets.filter((asset) => !excludedIds.has(asset.assetId))]
        .filter((asset) => asset.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    const selectedIds = showSelection ? value : draft;
    const toggle = (id: string) => {
        if (disabled) return;
        const next = selectedIds.includes(id) ? selectedIds.filter((item) => item !== id) : [...selectedIds, id];
        if (showSelection) onChange(next);
        else setDraft(next);
    };
    const openPicker = () => { setQuery(""); setDraft(value); setPickerOpen(true); };

    return <div className={showSelection ? "mt-3" : "shrink-0"} role="group" aria-label={label}>
        {showSelection ? <div className="mb-2 flex items-center justify-between gap-2 text-[11px]">
            <span className="font-medium">{label}</span>
            <span style={{ color: theme.node.muted }}>已选 {value.length} 张</span>
        </div> : null}
        <div className="flex flex-wrap gap-2">
            {showSelection ? value.map((id, index) => {
                const asset = assets.find((item) => item.assetId === id);
                const name = asset?.name || "图片不可用";
                return <div key={id} className="relative size-16 shrink-0">
                    <button type="button" className="size-full overflow-hidden rounded-lg border focus-visible:outline-2 focus-visible:outline-offset-2" style={{ borderColor: theme.toolbar.border, outlineColor: theme.node.activeStroke }} aria-label={`放大参考图 ${index + 1}：${name}`} title={name} disabled={!asset} onClick={() => setPreviewId(id)}>
                        {asset ? <img src={asset.url} alt={name} loading="lazy" className="size-full object-contain" /> : <span className="px-1 text-[10px]" style={{ color: theme.node.muted }}>图片不可用</span>}
                    </button>
                    <button type="button" className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text, outlineColor: theme.node.activeStroke }} aria-label={`移除参考图 ${index + 1}：${name}`} title="移除参考图" disabled={disabled} onClick={() => toggle(id)}><X size={12} aria-hidden="true" /></button>
                </div>;
            }) : null}
            {showSelection ? <button type="button" className="grid size-16 shrink-0 place-items-center rounded-lg border border-dashed hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40 dark:hover:bg-white/10" style={{ borderColor: theme.toolbar.border, color: theme.node.muted, outlineColor: theme.node.activeStroke }} aria-label={`添加${label}`} title={`添加${label}`} disabled={disabled} onClick={openPicker}><Plus size={20} aria-hidden="true" /></button>
                : <Button type="text" size="small" icon={<Plus size={14} aria-hidden="true" />} disabled={disabled} onClick={openPicker}>选择参考图</Button>}
        </div>
        <Modal className="canvas-demo-modal canvas-overlay-modal" open={pickerOpen} title={<span className="canvas-demo-modal__title"><Plus className="size-4" />选择{label}</span>}
            footer={showSelection ? null : <Button type="primary" disabled={disabled} onClick={() => { onChange(draft); setPickerOpen(false); }}>应用参考图</Button>}
            width="min(640px, 94vw)" onCancel={() => setPickerOpen(false)}>
            <div className="mb-3 flex items-center gap-2">
                <Input size="small" aria-label="搜索参考图片" placeholder="搜索图片名称" prefix={<Search size={13} aria-hidden="true" />} value={query} onChange={(event) => setQuery(event.target.value)} allowClear />
                <Button type="text" size="small" disabled={disabled} icon={<Upload size={14} />} onClick={onUpload}>上传素材</Button>
            </div>
            <p className="mb-3 text-[11px]" style={{ color: theme.node.muted }}>点击条目添加或移除 · 已选 {selectedIds.length} 张</p>
            <div className="grid max-h-[55vh] grid-cols-3 gap-2 overflow-y-auto p-1 sm:grid-cols-4">
                {choices.map((asset) => {
                    const selected = selectedIds.includes(asset.assetId);
                    return <button key={asset.assetId} type="button" className="relative w-full min-w-0 rounded-lg border p-1.5 text-left hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-40 dark:hover:bg-white/10" style={{ borderColor: selected ? theme.node.activeStroke : theme.toolbar.border, background: selected ? theme.toolbar.activeBg : undefined, color: theme.node.text, outlineColor: theme.node.activeStroke }} aria-label={`选择参考图：${asset.name}`} aria-pressed={selected} title={asset.name} disabled={disabled} onClick={() => toggle(asset.assetId)}>
                        {asset.url ? <img src={asset.url} alt="" loading="lazy" className="aspect-square w-full rounded object-contain" /> : null}
                        {selected ? <span className="absolute right-1.5 top-1.5 grid size-5 place-items-center rounded-full" style={{ background: theme.node.activeStroke, color: theme.node.panel }}><Check size={13} aria-hidden="true" /></span> : null}
                        <span className="mt-1 block truncate text-[11px]">{asset.name}</span>
                        {"description" in asset && typeof asset.description === "string" ? <span className="mt-1 block text-[11px]" style={{ color: theme.node.muted }}>{asset.description}</span> : null}
                    </button>;
                })}
            </div>
            {!choices.length ? <p className="py-8 text-center text-xs" style={{ color: theme.node.muted }}>{query.trim() ? "没有匹配的参考图片" : "暂无可选参考图，请先上传素材。"}</p> : null}
        </Modal>
        <Modal className="canvas-demo-modal canvas-overlay-modal" open={Boolean(preview)} title={preview?.name || "参考图预览"} footer={null} width="min(900px, 94vw)" onCancel={() => setPreviewId(undefined)}>
            {preview ? <img src={preview.url} alt={preview.name} className="max-h-[75vh] w-full object-contain" /> : null}
        </Modal>
    </div>;
}
