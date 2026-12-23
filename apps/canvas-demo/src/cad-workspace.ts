import { canvasFetch } from "./hosted";
import { nanoid } from "nanoid";
import { MlCadViewer, i18n } from "@mlightcad/cad-editor";
import { AcApDocManager, AcEdOpenMode, AcEdPromptPointOptions, AcEdPromptStatus, isModelSpaceDatabase, type AcApDocument } from "@mlightcad/cad-simple-viewer";
import { AcDbBlockReference, AcDbDatabaseConverterManager, AcDbFileType, AcDbNativeDxfConverter, AcGeBox2d, type AcDbDatabase, type AcDbDatabaseConverterReadOptions } from "@mlightcad/data-model";
import { DxfWriter, Units } from "@tarikjabiri/dxf";
import ElementPlus from "element-plus";
import { createApp, h, onUnmounted, ref, shallowReactive, shallowRef } from "vue";
import { canvasThemes } from "@infinite-canvas/core/canvas-theme";
import { useThemeStore } from "@infinite-canvas/core/theme-store";
import { CadFloorPlanPanel, type CadControlDraft, type CadReferenceImage } from "./cad-floor-plan-panel";
import { cadFloorPlanSourceHandles, cropCadFloorPlan } from "./cad-floor-plan-crop";
import { cadFurnitureDrawingUnit, CadFurniturePlacementPreview, insertCadFurnitureBlock } from "./cad-furniture-blocks";
import { cadFurnitureDefaultFront } from "./cad-room-furniture";
import { CadFurnitureLibrary } from "./cad-furniture-library";
import { cadFurnitureProductIds, readCadFurnitureProduct, type CadFurnitureProduct } from "./cad-furniture-product";
import { cadFloorPlanTransform, type CadFloorPlanRegistration } from "./cad-floor-plan-registration";
import { projectCadRoomBoundaries, roomsFromCadScan } from "./cad-room-boundary";
import { cadBlockLocalFront } from "./cad-room-furniture";
import { CadRoomLinksPanel } from "./cad-room-links-panel";
import { indexCadSheets, type CadSheetEntry } from "./cad-sheet-index";
import { cadRoomLinkSources, hasCadRoomLinkSources, resolveCadRoomEntity, type CadFurnitureLink, type CadRoomLink } from "./cad-room-links";
import type { CadRoomFurnitureReview, CadRoomScan, CadScannedRoom } from "./cad-room-scan";
import type { CadDivider } from "./cad-room-topology";
import { loadInteriorWorkflow, type InteriorWorkflowRoom } from "./interior-workflow-persistence";
import { canvasDemoPersistence } from "./mock-persistence";
import { createLocalFurnitureCatalog, type FurnitureCatalogItem } from "./furniture-catalog";
import { convertDwgToDxf } from "./dwg-import";
import {
    activeProjectCadPlanVariant, loadProjectCadDrawing, projectCadPlanVariants, saveProjectCadDrawing,
    subscribeToProjectCadDrawing, type ProjectCadDrawing, type ProjectCadFloorPlanCrop, type ProjectCadPlanVariant,
} from "./project-cad-drawing";
import { downloadPlanFile } from "./floor-plan-editor/drawing";
import type { FurnitureProfile } from "./floor-plan-editor/furniture-symbols";
import { pointInPlanPolygon } from "./floor-plan-editor/layout";
import { normalizeRoomPolygon, roomRectangle, type RoomLocation, type RoomPoint } from "./room-location";
import "./cad-workspace.css";

const themeName = useThemeStore.getState().theme;
const theme = canvasThemes[themeName];
document.documentElement.style.colorScheme = themeName;
document.documentElement.classList.toggle("dark", themeName === "dark");
const background = Number.parseInt(theme.canvas.background.slice(1), 16);
const workspaceParams = new URLSearchParams(location.search);
const projectId = workspaceParams.get("projectId");
const embedded = workspaceParams.get("embedded") === "1" && window.parent !== window;
const canvasUrl = projectId ? `./?projectId=${encodeURIComponent(projectId)}` : "./";
const emptyPoints: CadControlDraft[] = [{}, {}, {}];
const furnitureCatalog = createLocalFurnitureCatalog();

type RegistrationDraft = Pick<CadFloorPlanRegistration, "floorPlanId" | "width" | "height"> & { points: CadControlDraft[] };
type RoomLinkContext = { registration: CadFloorPlanRegistration; rooms: InteriorWorkflowRoom[]; initialRoomId?: string };

function reviewRegistration(draft: RegistrationDraft) {
    const { points } = draft;
    if (points.length !== 3 || !points.every(({ cad, image }) => cad && image)) return {};
    const registration = { ...draft, points: points as CadFloorPlanRegistration["points"] };
    try {
        return { registration, check: cadFloorPlanTransform(registration) };
    } catch (cause) {
        return { issue: cause instanceof Error ? cause.message : "无法配准当前控制点。" };
    }
}

const app = createApp({
    setup() {
        const fileInput = ref<HTMLInputElement>();
        const ready = ref(false);
        const busy = ref(false);
        const importingDwg = ref(false);
        const status = ref("");
        const savedStatus = ref("");
        const projectName = ref("");
        const projectDrawingReady = ref(false);
        const storedProjectDrawing = shallowRef<ProjectCadDrawing>();
        const activeDocument = shallowRef<AcApDocument>();
        const originals = new WeakMap<AcApDocument, ProjectCadDrawing["original"]>();
        const originalDwgs = new WeakMap<AcDbDatabase, Blob>();
        const registrations = shallowReactive(new WeakMap<AcApDocument, CadFloorPlanRegistration>());
        const drafts = shallowReactive(new WeakMap<AcApDocument, RegistrationDraft>());
        const roomLinksByDocument = shallowReactive(new WeakMap<AcApDocument, Map<string, CadRoomLink[]>>());
        const roomScans = shallowReactive(new WeakMap<AcApDocument, {
            registration: CadFloorPlanRegistration;
            scan: CadRoomScan;
            furnitureReview?: CadRoomFurnitureReview;
        }>());
        const staleRoomData = shallowReactive(new WeakSet<AcApDocument>());
        const furnitureProductsByDocument = shallowReactive(new WeakMap<AcApDocument, CadFurnitureProduct[]>());
        const roomLinkContext = shallowRef<RoomLinkContext>();
        const reference = shallowRef<CadReferenceImage>();
        const showRegistration = ref(false);
        const sheetIndex = shallowRef<CadSheetEntry[]>();
        const showFurnitureLibrary = ref(false);
        const furnitureLibraryRoomId = ref<string>();
        const furnitureLibraryIssue = ref("");
        const picking = ref(false);
        const roomScanController = shallowRef<AbortController>();
        const roomScanProgress = ref("");
        let cancelPick: (() => void) | undefined;
        let cleanupActivation: (() => void) | undefined;
        let cleanupRoomDataWatch: (() => void) | undefined;
        let revision: string | undefined;
        let savedDocument: AcApDocument | undefined;

        function activePlanState(drawing: ProjectCadDrawing | undefined, state: Pick<ProjectCadPlanVariant, "registration" | "roomLinks" | "roomScan">) {
            const active = activeProjectCadPlanVariant(drawing);
            if (!active) return projectCadPlanVariants(drawing);
            return projectCadPlanVariants(drawing).map((variant) => variant.id === active.id ? {
                ...variant, ...state,
                adoptedFromRevision: state.registration?.source === "cad-crop" ? variant.adoptedFromRevision : undefined,
            } : variant);
        }

        function assertPlanAssetAvailable(drawing: ProjectCadDrawing | undefined, floorPlanId: string) {
            const activeId = activeProjectCadPlanVariant(drawing)?.id;
            if (projectCadPlanVariants(drawing).some(({ id, registration }) => id !== activeId && registration?.floorPlanId === floorPlanId)) {
                throw new Error("当前底图属于另一个 CAD 户型版次。请先在画布中采用所选版次，再配准或读取房间。");
            }
        }

        function syncAdoptedFloorPlan(doc: AcApDocument, drawing: ProjectCadDrawing | undefined) {
            if (doc !== savedDocument || !drawing?.registration || !revision || drawing.adoptedFromRevision !== revision) return;
            revision = drawing.revision;
            storedProjectDrawing.value = drawing;
            registrations.set(doc, drawing.registration);
            drafts.delete(doc);
            roomLinksByDocument.set(doc, new Map([[drawing.registration.floorPlanId, drawing.roomLinks ?? []]]));
            if (drawing.roomScan) roomScans.set(doc, { registration: drawing.registration, scan: drawing.roomScan });
            else roomScans.delete(doc);
            staleRoomData.delete(doc);
            furnitureProductsByDocument.set(doc, drawing.furnitureProducts ?? []);
            roomLinkContext.value = undefined;
            savedStatus.value = "项目已采用 CAD 户型";
        }

        const unsubscribeDrawing = projectId && subscribeToProjectCadDrawing(projectId, () => {
            const doc = activeDocument.value;
            if (!doc || doc !== savedDocument) return;
            void loadProjectCadDrawing(projectId).then((drawing) => {
                if (doc === activeDocument.value) syncAdoptedFloorPlan(doc, drawing);
            }).catch(() => {});
        });

        onUnmounted(() => {
            cleanupActivation?.();
            cleanupRoomDataWatch?.();
            if (unsubscribeDrawing) unsubscribeDrawing();
            cancelPick?.();
            roomScanController.value?.abort();
            if (reference.value) URL.revokeObjectURL(reference.value.url);
        });

        async function run(action: () => Promise<void>) {
            if (busy.value || picking.value || importingDwg.value) return;
            busy.value = true;
            status.value = "";
            try {
                await action();
            } catch (cause) {
                status.value = cause instanceof Error ? cause.message : "图纸操作失败。";
            } finally {
                busy.value = false;
            }
        }

        async function openDrawing(file: File) {
            const doc = await openCadDocument(file.name, await file.arrayBuffer());
            originals.set(doc, { name: file.name, content: file });
        }

        async function openCadDocument(name: string, drawing: ArrayBuffer) {
            const manager = AcApDocManager.instance;
            const opened = await manager.openDocument(name, drawing, { mode: AcEdOpenMode.Write });
            if (!opened) throw new Error(status.value || `无法打开「${name}」。`);
            return manager.curDocument;
        }

        async function initialize() {
            const manager = AcApDocManager.instance;
            // Register on the database API so the ribbon, OPEN command and project toolbar share the same DWG reader.
            const converters = AcDbDatabaseConverterManager.instance;
            converters.register(AcDbFileType.DWG, new class extends AcDbNativeDxfConverter {
                override async read(data: ArrayBuffer, db: AcDbDatabase, options?: AcDbDatabaseConverterReadOptions) {
                    importingDwg.value = true;
                    status.value = "";
                    const original = new Blob([data], { type: "application/octet-stream" });
                    try {
                        await super.read(await convertDwgToDxf(original), db, options);
                        originalDwgs.set(db, original);
                    } catch (cause) {
                        status.value = cause instanceof Error ? cause.message : "DWG 导入失败。";
                        throw cause;
                    } finally {
                        importingDwg.value = false;
                    }
                }
            }());
            const trackActiveDocument = ({ doc }: { doc: AcApDocument }) => {
                if (activeDocument.value !== doc) {
                    cleanupRoomDataWatch?.();
                    const { events } = doc.database;
                    const changes = [events.entityAppended, events.entityModified, events.entityErased, events.layerModified, events.layerErased];
                    const markStale = () => { if (roomScans.has(doc)) staleRoomData.add(doc); };
                    changes.forEach((event) => event.addEventListener(markStale));
                    cleanupRoomDataWatch = () => changes.forEach((event) => event.removeEventListener(markStale));
                    cancelPick?.();
                    roomScanController.value?.abort();
                    showRegistration.value = false;
                    showFurnitureLibrary.value = false;
                    sheetIndex.value = undefined;
                    roomLinkContext.value = undefined;
                }
                activeDocument.value = doc;
            };
            manager.events.documentActivated.addEventListener(trackActiveDocument);
            cleanupActivation = () => manager.events.documentActivated.removeEventListener(trackActiveDocument);
            trackActiveDocument({ doc: manager.curDocument });
            ready.value = true;
            if (!projectId) return;
            await run(async () => {
                const snapshot = await canvasDemoPersistence.load();
                const project = snapshot?.projects.find(({ id }) => id === projectId);
                if (!project) throw new Error("当前浏览器找不到这个画布项目，请从项目侧栏重新打开。");
                const [saved, workflow] = await Promise.all([loadProjectCadDrawing(projectId), loadInteriorWorkflow(projectId)]);
                revision = saved?.revision;
                storedProjectDrawing.value = saved;
                projectName.value = project.title || "设计项目";
                if (saved) {
                    const doc = await openCadDocument(saved.name, await saved.dxf.arrayBuffer());
                    savedDocument = doc;
                    originals.set(doc, saved.original);
                    if (saved.furnitureProducts?.length) furnitureProductsByDocument.set(doc, saved.furnitureProducts);
                    if (saved.registration) {
                        registrations.set(doc, saved.registration);
                        if (saved.roomLinks) roomLinksByDocument.set(doc, new Map([[saved.registration.floorPlanId, saved.roomLinks]]));
                        if (saved.roomScan) roomScans.set(doc, { registration: saved.registration, scan: saved.roomScan });
                    }
                    savedStatus.value = saved.floorPlanCrop && !saved.adoptedFromRevision ? "请返回画布，在「户型与全屋要求」中采用 CAD 户型" : "已打开项目保存的图纸";
                    projectDrawingReady.value = true;
                    return;
                }
                const importedPlan = workflow?.cadPlan;
                if (importedPlan?.sourceDxf) {
                    const dxf = await (await fetch(`data:application/dxf;base64,${importedPlan.sourceDxf}`)).blob();
                    const name = importedPlan.fileName.replace(/\.(dwg|dxf)$/i, "") + ".dxf";
                    const doc = await openCadDocument(name, await dxf.arrayBuffer());
                    originals.set(doc, { name, content: dxf });
                    savedStatus.value = "已打开项目原有的 CAD 底图";
                }
                projectDrawingReady.value = true;
            });
        }

        async function openRegistration() {
            if (!projectId) return;
            const doc = AcApDocManager.instance.curDocument;
            const [snapshot, workflow, drawing] = await Promise.all([canvasDemoPersistence.load(), loadInteriorWorkflow(projectId), loadProjectCadDrawing(projectId)]);
            if (doc !== AcApDocManager.instance.curDocument) return;
            syncAdoptedFloorPlan(doc, drawing);
            const asset = snapshot?.assets.find(({ assetId, kind, projectId: owner }) => owner === projectId
                && kind === "IMAGE" && assetId === workflow?.floorPlanId);
            if (!asset) throw new Error("请先在项目的「户型与全屋要求」中选择户型图。");
            if (doc === savedDocument) assertPlanAssetAvailable(drawing, asset.assetId);
            const blob = snapshot?.assetContents.find(({ assetId }) => assetId === asset.assetId)?.blob;
            if (!blob) throw new Error("本地户型图内容缺失，请重新上传户型图。");
            const url = URL.createObjectURL(blob);
            const image = new Image();
            image.src = url;
            try {
                await image.decode();
            } catch {
                URL.revokeObjectURL(url);
                throw new Error("无法打开当前项目的户型图。");
            }
            if (reference.value) URL.revokeObjectURL(reference.value.url);
            reference.value = { floorPlanId: asset.assetId, name: asset.name, url, width: image.naturalWidth, height: image.naturalHeight };
            if (doc !== AcApDocManager.instance.curDocument) return;
            if (drafts.get(doc)?.floorPlanId !== asset.assetId) drafts.delete(doc);
            roomLinkContext.value = undefined;
            showFurnitureLibrary.value = false;
            sheetIndex.value = undefined;
            showRegistration.value = true;
        }

        async function readRoomLinkContext(doc: AcApDocument): Promise<{ context?: RoomLinkContext; issue?: string } | undefined> {
            if (!projectId) return;
            const [workflow, drawing] = await Promise.all([loadInteriorWorkflow(projectId), loadProjectCadDrawing(projectId)]);
            if (doc !== AcApDocManager.instance.curDocument) return;
            syncAdoptedFloorPlan(doc, drawing);
            if (doc === savedDocument && drawing?.revision !== revision) return { issue: "项目图纸已在另一窗口更新，请重新打开项目图纸。" };
            const draft = drafts.get(doc);
            const registration = draft ? reviewRegistration(draft).registration : registrations.get(doc);
            if (!workflow || !registration || registration.floorPlanId !== workflow.floorPlanId) {
                return { issue: doc === savedDocument && drawing?.floorPlanCrop ? "请先返回画布采用当前 CAD 户型版次。" : "请先在「配准户型图」中完成当前户型的配准。" };
            }
            const scan = currentRoomScan(doc, registration);
            const pending = scan?.id === workflow.appliedCadRoomScanId ? undefined : scan;
            return { context: { registration, rooms: roomsFromCadScan(workflow.rooms, registration.floorPlanId, pending), initialRoomId: workflow.activeRoomId } };
        }

        function currentRoomScan(doc: AcApDocument, registration: CadFloorPlanRegistration) {
            const draft = roomScans.get(doc);
            if (draft && JSON.stringify(draft.registration) === JSON.stringify(registration)) return draft.scan;
        }

        async function openRoomLinks(roomId?: string) {
            const doc = AcApDocManager.instance.curDocument;
            const result = await readRoomLinkContext(doc);
            if (!result) return;
            if (!result.context) throw new Error(result.issue);
            showRegistration.value = false;
            showFurnitureLibrary.value = false;
            sheetIndex.value = undefined;
            roomLinkContext.value = { ...result.context, initialRoomId: roomId || result.context.initialRoomId };
        }

        async function openFurnitureLibrary(roomId?: string) {
            const doc = AcApDocManager.instance.curDocument;
            const result = await readRoomLinkContext(doc);
            if (doc !== AcApDocManager.instance.curDocument) return;
            showRegistration.value = false;
            sheetIndex.value = undefined;
            roomLinkContext.value = result?.context;
            furnitureLibraryRoomId.value = result?.context?.rooms.some(({ id }) => id === roomId) ? roomId : undefined;
            furnitureLibraryIssue.value = result?.issue || "";
            showFurnitureLibrary.value = true;
        }

        function closeFurnitureLibrary() {
            showFurnitureLibrary.value = false;
            roomLinkContext.value = undefined;
        }

        function draftFor(doc: AcApDocument, image: CadReferenceImage): RegistrationDraft {
            const { floorPlanId, width, height } = image;
            const previous = drafts.get(doc) ?? registrations.get(doc);
            return {
                floorPlanId, width, height,
                points: previous?.floorPlanId === floorPlanId && previous.width === width && previous.height === height ? previous.points : emptyPoints,
            };
        }

        function setControlPoint(doc: AcApDocument, index: number, point: CadControlDraft) {
            if (!reference.value || activeDocument.value !== doc) return;
            const draft = draftFor(doc, reference.value);
            drafts.set(doc, { ...draft, points: draft.points.map((current, i) => i === index ? { ...current, ...point } : current) });
            status.value = "";
        }

        async function pickModelPoints(prompts: Array<string | AcEdPromptPointOptions>) {
            const manager = AcApDocManager.instance;
            const { curDocument: doc, editor } = manager;
            if (busy.value || picking.value) return;
            if (doc.database.tilemode !== 1 || !isModelSpaceDatabase(doc.database) || manager.commandManager.activeCommand) {
                status.value = "请切换到模型空间，并退出正在执行的 CAD 命令后再取点。";
                return;
            }
            status.value = "";
            const space = doc.database.currentSpaceId;
            let cancelled = false;
            picking.value = true;
            cancelPick = () => { cancelled = true; editor.cancelActiveInput(); };
            try {
                const points: RoomPoint[] = [];
                for (const prompt of prompts) {
                    const result = await editor.getPoint(typeof prompt === "string" ? new AcEdPromptPointOptions(prompt) : prompt);
                    if (cancelled || result.status !== AcEdPromptStatus.OK || !result.value || doc !== manager.curDocument
                        || doc.database.tilemode !== 1 || space !== doc.database.currentSpaceId) return;
                    const { x, y } = result.value;
                    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("CAD 坐标无效，请重取该点。");
                    points.push({ x, y });
                }
                return points;
            } catch (cause) {
                status.value = cause instanceof Error ? cause.message : "无法取得 CAD 点。";
            } finally {
                picking.value = false;
                cancelPick = undefined;
            }
        }

        async function pickCadPoint(index: number) {
            const doc = AcApDocManager.instance.curDocument;
            const points = await pickModelPoints([`选择户型图对应的点 ${index + 1}`]);
            if (points && showRegistration.value) setControlPoint(doc, index, { cad: points[0] });
        }

        async function pickFurnitureFront(link: CadFurnitureLink) {
            const { curDocument: doc } = AcApDocManager.instance;
            const entity = resolveCadRoomEntity(doc, link);
            const block = entity instanceof AcDbBlockReference ? entity : undefined;
            if (link.type !== "INSERT" ? !hasCadRoomLinkSources(doc, link)
                : !block || block.normal.x !== 0 || block.normal.y !== 0 || block.normal.z !== 1) {
                status.value = "请关联位于模型空间 XY 平面上的家具图元。";
                return;
            }
            const points = await pickModelPoints(["点取家具朝向的起点", "点取家具正面方向上的一点"]);
            if (!points || AcApDocManager.instance.curDocument !== doc || resolveCadRoomEntity(doc, link) !== entity
                || !hasCadRoomLinkSources(doc, link)) return;
            const front = cadBlockLocalFront(points[0], points[1], block?.rotation ?? 0, block?.scaleFactors ?? { x: 1, y: 1 });
            if (!front) status.value = "两个点需要形成有效的正面方向。";
            return front;
        }

        async function scanAllRooms(useVision: boolean, roomId?: string) {
            if (!projectId || !roomLinkContext.value || roomScanController.value) return;
            const context = roomLinkContext.value;
            const manager = AcApDocManager.instance;
            const { curDocument: doc } = manager;
            await run(async () => {
                if (doc.database.tilemode !== 1 || !isModelSpaceDatabase(doc.database) || manager.commandManager.activeCommand) {
                    throw new Error("请切换到 Model 标签，并结束当前 CAD 命令。");
                }
                const controller = new AbortController();
                roomScanController.value = controller;
                savedStatus.value = "";
                roomScanProgress.value = "正在读取当前 CAD 图纸…";
                const { signal } = controller;
                const { registration } = context;
                const { floorPlanId } = registration;
                const links = roomLinksByDocument.get(doc)?.get(floorPlanId);
                let lastRecognitionProgress = "正在读取当前 CAD 图纸";
                const { events } = doc.database;
                const observed = [events.entityAppended, events.entityModified, events.entityErased, events.layerModified, events.layerErased];
                const changed = () => controller.abort(new Error("识别期间图纸已变化，请重新识别。"));
                observed.forEach((event) => event.addEventListener(changed));
                let phase = "读取当前图纸";
                try {
                    phase = "载入项目 CAD 与房间数据";
                    const [drawing, workflow, snapshot, { scanCadRooms }] = await Promise.all([
                        loadProjectCadDrawing(projectId), loadInteriorWorkflow(projectId), canvasDemoPersistence.load(), import("./cad-room-scan"),
                    ]);
                    const floorPlan = snapshot?.assetContents.find(({ assetId }) => assetId === floorPlanId)?.blob;
                    if (useVision && !roomId && !floorPlan) throw new Error("当前项目的户型底图内容缺失。");
                    if (!workflow || workflow.floorPlanId !== floorPlanId || context !== roomLinkContext.value
                        || doc !== manager.curDocument || manager.commandManager.activeCommand) throw new Error("当前户型或图纸已变化，请重新打开房间关联。");
                    signal.throwIfAborted();
                    const { name, dxf } = serializeDrawing();
                    const prior = currentRoomScan(doc, registration);
                    const previous = prior?.id !== workflow.appliedCadRoomScanId ? prior : undefined;
                    const crop = doc === savedDocument ? drawing?.floorPlanCrop : undefined;
                    const floorPlanCrop = crop && { ...crop, sourceHandles: cadFloorPlanSourceHandles(doc.database, crop.points, crop.sourceLayers) };
                    phase = "解析房间范围、图块和家具";
                    const result = await scanCadRooms({ name, dxf, registration, revision: nanoid(), roomLinks: links, floorPlanCrop },
                        useVision && !roomId ? floorPlan : undefined, roomsFromCadScan(workflow.rooms, floorPlanId, previous), links ?? [], signal,
                        (progress) => { lastRecognitionProgress = progress; roomScanProgress.value = progress; }, prior,
                        roomId ? { roomId, recognizeFurniture: useVision } : undefined);
                    const [latestDrawing, latestWorkflow] = await Promise.all([loadProjectCadDrawing(projectId), loadInteriorWorkflow(projectId)]);
                    signal.throwIfAborted();
                    const compareRooms = (rooms: InteriorWorkflowRoom[]) => JSON.stringify(rooms.map(({ id, name, type, location }) => [id, name, type, location]));
                    const linksByPlan = roomLinksByDocument.get(doc);
                    if (!latestWorkflow || latestWorkflow.floorPlanId !== floorPlanId || latestDrawing?.revision !== drawing?.revision
                        || compareRooms(latestWorkflow.rooms) !== compareRooms(workflow.rooms)
                        || doc !== manager.curDocument || context !== roomLinkContext.value || linksByPlan?.get(floorPlanId) !== links
                        || doc.database.tilemode !== 1 || !isModelSpaceDatabase(doc.database) || manager.commandManager.activeCommand) {
                        throw new Error("识别期间房间或图纸已变化，请重新识别。");
                    }
                    const furniture = result.additions.filter((link) => hasCadRoomLinkSources(doc, link));
                    phase = "应用家具关联与扫描结果";
                    if (furniture.length !== result.additions.length) {
                        result.scan.issue = [result.scan.issue, "部分家具图元在编辑器中已失效。"].filter(Boolean).join(" ");
                    }
                    if (result.invalidatedLinks.length || furniture.length) {
                        const rejected = new Set(result.invalidatedLinks);
                        roomLinksByDocument.set(doc, new Map(linksByPlan).set(floorPlanId, [
                            ...(links ?? []).filter((link) => !rejected.has(link)), ...furniture,
                        ]));
                    }
                    if (furniture.length !== result.additions.length) staleRoomData.add(doc);
                    else staleRoomData.delete(doc);
                    roomScans.set(doc, { registration, scan: result.scan, furnitureReview: result.furnitureReview });
                    roomLinkContext.value = { ...context, rooms: roomsFromCadScan(latestWorkflow.rooms, floorPlanId, result.scan) };
                    savedStatus.value = [
                        result.invalidatedLinks.length ? `已排除 ${result.invalidatedLinks.length} 条无效家具关联。` : "",
                        !roomId || result.invalidatedLinks.length || furniture.length ? "点「保存到项目」后可在画布使用。" : "",
                    ].filter(Boolean).join("");
                } catch (cause) {
                    if (controller.signal.aborted && controller.signal.reason instanceof Error && controller.signal.reason.name === "AbortError") {
                        savedStatus.value = roomId && useVision ? "已取消本房家具识别。" : "已取消房间读取。";
                        return;
                    }
                    if (controller.signal.aborted) throw controller.signal.reason;
                    const message = cause instanceof Error ? cause.message : "未知错误";
                    const sourceFrame = cause instanceof Error ? cause.stack?.split("\n").map((line) => line.trim())
                        .find((line) => line.includes("/src/cad-room-") || line.includes("/src/cad-workspace")) : undefined;
                    throw new Error(`房间识别在“${lastRecognitionProgress || phase}”阶段失败：${message}${sourceFrame ? ` · ${sourceFrame}` : ""}`, { cause });
                } finally {
                    observed.forEach((event) => event.removeEventListener(changed));
                    roomScanController.value = undefined;
                    roomScanProgress.value = "";
                }
            });
        }

        async function placeFurniture(profile: FurnitureProfile, degrees: number, roomId: string) {
            if (!showFurnitureLibrary.value || busy.value || picking.value) return;
            const manager = AcApDocManager.instance;
            const { curDocument: doc, curView } = manager;
            const context = roomLinkContext.value;
            const rotation = degrees * Math.PI / 180;
            let unitMm: number;
            try { unitMm = cadFurnitureDrawingUnit(doc.database); }
            catch (cause) {
                status.value = cause instanceof Error ? cause.message : "无法读取图纸单位。";
                return;
            }
            const preview = new CadFurniturePlacementPreview(curView, profile, unitMm, rotation);
            const prompt = new AcEdPromptPointOptions(`点取「${profile.label}」的中心插入点`);
            prompt.jig = preview;
            const points = await pickModelPoints([prompt]).finally(() => preview.end());
            if (!points || doc !== manager.curDocument || !showFurnitureLibrary.value) return;
            await run(async () => {
                const room = roomId && context?.rooms.find(({ id }) => id === roomId);
                if (roomId) {
                    const workflow = projectId && await loadInteriorWorkflow(projectId);
                    if (!room || !context || context !== roomLinkContext.value || !workflow
                        || workflow.floorPlanId !== context.registration.floorPlanId || !workflow.rooms.some(({ id }) => id === roomId)) {
                        throw new Error("项目户型或房间已变化，请重新打开家具图块库。");
                    }
                }
                if (doc !== manager.curDocument || doc.database.tilemode !== 1 || !isModelSpaceDatabase(doc.database)
                    || manager.commandManager.activeCommand || cadFurnitureDrawingUnit(doc.database) !== unitMm) {
                    throw new Error("图纸、模型空间或单位已变化，请重新放置。");
                }
                const handle = insertCadFurnitureBlock(doc.database, profile, points[0], rotation);
                if (room && context) {
                    const { floorPlanId } = context.registration;
                    const byPlan = new Map(roomLinksByDocument.get(doc));
                    const links = byPlan.get(floorPlanId) ?? [];
                    byPlan.set(floorPlanId, [...links.filter((link) => link.handle.toUpperCase() !== handle.toUpperCase()),
                        { roomId, role: "furniture", type: "INSERT", handle, symbol: profile.symbol, front: cadFurnitureDefaultFront }]);
                    roomLinksByDocument.set(doc, byPlan);
                }
                savedStatus.value = `已放置「${profile.label}」${room ? `并关联「${room.name || "未命名房间"}」` : ""}${projectId ? "，保存到项目后生效" : ""}`;
                curView.selectionSet.clear();
                curView.selectionSet.add([handle]);
            });
        }

        async function bindFurnitureProduct(link: CadFurnitureLink, item: FurnitureCatalogItem) {
            const doc = AcApDocManager.instance.curDocument;
            const context = roomLinkContext.value;
            if (!context || !hasCadRoomLinkSources(doc, link)) {
                status.value = "找不到对应家具图元，请重新关联。";
                return false;
            }
            let bound = false;
            await run(async () => {
                const products = furnitureProductsByDocument.get(doc) ?? [];
                const previous = products.find(({ catalogId }) => catalogId === item.id);
                const product = previous ?? await readCadFurnitureProduct(item, furnitureCatalog);
                const linksByPlan = roomLinksByDocument.get(doc);
                const { floorPlanId } = context.registration;
                const links = linksByPlan?.get(floorPlanId);
                if (AcApDocManager.instance.curDocument !== doc || roomLinkContext.value !== context || !hasCadRoomLinkSources(doc, link)
                    || !links?.includes(link)) throw new Error("家具关联已变化，请重新选择。");
                if (!previous) furnitureProductsByDocument.set(doc, [...products, product]);
                roomLinksByDocument.set(doc, new Map(linksByPlan).set(floorPlanId,
                    links.map((current) => current === link ? { ...link, catalogId: product.catalogId } : current)));
                bound = true;
            });
            return bound;
        }

        function serializeDrawing() {
            const manager = AcApDocManager.instance;
            if (manager.commandManager.activeCommand) throw new Error("请先完成或退出正在执行的 CAD 命令。");
            const doc = manager.curDocument;
            const dxf = doc.database.dxfOut(undefined, 16, undefined, { format: "ascii" });
            const name = (doc.fileName || doc.docTitle || "图纸").replace(/\.(dxf|dwg)$/i, "") + ".dxf";
            return { doc, name, dxf: new Blob([typeof dxf === "string" ? dxf : new Uint8Array(dxf)], { type: "application/dxf" }) };
        }

        async function saveToProject(crop?: ProjectCadFloorPlanCrop) {
            if (!projectId || !projectDrawingReady.value) return;
            const doc = AcApDocManager.instance.curDocument;
            const [snapshot, workflow, drawing] = await Promise.all([canvasDemoPersistence.load(), loadInteriorWorkflow(projectId), loadProjectCadDrawing(projectId)]);
            if (!snapshot?.projects.some(({ id }) => id === projectId)) throw new Error("画布项目已不存在，请先下载当前图纸。");
            if (doc !== AcApDocManager.instance.curDocument) throw new Error("当前图纸已切换，请重新保存。");
            syncAdoptedFloorPlan(doc, drawing);
            const planDrawing = doc === savedDocument ? drawing : undefined;
            const previousVariant = activeProjectCadPlanVariant(planDrawing);
            const draft = crop ? undefined : drafts.get(doc);
            let registration = registrations.get(doc);
            if (draft) {
                const review = reviewRegistration(draft);
                if (draft.points.some(({ cad, image }) => cad || image)) {
                    if (!review.registration) throw new Error(review.issue ?? "请补齐配准点，或清除当前配准后再保存。");
                    if (workflow?.floorPlanId !== draft.floorPlanId) {
                        throw new Error("项目户型图已切换，请重新打开配准面板后取点。");
                    }
                }
                registration = review.registration;
            }
            if (registration && !snapshot.assets.some(({ assetId, kind, projectId: owner }) =>
                assetId === registration?.floorPlanId && kind === "IMAGE" && owner === projectId)) {
                if (draft) throw new Error("配准引用的户型图已移除，请重新选择。");
                registration = undefined;
            }
            if (registration) assertPlanAssetAvailable(planDrawing, registration.floorPlanId);
            if (doc !== AcApDocManager.instance.curDocument) throw new Error("当前图纸已切换，请重新保存。");
            const registeredLinks = registration ? roomLinksByDocument.get(doc)?.get(registration.floorPlanId) : undefined;
            const savedRooms = workflow?.cadPlanWorkspaces?.find(({ floorPlanId }) => floorPlanId === registration?.floorPlanId)?.rooms;
            const roomIds = new Set((registration?.floorPlanId === workflow?.floorPlanId ? workflow?.rooms : savedRooms)?.map(({ id }) => id));
            const compatibleScan = registration ? currentRoomScan(doc, registration) : undefined;
            const roomScan = compatibleScan && {
                ...compatibleScan,
                rooms: compatibleScan.rooms.filter(({ id, location, labelPoint }) =>
                    roomIds.has(id) || (!location && labelPoint) || (compatibleScan.id !== workflow?.appliedCadRoomScanId && !!location))
                    .map((room) => staleRoomData.has(doc) ? { ...room, data: undefined } : room),
            };
            roomScan?.rooms.forEach(({ id }) => roomIds.add(id));
            const previousCrop = previousVariant?.crop;
            const refreshedPreviousCrop = previousCrop && {
                ...previousCrop, sourceHandles: cadFloorPlanSourceHandles(doc.database, previousCrop.points, previousCrop.sourceLayers),
            };
            const included = refreshedPreviousCrop && new Set(refreshedPreviousCrop.sourceHandles);
            const validLinks = registeredLinks?.filter((link) => roomIds.has(link.roomId) && hasCadRoomLinkSources(doc, link)
                && (!included || cadRoomLinkSources(link).every(({ handle }) => included.has(handle.toUpperCase()))));
            const removedLinks = (registeredLinks?.length ?? 0) - (validLinks?.length ?? 0);
            const { name, dxf } = serializeDrawing();
            const roomLinks = registration && validLinks ? await projectCadRoomBoundaries(dxf, registration, validLinks) : undefined;
            if (doc !== AcApDocManager.instance.curDocument) throw new Error("当前图纸已切换，请重新保存。");
            let variants = activePlanState(planDrawing, { registration, roomLinks, roomScan });
            if (previousVariant && refreshedPreviousCrop) variants = variants.map((variant) => variant.id === previousVariant.id
                ? { ...variant, crop: refreshedPreviousCrop } : variant);
            let activeVariantId = previousVariant?.id;
            if (crop) {
                const originalState = !previousVariant && registration && roomLinks?.length ? { registration, roomLinks } : {};
                variants = [...variants, { id: crop.id, name: crop.planName ?? crop.name, crop, ...originalState }];
                activeVariantId = crop.id;
            }
            const productIds = cadFurnitureProductIds([...(crop ? [] : roomLinks ?? []), ...variants.flatMap(({ roomLinks: links }) => links ?? [])]);
            const furnitureProducts = (furnitureProductsByDocument.get(doc) ?? []).filter(({ catalogId }) => productIds.has(catalogId));
            if (furnitureProducts.length !== productIds.size) throw new Error("有已绑定的家具缺少商品图，请重新绑定后保存。");
            const originalDwg = originalDwgs.get(doc.database);
            const original = originals.get(doc) ?? (originalDwg ? { name: doc.fileName, content: originalDwg } : undefined);
            const activeVariant = variants.find(({ id }) => id === activeVariantId);
            const saved = await saveProjectCadDrawing(projectId, {
                name, dxf, original, furnitureProducts,
                ...(crop ? {} : { registration, roomLinks, roomScan }),
                floorPlanVariants: variants.length ? variants : undefined, activeFloorPlanVariantId: activeVariantId,
                floorPlanCrop: activeVariant?.crop,
                adoptedFromRevision: !crop && registration?.source === "cad-crop" ? activeVariant?.adoptedFromRevision : undefined,
            }, revision);
            revision = saved.revision;
            savedDocument = doc;
            storedProjectDrawing.value = saved;
            drafts.delete(doc);
            if (!crop && registration) registrations.set(doc, registration);
            else registrations.delete(doc);
            if (!crop && registration && roomLinks?.length) roomLinksByDocument.set(doc, new Map([[registration.floorPlanId, roomLinks]]));
            else roomLinksByDocument.delete(doc);
            if (!crop && registration && roomScan) roomScans.set(doc, { registration, scan: roomScan });
            else roomScans.delete(doc);
            furnitureProductsByDocument.set(doc, furnitureProducts);
            savedStatus.value = crop ? "已添加「" + (crop.planName ?? crop.name) + "」，可返回画布采用此版户型。"
                : "已保存「" + name + "」到项目" + (removedLinks ? "，已清理 " + removedLinks + " 个失效房间关联" : "");
        }

        async function activatePlanVariant(id: string) {
            if (!projectId || !projectDrawingReady.value || AcApDocManager.instance.curDocument !== savedDocument) return;
            const doc = AcApDocManager.instance.curDocument;
            const drawing = await loadProjectCadDrawing(projectId);
            syncAdoptedFloorPlan(doc, drawing);
            if (!drawing || drawing.revision !== revision || doc !== AcApDocManager.instance.curDocument) {
                throw new Error("CAD 方案已在另一个窗口更新，请重新打开图纸后切换。");
            }
            const active = activeProjectCadPlanVariant(drawing);
            const requested = projectCadPlanVariants(drawing).find((variant) => variant.id === id);
            if (!requested) throw new Error("找不到所选的 CAD 户型方案。");
            if (active?.id === requested.id) return;

            // Save live edits and associations before projecting a different variant into the active fields.
            await saveToProject();
            const latest = storedProjectDrawing.value;
            if (!latest || doc !== AcApDocManager.instance.curDocument) throw new Error("当前图纸已切换，请重试。");
            const variants = projectCadPlanVariants(latest).map((variant) => {
                if (variant.id !== id) return variant;
                const sourceHandles = cadFloorPlanSourceHandles(doc.database, variant.crop.points, variant.crop.sourceLayers);
                const included = new Set(sourceHandles);
                const roomLinks = variant.roomLinks?.filter((link) => cadRoomLinkSources(link).every(({ handle }) => included.has(handle.toUpperCase())));
                return { ...variant, crop: { ...variant.crop, sourceHandles }, roomLinks };
            });
            const selected = variants.find((variant) => variant.id === id);
            if (!selected) throw new Error("找不到所选的 CAD 户型方案。");
            const productIds = cadFurnitureProductIds(variants.flatMap(({ roomLinks }) => roomLinks ?? []));
            const saved = await saveProjectCadDrawing(projectId, {
                name: latest.name, dxf: latest.dxf, original: latest.original,
                registration: selected.registration, roomLinks: selected.roomLinks, roomScan: selected.roomScan,
                furnitureProducts: latest.furnitureProducts?.filter(({ catalogId }) => productIds.has(catalogId)),
                floorPlanCrop: selected.crop, floorPlanVariants: variants,
                activeFloorPlanVariantId: selected.id, adoptedFromRevision: selected.adoptedFromRevision,
            }, latest.revision);
            revision = saved.revision;
            savedDocument = doc;
            storedProjectDrawing.value = saved;
            drafts.delete(doc);
            showRegistration.value = false;
            showFurnitureLibrary.value = false;
            sheetIndex.value = undefined;
            roomLinkContext.value = undefined;
            if (selected.registration) {
                registrations.set(doc, selected.registration);
                roomLinksByDocument.set(doc, new Map([[selected.registration.floorPlanId, selected.roomLinks ?? []]]));
                if (selected.roomScan) roomScans.set(doc, { registration: selected.registration, scan: selected.roomScan });
                else roomScans.delete(doc);
                staleRoomData.delete(doc);
            } else {
                registrations.delete(doc);
                roomLinksByDocument.delete(doc);
                roomScans.delete(doc);
            }
            if (doc === AcApDocManager.instance.curDocument && doc.database.tilemode === 1) {
                const [{ cad: upperLeft }, { cad: upperRight }, { cad: lowerLeft }] = selected.crop.points;
                AcApDocManager.instance.curView.zoomTo(new AcGeBox2d().setFromPoints([upperLeft, upperRight, lowerLeft]));
            }
            savedStatus.value = "已选择「" + selected.name + "」，返回画布采用此版户型后读取图元。";
        }

        function openSheetIndex() {
            const manager = AcApDocManager.instance;
            const { database } = manager.curDocument;
            if (database.tilemode !== 1 || !isModelSpaceDatabase(database) || manager.commandManager.activeCommand) {
                status.value = "请切换到模型空间，并退出当前 CAD 命令。";
                return;
            }
            showRegistration.value = false;
            showFurnitureLibrary.value = false;
            roomLinkContext.value = undefined;
            sheetIndex.value = indexCadSheets(database);
        }

        function locateSheet(sheet: CadSheetEntry) {
            const manager = AcApDocManager.instance;
            if (manager.curDocument.database.tilemode !== 1 || manager.commandManager.activeCommand) {
                status.value = "请切换到模型空间，并退出当前 CAD 命令。";
                return;
            }
            manager.curView.zoomTo(new AcGeBox2d().setFromPoints([sheet.bounds.min, sheet.bounds.max]));
        }

        async function prepareFloorPlan(sheet?: CadSheetEntry) {
            const manager = AcApDocManager.instance;
            const doc = manager.curDocument;
            if (sheet) locateSheet(sheet);
            showRegistration.value = false;
            showFurnitureLibrary.value = false;
            sheetIndex.value = undefined;
            roomLinkContext.value = undefined;
            const points = await pickModelPoints(["点取项目户型范围的第一个角点", "点取对角点，框住一版平面方案"]);
            if (!points) return;
            const variants = projectCadPlanVariants(doc === savedDocument ? storedProjectDrawing.value : undefined);
            const suggestedName = (sheet?.title ?? "平面布置") + " " + (variants.length + 1);
            const planName = window.prompt("为这版户型布置命名", suggestedName);
            if (planName === null) return;
            await run(async () => {
                const { canvas } = manager.curView;
                const crop = await cropCadFloorPlan(doc.database, doc.fileName || doc.docTitle || "图纸", points[0], points[1], canvas);
                if (manager.curDocument !== doc) throw new Error("当前图纸已切换，请重新圈选户型。");
                crop.planName = planName.trim().slice(0, 60) || suggestedName;
                await saveToProject(crop);
            });
        }

        async function editPlanDivider(removeIndex?: number) {
            const doc = AcApDocManager.instance.curDocument;
            const active = activeProjectCadPlanVariant(storedProjectDrawing.value);
            if (!projectId || doc !== savedDocument || !active) return;
            let divider: CadDivider | undefined;
            if (removeIndex === undefined) {
                const points = await pickModelPoints(["点取开放分界的一端", "点取开放分界的另一端"]);
                if (!points) return;
                const [start, end] = points;
                if (start.x === end.x && start.y === end.y) {
                    status.value = "开放分界需要两个不同的点。";
                    return;
                }
                const [{ cad: upperLeft }, { cad: upperRight }, { cad: lowerLeft }] = active.crop.points;
                if (![start, end].every(({ x, y }) => x >= upperLeft.x && x <= upperRight.x && y >= lowerLeft.y && y <= upperLeft.y)) {
                    status.value = "请在当前版次的圈选范围内点取分界。";
                    return;
                }
                divider = { start, end };
            }
            await run(async () => {
                const drawing = await loadProjectCadDrawing(projectId);
                if (!drawing || drawing.revision !== revision || doc !== AcApDocManager.instance.curDocument
                    || activeProjectCadPlanVariant(drawing)?.id !== active.id) {
                    throw new Error("当前户型版次已更新，请重新取点。");
                }
                const dividers = active.crop.dividers ?? [];
                const crop = { ...active.crop, dividers: divider ? [...dividers, divider] : dividers.filter((_, index) => index !== removeIndex) };
                const roomScan = drawing.roomScan && { ...drawing.roomScan, rooms: drawing.roomScan.rooms.map((room) => ({ ...room, data: undefined })) };
                const variants = projectCadPlanVariants(drawing).map((variant) => variant.id === active.id ? { ...variant, crop, roomScan } : variant);
                const saved = await saveProjectCadDrawing(projectId, {
                    ...drawing, floorPlanCrop: crop, roomScan, floorPlanVariants: variants, activeFloorPlanVariantId: active.id,
                }, drawing.revision);
                revision = saved.revision;
                storedProjectDrawing.value = saved;
                if (roomScans.has(doc)) staleRoomData.add(doc);
                savedStatus.value = divider ? "已保存开放分界。可重新读取本版房间。" : "已移除开放分界。";
            });
        }

        async function pickRoomRange(room: CadScannedRoom) {
            const context = roomLinkContext.value;
            const doc = AcApDocManager.instance.curDocument;
            if (!context || roomLinksByDocument.get(doc)?.get(context.registration.floorPlanId)
                ?.some((link) => link.roomId === room.id && link.role === "boundary")) return;
            const corners = await pickModelPoints([`点取「${room.name}」范围的一角`, "点取房间范围的对角"]);
            if (!corners || context !== roomLinkContext.value || doc !== AcApDocManager.instance.curDocument) return;
            const [a, b] = corners;
            const { toImage, toCad } = cadFloorPlanTransform(context.registration);
            const boundary = roomRectangle(a, b);
            const points = normalizeRoomPolygon(boundary.map(toImage));
            if (!points) {
                status.value = "请在本版户型范围内圈选有效的房间。";
                return;
            }
            if (room.labelPoint && !pointInPlanPolygon(toCad(room.labelPoint), boundary)) {
                status.value = "请将该房间的图纸名称圈在范围内。";
                return;
            }
            const previous = currentRoomScan(doc, context.registration);
            const location: RoomLocation = { origin: "manual", floorPlanId: context.registration.floorPlanId, points };
            const rooms = (previous?.rooms ?? []).filter(({ id }) => id !== room.id);
            const draft = { ...previous, id: nanoid(), rooms: [...rooms, {
                id: room.id, name: room.name, type: room.type, location, labelPoint: room.labelPoint,
            }] };
            roomScans.set(doc, { registration: context.registration, scan: draft });
            roomLinkContext.value = { ...context, rooms: roomsFromCadScan(context.rooms, location.floorPlanId, draft) };
            await scanAllRooms(false);
        }

        async function newDrawing() {
            const writer = new DxfWriter();
            writer.setUnits(Units.Millimeters);
            await openCadDocument("未命名.dxf", await new Blob([writer.stringify()]).arrayBuffer());
        }

        async function downloadDwg() {
            const { name, dxf } = serializeDrawing();
            const response = await canvasFetch("/api/cad/convert?to=dwg", {
                method: "POST", headers: { "Content-Type": "application/dxf" },
                body: dxf,
            });
            if (!response.ok) throw new Error(await response.text() || "DWG 转换失败。");
            downloadPlanFile(await response.blob(), name.replace(/\.dxf$/i, ".dwg"));
        }

        return () => {
            const doc = activeDocument.value;
            const image = reference.value;
            const registration = showRegistration.value && doc && image ? draftFor(doc, image) : undefined;
            const review = registration ? reviewRegistration(registration) : undefined;
            const roomContext = roomLinkContext.value;
            const roomScan = doc && roomContext ? currentRoomScan(doc, roomContext.registration) : undefined;
            const storedRoomLinks = doc && roomLinksByDocument.get(doc);
            const planVariants = doc === savedDocument ? projectCadPlanVariants(storedProjectDrawing.value) : [];
            const activePlanVariant = doc === savedDocument ? activeProjectCadPlanVariant(storedProjectDrawing.value) : undefined;
            const locked = busy.value || picking.value || importingDwg.value;
            return h("main", { class: "cad-workspace", style: {
                "--cad-panel": theme.node.panel, "--cad-border": theme.toolbar.border, "--cad-text": theme.node.text,
                "--cad-control": theme.canvas.selectionStroke, "--cad-marker-text": theme.node.panel,
                "--cad-check": themeName === "dark" ? "#fbbf24" : "#92400e",
            } }, [
                h("header", { class: "cad-workspace-bar" }, [
                    embedded ? h("button", { type: "button", onClick: () => {
                        window.parent.postMessage({ type: "canvas-demo:leave-cad", projectId }, window.location.origin);
                    } }, "返回项目画布") : h("a", { href: canvasUrl }, "返回项目画布"),
                    h("h1", { title: projectName.value || "CAD 平面编辑" }, projectName.value || "CAD 平面编辑"),
                    planVariants.length ? h("select", {
                        "aria-label": "当前户型布置版本", title: "保存当前图纸并切换户型版次",
                        value: activePlanVariant?.id ?? "", disabled: locked,
                        onChange: (event: Event) => {
                            const select = event.currentTarget as HTMLSelectElement;
                            const id = select.value;
                            select.value = activePlanVariant?.id ?? "";
                            void run(() => activatePlanVariant(id));
                        },
                    }, planVariants.map((variant) => h("option", { key: variant.id, value: variant.id }, variant.name))) : null,
                    projectId ? h("button", { disabled: !projectDrawingReady.value || locked,
                        "aria-expanded": !!roomContext && !showFurnitureLibrary.value,
                        onClick: () => roomContext && !showFurnitureLibrary.value ? roomLinkContext.value = undefined : void run(openRoomLinks) }, "房间") : null,
                    projectId ? h("button", { disabled: !projectDrawingReady.value || locked,
                        title: doc ? `保存当前图纸「${doc.fileName || doc.docTitle}」` : "保存当前图纸到项目",
                        onClick: () => void run(saveToProject) }, "保存到项目") : null,
                    h("details", { class: "cad-workspace-menu", onFocusout: (event: FocusEvent) => {
                        const menu = event.currentTarget as HTMLDetailsElement;
                        if (!(event.relatedTarget instanceof Node) || !menu.contains(event.relatedTarget)) menu.open = false;
                    }, onKeydown: (event: KeyboardEvent) => {
                        if (event.key !== "Escape") return;
                        const menu = event.currentTarget as HTMLDetailsElement;
                        menu.open = false;
                        menu.querySelector("summary")?.focus();
                    } }, [
                        h("summary", "图纸工具"),
                        h("div", { onClick: (event: MouseEvent) => {
                            if (event.target instanceof HTMLElement && event.target.closest("button:enabled")) {
                                const menu = (event.currentTarget as HTMLElement).closest("details");
                                if (menu) menu.open = false;
                            }
                        } }, [
                            projectId ? h("button", { disabled: !projectDrawingReady.value || locked, onClick: openSheetIndex }, "图纸目录") : null,
                            projectId ? h("button", { disabled: !projectDrawingReady.value || locked, onClick: () => void prepareFloorPlan() }, "新增户型版次") : null,
                            projectId ? h("button", { disabled: !projectDrawingReady.value || locked, onClick: () => void run(openRegistration) }, "配准户型图") : null,
                            h("button", { disabled: !ready.value || locked,
                                onClick: () => showFurnitureLibrary.value ? closeFurnitureLibrary() : void run(openFurnitureLibrary) }, "家具图块库"),
                            h("button", { disabled: !ready.value || locked, onClick: () => fileInput.value?.click() }, "打开 DXF / DWG"),
                            h("button", { disabled: !ready.value || locked, onClick: () => void run(newDrawing) }, "新建毫米图纸"),
                            h("button", { disabled: !ready.value || locked, onClick: () => void run(downloadDwg) }, "下载 DWG"),
                        ]),
                    ]),
                    picking.value ? h("button", { onClick: () => cancelPick?.() }, "取消取点") : null,
                    h("input", {
                        ref: fileInput, type: "file", accept: ".dxf,.dwg", hidden: true,
                        onChange(event: Event) {
                            const input = event.currentTarget as HTMLInputElement;
                            const file = input.files?.[0];
                            input.value = "";
                            if (file) void run(() => openDrawing(file));
                        },
                    }),
                ]),
                importingDwg.value || (!roomContext && (busy.value || savedStatus.value)) ? h("p", { class: "cad-workspace-notice", role: "status" },
                    importingDwg.value ? "正在导入 DWG…" : busy.value ? "正在处理图纸…" : savedStatus.value) : null,
                status.value ? h("p", { class: "cad-workspace-status", role: "alert" }, status.value) : null,
                h("div", { class: "cad-workspace-body" }, [
                    h("section", { class: "cad-workspace-editor", "aria-label": "CAD 编辑器", inert: busy.value }, [
                        h(MlCadViewer, {
                            locale: "zh", background, theme: themeName, mode: AcEdOpenMode.Write,
                            onCreate: () => void initialize(),
                        }),
                    ]),
                    doc && image && registration ? h(CadFloorPlanPanel, {
                        key: image.url, image, points: registration.points, issue: review?.issue, check: review?.check,
                        picking: picking.value, busy: busy.value, saved: !drafts.has(doc),
                        onPickCad: (index: number) => void pickCadPoint(index),
                        onPickImage: (index: number, point: RoomPoint) => setControlPoint(doc, index, { image: point }),
                        onCancelPick: () => cancelPick?.(),
                        onClear: () => drafts.set(doc, { ...registration, points: emptyPoints }),
                        onClose: () => { showRegistration.value = false; cancelPick?.(); },
                    }) : null,
                    doc && showFurnitureLibrary.value ? h(CadFurnitureLibrary, {
                        rooms: roomContext?.rooms, initialRoomId: furnitureLibraryRoomId.value, roomAvailability: furnitureLibraryIssue.value,
                        busy: locked, picking: picking.value,
                        onPlace: (profile: FurnitureProfile, rotation: number, roomId: string) => void placeFurniture(profile, rotation, roomId),
                        onViewRoom: (roomId: string) => void run(() => openRoomLinks(roomId)),
                        onClose: closeFurnitureLibrary,
                    }) : null,
                    sheetIndex.value ? h("aside", { class: "cad-registration cad-room-links", "aria-label": "图纸目录" }, [
                        h("div", { class: "cad-registration-bar" }, [
                            h("strong", "图纸目录"),
                            h("button", { onClick: () => { sheetIndex.value = undefined; } }, "关闭"),
                        ]),
                        sheetIndex.value.length ? h("ul", { class: "cad-registration-points cad-room-link-list" }, sheetIndex.value.map((sheet) => h("li", { key: sheet.id }, [
                            h("span", { title: "模型空间 " + Math.round(sheet.point.x) + ", " + Math.round(sheet.point.y) },
                                sheet.title + " · " + Math.round(sheet.point.x) + ", " + Math.round(sheet.point.y)),
                            h("button", { disabled: locked, onClick: () => locateSheet(sheet) }, "定位"),
                            sheet.source === "layout" ? h("button", { disabled: locked, onClick: () => void prepareFloorPlan(sheet) }, "圈选此图") : null,
                        ]))) : h("p", "当前图纸里未找到可识别的图名。可在模型空间两点圈选。"),
                    ]) : null,
                    doc && roomContext && !showFurnitureLibrary.value ? h(CadRoomLinksPanel, {
                        ...roomContext, doc, busy: locked, pickFurnitureFront, bindProduct: bindFurnitureProduct,
                        recognizing: !!roomScanController.value, scan: roomScan, progress: roomScanProgress.value,
                        furnitureReview: roomScan ? roomScans.get(doc)?.furnitureReview : undefined,
                        workspaceStatus: savedStatus.value,
                        measurementsStale: staleRoomData.has(doc),
                        dividers: activePlanVariant?.crop.dividers, hasPlanVariant: Boolean(activePlanVariant),
                        catalog: furnitureCatalog, products: furnitureProductsByDocument.get(doc) ?? [],
                        links: storedRoomLinks?.get(roomContext.registration.floorPlanId) ?? [],
                        onOpenFurnitureLibrary: (roomId: string) => void run(() => openFurnitureLibrary(roomId)),
                        onScanRooms: (useVision: boolean, furnitureRoomId?: string) => void scanAllRooms(useVision, furnitureRoomId),
                        onPickRoomRange: (room: CadScannedRoom) => void pickRoomRange(room),
                        onAddDivider: () => void editPlanDivider(),
                        onRemoveDivider: (index: number) => void editPlanDivider(index),
                        onCancelRecognition: () => roomScanController.value?.abort(),
                        onChange: (links: CadRoomLink[], refreshMeasurements?: boolean, refreshRoomId?: string) => {
                            const { floorPlanId } = roomContext.registration;
                            const measureLinks = (items: CadRoomLink[] = []) => JSON.stringify(items.map((link) => {
                                if (link.role !== "furniture") return link;
                                const { catalogId: _catalogId, ...shape } = link;
                                return shape;
                            }));
                            if (measureLinks(links) !== measureLinks(storedRoomLinks?.get(floorPlanId))) staleRoomData.add(doc);
                            roomLinksByDocument.set(doc, new Map(storedRoomLinks).set(floorPlanId, links));
                            if (refreshMeasurements) void scanAllRooms(false, refreshRoomId);
                        },
                        onClose: () => { roomLinkContext.value = undefined; },
                    }) : null,
                ]),
            ]);
        };
    },
});

app.use(ElementPlus);
app.use(i18n);
app.mount("#cad-root");
