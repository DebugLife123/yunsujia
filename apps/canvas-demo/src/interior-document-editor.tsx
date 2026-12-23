import { Button, Input, Select } from "antd";
import { ArrowDown, ArrowUp, Download, FileText, Plus, Printer, Save, Sparkles, Trash2 } from "lucide-react";
import type { CanvasProjectAsset } from "@infinite-canvas/core";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import { updateInteriorDocumentSection, type InteriorDesignDocument, type InteriorDocumentSection } from "./interior-document";

type Props = {
    theme: CanvasTheme;
    document: InteriorDesignDocument;
    assets: CanvasProjectAsset[];
    busy: boolean;
    missingImages: boolean;
    imageUpdates?: ReadonlyMap<number, string | undefined>;
    onChange: (document: InteriorDesignDocument) => void;
    onGenerate: () => void;
    onSave: () => void;
    onPrint: () => void;
    onExport: () => void;
    onExportDocx: () => void;
};

function moveSection(document: InteriorDesignDocument, index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= document.sections.length) return document;
    const sections = [...document.sections];
    [sections[index], sections[target]] = [sections[target], sections[index]];
    return { ...document, sections, updatedAt: new Date().toISOString() };
}

function sectionPatch(section: InteriorDocumentSection, patch: Partial<InteriorDocumentSection>) {
    return { ...section, ...patch, ...(Object.hasOwn(patch, "imageAssetId") ? { workflowRef: undefined } : {}) };
}

export function InteriorDocumentEditor({ theme, document, assets, busy, missingImages, imageUpdates, onChange, onGenerate, onSave, onPrint, onExport, onExportDocx }: Props) {
    const update = (patch: Partial<InteriorDesignDocument>) => onChange({ ...document, ...patch, updatedAt: new Date().toISOString() });
    const updateSection = (index: number, patch: Partial<InteriorDocumentSection>) => update({ sections: document.sections.map((section, currentIndex) => currentIndex === index ? sectionPatch(section, patch) : section) });
    const addSection = () => update({ sections: [...document.sections, { title: "新章节", details: ["在这里补充设计说明。"] }] });
    const removeSection = (index: number) => update({ sections: document.sections.filter((_, currentIndex) => currentIndex !== index) });

    return <div className="interior-document-editor">
        <div className="interior-document-toolbar" style={{ borderColor: theme.toolbar.border }}>
            <div className="interior-document-toolbar__context"><FileText size={15} /><span>设计文档</span><small>自动保存 · {new Date(document.updatedAt).toLocaleTimeString()}</small></div>
            <div className="interior-document-toolbar__actions">
                <Button type="text" size="small" disabled={busy} icon={<Save size={14} />} onClick={onSave}>保存草稿</Button>
                <Button type="text" size="small" disabled={busy} icon={<Sparkles size={14} />} onClick={onGenerate}>AI 生成草稿</Button>
                <Button type="primary" size="small" disabled={busy || missingImages} icon={<FileText size={14} />} onClick={onExportDocx}>下载 Word 文档</Button>
                <Button type="text" size="small" disabled={busy || missingImages} icon={<Printer size={14} />} onClick={onPrint}>打印 / PDF</Button>
                <Button type="text" size="small" disabled={busy || missingImages} icon={<Download size={14} />} onClick={onExport}>兼容 HTML</Button>
            </div>
        </div>
        <article id="interior-design-document" className="interior-document-paper">
            <Input className="interior-document-title" variant="borderless" value={document.title} disabled={busy} onChange={(event) => update({ title: event.target.value })} placeholder="项目名称和设计定位" />
            <p className="interior-document-meta">方案设计文档 · {new Date(document.updatedAt).toLocaleDateString()}</p>
            {document.sections.map((section, index) => {
                const image = section.imageAssetId ? assets.find((asset) => asset.assetId === section.imageAssetId) : undefined;
                const currentImageId = imageUpdates?.get(index);
                return <section className="interior-document-section" key={`section-${index}`}>
                    <div className="interior-document-section__heading">
                        <Input variant="borderless" value={section.title} disabled={busy} onChange={(event) => updateSection(index, { title: event.target.value })} />
                        <div className="interior-document-section__controls">
                            <Button type="text" size="small" aria-label="上移章节" title="上移章节" disabled={busy || index === 0} icon={<ArrowUp size={14} />} onClick={() => onChange(moveSection(document, index, -1))} />
                            <Button type="text" size="small" aria-label="下移章节" title="下移章节" disabled={busy || index === document.sections.length - 1} icon={<ArrowDown size={14} />} onClick={() => onChange(moveSection(document, index, 1))} />
                            <Button type="text" size="small" danger aria-label="删除章节" title="删除章节" disabled={busy || document.sections.length <= 1} icon={<Trash2 size={14} />} onClick={() => removeSection(index)} />
                        </div>
                    </div>
                    <Select allowClear size="small" className="interior-document-image-picker" disabled={busy} value={section.imageAssetId} placeholder="选择章节图片" options={assets.map((asset) => ({ value: asset.assetId, label: asset.name }))} onChange={(imageAssetId) => updateSection(index, { imageAssetId })} />
                    {imageUpdates?.has(index) ? <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: theme.node.muted }}>
                        <span>{currentImageId ? "当前采用图已变更，请核对本节图片与正文。" : "此章节对应的方案暂无有效采用图。"}</span>
                        {currentImageId ? <Button type="text" size="small" disabled={busy} onClick={() => onChange(updateInteriorDocumentSection(document, index, { imageAssetId: currentImageId, details: section.details.filter((line) => line !== "设计条件已变化，原效果图已移除；请重新确认本节内容。") }))}>更新为当前采用图</Button> : null}
                    </div> : null}
                    {image ? <img className="interior-document-image" src={image.url} alt={section.title} /> : null}
                    <Input.TextArea className="interior-document-body" variant="borderless" disabled={busy} value={section.details.join("\n")} autoSize={{ minRows: 3, maxRows: 12 }} onChange={(event) => updateSection(index, { details: event.target.value.split("\n") })} placeholder="补充本章节的设计说明" />
                </section>;
            })}
            <Button type="text" className="interior-document-add" icon={<Plus size={14} />} disabled={busy} onClick={addSection}>添加章节</Button>
        </article>
    </div>;
}
