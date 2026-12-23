import { hosted, canvasHeaders } from "./hosted";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { flushSync } from "react-dom";
import { App } from "antd";
import { nanoid } from "nanoid";
import { useStore } from "zustand";

import { CanvasApiError, CanvasEditor, CanvasHostContext, CanvasWorkbenchChrome, createCanvasHttpImageGeneration, createCanvasRequestGuard, defaultCanvasGenerationPreferences, type CanvasAgentBridgeContext, type CanvasAudioImporter, type CanvasEditorAssetCommand, type CanvasFurnitureCatalog, type CanvasHost, type CanvasImageImporter, type CanvasProjectAsset, type CanvasSelection, type CanvasVersion, type CanvasVideoImporter } from "@infinite-canvas/core";
import { CANVAS_ASSET_DRAG_MIME, serializeCanvasAssetDragData } from "@infinite-canvas/core/asset-library";
import { createCanvasHttpMaskRefinement } from "@infinite-canvas/core/http-mask-refinement";
import { canvasThemes } from "@infinite-canvas/core/canvas-theme";
import { createMockCanvasAdapter } from "@infinite-canvas/core/mock";
import { createMockCanvasWorkflow } from "@infinite-canvas/core/mock-workflow";
import { useThemeStore } from "@infinite-canvas/core/theme-store";
import { useCanvasDemoTaskRecords } from "./use-canvas-demo-task-records";
import { canvasDemoPersistence } from "./mock-persistence";
import InteriorWorkflow from "./interior-workflow";
import { deleteInteriorWorkflow, loadInteriorWorkflow, saveInteriorWorkflow, type InteriorWorkflowState } from "./interior-workflow-persistence";
import { interiorAssetUsage } from "./interior-asset-references";
import { deleteProjectAssetTags, loadProjectAssetTags, saveProjectAssetTags, type ProjectAssetTags } from "./project-asset-tags";
import { createInteriorProjectBackup, readInteriorProjectBackup } from "./project-backup";
import { deleteProjectCadDrawing, loadProjectCadDrawing, restoreProjectCadDrawing } from "./project-cad-drawing";
import { createLocalFurnitureCatalog } from "./furniture-catalog";
import { resolveInteriorSelection } from "./interior-selection";
import { roomBirdseyeCrop } from "./interior-candidates";
import { analyzeInteriorRoomLayout, hasCurrentRoomLayout, roomFurniturePlanText } from "./interior-room-layout";
import { createRoomLayoutAnalysisReference, createRoomLocationReference, isRoomLocationValid, roomLocationBounds } from "./room-location";
import { roomWithCadBoundary, cadRoomBoundaries } from "./cad-room-boundary";
import type { CanvasNodeData } from "@infinite-canvas/core/canvas/types/canvas";

const EMPTY_SEARCH_PARAMS = new URLSearchParams();
const ignoreNavigation = () => undefined;
const imageGatewayUrl = hosted ? "/api/canvas-workbench" : import.meta.env.VITE_IMAGE_GATEWAY_URL as string | undefined;
const configuredImageModel = import.meta.env.VITE_IMAGE_MODEL as string | undefined;
const maskRefinementBase = !hosted && import.meta.env.VITE_MASK_REFINEMENT_URL?.trim();
const maskRefinement = maskRefinementBase ? createCanvasHttpMaskRefinement({
    url: `${maskRefinementBase.replace(/\/$/, "")}/api/ai/refine-mask`,
}) : undefined;

function createSampleInteriorImage() {
    const canvas = document.createElement("canvas");
    canvas.width = 960;
    canvas.height = 640;
    const context = canvas.getContext("2d");
    if (!context) return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const wall = context.createLinearGradient(0, 0, 0, 430);
    wall.addColorStop(0, "#eee9df");
    wall.addColorStop(1, "#d8d0c3");
    context.fillStyle = wall;
    context.fillRect(0, 0, 960, 430);
    context.fillStyle = "#b39e87";
    context.fillRect(0, 430, 960, 210);
    context.fillStyle = "rgba(79, 62, 45, .14)";
    context.fillRect(0, 426, 960, 8);
    context.fillStyle = "#9fb7b5";
    context.fillRect(600, 58, 272, 228);
    context.fillStyle = "#f8f5ee";
    context.fillRect(612, 70, 116, 204);
    context.fillRect(744, 70, 116, 204);
    context.fillStyle = "#c8d7d1";
    context.fillRect(728, 58, 16, 228);
    context.fillStyle = "#b9c8bf";
    context.fillRect(596, 286, 280, 14);
    context.fillStyle = "#607b6b";
    context.fillRect(110, 334, 470, 140);
    context.fillStyle = "#4d6558";
    context.fillRect(138, 294, 188, 72);
    context.fillRect(354, 294, 188, 72);
    context.fillStyle = "#75634f";
    context.fillRect(130, 464, 430, 20);
    context.fillStyle = "#d2b997";
    context.fillRect(220, 486, 430, 108);
    context.fillStyle = "#8a674d";
    context.fillRect(367, 476, 176, 30);
    context.fillRect(398, 505, 16, 82);
    context.fillRect(508, 505, 16, 82);
    context.fillStyle = "rgba(73, 52, 37, .16)";
    context.beginPath();
    context.ellipse(438, 594, 190, 18, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#3f6652";
    context.beginPath();
    context.arc(792, 392, 58, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#315642";
    context.beginPath();
    context.arc(750, 360, 34, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#7b5e48";
    context.fillRect(779, 408, 26, 98);
    context.fillStyle = "#c98162";
    context.fillRect(76, 122, 148, 104);
    context.fillStyle = "#ead6bd";
    context.fillRect(86, 132, 128, 84);
    context.strokeStyle = "rgba(82, 64, 47, .18)";
    context.lineWidth = 3;
    context.strokeRect(86, 132, 128, 84);
    context.fillStyle = "rgba(255, 248, 232, .34)";
    context.fillRect(0, 0, 960, 430);
    return canvas.toDataURL("image/png");
}

function errorMessage(error: unknown, fallback: string) {
    if (error instanceof CanvasApiError) return error.message;
    return error instanceof Error ? error.message : fallback;
}

export default function CanvasDemoPage() {
    const { message, modal } = App.useApp();
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const adapter = useMemo(() => createMockCanvasAdapter({ projectName: "客厅自然木色方案", sampleAsset: { name: "客厅空间示意图.png", mimeType: "image/png", url: createSampleInteriorImage(), width: 960, height: 640 }, persistence: canvasDemoPersistence, beforeDeleteAsset: async (targetProjectId, assetId) => {
        const usage = interiorAssetUsage(await loadInteriorWorkflow(targetProjectId), assetId);
        if (usage) throw new CanvasApiError("ASSET_IN_USE", `素材仍被${usage}引用，不能删除。`);
    } }), []);
    const workflow = useMemo(() => createMockCanvasWorkflow(adapter), [adapter]);
    const furnitureCatalog = useMemo<CanvasFurnitureCatalog>(() => createLocalFurnitureCatalog(), []);
    const projects = useStore(adapter.projects, (state) => state.projects);
    const [projectId, setProjectId] = useState("");
    useEffect(() => {
        if (hosted && projectId) parent.postMessage({ type: 'ysj:canvas-project', projectId }, location.origin);
    }, [projectId]);
    const activeProject = projects.find((project) => project.id === projectId);
    const [cadProjects, setCadProjects] = useState<string[]>([]);
    const [visibleCadProject, setVisibleCadProject] = useState<string>();
    const cadFrameRef = useRef<HTMLIFrameElement>(null);
    const cadTriggerRef = useRef<HTMLElement | null>(null);
    const cadVisible = Boolean(visibleCadProject && visibleCadProject === projectId);

    useLayoutEffect(() => {
        if (cadVisible) cadFrameRef.current?.focus();
    }, [cadVisible]);

    useEffect(() => {
        if (!cadVisible) return;
        const returnToCanvas = (event: MessageEvent) => {
            if (event.origin !== window.location.origin || event.source !== cadFrameRef.current?.contentWindow
                || event.data?.type !== "canvas-demo:leave-cad" || event.data.projectId !== projectId) return;
            setVisibleCadProject(undefined);
            requestAnimationFrame(() => cadTriggerRef.current?.focus());
        };
        window.addEventListener("message", returnToCanvas);
        return () => window.removeEventListener("message", returnToCanvas);
    }, [cadVisible, projectId]);

    const openCad = (trigger: HTMLElement) => {
        if (!projectId) return;
        cadTriggerRef.current = trigger;
        setCadProjects((current) => current.includes(projectId) ? current : [...current, projectId]);
        setVisibleCadProject(projectId);
    };
    const [assets, setAssets] = useState<CanvasProjectAsset[]>([]);
    const [versions, setVersions] = useState<CanvasVersion[]>([]);
    const [selectedAssetId, setSelectedAssetId] = useState("");
    const [taskType, setTaskType] = useState<"GENERATE" | "EDIT">("GENERATE");
    const [prompt, setPrompt] = useState("将客厅调整为自然木色与低饱和绿色");
    const [assetCommand, setAssetCommand] = useState<CanvasEditorAssetCommand>();
    const [canvasSelection, setCanvasSelection] = useState<CanvasSelection>({ projectId: "", nodeIds: [], imageAssetIds: [], source: "canvas" });
    const [inspectorContainer, setInspectorContainer] = useState<HTMLDivElement | null>(null);
    const [busy, setBusy] = useState(false);
    const [loadingProject, setLoadingProject] = useState(true);
    const [adapterReady, setAdapterReady] = useState(false);
    const [imageGatewayReady, setImageGatewayReady] = useState(false);
    const [imageGatewayStatus, setImageGatewayStatus] = useState("尚未检查");
    const [imageGatewayCapabilities, setImageGatewayCapabilities] = useState<string[]>([]);
    const checkImageGateway = useCallback(async (signal?: AbortSignal) => {
        if (!imageGatewayUrl) { setImageGatewayReady(false); setImageGatewayCapabilities([]); setImageGatewayStatus("未配置本机生图网关地址"); return false; }
        setImageGatewayReady(false);
        setImageGatewayCapabilities([]);
        setImageGatewayStatus("正在检查生图网关…");
        try {
            const response = await fetch(`${imageGatewayUrl.replace(/\/$/, "")}/health`, { signal, headers: canvasHeaders() });
            const status = await response.json() as { ready?: boolean; model?: string; capabilities?: string[] };
            const ready = response.ok && status.ready === true;
            setImageGatewayReady(ready);
            const capabilities = Array.isArray(status.capabilities) ? status.capabilities.filter((value): value is string => typeof value === "string") : [];
            setImageGatewayCapabilities(capabilities);
            setImageGatewayStatus(hosted && ready ? "云速佳生图服务已配置" : ready ? `生图网关可访问，已配置 ${status.model || "图片模型"}${capabilities.includes("image-complexity") ? "" : "；网关版本较旧，复杂度参数不可用"}`
                : "已连接网关，但服务端模型配置不完整");
            return ready;
        } catch {
            if (!signal?.aborted) { setImageGatewayReady(false); setImageGatewayCapabilities([]); setImageGatewayStatus("连接失败：请启动 image-gateway 服务后重新检查"); }
            return false;
        }
    }, []);
    const [assetFilter, setAssetFilter] = useState<"ALL" | "IMAGE" | "VIDEO" | "AUDIO">("ALL");
    const [assetTagFilter, setAssetTagFilter] = useState("ALL");
    const [assetTags, setAssetTags] = useState<ProjectAssetTags>({});
    const [spaceType, setSpaceType] = useState("客厅");
    const [styleDirection, setStyleDirection] = useState("自然木色");
    const agentContextRef = useRef<CanvasAgentBridgeContext | null>(null);
    const agentBridge = useMemo(() => ({ setCanvasContext: (context: CanvasAgentBridgeContext | null) => { agentContextRef.current = context; } }), []);
    const getAgentContext = useCallback(() => agentContextRef.current, []);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const activeProjectRef = useRef(projectId);
    const requestGuardRef = useRef(createCanvasRequestGuard());
    const loadControllerRef = useRef<AbortController | null>(null);
    const uploadControllerRef = useRef<AbortController | null>(null);
    const onSelectionChange = useCallback((selection: CanvasSelection) => {
        if (selection.projectId !== activeProjectRef.current) return;
        setCanvasSelection((previous) => previous.projectId === selection.projectId && previous.source === selection.source && previous.nodeIds.join() === selection.nodeIds.join() && previous.imageAssetIds.join() === selection.imageAssetIds.join() ? previous : selection);
        setSelectedAssetId(selection.nodeIds.length === 1 && selection.imageAssetIds.length === 1 ? selection.imageAssetIds[0] : "");
    }, []);
    const { task, taskRecords, selectedTaskId, onTaskRecordChange, restoreTaskRecords, submitTask, queryTask, selectTask, cancelTaskRequests } = useCanvasDemoTaskRecords({ activeProjectRef, message, projectId, workflow, selectedAssetId, versions, taskType, prompt, setAssets, setVersions, setAssetCommand, setBusy });
    useEffect(() => {
        void adapter.ready.then(() => {
            const requested = new URLSearchParams(window.location.search).get("projectId");
            setProjectId(requested && adapter.projects.getState().projects.some(({ id }) => id === requested) ? requested : adapter.initialProjectId);
            setAdapterReady(true);
        }).catch((error: unknown) => message.error(errorMessage(error, "本地项目读取失败")));
    }, [adapter, message]);
    useEffect(() => {
        const controller = new AbortController();
        void checkImageGateway(controller.signal);
        return () => controller.abort();
    }, [checkImageGateway]);
    useLayoutEffect(() => {
        activeProjectRef.current = projectId;
    }, [projectId]);

    const importImage = useCallback<CanvasImageImporter>(async (targetProjectId, file, signal) => {
        const asset = await workflow.importImage(targetProjectId, file, signal);
        if (activeProjectRef.current === targetProjectId) {
            setAssets((current) => current.some((item) => item.assetId === asset.assetId) ? current : [...current, asset]);
            setSelectedAssetId(asset.assetId);
        }
        return asset;
    }, [workflow]);

    const getMaskLayoutContext = useCallback<NonNullable<CanvasHost["getMaskLayoutContext"]>>(async (node: CanvasNodeData, signal) => {
        const assetId = node.metadata?.assetId;
        if (!assetId) return;
        const [state, drawing] = await Promise.all([loadInteriorWorkflow(projectId), loadProjectCadDrawing(projectId)]);
        signal.throwIfAborted();
        if (!state?.floorPlanId || activeProjectRef.current !== projectId) return;
        const project = adapter.projects.getState().openProject(projectId);
        const selection = resolveInteriorSelection(assetId, state, project?.nodes || [], project?.connections || []);
        if (selection.kind !== "design" || selection.owners.length !== 1) return;
        const { target, candidate } = selection.owners[0];
        if (!candidate.sourceAssetIds.includes(state.floorPlanId)) return;
        const boundaries = cadRoomBoundaries(drawing, state.floorPlanId);
        const rooms = state.rooms.map((room) => roomWithCadBoundary(room, boundaries.get(room.id)))
            .filter((room) => isRoomLocationValid(room.location, state.floorPlanId) && (target.kind !== "room" || room.id === target.roomId));
        if (!rooms.length) return;
        const plan = await adapter.api.getAsset(projectId, state.floorPlanId);
        signal.throwIfAborted();
        if (plan.kind !== "IMAGE") return;
        const directOverview = target.kind !== "room" && !selection.derived;
        const currentTopView = directOverview && candidate.prompt.includes("正交投影") && candidate.prompt.includes("垂直地面");
        const imageWidth = node.metadata?.naturalWidth || node.width;
        const imageHeight = node.metadata?.naturalHeight || node.height;
        const fit = 0.92 * Math.min(imageWidth / plan.width, imageHeight / plan.height);
        const frameWidth = plan.width * fit / imageWidth, frameHeight = plan.height * fit / imageHeight;
        const mapPlanPoint = ({ x, y }: { x: number; y: number }) => ({
            x: (1 - frameWidth) / 2 + x * frameWidth, y: (1 - frameHeight) / 2 + y * frameHeight,
        });
        const layouts = rooms.map((room) => {
            const current = hasCurrentRoomLayout(room, state.floorPlanId)
                && (room.layoutAnalysis?.cadRevision === undefined || room.layoutAnalysis.cadRevision === drawing?.revision);
            const furniture = current || room.furniturePlanSource === "manual" ? roomFurniturePlanText(room.furniturePlan) : "";
            const bounds = directOverview ? roomBirdseyeCrop(room, candidate.assetId) : undefined;
            const outline = currentTopView && !bounds ? room.location!.points.map(mapPlanPoint) : undefined;
            const region = outline && roomLocationBounds({ points: outline });
            return { id: room.id, name: room.name, outline, approximate: Boolean(outline), furniture,
                bounds: bounds ?? (region && { x: region.left, y: region.top, width: region.right - region.left, height: region.bottom - region.top }),
                prompt: current ? room.layoutAnalysis?.space || "" : "" };
        });
        return {
            defaultRoomId: target.kind === "room" ? target.roomId : undefined,
            floorPlanAssetId: state.floorPlanId,
            rooms: layouts,
            async readReference(roomId, readSignal) {
                const room = rooms.find((item) => item.id === roomId);
                if (!room?.location) return;
                const dataUrl = await createRoomLocationReference(plan.url, room.location, readSignal, undefined, [],
                    { cropToRoom: true, preservePlanDetails: true, uploadMaxSide: 1600 });
                return { id: nanoid(), name: `${room.name} · 标注户型局部.jpg`, type: "image/jpeg", dataUrl };
            },
            async prepareLayout(roomId, reference, readSignal, editPrompt) {
                const room = rooms.find((item) => item.id === roomId);
                const layout = layouts.find((item) => item.id === roomId);
                if (!room?.location || !layout) throw new Error("当前房间已不可用。");
                let { furniture, prompt: space } = layout;
                const listedFurniture = editPrompt.match(/(?:主要家具|家具清单)(?:包括|有|是|为|[:：])\s*([^。\n]{1,200})/)?.[1];
                const shouldRead = room.furniturePlanSource !== "manual" && (!furniture || listedFurniture?.split(/[、，,]/).some((term) => !furniture.includes(term.trim())));
                if (shouldRead) {
                    try {
                        const analysisSignal = AbortSignal.any([readSignal, AbortSignal.timeout(45_000)]);
                        const input = await createRoomLayoutAnalysisReference(plan.url, room.location, analysisSignal);
                        const result = await analyzeInteriorRoomLayout({ roomName: room.name, roomType: room.type,
                            imageDataUrl: input.imageDataUrl, imageAspect: input.imageAspect, edgeSamples: input.edgeSamples,
                            points: room.location.points.map(input.toReferencePoint), imageScope: "room-crop", furnitureFocus: listedFurniture ?? "" }, analysisSignal);
                        furniture = roomFurniturePlanText(result.furniturePlan) || furniture;
                        space ||= result.space;
                    } catch {
                        readSignal.throwIfAborted();
                    }
                }
                const blob = await (await fetch(reference.dataUrl, { signal: readSignal })).blob();
                readSignal.throwIfAborted();
                if (activeProjectRef.current !== projectId) throw new Error("项目已切换，请重新打开遮罩编辑。");
                const asset = await workflow.importImage(projectId, new File([blob], reference.name, { type: reference.type }), readSignal);
                readSignal.throwIfAborted();
                if (activeProjectRef.current !== projectId) throw new Error("项目已切换，请重新打开遮罩编辑。");
                setAssets((current) => current.some((item) => item.assetId === asset.assetId) ? current : [...current, asset]);
                return { reference: { ...reference, id: asset.assetId, assetId: asset.assetId, type: asset.mimeType },
                    prompt: [space && `空间结构：${space}`, furniture && `家具位置（按局部户型图上、下、左、右叙述）：\n${furniture}`].filter(Boolean).join("\n") };
            },
        };
    }, [adapter, projectId, workflow]);

    const importVideo = useCallback<CanvasVideoImporter>(async (targetProjectId, file, signal) => {
        const asset = await workflow.importVideo(targetProjectId, file, signal);
        if (activeProjectRef.current === targetProjectId) setAssets((current) => current.some((item) => item.assetId === asset.assetId) ? current : [...current, asset]);
        return asset;
    }, [workflow]);

    const importAudio = useCallback<CanvasAudioImporter>(async (targetProjectId, file, signal) => {
        const asset = await workflow.importAudio(targetProjectId, file, signal);
        if (activeProjectRef.current === targetProjectId) setAssets((current) => current.some((item) => item.assetId === asset.assetId) ? current : [...current, asset]);
        return asset;
    }, [workflow]);

    useEffect(() => {
        return () => {
            loadControllerRef.current?.abort();
            uploadControllerRef.current?.abort();
            requestGuardRef.current.invalidate();
        };
    }, []);

    useEffect(() => {
        if (!adapterReady) return;
        loadControllerRef.current?.abort();
        const controller = new AbortController();
        loadControllerRef.current = controller;
        const request = requestGuardRef.current.begin(projectId);
        let active = true;
        setLoadingProject(true);
        setAssets([]);
        setAssetTags({});
        setAssetTagFilter("ALL");
        setVersions([]);
        setSelectedAssetId("");
        void workflow.loadProject(projectId, controller.signal)
            .then(({ assets: items, versions: projectVersions, tasks: projectTasks }) => {
                if (!active || !requestGuardRef.current.isCurrent(request, activeProjectRef.current)) return;
                setAssets(items);
                void loadProjectAssetTags(projectId).then((tags) => { if (active) setAssetTags(tags); });
                setSelectedAssetId(items.find((asset) => asset.kind === "IMAGE")?.assetId || "");
                setVersions(projectVersions);
                restoreTaskRecords(projectId, projectTasks, activeProject?.nodes);
            })
            .catch((error: unknown) => {
                if (active && requestGuardRef.current.isCurrent(request, activeProjectRef.current) && !controller.signal.aborted) message.error(errorMessage(error, "项目加载失败"));
            })
            .finally(() => {
                if (loadControllerRef.current === controller) loadControllerRef.current = null;
                if (active && requestGuardRef.current.isCurrent(request, activeProjectRef.current)) setLoadingProject(false);
            });
        return () => {
            active = false;
            controller.abort();
        };
    }, [adapterReady, message, projectId, restoreTaskRecords, workflow]);

    const assetLibrary = useMemo(() => workflow.createAssetLibrary(projectId), [projectId, workflow]);
    const taskExecution = adapter.hostAdapters.taskExecution;
    const colorTheme = useThemeStore((state) => state.theme);
    const imageGeneration = useMemo(() => imageGatewayUrl ? createCanvasHttpImageGeneration({
        generateUrl: `${imageGatewayUrl.replace(/\/$/, "")}/${hosted ? "ai" : "api/ai"}/generate`,
        editUrl: `${imageGatewayUrl.replace(/\/$/, "")}/${hosted ? "ai" : "api/ai"}/edit-room-image`,
        headers: canvasHeaders,
        buildBody: (request) => ({
            ...(request.requestId ? { requestId: request.requestId } : {}),
            model: request.settings.model,
            size: request.settings.size,
            quality: request.settings.quality,
            background: request.settings.background,
            ...(request.settings.complexity ? { complexity: request.settings.complexity } : {}),
            ...(request.referenceDescriptionsIncluded ? { referenceDescriptionsIncluded: true } : {}),
            ...(request.mask && request.keepOutsideMask ? { keepOutsideMask: true } : {}),
            ...(request.operation === "edit"
                ? { image: request.references[0]?.dataUrl, mask: request.mask?.dataUrl, references: request.references.slice(1).map(({ name, dataUrl }) => ({ name, dataUrl })), instruction: request.prompt, intent: request.editIntent || "edit" }
                : { prompt: request.prompt, photo: request.references[0]?.dataUrl, references: request.references.slice(1).map(({ name, dataUrl }) => ({ name, dataUrl })) }),
        }),
    }) : undefined, []);
    const imageModel = configuredImageModel ? `local::${configuredImageModel}` : defaultCanvasGenerationPreferences.imageModel;
    const generationPreferences = useMemo(() => ({
        ...defaultCanvasGenerationPreferences,
        model: imageGatewayUrl ? imageModel : defaultCanvasGenerationPreferences.model,
        imageModel,
        modelCapabilities: imageGatewayUrl ? { [imageModel]: "image" as const } : {},
        models: imageGatewayUrl ? { ...defaultCanvasGenerationPreferences.models, image: [{ value: imageModel, label: imageModel }] } : defaultCanvasGenerationPreferences.models,
    }), [imageModel]);
    const host = useMemo<CanvasHost>(() => ({
        ...adapter.hostAdapters,
        imageExecution: hosted ? "direct" : undefined,
        taskExecution: imageGatewayUrl ? undefined : taskExecution,
        colorTheme,
        setColorTheme: (theme) => useThemeStore.getState().setTheme(theme),
        projectId,
        navigate: ignoreNavigation,
        searchParams: EMPTY_SEARCH_PARAMS,
        mode: imageGatewayUrl ? "local" : "mock",
        editorChrome: false,
        inspectorContainer,
        onSelectionChange,
        config: imageGatewayUrl ? {
            isReady: (model) => imageGatewayReady && model === imageModel,
            openSettings: () => message.info("请检查 services/image-gateway/.env 并重启本地生图服务"),
        } : undefined,
        imageGeneration,
        maskRefinement,
        getMaskLayoutContext,
        importImage,
        importVideo,
        importAudio,
        assetLibrary,
        furnitureCatalog,
        assetCommand,
        taskRecords,
        onTaskRecordChange,
        generationPreferences,
        agentBridge,
    }), [adapter.hostAdapters, agentBridge, assetCommand, assetLibrary, colorTheme, furnitureCatalog, generationPreferences, getMaskLayoutContext, imageGatewayReady, imageGeneration, imageModel, importAudio, importImage, importVideo, inspectorContainer, message, onSelectionChange, onTaskRecordChange, projectId, taskExecution, taskRecords]);

    const newProjectName = () => {
        const latest = adapter.projects.getState().projects.reduce((number, { title }) => {
            const match = /^新建空间方案 (\d+)$/.exec(title);
            return match ? Math.max(number, Number(match[1])) : number;
        }, 0);
        return `新建空间方案 ${latest + 1}`;
    };

    const createProject = async () => {
        cancelTaskRequests();
        const request = requestGuardRef.current.begin(projectId);
        setBusy(true);
        try {
            const project = await workflow.createProject(newProjectName());
            if (!requestGuardRef.current.isCurrent(request, activeProjectRef.current)) return;
            setProjectId(project.projectId);
            setAssetCommand(undefined);
            setBusy(false);
            requestGuardRef.current.invalidate();
        } catch (error) {
            if (requestGuardRef.current.isCurrent(request, activeProjectRef.current)) message.error(errorMessage(error, "项目创建失败"));
        } finally {
            if (requestGuardRef.current.isCurrent(request, activeProjectRef.current)) setBusy(false);
        }
    };

    const uploadAsset = async (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        const request = requestGuardRef.current.begin(projectId);
        uploadControllerRef.current?.abort();
        const controller = new AbortController();
        uploadControllerRef.current = controller;
        setBusy(true);
        try {
            const asset = file.type.startsWith("image/")
                ? await importImage(projectId, file, controller.signal)
                : file.type.startsWith("video/")
                    ? await importVideo(projectId, file, controller.signal)
                    : file.type.startsWith("audio/") || /\.(mp3|wav)$/i.test(file.name)
                        ? await importAudio(projectId, file, controller.signal)
                        : null;
            if (!asset) throw new Error("仅支持图片、视频、MP3 和 WAV 素材");
            if (!requestGuardRef.current.isCurrent(request, activeProjectRef.current)) return;
            setAssetCommand({ requestId: nanoid(), asset });
            message.success("素材已加入当前项目");
        } catch (error) {
            if (requestGuardRef.current.isCurrent(request, activeProjectRef.current) && !controller.signal.aborted) message.error(errorMessage(error, "素材上传失败"));
        } finally {
            if (uploadControllerRef.current === controller) uploadControllerRef.current = null;
            if (requestGuardRef.current.isCurrent(request, activeProjectRef.current)) setBusy(false);
        }
    };

    const switchProject = (nextProjectId: string) => {
        cancelTaskRequests();
        uploadControllerRef.current?.abort();
        uploadControllerRef.current = null;
        requestGuardRef.current.invalidate();
        setProjectId(nextProjectId);
        setAssetCommand(undefined);
        setBusy(false);
    };

    const confirmDeleteProject = () => {
        if (busy || loadingProject || !activeProject) return;
        const { id: targetId, title } = activeProject;
        modal.confirm({
            title: `删除「${title}」？`,
            content: <>
                <p>此方案的画布、房间资料、素材、版本、助手对话和项目内的 CAD 图纸将从本机浏览器删除。此操作无法撤销。</p>
                {projects.length === 1 ? <p className="mt-2">删除后会打开一个新的空白方案。</p> : null}
            </>,
            okText: "删除方案",
            cancelText: "取消",
            okButtonProps: { danger: true },
            autoFocusButton: "cancel",
            onOk: async () => {
                let nextProjectId: string;
                setBusy(true);
                try {
                    const nextProject = adapter.projects.getState().projects.find(({ id }) => id !== targetId);
                    nextProjectId = nextProject?.id ?? (await workflow.createProject(newProjectName())).projectId;
                    await adapter.api.deleteProject(targetId);
                } catch (error) {
                    setBusy(false);
                    message.error(`方案删除失败。 ${errorMessage(error, "请检查浏览器存储后重试。")}`);
                    return;
                }

                // Close the previous editor before removing records it can still autosave.
                flushSync(() => {
                    switchProject(nextProjectId);
                    setCadProjects((current) => current.filter((id) => id !== targetId));
                    setVisibleCadProject((current) => current === targetId ? undefined : current);
                });
                const url = new URL(window.location.href);
                if (url.searchParams.get("projectId") === targetId) {
                    url.searchParams.set("projectId", nextProjectId);
                    window.history.replaceState(window.history.state, "", url);
                }
                const cleanup = await Promise.allSettled([
                    deleteInteriorWorkflow(targetId),
                    deleteProjectAssetTags(targetId),
                    deleteProjectCadDrawing(targetId),
                ]);
                if (cleanup.some(({ status }) => status === "rejected")) {
                    message.warning("方案已删除，部分本地附属资料清理失败。");
                } else {
                    message.success(`已删除「${title}」`);
                }
            },
        });
    };

    const [rightTab, setRightTab] = useState<"design" | "history">("design");
    const selectAsset = (asset: CanvasProjectAsset) => {
        if (asset.kind === "IMAGE") setSelectedAssetId(asset.assetId);
        setAssetCommand({ requestId: nanoid(), asset, versionId: versions.find((version) => version.resultAssetId === asset.assetId)?.versionId });
    };

    const startAssetDrag = (event: DragEvent<HTMLButtonElement>, asset: CanvasProjectAsset) => {
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData(CANVAS_ASSET_DRAG_MIME, serializeCanvasAssetDragData({ projectId: asset.projectId, assetId: asset.assetId }));
        event.dataTransfer.setData("text/plain", asset.name);
    };

    const deleteAsset = async (asset: CanvasProjectAsset) => {
        if (busy || loadingProject) return;
        const targetProjectId = projectId;
        setBusy(true);
        try {
            await adapter.api.deleteAsset(targetProjectId, asset.assetId);
            if (activeProjectRef.current !== targetProjectId) return;
            setAssets((items) => items.filter((item) => item.assetId !== asset.assetId));
            setSelectedAssetId((id) => id === asset.assetId ? "" : id);
            setAssetCommand((command) => command?.asset.assetId === asset.assetId ? undefined : command);
            message.success("素材已删除");
        } catch (error) {
            if (activeProjectRef.current === targetProjectId) message.error(errorMessage(error, "素材删除失败，请重试"));
        } finally { if (activeProjectRef.current === targetProjectId) setBusy(false); }
    };

    const updateAssetTags = (assetId: string, values: string[]) => {
        const tags = [...new Set(values.map((value) => value.trim()).filter(Boolean))];
        const next = { ...assetTags };
        if (tags.length) next[assetId] = tags;
        else delete next[assetId];
        setAssetTags(next);
        void saveProjectAssetTags(projectId, next).catch(() => message.error("素材标签保存失败，请检查浏览器存储空间。"));
    };

    const exportProjectBackup = async (currentWorkflow: InteriorWorkflowState) => {
        if (busy || loadingProject || !projectId) return;
        setBusy(true);
        try {
            const [data, cadDrawing] = await Promise.all([adapter.exportProjectData(projectId), loadProjectCadDrawing(projectId)]);
            const backup = await createInteriorProjectBackup({ ...data, workflow: currentWorkflow, assetTags, cadDrawing });
            const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = `${(activeProject?.title || "设计项目").replace(/[\\/:*?"<>|]/g, "-")}-项目备份.json`;
            anchor.click();
            URL.revokeObjectURL(url);
            message.success("项目备份已导出");
        } catch (error) { message.error(errorMessage(error, "项目备份导出失败，请重试")); }
        finally { setBusy(false); }
    };

    const importProjectBackup = async (file: File) => {
        if (busy || loadingProject) return;
        setBusy(true);
        try {
            const imported = await readInteriorProjectBackup(file);
            const importedProjectId = await adapter.importProjectData(imported);
            try {
                if (imported.workflow) await saveInteriorWorkflow(importedProjectId, imported.workflow as InteriorWorkflowState);
                await saveProjectAssetTags(importedProjectId, imported.assetTags);
                if (imported.cadDrawing) await restoreProjectCadDrawing(importedProjectId, imported.cadDrawing);
            } catch (error) {
                await deleteInteriorWorkflow(importedProjectId).catch(() => undefined);
                await deleteProjectAssetTags(importedProjectId).catch(() => undefined);
                await adapter.api.deleteProject(importedProjectId).catch(() => undefined);
                throw error;
            }
            setProjectId(importedProjectId);
            setAssetCommand(undefined);
            message.success("项目备份已导入，并已切换到新项目副本");
        } catch (error) { message.error(errorMessage(error, "项目备份导入失败")); }
        finally { setBusy(false); }
    };

    const chrome = CanvasWorkbenchChrome({
        theme,
        projectId,
        projectTitle: activeProject?.title || "当前设计项目",
        projects: projects.map((project) => ({ projectId: project.id, name: project.title })),
        assets,
        versions,
        nodes: activeProject?.nodes || [],
        taskRecords,
        selectedAssetId,
        selectedTaskId: selectedTaskId || "",
        selectedTask: taskRecords.find((record) => record.task.taskId === selectedTaskId)?.task,
        loading: loadingProject,
        busy,
        spaceType,
        styleDirection,
        workMode: taskType === "EDIT" ? "adjust" : "generate",
        prompt,
        assetFilter,
        assetTags,
        assetTagFilter,
        rightTab,
        onProjectChange: switchProject,
        onCreateProject: () => void createProject(),
        onDeleteProject: activeProject ? confirmDeleteProject : undefined,
        onUpload: () => fileInputRef.current?.click(),
        onSelectAsset: selectAsset,
        onDeleteAsset: (asset) => void deleteAsset(asset),
        onDragAsset: startAssetDrag,
        onFilterChange: setAssetFilter,
        onAssetTagsChange: updateAssetTags,
        onAssetTagFilterChange: setAssetTagFilter,
        onSpaceTypeChange: setSpaceType,
        onWorkModeChange: (mode) => setTaskType(mode === "adjust" ? "EDIT" : "GENERATE"),
        onStyleDirectionChange: (value) => { setStyleDirection(value); setPrompt(`将${spaceType}调整为${value}，保留原有采光与空间布局`); },
        onPromptChange: setPrompt,
        onOpenGeneration: () => void submitTask(),
        onTabChange: setRightTab,
        onTaskChange: selectTask,
        onQueryTask: (taskId) => void queryTask(taskId),
        headerExtra: hosted ? <button type="button" onClick={() => parent.postMessage({ type: 'ysj:canvas-exit' }, location.origin)}>退出画布</button> : undefined,
        showOverview: false,
        historyOnly: true,

    });

    const canvasContent = adapterReady && projectId
        ? <CanvasHostContext value={host}><CanvasEditor key={projectId} /></CanvasHostContext>
        : <div className="flex h-full items-center justify-center text-sm opacity-55">正在加载画布…</div>;
    return <><div inert={cadVisible}><input ref={fileInputRef} type="file" accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" hidden onChange={(event) => void uploadAsset(event)} /><InteriorWorkflow
        theme={theme}
        projectId={projectId}
        projectTitle={activeProject?.title || "当前设计项目"}
        assets={assets}
        assetTags={assetTags}
        loading={loadingProject}
        canvasSelection={canvasSelection}
        onInspectorContainer={setInspectorContainer}
        projectNodes={activeProject?.nodes || []}
        projectConnections={activeProject?.connections || []}
        getAgentContext={getAgentContext}
        imageGeneration={imageGeneration}
        imageModel={imageModel}
        furnitureCatalog={furnitureCatalog}
        imageGatewayReady={imageGatewayReady}
        imageGatewayCapabilities={imageGatewayCapabilities}
        readAssetContent={adapter.api.readAssetContent}
        imageGatewayStatus={imageGatewayStatus}
        onCheckImageGateway={() => { void checkImageGateway(); }}
        generationPreferences={generationPreferences}
        importImage={importImage}
        flushAssetPersistence={adapter.flushPersistence}
        getProject={(id) => adapter.projects.getState().openProject(id)}
        onOpenCad={openCad}
        onOpenCanvas={(asset) => {
            if (asset.projectId !== activeProjectRef.current) return;
            setSelectedAssetId(asset.assetId);
            setAssetCommand({ requestId: nanoid(), asset, focus: true });
        }}
        onGeneratedAsset={(asset, sourceAssetId, generatedPrompt) => {
            if (asset.projectId !== activeProjectRef.current) return;
            setSelectedAssetId(asset.assetId);
            setAssetCommand({ requestId: nanoid(), asset, sourceAssetId, prompt: generatedPrompt, placement: "after-content", focus: true });
        }}
        onUpload={() => fileInputRef.current?.click()}
        headerStart={chrome.headerStart}
        headerEnd={chrome.headerEnd}
        assetPanel={chrome.leftPanel}
        historyPanel={chrome.rightPanel}
        onExportProjectBackup={exportProjectBackup}
        onImportProjectBackup={importProjectBackup}
    >{canvasContent}</InteriorWorkflow></div>
        {cadProjects.map((id) => {
            const visible = cadVisible && id === visibleCadProject;
            return <iframe
                key={id}
                ref={visible ? cadFrameRef : undefined}
                src={`${import.meta.env.BASE_URL}cad.html?projectId=${encodeURIComponent(id)}&embedded=1`}
                title="CAD 平面编辑"
                className={`fixed inset-0 z-[2000] block size-full border-0 ${visible ? "" : "invisible pointer-events-none"}`}
                style={{ background: theme.node.panel }}
                inert={!visible}
                tabIndex={visible ? 0 : -1}
            />;
        })}
    </>;
}
