import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Input, InputNumber, Select } from "antd";
import { nanoid } from "nanoid";
import type { InteriorRoomFurniturePlan as Item, InteriorWorkflowRoom as Room } from "./interior-workflow-persistence";
import { roomLocationBounds, roomRectangle, type RoomPoint } from "./room-location";
import { furnitureAnchor, withoutAiAppearance } from "./room-furniture-inventory";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { footprintCenter, footprintError, footprintFront, furnitureFronts, furnitureSymbolKind, rotateFurnitureQuarter, withFurnitureFront } from "./furniture-footprint";
import type { RoomFrame } from "./room-camera-frame";

export type DraftRow = { key: string; original?: Item; item: Item; roomId: string };

export function applyFurnitureEdits(rooms: Room[], source: Room, rows: DraftRow[]): Room[] {
    const removed = (source.furniturePlan ?? []).filter((item) => !rows.some((row) => row.original === item && row.roomId === source.id));
    return rooms.map((room) => {
        const incoming = rows.filter(({ roomId }) => roomId === room.id);
        const isSource = room.id === source.id;
        if (!isSource && !incoming.length) return room;
        const ids = incoming.flatMap(({ item }) => item.reference ? [item.reference.assetId] : []);
        const existing = (room.furniturePlan ?? []).map((item) =>
            room.furniturePlanSource === "manual" && !room.furnitureOmissions ? { ...item, edited: true as const } : item);
        const items = incoming.map(({ original, item }) => {
            if (isSource && original === item && !(source.furniturePlanSource === "manual" && !source.furnitureOmissions)) return item;
            if (!isSource || item.reference || original && original.category !== item.category) item = withoutAiAppearance(item);
            if (isSource && original && source.furniturePlanSource !== "manual" && original.category === item.category
                && original.count === item.count && original.relativePosition === item.relativePosition && original.symbol === item.symbol) return item;
            if (item.symbol && original?.category !== item.category) {
                const kind = furnitureSymbolKind(item.category);
                if (kind !== item.symbol.kind) item = { ...item, symbol: { ...item.symbol, kind, backEdge: undefined },
                    appearance: item.appearance === original?.appearance ? undefined : item.appearance };
            }
            return { ...item, edited: true as const, recognizedAs: isSource && original ? furnitureAnchor(original) : undefined };
        });
        const layoutEdited = !isSource || source.furniturePlanSource === "manual" || removed.length > 0 || items.some(({ edited }) => edited);
        return { ...room,
            referenceAssetIds: [...new Set([...room.referenceAssetIds, ...ids])],
            furnitureReferences: [...(room.furnitureReferences ?? []), ...(source.furnitureReferences ?? []).filter((product) =>
                ids.includes(product.assetId) && !room.furnitureReferences?.some((other) => other.assetId === product.assetId))],
            resultAssetId: undefined, furnitureNeedsReview: layoutEdited ? undefined : room.furnitureNeedsReview,
            furniturePlanSource: layoutEdited ? "manual" : room.furniturePlanSource, furniturePlan: isSource ? items : [...existing, ...items],
            furnitureOmissions: layoutEdited ? [...(room.furnitureOmissions ?? []), ...(isSource ? removed.map(furnitureAnchor) : [])] : room.furnitureOmissions };
    });
}

export type RoomFurnitureEditorProps = {
    addButtonHost?: HTMLElement | null;
    planImage?: RoomFrame;
    onPreview?: (draft: FurnitureEditPreview) => void;
    initialIndex?: number;
    startWithNew?: boolean;
    room: Room; rooms: Room[]; images: { value: string; label: string }[];
    onPickPosition: (pick?: FurniturePlacement) => void;
    disabled: boolean; onCancel: () => void; onSave: (source: Room, rows: DraftRow[]) => string | undefined;
};

export type FurnitureEditPreview = { rows: DraftRow[]; selected?: DraftRow; dirty: boolean };
export type FurniturePlacement = { roomId: string; name: string; pickingCorners?: boolean; first?: RoomPoint;
    pick: (point: RoomPoint, first?: RoomPoint) => string | void; cancel: () => void };

function furniturePositionText(center: RoomPoint, bounds: ReturnType<typeof roomLocationBounds>) {
    const percent = (offset: number, size: number) => Math.round(100 * Math.min(1, Math.max(0, offset / size)));
    const x = percent(center.x - bounds.left, bounds.right - bounds.left);
    const y = percent(center.y - bounds.top, bounds.bottom - bounds.top);
    return `中心约在选区左起 ${x}%、上起 ${y}%`;
}

export function RoomFurnitureEditor({ room, rooms, images, disabled, onPickPosition, onCancel, onSave, initialIndex, startWithNew,
    addButtonHost, planImage, onPreview }: RoomFurnitureEditorProps) {
    const [source] = useState(room);
    const [rows, setRows] = useState<DraftRow[]>(() => {
        const drafts: DraftRow[] = (source.furniturePlan ?? []).map((item) => ({ key: nanoid(), original: item, item, roomId: source.id }));
        if (startWithNew) drafts.push({ key: nanoid(), item: { category: "", count: 1, relativePosition: "" }, roomId: source.id });
        return drafts;
    });
    const [focusedKey] = useState(() => startWithNew ? rows.at(-1)?.key : initialIndex === undefined ? undefined : rows[initialIndex]?.key);
    const [selected, setSelected] = useState<string | undefined>(focusedKey);
    const [error, setError] = useState("");
    const [placing, setPlacing] = useState<"point" | "corners">();
    const row = rows.find((entry) => entry.key === selected);
    const target = rooms.find((entry) => entry.id === row?.roomId) ?? source;
    const bounds = target.location && roomLocationBounds(target.location);
    const dirty = rows.length !== (source.furniturePlan?.length ?? 0)
        || rows.some((entry) => entry.item !== entry.original || entry.roomId !== source.id);
    useEffect(() => { onPreview?.({ rows, selected: row, dirty }); }, [rows, row, dirty, onPreview]);
    useEffect(() => () => onPickPosition(undefined), [onPickPosition]);
    const stopPlacing = () => { setPlacing(undefined); setError(""); onPickPosition(undefined); };
    const placementError = (message: string) => { setError(message); return message; };
    const patch = (change: Partial<Item>, entry = row, roomId = entry?.roomId) => {
        if (!entry || !roomId) return;
        setError("");
        setRows((items) => items.map((item) => item.key === entry.key ? { ...item, roomId, item: { ...item.item, ...change } } : item));
    };
    const add = () => {
        const key = nanoid();
        setRows([...rows, { key, roomId: row?.roomId ?? source.id, item: { category: "", count: 1, relativePosition: "" } }]);
        setSelected(key);
        setError("");
        stopPlacing();
    };
    const remove = () => {
        const next = rows.filter((entry) => entry !== row);
        setRows(next);
        setSelected(next.find((entry) => !focusedKey || entry.key === focusedKey || !entry.original)?.key);
        stopPlacing();
    };
    const move = (id: string) => {
        const destination = rooms.find((entry) => entry.id === id);
        if (!row || !destination?.location) return;
        const symbol = row.item.symbol;
        const inRoom = symbol && !footprintError(symbol.footprint, destination.location.points, symbol.kind);
        const center = inRoom ? footprintCenter(symbol.footprint) : undefined;
        stopPlacing();
        patch({ relativePosition: center ? furniturePositionText(center, roomLocationBounds(destination.location)) : "", symbol: inRoom ? symbol : undefined }, row, id);
    };
    const setFootprint = (symbol: NonNullable<Item["symbol"]>, orientation?: string) => {
        if (!row || !bounds || !target.location) return;
        const failure = footprintError(symbol.footprint, target.location.points, symbol.kind);
        if (failure) return placementError(failure);
        patch({ symbol, orientation, relativePosition: furniturePositionText(footprintCenter(symbol.footprint), bounds),
            appearance: row.item.appearance?.split("，").filter((part) => !/选区|跨过|正面待确认/.test(part)).join("，") || undefined });
        stopPlacing();
    };
    const frame = (p: RoomPoint, first?: RoomPoint) => {
        if (!row || !planImage || !first) return;
        if (Math.abs(p.x - first.x) * planImage.width < 2 || Math.abs(p.y - first.y) * planImage.height < 2) {
            return placementError("框选范围太小，请点选家具占地的另一对角。");
        }
        const direction = footprintFront(row.item, planImage);
        const kind = furnitureSymbolKind(row.item.category);
        const existingShape = row.item.category === row.original?.category ? row.item.symbol?.shape : undefined;
        const shape = existingShape ?? (/圆桌|圆形|台灯/.test(row.item.category) ? "ellipse" : "polygon");
        return setFootprint(withFurnitureFront({
            kind: kind === "other" && row.original?.category === row.item.category ? row.item.symbol?.kind ?? kind : kind,
            shape, footprint: roomRectangle(first, p),
        }, direction, planImage, row.item.category), row.item.orientation);
    };
    const place = (center: RoomPoint) => {
        if (!row || !bounds || !target.location) return;
        const symbol = row.item.symbol;
        if (!(symbol?.kind === "low-cabinet" && symbol.footprint.length > 4)
            && !pointInPlanPolygon(center, target.location.points, 0.002)) return placementError("请点在所选房间的范围内。");
        const prior = symbol && roomLocationBounds({ points: symbol.footprint });
        const footprint = symbol && prior && symbol.footprint.map((p) => ({
            x: p.x + center.x - (prior.left + prior.right) / 2, y: p.y + center.y - (prior.top + prior.bottom) / 2,
        }));
        if (symbol && footprint) {
            const failure = footprintError(footprint, target.location.points, symbol.kind);
            if (failure) return placementError(failure);
        }
        patch({ relativePosition: furniturePositionText(center, bounds), symbol: symbol && footprint ? { ...symbol, footprint } : undefined });
        stopPlacing();
    };
    const save = () => {
        const invalid = rows.find((entry) => !entry.item.category.trim()
            || (entry.item.count !== null && (!Number.isSafeInteger(entry.item.count) || entry.item.count < 1)));
        if (invalid) { setSelected(invalid.key); setError("请填写家具名称，数量可留空或填正整数。"); return; }
        if (!dirty) { onCancel(); return; }
        const normalized = rows.map((entry) => entry.original === entry.item ? entry : { ...entry, item: {
            ...entry.item, category: entry.item.category.trim(), relativePosition: entry.item.relativePosition.trim() || "房内位置待指定",
            designDescription: entry.item.designDescription?.trim() || undefined,
        } });
        const failure = onSave(source, normalized);
        if (failure) setError(failure);
    };
    const addButton = <Button size="small" disabled={disabled} onClick={add}>新增家具</Button>;
    const symbol = row?.item.symbol;
    const front = row && planImage ? footprintFront(row.item, planImage) : "";
    const footprintTools = row && planImage && bounds && (row.item.count === 1 ? <>
        <Button size="small" disabled={disabled} type={placing === "corners" ? "primary" : "default"} onClick={() => {
            if (placing === "corners") { stopPlacing(); return; }
            setError(""); setPlacing("corners");
            onPickPosition({ roomId: target.id, name: row.item.category || "新家具", pickingCorners: true, pick: frame, cancel: stopPlacing });
        }}>{placing === "corners" ? "取消框选" : symbol ? "重框占地" : "框选占地"}</Button>
        {symbol && !placing && <>
            <Button size="small" disabled={disabled} onClick={() => {
                const rotated = rotateFurnitureQuarter({ ...row.item, symbol }, planImage);
                setFootprint(withFurnitureFront(rotated.symbol, rotated.orientation ?? "", planImage, row.item.category), rotated.orientation);
            }}>顺时针 90°</Button>
            <Select size="small" aria-label="家具正面朝向" disabled={disabled} value={front}
                options={["", ...furnitureFronts, ...(front.length === 2 ? [front] : [])].map((dir) => ({
                    value: dir, label: dir ? "正面朝图纸" + dir : "正面未指定",
                }))} onChange={(dir) => {
                    const kind = row.original?.category === row.item.category ? symbol.kind : furnitureSymbolKind(row.item.category);
                    patch({ symbol: withFurnitureFront({ ...symbol, kind }, dir, planImage, row.item.category), orientation: dir ? "图纸" + dir + "方" : undefined,
                        appearance: row.item.appearance?.replace(/正面待确认，?/, "") });
                }} />
        </>}
    </> : <span>仅单件家具可框选占地</span>);
    return <section aria-label={source.name + "家具清单"} className="my-2 space-y-2 border-l-2 pl-2 text-[11px]">
        {rows.map((entry, index) => {
            if (focusedKey && entry.key !== focusedKey && entry.original) return null;
            const expanded = entry.key === selected;
            const label = entry.item.category || "新家具";
            const assetId = entry.item.reference?.assetId;
            return <div key={entry.key} className="space-y-1">
                <div className="flex items-center gap-1">
                    <Input size="small" autoFocus={!entry.original && expanded} className="min-w-0 flex-1" aria-label={"第" + (index + 1) + "件家具名称"} placeholder="家具名称" disabled={disabled || (expanded && Boolean(placing))}
                        value={entry.item.category} onChange={(event) => patch({ category: event.target.value }, entry)} />
                    <InputNumber<number> size="small" style={{ width: 52 }} aria-label={label + "数量"} placeholder="数量" disabled={disabled || (expanded && Boolean(placing))}
                        min={1} precision={0} value={entry.item.count} onChange={(count) => patch({ count }, entry)} />
                    <Button size="small" type="text" disabled={disabled} aria-label={label + "设置"} aria-expanded={expanded}
                        onClick={() => { stopPlacing(); setSelected(expanded ? undefined : entry.key); }}>{expanded ? "收起" : "设置"}</Button>
                </div>
                {expanded && <div className="space-y-1.5 py-1">
                    <label className="block">生图外观{entry.item.designDescriptionSource === "ai" ? " · AI 建议" : entry.item.designDescriptionSource === "manual" ? " · 人工" : ""}
                        <Input.TextArea size="small" autoSize={{ minRows: 1, maxRows: 4 }} aria-label={label + "生图外观"}
                            placeholder="例如：灰白色布艺，原木扶手，低靠背" disabled={disabled}
                            value={entry.item.designDescription ?? ""} onChange={(event) => patch({ designDescription: event.target.value,
                                designDescriptionSource: event.target.value.trim() ? "manual" : undefined }, entry)} />
                    </label>
                    <label className="flex items-center gap-2">所属房间<Select size="small" className="min-w-0 flex-1" aria-label="所属房间" disabled={disabled}
                        value={entry.roomId} options={rooms.map(({ id, name }) => ({ value: id, label: name }))} onChange={move} /></label>
                    <label className="flex items-center gap-2">家具实物图<Select size="small" className="min-w-0 flex-1" aria-label={label + "实物图"} disabled={disabled}
                        showSearch optionFilterProp="label" value={assetId ?? (entry.item.reference === null ? "none" : "auto")}
                        options={[{ value: "auto", label: "按房间设置匹配" }, { value: "none", label: "不用实物图" }, ...images,
                            ...(assetId && !images.some(({ value }) => value === assetId) ? [{ value: assetId, label: "原绑定图片不可选" }] : [])]}
                        onChange={(value) => patch({ reference: value === "auto" ? undefined : value === "none" ? null : { assetId: value } })} /></label>
                    <div className="flex flex-wrap items-center gap-1">
                        {!addButtonHost && footprintTools}
                        <Button size="small" type="link" disabled={disabled || !bounds} onClick={() => {
                            if (placing === "point") { stopPlacing(); return; }
                            setError(""); setPlacing("point");
                            onPickPosition({ roomId: target.id, name: label, pick: place, cancel: stopPlacing });
                        }}>{placing === "point" ? "取消定位" : "户型上定位"}</Button>
                        <Button size="small" type="text" danger disabled={disabled} onClick={remove}>移除</Button>
                    </div>
                    {entry.item.relativePosition && <p className="break-words">{entry.item.relativePosition}</p>}
                </div>}
            </div>;
        })}
        {error && !addButtonHost && !placing && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-1">
            {addButtonHost ? createPortal(<>{addButton}{footprintTools}{error && <span role="alert">{error}</span>}</>, addButtonHost) : addButton}
            <Button size="small" type="primary" disabled={disabled || Boolean(placing)} onClick={save}>保存</Button>
            <Button size="small" type="text" onClick={onCancel}>取消</Button>
        </div>
    </section>;
}
