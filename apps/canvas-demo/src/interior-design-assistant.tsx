import { useEffect, useRef, useState } from "react";
import { Alert, Button, Dropdown, Input, Tag, Upload } from "antd";
import { ArrowUp, Bot, Check, CircleAlert, FileText, Image as ImageIcon, Paperclip, RotateCcw, Sparkles } from "lucide-react";
import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import { isSupportedInteriorAssistantFile, prepareInteriorAssistantAttachment, type InteriorAssistantAnalysis, type InteriorAssistantAttachment, type InteriorAssistantClarification, type InteriorAssistantMessage, type InteriorAssistantResponse, type InteriorAssistantToolCall, type InteriorAssistantToolResult, type InteriorAssistantWorkflowOp } from "./interior-design-assistant-ai";
import { loadInteriorAssistantSession, saveInteriorAssistantSession, type InteriorAssistantSession } from "./interior-workflow-persistence";

type Props = {
    theme: CanvasTheme;
    projectId: string;
    ready: boolean;
    contextImages: Array<{ assetId: string; name: string; role: string }>;
    contextLabel: string;
    selectedImageName?: string;
    roomNames: ReadonlyMap<string, string>;
    floorPlanId: string;
    workingDetail?: string;
    downloads: Array<{ id: string; name: string }>;
    onRetryDownload?: (id: string) => Promise<Array<{ assetId: string; name: string }>>;
    onOpenAsset: (assetId: string) => void;
    onApplyPrompt: (roomId: string, prompt: string) => void;
    onSend: (question: string, history: InteriorAssistantMessage[], attachments: InteriorAssistantAttachment[], signal: AbortSignal, toolResults?: InteriorAssistantToolResult[]) => Promise<InteriorAssistantResponse>;
    onApplyToolCall: (call: InteriorAssistantToolCall, attachments: InteriorAssistantAttachment[], signal: AbortSignal, onStep?: (step: InteriorAssistantToolResult) => void, retrySearches?: InteriorAssistantToolResult[]) => Promise<InteriorAssistantToolResult[] | void>;
    savedMaterials: InteriorAssistantAttachment[];
    onMaterialsChange: (materials: InteriorAssistantAttachment[]) => void;
};

function canvasOperationText(op: NonNullable<InteriorAssistantToolCall["ops"]>[number]) {
    switch (op.type) {
        case "add_node": return `添加${op.nodeType || "文本"}节点「${op.title || "未命名"}」`;
        case "update_node": return `修改节点 ${op.id}：${Object.keys(op.patch || {}).join("、") || "节点信息"}`;
        case "delete_node": return `删除节点：${op.ids?.join("、") || op.id || "所选类型节点"}`;
        case "delete_connections": return `删除连线：${op.ids?.join("、") || op.id || (op.all ? "全部连线" : "指定连线")}`;
        case "connect_nodes": return `连接节点 ${op.fromNodeId} → ${op.toNodeId}`;
        case "set_viewport": return `移动画布视口至 ${Math.round(op.viewport.x)}, ${Math.round(op.viewport.y)}（缩放 ${op.viewport.k.toFixed(2)}）`;
        case "select_nodes": return `选择节点：${op.ids.join("、") || "清空选择"}`;
        case "run_generation": return `触发${op.mode || "图片"}生成：${op.nodeId}${op.prompt ? `（${op.prompt.slice(0, 90)}）` : ""}`;
    }
}

function interiorOperationText(op: NonNullable<InteriorAssistantToolCall["workflowOps"]>[number]) {
    switch (op.type) {
        case "detect_rooms": return "识别户型并加入房间清单";
        case "open_local_repaint": return "打开局部重绘";
        case "search_furniture": return `为${op.roomName}搜索家具：${op.query || op.group || "按房间要求"}`;
        case "add_furniture_to_room": return `将商品 ${op.catalogId} 加入${op.roomName}参考`;
        case "select_room": return `切换到房间：${op.roomName}`;
        case "update_room": return `更新房间要求：${op.roomName}`;
        case "attach_asset_to_room": return `将素材「${op.assetName}」关联到${op.roomName}`;
        case "import_attachment_to_room": return `导入图片「${op.attachmentName}」并关联到${op.roomName}`;
        case "archive_selected_result_to_room": return `将当前选中结果归入${op.roomName}候选`;
        case "generate_room": return `生成房间效果图：${op.roomName}${op.prompt ? "（已使用助手整理提示）" : ""}`;
        case "generate_room_variants": return `为${op.roomName}生成 ${op.variants.length} 套独立搭配`;
        case "adopt_room_candidate": return `采用${op.roomName}候选：${op.assetId}`;
        case "generate_concept": return "生成正向全屋鸟瞰";
        case "generate_whole_home": return "生成全屋鸟瞰汇总";
    }
}

function furnitureSearchItems(result?: Record<string, unknown>) {
    const items = result?.furnitureItems;
    if (!Array.isArray(items)) return [];
    return items.filter((item): item is { catalogId: string; name: string; category: string; variant: string; dimensions: string; styleTags?: string[]; materialTags?: string[]; colorTags?: string[]; imageUrl: string } => Boolean(item && typeof item === "object" && "catalogId" in item && typeof item.catalogId === "string" && "name" in item && typeof item.name === "string" && "imageUrl" in item && typeof item.imageUrl === "string"));
}

function needsContinuation(results: InteriorAssistantToolResult[]) {
    if (results.some(({ status }) => status === "failed")) return true;
    return results.some(({ operation }) => ["search_furniture", "detect_rooms", "import_attachment_to_room"].includes(operation))
        && !results.some(({ operation }) => ["generate_room", "generate_room_variants", "generate_concept", "generate_whole_home", "document_patch"].includes(operation));
}

const imageOperations = new Set(["generate_room", "generate_room_variants", "generate_concept", "generate_whole_home"]);

function wholeHomeCommand(question: string): InteriorAssistantWorkflowOp | undefined {
    const command = /^(?:[一二三四五六七八九十百两\d]+个房间(?:都|全部)?已采用[，,]\s*)?(?:请)?(?:帮我)?(?:直接)?(?:重新|再)?生成\s*(?:(十[一二三四五]?|[一二两三四五六七八九]|[1-9]|1[0-5])\s*张)?\s*(?:正向)?全屋鸟瞰(汇总)?[。！!]?$/u.exec(question);
    if (!command) return;
    const chineseCounts = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二", "十三", "十四", "十五"];
    const count = Number(command[1]) || chineseCounts.indexOf(command[1] === "两" ? "二" : command[1] ?? "");
    return { type: command[2] ? "generate_whole_home" : "generate_concept", ...(count > 0 ? { count } : {}) };
}

function failedGenerationOperations(calls: InteriorAssistantToolCall[]) {
    const failed = new Map<string, InteriorAssistantWorkflowOp>();
    for (const call of calls) {
        call.workflowOps?.forEach((op, index) => {
            const step = call.steps?.[index];
            const key = JSON.stringify(op);
            if (step?.status === "applied") { failed.delete(key); return; }
            if (step?.status !== "failed") return;
            if (op.type === "generate_room" && !step.result?.downloadAvailable) failed.set(key, op);
            if (op.type === "generate_room_variants") {
                const attempts = Array.isArray(step.result?.variants) ? step.result.variants as Array<{ status: string }> : undefined;
                const variants = attempts ? op.variants.filter((_, i) => attempts[i]?.status === "failed") : op.variants;
                if (variants.length) failed.set(key, { ...op, variants });
            }
            if (op.type === "generate_concept" || op.type === "generate_whole_home") {
                const count = step.result?.remainingCount;
                if (typeof count === "number" && count > 0) failed.set(key, { ...op, count });
            }
        });
    }
    return [...failed.values()];
}

export function InteriorDesignAssistant({ theme, projectId, floorPlanId, ready, contextImages, contextLabel, selectedImageName, roomNames, workingDetail, downloads, onRetryDownload, onOpenAsset, onApplyPrompt, onSend, onApplyToolCall, savedMaterials, onMaterialsChange }: Props) {
    const [messages, setMessages] = useState<InteriorAssistantMessage[]>([]);
    const [draft, setDraft] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [continuation, setContinuation] = useState<InteriorAssistantSession["continuation"]>();
    const [retry, setRetry] = useState<InteriorAssistantSession["retry"]>();
    const [sessionReady, setSessionReady] = useState(false);
    const [sessionError, setSessionError] = useState("");
    const canSaveSession = useRef(false);
    const [stopping, setStopping] = useState(false);
    const [attachments, setAttachments] = useState<InteriorAssistantAttachment[]>([]);
    const [materialLibrary, setMaterialLibrary] = useState<InteriorAssistantAttachment[]>(savedMaterials);
    const materialLibraryRef = useRef(materialLibrary);
    const controllerRef = useRef<AbortController | null>(null);
    const attachmentScopeRef = useRef<AbortController | null>(null);
    const attachmentReadsRef = useRef(new Set<symbol>());
    const [readingCount, setReadingCount] = useState(0);
    const applyToolCallRef = useRef(onApplyToolCall);
    applyToolCallRef.current = onApplyToolCall;
    const sendRef = useRef(onSend);
    sendRef.current = onSend;
    const bottomRef = useRef<HTMLDivElement>(null);
    const floorPlanRef = useRef(floorPlanId);
    floorPlanRef.current = floorPlanId;

    useEffect(() => {
        const scope = new AbortController();
        attachmentScopeRef.current = scope;
        attachmentReadsRef.current = new Set();
        setReadingCount(0);
        controllerRef.current?.abort();
        controllerRef.current = null;
        setMessages([]);
        setDraft("");
        setAttachments([]);
        setError("");
        setSessionError("");
        setStopping(false);
        setBusy(false);
        setContinuation(undefined);
        setRetry(undefined);
        setSessionReady(false);
        canSaveSession.current = false;
        void loadInteriorAssistantSession(projectId).then((session) => {
            if (scope.signal.aborted) return;
            setMessages((session?.messages ?? []).map((message) => ({ ...message, toolCalls: message.toolCalls?.map((call) => call.status === "running"
                ? { ...call, status: "interrupted", error: "页面已关闭或刷新，请先核对画布上的结果。" } : call) })));
            setContinuation(session?.continuation);
            setRetry(session?.retry);
            canSaveSession.current = true;
        }).catch(() => { if (!scope.signal.aborted) setSessionError("本地对话读取失败。本轮仍可使用助手。"); })
            .finally(() => { if (!scope.signal.aborted) setSessionReady(true); });
        return () => {
            scope.abort();
            const current = controllerRef.current;
            controllerRef.current = null;
            current?.abort();
        };
    }, [projectId]);
    useEffect(() => {
        if (!sessionReady || !canSaveSession.current) return;
        let active = true;
        void saveInteriorAssistantSession(projectId, { messages, continuation, retry }).then(() => {
            if (active) setSessionError("");
        }).catch(() => { if (active) setSessionError("对话暂未保存到本机。"); });
        return () => { active = false; };
    }, [projectId, sessionReady, messages, continuation, retry]);

    useEffect(() => { materialLibraryRef.current = savedMaterials; setMaterialLibrary(savedMaterials); }, [savedMaterials]);

    useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [messages, busy]);

    const addFile = async (file: File) => {
        const scope = attachmentScopeRef.current;
        if (!ready || controllerRef.current || !scope || scope.signal.aborted) return;
        if (!isSupportedInteriorAssistantFile(file)) { setError(`暂不支持 ${file.name}，可发送图片、PDF、Word、TXT、Markdown、CSV 或 JSON。`); return; }
        const reads = attachmentReadsRef.current;
        const readId = Symbol();
        reads.add(readId);
        setReadingCount(reads.size);
        try {
            const attachment = await prepareInteriorAssistantAttachment(file);
            if (scope.signal.aborted) return;
            const existing = materialLibraryRef.current.find((item) => item.id === attachment.id);
            const nextAttachment = existing?.projectAssetId ? { ...attachment, projectAssetId: existing.projectAssetId } : attachment;
            setAttachments((items) => [...items.filter((item) => item.id !== nextAttachment.id), nextAttachment]);
            if (attachment.status === "ready") {
                const next = [...materialLibraryRef.current.filter((item) => item.id !== nextAttachment.id), nextAttachment];
                materialLibraryRef.current = next;
                setMaterialLibrary(next);
                onMaterialsChange(next);
            }
        }
        catch (cause) { if (!scope.signal.aborted) setError(cause instanceof Error ? `${file.name}：${cause.message}` : `${file.name}读取失败。`); }
        finally {
            reads.delete(readId);
            if (!scope.signal.aborted) setReadingCount(reads.size);
        }
    };

    const removeMaterial = (id: string) => {
        if (controllerRef.current) return;
        setAttachments((items) => items.filter((item) => item.id !== id));
        if (!materialLibraryRef.current.some((item) => item.id === id)) return;
        const next = materialLibraryRef.current.filter((item) => item.id !== id);
        materialLibraryRef.current = next;
        setMaterialLibrary(next);
        onMaterialsChange(next);
    };

    const send = async (text = draft, resumeResults?: InteriorAssistantToolResult[], originalQuestion?: string, retryOps?: InteriorAssistantWorkflowOp[]) => {
        const question = text.trim();
        if ((!question && !attachments.some((file) => file.status === "ready")) || !ready || !sessionReady || busy || controllerRef.current) return;
        if (attachmentReadsRef.current.size) { setError("请等待附件读取完成后再发送。"); return; }
        const previous = messages;
        const currentAttachments = attachments.filter((file) => file.status === "ready");
        const sentAttachments = [...new Map([...materialLibraryRef.current, ...currentAttachments].map((file) => [file.id, file])).values()];
        const userMessage = { role: "user" as const, content: question || "请分析我发送的材料。", attachments: currentAttachments.map((file) => ({ ...file, dataUrl: undefined, pages: undefined, text: undefined, projectAssetId: undefined })) };
        const controller = new AbortController();
        controllerRef.current = controller;
        setMessages([...previous, userMessage]);
        setDraft("");
        setAttachments([]);
        setError("");
        setBusy(true);
        setContinuation(undefined);
        if (retryOps) setRetry(undefined);
        setStopping(false);
        const taskQuestion = originalQuestion ?? userMessage.content;
        const retrySearches = retryOps ? previous.filter(({ promptFloorPlanId }) => promptFloorPlanId === floorPlanId).flatMap(({ toolCalls }) =>
            (toolCalls ?? []).flatMap(({ steps }) => (steps ?? []).filter(({ operation, status }) => operation === "search_furniture" && status === "applied"))) : undefined;
        let latestResults = resumeResults ?? [];
        const executedCalls: InteriorAssistantToolCall[] = [];
        const retainUnfinishedTask = (includeIntermediate = false) => {
            const failed = failedGenerationOperations(executedCalls);
            if (failed.length) {
                setRetry({ operations: failed, floorPlanId });
                return;
            }
            if (latestResults.some(({ result }) => result?.downloadAvailable)) return;
            if (includeIntermediate ? needsContinuation(latestResults) : latestResults.some(({ status }) => status === "failed")) {
                setContinuation({ question: taskQuestion, results: latestResults, floorPlanId });
            }
        };
        try {
            const wholeHome = !resumeResults && !currentAttachments.length ? wholeHomeCommand(question) : undefined;
            const directOps = retryOps ?? (wholeHome ? [wholeHome] : undefined);
            const title = retryOps ? "重试未完成的生图" : wholeHome?.type === "generate_concept" ? "生成正向全屋鸟瞰" : "生成全屋鸟瞰汇总";
            let response: InteriorAssistantResponse = directOps ? {
                text: title + "。",
                toolCalls: [{ id: `assistant-direct-${Date.now()}`, name: "interior_ops", title, workflowOps: directOps }],
            } : await sendRef.current(userMessage.content, previous, sentAttachments, controller.signal, resumeResults);
            let turnHistory = [...previous, userMessage];
            for (let planningRound = 0; planningRound < 2; planningRound += 1) {
                controller.signal.throwIfAborted();
                if (floorPlanRef.current !== floorPlanId) throw new Error("户型已切换，请针对当前户型重新发起操作。");
                const toolCalls: InteriorAssistantToolCall[] = [];
                const toolResults: InteriorAssistantToolResult[] = [];
                const assistantMessage = (calls: InteriorAssistantToolCall[]): InteriorAssistantMessage => ({
                    role: "assistant", content: response.text, analysis: response.analysis, promptFloorPlanId: floorPlanId, clarification: response.clarification, visualContext: response.visualContext, toolCalls: calls,
                });
                for (const call of response.toolCalls) {
                    if (controller.signal.aborted) break;
                    if (floorPlanRef.current !== floorPlanId) throw new Error("户型已切换，请针对当前户型重新发起操作。");
                    const runningSteps: InteriorAssistantToolResult[] = [];
                    const showProgress = () => {
                        if (controller.signal.aborted || controllerRef.current !== controller) return;
                        setMessages([...turnHistory, assistantMessage([...toolCalls, { ...call, status: "running", steps: [...runningSteps] }])]);
                    };
                    showProgress();
                    try {
                        const steps = (await applyToolCallRef.current(call, sentAttachments, controller.signal, (step) => {
                            runningSteps.push(step);
                            showProgress();
                        }, retrySearches) || []).map((step, stepIndex) => ({ ...step, toolCallId: call.id, stepIndex }));
                        const failedCount = steps.filter((step) => step.status === "failed").length;
                        toolResults.push(...steps);
                        toolCalls.push({ ...call, status: controller.signal.aborted ? "interrupted" : !failedCount ? "applied" : failedCount === steps.length ? "failed" : "partial", ...(steps.length ? { steps } : {}) });
                    } catch (cause) {
                        const message = cause instanceof Error ? cause.message : "操作执行失败。";
                        const failed = { operation: call.name, toolCallId: call.id, status: "failed" as const, error: message };
                        toolResults.push(failed);
                        toolCalls.push({ ...call, status: controller.signal.aborted ? "interrupted" : "failed", steps: runningSteps, error: message });
                        if (!controller.signal.aborted) setError(message);
                    }
                }
                if (controllerRef.current !== controller) break;
                if (controller.signal.aborted) {
                    setMessages([...turnHistory, assistantMessage(toolCalls)]);
                    executedCalls.push(...toolCalls);
                    latestResults = [...latestResults, ...toolResults];
                    retainUnfinishedTask();
                    break;
                }
                executedCalls.push(...toolCalls);
                turnHistory = [...turnHistory, assistantMessage(toolCalls)];
                if (!toolResults.length || !response.toolCalls.length) {
                    setMessages(turnHistory);
                    if (!response.clarification) retainUnfinishedTask();
                    break;
                }
                latestResults = [...latestResults, ...toolResults];
                if (directOps || planningRound === 1) {
                    setMessages(turnHistory);
                    retainUnfinishedTask(true);
                    break;
                }
                setMessages(turnHistory);
                if (toolResults.some(({ operation, status }) => operation === "open_local_repaint" && status === "applied"
                    || imageOperations.has(operation) && status === "failed")) { retainUnfinishedTask(); break; }
                response = await sendRef.current(userMessage.content, turnHistory, sentAttachments, controller.signal, latestResults);
            }
        } catch (cause) {
            if (!controller.signal.aborted && controllerRef.current === controller) {
                setError(cause instanceof Error ? cause.message : "助手暂时不可用，请重试。");
                retainUnfinishedTask(latestResults.length > 0);
            }
        } finally {
            if (controllerRef.current === controller) {
                controllerRef.current = null;
                setBusy(false);
                setStopping(false);
            }
        }
    };
    const retryDownload = async (id: string) => {
        const scope = attachmentScopeRef.current;
        if (!scope || !onRetryDownload) return;
        const generatedCandidates = await onRetryDownload(id);
        if (!scope.signal.aborted && generatedCandidates.length) {
            const call: InteriorAssistantToolCall = { id: `assistant-download-${Date.now()}`, name: "interior_ops", title: "已取回成图", status: "applied",
                steps: [{ operation: "download_result", status: "applied", result: { generatedCandidates } }] };
            setMessages((items) => [...items, { role: "assistant", content: "原生图任务的候选已保存。", toolCalls: [call] }]);
        }
    };

    return <section className="canvas-design-assistant flex min-h-0 min-w-0 max-w-full flex-1 flex-col overflow-hidden" aria-label="方案设计 AI 助手">
        <header className="shrink-0 border-b px-3 py-3" style={{ borderColor: theme.toolbar.border }}>
            <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2"><Bot className="size-4 shrink-0" style={{ color: theme.node.activeStroke }} /><h2 className="truncate text-[13px] font-semibold">方案设计 AI 助手</h2></div>
                <Button type="text" size="small" icon={<RotateCcw className="size-3.5" />} aria-label="清空对话" title="清空对话" disabled={!messages.length || busy} onClick={() => { setMessages([]); setError(""); setContinuation(undefined); setRetry(undefined); }} />
            </div>
            <p className="mt-2 break-words text-xs" style={{ color: theme.node.text }}>{contextLabel}</p>
            {selectedImageName ? <p className="mt-1 truncate text-[11px]" title={selectedImageName} style={{ color: theme.node.muted }}>选中图片 · {selectedImageName}</p> : null}
            {contextImages.length ? <details className="mt-2 text-[11px]" style={{ color: theme.node.muted }}>
                <summary className="cursor-pointer">当前可参考的图片 · {contextImages.length} 张</summary>
                <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto">{contextImages.map((asset) => <li key={asset.assetId}>{asset.name} · {asset.role}</li>)}</ul>
            </details> : null}
        </header>
        {sessionError ? <p className="mx-3 mt-2 text-xs" role="status" style={{ color: theme.node.muted }}>{sessionError}</p> : null}
        {error ? <Alert className="mx-3 mt-3" type="error" showIcon message={error} /> : null}
        <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-3 py-3" aria-live="polite" aria-busy={busy}>
            {!messages.length ? <div>
                <div className="mb-3 flex items-center gap-2 text-[11px]" style={{ color: theme.node.muted }}><Sparkles className="size-3.5" />围绕当前方案开始分析</div>
                <div className="space-y-1">{["核对当前方案的户型和家具布局", "整理当前房间的生图提示词", "生成一张正向全屋鸟瞰"].map((starter) => <button key={starter} type="button" className="block w-full rounded-md px-2 py-2 text-left text-xs transition hover:bg-black/5 dark:hover:bg-white/10" style={{ color: theme.node.text }} disabled={!ready || busy} onClick={() => setDraft(starter)}>{starter}</button>)}</div>
            </div> : messages.map((item, index) => <div key={`${index}:${item.role}`} className="min-w-0 max-w-full rounded-md px-2.5 py-2 text-[11px] leading-[1.65]" style={{ background: item.role === "user" ? theme.toolbar.activeBg : "transparent", color: theme.node.text, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                <p className="mb-1 text-[10px] font-medium" style={{ color: theme.node.muted }}>{item.role === "user" ? "你" : "方案建议"}</p>{item.content}
                {item.analysis ? <AssistantAnalysisView analysis={item.analysis} theme={theme} disabled={busy}
                    roomName={item.promptFloorPlanId === floorPlanId ? roomNames.get(item.analysis.promptRoomId || "") : undefined}
                    onApplyPrompt={() => { if (item.analysis?.promptRoomId && item.analysis.prompt?.trim()) onApplyPrompt(item.analysis.promptRoomId, item.analysis.prompt); }}
                    onPromptChange={(prompt) => setMessages((items) => items.map((current, currentIndex) => currentIndex === index && current.analysis ? { ...current, analysis: { ...current.analysis, prompt } } : current))} /> : null}
                {item.clarification ? <AssistantClarificationView clarification={item.clarification} theme={theme} disabled={!ready || busy || index !== messages.length - 1} onReply={(answer) => {
                    const original = messages.slice(0, index).reverse().find((message) => message.role === "user")?.content || "";
                    void send(`继续原任务：${original}\n补充问题：${item.clarification!.question}\n我的选择或补充：${answer}`);
                }} /> : null}
                {item.visualContext?.length ? <div className="mt-2 border-t pt-2" style={{ borderColor: theme.toolbar.border }}><p className="mb-1 text-[10px] font-medium" style={{ color: theme.node.muted }}>本次视觉参考（{item.visualContext.length} 张）</p><ul className="space-y-0.5">{item.visualContext.map((asset) => <li key={asset.assetId} className="truncate text-[10px]" style={{ color: theme.node.muted }} title={`${asset.name}${asset.role ? ` · ${asset.role}` : ""}${asset.tags.length ? ` · ${asset.tags.join("、")}` : ""}`}>{asset.name}{asset.role ? ` · ${asset.role}` : ""}{asset.tags.length ? ` · ${asset.tags.join("、")}` : ""}</li>)}</ul></div> : null}
                {item.attachments?.length ? <div className="mt-2 flex flex-wrap gap-1">{item.attachments.map((file) => <Tag key={file.id} icon={file.kind === "image" ? <ImageIcon size={11} /> : <FileText size={11} />} className="m-0">{file.name}</Tag>)}</div> : null}
                {item.toolCalls?.map((call) => <div key={call.id} className="mt-3 border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
                    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2"><span className="min-w-0 font-medium">{call.title}</span>{call.status === "interrupted" ? <span style={{ color: theme.node.muted }}>已中断</span> : call.status === "running" ? <span style={{ color: theme.node.muted }}>执行中{call.workflowOps?.length ? ` · ${call.steps?.length || 0}/${call.workflowOps.length} 项已处理` : ""}</span> : call.status === "applied" ? <span className="inline-flex shrink-0 items-center gap-1" style={{ color: theme.node.activeStroke }}><Check size={12} />已执行</span> : call.status === "partial" || call.steps?.some((step) => Array.isArray(step.result?.variants) && step.result.variants.some((variant) => variant.status === "applied")) ? <span style={{ color: "#d97706" }}>部分完成</span> : call.status === "failed" ? <span style={{ color: "#dc2626" }}>执行失败</span> : null}</div>
                    {call.steps?.length ? <ol className="mt-2 space-y-1">{call.steps.map((step, stepIndex) => {
                        const label = step.operation === "download_result" ? "下载并保存成图" : call.workflowOps?.[stepIndex]
                            ? interiorOperationText(call.workflowOps[stepIndex]) : call.name === "canvas_ops" ? `画布操作（${call.ops?.length || 0} 项）` : "更新设计文档";
                        const products = furnitureSearchItems(step.result);
                        const search = step.result?.furnitureSearch as { totalMatches?: number; truncated?: boolean; note?: string } | undefined;
                        const variants = step.result?.variants as Array<{ name: string; style: string; status: string; error?: string; assetIds: string[] }> | undefined;
                        const generated = Array.isArray(step.result?.generatedCandidates) ? step.result.generatedCandidates as Array<{ assetId: string; name: string }> : [];
                        const generationInput = step.result?.generationInput as { prompt?: string; references: string[] } | undefined;
                        return <li key={`${call.id}:step:${stepIndex}`} className="space-y-1.5" style={{ color: step.status === "failed" ? "#dc2626" : theme.node.muted }}>
                            <div className="flex min-w-0 items-start gap-1.5"><span className="mt-0.5 shrink-0">{step.status === "applied" ? <Check size={12} /> : <CircleAlert size={12} />}</span><span className="min-w-0">{label}{step.error ? `：${step.error}` : search ? ` · 找到 ${search.totalMatches || 0} 件${search.truncated ? "，展示前 12 件" : ""}` : ""}</span></div>
                            {typeof step.result?.layoutNote === "string" ? <p className="ml-4 text-[10px]">{step.result.layoutNote}</p> : null}
                            {step.result?.editorOpened === true ? <p className="ml-4 text-[10px]">已预填修改要求。请在遮罩编辑器圈选需要修改的区域，再提交重绘。</p> : null}
                            {generated.length ? <div className="ml-4 flex flex-wrap gap-x-2">{generated.map(({ assetId, name }) =>
                                <Button key={assetId} type="link" size="small" className="px-0" onClick={() => onOpenAsset(assetId)}>{name}</Button>)}</div> : null}
                            {generationInput?.prompt ? <details className="ml-4">
                                <summary className="cursor-pointer">本次生图输入</summary>
                                {generationInput.references.length ? <ol className="list-decimal pl-4">{generationInput.references.map((name, index) => <li key={index}>{name}</li>)}</ol> : null}
                                <p className="mt-1 whitespace-pre-wrap break-words">{generationInput.prompt}</p>
                            </details> : null}
                            {search?.note ? <p className="ml-4 text-[10px]">{search.note}</p> : null}
                            {variants?.length ? <ul className="ml-4 space-y-1">{variants.map((variant, variantIndex) => <li key={variantIndex}>{variant.name} · {variant.style} · {variant.status === "applied" ? `已保存 ${variant.assetIds.length} 张候选` : variant.error || "生成失败"}</li>)}</ul> : null}
                            {products.length ? <ul className="ml-4 grid min-w-0 grid-cols-1 gap-1.5">{products.map((item) => { const tags = [...(item.styleTags || []), ...(item.materialTags || []), ...(item.colorTags || [])]; return <li key={item.catalogId} className="flex min-w-0 items-center gap-2 border-t pt-1.5" style={{ borderColor: theme.toolbar.border }}><img src={item.imageUrl} alt={item.name} loading="lazy" className="size-10 shrink-0 object-contain" /><span className="min-w-0 flex-1"><span className="block truncate text-[10px] font-medium" title={item.name}>{item.name} · {item.catalogId}</span><span className="block truncate text-[10px]" title={`${item.category}${item.variant ? ` · ${item.variant}` : ""}${item.dimensions ? ` · ${item.dimensions}` : ""}${tags.length ? ` · ${tags.join("、")}` : ""}`}>{item.category}{item.variant ? ` · ${item.variant}` : ""}{item.dimensions ? ` · ${item.dimensions}` : " · 未提供尺寸"}{tags.length ? ` · ${tags.join("、")}` : ""}</span></span></li>; })}</ul> : null}
                        </li>;
                    })}</ol> : null}
                    {call.status === "running" && call.workflowOps?.[call.steps?.length || 0] ? <p className="mt-1" style={{ color: theme.node.muted }}>{interiorOperationText(call.workflowOps[call.steps?.length || 0])} · 处理中</p> : null}
                    {call.name === "canvas_ops" ? <ol className="mt-1 list-decimal pl-4">{(call.ops || []).map((op, opIndex) => <li key={`${call.id}:${opIndex}`}>{canvasOperationText(op)}</li>)}</ol> : call.name === "interior_ops" ? (!call.steps?.length && call.status !== "running" ? <ol className="mt-1 list-decimal pl-4">{(call.workflowOps || []).map((op, opIndex) => <li key={`${call.id}:workflow:${opIndex}`}>{interiorOperationText(op)}</li>)}</ol> : null) : <div className="mt-1">文档：{call.patch?.title ? `标题改为「${call.patch.title}」` : "保留当前标题"}{call.patch?.sections?.length ? <ol className="mt-1 list-decimal pl-4">{call.patch.sections.map((section, sectionIndex) => <li key={`${call.id}:section:${sectionIndex}`}>{section.title}：{(section.details || []).join("；").slice(0, 160)}</li>)}</ol> : null}</div>}
                    {call.error ? <p className="mt-1 text-[10px]" style={{ color: "#dc2626" }}>{call.error}</p> : null}
                </div>)}
            </div>)}
            {retry?.floorPlanId === floorPlanId && !busy ? <Button type="text" size="small" onClick={() => void send("重试未完成的生图", undefined, undefined, retry.operations)}>重试未完成的生图（{retry.operations.length} 项）</Button> : null}
            {downloads.length === 1 ? <Button type="text" size="small" disabled={busy || !onRetryDownload} onClick={() => void retryDownload(downloads[0].id)}>重试下载并保存</Button> : null}
            {downloads.length > 1 ? <Dropdown disabled={busy || !onRetryDownload} trigger={["click"]} menu={{ items: downloads.map(({ id, name }) => ({ key: id, label: name, onClick: () => void retryDownload(id) })) }}>
                <Button type="text" size="small" disabled={busy || !onRetryDownload}>重试下载并保存（{downloads.length} 张）</Button>
            </Dropdown> : null}
            {continuation?.floorPlanId === floorPlanId && !busy ? <Button type="text" size="small" onClick={() => void send(`继续完成原任务：${continuation.question}\n仅处理尚未完成部分，使用已返回的真实结果。`, continuation.results, continuation.question)}>继续未完成任务</Button> : null}
            {busy ? <p className="text-[11px]" style={{ color: theme.node.muted }} role="status">{stopping ? "正在停止后续操作…" : workingDetail || "正在分析当前方案…"}</p> : null}
            <div ref={bottomRef} />
        </div>
        <form className="shrink-0 border-t px-3 py-3" style={{ borderColor: theme.toolbar.border }} onSubmit={(event) => { event.preventDefault(); void send(); }}>
            {materialLibrary.length ? <div className="mb-2 border-b pb-2" style={{ borderColor: theme.toolbar.border }}><p className="mb-1 text-[10px]" style={{ color: theme.node.muted }}>项目材料（上传后自动保存，后续提问继续参考）</p><div className="flex flex-wrap gap-1">{materialLibrary.map((file) => <Tag key={`saved:${file.id}`} closable={!busy} onClose={() => removeMaterial(file.id)} icon={file.kind === "image" ? <ImageIcon size={11} /> : <FileText size={11} />} className="m-0">{file.name}{file.pages?.length ? ` · 视觉页 ${file.pages.length}/${file.pageCount || file.pages.length}` : ""}</Tag>)}</div></div> : null}
            {attachments.length ? <div className="mb-2 flex flex-wrap gap-1">{attachments.map((file) => <Tag key={file.id} closable={!busy} onClose={() => removeMaterial(file.id)} icon={file.kind === "image" ? <ImageIcon size={11} /> : <FileText size={11} />} color={file.status === "ready" ? undefined : "warning"}>{file.name}{file.pages?.length ? ` · 视觉页 ${file.pages.length}/${file.pageCount || file.pages.length}` : ""}{file.status === "unsupported" ? " · 无法解析" : file.status === "too-large" ? " · 文件过大" : file.status === "empty" ? " · 未提取到文字" : ""}</Tag>)}</div> : null}
            {readingCount ? <p className="mb-2 text-[10px]" style={{ color: theme.node.muted }} role="status">正在读取 {readingCount} 份材料，完成后可发送。</p> : null}
            <Input.TextArea aria-label="向方案助手提问" value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} autoSize={{ minRows: 2, maxRows: 5 }} placeholder="询问方案、房间搭配，或附加资料让助手分析" disabled={!ready || busy} />
            <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2"><Upload accept="image/*,.pdf,.docx,.txt,.md,.csv,.json" multiple disabled={!ready || busy} showUploadList={false} beforeUpload={(file) => { void addFile(file); return Upload.LIST_IGNORE; }}><Button type="text" size="small" icon={<Paperclip className="size-3.5" />} aria-label="添加图片或文档" title="添加图片或文档" disabled={!ready || busy}>附件</Button></Upload>
                {busy ? <Button size="small" disabled={stopping} onClick={() => { setStopping(true); controllerRef.current?.abort(); }}>停止</Button>
                    : <Button type="primary" size="small" htmlType="submit" icon={<ArrowUp className="size-3.5" />} aria-label="发送问题" disabled={!ready || !sessionReady || readingCount > 0 || (!draft.trim() && !attachments.some((file) => file.status === "ready"))}>发送</Button>}
            </div>
        </form>
    </section>;
}

function AssistantAnalysisView({ analysis, theme, disabled, roomName, onApplyPrompt, onPromptChange }: { analysis: InteriorAssistantAnalysis; theme: CanvasTheme; disabled: boolean; roomName?: string; onApplyPrompt: () => void; onPromptChange: (prompt: string) => void }) {
    return <div className="mt-2 space-y-2">
        {analysis.summary ? <p className="border-l-2 pl-2 font-medium" style={{ borderColor: theme.node.activeStroke }}>{analysis.summary}</p> : null}
        {analysis.prompt !== undefined ? <div className="border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
            <p className="mb-1 font-medium">建议加入生图提示词</p>
            <Input.TextArea aria-label="助手建议的生图提示词" value={analysis.prompt} onChange={(event) => onPromptChange(event.target.value)} autoSize={{ minRows: 3, maxRows: 8 }} />
            {roomName ? <Button className="mt-1" size="small" disabled={disabled || !analysis.prompt.trim()} onClick={onApplyPrompt}>应用到「{roomName}」</Button> : null}
        </div> : null}
        {analysis.findings.map((finding, index) => <div key={`${finding.category}:${finding.title}:${index}`} className="border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
            <div className="flex flex-wrap items-center gap-x-1.5"><span className="font-medium">{finding.title}</span><span style={{ color: finding.priority === "risk" ? "#dc2626" : finding.priority === "warning" ? "#d97706" : theme.node.muted }}>{finding.priority === "risk" ? "风险" : finding.priority === "warning" ? "注意" : finding.category}</span></div>
            <p className="mt-0.5" style={{ color: theme.node.muted }}>{finding.detail}</p>
            {finding.roomName || finding.assetName ? <p className="mt-0.5 text-[10px]" style={{ color: theme.node.muted }}>{[finding.roomName, finding.assetName].filter(Boolean).join(" · ")}</p> : null}
        </div>)}
        {analysis.nextSteps.length ? <div className="border-t pt-2" style={{ borderColor: theme.toolbar.border }}><p className="mb-1 font-medium">建议下一步</p><ol className="list-decimal space-y-0.5 pl-4" style={{ color: theme.node.muted }}>{analysis.nextSteps.map((step, index) => <li key={`${index}:${step}`}>{step}</li>)}</ol></div> : null}
    </div>;
}

function AssistantClarificationView({ clarification, theme, disabled, onReply }: { clarification: InteriorAssistantClarification; theme: CanvasTheme; disabled: boolean; onReply: (answer: string) => void }) {
    const [answer, setAnswer] = useState("");
    return <div className="mt-3 min-w-0 border-t pt-2" style={{ borderColor: theme.toolbar.border }}>
        <p className="font-medium">{clarification.question}</p>
        <div className="mt-2 space-y-1">{clarification.options.map((option, index) => <button key={index} type="button" disabled={disabled} className="block w-full min-w-0 rounded px-2 py-2 text-left transition hover:bg-black/5 disabled:opacity-50 dark:hover:bg-white/10" onClick={() => onReply(`${option.label}${option.description ? `；${option.description}` : ""}`)}>
            <span className="block font-medium">{option.label}{option.recommended ? "（推荐）" : ""}</span>
            {option.description ? <span className="mt-0.5 block" style={{ color: theme.node.muted }}>{option.description}</span> : null}
        </button>)}</div>
        <form className="mt-2 space-y-1" onSubmit={(event) => { event.preventDefault(); if (answer.trim() && !disabled) onReply(answer.trim()); }}>
            <Input.TextArea aria-label="补充任务要求" placeholder="也可以在这里填写自己的数量、风格或其他要求" value={answer} disabled={disabled} onChange={(event) => setAnswer(event.target.value)} autoSize={{ minRows: 2, maxRows: 5 }} />
            <Button type="text" size="small" htmlType="submit" disabled={disabled || !answer.trim()}>按补充内容继续</Button>
        </form>
    </div>;
}
