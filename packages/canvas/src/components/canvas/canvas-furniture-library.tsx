import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Input, Modal, Select, Spin } from "antd";
import { Armchair, Check, PackageSearch, Plus, Search } from "lucide-react";
import type { CanvasTheme } from "../../lib/canvas-theme";
import type { CanvasFurnitureCatalog, CanvasFurnitureCatalogItem } from "../../features/canvas/furniture-catalog";
import { furnitureDimensions, furnitureGroupLabels, furnitureGroups, furnitureImageUrl } from "../../features/canvas/furniture-catalog";

export type CanvasFurnitureLibraryProps = {
    theme: CanvasTheme;
    catalog: CanvasFurnitureCatalog;
    disabled: boolean;
    selectedIds: string[];
    destinationLabel?: string;
    triggerClassName?: string;
    onAdd: (item: CanvasFurnitureCatalogItem) => Promise<boolean>;
};

export function CanvasFurnitureLibrary({ theme, catalog, disabled, selectedIds, destinationLabel = "当前房间", triggerClassName = "mt-2", onAdd }: CanvasFurnitureLibraryProps) {
    const [open, setOpen] = useState(false);
    const [items, setItems] = useState<CanvasFurnitureCatalogItem[]>([]);
    const [query, setQuery] = useState("");
    const [group, setGroup] = useState("ALL");
    const [loading, setLoading] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [error, setError] = useState("");
    const [addingId, setAddingId] = useState("");
    const [visibleCount, setVisibleCount] = useState(48);

    useEffect(() => {
        setItems([]);
        setLoaded(false);
    }, [catalog]);

    useEffect(() => {
        if (!open || loaded) return;
        const controller = new AbortController();
        setLoading(true);
        setError("");
        void catalog.list(controller.signal).then((result) => {
            if (controller.signal.aborted) return;
            setItems(result);
            setLoaded(true);
        }).catch((cause) => {
            if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "家具素材库读取失败。");
        }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
        return () => controller.abort();
    }, [catalog, loaded, open]);

    const choices = useMemo(() => {
        const normalized = query.trim().toLocaleLowerCase();
        return items.filter((item) => (group === "ALL" || item.group === group) && (!normalized || `${item.id} ${item.name} ${item.type} ${item.group} ${furnitureGroupLabels[item.group] || ""} ${item.variant}`.toLocaleLowerCase().includes(normalized)));
    }, [group, items, query]);
    const visibleItems = choices.slice(0, visibleCount);

    const add = async (item: CanvasFurnitureCatalogItem) => {
        setAddingId(item.id);
        setError("");
        try {
            if (!await onAdd(item)) setError(`家具“${item.name}”未能加入${destinationLabel}，请检查项目状态后重试。`);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : `家具“${item.name}”加入失败。`);
        } finally {
            setAddingId("");
        }
    };

    return <>
        <Button type="text" size="small" className={triggerClassName} disabled={disabled} icon={<PackageSearch className="size-3.5" />} onClick={() => { setError(""); setOpen(true); }}>打开家具素材库</Button>
        <Modal className="canvas-overlay-modal" open={open} title={<span className="flex items-center gap-2"><Armchair className="size-4" />家具素材库</span>} footer={null} width="min(920px, 94vw)" onCancel={() => setOpen(false)}>
            <div className="mb-3 flex flex-wrap items-center gap-2">
                <Input size="small" className="min-w-[180px] flex-1" aria-label="搜索家具" placeholder="商品名、货号、品类或颜色" prefix={<Search size={13} />} value={query} onChange={(event) => { setQuery(event.target.value); setVisibleCount(48); }} allowClear />
                <Select size="small" className="w-40" aria-label="家具分类" value={group} onChange={(value) => { setGroup(value); setVisibleCount(48); }} options={[{ value: "ALL", label: "全部类别" }, ...furnitureGroups.map((value) => ({ value, label: furnitureGroupLabels[value] || value }))]} />
                <span className="text-[11px]" style={{ color: theme.node.muted }}>{choices.length} 件</span>
            </div>
            {error ? <Alert className="mb-3" type="error" showIcon message={error} /> : null}
            {loading ? <div className="grid min-h-48 place-items-center"><Spin /></div> : <div className="max-h-[62vh] overflow-y-auto p-0.5">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {visibleItems.map((item) => {
                        const selected = selectedIds.includes(item.id);
                        const dimensions = furnitureDimensions(item);
                        return <article key={item.id} className="min-w-0 overflow-hidden rounded border" style={{ borderColor: theme.toolbar.border, background: theme.toolbar.panel, color: theme.node.text }}>
                            <div className="grid aspect-square place-items-center overflow-hidden">
                                <img src={furnitureImageUrl(item)} alt={item.name} loading="lazy" className="h-full w-full object-contain" />
                            </div>
                            <div className="space-y-1 p-2">
                                <div className="flex items-start justify-between gap-2"><span className="truncate text-[12px] font-medium" title={item.name}>{item.name}</span><span className="shrink-0 text-[10px]" style={{ color: theme.node.muted }}>{item.id}</span></div>
                                <p className="truncate text-[10px]" style={{ color: theme.node.muted }}>{furnitureGroupLabels[item.group] || item.type}{item.variant ? ` · ${item.variant}` : ""}</p>
                                <p className="min-h-4 text-[10px]" style={{ color: theme.node.muted }}>{dimensions || "未提供占地尺寸"}</p>
                                <Button type={selected ? "default" : "text"} size="small" className="w-full" disabled={disabled || selected || Boolean(addingId)} loading={addingId === item.id} icon={selected ? <Check className="size-3" /> : <Plus className="size-3" />} onClick={() => void add(item)}>{selected ? `已加入${destinationLabel}` : `加入${destinationLabel}`}</Button>
                            </div>
                        </article>;
                    })}
                </div>
                {choices.length > visibleItems.length ? <Button type="text" className="mt-3 w-full" onClick={() => setVisibleCount((count) => count + 48)}>加载更多（剩余 {choices.length - visibleItems.length} 件）</Button> : null}
            </div>}
            {!loading && !error && !choices.length ? <p className="py-12 text-center text-xs" style={{ color: theme.node.muted }}>{query.trim() ? "没有匹配的家具" : "家具索引为空"}</p> : null}
        </Modal>
    </>;
}
