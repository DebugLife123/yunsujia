import { useEffect, useState } from "react";
import type { MouseEvent } from "react";
import { Button, Modal, Select } from "antd";
import { Download, Eye, EyeOff, Plus, PencilRuler } from "lucide-react";
import type { CanvasImageAsset } from "@infinite-canvas/core";
import { parseAspectRatio, parsePixelSize } from "@infinite-canvas/core/canvas/media-size";
import type { InteriorRoomFurniturePlan as Item, InteriorWorkflowRoom as Room, WholeHomeLayoutScan } from "./interior-workflow-persistence";
import type { ProjectCadDrawing } from "./project-cad-drawing";
import { birdseyeFurnitureInputs, createBirdseyePlanGuide, type BirdseyeFurnitureMark } from "./whole-home-birdseye";
import { RoomFurnitureEditor, type FurnitureEditPreview, type FurniturePlacement, type RoomFurnitureEditorProps } from "./room-furniture-editor";
import { footprintCenter, footprintFront } from "./furniture-footprint";
import { RoomStructureEditor } from "./room-structure-editor";
import { hasCurrentRoomLayout } from "./interior-room-layout";
import { roomLocationBounds, type RoomPoint } from "./room-location";
import { projectToSegment } from "./floor-plan-editor/layout";
import type { OpeningEdit } from "./room-openings";

type Guide = Awaited<ReturnType<typeof createBirdseyePlanGuide>> & { marks: BirdseyeFurnitureMark[]; rooms: Room[] };
type Selection = { room: Room; mark?: BirdseyeFurnitureMark; newFurniture?: boolean; unmarked?: number };
type Props = Pick<RoomFurnitureEditorProps, "images" | "onSave" | "disabled"> & {
    floorPlan: CanvasImageAsset; rooms: Room[]; scan?: WholeHomeLayoutScan; drawing?: ProjectCadDrawing; size: string; style: string;
    onSaveOpening: (room: Room, edit: OpeningEdit) => string | undefined;
};

function Footprint({ item, image, active }: { item: Item; image: { width: number; height: number }; active: boolean }) {
    const symbol = item.symbol;
    if (!symbol || item.count !== 1) return null;
    const points = symbol.footprint.map(({ x, y }) => ({ x: x * image.width, y: y * image.height }));
    const center = footprintCenter(points);
    const [a, b, , d] = points;
    const front = active && footprintFront(item, image);
    const bounds = roomLocationBounds({ points });
    const radius = Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top) * 0.38;
    const angle = front && Math.atan2(Number(front.includes("下")) - Number(front.includes("上")),
        Number(front.includes("右")) - Number(front.includes("左"))) * 180 / Math.PI;
    const color = active ? "#0756dc" : "#007c70";
    return <g fill={color} stroke={color} strokeWidth={active ? 2 : 1.25} fillOpacity={active ? 0.2 : 0.08}>
        {symbol.shape === "ellipse" && d
            ? <ellipse rx={0.5} ry={0.5} vectorEffect="non-scaling-stroke"
                transform={`matrix(${b.x-a.x} ${b.y-a.y} ${d.x-a.x} ${d.y-a.y} ${center.x} ${center.y})`} />
            : <polygon points={points.map(({ x, y }) => x + "," + y).join(" ")} vectorEffect="non-scaling-stroke" />}
        {front && <path vectorEffect="non-scaling-stroke" fillOpacity={1} strokeWidth={0.75} stroke="white"
            transform={`translate(${center.x} ${center.y}) rotate(${angle}) scale(${radius})`}
            d="M-0.7 -0.16 H0.16 V-0.52 L1 0 0.16 0.52 V0.16 H-0.7 Z" />}
    </g>;
}

function PickLayer({ pick, placement, rect }: { pick: (point: RoomPoint) => void; placement?: FurniturePlacement; rect: Guide["planRect"] }) {
    const [hover, setHover] = useState<RoomPoint>();
    const start = placement?.first;
    const a = start && { x: rect.left + start.x * rect.width, y: rect.top + start.y * rect.height };
    const position = (e: MouseEvent<HTMLButtonElement>) => {
        const b = e.currentTarget.getBoundingClientRect();
        return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height };
    };
    return <button type="button" className="absolute inset-0 size-full cursor-crosshair" aria-label="在标注图上选点"
        onPointerMove={a ? (e) => setHover(position(e)) : undefined} onPointerLeave={() => setHover(undefined)} onClick={(e) => pick(position(e))}>
        {a && hover && <span className="pointer-events-none absolute border-2 border-dashed border-blue-600 bg-blue-600/10"
            style={{ left: Math.min(a.x, hover.x) * 100 + "%", top: Math.min(a.y, hover.y) * 100 + "%",
                width: Math.abs(a.x - hover.x) * 100 + "%", height: Math.abs(a.y - hover.y) * 100 + "%" }} />}
        {a && <span className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-blue-600"
            style={{ left: a.x * 100 + "%", top: a.y * 100 + "%" }} />}
    </button>;
}

export function BirdseyeFurniturePreview({ floorPlan, rooms, scan, drawing, size, style, images, disabled, onSave, onSaveOpening }: Props) {
    const [open, setOpen] = useState(false);
    const [guide, setGuide] = useState<Guide>();
    const [notice, setNotice] = useState("");
    const [selection, setSelection] = useState<Selection>();
    const [editingStructure, setEditingStructure] = useState<{ index?: number }>();
    const [showAll, setShowAll] = useState(true);
    const [draft, setDraft] = useState<FurnitureEditPreview>();
    const [downloading, setDownloading] = useState(false);
    const [placement, setPlacement] = useState<FurniturePlacement>();
    const [kind, setKind] = useState<"door" | "window" | "glazing">("door");
    const [ends, setEnds] = useState<RoomPoint[]>();
    const [zoom, setZoom] = useState(100);
    const [roomId, setRoomId] = useState<string>();
    const [addButtonHost, setAddButtonHost] = useState<HTMLSpanElement | null>(null);
    const located = rooms.filter((room) => room.location?.floorPlanId === floorPlan.assetId);
    const reset = () => {
        setEditingStructure(undefined); setDraft(undefined); setSelection(undefined); setPlacement(undefined); setEnds(undefined); setNotice("");
    };
    useEffect(() => {
        if (!open) return;
        const controller = new AbortController();
        setGuide(undefined);
        setEditingStructure(undefined); setDraft(undefined);
        setSelection(undefined); setEnds(undefined); setPlacement(undefined); setNotice("正在准备标注图…");
        const prepare = async () => {
            const { marks } = birdseyeFurnitureInputs(rooms, floorPlan.assetId, floorPlan,
                new Set(scan?.floorPlanId === floorPlan.assetId ? scan.pendingRoomIds : []), drawing, style);
            // The editor draws live footprints in SVG. Keep the editable preview clear of baked-in outlines.
            const labels = marks.map(({ outline, ...mark }) => mark);
            const result = await createBirdseyePlanGuide(floorPlan.url, parsePixelSize(size) || parseAspectRatio(size), controller.signal, labels);
            if (!controller.signal.aborted) { setGuide({ ...result, marks, rooms }); setNotice(""); }
        };
        void prepare().catch((error) => {
            if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : "无法读取标注图。");
        });
        return () => controller.abort();
    }, [open, floorPlan, rooms, scan, drawing, size, style]);
    const mark = selection?.mark;
    const original = mark?.edgeIndex === undefined ? undefined : selection?.room.layoutAnalysis?.structureEdges?.[mark.edgeIndex];
    const rect = guide?.imageRect ?? guide?.planRect;
    const choose = (item: BirdseyeFurnitureMark) => {
        const room = guide?.rooms.find(({ id }) => id === item.roomId);
        if (!room) return;
        reset();
        setRoomId(room.id);
        if (item.structureKind) {
            setEditingStructure({ index: item.edgeIndex });
            return;
        }
        setSelection({ room, mark: item });
        const opening = item.edgeIndex === undefined ? undefined : room.layoutAnalysis?.structureEdges?.[item.edgeIndex];
        setKind(opening?.kind === "window" || opening?.kind === "glazing" ? opening.kind : "door");
    };
    const pick = (point: RoomPoint) => {
        if (disabled || !rect) return;
        const p = { x: (point.x - rect.left) / rect.width, y: (point.y - rect.top) / rect.height };
        if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) { setNotice("请点在户型图内。"); return; }
        if (placement) {
            setNotice("");
            if (placement.pickingCorners && !placement.first) setPlacement({ ...placement, first: p });
            else placement.pick(p, placement.first);
            return;
        }
        const outline = selection?.room.location;
        if (!ends || ends.length >= 2 || !outline) return;
        const bounds = roomLocationBounds(outline);
        const aspect = floorPlan.width / floorPlan.height;
        const px = (v: RoomPoint) => ({ x: v.x * aspect, y: v.y });
        const nearWall = outline.points.some((a, i) => [p, ...ends].every((end) => {
            const hit = projectToSegment(px(end), px(a), px(outline.points[(i + 1) % outline.points.length])).point;
            return Math.hypot(hit.x - end.x * aspect, hit.y - end.y) <= Math.min((bounds.right - bounds.left) * aspect, bounds.bottom - bounds.top) * 0.14;
        }));
        if (!nearWall) { setNotice("请点在所选房间边缘的门框或窗框端点。"); return; }
        if (ends[0] && Math.hypot((ends[0].x - p.x) * floorPlan.width, (ends[0].y - p.y) * floorPlan.height) < 2) return;
        setEnds([...ends, p]); setNotice("");
    };
    const saveEdge = (remove = false) => {
        if (!selection) return;
        const points = ends ?? (original && [original.from, original.to]);
        if (!remove && points?.length !== 2) return;
        const error = onSaveOpening(selection.room, { original, replacement: remove ? undefined : { kind, from: points![0], to: points![1] } });
        if (error) setNotice(error); else reset();
    };
    const addingRoom = located.find((room) => room.id === roomId) ?? located[0];
    const markedItems = new Set(guide?.marks.filter((entry) => entry.roomId === addingRoom?.id).map((entry) => entry.sourceIndex));
    const unmarkedItems = addingRoom?.furniturePlan?.flatMap((item, index) =>
        markedItems.has(index) ? [] : [{ value: index, label: `第 ${index + 1} 项 · ${item.category}` }]) ?? [];
    const editIndex = mark?.sourceIndex ?? selection?.unmarked;
    const picking = Boolean(placement || ends && ends.length < 2);
    const noStructure = disabled || !addingRoom || !guide || !hasCurrentRoomLayout(addingRoom, floorPlan.assetId) || !!addingRoom.layoutAnalysis?.cadRevision;
    const download = async () => {
        if (!guide) return;
        setNotice(""); setDownloading(true);
        try {
            const { downloadRoomDraftDxf } = await import("./room-draft-dxf");
            downloadRoomDraftDxf(located, floorPlan, guide.marks, drawing?.revision);
            setNotice("DXF 草图按原图像素绘制，未标定比例。仅有定位点的家具保留中心标记。");
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "导出草图失败。");
        } finally { setDownloading(false); }
    };
    const overlay = rect && { left: rect.left * 100 + "%", top: rect.top * 100 + "%", width: rect.width * 100 + "%", height: rect.height * 100 + "%" };
    return <>
        <Button type="text" size="small" onClick={() => setOpen(true)}>全屋家具与门窗标注</Button>
        <Modal className="canvas-demo-modal canvas-overlay-modal" open={open} centered title="全屋家具与门窗标注" footer={null}
            width="min(1280px, 96vw)" onCancel={() => { reset(); setOpen(false); }}>
            <div className="my-2 flex flex-wrap items-center gap-2">
                <Select size="small" aria-label="标注图缩放" value={zoom} onChange={setZoom} options={[100,150,200].map((value) => ({ value, label: value + "%" }))} />
                {!editingStructure && <Button size="small" aria-pressed={showAll} type={showAll ? "primary" : "default"}
                    icon={showAll ? <EyeOff size={14} /> : <Eye size={14} />}
                    title={showAll ? "隐藏全部占地" : "显示全部占地"} aria-label={showAll ? "隐藏全部占地" : "显示全部占地"}
                    onClick={() => setShowAll(!showAll)} />}
                <span ref={setAddButtonHost} className="inline-flex flex-wrap items-center gap-2 empty:hidden" />
                {!selection && !editingStructure && <><Select size="small" aria-label="新增标注所属房间" value={addingRoom?.id} onChange={setRoomId}
                    options={located.map((room) => ({ value: room.id, label: room.name }))} />
                    {addingRoom && guide && !!unmarkedItems.length && <Select size="small" aria-label="编辑未标注家具" placeholder="编辑未标注家具"
                        disabled={disabled} style={{ width: 150 }} popupMatchSelectWidth={220} options={unmarkedItems}
                        onChange={(unmarked: number) => { reset(); setSelection({ room: addingRoom, unmarked }); }} />}
                    <Button size="small" icon={<Plus size={14} />} disabled={disabled || !addingRoom || !guide} onClick={() => addingRoom && setSelection({ room: addingRoom, newFurniture: true })}>新增家具</Button>
                    <Button size="small" disabled={noStructure} onClick={() => {
                        if (addingRoom) { setSelection({ room: addingRoom }); setKind("door"); setEnds([]); }
                    }}>补标门窗</Button>
                    <Button size="small" icon={<PencilRuler size={14} />} disabled={noStructure} onClick={() => { setNotice(""); setEditingStructure({}); }}>校正墙线</Button></>}
                {!editingStructure && !selection && <Button size="small" icon={<Download size={14} />} className="ml-auto" loading={downloading} title="按原图像素导出，未标定比例"
                    disabled={disabled || !located.length || !guide} onClick={() => void download()}>导出草图 DXF</Button>}
                {placement && <span role="status">在「{rooms.find((r) => r.id === placement.roomId)?.name}」点选{placement.name}
                    {placement.pickingCorners ? placement.first ? "的另一对角" : "占地的第一个角" : "的位置"}</span>}
                {ends && ends.length < 2 && <span role="status">点选洞口的第 {ends.length + 1} 个端点</span>}
            </div>
            {guide && <div className="max-h-[58dvh] overflow-auto">
                <div className="relative mx-auto" style={{ width: zoom + "%" }}>
                    <img className="block w-full" src={(guide.furnitureReference ?? guide.reference).dataUrl} alt="全屋家具和门窗标注" draggable={false} />
                    {overlay && !editingStructure && (draft || showAll) && <>
                        {placement && <img className="pointer-events-none absolute bg-white" style={overlay} src={floorPlan.url} alt="" draggable={false} />}
                        <svg className="pointer-events-none absolute" style={overlay} viewBox={`0 0 ${floorPlan.width} ${floorPlan.height}`} preserveAspectRatio="none" aria-hidden>
                            {showAll && guide.marks.map((m) => {
                                if (m.sourceIndex === undefined || draft && m.roomId === selection?.room.id) return null;
                                const item = guide.rooms.find(({ id }) => id === m.roomId)?.furniturePlan?.[m.sourceIndex];
                                return item && <Footprint key={m.id} item={item} image={floorPlan} active={false} />;
                            })}
                            {showAll && draft?.rows.map((entry) => entry !== draft.selected && <Footprint key={entry.key} item={entry.item} image={floorPlan} active={false} />)}
                            {draft?.selected && <Footprint item={draft.selected.item} image={floorPlan} active />}
                        </svg>
                    </>}
                    {guide.labels.map((label) => <button type="button" key={label.id} aria-label={"编辑 " + label.id + " " + (guide.marks.find((m) => m.id === label.id)?.name ?? "")}
                        className="absolute rounded hover:bg-cyan-600/15 focus:ring-2" style={{ left: label.left * 100 + "%", top: label.top * 100 + "%", width: label.width * 100 + "%", height: label.height * 100 + "%" }}
                        disabled={disabled || picking || !!editingStructure} onClick={() => {
                            if (draft?.dirty) { setNotice("请先保存或取消当前家具修改。"); return; }
                            const item = guide.marks.find((m) => m.id === label.id); if (item) choose(item);
                        }} />)}
                    {ends?.map((p, i) => rect && <span key={i} className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-600"
                        style={{ left: (rect.left + p.x * rect.width) * 100 + "%", top: (rect.top + p.y * rect.height) * 100 + "%" }} />)}
                    {picking && rect && <PickLayer pick={pick} placement={placement} rect={rect} />}
                    {editingStructure && addingRoom && rect && <RoomStructureEditor room={addingRoom} initialIndex={editingStructure.index} image={floorPlan} rect={rect}
                        disabled={disabled} toolbar={addButtonHost} onSave={onSaveOpening} onCancel={reset} />}
                </div>
            </div>}
            {selection && <div className="mt-2 max-h-[25dvh] overflow-auto">
                <strong>{mark ? mark.id + " " + mark.name : selection.room.name + (selection.newFurniture ? " · 新增家具"
                    : editIndex !== undefined ? ` · 清单第 ${editIndex + 1} 项` : " · 新增门窗")}</strong>
                {selection.newFurniture || editIndex !== undefined ? <RoomFurnitureEditor key={mark?.id ?? selection.room.id} room={selection.room} rooms={located} initialIndex={editIndex} startWithNew={selection.newFurniture}
                    images={images} planImage={floorPlan} onPreview={setDraft} addButtonHost={addButtonHost} disabled={disabled} onCancel={reset} onPickPosition={setPlacement} onSave={(room, rows) => {
                        const error = onSave(room, rows); if (!error) reset(); return error;
                    }} /> : <div className="my-2 flex flex-wrap items-center gap-2">
                    <Select size="small" aria-label="洞口类别" style={{ width: 100 }} disabled={disabled} value={kind} onChange={setKind}
                        options={[{ value: "door", label: "门洞" }, { value: "window", label: "普通窗" }, { value: "glazing", label: "落地窗" }]} />
                    <Button size="small" onClick={() => setEnds([])}>重选两端</Button>
                    <Button size="small" type="primary" disabled={disabled || (ends ? ends.length !== 2 : !original)} onClick={() => saveEdge()}>保存</Button>
                    {original && <Button size="small" danger disabled={disabled} onClick={() => saveEdge(true)}>移除</Button>}
                    <Button size="small" onClick={reset}>取消</Button>
                </div>}
            </div>}
            {notice && <p role="status">{notice}</p>}
        </Modal>
    </>;
}
