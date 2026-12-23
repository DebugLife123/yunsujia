import { useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Button, Select } from "antd";
import type { CanvasImageAsset } from "@infinite-canvas/core";
import type { InteriorWorkflowRoom as Room } from "./interior-workflow-persistence";
import { planDistance, planInterpolate, pointInPlanPolygon } from "./floor-plan-editor/layout";
import { roomLocationBounds, type RoomPoint } from "./room-location";
import type { OpeningEdit } from "./room-openings";

type Edge = NonNullable<OpeningEdit["original"]>;
type Draft = { index?: number; kind: Edge["kind"]; points: RoomPoint[] };
type Props = {
    room: Room;
    initialIndex?: number;
    image: CanvasImageAsset;
    rect: { left: number; top: number; width: number; height: number };
    disabled?: boolean;
    toolbar: HTMLElement | null;
    onSave: (room: Room, edit: OpeningEdit) => string | undefined;
    onCancel: () => void;
};

const labels = { wall: "墙段", open: "开放口", door: "门洞", window: "窗", glazing: "落地窗" };
const colors = { wall: "#1d4ed8", open: "#0f766e", door: "#b45309", window: "#9333ea", glazing: "#9333ea" };
const kinds = Object.entries(labels).map(([value, label]) => ({ value, label }));
const percent = (v: number) => v * 100 + "%";
function imagePoint(event: MouseEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = (v: number) => Math.min(1, Math.max(0, v));
    return { x: ratio((event.clientX - rect.left) / rect.width), y: ratio((event.clientY - rect.top) / rect.height) };
}

// The room polygon is only a guard against clicking another room. Never
// generate a wall from a room selection or snap openings to a selection.
export function RoomStructureEditor({ room, image, rect, toolbar, disabled, initialIndex, onSave, onCancel }: Props) {
    const edges = room.layoutAnalysis?.structureEdges ?? [];
    const select = (index: number) => {
        const edge = edges[index];
        return edge && { index, kind: edge.kind, points: [edge.from, edge.to] };
    };
    const [draft, setDraft] = useState<Draft | undefined>(() => initialIndex === undefined ? undefined : select(initialIndex));
    const [hover, setHover] = useState<RoomPoint>();
    const [error, setError] = useState("");
    const original = draft?.index === undefined ? undefined : edges[draft.index];
    const picking = draft && draft.points.length < 2;
    const choose = (index: number) => {
        setError("");
        setHover(undefined);
        setDraft(select(index));
    };
    const pick = (point: RoomPoint) => {
        if (!draft || !picking || disabled || !room.location) return;
        const start = draft.points[0];
        const px = ({ x, y }: RoomPoint) => ({ x: x * image.width, y: y * image.height });
        if (start && planDistance(px(start), px(point)) < 2) {
            setError("两端距离太近，请重新点选终点。");
            return;
        }
        const polygon = room.location.points.map(px);
        const bounds = roomLocationBounds({ points: polygon });
        const margin = Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top) * 0.12;
        const probes = start ? [0.25, 0.5, 0.75, 1].map((t) => planInterpolate(start, point, t)) : [point];
        if (probes.some((p) => !pointInPlanPolygon(px(p), polygon, margin))) {
            setError("请在「" + room.name + "」范围内或墙边选点。");
            return;
        }
        setError("");
        setHover(undefined);
        setDraft({ ...draft, points: [...draft.points, point] });
    };
    const save = (remove = false) => {
        if (!draft || disabled || (remove ? !original : picking)) return;
        const [from, to] = draft.points;
        const message = onSave(room, { original, replacement: remove ? undefined : { kind: draft.kind, from, to } });
        if (message) setError(message);
        else onCancel();
    };
    const name = (i: number) => (i + 1) + " · " + labels[edges[i].kind];
    // Paint and hit-test openings on top of their source walls.
    const ordered = edges.map((edge, index) => ({ edge, index }))
        .sort((a, b) => Number(b.edge.kind === "wall") - Number(a.edge.kind === "wall"));
    const line = (edge: Edge, selected = false) => <line x1={percent(edge.from.x)} y1={percent(edge.from.y)}
        x2={percent(edge.to.x)} y2={percent(edge.to.y)} stroke={selected ? "#e11d48" : colors[edge.kind]}
        strokeWidth={selected ? 4 : 3} strokeLinecap="round" strokeDasharray={edge.kind === "open" ? "7 5" : undefined}
        pointerEvents="none" />;
    return <>
        {toolbar && createPortal(<>
            <strong>{room.name}</strong>
            {!!edges.length && <Select size="small" aria-label="选择结构线段" placeholder="点选图中线段" style={{ width: 142 }}
                disabled={disabled} value={draft?.index} onChange={choose} options={edges.map((_, i) => ({ value: i, label: name(i) }))} />}
            {!draft && <Button size="small" disabled={disabled} onClick={() => setDraft({ kind: "wall", points: [] })}>补画墙或开放口</Button>}
            {draft && <>
                <Select aria-label="线段类别" size="small" style={{ width: 96 }} disabled={disabled}
                    value={draft.kind} options={kinds} onChange={(kind) => setDraft({ ...draft, kind })} />
                <Button size="small" disabled={disabled} onClick={() => { setDraft({ ...draft, points: [] }); setError(""); }}>重选两端</Button>
                <Button size="small" type="primary" disabled={disabled || picking} onClick={() => save()}>保存</Button>
                {original && <Button size="small" danger disabled={disabled} onClick={() => save(true)}>移除</Button>}
            </>}
            <Button size="small" onClick={onCancel}>{draft ? "取消" : "完成"}</Button>
            <span role="status" className="text-xs">{error || (draft && picking ? "点选" + labels[draft.kind] + "的" + (draft.points.length ? "终点" : "起点")
                : draft ? "红色为当前修改" : "蓝色为墙段，绿色虚线为开放口")}</span>
        </>, toolbar)}
        <div className="absolute inset-0 bg-white">
            <div className="absolute" style={{ left: percent(rect.left), top: percent(rect.top), width: percent(rect.width), height: percent(rect.height) }}>
                <img src={image.url} alt="原始户型" draggable={false} className="absolute inset-0 h-full w-full" />
                <svg className={"absolute inset-0 h-full w-full" + (picking ? " cursor-crosshair" : "")}
                    aria-label="校正墙线" onClick={picking ? (event) => pick(imagePoint(event)) : undefined}
                    onPointerMove={draft?.points.length === 1 && !disabled ? (event) => setHover(imagePoint(event)) : undefined}
                    onPointerLeave={() => setHover(undefined)}>
                    {ordered.map(({ edge, index: i }) => <g key={i} opacity={i === draft?.index ? 0.25 : 1}>
                        {line(edge)}
                        {!picking && !disabled && <line x1={percent(edge.from.x)} y1={percent(edge.from.y)} x2={percent(edge.to.x)} y2={percent(edge.to.y)}
                            stroke="transparent" strokeWidth={16} className="cursor-pointer" onClick={() => choose(i)}><title>{name(i)}</title></line>}
                    </g>)}
                    {draft?.points.length === 1 && hover && <g opacity={0.6}>{line({ kind: draft.kind, from: draft.points[0], to: hover }, true)}</g>}
                    {draft?.points.length === 2 && line({ kind: draft.kind, from: draft.points[0], to: draft.points[1] }, true)}
                    {draft?.points.map((p, i) => <circle key={i} cx={percent(p.x)} cy={percent(p.y)} r="4" fill="#e11d48" stroke="white" pointerEvents="none" />)}
                </svg>
            </div>
        </div>
    </>;
}
