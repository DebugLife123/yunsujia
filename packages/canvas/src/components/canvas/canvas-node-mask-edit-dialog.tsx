import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Button, Checkbox, Input, Modal, Select, Slider, Tooltip } from "antd";
import { Brush, Eraser, ImagePlus, Redo2, RotateCcw, Undo2, WandSparkles, X, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslation } from "react-i18next";

import { readImageMeta } from "../../lib/image-utils";
import { buildMaskBinary, maskOverlayAlpha, maskOverlayColor, maskSelectionBounds } from "../../features/canvas/mask-image";
import type { CanvasMaskEditOptions } from "../../types/canvas";
import type { CanvasMaskLayoutContext } from "../../features/canvas/canvas-host";
import type { CanvasMaskRefinementRequest, CanvasMaskRefinementResult } from "../../features/canvas/mask-refinement";
import { commitCanvasMaskStroke, redoCanvasMaskStroke, resetCanvasMaskStrokeHistory, undoCanvasMaskStroke, type CanvasMaskStroke, type CanvasMaskDrawMode, type CanvasMaskPoint } from "../../features/canvas/mask-stroke-history";
import { useImageEditorViewport } from "./use-image-editor-viewport";
import { AssetPickerModal } from "./asset-picker-modal";
import type { CanvasAssetLibrary } from "../../features/canvas/asset-library";
import type { ReferenceImage } from "../../types/image";

export type CanvasImageMaskEditPayload = {
    prompt: string;
    maskDataUrl: string;
    action: "export" | "generate";
    intent: "edit";
    reference?: ReferenceImage;
    keepOutsideMask?: boolean;
    options?: CanvasMaskEditOptions;
    layoutReference?: ReferenceImage;
    layoutPrompt?: string;
    sourceSize: { width: number; height: number };
};

type BrushPreview = { x: number; y: number; size: number; adjusting: boolean };
type MaskEdit = CanvasMaskStroke | ImageData;
type RefineMask = (mask: Pick<CanvasMaskRefinementRequest, "maskDataUrl" | "positiveMaskDataUrl" | "negativeMaskDataUrl">, signal: AbortSignal) => Promise<CanvasMaskRefinementResult>;

const defaultBrushSize = 100;

export function CanvasNodeMaskEditDialog({ dataUrl, open, initialPrompt, initialRoomId, saving = false, canGenerate = true, library, onClose, onConfirm, onRefine, loadLayoutContext }: { dataUrl: string; open: boolean; initialPrompt?: string; initialRoomId?: string; saving?: boolean; canGenerate?: boolean; library?: CanvasAssetLibrary; onClose: () => void; onConfirm: (payload: CanvasImageMaskEditPayload) => void | Promise<void>; onRefine?: RefineMask; loadLayoutContext?: (signal: AbortSignal) => Promise<CanvasMaskLayoutContext | undefined> }) {
    const { t } = useTranslation();
    const maskCanvasRef = useRef<HTMLCanvasElement>(null);
    const previewCanvasRef = useRef<HTMLCanvasElement>(null);
    const drawingRef = useRef<{ active: boolean; stroke: CanvasMaskStroke | null }>({ active: false, stroke: null });
    const brushAdjustRef = useRef<{ active: boolean; pointerId: number; startX: number; startSize: number; previewX: number; previewY: number } | null>(null);
    const historyRef = useRef(resetCanvasMaskStrokeHistory<MaskEdit>());
    const refinementRef = useRef<AbortController | null>(null);
    const [refining, setRefining] = useState(false);
    const [image, setImage] = useState<{ width: number; height: number } | null>(null);
    const [prompt, setPrompt] = useState("");
    const [reference, setReference] = useState<ReferenceImage>();
    const [referencePickerOpen, setReferencePickerOpen] = useState(false);
    const [keepOutsideMask, setKeepOutsideMask] = useState(true);
    const [cropToSelection, setCropToSelection] = useState(true);
    const [featherRadius, setFeatherRadius] = useState(3);
    const [expansion, setExpansion] = useState(8);
    const [layoutContext, setLayoutContext] = useState<CanvasMaskLayoutContext>();
    const [layoutPreview, setLayoutPreview] = useState<{ roomId: string; reference: ReferenceImage }>();
    const [layoutChoice, setLayoutChoice] = useState("auto");
    const [layoutLoading, setLayoutLoading] = useState(Boolean(loadLayoutContext));
    const [layoutUnavailable, setLayoutUnavailable] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const submitController = useRef<AbortController | null>(null);
    const editingLocked = saving || refining || submitting;
    const [brushSize, setBrushSize] = useState(defaultBrushSize);
    const [mode, setMode] = useState<CanvasMaskDrawMode>("paint");
    const [error, setError] = useState("");
    const [historySize, setHistorySize] = useState(0);
    const [redoSize, setRedoSize] = useState(0);
    const [maskRevision, setMaskRevision] = useState(0);
    const [brushPreview, setBrushPreview] = useState<BrushPreview | null>(null);
    const viewport = useImageEditorViewport(image, open);

    useEffect(() => {
        if (!open) return;
        setPrompt(initialPrompt ?? "");
        setReference(undefined);
        setReferencePickerOpen(false);
        setKeepOutsideMask(true);
        setCropToSelection(true);
        setFeatherRadius(3);
        setExpansion(8);
        setLayoutContext(undefined);
        setLayoutPreview(undefined);
        setLayoutChoice("auto");
        setLayoutUnavailable(false);
        setLayoutLoading(Boolean(loadLayoutContext));
        setBrushSize(defaultBrushSize);
        setMode("paint");
        setError("");
        setRefining(false);
        setHistorySize(0);
        setRedoSize(0);
        setBrushPreview(null);
        historyRef.current = resetCanvasMaskStrokeHistory<MaskEdit>();
        brushAdjustRef.current = null;
        drawingRef.current = { active: false, stroke: null };
        const controller = new AbortController();
        void readImageMeta(dataUrl).then((size) => { if (!controller.signal.aborted) setImage(size); }).catch(() => {
            if (!controller.signal.aborted) setError(t("canvas.projectPage.maskFailed"));
        });
        if (loadLayoutContext) void loadLayoutContext(controller.signal).then((context) => {
            if (!controller.signal.aborted) {
                setLayoutContext(context);
                if (initialRoomId && context?.rooms.some(({ id }) => id === initialRoomId)) setLayoutChoice(initialRoomId);
            }
        }).catch(() => {
            if (!controller.signal.aborted) setLayoutUnavailable(true);
        }).finally(() => {
            if (!controller.signal.aborted) setLayoutLoading(false);
        });
        return () => {
            controller.abort();
            submitController.current?.abort();
            refinementRef.current?.abort();
            refinementRef.current = null;
        };
    }, [dataUrl, open, initialPrompt, initialRoomId]);

    useEffect(() => {
        clearCanvas(maskCanvasRef.current);
        clearCanvas(previewCanvasRef.current);
    }, [image]);

    const paintedRoom = useMemo(() => layoutContext && historySize && maskCanvasRef.current
        ? resolveLayoutRoom(layoutContext, maskCanvasRef.current) : undefined, [layoutContext, historySize, maskRevision, redoSize]);
    const targetText = prompt.replace(/[「」“”]/g, "");
    const namedRoom = layoutChoice === "auto" && layoutContext?.rooms.filter(({ name }) =>
        [`这个区域是${name}`, `该区域是${name}`, `目标房间是${name}`, `房间：${name}`].some((phrase) => targetText.includes(phrase)));
    const matchedRoom = layoutChoice === "auto" ? namedRoom && namedRoom.length === 1 ? namedRoom[0] : paintedRoom
        : layoutChoice === "none" ? undefined : layoutContext?.rooms.find(({ id }) => id === layoutChoice);
    const matchedRoomId = matchedRoom?.id;
    const preview = layoutPreview?.roomId === matchedRoomId ? layoutPreview?.reference : undefined;
    const useLocalPlan = Boolean(matchedRoomId && reference?.assetId && reference.assetId === layoutContext?.floorPlanAssetId);
    const extraReference = useLocalPlan ? undefined : reference;

    useEffect(() => {
        setLayoutPreview(undefined);
        if (!layoutContext || !matchedRoomId) return;
        const controller = new AbortController();
        void layoutContext.readReference(matchedRoomId, controller.signal).then((reference) => {
            if (reference && !controller.signal.aborted) setLayoutPreview({ roomId: matchedRoomId, reference });
        }).catch(() => {
            if (!controller.signal.aborted) setError(t("canvas.editors.maskRoomUnavailable"));
        });
        return () => controller.abort();
    }, [layoutContext, matchedRoomId, t]);

    const draw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (saving || submitController.current || refinementRef.current) return;
        const point = readCanvasPoint(event.currentTarget, event.clientX, event.clientY);
        const maskCanvas = maskCanvasRef.current;
        const context = maskCanvas?.getContext("2d", { willReadFrequently: true });
        const previewContext = previewCanvasRef.current?.getContext("2d");
        const stroke = drawingRef.current.stroke;
        if (!maskCanvas || !context || !previewContext || !stroke) return;
        configureStrokeContext(context, stroke);
        configurePreviewStrokeContext(previewContext, stroke);
        const last = stroke.points.at(-1);
        drawMaskStroke(context, last || point, point, stroke.size);
        drawMaskStroke(previewContext, last || point, point, stroke.size);
        stroke.points.push(point);
        if (stroke.mode === "paint") {
            setError("");
        }
    };

    const updateBrushPreview = (event: ReactPointerEvent<HTMLCanvasElement>, size = brushSize, adjusting = false) => {
        setBrushPreview({
            x: event.clientX,
            y: event.clientY,
            size,
            adjusting,
        });
    };

    const startDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (saving || submitController.current || refinementRef.current) return;
        if ((event.button === 0 || event.button === 2) && event.altKey) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            brushAdjustRef.current = {
                active: true,
                pointerId: event.pointerId,
                startX: event.clientX,
                startSize: brushSize,
                previewX: event.clientX,
                previewY: event.clientY,
            };
            updateBrushPreview(event, brushSize, true);
            return;
        }
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        updateBrushPreview(event);
        drawingRef.current = { active: true, stroke: { mode, size: brushSize, points: [] } };
        draw(event);
    };

    const moveDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (saving || submitController.current || refinementRef.current) return;
        const brushAdjust = brushAdjustRef.current;
        if (brushAdjust?.active && event.pointerId === brushAdjust.pointerId) {
            event.preventDefault();
            event.stopPropagation();
            const nextSize = clampBrushSize(brushAdjust.startSize + event.clientX - brushAdjust.startX);
            setBrushSize(nextSize);
            setBrushPreview({
                x: brushAdjust.previewX,
                y: brushAdjust.previewY,
                size: nextSize,
                adjusting: true,
            });
            return;
        }
        updateBrushPreview(event);
        if (!drawingRef.current.active) return;
        event.preventDefault();
        draw(event);
    };

    const stopDraw = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const brushAdjust = brushAdjustRef.current;
        if (brushAdjust?.active && event.pointerId === brushAdjust.pointerId) {
            brushAdjustRef.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
            updateBrushPreview(event, brushSize);
            return;
        }
        const stroke = drawingRef.current.stroke;
        drawingRef.current = { active: false, stroke: null };
        if (event.type === "pointercancel") {
            replayMask(historyRef.current.undo, maskCanvasRef.current, previewCanvasRef.current);
            return;
        }
        if (stroke?.points.length) {
            historyRef.current = commitCanvasMaskStroke(historyRef.current, stroke);
            setHistorySize(historyRef.current.undo.length);
            setRedoSize(historyRef.current.redo.length);
            setMaskRevision((revision) => revision + 1);
        }
    };

    const undoMask = useCallback(() => {
        if (saving || submitController.current || refinementRef.current || drawingRef.current.active || !historyRef.current.undo.length) return;
        historyRef.current = undoCanvasMaskStroke(historyRef.current);
        setHistorySize(historyRef.current.undo.length);
        setRedoSize(historyRef.current.redo.length);
        replayMask(historyRef.current.undo, maskCanvasRef.current, previewCanvasRef.current);
        setError("");
    }, [saving]);

    const redoMask = useCallback(() => {
        if (saving || submitController.current || refinementRef.current || drawingRef.current.active || !historyRef.current.redo.length) return;
        historyRef.current = redoCanvasMaskStroke(historyRef.current);
        setHistorySize(historyRef.current.undo.length);
        setRedoSize(historyRef.current.redo.length);
        replayMask(historyRef.current.undo, maskCanvasRef.current, previewCanvasRef.current);
        setError("");
    }, [saving]);

    const resetMask = () => {
        if (saving || submitController.current || refinementRef.current) return;
        historyRef.current = resetCanvasMaskStrokeHistory<MaskEdit>();
        setHistorySize(0);
        setRedoSize(0);
        clearCanvas(maskCanvasRef.current);
        clearCanvas(previewCanvasRef.current);
        setError("");
    };

    const refineMask = async () => {
        const canvas = maskCanvasRef.current;
        if (!onRefine || !canvas || saving || submitController.current || refinementRef.current || drawingRef.current.active) return;
        const controller = new AbortController();
        refinementRef.current = controller;
        setRefining(true);
        setError("");
        try {
            if (!canvasHasPaint(canvas)) return setError(t("canvas.editors.maskRequired"));
            const result = await onRefine({
                maskDataUrl: buildMaskBinary(canvas),
                positiveMaskDataUrl: canvas.toDataURL("image/png"),
                negativeMaskDataUrl: buildNegativeMask(historyRef.current.undo, canvas),
            }, controller.signal);
            controller.signal.throwIfAborted();
            const selection = await decodeRefinedMask(result.maskDataUrl, canvas, t("canvas.editors.maskRefinementFailed"));
            controller.signal.throwIfAborted();
            historyRef.current = { undo: [...historyRef.current.undo, selection], redo: [] };
            replayMask(historyRef.current.undo, canvas, previewCanvasRef.current);
            setHistorySize(historyRef.current.undo.length);
            setRedoSize(0);
            setMaskRevision((revision) => revision + 1);
        } catch (error) {
            if (!controller.signal.aborted) setError(error instanceof Error ? error.message : t("canvas.editors.maskRefinementFailed"));
        } finally {
            if (refinementRef.current === controller) {
                refinementRef.current = null;
                setRefining(false);
            }
        }
    };

    useEffect(() => {
        if (!open) return;
        const handleKeyDown = (event: KeyboardEvent) => {
            if (referencePickerOpen) return;
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest("input,textarea,[contenteditable='true']")) return;
            const key = event.key.toLowerCase();
            const modifier = (event.metaKey || event.ctrlKey) && !event.altKey;
            const isUndo = modifier && !event.shiftKey && key === "z";
            const isRedo = modifier && ((event.shiftKey && key === "z") || (!event.shiftKey && key === "y"));
            if (!isUndo && !isRedo) return;
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            if (isRedo) redoMask();
            else undoMask();
        };
        window.addEventListener("keydown", handleKeyDown, true);
        return () => window.removeEventListener("keydown", handleKeyDown, true);
    }, [open, redoMask, undoMask, referencePickerOpen]);

    const submit = async (action: CanvasImageMaskEditPayload["action"]) => {
        if (saving || submitController.current || refinementRef.current || drawingRef.current.active || (action === "generate" && (!canGenerate || layoutLoading))) return;
        const nextPrompt = prompt.trim();
        const canvas = maskCanvasRef.current;
        if (action === "generate" && !nextPrompt) return setError(t("canvas.editors.maskPromptRequired"));
        if (!canvas) return;
        const controller = new AbortController();
        submitController.current = controller;
        setSubmitting(true);
        try {
            if (!canvasHasPaint(canvas)) return setError(t("canvas.editors.maskRequired"));
            const maskDataUrl = buildMaskBinary(canvas);
            const target = action === "generate" ? matchedRoom : undefined;
            const roomReference = target && (preview ?? await layoutContext?.readReference(target.id, controller.signal));
            if (target && !roomReference) throw new Error(t("canvas.editors.maskRoomUnavailable"));
            const prepared = target && roomReference && await layoutContext?.prepareLayout?.(target.id, roomReference, controller.signal, nextPrompt);
            controller.signal.throwIfAborted();
            const layoutReference = prepared?.reference ?? roomReference;
            const layoutPrompt = target && layoutReference ? [
                `第${extraReference ? 4 : 3}张是「${target.name}」的标注户型局部。蓝线圈定的房间对应第2张蓝色遮罩指向的位置。按局部户型核对该房间的边界、门窗和家具占地，保持第1张的取景与方向。成图去除标注线。`,
                extraReference && "第3张为补充参考。家具摆位、朝向和门窗以标注户型局部为准，明确要求变更的位置除外。",
                prepared?.prompt ?? [target.prompt, target.furniture].filter(Boolean).join("\n"),
                "具体修改按设计师填写的要求执行。对清单没有可靠位置的物件，以局部户型可辨认的位置为准。没有要求搬动的家具保留户型中的相对位置。",
            ].filter(Boolean).join("\n") : undefined;
            await onConfirm({ prompt: nextPrompt, maskDataUrl, action, intent: "edit", sourceSize: { width: canvas.width, height: canvas.height },
                ...(action === "generate" ? { reference: extraReference, keepOutsideMask, options: { cropToSelection, featherRadius },
                    layoutReference, layoutPrompt } : {}),
            });
        } catch (error) {
            if (!controller.signal.aborted) setError(error instanceof Error ? error.message : t("canvas.projectPage.maskFailed"));
        } finally {
            if (submitController.current === controller) {
                submitController.current = null;
                if (!controller.signal.aborted) setSubmitting(false);
            }
        }
    };

    return <>
        <Modal className="canvas-overlay-modal" title={null} open={open && Boolean(dataUrl)} onCancel={() => { if (!saving) onClose(); }} closable={!saving} keyboard={!saving} footer={null} width="min(1280px, 94vw)" centered destroyOnHidden transitionName="" maskTransitionName="">
            <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(340px,390px)]" data-canvas-no-zoom>
                <div
                    ref={viewport.viewportRef}
                    {...viewport.panHandlers}
                    className={`relative h-[min(68dvh,720px)] min-h-[220px] min-w-0 overflow-hidden rounded-xl border border-black/10 bg-transparent dark:border-white/10 lg:h-[min(80dvh,850px)] ${viewport.isPanning ? "cursor-grabbing" : viewport.spacePressed ? "cursor-grab" : ""}`}
                >
                    <div className="relative" style={viewport.contentStyle}>
                        <div ref={viewport.stageRef} className="absolute isolate overflow-hidden rounded-lg bg-transparent select-none [backface-visibility:hidden] [contain:layout_paint] [transform:translateZ(0)]" style={viewport.stageStyle}>
                            {image ? (
                                <>
                                    <canvas ref={maskCanvasRef} width={image.width} height={image.height} className="hidden" />
                                    <div className="absolute left-0 top-0 [backface-visibility:hidden]" style={viewport.mediaStyle}>
                                        <img src={dataUrl} alt="" className="absolute inset-0 block h-full w-full bg-transparent object-contain" draggable={false} />
                                        <canvas
                                            ref={previewCanvasRef}
                                            width={image.width}
                                            height={image.height}
                                            className="absolute inset-0 h-full w-full touch-none cursor-none"
                                            style={{ opacity: maskOverlayAlpha }}
                                            onPointerDown={startDraw}
                                            onPointerMove={moveDraw}
                                            onPointerUp={stopDraw}
                                            onPointerCancel={stopDraw}
                                            onPointerEnter={(event) => updateBrushPreview(event)}
                                            onPointerLeave={() => {
                                                if (!drawingRef.current.active && !brushAdjustRef.current?.active) setBrushPreview(null);
                                            }}
                                            onContextMenu={(event) => event.preventDefault()}
                                        />
                                    </div>
                                </>
                            ) : null}
                        </div>
                    </div>
                </div>
                {brushPreview
                    ? createPortal(
                          <div
                              className={`pointer-events-none fixed z-[1100] rounded-full border-2 ${brushPreview.adjusting ? "border-[#fbbf24] bg-black/10" : "border-white/90 bg-black/5"} shadow-[0_0_0_1px_rgba(0,0,0,.8)]`}
                              style={{ left: brushPreview.x, top: brushPreview.y, width: Math.max(4, brushPreview.size * viewport.imageScale), aspectRatio: 1, transform: "translate(-50%, -50%)" }}
                          >
                              {brushPreview.adjusting ? <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded bg-black/75 px-1.5 py-0.5 text-xs font-semibold text-white">{brushSize}px</span> : null}
                          </div>,
                          document.body,
                      )
                    : null}

                <div className="flex min-h-0 min-w-0 flex-col lg:h-[min(80dvh,850px)]">
                    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden pr-2 lg:overflow-y-auto">
                        <div>
                            <h2 className="text-xl font-semibold">{t("canvas.editors.maskTitle")}</h2>
                            <div className="mt-2 text-sm opacity-60">{image ? `${image.width} x ${image.height}px` : t("canvas.editors.loading")}</div>
                            <div className="mt-2 text-xs leading-5 opacity-55">{t("canvas.editors.maskHint")}</div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <Button disabled={editingLocked} type={mode === "paint" ? "primary" : "default"} icon={<Brush className="size-4" />} onClick={() => setMode("paint")}>
                                {t("canvas.editors.brush")}
                            </Button>
                            <Button disabled={editingLocked} type={mode === "erase" ? "primary" : "default"} icon={<Eraser className="size-4" />} onClick={() => setMode("erase")}>
                                {t("canvas.editors.erase")}
                            </Button>
                        </div>

                        <div className="flex items-center justify-between rounded-lg border border-black/10 px-2 py-1 dark:border-white/10">
                            <Tooltip title={t("canvas.editors.undoMaskTitle")}>
                                <Button type="text" icon={<Undo2 className="size-4" />} disabled={editingLocked || !historySize} aria-label={t("canvas.editors.undoMask")} onClick={undoMask} />
                            </Tooltip>
                            <Tooltip title={t("canvas.editors.redoMaskTitle")}>
                                <Button type="text" icon={<Redo2 className="size-4" />} disabled={editingLocked || !redoSize} aria-label={t("canvas.editors.redoMask")} onClick={redoMask} />
                            </Tooltip>
                            <div className="flex items-center gap-1">
                                <Tooltip title={t("canvas.editors.zoomOut")}>
                                    <Button type="text" icon={<ZoomOut className="size-4" />} disabled={!viewport.canZoomOut} aria-label={t("canvas.editors.zoomOut")} onClick={viewport.zoomOut} />
                                </Tooltip>
                                <button type="button" className="min-w-14 text-center text-xs font-semibold tabular-nums opacity-70" onClick={viewport.resetZoom}>
                                    {Math.round(viewport.zoom * 100)}%
                                </button>
                                <Tooltip title={t("canvas.editors.zoomIn")}>
                                    <Button type="text" icon={<ZoomIn className="size-4" />} disabled={!viewport.canZoomIn} aria-label={t("canvas.editors.zoomIn")} onClick={viewport.zoomIn} />
                                </Tooltip>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <div className="flex items-center justify-between text-sm">
                                <span className="font-medium opacity-75">{t("canvas.editors.brushSize")}</span>
                                <span className="font-semibold">{brushSize}px</span>
                            </div>
                            <Slider disabled={editingLocked} min={8} max={160} step={2} value={brushSize} onChange={setBrushSize} />
                            {onRefine ? <Button type="text" loading={refining} disabled={editingLocked || !historySize} icon={<WandSparkles className="size-4" />} onClick={() => void refineMask()}>
                                {t("canvas.editors.maskRefine")}
                            </Button> : null}
                            <div className="flex items-center gap-2">
                                <span className="shrink-0 text-xs opacity-75">{t("canvas.editors.maskExpand")} {expansion}px</span>
                                <Slider className="min-w-12 flex-1" disabled={editingLocked || submitting} min={0} max={32} value={expansion} onChange={setExpansion} />
                                <Button size="small" disabled={editingLocked || submitting || !historySize || !expansion} onClick={() => {
                                    const canvas = maskCanvasRef.current;
                                    if (!canvas || !canvasHasPaint(canvas)) return;
                                    const expanded = expandMask(canvas, expansion);
                                    historyRef.current = { undo: [...historyRef.current.undo, expanded], redo: [] };
                                    replayMask(historyRef.current.undo, canvas, previewCanvasRef.current);
                                    setHistorySize(historyRef.current.undo.length); setRedoSize(0);
                                    setMaskRevision((revision) => revision + 1);
                                }}>{t("canvas.editors.maskApplyExpansion")}</Button>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <div className="text-sm font-medium opacity-75">{t("canvas.editors.editInstructions")}</div>
                            <Input.TextArea
                                disabled={editingLocked}
                                rows={6}
                                value={prompt}
                                status={error && !prompt.trim() ? "error" : undefined}
                                placeholder={t("canvas.editors.maskPlaceholder")}
                                onChange={(event) => {
                                    setPrompt(event.target.value);
                                    setError("");
                                }}
                            />
                            {error ? <div role="alert" className="text-xs font-medium text-[#ef4444]">{error}</div> : null}
                        </div>

                        {canGenerate ? <div className="space-y-2">
                            <Checkbox checked={keepOutsideMask} disabled={editingLocked} onChange={(event) => setKeepOutsideMask(event.target.checked)}>{t("canvas.editors.maskKeepOutside")}</Checkbox>
                            {keepOutsideMask ? <p className="text-xs opacity-60">{t("canvas.editors.maskKeepOutsideHint")}</p> : null}
                            {keepOutsideMask ? <div className="space-y-1">
                                <Checkbox checked={cropToSelection} disabled={editingLocked} onChange={(event) => setCropToSelection(event.target.checked)}>{t("canvas.editors.maskCrop")}</Checkbox>
                                <div className="flex items-center gap-2 text-xs"><span className="shrink-0 opacity-75">{t("canvas.editors.maskFeather")} {featherRadius}px</span>
                                    <Slider className="min-w-12 flex-1" disabled={editingLocked || submitting} min={0} max={20} value={featherRadius} onChange={setFeatherRadius} />
                                </div>
                            </div> : null}
                            {layoutContext?.rooms.length ? <div className="space-y-2 text-xs">
                                <span className="opacity-75">{t("canvas.editors.maskRoomLayout")}</span>
                                <Select aria-label={t("canvas.editors.maskRoomLayout")} className="w-full" size="small" disabled={editingLocked} value={layoutChoice} onChange={setLayoutChoice}
                                    options={[{ value: "auto", label: t("canvas.editors.maskAutoRoom") }, { value: "none", label: t("canvas.editors.maskNoRoom") }, ...layoutContext.rooms.map(({ id, name }) => ({ value: id, label: name }))]} />
                                {layoutChoice === "auto" && (historySize > 0 || matchedRoom) ? <p className="opacity-65">{matchedRoom
                                    ? t(matchedRoom === paintedRoom && matchedRoom.approximate ? "canvas.editors.maskEstimatedRoom" : "canvas.editors.maskMatchedRoom", { name: matchedRoom.name })
                                    : t("canvas.editors.maskRoomUncertain")}</p> : null}
                                {preview ? <details className="rounded-lg border border-black/10 p-2 dark:border-white/10">
                                    <summary className="cursor-pointer break-words">{t("canvas.editors.maskSentRoomReference", { name: matchedRoom?.name, index: extraReference ? 4 : 3 })}</summary>
                                    <img src={preview.dataUrl} alt={preview.name} className="mt-2 block max-h-60 w-full rounded object-contain" />
                                    {matchedRoom?.furniture ? <p className="mt-2 whitespace-pre-wrap break-words opacity-75">{matchedRoom.furniture}</p>
                                        : <p className="mt-2 opacity-65">{t("canvas.editors.maskFurnitureFromPlan")}</p>}
                                </details> : null}
                            </div> : null}
                            {layoutLoading ? <p className="text-xs opacity-60">{t("canvas.editors.maskRoomLoading")}</p> : null}
                            {layoutUnavailable ? <p className="text-xs opacity-60">{t("canvas.editors.maskRoomUnavailable")}</p> : null}
                            {library ? reference ? <div className="flex min-w-0 items-center gap-2 text-xs">
                                <img src={reference.dataUrl} alt="" className="size-9 shrink-0 rounded object-contain" />
                                <div className="min-w-0 flex-1">
                                    <p className="truncate" title={reference.name}>{reference.name}</p>
                                    {useLocalPlan ? <p className="break-words opacity-65">{t("canvas.editors.maskUseLocalInstead")}</p> : null}
                                </div>
                                <Button type="text" size="small" disabled={editingLocked} aria-label={t("canvas.editors.maskRemoveReference")} icon={<X className="size-4" />} onClick={() => setReference(undefined)} />
                            </div> : <Button type="text" size="small" disabled={editingLocked} icon={<ImagePlus className="size-4" />} onClick={() => setReferencePickerOpen(true)}>{t("canvas.editors.maskAddReference")}</Button> : null}
                        </div> : null}
                    </div>

                    <div className="mt-3 flex shrink-0 flex-wrap items-center gap-2 border-t border-black/10 pt-3 dark:border-white/10">
                        <Button size="small" disabled={editingLocked} icon={<RotateCcw className="size-4" />} onClick={resetMask}>
                            {t("canvas.editors.reset")}
                        </Button>
                        <Button size="small" disabled={editingLocked} icon={<ImagePlus className="size-4" />} onClick={() => void submit("export")}>
                            {t("canvas.editors.maskExport")}
                        </Button>
                        {canGenerate ? <Button size="small" className="ml-auto" disabled={editingLocked || layoutLoading} loading={submitting} type="primary" icon={<WandSparkles className="size-4" />} onClick={() => void submit("generate")}>
                            {submitting ? t("canvas.editors.maskRoomLoading") : t("canvas.editors.maskGenerate")}
                        </Button> : null}
                    </div>
                </div>
            </div>
        </Modal>
        {library ? <AssetPickerModal open={referencePickerOpen} library={library} defaultTab="project" imageOnly onClose={() => setReferencePickerOpen(false)} onInsert={(item) => {
            if (item.kind !== "image") return;
            setReference({ id: item.asset?.assetId ?? "mask-edit-reference", assetId: item.asset?.assetId, name: item.title,
                type: item.asset?.mimeType || "image/png", dataUrl: item.dataUrl, storageKey: item.storageKey ?? item.asset?.storageRef?.key });
            setReferencePickerOpen(false);
        }} /> : null}
    </>;
}

function readCanvasPoint(canvas: HTMLCanvasElement, clientX: number, clientY: number): CanvasMaskPoint {
    const rect = canvas.getBoundingClientRect();
    return {
        x: ((clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
        y: ((clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
}

function clampBrushSize(value: number) {
    return Math.min(160, Math.max(8, Math.round(value / 2) * 2));
}

function clearCanvas(canvas: HTMLCanvasElement | null) {
    const context = canvas?.getContext("2d", { willReadFrequently: true });
    if (!canvas || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
}

function drawMaskStroke(context: CanvasRenderingContext2D, from: CanvasMaskPoint, to: CanvasMaskPoint, size: number) {
    if (from.x === to.x && from.y === to.y) {
        context.beginPath();
        context.arc(to.x, to.y, size / 2, 0, Math.PI * 2);
        context.fill();
        return;
    }
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
}

function drawMaskEdit(context: CanvasRenderingContext2D, { points, size }: CanvasMaskStroke) {
    points.forEach((point, index) => drawMaskStroke(context, points[index - 1] || point, point, size));
}

function configureStrokeContext(context: CanvasRenderingContext2D, stroke: CanvasMaskStroke) {
    context.lineCap = "round";
    context.lineJoin = "round";
    context.lineWidth = stroke.size;
    context.globalCompositeOperation = stroke.mode === "paint" ? "source-over" : "destination-out";
    context.strokeStyle = "#000";
    context.fillStyle = "#000";
}

function configurePreviewStrokeContext(context: CanvasRenderingContext2D, stroke: CanvasMaskStroke) {
    context.lineCap = "round";
    context.lineJoin = "round";
    context.lineWidth = stroke.size;
    context.globalCompositeOperation = stroke.mode === "paint" ? "source-over" : "destination-out";
    context.strokeStyle = maskOverlayColor;
    context.fillStyle = maskOverlayColor;
}

function replayMask(strokes: MaskEdit[], maskCanvas: HTMLCanvasElement | null, previewCanvas: HTMLCanvasElement | null) {
    const context = maskCanvas?.getContext("2d", { willReadFrequently: true });
    const previewContext = previewCanvas?.getContext("2d");
    if (!maskCanvas || !context || !previewCanvas || !previewContext) return;
    context.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
    previewContext.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    for (const stroke of strokes) {
        if (!("points" in stroke)) {
            context.putImageData(stroke, 0, 0);
            previewContext.putImageData(stroke, 0, 0);
            previewContext.globalCompositeOperation = "source-in";
            previewContext.fillStyle = maskOverlayColor;
            previewContext.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
            continue;
        }
        configureStrokeContext(context, stroke);
        configurePreviewStrokeContext(previewContext, stroke);
        drawMaskEdit(context, stroke);
        drawMaskEdit(previewContext, stroke);
    }
}

function buildNegativeMask(edits: MaskEdit[], source: HTMLCanvasElement) {
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法读取擦除区域");
    for (const edit of edits) {
        if (!("points" in edit)) {
            context.globalCompositeOperation = "destination-out";
            const selection = document.createElement("canvas");
            selection.width = source.width; selection.height = source.height;
            selection.getContext("2d")?.putImageData(edit, 0, 0);
            context.drawImage(selection, 0, 0);
            continue;
        }
        configureStrokeContext(context, { ...edit, mode: edit.mode === "erase" ? "paint" : "erase" });
        drawMaskEdit(context, edit);
    }
    return canvas.toDataURL("image/png");
}

async function decodeRefinedMask(dataUrl: string, source: HTMLCanvasElement, errorMessage: string) {
    if (!dataUrl.startsWith("data:image/png;base64,")) throw new Error(errorMessage);
    const image = new Image();
    image.src = dataUrl;
    await image.decode().catch(() => { throw new Error(errorMessage); });
    if (image.naturalWidth !== source.width || image.naturalHeight !== source.height) throw new Error(errorMessage);
    const canvas = document.createElement("canvas");
    canvas.width = source.width;
    canvas.height = source.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error(errorMessage);
    context.drawImage(image, 0, 0);
    const selection = context.getImageData(0, 0, canvas.width, canvas.height);
    let hasSelection = false;
    for (let index = 3; index < selection.data.length; index += 4) {
        const selected = selection.data[index] < 128;
        selection.data[index] = selected ? 255 : 0;
        hasSelection ||= selected;
    }
    if (!hasSelection) throw new Error(errorMessage);
    return selection;
}

function canvasHasPaint(canvas: HTMLCanvasElement) {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return false;
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    for (let index = 3; index < data.length; index += 4) {
        if (data[index] > 0) return true;
    }
    return false;
}

function expandMask(canvas: HTMLCanvasElement, radius: number) {
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const { width, height } = canvas;
    const input = context.getImageData(0, 0, width, height);
    const expanded = context.createImageData(width, height);
    // Dilation in two passes; each selected pixel grows at most radius pixels per axis.
    const horizontal = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
        let count = 0;
        for (let x = -radius; x < width; x++) {
            if (x + radius < width && input.data[(y * width + x + radius) * 4 + 3]) count++;
            if (x - radius - 1 >= 0 && input.data[(y * width + x - radius - 1) * 4 + 3]) count--;
            if (x >= 0 && count > 0) horizontal[y * width + x] = 1;
        }
    }
    for (let x = 0; x < width; x++) {
        let count = 0;
        for (let y = -radius; y < height; y++) {
            if (y + radius < height) count += horizontal[(y + radius) * width + x];
            if (y - radius - 1 >= 0) count -= horizontal[(y - radius - 1) * width + x];
            if (y >= 0 && count > 0) expanded.data[(y * width + x) * 4 + 3] = 255;
        }
    }
    return expanded;
}

function resolveLayoutRoom(context: CanvasMaskLayoutContext, canvas: HTMLCanvasElement) {
    if (context.defaultRoomId) return context.rooms.find(({ id }) => id === context.defaultRoomId);
    const data = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height);
    const selected = data && maskSelectionBounds(data);
    if (!selected) return;
    if (!data) return;
    const { width, height } = data;
    const candidates = context.rooms.flatMap((room) => {
        const { bounds } = room;
        if (!bounds || (selected.x + selected.width) / width <= bounds.x || selected.x / width >= bounds.x + bounds.width
            || (selected.y + selected.height) / height <= bounds.y || selected.y / height >= bounds.y + bounds.height) return [];
        return [{ room, bounds, count: 0 }];
    });
    if (!candidates.length) return;
    const step = Math.max(1, Math.floor(Math.max(selected.width, selected.height) / 240));
    let painted = 0;
    for (let row = selected.y; row < selected.y + selected.height; row += step) {
        for (let col = selected.x; col < selected.x + selected.width; col += step) {
            if (data.data[(row * width + col) * 4 + 3] < 128) continue;
            painted++;
            const x = (col + 0.5) / width, y = (row + 0.5) / height;
            for (const sample of candidates) {
                const { bounds, room } = sample;
                if (x >= bounds.x && x <= bounds.x + bounds.width && y >= bounds.y && y <= bounds.y + bounds.height
                    && (!room.outline || insideRoomOutline(room.outline, x, y))) sample.count++;
            }
        }
    }
    const [best, second] = candidates.sort((a, b) => b.count - a.count);
    if (painted && best.count >= painted * 0.55 && best.count - (second?.count ?? 0) >= painted * 0.2) return best.room;
}

function insideRoomOutline(points: CanvasMaskPoint[], x: number, y: number) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i], b = points[j];
        if ((a.y > y) !== (b.y > y) && x < a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y)) inside = !inside;
    }
    return inside;
}
