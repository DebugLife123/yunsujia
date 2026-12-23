import { Alert, Button, Checkbox, InputNumber, Modal, Popover, Select, Slider, Tooltip, theme as antdTheme } from "antd";
import { Armchair, Copy, Crosshair, DoorOpen, Download, Eye, Hand, House, Layers, ListOrdered, Minus, MousePointer2, Plus, Redo2, Ruler, SquareDashed, Trash2, TriangleAlert, Undo2 } from "lucide-react";
import Konva from "konva";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Arrow, Circle, Group, Image as PlanImage, Layer, Line, Rect, Shape, Stage, Text } from "react-konva";
import { nanoid } from "nanoid";
import { CanvasFurnitureLibrary, type CanvasProjectAsset } from "@infinite-canvas/core";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import type { CanvasFurnitureCatalog, CanvasFurnitureCatalogItem } from "@infinite-canvas/core/furniture-catalog";
import { isRoomLocationValid, roomLabelPoint, roomLocationBounds, type RoomCamera } from "../room-location";
import { roomCameraFan } from "../room-camera-frame";
import type { InteriorWorkflowRoom } from "../interior-workflow-persistence";
import { dxfSourceKey, dxfUnitMillimeters, getDxfImageTransform, type DxfFloorPlan } from "../dxf-floor-plan";
import { DraftingFields, EntityProperties, furnitureOptions, PaperExportFields, PlanNumber, WallCommandFields, WallMoveFields, type WallCommand } from "./properties";
import { downloadPlanFile } from "./drawing";
import { defaultDraftingStyle, type PaperSettings } from "./drafting-style";
import { dimensionFromPicks, dimensionSnapPoints, updatePlanDimensions, type DimensionPick } from "./dimensions";
import { renderFloorPlanPng } from "./png";
import { cadGuideSources, cadWallLayers, cadWallSegments, wallBetweenCadEdges, wallSegmentKey, type CadWallSegment } from "./cad-wall";
import { cadGuideDistance, cadOpeningArcs, cadOpeningOnWall, type CadGuide } from "./cad-opening";
import { cadFurnitureShapes, fitCadFurniture, listCadFurniture, pickCadFurniture } from "./cad-furniture";
import { furnitureProfile, furnitureProfiles } from "./furniture-symbols";
import { readFurnitureModelPlan, saveFurnitureModelPlan } from "./furniture-model-plans";
import { ConflictOverlay } from "./conflict-overlay";
import { findPlanConflicts, type PlanConflict } from "./layout-conflicts";
import { movePlanWall } from "./move-wall";
import { updateRoomsForWalls, type RoomGeometryChange } from "./room-wall-boundary";
import { extendPlanWall, parallelWallDelta, splitPlanWall, splitWallCrossing, wallCrossing, wallExtensionFraction, type WallEndpoint } from "./wall-edit";
import { joinPlanWalls, oppositeWallEnd, wallJointPoint, type WallJointKind } from "./wall-joint";
import { linePoints, PlanEntityShape, PlanWallShape } from "./scene";
import { planWallOutline } from "./wall-outline";
import { catalogFurnitureSymbol, furniturePresets, entityLayer, nextWallConnections, openingError, placeFurnitureAt, planDistance, planEntityLabel, planInterpolate, planRoomEntities, projectToSegment, scaleOf, segmentIntersection, snapFurnitureToWall, wallOpenings, type FloorPlanLayout, type FurnitureSymbol, type PlanCadSource, type PlanDimensionAnchor, type PlanEntity, type PlanFurniture, type PlanLayer, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";

const tools = [
    { id: "select", label: "选择", Icon: MousePointer2 },
    { id: "pan", label: "平移", Icon: Hand },
    { id: "calibrate", label: "校准比例", Icon: Ruler },
    { id: "wall", label: "画墙", Icon: Minus },
    { id: "door", label: "添加门", Icon: DoorOpen },
    { id: "window", label: "添加窗", Icon: SquareDashed },
    { id: "open", label: "标记开放口", Icon: Plus },
    { id: "dimension", label: "标注尺寸", Icon: Ruler },
    { id: "dimension-chain", label: "连续尺寸", Icon: ListOrdered },
] as const;
type Tool = typeof tools[number]["id"] | "furniture" | "cad" | "cad-opening" | "cad-furniture";
type Viewport = { x: number; y: number; zoom: number };
type Draft = DimensionPick & { end?: PlanPoint };
type HistoryEntry = { layout: FloorPlanLayout; rooms: RoomGeometryChange[] };
const layerLabels: Record<PlanLayer, string> = { underlay: "户型底图", rooms: "房间与机位", walls: "墙体与门窗", furniture: "家具", dimensions: "尺寸标注" };
const layers = Object.keys(layerLabels) as PlanLayer[];
const emptyLocks = { underlay: true, rooms: true, walls: false, furniture: false, dimensions: false };
const openingTools = ["door", "window", "open"] as const;
const profileOptions = furnitureOptions.map(({ value, label }) => ({
    label,
    options: furnitureProfiles.filter(({ symbol }) => symbol === value).map(({ id, label }) => ({ value: id, label })),
}));
const defaultWallThickness = 150;

type Props = {
    theme: CanvasTheme;
    floorPlan: CanvasProjectAsset;
    initial?: FloorPlanLayout;
    cadUnderlay?: { plan: DxfFloorPlan; layer?: string };
    rooms: InteriorWorkflowRoom[];
    fixedRoomIds?: ReadonlySet<string>;
    initialRoomId?: string;
    cameraForRoom: (roomId: string) => RoomCamera | undefined;
    perspectiveFrame: { width: number; height: number };
    furnitureCatalog: CanvasFurnitureCatalog;
    importFurniture: (item: CanvasFurnitureCatalogItem, signal: AbortSignal) => Promise<string>;
    onSave: (layout: FloorPlanLayout, roomChanges: RoomGeometryChange[]) => boolean;
    onClose: () => void;
};

type PerspectivePreview = { roomName: string } & ({ status: "loading" } | { status: "ready"; url: string } | { status: "unavailable"; message: string });

export default function FloorPlanEditor({ theme, floorPlan, initial, cadUnderlay, rooms, fixedRoomIds, initialRoomId, cameraForRoom, perspectiveFrame, furnitureCatalog, importFurniture, onSave, onClose }: Props) {
    const roomsForWallEdits = useMemo(() => fixedRoomIds ? rooms.filter(({ id }) => !fixedRoomIds.has(id)) : rooms, [fixedRoomIds, rooms]);
    const [layout, setLayout] = useState<FloorPlanLayout>(() => initial ?? { floorPlanId: floorPlan.assetId, entities: [] });
    const layoutRef = useRef(layout);
    const history = useRef<{ past: HistoryEntry[]; future: HistoryEntry[] }>({ past: [], future: [] });
    const [image, setImage] = useState<HTMLImageElement>();
    const [error, setError] = useState("");
    const [exporting, setExporting] = useState(false);
    const exportRequest = useRef<AbortController | null>(null);
    const [perspectivePreview, setPerspectivePreview] = useState<PerspectivePreview>();
    const perspectiveRequest = useRef<AbortController | null>(null);
    const [tool, setTool] = useState<Tool>("select");
    const [profileId, setProfileId] = useState("sofa-straight");
    const [catalogPlacement, setCatalogPlacement] = useState<Omit<PlanFurniture, "id" | "center">>();
    const [savingModelPlan, setSavingModelPlan] = useState(false);
    const [savedModelPlan, setSavedModelPlan] = useState<PlanFurniture>();
    const catalogRequest = useRef<AbortController | null>(null);
    const [focusedRoom, setFocusedRoom] = useState(initialRoomId ?? "");
    const [selection, setSelection] = useState<string[]>([]);
    const [wallDragDelta, setWallDragDelta] = useState<PlanPoint>();
    const [wallCommand, setWallCommand] = useState<WallCommand>();
    const [wallCommandDistance, setWallCommandDistance] = useState<number | null>(null);
    const [wallCommandEndpoint, setWallCommandEndpoint] = useState<WallEndpoint>("end");
    const [wallCommandTargetId, setWallCommandTargetId] = useState<string>();
    const [wallCommandTargetEndpoint, setWallCommandTargetEndpoint] = useState<WallEndpoint>("start");
    const [wallCommandHover, setWallCommandHover] = useState<number>();
    const [cadLayer, setCadLayer] = useState(cadUnderlay?.layer ?? "");
    const [cadSelection, setCadSelection] = useState<Set<string>>(() => new Set());
    const [cadThickness, setCadThickness] = useState(defaultWallThickness);
    const [cadOpeningKind, setCadOpeningKind] = useState<PlanOpening["kind"]>("door");
    const [cadOpeningWallId, setCadOpeningWallId] = useState<string>();
    const [cadFurnitureId, setCadFurnitureId] = useState<string>();
    const [cadFurnitureAngle, setCadFurnitureAngle] = useState<number>();
    const [cadFurnitureSymbol, setCadFurnitureSymbol] = useState<FurnitureSymbol>("table");
    const [draft, setDraft] = useState<Draft>();
    const [chainPicks, setChainPicks] = useState<DimensionPick[]>([]);
    const [cursor, setCursor] = useState<DimensionPick>();
    const [marquee, setMarquee] = useState<{ start: PlanPoint; end: PlanPoint }>();
    const [calibrationLength, setCalibrationLength] = useState<number | null>(null);
    const [visible, setVisible] = useState<Record<PlanLayer, boolean>>({ underlay: true, rooms: true, walls: true, furniture: true, dimensions: true });
    const [locked, setLocked] = useState<Record<PlanLayer, boolean>>(emptyLocks);
    const [opacity, setOpacity] = useState(65);
    const [snapEnabled, setSnapEnabled] = useState(true);
    const [showConflicts, setShowConflicts] = useState(true);
    const [conflictsOpen, setConflictsOpen] = useState(false);
    const [focusedConflict, setFocusedConflict] = useState<string>();
    const [wallGap, setWallGap] = useState(0);
    const [wallForFurniture, setWallForFurniture] = useState<string>();
    const [size, setSize] = useState({ width: 0, height: 0 });
    const [view, setView] = useState<Viewport>();
    const viewportElement = useRef<HTMLDivElement>(null);
    const surface = useRef<Konva.Group>(null);
    const entityNodes = useRef(new Map<string, Konva.Group>());
    const { token } = antdTheme.useToken();
    const candidateCadPlan = cadUnderlay?.plan;
    const cadPlan = !layout.cadSource || layout.cadSource.sourceDxf === candidateCadPlan?.sourceDxf ? candidateCadPlan : undefined;
    const pickingCad = tool === "cad" || tool === "cad-opening";
    const pickingCadFurniture = tool === "cad-furniture";
    const adoptedCadSource = useMemo<PlanCadSource | undefined>(() => cadPlan && ({
        fileName: cadPlan.fileName, bounds: cadPlan.bounds, insertionUnits: cadPlan.insertionUnits, sourceDxf: cadPlan.sourceDxf,
    }), [cadPlan]);
    const cadSource = layout.cadSource ?? adoptedCadSource;
    const cadCalibration = useMemo(() => {
        if (!cadSource || !image) return;
        const unitInMillimeters = dxfUnitMillimeters(cadSource.insertionUnits);
        if (!unitInMillimeters) return;
        const transform = getDxfImageTransform(cadSource, image.naturalWidth, image.naturalHeight);
        return { start: { x: 0, y: 0 }, end: { x: image.naturalWidth, y: 0 }, distanceMm: image.naturalWidth * unitInMillimeters / transform.scale };
    }, [cadSource, image]);
    const effectiveLayout = { ...layout, cadSource, calibration: layout.calibration ?? cadCalibration };
    const drafting = layout.draftingStyle ?? defaultDraftingStyle;
    const unit = scaleOf(effectiveLayout.calibration);
    const profile = furnitureProfile(profileId);
    const furniturePlacement = tool === "furniture" ? catalogPlacement ?? (profile && {
        kind: "furniture" as const, name: profile.label, symbol: profile.symbol, widthMm: profile.widthMm,
        depthMm: profile.depthMm, profileId: profile.id, angle: 0,
    }) : undefined;
    const furniturePreview = furniturePlacement && cursor && unit && !locked.furniture && visible.furniture
        ? { ...furniturePlacement, id: "furniture-placement-preview", center: placeFurnitureAt(furniturePlacement, cursor.point, unit) } : undefined;
    const measuring = tool === "dimension" || tool === "dimension-chain";
    const dimensionSnaps = useMemo(() => measuring && unit && snapEnabled && visible.walls
        ? dimensionSnapPoints(layout.entities, unit) : [], [measuring, unit, snapEnabled, visible.walls, layout.entities]);
    const draftEnd = draft?.end ?? cursor?.point;
    const lastChainPick = chainPicks.at(-1);
    const chainPreview = cursor && lastChainPick && unit && planDistance(cursor.point, lastChainPick.point) * unit >= 1
        ? [...chainPicks, cursor] : chainPicks;
    const drawingOrder = useMemo(() => [
        ...layout.entities.filter(({ kind }) => kind !== "dimension"),
        ...layout.entities.filter(({ kind }) => kind === "dimension"),
    ], [layout.entities]);
    const selected = selection.length === 1 ? layout.entities.find(({ id }) => id === selection[0]) : undefined;
    const walls = useMemo(() => new Map(layout.entities.flatMap((entity) => entity.kind === "wall" ? [[entity.id, entity] as const] : [])), [layout.entities]);
    const cadFurnitureLayers = useMemo(() => cadPlan && listCadFurniture(cadPlan), [cadPlan]);
    const usedFurnitureSources = useMemo(() => new Set(layout.entities.flatMap((entity) =>
        entity.kind === "furniture" && entity.cadSourceId ? [entity.cadSourceId] : [])), [layout.entities]);
    const usedBlocks = useMemo(() => new Set(layout.entities.flatMap((entity) =>
        entity.kind === "wall" || "wallId" in entity ? entity.cadBlockIds ?? [] : [])), [layout.entities]);
    const usedCadSources = useMemo(() => {
        const byHandle = new Map<string, Set<number | undefined>>();
        for (const entity of layout.entities) {
            if (entity.kind === "dimension") continue;
            for (const source of entity.cadSources ?? []) {
                const key = dxfSourceKey(source);
                const used = byHandle.get(key) ?? new Set<number | undefined>();
                used.add(source.edge ?? source.cell);
                byHandle.set(key, used);
            }
        }
        return byHandle;
    }, [layout.entities]);
    const availableCadFurniture = useMemo(() => {
        if (!pickingCadFurniture || !cadPlan || !image || !cadFurnitureLayers) return [];
        const layerCandidates = cadLayer ? cadFurnitureLayers.get(cadLayer) ?? [] : [...cadFurnitureLayers.values()].flat();
        const available = layerCandidates.filter(({ id, source }) => {
            if (usedFurnitureSources.has(id) || usedBlocks.has(id)) return false;
            if (!source) return true;
            const used = usedCadSources.get(dxfSourceKey(source));
            return !used || (source.cell !== undefined && !used.has(undefined) && !used.has(source.cell));
        });
        return cadFurnitureShapes(cadPlan, available, image.naturalWidth, image.naturalHeight);
    }, [cadPlan, image, pickingCadFurniture, cadLayer, cadFurnitureLayers, usedFurnitureSources, usedBlocks, usedCadSources]);
    const selectedCadFurniture = availableCadFurniture.find(({ id }) => id === cadFurnitureId);
    const fittedCadFurniture = useMemo(() => selectedCadFurniture && unit
        ? fitCadFurniture(selectedCadFurniture, unit, cadFurnitureAngle ?? selectedCadFurniture.angle) : undefined,
        [selectedCadFurniture, unit, cadFurnitureAngle]);
    const cadLayers = useMemo(() => cadPlan ? cadWallLayers(cadPlan) : [], [cadPlan]);
    const cadOpeningLayers = useMemo(() => cadPlan
        ? [...new Set([...cadLayers, ...cadPlan.outlines.filter(({ arcs }) => arcs?.length).map(({ layer }) => layer)])] : [], [cadPlan, cadLayers]);
    const cadEdges = useMemo<CadGuide[]>(() => {
        if (!cadPlan || !image || !unit || !pickingCad) return [];
        const { naturalWidth, naturalHeight } = image;
        const lines = cadWallSegments(cadPlan, cadLayer, naturalWidth, naturalHeight, unit);
        return tool === "cad-opening" && cadOpeningKind === "door"
            ? [...lines, ...cadOpeningArcs(cadPlan, cadLayer, naturalWidth, naturalHeight)] : lines;
    }, [cadPlan, cadLayer, image, pickingCad, tool, unit, cadOpeningKind]);
    const availableCadEdges = useMemo(() => {
        const wallKeys = tool === "cad" ? new Set([...walls.values()].map(wallSegmentKey)) : undefined;
        const used = new Set(layout.entities.flatMap((entity) =>
            entity.kind === "wall" || "wallId" in entity ? entity.cadSegmentIds ?? [] : []));
        return cadEdges.filter((guide) => {
            const { id, source, blockId, arc } = guide;
            if (used.has(id) || (blockId && usedFurnitureSources.has(blockId))) return false;
            const key = arc ? undefined : wallSegmentKey(guide);
            if (key && (wallKeys?.has(key) || (tool === "cad" && used.has(key)))) return false;
            const edges = source && usedCadSources.get(dxfSourceKey(source));
            return !edges || (!edges.has(undefined) && !edges.has(source?.edge));
        });
    }, [cadEdges, layout.entities, tool, walls, usedCadSources, usedFurnitureSources]);
    const selectedCadEdges = useMemo(() => availableCadEdges.filter(({ id }) => cadSelection.has(id)), [availableCadEdges, cadSelection]);
    const pairedWall = tool === "cad" && unit && selectedCadEdges.length === 2 ? wallBetweenCadEdges(selectedCadEdges[0], selectedCadEdges[1], unit) : undefined;
    const cadOpeningMatches = useMemo(() => {
        if (!unit || tool !== "cad-opening" || !selectedCadEdges.length || selectedCadEdges.length > 2) return [];
        const matches = [...walls.values()].flatMap((wall, index) => {
            const opening = cadOpeningOnWall(selectedCadEdges, cadOpeningKind, wall, unit);
            return opening ? [{ wall, index, opening: { ...opening, id: "cad-opening-preview" } }] : [];
        });
        const fitting = matches.filter(({ wall, opening }) => !openingError(wall, [opening], unit));
        return fitting.length ? fitting : matches;
    }, [unit, tool, selectedCadEdges, walls, cadOpeningKind]);
    const cadOpeningMatch = cadOpeningMatches.find(({ wall }) => wall.id === cadOpeningWallId)
        ?? (cadOpeningMatches.length === 1 ? cadOpeningMatches[0] : undefined);
    const openings = useMemo(() => {
        const byWall = new Map<string, PlanOpening[]>();
        for (const entity of layout.entities) {
            if (!("wallId" in entity)) continue;
            const entries = byWall.get(entity.wallId) ?? [];
            entries.push(entity);
            byWall.set(entity.wallId, entries);
        }
        for (const entries of byWall.values()) entries.sort((a, b) => a.offsetMm - b.offsetMm);
        return byWall;
    }, [layout.entities]);
    const conflictCheck = useMemo<{ conflicts: PlanConflict[]; failed?: boolean }>(() => {
        if (!unit || !layout.entities.some(({ kind }) => kind === "furniture" || kind === "door")) return { conflicts: [] };
        try {
            return { conflicts: findPlanConflicts(layout.entities, walls, openings, unit) };
        } catch {
            return { conflicts: [], failed: true };
        }
    }, [layout.entities, walls, openings, unit]);
    const { conflicts } = conflictCheck;
    const cadPreviewOpenings = useMemo(() => cadOpeningMatch
        ? [...(openings.get(cadOpeningMatch.wall.id) ?? []), cadOpeningMatch.opening].sort((a, b) => a.offsetMm - b.offsetMm)
        : [], [cadOpeningMatch, openings]);
    const cadOpeningError = cadOpeningMatch && unit ? openingError(cadOpeningMatch.wall, cadPreviewOpenings, unit) : undefined;
    const shownOpenings = useMemo(() => {
        if (!cadOpeningMatch || cadOpeningError || locked.walls) return openings;
        return new Map(openings).set(cadOpeningMatch.wall.id, cadPreviewOpenings);
    }, [cadOpeningMatch, cadOpeningError, cadPreviewOpenings, locked.walls, openings]);
    const wallOutline = useMemo(() => {
        if (!unit || !visible.walls) return;
        try {
            return planWallOutline(walls.values(), shownOpenings, unit);
        } catch {
            return null;
        }
    }, [walls, shownOpenings, unit, visible.walls]);
    const positionedRooms = rooms.flatMap((room) => isRoomLocationValid(room.location, floorPlan.assetId)
        ? [{ id: room.id, name: room.name, location: room.location, camera: cameraForRoom(room.id) }] : []);

    useEffect(() => {
        const bitmap = new window.Image();
        bitmap.onload = () => setImage(bitmap);
        bitmap.onerror = () => setError("户型底图无法读取，请重新选择图片。");
        bitmap.src = floorPlan.url;
        return () => { bitmap.onload = null; bitmap.onerror = null; };
    }, [floorPlan.url]);
    const observeViewport = useCallback((element: HTMLDivElement | null) => {
        viewportElement.current = element;
        if (!element) return;
        const observer = new ResizeObserver(([entry]) => {
            if (entry) setSize({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) });
        });
        observer.observe(element);
        return () => {
            observer.disconnect();
            viewportElement.current = null;
        };
    }, []);
    useEffect(() => () => catalogRequest.current?.abort(), []);
    useEffect(() => () => exportRequest.current?.abort(), []);
    useEffect(() => () => perspectiveRequest.current?.abort(), []);

    const fit = (roomId: string): Viewport => {
        if (!image || !size.width || !size.height) return { x: 0, y: 0, zoom: 1 };
        const room = positionedRooms.find(({ id }) => id === roomId);
        const bounds = room ? roomLocationBounds(room.location) : { left: 0, top: 0, right: 1, bottom: 1 };
        const left = bounds.left * image.naturalWidth, top = bounds.top * image.naturalHeight;
        const width = Math.max(1, (bounds.right - bounds.left) * image.naturalWidth);
        const height = Math.max(1, (bounds.bottom - bounds.top) * image.naturalHeight);
        const zoom = Math.min(Math.max(1, size.width - 64) / width, Math.max(1, size.height - 64) / height);
        return { x: size.width / 2 - (left + width / 2) * zoom, y: size.height / 2 - (top + height / 2) * zoom, zoom };
    };
    const viewport = view ?? fit(focusedRoom);
    const screen = 1 / viewport.zoom;
    const wallToMove = selected?.kind === "wall" && tool === "select" && visible.walls && !locked.walls ? selected : undefined;
    const wallMidpoint = wallToMove && planInterpolate(wallToMove.start, wallToMove.end, 0.5);
    const wallOffset = wallToMove && wallCommand === "offset" && unit && wallCommandDistance
        ? parallelWallDelta(wallToMove, wallCommandDistance, unit) : undefined;
    const wallCommandPoint = wallToMove && wallCommandHover !== undefined
        ? planInterpolate(wallToMove.start, wallToMove.end, wallCommandHover) : undefined;
    const wallCommandTarget = wallCommandTargetId ? walls.get(wallCommandTargetId) : undefined;
    const jointKind: WallJointKind | undefined = wallCommand === "join-l" ? "l" : wallCommand === "join-t" ? "t" : undefined;
    const usesWallTarget = Boolean(jointKind) || wallCommand === "split-crossing";
    const wallJoint = wallToMove && wallCommandTarget && jointKind && unit
        ? wallJointPoint(wallToMove, wallCommandEndpoint, wallCommandTarget, wallCommandTargetEndpoint, jointKind, unit) : undefined;
    const crossing = useMemo(() => wallCommand === "split-crossing" && wallToMove && wallCommandTarget && unit
        ? wallCrossing(wallToMove, wallCommandTarget, layout.entities, unit) : undefined,
        [wallCommand, wallToMove, wallCommandTarget, layout.entities, unit]);
    const drawnCadEdges = useMemo(() => {
        const left = -viewport.x / viewport.zoom, top = -viewport.y / viewport.zoom;
        const right = left + size.width / viewport.zoom, bottom = top + size.height / viewport.zoom;
        return availableCadEdges.filter(({ start, end, arc }) => {
            const points = arc?.points ?? [start, end];
            return points.some(({ x }) => x >= left) && points.some(({ x }) => x <= right)
                && points.some(({ y }) => y >= top) && points.some(({ y }) => y <= bottom);
        });
    }, [availableCadEdges, viewport.x, viewport.y, viewport.zoom, size.width, size.height]);
    const drawnCadFurniture = useMemo(() => {
        const left = -viewport.x / viewport.zoom, top = -viewport.y / viewport.zoom;
        const right = left + size.width / viewport.zoom, bottom = top + size.height / viewport.zoom;
        return availableCadFurniture.filter(({ bounds }) => bounds.right >= left && bounds.left <= right
            && bounds.bottom >= top && bounds.top <= bottom);
    }, [availableCadFurniture, viewport.x, viewport.y, viewport.zoom, size.width, size.height]);
    const toImage = (point: PlanPoint): PlanPoint => ({ x: point.x * image!.naturalWidth, y: point.y * image!.naturalHeight });

    const reverseRoomChanges = (changes: RoomGeometryChange[]) => changes.map(({ roomId, before, after }) =>
        ({ roomId, before: after, after: before }));
    const chooseWallCommand = (command?: WallCommand) => {
        setWallCommand(command);
        setWallCommandDistance(null);
        setWallCommandHover(undefined);
        setWallCommandEndpoint("end");
        setWallCommandTargetId(undefined);
        setWallCommandTargetEndpoint("start");
        setError("");
    };
    const write = (next: FloorPlanLayout, roomChanges: RoomGeometryChange[]) => {
        if (!onSave(next, roomChanges)) {
            setError("房间已被其他操作修改。请重新打开平面布置后编辑。");
            return false;
        }
        layoutRef.current = next;
        setLayout(next);
        return true;
    };
    const commit = (next: FloorPlanLayout, roomChanges: RoomGeometryChange[] = []) => {
        const previous = layoutRef.current;
        const calibration = next.calibration ?? cadCalibration;
        const nextUnit = scaleOf(calibration);
        const entities = nextUnit ? updatePlanDimensions(next.entities, nextUnit) : next.entities;
        if (nextUnit) {
            const previousUnit = scaleOf(previous.calibration ?? cadCalibration);
            const previousById = new Map(previous.entities.map((item) => [item.id, item]));
            for (const item of entities) {
                if (item.kind !== "dimension") continue;
                const before = previousById.get(item.id);
                const changed = before?.kind !== "dimension" || planDistance(before.start, item.start) > 0
                    || planDistance(before.end, item.end) > 0 || before.sourceMissing !== item.sourceMissing;
                if (!changed && previousUnit === nextUnit) continue;
                if (locked.dimensions) {
                    setError("本次修改会影响已锁定的尺寸标注，请先解锁尺寸图层。");
                    return false;
                }
                if (!item.sourceMissing && !(planDistance(item.start, item.end) * nextUnit >= 1)) {
                    setError("本次修改会使尺寸标注的两点相距不足 1 mm。");
                    return false;
                }
            }
        }
        const styleOnly = next.entities === previous.entities && next.calibration === previous.calibration && next.draftingStyle !== previous.draftingStyle;
        if (!write({ ...next, entities, revision: styleOnly ? previous.revision : nanoid(), cadSource, calibration }, roomChanges)) return false;
        history.current.past.push({ layout: previous, rooms: reverseRoomChanges(roomChanges) });
        history.current.future = [];
        setError("");
        return true;
    };
    const changeHistory = (direction: "undo" | "redo") => {
        const { past, future } = history.current;
        const source = direction === "undo" ? past : future;
        const entry = source.at(-1);
        if (!entry) return;
        const previous = layoutRef.current;
        if (!write(entry.layout, entry.rooms)) return;
        source.pop();
        catalogRequest.current?.abort();
        (direction === "undo" ? future : past).push({ layout: previous, rooms: reverseRoomChanges(entry.rooms) });
        setSelection([]);
        setWallDragDelta(undefined);
        chooseWallCommand();
        setCadSelection(new Set());
        setCadOpeningWallId(undefined);
        setCadFurnitureId(undefined);
        setCadFurnitureAngle(undefined);
        setDraft(undefined);
        setChainPicks([]);
        setCursor(undefined);
    };
    const remove = () => {
        if (!selection.length) return;
        const ids = new Set(selection.filter((id) => layout.entities.some((item) => item.id === id && !locked[entityLayer(item)])));
        if (!ids.size) return;
        if (!commit({ ...layout, entities: layout.entities.filter((item) => !ids.has(item.id) && !("wallId" in item && ids.has(item.wallId))) })) return;
        setSelection([]);
        chooseWallCommand();
    };
    const moveWall = (wallId: string, delta: PlanPoint) => {
        if (!image || !unit || !visible.walls || locked.walls || !Number.isFinite(delta.x) || !Number.isFinite(delta.y)
            || (!delta.x && !delta.y)) return false;
        const current = layoutRef.current;
        const wall = current.entities.find((entity): entity is PlanWall => entity.id === wallId && entity.kind === "wall");
        if (!wall) return false;
        const result = movePlanWall({
            wall, delta, entities: current.entities, rooms: roomsForWallEdits, floorPlanId: floorPlan.assetId,
            width: image.naturalWidth, height: image.naturalHeight, unit, locked,
        });
        if ("error" in result) {
            setError(result.error);
            return false;
        }
        setView(viewport);
        return commit({ ...current, entities: result.entities }, result.rooms);
    };
    const wallFractionAt = (point: PlanPoint) => {
        if (!wallToMove || !unit) return;
        const pickRadius = 10 * screen;
        if (wallCommand === "split") {
            const projection = projectToSegment(point, wallToMove.start, wallToMove.end);
            if (planDistance(point, projection.point) > Math.max(pickRadius, wallToMove.thicknessMm / unit / 2)) return;
            let fraction = projection.fraction, distance = pickRadius;
            if (snapEnabled) for (const wall of walls.values()) {
                if (wall.id === wallToMove.id) continue;
                const joint = segmentIntersection(wallToMove.start, wallToMove.end, wall.start, wall.end);
                if (!joint) continue;
                const gap = planDistance(joint, projection.point);
                if (gap >= distance || [wallToMove.start, wallToMove.end].some((end) => planDistance(joint, end) * unit < 1)) continue;
                distance = gap;
                fraction = projectToSegment(joint, wallToMove.start, wallToMove.end).fraction;
            }
            return fraction;
        }
        if (wallCommand !== "extend") return;
        let fraction: number | undefined, nearest = Infinity;
        for (const target of walls.values()) {
            if (target.id === wallToMove.id) continue;
            const distance = planDistance(point, projectToSegment(point, target.start, target.end).point);
            if (distance > Math.max(pickRadius, target.thicknessMm / unit / 2) || distance >= nearest) continue;
            const intersection = wallExtensionFraction(wallToMove, target, wallCommandEndpoint);
            if (intersection === undefined) continue;
            const joint = planInterpolate(wallToMove.start, wallToMove.end, intersection);
            const offset = planDistance(target.start, joint) * unit;
            if (openings.get(target.id)?.some(({ offsetMm, widthMm }) => offset > offsetMm && offset < offsetMm + widthMm)) continue;
            fraction = intersection;
            nearest = distance;
        }
        return fraction;
    };
    const applyWallCommand = (fraction?: number, copy = false) => {
        if (!wallToMove || !wallCommand || !image || !unit) return;
        const current = layoutRef.current;
        const wall = current.entities.find((entity): entity is PlanWall => entity.id === wallToMove.id && entity.kind === "wall");
        if (!wall) return;
        const roomContext = { rooms: roomsForWallEdits, floorPlanId: floorPlan.assetId, width: image.naturalWidth, height: image.naturalHeight };
        if (usesWallTarget) {
            const target = current.entities.find((entity): entity is PlanWall => entity.id === wallCommandTargetId && entity.kind === "wall");
            if (!target) {
                setError("请在图纸上点击目标墙，或从右侧列表选择。");
                return;
            }
            const result = jointKind ? joinPlanWalls({
                source: wall, sourceEnd: wallCommandEndpoint, target, targetEnd: wallCommandTargetEndpoint,
                kind: jointKind, entities: current.entities, ...roomContext, unit, locked,
            }) : splitWallCrossing(wall, target, current.entities, unit, roomContext);
            if ("error" in result) { setError(result.error); return; }
            if (result.entities === current.entities) {
                chooseWallCommand();
                return;
            }
            if (!commit({ ...current, entities: result.entities }, result.rooms)) return;
            setSelection([wall.id]);
            chooseWallCommand();
            return;
        }
        if (wallCommand === "offset") {
            if (!wallOffset) return;
            if (copy) {
                const start = { x: wall.start.x + wallOffset.x, y: wall.start.y + wallOffset.y };
                const end = { x: wall.end.x + wallOffset.x, y: wall.end.y + wallOffset.y };
                const duplicate = { ...wall, id: nanoid(), start, end, cadSegmentIds: undefined, cadBlockIds: undefined, cadSources: undefined };
                if (![start, end].every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))) {
                    setError("偏移超出了可绘制的坐标范围。");
                    return;
                }
                if ([...walls.values()].some((item) => wallSegmentKey(item) === wallSegmentKey(duplicate))) {
                    setError("偏移位置已有相同的墙段。");
                    return;
                }
                if (!commit({ ...current, entities: [...current.entities, duplicate] })) return;
                setSelection([duplicate.id]);
            } else if (!moveWall(wall.id, wallOffset)) return;
        } else {
            const lengthMm = planDistance(wall.start, wall.end) * unit;
            const relative = (wallCommandDistance ?? 0) / lengthMm;
            const result = wallCommand === "split"
                ? splitPlanWall(wall, fraction ?? relative, current.entities, unit, roomContext)
                : extendPlanWall(wall, wallCommandEndpoint, fraction ?? (wallCommandEndpoint === "end" ? 1 + relative : -relative),
                    current.entities, unit, locked.dimensions);
            if ("error" in result) { setError(result.error); return; }
            if (!commit({ ...current, entities: result.entities }, result.rooms)) return;
            setSelection([result.wallId]);
        }
        chooseWallCommand();
    };
    const dragWallDelta = (position: PlanPoint, midpoint: PlanPoint, orthogonal: boolean) => {
        const delta = { x: position.x - midpoint.x, y: position.y - midpoint.y };
        if (orthogonal) {
            if (Math.abs(delta.x) >= Math.abs(delta.y)) delta.y = 0;
            else delta.x = 0;
        }
        return delta;
    };
    const wallCommandTargets = usesWallTarget ? [...walls.values()].map((wall, index) => ({
        value: wall.id,
        label: `墙段 ${index + 1} · ${Math.round(planDistance(wall.start, wall.end) * (unit ?? 1))} mm`,
    })).filter(({ value }) => value !== wallToMove?.id) : [];
    const dimensionSourceLabel = (anchor: PlanDimensionAnchor) => {
        const source = layout.entities.find(({ id }) => id === anchor.entityId);
        const endLabel = anchor.end === "start" ? "起点" : "终点";
        if (anchor.kind === "wall") {
            return source?.kind === "wall" ? `墙段 ${[...walls.keys()].indexOf(source.id) + 1} · ${endLabel}` : "原墙段已删除";
        }
        if (!source || !("wallId" in source) || !walls.has(source.wallId)) return "原洞口已失效";
        return `${planEntityLabel[source.kind]} · ${endLabel}`;
    };
    const changeEntity = (entity: PlanEntity) => {
        if (!unit || locked[entityLayer(entity)]) return;
        if ("start" in entity && planDistance(entity.start, entity.end) * unit < 1) {
            setError("起点和终点之间至少相距 1 mm。");
            return;
        }
        const sourceWall = entity.kind === "wall" ? walls.get(entity.id) : undefined;
        const entities = entity.kind === "wall" && sourceWall ? nextWallConnections(sourceWall, entity, layout.entities)
            : layout.entities.map((item) => item.id === entity.id ? entity : item);
        if (entities.some((item, index) => "start" in item && planDistance(item.start, item.end) * unit < 1
            && item !== layout.entities[index])) { setError("本次修改会使关联墙段或尺寸缩成一点。"); return; }
        if (entities.some((item, index) => item !== layout.entities[index] && locked[entityLayer(item)])) {
            setError("这次移动会改变已锁定的关联图层，请先解锁。");
            return;
        }
        const wallsToCheck = entity.kind === "wall" ? entities.filter((item, index): item is PlanWall => item.kind === "wall" && item !== layout.entities[index])
            : "wallId" in entity && walls.get(entity.wallId) ? [walls.get(entity.wallId)!] : [];
        const invalid = wallsToCheck.map((wall) => openingError(wall, wallOpenings(wall, entities), unit)).find(Boolean);
        if (invalid) { setError(invalid); return; }
        const result = sourceWall && image ? updateRoomsForWalls(layout.entities, entities, unit, {
            rooms: roomsForWallEdits, floorPlanId: floorPlan.assetId, width: image.naturalWidth, height: image.naturalHeight,
        }) : { rooms: [] };
        if ("error" in result) { setError(result.error); return; }
        commit({ ...layout, entities }, result.rooms);
    };
    const choose = (next: Tool) => {
        catalogRequest.current?.abort();
        setMarquee(undefined);
        setDraft(undefined);
        setChainPicks([]);
        setCursor(undefined);
        setWallDragDelta(undefined);
        chooseWallCommand();
        setCatalogPlacement(undefined);
        if (next !== tool && !(next === "pan" || tool === "pan" && (next === "cad" || next === "cad-opening"))) {
            setCadSelection(new Set());
            setCadOpeningWallId(undefined);
        }
        if (next === "cad" || next === "cad-opening" || next === "dimension" || next === "dimension-chain") setSelection([]);
        if (next === "cad" && cadLayer && !cadLayers.includes(cadLayer)) setCadLayer("");
        if (next === "cad-furniture") {
            setSelection([]);
            if (cadLayer && !cadFurnitureLayers?.has(cadLayer)) setCadLayer("");
        } else if (next !== "pan") {
            setCadFurnitureId(undefined);
            setCadFurnitureAngle(undefined);
        }
        setError("");
        setTool(next);
    };
    const convertCadWalls = (combineEdges: boolean) => {
        if (!unit || !selectedCadEdges.length) return;
        if (!visible.walls || locked.walls) { setError("请先显示并解锁墙体图层。"); return; }
        if (combineEdges && !pairedWall) { setError("请选择两条等长、平行且两端对齐的墙边线。"); return; }
        const converted: PlanWall[] = pairedWall && combineEdges
            ? [{ ...pairedWall, id: nanoid(), kind: "wall", ...cadGuideSources(selectedCadEdges) }]
            : selectedCadEdges.map((guide) => ({
                id: nanoid(), kind: "wall", start: guide.start, end: guide.end, thicknessMm: cadThickness, ...cadGuideSources([guide]),
            }));
        if (combineEdges && [...walls.values()].some((wall) => wallSegmentKey(wall) === wallSegmentKey(converted[0]))) {
            setError("两条边线之间已有墙段。");
            return;
        }
        if (!commit({ ...layout, entities: [...layout.entities, ...converted] })) return;
        choose("select");
        setSelection(converted.map(({ id }) => id));
    };
    const prepareCatalogFurniture = async (item: CanvasFurnitureCatalogItem) => {
        choose("select");
        const controller = new AbortController();
        catalogRequest.current = controller;
        try {
            const model = await readFurnitureModelPlan(item.id);
            controller.signal.throwIfAborted();
            const widthMm = model?.widthMm ?? (item.diameterM ?? item.widthM ?? 0) * 1000;
            const depthMm = model?.depthMm ?? (item.diameterM ?? item.depthM ?? 0) * 1000;
            if (![widthMm, depthMm].every((size) => Number.isFinite(size) && size > 0)) {
                throw new Error(`家具「${item.name}」缺少宽深或直径，可先使用通用家具线稿并输入尺寸。`);
            }
            const assetId = await importFurniture(item, controller.signal);
            controller.signal.throwIfAborted();
            setTool("furniture");
            setCatalogPlacement({
                kind: "furniture", name: item.name, angle: 0, widthMm, depthMm,
                symbol: model?.symbol ?? catalogFurnitureSymbol(item.group, item.type, Boolean(item.diameterM)),
                cadPaths: model?.cadPaths, insertionPoint: model?.insertionPoint,
                product: { catalogId: item.id, assetId },
            });
            return true;
        } finally {
            if (catalogRequest.current === controller) catalogRequest.current = null;
        }
    };
    const bindFurnitureProduct = async (id: string, item: CanvasFurnitureCatalogItem) => {
        catalogRequest.current?.abort();
        const controller = new AbortController();
        catalogRequest.current = controller;
        try {
            const assetId = await importFurniture(item, controller.signal);
            controller.signal.throwIfAborted();
            const current = layoutRef.current;
            const furniture = current.entities.find((entity) => entity.id === id);
            if (furniture?.kind !== "furniture" || !furniture.cadPaths) return false;
            return commit({ ...current, entities: current.entities.map((entity) => entity.id === id
                ? { ...furniture, product: { catalogId: item.id, assetId } } : entity) });
        } finally {
            if (catalogRequest.current === controller) catalogRequest.current = null;
        }
    };
    const saveModelPlan = async (furniture: PlanFurniture) => {
        setSavingModelPlan(true);
        setError("");
        try {
            await saveFurnitureModelPlan(furniture);
            setSavedModelPlan(furniture);
        } catch (cause) {
            setError(cause instanceof Error && cause.message ? cause.message : "家具型号线稿保存失败。");
        } finally {
            setSavingModelPlan(false);
        }
    };
    const duplicateFurniture = () => {
        if (!unit || !visible.furniture || locked.furniture) return;
        const copies = layout.entities.flatMap((item) => item.kind === "furniture" && selection.includes(item.id)
            ? [{ ...item, id: nanoid(), cadSourceId: undefined, cadSources: undefined,
                center: { x: item.center.x + 200 / unit, y: item.center.y + 200 / unit } }] : []);
        if (!copies.length) return;
        commit({ ...layout, entities: [...layout.entities, ...copies] });
        setSelection(copies.map(({ id }) => id));
    };
    const add = (entity: PlanEntity) => {
        if (locked[entityLayer(entity)] || !visible[entityLayer(entity)]) {
            setError("请先显示并解锁相应图层。");
            return;
        }
        if ("wallId" in entity) {
            const wall = walls.get(entity.wallId);
            if (!wall || !unit) return;
            const invalid = openingError(wall, wallOpenings(wall, [...layout.entities, entity]), unit);
            if (invalid) { setError(invalid); return; }
        }
        if (!commit({ ...layout, entities: [...layout.entities, entity] })) return;
        setSelection([entity.id]);
        choose("select");
    };

    const finishDimensionChain = () => {
        if (tool !== "dimension-chain" || !unit || chainPicks.length < 2 || locked.dimensions || !visible.dimensions) return;
        const chainId = nanoid();
        const dimensions = chainPicks.slice(1).map((pick, index) => ({
            ...dimensionFromPicks(nanoid(), chainPicks[index], pick), chainId,
        }));
        const current = layoutRef.current;
        if (!commit({ ...current, entities: [...current.entities, ...dimensions] })) return;
        setSelection(dimensions.map(({ id }) => id));
        choose("select");
    };

    const snappedPoint = (point: PlanPoint, shift = false, start = draft?.point, excludedWallId?: string): PlanPoint => {
        if (shift && start) {
            return Math.abs(point.x - start.x) >= Math.abs(point.y - start.y) ? { x: point.x, y: start.y } : { x: start.x, y: point.y };
        }
        if (!snapEnabled || !visible.walls) return point;
        const radius = 10 * screen;
        const nearby = [...walls.values()].filter((wall) => wall.id !== excludedWallId && planDistance(point, projectToSegment(point, wall.start, wall.end).point) <= radius);
        const candidates = nearby.flatMap((wall, index) => [wall.start, wall.end, planInterpolate(wall.start, wall.end, 0.5),
            ...nearby.slice(index + 1).flatMap((other) => {
                const intersection = segmentIntersection(wall.start, wall.end, other.start, other.end);
                return intersection ? [intersection] : [];
            }),
        ]);
        return candidates.reduce<{ point: PlanPoint; distance: number }>((nearest, item) => {
            const distance = planDistance(point, item);
            return distance < nearest.distance ? { point: item, distance } : nearest;
        }, { point, distance: radius }).point;
    };
    const dimensionPick = (point: PlanPoint, shift: boolean): DimensionPick => {
        const start = tool === "dimension-chain" ? lastChainPick?.point : draft?.point;
        if (shift && start) return { point: snappedPoint(point, true, start) };
        let best: DimensionPick | undefined, gap = 10 * screen;
        for (const candidate of dimensionSnaps) {
            const hit = candidate.edge ? projectToSegment(point, ...candidate.edge).point : candidate.point;
            const distance = planDistance(point, hit);
            if (distance > gap || (best && distance === gap
                && (best.anchor?.kind === "opening" || candidate.anchor.kind === "wall"))) continue;
            best = candidate;
            gap = distance;
        }
        return best ?? { point: snappedPoint(point) };
    };
    const nearestWall = (point: PlanPoint) => [...walls.values()].reduce<{ wall: PlanWall; distance: number } | undefined>((nearest, wall) => {
        const distance = planDistance(point, projectToSegment(point, wall.start, wall.end).point);
        return !nearest || distance < nearest.distance ? { wall, distance } : nearest;
    }, undefined)?.wall;
    const viewportPoint = (stage: Konva.Stage) => {
        const pointer = stage.getPointerPosition();
        return pointer ? { x: (pointer.x - viewport.x) * screen, y: (pointer.y - viewport.y) * screen } : undefined;
    };
    const finishMarquee = (end: PlanPoint, additive: boolean) => {
        if (!marquee || !surface.current) return;
        setMarquee(undefined);
        const click = planDistance(marquee.start, end) < 4 * screen;
        if (pickingCad && click) {
            let nearest: CadWallSegment | undefined, min = 10 * screen;
            for (const edge of drawnCadEdges) {
                const distance = cadGuideDistance(end, edge);
                if (distance < min) { min = distance; nearest = edge; }
            }
            if (nearest) {
                const id = nearest.id;
                setCadOpeningWallId(undefined);
                setCadSelection((current) => {
                    const next = new Set(current);
                    if (!next.delete(id)) next.add(id);
                    return next;
                });
            }
            return;
        }
        if (click) {
            if (!additive) setSelection([]);
            return;
        }
        const left = Math.min(marquee.start.x, end.x), right = Math.max(marquee.start.x, end.x);
        const top = Math.min(marquee.start.y, end.y), bottom = Math.max(marquee.start.y, end.y);
        const contained = end.x >= marquee.start.x;
        if (pickingCad) {
            const inside = ({ x, y }: PlanPoint) => x >= left && x <= right && y >= top && y <= bottom;
            const corners = [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];
            const matches = drawnCadEdges.flatMap(({ id, start, end, arc }) => {
                const points = arc?.points ?? [start, end];
                const hit = contained ? points.every(inside) : points.some(inside)
                    || points.slice(1).some((point, index) => corners.some((corner, side) =>
                        segmentIntersection(points[index], point, corner, corners[(side + 1) % corners.length])));
                return hit ? [id] : [];
            });
            setCadSelection((current) => new Set(additive ? [...current, ...matches] : matches));
            setCadOpeningWallId(undefined);
            return;
        }
        const matches = layout.entities.flatMap((entity) => {
            const layer = entityLayer(entity);
            const node = entityNodes.current.get(entity.id);
            if (!visible[layer] || locked[layer] || !node) return [];
            const { x, y, width, height } = node.getClientRect({ relativeTo: surface.current! });
            const hit = contained ? x >= left && x + width <= right && y >= top && y + height <= bottom
                : x <= right && x + width >= left && y <= bottom && y + height >= top;
            return hit ? [entity.id] : [];
        });
        setSelection((items) => additive ? [...new Set([...items, ...matches])] : matches);
    };
    const addAt = (point: PlanPoint, shift: boolean) => {
        if (tool === "select" || tool === "pan" || tool === "cad" || tool === "cad-opening" || tool === "cad-furniture" || !image || draft?.end) return;
        if (tool === "calibrate") {
            if (!draft) { setDraft({ point }); return; }
            if (planDistance(draft.point, point) * viewport.zoom < 3) return;
            setCalibrationLength(null);
            setDraft({ ...draft, end: snappedPoint(point, shift) });
            return;
        }
        if (!unit) { setError("先用一段已知长度校准底图比例。"); return; }
        const pick = measuring ? dimensionPick(point, shift) : { point: snappedPoint(point, shift) };
        const anchor = pick.point;
        if (tool === "dimension-chain") {
            if (locked.dimensions || !visible.dimensions) { setError("请先显示并解锁尺寸图层。"); return; }
            if (lastChainPick && planDistance(lastChainPick.point, anchor) * unit < 1) {
                setError("请选择相距至少 1 mm 的标注点。");
                return;
            }
            setChainPicks((points) => [...points, pick]);
            setCursor(undefined);
            setError("");
            return;
        }
        if (tool === "furniture") {
            if (furniturePlacement) add({
                ...furniturePlacement, id: nanoid(), center: placeFurnitureAt(furniturePlacement, anchor, unit),
            });
            return;
        }
        if (tool === "wall" || tool === "dimension") {
            if (!draft) { setDraft(pick); setCursor(undefined); return; }
            if (planDistance(draft.point, anchor) * unit < 1) {
                if (tool === "dimension") setError("请选择相距至少 1 mm 的标注点。");
                return;
            }
            const endpoints = { id: nanoid(), start: draft.point, end: anchor };
            add(tool === "wall" ? { ...endpoints, kind: "wall", thicknessMm: defaultWallThickness }
                : dimensionFromPicks(endpoints.id, draft, pick));
            return;
        }
        if (!visible.walls || locked.walls) { setError("请先显示并解锁墙体图层。"); return; }
        let hit: { wall: PlanWall; fraction: number; distance: number } | undefined;
        for (const wall of walls.values()) {
            const projected = projectToSegment(point, wall.start, wall.end);
            const distance = planDistance(point, projected.point);
            if (distance <= Math.max(10 * screen, wall.thicknessMm / unit / 2) && (!hit || distance < hit.distance)) hit = { wall, fraction: projected.fraction, distance };
        }
        if (!hit) { setError("在要开洞的墙段上点击定位。"); return; }
        const wallLength = planDistance(hit.wall.start, hit.wall.end) * unit;
        const widthMm = Math.min(tool === "window" ? 1200 : 900, Math.floor(wallLength));
        if (widthMm < 1) return;
        const offsetMm = Math.round(Math.min(wallLength - widthMm, Math.max(0, hit.fraction * wallLength - widthMm / 2)));
        add({ id: nanoid(), kind: tool, wallId: hit.wall.id, widthMm, offsetMm: Math.min(offsetMm, wallLength - widthMm), swing: 1, hinge: "start" });
    };
    const calibrate = () => {
        if (!draft?.end || !calibrationLength || !Number.isFinite(calibrationLength) || calibrationLength <= 0) return;
        const calibration = { start: draft.point, end: draft.end, distanceMm: calibrationLength };
        const nextUnit = scaleOf(calibration);
        if (!nextUnit) { setError("请选择两个不同的校准点。"); return; }
        if ([...walls.values()].some((wall) => openingError(wall, openings.get(wall.id) ?? [], nextUnit))) {
            setError("新比例会让已有门窗超出墙段，请调整门窗后再校准。");
            return;
        }
        if (commit({ ...layout, calibration })) choose("select");
    };
    const zoomAt = (direction: number, point = { x: size.width / 2, y: size.height / 2 }) => {
        const base = fit(focusedRoom).zoom;
        const zoom = Math.min(base * 30, Math.max(base / 8, viewport.zoom * direction));
        const ratio = zoom / viewport.zoom;
        setView({ zoom, x: point.x - (point.x - viewport.x) * ratio, y: point.y - (point.y - viewport.y) * ratio });
    };
    const locateConflict = ({ id, bounds, entityId }: PlanConflict) => {
        choose("select");
        setConflictsOpen(false);
        setShowConflicts(true);
        setFocusedConflict(id);
        const target = layout.entities.find((entity) => entity.id === entityId);
        const layer = target && entityLayer(target);
        setSelection(layer && visible[layer] && !locked[layer] ? [entityId] : []);
        if (!size.width || !size.height) return;
        const width = bounds.right - bounds.left, height = bounds.bottom - bounds.top;
        const zoom = Math.min((size.width * 0.6) / width, (size.height * 0.6) / height, fit(focusedRoom).zoom * 6);
        setView({
            zoom,
            x: size.width / 2 - (bounds.left + width / 2) * zoom,
            y: size.height / 2 - (bounds.top + height / 2) * zoom,
        });
    };
    const onKeyboard = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === "Escape" && wallCommand) {
            event.stopPropagation();
            chooseWallCommand();
            return;
        }
        if (event.key === "Escape" && tool !== "select" && !(event.target as HTMLElement).closest(".ant-select")) {
            event.stopPropagation();
            choose("select");
            return;
        }
        if ((event.target as HTMLElement).closest("input, textarea, select, [contenteditable], [role=combobox]")) return;
        if (tool === "dimension-chain" && event.key === "Enter" && event.target === viewportElement.current) {
            event.preventDefault();
            event.stopPropagation();
            finishDimensionChain();
            return;
        }
        if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
            event.preventDefault();
            event.stopPropagation();
            changeHistory(event.shiftKey || event.key.toLowerCase() === "y" ? "redo" : "undo");
        } else if (event.key === "Delete" || event.key === "Backspace") {
            event.preventDefault();
            event.stopPropagation();
            if (wallCommand) chooseWallCommand();
            else remove();
        } else if (event.key === "Escape" && selection.length) {
            event.stopPropagation();
            setSelection([]);
        }
    };
    const toggleLayer = (layer: PlanLayer, kind: "visible" | "locked", enabled: boolean) => {
        (kind === "visible" ? setVisible : setLocked)((items) => ({ ...items, [layer]: enabled }));
        if (kind === "visible" ? !enabled : enabled) {
            if (layer === "furniture") catalogRequest.current?.abort();
            if (layer === "walls") { setWallDragDelta(undefined); chooseWallCommand(); }
            if (layer === "dimensions" && measuring) choose("select");
            setSelection((items) => items.filter((id) => layout.entities.some((entity) => entity.id === id && entityLayer(entity) !== layer)));
        }
    };
    const openPerspectivePreview = async () => {
        if (perspectiveRequest.current) return;
        const room = positionedRooms.find(({ id }) => id === focusedRoom);
        const roomName = room?.name || "";
        if (!room?.camera || !unit || !image) {
            const message = !room ? "请在右侧查看范围中选择一个已定位的房间。"
                : !image ? "请等待户型底图加载。"
                : !unit ? "请先用图纸上的一段已知尺寸校准比例。"
                : "请在项目设计的「房间范围和拍摄方向」中设置机位。";
            setPerspectivePreview({ roomName, status: "unavailable", message });
            return;
        }
        const controller = new AbortController();
        perspectiveRequest.current = controller;
        setPerspectivePreview({ roomName, status: "loading" });
        try {
            const { createFloorPlanPerspectiveDraft } = await import("./perspective");
            controller.signal.throwIfAborted();
            const dimensions = { width: image.naturalWidth, height: image.naturalHeight };
            const entities = planRoomEntities(effectiveLayout, room.location.points, dimensions.width, dimensions.height);
            const url = createFloorPlanPerspectiveDraft(entities, unit, room.location, room.camera, dimensions, perspectiveFrame, controller.signal);
            setPerspectivePreview({ roomName, status: "ready", url });
        } catch (cause) {
            if (!controller.signal.aborted) setPerspectivePreview({ roomName, status: "unavailable",
                message: cause instanceof Error ? cause.message : "无法绘制透视底稿。" });
        } finally {
            if (perspectiveRequest.current === controller) perspectiveRequest.current = null;
        }
    };
    const closePerspectivePreview = () => {
        perspectiveRequest.current?.abort();
        perspectiveRequest.current = null;
        setPerspectivePreview(undefined);
    };
    const exportPng = () => {
        if (!image) return;
        setError("");
        const room = positionedRooms.find((item) => item.id === focusedRoom);
        const bounds = room ? roomLocationBounds(room.location) : { left: 0, top: 0, right: 1, bottom: 1 };
        const margin = room ? Math.min(bounds.right - bounds.left, bounds.bottom - bounds.top) * 0.15 : 0;
        try {
            const canvas = renderFloorPlanPng(effectiveLayout, image, {
                frame: { left: (bounds.left - margin) * image.naturalWidth, top: (bounds.top - margin) * image.naturalHeight,
                    right: (bounds.right + margin) * image.naturalWidth, bottom: (bounds.bottom + margin) * image.naturalHeight },
                rooms: room ? [room] : positionedRooms, visible, opacity: opacity / 100, fitDimensions: !room,
            });
            canvas.toBlob((blob) => {
                if (blob) downloadPlanFile(blob, `${room?.name || floorPlan.name}-平面布置.png`);
                else setError("浏览器未生成 PNG 文件。");
            }, "image/png");
        } catch (cause) { setError(cause instanceof Error ? cause.message : "PNG 导出失败。"); }
    };
    const exportDrawing = async (format: "dwg" | "pdf", paper?: PaperSettings) => {
        if (!image || !unit || exportRequest.current) return;
        const controller = new AbortController();
        exportRequest.current = controller;
        setExporting(true);
        setError("");
        try {
            let result: Blob;
            if (format === "pdf") {
                if (!paper) return;
                const { planPdf } = await import("./pdf");
                controller.signal.throwIfAborted();
                result = await planPdf(effectiveLayout, paper, controller.signal);
            } else {
                const { layoutDxf, requestDwgExport } = await import("./cad");
                controller.signal.throwIfAborted();
                const model = layoutDxf(effectiveLayout, image.naturalWidth, image.naturalHeight);
                result = await requestDwgExport(model, cadSource?.sourceDxf, drafting, controller.signal, paper);
            }
            controller.signal.throwIfAborted();
            const suffix = paper ? `-${paper.format}-1-${paper.scale}` : "";
            downloadPlanFile(result, `${(cadSource?.fileName || floorPlan.name).replace(/\.[^.]+$/, "")}-平面布置${suffix}.${format}`);
        } catch (cause) {
            if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : `${format.toUpperCase()} 导出失败。`);
        } finally {
            if (exportRequest.current === controller) exportRequest.current = null;
            if (!controller.signal.aborted) setExporting(false);
        }
    };

    return <><Modal className="canvas-demo-modal canvas-overlay-modal" open title={<span className="canvas-demo-modal__title"><Layers />2D 平面布置</span>}
        width="min(1560px, 96vw)" style={{ top: 22 }} footer={null} mask={{ closable: false }} onCancel={onClose}>
        <div onKeyDownCapture={onKeyboard} style={{ color: theme.node.text }}>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b pb-2" style={{ borderColor: theme.toolbar.border }} role="toolbar" aria-label="平面布置工具">
                <div className="flex flex-wrap items-center gap-0.5">
                    {tools.map(({ id, Icon, label }) => <Tooltip key={id} title={label}>
                        <Button type="text" size="small" aria-label={label} aria-pressed={tool === id} icon={<Icon size={15} />}
                            disabled={!image || !unit && id !== "select" && id !== "pan" && id !== "calibrate"}
                            style={{ background: tool === id ? theme.toolbar.activeBg : undefined }} onClick={() => choose(id)} />
                    </Tooltip>)}
                    {cadLayers.length ? <Tooltip title={unit ? "CAD 转墙" : "校准比例后可从 CAD 选线转墙"}>
                        <Button type="text" size="small" aria-pressed={tool === "cad"} disabled={!image || !unit}
                            style={{ background: tool === "cad" ? theme.toolbar.activeBg : undefined }} onClick={() => choose("cad")}>CAD 转墙</Button>
                    </Tooltip> : null}
                    {cadOpeningLayers.length ? <Tooltip title={!unit ? "校准比例后可转换开口" : !walls.size ? "先绘制或转换一段连续墙体" : "将 CAD 门窗转换为可编辑开口"}>
                        <Button type="text" size="small" aria-pressed={tool === "cad-opening"} disabled={!image || !unit || !walls.size}
                            style={{ background: tool === "cad-opening" ? theme.toolbar.activeBg : undefined }} onClick={() => choose("cad-opening")}>CAD 转开口</Button>
                    </Tooltip> : null}
                    {cadFurnitureLayers?.size ? <Tooltip title={unit ? "从 CAD 家具块或闭合轮廓提取家具" : "请先校准比例"}>
                        <Button type="text" size="small" aria-pressed={pickingCadFurniture} disabled={!image || !unit}
                            style={{ background: pickingCadFurniture ? theme.toolbar.activeBg : undefined }} onClick={() => choose("cad-furniture")}>CAD 转家具</Button>
                    </Tooltip> : null}
                    <Select<string | null> size="small" aria-label="放置家具线稿" placeholder="放置家具" prefix={<Armchair size={14} />}
                        className="ml-1 w-36" disabled={!unit || !image || locked.furniture || !visible.furniture}
                        value={tool === "furniture" && !catalogPlacement ? profileId : null} options={profileOptions}
                        onSelect={(value) => { if (value !== null) { setProfileId(value); choose("furniture"); } }} />
                    <CanvasFurnitureLibrary theme={theme} catalog={furnitureCatalog} disabled={!unit || !image || locked.furniture || !visible.furniture}
                        selectedIds={[]} destinationLabel="平面布置" onAdd={prepareCatalogFurniture} />
                </div>
                <div className="flex flex-wrap items-center gap-0.5">
                    <Tooltip title="撤销"><Button size="small" type="text" aria-label="撤销平面操作" icon={<Undo2 size={15} />} disabled={!history.current.past.length} onClick={() => changeHistory("undo")} /></Tooltip>
                    <Tooltip title="重做"><Button size="small" type="text" aria-label="重做平面操作" icon={<Redo2 size={15} />} disabled={!history.current.future.length} onClick={() => changeHistory("redo")} /></Tooltip>
                    <Tooltip title="删除所选"><Button size="small" type="text" aria-label="删除所选平面对象" icon={<Trash2 size={15} />} disabled={!selection.length} onClick={remove} /></Tooltip>
                    <Tooltip title="复制所选家具"><Button size="small" type="text" aria-label="复制所选家具" icon={<Copy size={15} />}
                        disabled={!layout.entities.some((item) => item.kind === "furniture" && selection.includes(item.id))} onClick={duplicateFurniture} /></Tooltip>
                    <Checkbox className="ml-2 text-xs" checked={snapEnabled} onChange={(event) => setSnapEnabled(event.target.checked)}>捕捉</Checkbox>
                    <Popover trigger="click" title="布置检查" open={conflictsOpen} onOpenChange={setConflictsOpen}
                        content={<div className="w-64 max-w-[70vw] space-y-2">
                            <p className="text-xs" style={{ color: theme.node.muted }}>检查已编辑对象的二维占地、实墙和门扇开启范围。</p>
                            {conflictCheck.failed ? <p className="text-xs" style={{ color: token.colorWarningText }}>当前有轮廓无法完成相交计算。</p>
                                : conflicts.length ? <>
                                    <Checkbox checked={showConflicts} onChange={(event) => setShowConflicts(event.target.checked)}>在图上标出相交区域</Checkbox>
                                    <div className="max-h-64 overflow-auto">
                                        {conflicts.map((conflict) => <Button key={conflict.id} type="text" size="small"
                                            className="!flex !h-auto !w-full !justify-start !px-1 !py-1.5 !text-left"
                                            onClick={() => locateConflict(conflict)}>
                                            <span className="min-w-0 whitespace-normal">
                                                <span className="block">{conflict.title}</span>
                                                <span className="block text-xs" style={{ color: theme.node.muted }}>{conflict.detail}</span>
                                            </span>
                                        </Button>)}
                                    </div>
                                </> : <p className="text-xs">当前已编辑对象未发现冲突。</p>}
                        </div>}>
                        <Button type="text" size="small" disabled={!image || !unit} icon={<TriangleAlert size={14} />}
                            style={{ color: conflicts.length || conflictCheck.failed ? token.colorWarningText : undefined }}>
                            {conflicts.length ? `布置检查 · ${conflicts.length}` : "布置检查"}
                        </Button>
                    </Popover>
                    <Button type="text" size="small" icon={<Eye size={14} />} onClick={() => void openPerspectivePreview()}>预览透视</Button>
                    <Button type="text" size="small" icon={<Download size={14} />} disabled={!image} onClick={exportPng}>PNG</Button>
                    <Button type="text" size="small" icon={<Download size={14} />}
                        disabled={!image || !unit || !layout.entities.length || exporting} onClick={() => void exportDrawing("dwg")}>DWG</Button>
                    <Popover trigger="click" title="按比例出图"
                        content={<PaperExportFields busy={exporting} onExport={(format, paper) => void exportDrawing(format, paper)} />}>
                        <Button type="text" size="small" loading={exporting} disabled={!image || !unit || !layout.entities.length}>按比例出图</Button>
                    </Popover>
                </div>
            </div>
            {error ? <Alert className="mt-2" type="error" showIcon message={error} closable onClose={() => setError("")} /> : null}
            {wallOutline === null ? <Alert className="mt-2" type="warning" showIcon message="无法合并墙体轮廓，当前按单段墙显示。请核对墙体坐标和厚度。" /> : null}
            <div className="flex min-h-0 flex-col md:flex-row" style={{ height: "min(68vh, 740px)", minHeight: 400 }}>
                <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden" style={{ background: theme.canvas.background }}>
                    <div ref={observeViewport} className="absolute inset-0 outline-none focus-visible:ring-1" tabIndex={0} aria-label="户型绘图区域"
                        style={{ cursor: tool === "pan" ? "grab" : tool === "select" && !wallCommand ? "default" : "crosshair", touchAction: "none" }}>
                        {image && size.width && size.height ? <Stage width={size.width} height={size.height}
                            onWheel={(event) => {
                                event.evt.preventDefault();
                                const pointer = event.target.getStage()?.getPointerPosition();
                                if (pointer) zoomAt(event.evt.deltaY < 0 ? 1.14 : 1 / 1.14, pointer);
                            }}
                            onPointerDown={(event) => {
                                viewportElement.current?.focus({ preventScroll: true });
                                const stage = event.target.getStage();
                                if (!stage || event.evt.button > 0) return;
                                const point = viewportPoint(stage);
                                if (wallCommand && wallToMove) {
                                    if (!point || wallCommand === "offset" || !unit) return;
                                    if (usesWallTarget) {
                                        let target: PlanWall | undefined, nearest = Infinity;
                                        for (const wall of walls.values()) {
                                            if (wall.id === wallToMove.id) continue;
                                            const distance = planDistance(point, projectToSegment(point, wall.start, wall.end).point);
                                            if (distance > Math.max(10 * screen, wall.thicknessMm / unit / 2) || distance >= nearest) continue;
                                            nearest = distance;
                                            target = wall;
                                        }
                                        if (target) setWallCommandTargetId(target.id);
                                        setError(target ? "" : "请点击目标墙体，或在右侧列表选择。");
                                        return;
                                    }
                                    const fraction = wallFractionAt(point);
                                    if (fraction === undefined) {
                                        setError(wallCommand === "split" ? "请点击当前墙段上的断点。" : "请选择可与当前墙端延长线相交的墙段。");
                                    } else applyWallCommand(fraction);
                                    return;
                                }
                                if (point && pickingCadFurniture) {
                                    const hit = pickCadFurniture(drawnCadFurniture, point, 10 * screen);
                                    setCadFurnitureId(hit?.id);
                                    setCadFurnitureAngle(undefined);
                                    return;
                                }
                                if (point && (pickingCad || (tool === "select" && event.target === stage))) {
                                    setMarquee({ start: point, end: point });
                                    return;
                                }
                                if (point) addAt(point, event.evt.shiftKey);
                            }}
                            onPointerMove={(event) => {
                                if (usesWallTarget || !wallCommand && !marquee && !measuring && !furniturePlacement && (!draft || draft.end)) return;
                                const stage = event.target.getStage();
                                const point = stage ? viewportPoint(stage) : undefined;
                                if (!point) return;
                                if (wallCommand) setWallCommandHover(wallFractionAt(point));
                                else if (marquee) setMarquee({ ...marquee, end: point });
                                else setCursor(measuring ? dimensionPick(point, event.evt.shiftKey) : { point: snappedPoint(point, event.evt.shiftKey) });
                            }}
                            onPointerUp={(event) => {
                                const stage = event.target.getStage();
                                const point = stage ? viewportPoint(stage) : undefined;
                                if (point) finishMarquee(point, event.evt.shiftKey);
                            }}
                            onPointerLeave={() => { setMarquee(undefined); setWallCommandHover(undefined); setCursor(undefined); }}
                            onPointerCancel={() => { setMarquee(undefined); setWallDragDelta(undefined); setWallCommandHover(undefined); setCursor(undefined); }}>
                            <Layer>
                                <Group ref={surface} x={viewport.x} y={viewport.y} scaleX={viewport.zoom} scaleY={viewport.zoom} draggable={tool === "pan"}
                                    onDragEnd={(event) => { const node: Konva.Node = event.target; if (node === surface.current) setView({ ...viewport, x: node.x(), y: node.y() }); }}>
                                    <PlanImage image={image} opacity={visible.underlay ? opacity / 100 : 0} listening={tool === "pan"} />
                                    {wallOutline?.length && unit ? <PlanWallShape outline={wallOutline} stroke={theme.node.label}
                                        unit={unit} zoom={viewport.zoom} style={drafting.layers.walls} /> : null}
                                    {visible.rooms ? positionedRooms.map((room) => {
                                        const label = toImage(roomLabelPoint(room.location.points));
                                        const camera = room.camera;
                                        const fan = camera && room.id === focusedRoom ? roomCameraFan(camera, { width: image!.naturalWidth, height: image!.naturalHeight }, perspectiveFrame) : [];
                                        const line = room.id === focusedRoom ? theme.node.activeStroke : theme.node.muted;
                                        return <Group key={room.id} listening={false}>
                                            <Line closed points={linePoints(room.location.points.map(toImage))} stroke={line} strokeWidth={screen}
                                                dash={[screen * 5, screen * 4]} opacity={room.id === focusedRoom ? 0.9 : 0.65} />
                                            <Text x={label.x - screen * 40} y={label.y - screen * 7} width={screen * 80} align="center" fontSize={screen * 12}
                                                fill={theme.node.text} stroke={theme.node.panel} strokeWidth={screen * 2} fillAfterStrokeEnabled text={room.name} />
                                            {fan.length ? <Line closed points={linePoints(fan)} fill="rgba(239,68,68,0.09)" stroke="rgba(185,28,28,0.62)" strokeWidth={screen} /> : null}
                                            {camera && room.id === focusedRoom ? <Arrow points={linePoints([toImage(camera.start), toImage(camera.end)])} stroke={line} fill={line}
                                                strokeWidth={screen * 1.5} pointerLength={screen * 8} pointerWidth={screen * 8} /> : null}
                                        </Group>;
                                    }) : null}
                                    {furniturePreview && cursor && unit ? <Group listening={false} opacity={0.65}>
                                        <Group x={furniturePreview.center.x} y={furniturePreview.center.y}>
                                            <PlanEntityShape entity={furniturePreview} walls={walls} openings={openings} unit={unit}
                                                zoom={viewport.zoom} theme={theme} drafting={drafting} selected />
                                        </Group>
                                        <Circle {...cursor.point} radius={3 * screen} fill={theme.node.activeStroke} />
                                    </Group> : null}
                                    {unit ? drawingOrder.map((entity) => {
                                        const layer = entityLayer(entity);
                                        if (!visible[layer]) return null;
                                        const isSelected = selection.includes(entity.id);
                                        const position = entity.kind === "furniture" ? entity.center : { x: 0, y: 0 };
                                        return <Group key={entity.id} ref={(node) => {
                                                if (node) entityNodes.current.set(entity.id, node);
                                                else entityNodes.current.delete(entity.id);
                                            }} x={position.x} y={position.y} listening={tool !== "pan" && !pickingCad && !pickingCadFurniture && !locked[layer]}
                                            draggable={tool === "select" && !wallCommand && !locked[layer] && entity.kind === "furniture"}
                                            onPointerDown={(event) => {
                                                if (tool !== "select" || wallCommand || event.evt.button > 0) return;
                                                setSelection((items) => event.evt.shiftKey ? items.includes(entity.id) ? items.filter((id) => id !== entity.id) : [...items, entity.id] : [entity.id]);
                                            }}
                                            onDragEnd={(event) => {
                                                if (entity.kind !== "furniture" || event.target !== event.currentTarget) return;
                                                const center = event.currentTarget.position();
                                                event.currentTarget.position(entity.center);
                                                if (planDistance(center, entity.center)) changeEntity({ ...entity, center });
                                            }}>
                                            <PlanEntityShape entity={entity} walls={walls} openings={shownOpenings} unit={unit} zoom={viewport.zoom} theme={theme}
                                                selected={isSelected} drafting={drafting} mergedWalls={Boolean(wallOutline)} />
                                        </Group>;
                                    }) : null}
                                    {pickingCadFurniture ? <>
                                        {[false, true].map((highlighted) => <Shape key={String(highlighted)} listening={false} strokeScaleEnabled={false}
                                            stroke={theme.node.activeStroke} strokeWidth={highlighted ? 2.5 : 1} opacity={highlighted ? 1 : 0.55}
                                            sceneFunc={(context, shape) => {
                                                context.beginPath();
                                                for (const { id, paths } of drawnCadFurniture) {
                                                    if ((id === cadFurnitureId) !== highlighted) continue;
                                                    for (const { points, closed } of paths) {
                                                        context.moveTo(points[0].x, points[0].y);
                                                        for (let index = 1; index < points.length; index++) context.lineTo(points[index].x, points[index].y);
                                                        if (closed) context.closePath();
                                                    }
                                                }
                                                context.strokeShape(shape);
                                            }} />)}
                                        {fittedCadFurniture && unit ? <Group {...fittedCadFurniture.center} rotation={fittedCadFurniture.angle} listening={false}>
                                            <Rect x={-fittedCadFurniture.widthMm / unit / 2} y={-fittedCadFurniture.depthMm / unit / 2}
                                                width={fittedCadFurniture.widthMm / unit} height={fittedCadFurniture.depthMm / unit}
                                                stroke={theme.node.activeStroke} strokeWidth={screen} dash={[screen * 4, screen * 3]} />
                                            <Arrow points={[0, 0, 0, fittedCadFurniture.depthMm / unit / 2 + 12 * screen]}
                                                pointerLength={6 * screen} pointerWidth={6 * screen} strokeWidth={screen * 1.5}
                                                stroke={theme.node.activeStroke} fill={theme.node.activeStroke} />
                                        </Group> : null}
                                    </> : null}
                                    {pickingCad ? <>
                                        {[false, true].map((highlighted) => <Shape key={String(highlighted)} listening={false} strokeScaleEnabled={false}
                                            stroke={theme.node.activeStroke} strokeWidth={highlighted ? 3 : 1} opacity={highlighted ? 1 : 0.58}
                                            sceneFunc={(context, shape) => {
                                                context.beginPath();
                                                for (const { id, start, end, arc } of drawnCadEdges) {
                                                    if (cadSelection.has(id) !== highlighted) continue;
                                                    context.moveTo(start.x, start.y);
                                                    if (arc) {
                                                        for (let index = 1; index < arc.points.length; index++) {
                                                            const { x, y } = arc.points[index];
                                                            context.lineTo(x, y);
                                                        }
                                                    } else context.lineTo(end.x, end.y);
                                                }
                                                context.strokeShape(shape);
                                            }} />)}
                                        {pairedWall ? <Line listening={false} points={linePoints([pairedWall.start, pairedWall.end])} stroke={theme.node.activeStroke}
                                            strokeWidth={screen} dash={[screen * 5, screen * 4]} /> : null}
                                        {cadOpeningMatch && unit && visible.walls ? <Group listening={false}>
                                            <Line points={linePoints([cadOpeningMatch.wall.start, cadOpeningMatch.wall.end])} stroke={theme.node.activeStroke}
                                                strokeWidth={screen * 2} dash={[screen * 5, screen * 4]} />
                                            {!cadOpeningError && !locked.walls ? <PlanEntityShape entity={cadOpeningMatch.opening} walls={walls} openings={openings}
                                                unit={unit} zoom={viewport.zoom} theme={theme} drafting={drafting} selected /> : null}
                                        </Group> : null}
                                    </> : null}
                                    {wallToMove && !wallCommand ? (["start", "end"] as const).map((endpoint) =>
                                        <Circle key={endpoint} {...wallToMove[endpoint]} radius={screen * 4} strokeWidth={screen * 1.5}
                                            stroke={theme.node.activeStroke} fill={theme.node.panel} draggable
                                            onDragEnd={(event) => {
                                                const anchor = wallToMove[endpoint === "start" ? "end" : "start"];
                                                const point = snappedPoint(event.target.position(), event.evt.shiftKey, anchor, wallToMove.id);
                                                event.target.position(wallToMove[endpoint]);
                                                if (planDistance(point, wallToMove[endpoint])) changeEntity({ ...wallToMove, [endpoint]: point });
                                            }} />
                                    ) : null}
                                    {wallToMove && wallMidpoint && !wallCommand ? <>
                                        {wallDragDelta ? <Line listening={false} points={linePoints([wallToMove.start, wallToMove.end].map(({ x, y }) =>
                                            ({ x: x + wallDragDelta.x, y: y + wallDragDelta.y })))}
                                            stroke={theme.node.activeStroke} strokeWidth={screen * 2} dash={[screen * 5, screen * 4]} /> : null}
                                        <Rect {...wallMidpoint} width={screen * 10} height={screen * 10} offsetX={screen * 5} offsetY={screen * 5}
                                            stroke={theme.node.activeStroke} fill={theme.node.panel} strokeWidth={screen * 1.5} draggable
                                            onDragStart={() => setError("")}
                                            onDragMove={(event) => {
                                                const delta = dragWallDelta(event.target.position(), wallMidpoint, event.evt.shiftKey);
                                                setWallDragDelta(delta);
                                            }}
                                            onDragEnd={(event) => {
                                                const delta = dragWallDelta(event.target.position(), wallMidpoint, event.evt.shiftKey);
                                                event.target.position(wallMidpoint);
                                                setWallDragDelta(undefined);
                                                moveWall(wallToMove.id, delta);
                                            }} />
                                    </> : null}
                                    {wallToMove && wallCommandPoint && wallCommand === "split" ? <Circle {...wallCommandPoint}
                                        radius={screen * 5} fill={theme.node.panel} stroke={theme.node.activeStroke} strokeWidth={screen * 2} listening={false} /> : null}
                                    {wallToMove && wallCommandPoint && wallCommand === "extend" ? <Line listening={false}
                                        points={linePoints([wallToMove[wallCommandEndpoint], wallCommandPoint])}
                                        stroke={theme.node.activeStroke} strokeWidth={screen * 2} dash={[screen * 5, screen * 4]} /> : null}
                                    {wallToMove && wallCommandTarget && wallJoint ? <Group listening={false}>
                                        <Line points={linePoints([wallToMove[oppositeWallEnd(wallCommandEndpoint)], wallJoint])}
                                            stroke={theme.node.activeStroke} strokeWidth={screen * 2} dash={[screen * 5, screen * 4]} />
                                        {jointKind === "l" ? <Line points={linePoints([wallCommandTarget[oppositeWallEnd(wallCommandTargetEndpoint)], wallJoint])}
                                            stroke={theme.node.activeStroke} strokeWidth={screen * 2} dash={[screen * 5, screen * 4]} /> : null}
                                        <Circle {...wallJoint} radius={screen * 5} fill={theme.node.panel}
                                            stroke={theme.node.activeStroke} strokeWidth={screen * 2} />
                                    </Group> : null}
                                    {wallToMove && wallCommandTarget && crossing && "point" in crossing ? <Group listening={false}>
                                        {[wallToMove, wallCommandTarget].map((wall) => <Line key={wall.id} points={linePoints([wall.start, wall.end])}
                                            stroke={theme.node.activeStroke} strokeWidth={screen * 2} dash={[screen * 5, screen * 4]} />)}
                                        <Circle {...crossing.point} radius={screen * 5} fill={theme.node.panel}
                                            stroke={theme.node.activeStroke} strokeWidth={screen * 2} />
                                    </Group> : null}
                                    {wallToMove && wallOffset ? <Line listening={false}
                                        points={linePoints([wallToMove.start, wallToMove.end].map(({ x, y }) => ({ x: x + wallOffset.x, y: y + wallOffset.y })))}
                                        stroke={theme.node.activeStroke} strokeWidth={screen * 2} dash={[screen * 5, screen * 4]} /> : null}
                                    {showConflicts && conflicts.length ? <ConflictOverlay conflicts={conflicts} focusedId={focusedConflict}
                                        color={token.colorWarning} /> : null}
                                    {marquee ? <Rect x={Math.min(marquee.start.x, marquee.end.x)} y={Math.min(marquee.start.y, marquee.end.y)}
                                        width={Math.abs(marquee.end.x - marquee.start.x)} height={Math.abs(marquee.end.y - marquee.start.y)}
                                        stroke={theme.node.activeStroke} strokeWidth={screen} dash={marquee.end.x < marquee.start.x ? [screen * 5, screen * 3] : undefined}
                                        listening={false} /> : null}
                                    {draft ? <Group listening={false}>
                                        {draftEnd ? <Line points={linePoints([draft.point, draftEnd])} stroke={theme.node.activeStroke} strokeWidth={screen * 2} dash={[screen * 6, screen * 4]} /> : null}
                                        <Circle {...draft.point} radius={screen * 3} fill={theme.node.activeStroke} />
                                        {draftEnd && !cursor?.anchor ? <Circle {...draftEnd} radius={screen * 3} fill={theme.node.activeStroke} /> : null}
                                    </Group> : null}
                                    {tool === "dimension-chain" && unit && chainPicks.length ? <Group listening={false}>
                                        {chainPreview.slice(1).map((pick, index) => <PlanEntityShape key={index}
                                            entity={dimensionFromPicks(String(index), chainPreview[index], pick)}
                                            walls={walls} openings={openings} unit={unit} zoom={viewport.zoom} theme={theme} drafting={drafting} selected />)}
                                        {chainPicks.map(({ point }, index) => <Circle key={index} {...point} radius={3 * screen} fill={theme.node.activeStroke} />)}
                                    </Group> : null}
                                    {measuring && cursor?.anchor ? <Rect x={cursor.point.x - screen * 4} y={cursor.point.y - screen * 4}
                                        width={screen * 8} height={screen * 8} stroke={theme.node.activeStroke} strokeWidth={screen * 1.5} listening={false} /> : null}
                                </Group>
                            </Layer>
                        </Stage> : null}
                    </div>
                    <div className="absolute bottom-3 left-3 flex items-center gap-0.5 rounded border px-1" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }}>
                        <Button size="small" type="text" aria-label="缩小" icon={<Minus size={14} />} onClick={() => zoomAt(1 / 1.2)} />
                        <span className="min-w-12 text-center text-xs tabular-nums">{Math.round(viewport.zoom / fit(focusedRoom).zoom * 100)}%</span>
                        <Button size="small" type="text" aria-label="放大" icon={<Plus size={14} />} onClick={() => zoomAt(1.2)} />
                        <Tooltip title="适合视口"><Button size="small" type="text" aria-label="适合视口" icon={<Crosshair size={14} />} onClick={() => setView(undefined)} /></Tooltip>
                    </div>
                </div>
                <aside className="max-h-44 w-full shrink-0 space-y-3 overflow-auto border-t px-3 py-2 md:max-h-none md:w-60 md:border-l md:border-t-0" style={{ background: theme.node.panel, borderColor: theme.toolbar.border }}>
                    <Select size="small" className="w-full" value={focusedRoom} aria-label="查看范围" suffixIcon={<House size={13} />}
                        options={[{ label: "整层平面", value: "" }, ...positionedRooms.map(({ id, name }) => ({ label: name, value: id }))]}
                        onChange={(roomId) => { setFocusedRoom(roomId); setView(undefined); }} />
                    <div className="space-y-1.5 border-b pb-2" style={{ borderColor: theme.toolbar.border }}>
                        <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-semibold">图层</h3>
                            <Popover trigger="click" title="出图样式" placement="leftTop"
                                content={<DraftingFields style={drafting} onChange={(draftingStyle) => commit({ ...layoutRef.current, draftingStyle })} />}>
                                <Button size="small" type="text">出图样式</Button>
                            </Popover>
                        </div>
                        {layers.map((layer) => <div className="flex items-center justify-between gap-1" key={layer}>
                            <Checkbox checked={visible[layer]} onChange={(event) => toggleLayer(layer, "visible", event.target.checked)}>{layerLabels[layer]}</Checkbox>
                            {layer === "underlay" || layer === "rooms" ? null : <Checkbox aria-label={`锁定${layerLabels[layer]}`} checked={locked[layer]} onChange={(event) => toggleLayer(layer, "locked", event.target.checked)}>锁定</Checkbox>}
                        </div>)}
                        {visible.underlay ? <label className="flex items-center gap-2 text-xs"><span className="shrink-0">底图透明度</span><Slider aria-label="底图透明度" className="flex-1" value={opacity} onChange={setOpacity} /></label> : null}
                    </div>
                    {pickingCadFurniture ? <div className="space-y-2">
                        <Select size="small" className="w-full" aria-label="CAD 家具图层" value={cadLayer}
                            options={[{ value: "", label: "全部 CAD 图层" }, ...[...(cadFurnitureLayers?.keys() ?? [])].map((layer) => ({ value: layer, label: layer }))]}
                            onChange={(layer) => { setCadLayer(layer); setCadFurnitureId(undefined); setCadFurnitureAngle(undefined); }} />
                        {selectedCadFurniture ? <>
                            <p className="break-all text-xs" style={{ color: theme.node.muted }}>{selectedCadFurniture.name || "闭合轮廓"}</p>
                            <Select size="small" className="w-full" aria-label="转换家具品类" value={cadFurnitureSymbol}
                                options={furnitureOptions} onChange={(value: FurnitureSymbol) => setCadFurnitureSymbol(value)} />
                            <PlanNumber key={selectedCadFurniture.id} label="正面方向（0° 向图纸下方）" suffix="°"
                                value={cadFurnitureAngle ?? selectedCadFurniture.angle} onCommit={(angle) => setCadFurnitureAngle((angle % 360 + 360) % 360)} />
                            <div className="flex flex-wrap gap-1">
                                <Button size="small" type="text" onClick={() => setCadFurnitureAngle(((cadFurnitureAngle ?? selectedCadFurniture.angle) + 90) % 360)}>正面转 90°</Button>
                                <Button size="small" type="text" onClick={() => setCadFurnitureAngle(((cadFurnitureAngle ?? selectedCadFurniture.angle) + 180) % 360)}>翻转正面</Button>
                            </div>
                            {fittedCadFurniture ? <p className="text-xs tabular-nums" style={{ color: theme.node.muted }}>
                                宽 {fittedCadFurniture.widthMm.toFixed(1)} mm · 深 {fittedCadFurniture.depthMm.toFixed(1)} mm
                            </p> : <p className="text-xs" style={{ color: theme.node.muted }}>所选线稿在此方向上没有有效的家具占地。</p>}
                            <Button size="small" type="text" disabled={!fittedCadFurniture || !visible.furniture || locked.furniture}
                                onClick={() => {
                                    if (!fittedCadFurniture) return;
                                    add({ ...fittedCadFurniture, id: nanoid(), kind: "furniture", name: furniturePresets[cadFurnitureSymbol].label,
                                        symbol: cadFurnitureSymbol, cadSourceId: selectedCadFurniture.id,
                                        cadSources: selectedCadFurniture.source ? [selectedCadFurniture.source] : undefined });
                                }}>生成家具</Button>
                        </> : <p className="text-xs" style={{ color: theme.node.muted }}>{availableCadFurniture.length
                            ? "在图纸上点击一个家具块或闭合轮廓。"
                            : "当前图层没有可转换的家具轮廓。"}</p>}
                        {!visible.furniture || locked.furniture ? <p className="text-xs" style={{ color: theme.node.muted }}>显示并解锁家具图层后可转换。</p> : null}
                    </div> : pickingCad ? <div className="space-y-2">
                        <Select size="small" className="w-full" aria-label="CAD 选线图层" value={cadLayer}
                            options={[{ value: "", label: "全部 CAD 图层" }, ...(tool === "cad" ? cadLayers : cadOpeningLayers).map((layer) => ({ value: layer, label: layer }))]}
                            onChange={(layer) => { setCadLayer(layer); setCadSelection(new Set()); setCadOpeningWallId(undefined); setError(""); }} />
                        <p className="text-xs" role="status" style={{ color: theme.node.muted }}>{availableCadEdges.length
                            ? `已选 ${selectedCadEdges.length} 条 CAD 线`
                            : "当前图层没有可转换的线。"}</p>
                        {tool === "cad" ? <>
                            <PlanNumber label="单线转换墙厚" min={1} value={cadThickness} onCommit={setCadThickness} />
                            <Button size="small" type="text" disabled={!selectedCadEdges.length || !visible.walls || locked.walls}
                                onClick={() => convertCadWalls(false)}>按中心线转墙</Button>
                            {selectedCadEdges.length === 2 ? <>
                                <Button size="small" type="text" disabled={!visible.walls || locked.walls}
                                    onClick={() => convertCadWalls(true)}>双边线转墙</Button>
                                {pairedWall ? <p className="text-xs" style={{ color: theme.node.muted }}>双边线墙厚 {Math.round(pairedWall.thicknessMm * 10) / 10} mm</p> : null}
                            </> : null}
                        </> : <>
                            <Select size="small" className="w-full" aria-label="转换开口类型" value={cadOpeningKind}
                                options={openingTools.map((kind) => ({ value: kind, label: planEntityLabel[kind] }))}
                                onChange={(kind) => {
                                    setCadOpeningKind(kind);
                                    if (kind !== "door") setCadSelection(new Set(selectedCadEdges.filter(({ arc }) => !arc).map(({ id }) => id)));
                                    setError("");
                                }} />
                            {cadOpeningMatches.length > 1 && unit ? <Select size="small" className="w-full" aria-label="开口所在墙段"
                                placeholder="选择目标墙段" value={cadOpeningMatch?.wall.id}
                                options={cadOpeningMatches.map(({ wall, index }) => ({
                                    value: wall.id, label: `墙段 ${index + 1} · ${Math.round(planDistance(wall.start, wall.end) * unit)} mm`,
                                }))}
                                onChange={setCadOpeningWallId} /> : null}
                            {cadOpeningError ? <Alert type="warning" showIcon message={cadOpeningError} /> : cadOpeningMatch
                                ? <p className="text-xs" style={{ color: theme.node.muted }}>净宽 {cadOpeningMatch.opening.widthMm.toFixed(1)} mm，距墙起点 {cadOpeningMatch.opening.offsetMm.toFixed(1)} mm</p>
                                : selectedCadEdges.length && !cadOpeningMatches.length
                                    ? <p className="text-xs" style={{ color: theme.node.muted }}>{selectedCadEdges.length > 2
                                        ? "每次转换一个门、窗或开放口。"
                                        : "所选线稿无法匹配墙段。请核对选线，或补齐跨越开口的连续墙体。"}</p> : null}
                            <Button size="small" type="text" disabled={!cadOpeningMatch || Boolean(cadOpeningError) || !visible.walls || locked.walls}
                                onClick={() => {
                                    if (cadOpeningMatch) add({ ...cadOpeningMatch.opening, id: nanoid(), ...cadGuideSources(selectedCadEdges) });
                                }}>生成{planEntityLabel[cadOpeningKind]}</Button>
                        </>}
                        {!visible.walls || locked.walls ? <p className="text-xs" style={{ color: theme.node.muted }}>显示并解锁墙体图层后可转换。</p> : null}
                    </div> : selected && unit ? <EntityProperties key={selected.id} entity={selected} unit={unit}
                        dimensionSourceLabel={dimensionSourceLabel} dimensionOffsetMm={drafting.dimensions.offsetMm}
                        onSelectChain={(chainId) => setSelection(layout.entities.flatMap((entity) =>
                            entity.kind === "dimension" && entity.chainId === chainId ? [entity.id] : []))} onChange={changeEntity} />
                        : selection.length ? <p className="text-xs">已选择 {selection.length} 项</p>
                        : <p className="text-xs" style={{ color: theme.node.muted }}>选择图上的对象可查看坐标和尺寸。</p>}
                    {wallToMove && unit ? <div className="border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
                        <WallCommandFields command={wallCommand} distance={wallCommandDistance} endpoint={wallCommandEndpoint}
                            targetWallId={wallCommandTargetId} targetWalls={wallCommandTargets} targetEndpoint={wallCommandTargetEndpoint}
                            targetError={crossing && "error" in crossing ? crossing.error : undefined}
                            onCommand={chooseWallCommand} onDistance={setWallCommandDistance}
                            onEndpoint={(endpoint) => { setWallCommandEndpoint(endpoint); setWallCommandHover(undefined); setError(""); }}
                            onTargetWall={(wallId) => { setWallCommandTargetId(wallId); setError(""); }}
                            onTargetEndpoint={(endpoint) => { setWallCommandTargetEndpoint(endpoint); setError(""); }}
                            onApply={(copy) => applyWallCommand(undefined, copy)} />
                        {!wallCommand ? <WallMoveFields key={wallToMove.id} onMove={(x, y) => moveWall(wallToMove.id, { x: x / unit, y: y / unit })} /> : null}
                    </div> : null}
                    {selected?.kind === "furniture" && selected.cadPaths ? <div className="space-y-1 border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
                        <h3 className="text-xs font-semibold">商品外观参考</h3>
                        <CanvasFurnitureLibrary key={selected.id} theme={theme} catalog={furnitureCatalog} disabled={locked.furniture || !visible.furniture}
                            selectedIds={selected.product ? [selected.product.catalogId] : []} destinationLabel="当前家具"
                            onAdd={(item) => bindFurnitureProduct(selected.id, item)} />
                        {selected.product ? <Button size="small" type="text" onClick={() => {
                            catalogRequest.current?.abort();
                            changeEntity({ ...selected, product: undefined });
                        }}>解除绑定</Button> : null}
                        {selected.product ? <Button size="small" type="text" loading={savingModelPlan}
                            disabled={locked.furniture || !visible.furniture || savedModelPlan === selected}
                            title="更新该货号后续摆放使用的尺寸、轮廓和插入点"
                            onClick={() => void saveModelPlan(selected)}>
                            {savedModelPlan === selected ? "已保存型号线稿" : "保存为型号线稿"}
                        </Button> : null}
                    </div> : null}
                    {selected?.kind === "furniture" && unit && walls.size ? <div className="space-y-2 border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
                        <Select size="small" className="w-full" aria-label="贴靠墙段" value={wallForFurniture && walls.has(wallForFurniture) ? wallForFurniture : undefined}
                            placeholder="最近的墙段" allowClear options={[...walls.values()].map((wall, index) => ({ value: wall.id, label: `墙段 ${index + 1} · ${Math.round(planDistance(wall.start, wall.end) * unit)} mm` }))}
                            onChange={setWallForFurniture} />
                        <PlanNumber label="离墙净距" min={0} value={wallGap} onCommit={setWallGap} />
                        <Button type="text" size="small" icon={<Crosshair size={14} />} onClick={() => {
                            const wall = (wallForFurniture ? walls.get(wallForFurniture) : undefined) ?? nearestWall(selected.center);
                            if (wall) changeEntity({ ...selected, center: snapFurnitureToWall(selected, wall, unit, wallGap) });
                        }}>按净距定位</Button>
                    </div> : null}
                </aside>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs" style={{ color: theme.node.muted, borderColor: theme.toolbar.border }}>
                <span>{tool === "calibrate" ? draft?.end ? "填写两点之间的实际距离。" : draft ? "选择校准终点。按 Shift 限制为水平或垂直。" : "选择一段已知尺寸的起点。"
                    : tool === "cad" ? "点击或框选 CAD 线段。按住 Shift 框选可追加。"
                    : tool === "cad-opening" ? "选一条净宽线、两条洞口端线，或用于单扇门的开门弧。"
                    : tool === "cad-furniture" ? "选中线稿后设置家具品类与正面方向。"
                    : furniturePlacement ? `点击图纸放置${furniturePlacement.name}。`
                    : tool === "dimension" ? draft ? "点击终点。按 Shift 取水平或垂直的自由终点。" : "点击起点。开启捕捉可关联墙端或洞口边。"
                    : tool === "dimension-chain" ? "按顺序点选墙端和洞口边，按 Enter 或点击完成标注。"
                    : tool === "wall" ? draft ? "点击终点。按 Shift 限制为水平或垂直。" : "点击起点。"
                    : openingTools.some((item) => item === tool) ? `点击墙段放置${planEntityLabel[tool as (typeof openingTools)[number]]}。`
                    : wallCommand === "split" ? "点击墙段确定断点。开启捕捉时优先吸附交点。"
                    : wallCommand === "extend" ? "选择要延伸的墙端，再点击与延长线相交的目标墙。"
                    : wallCommand === "offset" ? "从墙起点看向终点，正值向右偏移，负值向左。"
                    : wallCommand === "join-l" ? "选择目标墙及两侧接合端，预览转角后修整到同一交点。"
                    : wallCommand === "join-t" ? "选择目标墙，将当前墙端修整到目标墙段中线的交点。"
                    : wallCommand === "split-crossing" ? "点选相交墙段，或从右侧列表选择。圆点标出两墙的拆分位置。"
                    : wallToMove ? "拖动墙中点方柄移动整墙，按 Shift 限定水平或垂直。"
                    : unit ? `比例已校准 · ${layout.entities.length} 个平面对象` : "先校准比例，再按实际尺寸绘制和布置。"}</span>
                {tool === "calibrate" && draft?.end ? <div className="flex items-center gap-2">
                    <InputNumber aria-label="实际距离" value={calibrationLength} min={1} suffix="mm" size="small" onChange={setCalibrationLength} onPressEnter={calibrate} placeholder="实际距离" />
                    <Button size="small" type="primary" disabled={!calibrationLength || calibrationLength < 1} onClick={calibrate}>应用比例</Button>
                </div> : null}
                {tool === "dimension-chain" && chainPicks.length ? <div className="flex items-center gap-2">
                    <Button size="small" type="text" onClick={() => { setChainPicks(chainPicks.slice(0, -1)); setCursor(undefined); setError(""); }}>移除上一点</Button>
                    <Button size="small" type="primary" disabled={chainPicks.length < 2 || locked.dimensions || !visible.dimensions}
                        onClick={finishDimensionChain}>完成标注</Button>
                </div> : null}
            </div>
        </div>
    </Modal>
        {perspectivePreview ? <Modal className="canvas-demo-modal canvas-overlay-modal" open
            title={perspectivePreview.roomName ? `${perspectivePreview.roomName} · 透视底稿` : "透视底稿"}
            width="min(800px, 94vw)" footer={null} onCancel={closePerspectivePreview}>
            {perspectivePreview.status === "ready" ? <>
                <img src={perspectivePreview.url} alt={`${perspectivePreview.roomName}按当前机位绘制的透视底稿`} className="max-h-[65vh] w-full object-contain" />
                <p className="mt-2 text-xs" style={{ color: theme.node.muted }}>墙高、窗台和家具高度为示意。</p>
            </> : perspectivePreview.status === "unavailable" ? <Alert type="info" showIcon message={perspectivePreview.message} />
                : <p role="status" className="py-4 text-sm" style={{ color: theme.node.muted }}>正在绘制透视底稿…</p>}
        </Modal> : null}
    </>;
}
