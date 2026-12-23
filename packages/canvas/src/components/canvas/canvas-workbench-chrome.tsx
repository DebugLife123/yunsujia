import type { DragEvent, ReactNode } from "react";
import { Button, Dropdown, Popconfirm, Select, type MenuProps } from "antd";
import { AudioLines, CheckCircle2, ChevronDown, FileImage, History, ImagePlus, Layers3, Plus, Trash2, Upload, Video } from "lucide-react";
import type { CanvasTheme } from "../../lib/canvas-theme";
import type { CanvasHostTaskRecord } from "../../features/canvas/canvas-host";
import type { CanvasNodeData } from "../../types/canvas";
import type { CanvasProjectAsset, CanvasVersion } from "../../features/canvas/contracts";
import { CanvasTaskStatusPanel } from "./canvas-task-status-panel";

export type CanvasWorkbenchChromeProps = {
    theme: CanvasTheme;
    projectId: string;
    projectTitle: string;
    projects?: Array<{ projectId: string; name: string }>;
    assets: CanvasProjectAsset[];
    versions: CanvasVersion[];
    nodes: CanvasNodeData[];
    taskRecords: CanvasHostTaskRecord[];
    selectedAssetId: string;
    selectedTaskId: string;
    loading?: boolean;
    busy?: boolean;
    spaceType: string;
    styleDirection: string;
    workMode: "generate" | "adjust";
    prompt: string;
    assetFilter: "ALL" | "IMAGE" | "VIDEO" | "AUDIO";
    assetTags?: Record<string, string[]>;
    assetTagFilter?: string;
    rightTab: "design" | "history";
    selectedTask?: CanvasHostTaskRecord["task"];
    onProjectChange?: (projectId: string) => void;
    onCreateProject?: () => void;
    onDeleteProject?: () => void;
    onUpload?: () => void;
    onSelectAsset: (asset: CanvasProjectAsset, versionId?: string) => void;
    onDragAsset?: (event: DragEvent<HTMLButtonElement>, asset: CanvasProjectAsset) => void;
    onDeleteAsset?: (asset: CanvasProjectAsset) => void;
    onFilterChange: (filter: CanvasWorkbenchChromeProps["assetFilter"]) => void;
    onAssetTagsChange?: (assetId: string, tags: string[]) => void;
    onAssetTagFilterChange?: (tag: string) => void;
    onSpaceTypeChange: (value: string) => void;
    onWorkModeChange: (value: "generate" | "adjust") => void;
    onStyleDirectionChange: (value: string) => void;
    onPromptChange: (value: string) => void;
    onOpenGeneration: () => void;
    onTabChange: (tab: "design" | "history") => void;
    onTaskChange: (taskId: string) => void;
    onQueryTask: (taskId: string) => void;
    onOpenInteriorWorkflow?: () => void;
    headerExtra?: ReactNode;
    showOverview?: boolean;
    historyOnly?: boolean;
};

export function CanvasWorkbenchChrome({ theme, projectId, projectTitle, projects = [], assets, versions, nodes, taskRecords, selectedAssetId, selectedTaskId, loading = false, busy = false, spaceType, styleDirection, workMode, prompt, assetFilter, assetTags = {}, assetTagFilter = "ALL", rightTab, selectedTask, onProjectChange, onCreateProject, onDeleteProject, onUpload, onSelectAsset, onDragAsset, onDeleteAsset, onFilterChange, onAssetTagsChange, onAssetTagFilterChange, onSpaceTypeChange, onWorkModeChange, onStyleDirectionChange, onPromptChange, onOpenGeneration, onTabChange, onTaskChange, onQueryTask, onOpenInteriorWorkflow, headerExtra, showOverview = true, historyOnly = false }: CanvasWorkbenchChromeProps) {
    const filteredAssets = assets.filter((asset) => (assetFilter === "ALL" || asset.kind === assetFilter) && (assetTagFilter === "ALL" || assetTags[asset.assetId]?.includes(assetTagFilter)));
    const projectOptions = projects.length ? projects : [{ projectId, name: projectTitle }];
    const projectItems: MenuProps["items"] = [
        ...(onDeleteProject ? [
            { key: ":delete-project", label: "删除当前方案", icon: <Trash2 className="size-3.5" />, danger: true, disabled: busy || loading, onClick: onDeleteProject },
            { type: "divider" as const },
        ] : []),
        ...projectOptions.map((project) => ({
            key: project.projectId,
            label: <span className="block max-w-64 truncate" title={project.name}>{project.name}</span>,
            onClick: () => { if (project.projectId !== projectId) onProjectChange?.(project.projectId); },
        })),
    ];
    const filters = [{ value: "ALL", label: "全部" }, { value: "IMAGE", label: "图片" }, { value: "VIDEO", label: "视频" }, { value: "AUDIO", label: "音频" }] as const;
    const tags = [...new Set(Object.values(assetTags).flat())].sort((a, b) => a.localeCompare(b, "zh-CN"));
    const tagOptions = [...new Set(["户型图", "鸟瞰图", "客厅", "厨房", "卧室", "卫生间", "家具参考", "材质参考", "方案结果", ...tags])].map((tag) => ({ value: tag, label: tag }));
    return {
        headerStart: <>
            <div className="grid size-7 shrink-0 place-items-center rounded-md" style={{ background: theme.node.text, color: theme.toolbar.panel }}><Layers3 className="size-4" /></div>
            <span className="canvas-workbench-brand shrink-0 text-[13px] font-semibold">云速佳</span>
            <span className="canvas-workbench-divider h-5 w-px" style={{ background: theme.toolbar.border }} />
            <Dropdown
                trigger={["click"]}
                autoFocus
                disabled={!projectId}
                menu={{ items: projectItems, selectable: true, selectedKeys: [projectId], style: { minWidth: 224, maxWidth: "calc(100vw - 24px)", maxHeight: "min(24rem, 65vh)", overflowY: "auto" } }}
            >
                <Button type="text" size="small" className="canvas-workbench-project-select min-w-0 max-w-64"
                    aria-label={`当前设计项目，${projectTitle}`} aria-haspopup="menu" title={projectTitle}>
                    <span className="min-w-0 truncate">{projectTitle}</span><ChevronDown className="size-3.5 shrink-0 opacity-60" />
                </Button>
            </Dropdown>
        </>,
        headerEnd: <><span className="canvas-workbench-save-status hidden items-center gap-1.5 text-xs md:inline-flex" style={{ color: theme.node.muted }}><CheckCircle2 className="size-3.5" />{loading ? "读取项目" : busy ? "处理中" : "已就绪"}</span>{headerExtra}{onCreateProject ? <Button type="text" size="small" disabled={busy || loading} icon={<Plus className="size-4" />} aria-label="新建方案" title="新建方案" onClick={onCreateProject} /> : null}</>,
        rightPanel: <div className="flex min-h-0 flex-col gap-4 p-3" data-canvas-demo-history={historyOnly || undefined}>
            <section className="min-h-0">
                <CanvasTaskStatusPanel nodes={nodes} taskRecords={taskRecords} selectedTaskId={selectedTaskId} onTaskChange={onTaskChange} onQueryTask={onQueryTask} busy={busy} selectedTaskBg={theme.toolbar.activeBg} />
            </section>
            <section className="min-h-0">
                <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><History className="size-3.5" /><h2>方案版本</h2><span className="text-[11px] font-normal" style={{ color: theme.node.muted }}>{versions.length}</span></div>
                {versions.length ? <div className="max-h-72 space-y-1 overflow-y-auto">{versions.slice().reverse().map((version) => {
                    const resultAsset = assets.find((asset) => asset.assetId === version.resultAssetId);
                    return <button key={version.versionId} type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left transition hover:bg-black/5 dark:hover:bg-white/10" style={{ color: theme.node.text }} disabled={!resultAsset} title={resultAsset ? "在画布中打开此版本结果" : "此版本没有可用的结果素材"} onClick={() => resultAsset && onSelectAsset(resultAsset, version.versionId)}>
                        {resultAsset?.kind === "IMAGE" ? <img src={resultAsset.url} alt="" className="size-10 shrink-0 rounded object-cover" /> : <span className="grid size-10 shrink-0 place-items-center rounded" style={{ background: theme.node.fill, color: theme.node.muted }}><ImagePlus className="size-4" /></span>}
                        <span className="min-w-0 flex-1"><span className="block truncate text-xs font-medium">{version.name}</span><span className="mt-0.5 block text-[11px]" style={{ color: theme.node.muted }}>{new Date(version.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</span></span>
                    </button>;
                })}</div> : <p className="py-3 text-center text-xs" style={{ color: theme.node.muted }}>暂无方案版本</p>}
            </section>
        </div>,
                leftPanel: <>{showOverview ? <div className="border-b px-3 py-3" style={{ borderColor: theme.toolbar.border }}><div className="flex items-center justify-between gap-2"><h1 className="text-[13px] font-semibold">空间概况</h1><span className="text-[11px]" style={{ color: theme.node.muted }}>{versions.length ? `第 ${versions.length} 版` : "当前草稿"}</span></div><p className="mt-1 text-[11px]" style={{ color: theme.node.muted }}>{spaceType} · {styleDirection}</p><div className="mt-2 flex gap-2 text-[10px]" style={{ color: theme.node.muted }}><span>{assets.length} 个素材</span><span>·</span><span>{nodes.length} 个对象</span></div>{onOpenInteriorWorkflow ? <Button className="mt-2" size="small" block onClick={onOpenInteriorWorkflow}>进入全屋设计工作流</Button> : null}</div> : null}<div className="flex min-h-0 flex-1 flex-col"><div className="flex items-center justify-between px-3 pb-2 pt-3"><h2 className="text-[13px] font-semibold">参考素材</h2>{onUpload ? <Button type="text" size="small" disabled={loading} loading={busy} icon={<Upload className="size-3.5" />} aria-label="上传设计素材" title="上传设计素材" onClick={onUpload} /> : null}</div><div className="flex gap-1 px-2.5 pb-2" role="group" aria-label="按素材类型筛选">{filters.map((filter) => <button key={filter.value} type="button" className="min-h-6 flex-1 rounded px-1 py-0.5 text-[11px] transition hover:bg-black/5 dark:hover:bg-white/10" style={{ color: assetFilter === filter.value ? theme.node.text : theme.node.muted, background: assetFilter === filter.value ? theme.toolbar.activeBg : "transparent" }} aria-pressed={assetFilter === filter.value} onClick={() => onFilterChange(filter.value)}>{filter.label}</button>)}</div>{onAssetTagFilterChange ? <div className="px-2.5 pb-2"><Select size="small" className="w-full" aria-label="按标签筛选素材" value={assetTagFilter} options={[{ value: "ALL", label: "全部标签" }, ...tags.map((tag) => ({ value: tag, label: tag }))]} onChange={onAssetTagFilterChange} /></div> : null}<div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">{loading ? <div className="p-3 text-xs" style={{ color: theme.node.muted }}>正在读取项目素材…</div> : filteredAssets.length ? <div className="grid grid-cols-2 gap-1.5">{filteredAssets.map((asset) => <div key={asset.assetId} className="group relative min-w-0 overflow-hidden rounded border text-left" style={{ borderColor: selectedAssetId === asset.assetId ? theme.node.activeStroke : theme.node.stroke, background: selectedAssetId === asset.assetId ? theme.toolbar.activeBg : "transparent", color: theme.node.text }}><button type="button" draggable={Boolean(onDragAsset)} onDragStart={(event) => onDragAsset?.(event, asset)} onClick={() => onSelectAsset(asset)} className="block w-full min-w-0 text-left" aria-pressed={selectedAssetId === asset.assetId}><div className="aspect-[4/3] overflow-hidden" style={{ background: theme.node.fill }}>{asset.kind === "IMAGE" ? <img src={asset.url} alt={asset.name} draggable={false} className="size-full object-cover" /> : <div className="grid size-full place-items-center gap-1" style={{ color: theme.node.muted }}>{asset.kind === "VIDEO" ? <Video className="size-4" /> : <AudioLines className="size-4" />}<span className="text-[10px]">{asset.kind === "VIDEO" ? "视频素材" : "音频素材"}</span></div>}</div><div className="truncate px-1.5 py-1 text-[11px]" title={asset.name}>{asset.name}</div></button>{onAssetTagsChange ? <Select size="small" mode="tags" className="w-full px-1 pb-1" placeholder="添加标签" value={assetTags[asset.assetId] || []} options={tagOptions} tokenSeparators={[",", "，"]} onChange={(values) => onAssetTagsChange(asset.assetId, values)} onClick={(event) => event.stopPropagation()} /> : null}{onDeleteAsset ? <Popconfirm title="删除这个素材？" description="仍被画布、方案版本或任务引用的素材不能删除。" okText="删除" cancelText="取消" onConfirm={() => onDeleteAsset(asset)}><button type="button" className="absolute right-1 top-1 grid size-5 place-items-center rounded-full border shadow-sm transition hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text, outlineColor: theme.node.activeStroke }} aria-label={`删除素材 ${asset.name}`} title="删除素材"><Trash2 className="size-3.5" /></button></Popconfirm> : null}</div>)}</div> : <div className="mx-1 mt-2 rounded border border-dashed p-3 text-center" style={{ borderColor: theme.node.stroke }}><FileImage className="mx-auto size-4" style={{ color: theme.node.muted }} /><p className="mt-1 text-xs font-medium">{assetTagFilter !== "ALL" ? "没有匹配该标签的素材" : "还没有设计素材"}</p>{onUpload ? <Button type="text" size="small" className="mt-1" icon={<ImagePlus className="size-3.5" />} onClick={onUpload}>添加素材</Button> : null}</div>}</div></div></>,
    };
}
