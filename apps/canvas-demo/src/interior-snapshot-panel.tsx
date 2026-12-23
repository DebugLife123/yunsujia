import { useState } from "react";
import { Button, Input, Popconfirm, Select } from "antd";
import { GitBranch, Save, Trash2 } from "lucide-react";
import type { InteriorSchemeSnapshot } from "./interior-document";

type Props = { snapshots: InteriorSchemeSnapshot[]; selectedId?: string; busy: boolean; onSelect: (id?: string) => void; onSave: (name: string) => Promise<boolean>; onDelete: (id: string) => Promise<void>; onFork: (id: string) => Promise<void> };

export function InteriorSnapshotPanel({ snapshots, selectedId, busy, onSelect, onSave, onDelete, onFork }: Props) {
    const [name, setName] = useState("");
    const selected = snapshots.find((item) => item.id === selectedId);
    return <div className="mt-5 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
            <Input size="small" className="min-w-48 flex-1" aria-label="方案快照名称" placeholder="方案名称，例如：木色方案 · 初稿" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
            <Button size="small" type="text" disabled={busy || !name.trim()} icon={<Save className="size-4" />} onClick={async () => { if (await onSave(name.trim())) setName(""); }}>保存当前采用方案</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
            <Select size="small" className="min-w-48 flex-1" aria-label="查看方案快照" disabled={busy} value={selectedId || "current"} options={[{ value: "current", label: "当前工作方案" }, ...snapshots.map((item) => ({ value: item.id, label: `${item.name} · ${item.complete ? "图册" : "草案"}` }))]} onChange={(value) => onSelect(value === "current" ? undefined : value)} />
            {selected ? <Popconfirm title={`删除快照「${selected.name}」？`} description="仅移除这份快照，保留当前方案和图片素材。" okText="删除快照" cancelText="取消" disabled={busy} onConfirm={() => onDelete(selected.id)}><Button size="small" type="text" danger disabled={busy} icon={<Trash2 className="size-4" />}>删除</Button></Popconfirm> : null}
            {selected ? <Popconfirm title={`从「${selected.name}」继续设计？`} description="先自动保存当前工作稿，再打开新的工作副本；原快照保留。" okText="建立工作副本" cancelText="取消" disabled={busy || !selected.workspace} onConfirm={() => onFork(selected.id)}><span title={selected.workspace ? undefined : "此快照仅有图册内容，不含可编辑工作数据"}><Button size="small" type="text" disabled={busy || !selected.workspace} icon={<GitBranch className="size-4" />}>建立工作副本</Button></span></Popconfirm> : null}
        </div>
        {selected ? <p className="text-xs opacity-60">保存于 {new Date(selected.createdAt).toLocaleString()}。当前预览不会修改工作方案。</p> : <p className="text-xs opacity-60">快照独立保存当时的采用图片与图册内容。</p>}
    </div>;
}
