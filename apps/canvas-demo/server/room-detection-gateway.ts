import { randomUUID } from "node:crypto";
import type { AppearanceDraft, AppearanceRequest } from "../src/room-appearance-draft";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { callAiChat, isAiTimeoutError, missingAiKeyMessage, parseAiJsonObject, type AiChatAttempt, type AiGatewayConfig } from "./ai-gateway";
import { normalizeRoomFurniturePlan, normalizeRoomLayout, type InteriorRoomLayoutRequest } from "../src/interior-room-layout";
import { isRoomCameraValid, normalizeRoomPolygon } from "../src/room-location";
import { roomPerspectiveVersion } from "../src/room-perspective";
import { describeRoomLayoutGeometry } from "./room-layout-geometry";
import { parseFurnitureMatches, type FurnitureMatchRequest } from "../src/room-furniture-matching";
import type { CadRoomFurnitureInput, CadRoomFurnitureSuggestion } from "../src/cad-room-furniture-recognition";
import { normalizeDetectedRoomName, type InteriorRoomSuggestion, type InteriorRoomDetectionRequest, type RoomGapReviewTarget, type RoomOutlineReviewTarget, type RoomReviewResult } from "../src/interior-room-detection-ai";
const cadFurnitureSymbols: Record<CadRoomFurnitureSuggestion["symbol"], string> = {
    sofa: "沙发", chair: "椅子或凳子", bed: "床", table: "桌或几", round: "圆桌、圆几或用途未明的圆形家具", cabinet: "柜体",
};
const maxReviewImageDataUrlLength = 4 * Math.ceil(32 * 1024 * 1024 / 3) + 128;

function normalizeCadFurniture(raw: string, input: CadRoomFurnitureInput) {
    const { furniture: items } = parseAiJsonObject(raw);
    if (!Array.isArray(items)) throw new Error("AI 返回的 CAD 家具清单格式不完整。");
    const available = new Set(input.entities.map(({ id }) => id));
    const furniture: CadRoomFurnitureSuggestion[] = [];
    for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const { ids, symbol, name, front } = item as Partial<CadRoomFurnitureSuggestion>;
        if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some((id) => !available.has(id))
            || typeof symbol !== "string" || !Object.hasOwn(cadFurnitureSymbols, symbol)) continue;
        const direction = Array.isArray(front) && front.length === 2 && front.every(Number.isFinite) && Math.hypot(...front) > 0;
        furniture.push({ ids, symbol, ...(typeof name === "string" ? { name: name.trim().slice(0, 60) } : {}),
            ...(direction ? { front } : {}) });
    }
    return { furniture, skipped: items.length - furniture.length };
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
}

async function readBody<T = InteriorRoomDetectionRequest>(req: IncomingMessage) {
    const decoder = new TextDecoder();
    let body = "";
    for await (const chunk of req) body += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    body += decoder.decode();
    return JSON.parse(body) as T;
}

function responseText(payload: any) {
    const content = payload?.choices?.[0]?.message?.content;
    return Array.isArray(content) ? content.map((item: { text?: string }) => item.text || "").join("") : typeof content === "string" ? content : "";
}

const roomTypes = ["客厅", "卧室", "餐厨", "书房", "卫生间", "阳台", "玄关", "其他"];

function normalizeRoomItems(items: unknown[]) {
    return items.flatMap<InteriorRoomSuggestion>((item) => {
        if (!item || typeof item !== "object") return [];
        const room = item as { name?: unknown; type?: unknown; locationHint?: unknown; points?: unknown; outlineKind?: unknown };
        const name = typeof room.name === "string" ? normalizeDetectedRoomName(room.name) : "";
        const requestedType = typeof room.type === "string" ? room.type.trim() : "其他";
        const type = roomTypes.includes(requestedType) ? requestedType : "其他";
        const locationHint = typeof room.locationHint === "string" ? room.locationHint.trim() : "";
        const points = normalizeRoomPolygon(room.points);
        const outlineKind = room.outlineKind === "polygon" || room.outlineKind === "rectangle" || room.outlineKind === "uncertain" ? room.outlineKind : undefined;
        return name ? [{ name, type, brief: "", locationHint, points, outlineKind }] : [];
    });
}

function reviewTargets(items: unknown) {
    if (!Array.isArray(items) || !items.length || items.length > 3) return [];
    return items.flatMap((item: Partial<RoomOutlineReviewTarget> | null) => {
        if (!item || typeof item.index !== "number" || !Number.isSafeInteger(item.index) || item.index < 0
            || typeof item.name !== "string" || typeof item.imageDataUrl !== "string"
            || !item.imageDataUrl.startsWith("data:image/jpeg;base64,") || item.imageDataUrl.length > maxReviewImageDataUrlLength
            || !Array.isArray(item.points) || item.points.length > 32) return [];
        const points = normalizeRoomPolygon(item.points);
        if (!points) return [];
        const neighbors = Array.isArray(item.neighbors) ? item.neighbors.slice(0, 4).flatMap((neighbor) => {
            if (!neighbor || typeof neighbor.name !== "string" || !Array.isArray(neighbor.points) || neighbor.points.length > 32
                || !neighbor.points.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y))) return [];
            return [{ index: neighbor.index, name: neighbor.name.slice(0, 80), points: neighbor.points.map(({ x, y }) => ({ x, y })) }];
        }) : [];
        return [{ index: item.index, name: item.name.slice(0, 80), imageDataUrl: item.imageDataUrl, points, neighbors }];
    });
}

function reviewPoint(point: unknown): point is RoomGapReviewTarget["point"] {
    if (!point || typeof point !== "object") return false;
    const { x, y } = point as RoomGapReviewTarget["point"];
    return [x, y].every((value) => Number.isFinite(value) && value >= 0 && value <= 1);
}

function reviewGaps(items: unknown): RoomGapReviewTarget[] {
    if (!Array.isArray(items) || items.length > 3) return [];
    return items.filter((item): item is RoomGapReviewTarget => Number.isSafeInteger(item?.index) && item.index >= 0
        && typeof item.imageDataUrl === "string" && item.imageDataUrl.startsWith("data:image/jpeg;base64,")
        && item.imageDataUrl.length <= maxReviewImageDataUrlLength && reviewPoint(item.point));
}

function outlineLabel(value: unknown): NonNullable<RoomReviewResult["outlines"]>[number]["label"] {
    if (!value || typeof value !== "object") return;
    const { name, type, point } = value as { name?: unknown; type?: unknown; point?: unknown };
    const title = typeof name === "string" ? normalizeDetectedRoomName(name) : "";
    if (title.length < 2 || title.length > 24 || !reviewPoint(point) || /^(淋浴|外机位|空调外机|设备位)$/.test(title)) return;
    return { name: title, point, type: typeof type === "string" && roomTypes.includes(type) ? type : "其他" };
}

type RecognitionDetail = "original" | "high";
type RecognitionContent = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string; detail: RecognitionDetail } };
type RecognitionAttempt = AiChatAttempt & { pass: "primary" | "fallback"; model: string };

export function createRoomDetectionGateway(config: AiGatewayConfig, recognitionConfig: AiGatewayConfig & { timeoutMs: number; relay?: boolean; reviewModel?: string; layoutTimeoutMs?: number }): Plugin {
    const recognitionTimeoutMs = recognitionConfig.timeoutMs;
    const layoutConfig = { ...config, timeoutMs: recognitionConfig.layoutTimeoutMs ?? config.timeoutMs };
    const recognize = async (stage: "detection" | "review",
        content: (detail: RecognitionDetail, compact: boolean) => RecognitionContent[],
        signal: AbortSignal, log: (event: string, fields: Record<string, unknown>) => void,
        observe?: (attempt: RecognitionAttempt) => void) => {
        const run = (pass: RecognitionAttempt["pass"], options: AiGatewayConfig, detail: RecognitionDetail) => {
            log("upstream-request", { pass, model: options.model, thinking: options.thinking, detail, timeoutMs: options.timeoutMs });
            return callAiChat(options, { model: options.model, temperature: 0, messages: [{ role: "user", content: content(detail, pass === "fallback") }] },
                signal, (attempt) => {
                    const record = { ...attempt, pass, model: options.model };
                    observe?.(record);
                    log("attempt", record);
                });
        };
        const model = stage === "detection" ? recognitionConfig.model : recognitionConfig.reviewModel || recognitionConfig.model;
        const deepseek = /deepseek/i.test(model);
        const detail = deepseek && (recognitionConfig.thinking === "enabled" || recognitionConfig.relay) ? "original" : "high";
        // A crop is optional once the whole-plan candidates exist. Leave retry to the per-room cache.
        if (stage === "review") return run("primary", {
            ...recognitionConfig, model, maxAttempts: 1, timeoutMs: Math.min(20_000, recognitionTimeoutMs),
            thinking: deepseek ? "disabled" : undefined,
        }, detail);
        if (!recognitionConfig.relay) return run("primary", {
            ...recognitionConfig, model, thinking: deepseek ? recognitionConfig.thinking : undefined,
        }, detail);
        // A custom detector may use the same relay's general vision model as a distinct fallback.
        const canSwitch = model !== config.model;
        const primaryTimeout = canSwitch ? Math.min(25_000, Math.floor(recognitionTimeoutMs / 2)) : Math.min(60_000, recognitionTimeoutMs);
        const primary = {
            ...recognitionConfig, model, maxAttempts: 1, timeoutMs: primaryTimeout,
            thinking: deepseek ? "disabled" as const : undefined,
        };
        try {
            return await run("primary", primary, detail);
        } catch (error) {
            signal.throwIfAborted();
            if (!canSwitch || !isAiTimeoutError(error)) throw error;
            const fallbackDeepseek = /deepseek/i.test(config.model);
            return run("fallback", {
                ...primary, model: config.model, thinking: fallbackDeepseek ? "disabled" : undefined,
                timeoutMs: Math.min(60_000, recognitionTimeoutMs - primaryTimeout),
            }, fallbackDeepseek ? "original" : "high");
        }
    };
    const install = (server: { middlewares: { use: (path: string, handler: (...args: any[]) => void) => void } }) => {
        console.info("[canvas-room-detection]", JSON.stringify({ event: "configured", detector: recognitionConfig.model,
            review: recognitionConfig.reviewModel || recognitionConfig.model,
            relayFallback: recognitionConfig.relay && config.model !== recognitionConfig.model ? config.model : undefined }));
        server.middlewares.use("/api/ai/detect-rooms", async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            if (req.method !== "POST") return next();
            const requestId = randomUUID();
            res.setHeader("X-Request-Id", requestId);
            const started = performance.now();
            const log = (event: string, fields: Record<string, unknown>) => console.info("[canvas-room-detection]", JSON.stringify({ requestId, event, ...fields }));
            if (!recognitionConfig.apiKey) {
                log("rejected", { phase: "configuration", status: 503 });
                return sendJson(res, 503, { error: missingAiKeyMessage(recognitionConfig) });
            }
            let lastAttempt: RecognitionAttempt | undefined;
            let attemptCount = 0;
            let finishReason: string | undefined;
            let phase: "request" | "vision" | "result" = "request";
            const connection = new AbortController();
            const disconnect = () => connection.abort();
            res.once("close", disconnect);
            try {
                const input = await readBody(req);
                if (typeof input?.imageDataUrl !== "string" || !input.imageDataUrl.startsWith("data:image/")) {
                    log("rejected", { phase, status: 400 });
                    return sendJson(res, 400, { error: "请先选择有效的户型图片。" });
                }
                const { imageDataUrl } = input;
                const cadLabels = Array.isArray(input.cadLabels) ? input.cadLabels.slice(0, 100).flatMap((label) => {
                    if (!label || typeof label.name !== "string" || !label.point
                        || ![label.point.x, label.point.y].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) return [];
                    return [{ name: label.name.slice(0, 24), point: [label.point.x, label.point.y].map((value) => +value.toFixed(4)) }];
                }) : [];
                const roomSchema = '只返回 JSON：{"rooms":[{"name":string,"type":"客厅"|"卧室"|"餐厨"|"书房"|"卫生间"|"阳台"|"玄关"|"其他","locationHint":string,"outlineKind":"rectangle"|"polygon"|"uncertain","points":[{"x":number,"y":number}]}]}。name 只填房名，可同名，方位只写进 locationHint。points 按全图归一化，左上 (0,0)，右下 (1,1)。';
                const cadLabelNote = cadLabels.length ? "原图房名及锚点（0 到 1） " + JSON.stringify(cadLabels) : "";
                const prompt = [
                    "识别整张户型图的房间名称、类型和范围。按墙体、门洞和用途区分区域，结合图中文字与家具符号判断房间用途。只做房间定位，家具符号用于判断用途，无需逐件盘点。标注框可帮助定位开放区域，标注线、箭头和家具符号均不是墙体。",
                    "分区从上到下、从左到右逐段检查，列全图面可辨认的空间，每处只返回一次。同类独立房间分别列出。优先核对家具明确的会客区、餐区，以及有独立边界的门厅、过厅、走廊和小房间。沙发和茶几可指示开放会客区，餐桌可指示餐区。无门或无室名的开放空间仍可按用途区分，穿过房间的正常通行空地随该房间。",
                    "交卷前检查有墙线或清楚用途的大片空白，特别是图面中部和边角。内卫与卧室分开，但同一片空间里的家具或附属陈设不能拆成多个房间。用途看不清时可用其他，范围按可见线索返回。",
                    "先读房名。房名可能是小号文字、旋转文字或竖排文字，有清楚的房名就逐字保留，包括数字、人物称谓和带“区”的名称。用门洞和内墙判断标题属于哪个空间。家具仅用于推断没有可读名称的空间。设备文字不能当成房名。重点检查窄阳台、家政间、套间内卫和入口凹位。只有墙或门明确分隔时才把同一房间拆成两间，开放功能区按原图的独立功能标注划分。",
                    "逐间从一处内墙角起沿内墙依次描边，每次转向记一个顶点。门洞沿门槛闭合，开放区沿可辨认的用途交界收尾。先判断轮廓，再写坐标。只有各墙边确实构成矩形时 outlineKind 才是 rectangle。L 形、凹位、柱位、斜墙和相邻独立房间切去的角落都按实际转折写出，outlineKind 填 polygon。边界只能粗定位时填 uncertain 并返回可用的粗范围，完全看不清时省略 points。家具摆放看起来规整，不等于房间是矩形；边界应延伸到图中可通行的地面与实际墙体或门槛，不要贴着沙发、餐桌、床、柜体等家具外缘收边，也不要只框住家具组合。",
                    "最后检查房间之间是否重叠。卧室旁有独立围合的内卫时，卧室沿内卫外侧墙转折，把内卫留给独立房间。用外围四点框住整个套间会丢掉凹角。L 形的示意顶点为 (0.1,0.1)、(0.4,0.1)、(0.4,0.2)、(0.3,0.2)、(0.3,0.4)、(0.1,0.4)。顶点按周界排列，首尾自动闭合。",
                    ...(input.source === "cad" ? [
                        "输入来自 CAD。优先沿用图中的中文房名，蓝绿色房名来自原图文字并重新描画。分别划出有清晰用途和边界的客厅、餐厅、过厅、走廊等区域，开放相连也可以分别记录。图中相机视线扇形、家具和装饰线不参与划分边界。为同层各空间返回尽量贴合可用区域且彼此不重叠的范围。",
                    ] : []),
                    cadLabelNote && `${cadLabelNote}。坐标已与当前版本对齐，名称按 CAD 原字使用，范围按锚点周围的墙和开口确定。`,
                    roomSchema,
                ].filter(Boolean).join("\n\n");
                const compactPrompt = [
                    "逐字抄写原图可读的房名，检查旋转或竖排小字，保留数字和称谓。沿墙及门槛列出独立房间、开放客餐厅、走廊和边角小空间。保留凹角、斜墙与内卫分隔。范围不清标 uncertain，各房间范围避免重叠。",
                    cadLabelNote, roomSchema,
                ].filter(Boolean).join("\n");
                const signal = AbortSignal.any([connection.signal, AbortSignal.timeout(recognitionTimeoutMs)]);
                phase = "vision";
                log("submitted", { model: recognitionConfig.model,
                    source: input.source === "cad" ? "cad" : "image", cadLabels: cadLabels.length, timeoutMs: recognitionTimeoutMs,
                    imageDataUrlBytes: Buffer.byteLength(imageDataUrl), preparationMs: Math.round(performance.now() - started) });
                const payload = await recognize("detection", (detail, compact) => [
                    { type: "text", text: compact ? compactPrompt : prompt },
                    { type: "image_url", image_url: { url: imageDataUrl, detail } },
                ], signal, log, (attempt) => {
                    lastAttempt = attempt;
                    attemptCount += 1;
                });
                finishReason = payload?.choices?.[0]?.finish_reason;
                phase = "result";
                const parsed = parseAiJsonObject(responseText(payload));
                if (!Array.isArray(parsed.rooms)) throw new Error("AI 返回的房间清单格式不完整。");
                const rooms = normalizeRoomItems(parsed.rooms);
                if (!rooms.length) throw new Error("AI 没有识别到可确认的房间。");
                const result = { rooms };
                log("completed", { elapsedMs: Math.round(performance.now() - started), attempts: attemptCount, pass: lastAttempt?.pass,
                    rooms: result.rooms.length, located: result.rooms.filter(({ points }) => !!points).length,
                    finishReason, reasoningTokens: payload?.usage?.completion_tokens_details?.reasoning_tokens,
                    roomsWithMoreThanFourPoints: result.rooms.filter(({ points }) => points && points.length > 4).length });
                sendJson(res, 200, result);
            } catch (error) {
                const overallTimeout = error instanceof Error && error.name === "TimeoutError";
                const timeout = overallTimeout || isAiTimeoutError(error);
                const elapsedMs = Math.round(performance.now() - started);
                log(connection.signal.aborted ? "cancelled" : "failed", { phase, elapsedMs,
                    attempts: attemptCount, pass: lastAttempt?.pass, outcome: lastAttempt?.outcome, upstreamStatus: lastAttempt?.upstreamStatus, overallTimeout, finishReason });
                if (connection.signal.aborted) return;
                let message = error instanceof Error ? error.message : "户型房间识别失败，请稍后重试。";
                if (timeout && recognitionConfig.relay) {
                    const status = lastAttempt?.outcome === "upstream-http" ? `中转返回 HTTP ${lastAttempt.upstreamStatus}`
                        : lastAttempt?.headersMs === undefined ? "等待中转响应头超时" : "读取中转结果超时";
                    const route = lastAttempt?.pass === "fallback" ? `${recognitionConfig.model} → ${lastAttempt.model}` : recognitionConfig.model;
                    message = `整图识别已等待 ${Math.round(elapsedMs / 1000)} 秒（${route}）。${status}，可重试房间识别。`;
                } else if (!overallTimeout && timeout && lastAttempt?.outcome === "upstream-http") {
                    message = `上游视觉服务返回 HTTP ${lastAttempt.upstreamStatus}，本次房间识别超时。`;
                } else if (timeout) {
                    const stage = lastAttempt?.upstreamStatus === 200 ? "已收到上游响应头，识别结果尚未读完。" : "";
                    message = `本机识别网关等待视觉服务超时（上限 ${Math.round(recognitionTimeoutMs / 1000)} 秒）。${stage}`;
                }
                sendJson(res, timeout ? 504 : 502, { error: message });
            } finally {
                res.off("close", disconnect);
            }
        });
        server.middlewares.use("/api/ai/refine-room-outlines", async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            if (req.method !== "POST") return next();
            if (!recognitionConfig.apiKey) return sendJson(res, 503, { error: missingAiKeyMessage(recognitionConfig) });
            const requestId = randomUUID();
            res.setHeader("X-Request-Id", requestId);
            const started = performance.now();
            const log = (event: string, fields: Record<string, unknown>) => console.info("[canvas-room-outline-review]", JSON.stringify({ requestId, event, ...fields }));
            const connection = new AbortController();
            const disconnect = () => connection.abort();
            res.once("close", disconnect);
            try {
                const input = await readBody<{ targets?: unknown; gaps?: unknown }>(req);
                const targets = reviewTargets(input?.targets);
                const gaps = reviewGaps(input?.gaps);
                const crops = targets.length ? targets : gaps;
                if (!crops.length) return sendJson(res, 400, { error: "没有可复核的房间或区域。" });
                const prompt = targets.length ? [
                    "逐张读取原始局部图。每图独立归一化，左上 (0,0)，右下 (1,1)。points 和 name 只定位首轮候选。找到对应室名或室内点后，从真实内墙角重新绕行一周，每次墙线转折都给顶点。核对门侧凹位、套内卫浴切角、外墙凸位和斜边。开敞边沿通行或用途交界闭合；柜边、尺寸线和图框不参与描边。",
                    "检查旋转、竖排小字。能读到该空间内的完整房名就逐字填 label.name，连同原字中心点及类别返回。设备、柜体或淋浴文字不充作房名。房名清晰、边界不清时可仅返回 label。看不清就省略 label。",
                    "沿墙内侧或门槛复核凹角、斜墙和套内独立卫生间。家具边、视线和门扇弧线均不构成墙体。边界应包括家具周围属于房间的通行地面，不要按家具占地裁成矩形。有据可改时返回按周界排列的 3 到 32 个顶点，裁图边缘截断墙时省略轮廓。",
                    "若只是台盆等设备且无独立区域，返回 fixtureOnly:true；有清晰独立干区时保留。若与某邻居是同一空间且墙线和门洞均支持，返回 duplicateOf 为邻居 index。相邻同名独立空间仍分别返回。",
                    '只输出 JSON。{"outlines":[{"index":0,"label":{"name":"原房名","type":"卧室","point":{"x":0.4,"y":0.5}},"points":[...]}]}。可选字段 fixtureOnly、duplicateOf。',
                ] : [
                    "每张局部图复核一个疑似遗漏区域。橙色圆圈及 point 定位待检查区域。该处有独立实际空间或清楚标注的开放功能区时，沿墙与门槛给出轮廓。跳过墙体缝隙、室外留白和已知房间的边角。裁图边缘截断空间时跳过。",
                    "有可读房名就逐字抄写，留意旋转及竖排小字。各图独立归一化，左上 (0,0)，右下 (1,1)。每张最多新增一个有依据的区域。",
                    '只输出 JSON。{"additions":[{"index":0,"name":"家政间","type":"其他","points":[{"x":0.1,"y":0.2}]}]}。points 至少三个顶点，沿周界排列。',
                ];
                const content = (detail: RecognitionDetail, compact: boolean): RecognitionContent[] => [
                    { type: "text", text: [...(compact && targets.length ? [
                        "按局部图墙线、开口与独立功能区重新描出目标房间的多边形，保留凹角、斜墙、门侧延伸。可读房名附 label 和原字中心点，无法确定的字段省略。",
                        ...prompt.slice(-2),
                    ] : prompt), `每条结果照抄对应输入的 index。房名正文可以同名。类型选用 ${roomTypes.join("、")}。`].join("\n") },
                    ...crops.flatMap(({ imageDataUrl, ...crop }): RecognitionContent[] => [
                        { type: "text", text: JSON.stringify(crop) },
                        { type: "image_url", image_url: { url: imageDataUrl, detail } },
                    ]),
                ];
                const signal = AbortSignal.any([connection.signal, AbortSignal.timeout(recognitionTimeoutMs)]);
                log("submitted", { model: recognitionConfig.reviewModel || recognitionConfig.model, timeoutMs: recognitionTimeoutMs, targets: targets.length, gaps: gaps.length,
                    imageDataUrlBytes: crops.reduce((bytes, target) => bytes + Buffer.byteLength(target.imageDataUrl), 0) });
                const payload = await recognize("review", content, signal, log);
                const { outlines, additions } = parseAiJsonObject(responseText(payload));
                const ids = new Set(crops.map(({ index }) => index));
                const refined = targets.length && Array.isArray(outlines) ? outlines.flatMap((item) => {
                    if (!item || !ids.has(item.index)) return [];
                    const points = Array.isArray(item.points) && item.points.length <= 32 ? normalizeRoomPolygon(item.points) : undefined;
                    const label = outlineLabel(item.label);
                    const target = targets.find((entry) => entry.index === item.index);
                    const duplicateOf = target?.neighbors.find((neighbor) => Number.isSafeInteger(item.duplicateOf) && neighbor.index === item.duplicateOf)?.index;
                    const fixtureOnly = item.fixtureOnly === true && /^(洗手台|洗手盆|台盆|水槽|马桶|洗衣机|冰箱)$/.test(target?.name ?? "");
                    if (!points && !label && !fixtureOnly && duplicateOf === undefined) return [];
                    ids.delete(item.index);
                    return [{ index: item.index, points, label, duplicateOf, fixtureOnly }];
                }) : [];
                const missing = !targets.length && Array.isArray(additions) ? additions.flatMap((item) => {
                    if (!item || !ids.has(item.index)) return [];
                    const [room] = normalizeRoomItems([item]);
                    if (!room?.points) return [];
                    ids.delete(item.index);
                    return [{ ...room, index: item.index }];
                }) : [];
                log("completed", { targets: targets.length, gaps: gaps.length, outlines: refined.filter(({ points }) => points).length,
                    labels: refined.filter(({ label }) => label).length, additions: missing.length,
                    reasoningTokens: payload?.usage?.completion_tokens_details?.reasoning_tokens, elapsedMs: Math.round(performance.now() - started) });
                sendJson(res, 200, { outlines: refined, additions: missing } satisfies RoomReviewResult);
            } catch (error) {
                if (connection.signal.aborted) return;
                const timeout = isAiTimeoutError(error) || (error instanceof Error && error.name === "TimeoutError");
                log("failed", { timeout, elapsedMs: Math.round(performance.now() - started) });
                sendJson(res, timeout ? 504 : 502, { error: "房间轮廓复核未完成。" });
            } finally {
                res.off("close", disconnect);
            }
        });
        server.middlewares.use("/api/ai/room-furniture-appearance", async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            if (req.method !== "POST") return next();
            if (!config.apiKey) return sendJson(res, 503, { error: missingAiKeyMessage(config) });
            const controller = new AbortController();
            const disconnect = () => controller.abort();
            res.once("close", disconnect);
            try {
                const input = await readBody<AppearanceRequest>(req);
                if (!Array.isArray(input?.items) || !input.items.length || input.items.length > 128 || typeof input.requirements !== "string"
                    || input.items.some((i) => !i || !/^F\d+$/.test(i.id) || typeof i.name !== "string" || typeof i.shape !== "string")) {
                    return sendJson(res, 400, { error: "请提供已标号的家具和房间要求。" });
                }
                const result = await callAiChat({ ...config, timeoutMs: 18000, maxAttempts: 1, thinking: /deepseek/i.test(config.model) ? "disabled" : undefined }, {
                    model: config.model, messages: [
                        { role: "system", content: '你是室内家具设计师。按房间要求为清单每件家具拟定一句简短中文外观，只写颜色、材料及可见部件。保留已知形状、扶手等特征，同组同类家具款式协调。不要写摆位、朝向、房屋结构、尺寸或新增家具。款式是设计建议。返回 {"drafts":[{"id":"原编号","name":"原名称","description":"外观短句"}]}。' },
                        { role: "user", content: JSON.stringify({ requirements: input.requirements.slice(0, 4000),
                            items: input.items.map(({ id, name, shape }) => ({ id, name: name.slice(0, 120), shape: shape.slice(0, 120) })) }) },
                    ],
                }, controller.signal);
                const { drafts } = parseAiJsonObject(responseText(result));
                const checked = input.items.flatMap(({ id, name }) => {
                    const rows = Array.isArray(drafts) ? drafts.filter((d) => d?.id === id && d?.name === name && typeof d.description === "string") : [];
                    const description = rows.length === 1 ? rows[0].description.trim() : "";
                    return description && description.length <= 160 && !/[\r\n]|\b[FDW]\d+\b/.test(description) ? [{ id, name, description } satisfies AppearanceDraft] : [];
                });
                sendJson(res, 200, { drafts: checked });
            } catch {
                if (!controller.signal.aborted) sendJson(res, 502, { error: "未取得家具外观草案。" });
            } finally {
                res.off("close", disconnect);
            }
        });
        server.middlewares.use("/api/ai/analyze-room-layout", async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            if (req.method !== "POST") return next();
            const requestId = randomUUID();
            const started = performance.now();
            const log = (event: string, fields: Record<string, unknown>) => console.info("[canvas-room-layout]", JSON.stringify({ requestId, event, ...fields }));
            res.setHeader("X-Request-Id", requestId);
            if (!config.apiKey) return sendJson(res, 503, { error: missingAiKeyMessage(config) });
            const connection = new AbortController();
            const disconnect = () => connection.abort();
            res.once("close", disconnect);
            let lastAttempt: AiChatAttempt | undefined;
            let phase: "request" | "vision" | "result" = "request";
            try {
                const input = await readBody<InteriorRoomLayoutRequest>(req);
                const outline = normalizeRoomPolygon(input?.points);
                if (typeof input?.imageDataUrl !== "string" || !input.imageDataUrl.startsWith("data:image/")
                    || typeof input.roomName !== "string" || !input.roomName.trim() || typeof input.roomType !== "string" || !input.roomType.trim()
                    || !outline || (input.imageAspect !== undefined && (!Number.isFinite(input.imageAspect) || input.imageAspect <= 0))
                    || (input.camera !== undefined && !isRoomCameraValid(input.camera))) return sendJson(res, 400, { error: "请提供有效的户型图、房间位置和拍摄方向（如已标注）。" });
                const sampleKinds = new Set(["solid", "continuous-floor", "rails", "casework", "round", "swing", "panel-face", "seat-outline", "screen-strip", "angled-chair", "box"]);
                const edgeSamples = !input.cadCrop && Array.isArray(input.edgeSamples) ? input.edgeSamples.slice(0, 64).filter((entry) =>
                    sampleKinds.has(entry?.kind)
                    && isRoomCameraValid({ start: entry.from, end: entry.to, origin: "manual" })) : [];
                let manualFurniturePlan;
                if (input.preserveFurniturePlan === true) {
                    try { manualFurniturePlan = normalizeRoomFurniturePlan(input.furniturePlan); }
                    catch (error) { return sendJson(res, 400, { error: error instanceof Error ? error.message : "请补全当前家具清单后重试。" }); }
                }
                const repaintLayout = typeof input.furnitureFocus === "string";
                const furnitureFocus = repaintLayout ? input.furnitureFocus?.trim().slice(0, 200) : "";
                // A coordinate list of partial detections biases the vision pass toward
                // copying those few boxes. Keep measurements for independent validation.
                const checks = new Set(edgeSamples.map(s => s.kind));
                const roomLabel = input.roomName + " " + input.roomType;
                const kitchen = /厨|茶水|餐厅|kitchen|pantry/i.test(roomLabel);
                const bathroom = /卫|浴|洗手|洗漱|盥洗|厕所|干区|湿区|淋浴|bath|toilet|washroom|\bwc\b/i.test(roomLabel);
                const prompt = [
                    `读取「${input.roomName}」（${input.roomType}）的${input.cadCrop ? " DXF 局部" : "平面图局部"}。以输入图片为坐标范围。左上 (0,0)，右下 (1,1)，x 向右，y 向下。目标多边形：${JSON.stringify(outline)}。`,
                    "沿选区每条边检查原图。以实体双线、墙厚或填充的内沿记 wall，按墙角与洞口切段。地面跨界连续、通往另一空间的跨度记 open。选区线、尺寸线、家具边和视线扇形不作墙。",
                    ...(checks.has("rails") ? ["沿平行窗框取完整窗洞，转角窗两边分列。"] : []),
                    ...(checks.has("swing") ? ["有门扇和开合弧的洞口即使地面连续也记 door。"] : []),
                    ...(checks.has("panel-face") || checks.has("casework") ? ["核对沿墙柜体进深、柜门分格、挂衣杆及柜后实墙。柜体前沿不作墙。"] : []),
                    ...(checks.has("screen-strip") ? ["检查沙发对面是否有独立薄屏和下方通长柜，确认后分列 tv 和 tv-console。视线虚线不能证明电视。"] : []),
                    ...(checks.size ? ["从四周到房间中央逐件核对，斜放家具按真实角度描四角。桌面小物和承托它的桌子分列，别漏掉桌子。"] : []),
                    input.includePerspective ? "开口后可见的周边墙窗按原坐标另列，保持与选区边的距离。" : "仅记录目标房间边缘。",
                    "门窗的 from、to 均取同一段墙上断口的两端。先找门框缺口，再用铰点和开合弧或滑轨验证 door。开启后的门扇可贴到另一面墙，贴墙处不另开门。没有断口的柜门、椅背不计。",
                    "断口内连续平行窗框线记 window。仅当图上明确标注落地窗、落地玻璃、无窗台或窗台高度为零时记 glazing，并在这条边的 glazingLabel 字段逐字抄录证据。窗宽、相邻阳台或房间用途不能推断窗高。",
                    "逐件描出选区内家具的完整占地，包含机位后方与被挡物体。visibleName 用图上可核实的品类，不按房间名补齐家具。独立台面即使相叠也分开，双线描边算一件。椭圆用 ellipse 和沿主轴的外接矩形四角。整柜含层板、马桶含水箱各算一件。",
                    ...(kitchen ? ["沿墙追踪地柜（low-cabinet）的台面内沿和贴墙外沿，L、U 形保留转角和凹口，断开的分段描。槽、灶下方仍有台面时须画出完整地柜。台面上的重叠矩形不算餐桌。水槽、灶台各记 other，仅描槽沿和灶具外框。冰箱（tall-cabinet）须有文字或独立门体依据。"] : []),
                    ...(bathroom ? ["洗手台柜（low-cabinet）和台盆（other）分列柜体与盆沿。马桶含水箱、浴缸、淋浴玻璃隔断各记 other。沿玻璃细线逐段描窄条，保留斜切和转角，勿圈整块淋浴区或贴到外墙。"] : []),
                    ...(kitchen || bathroom ? ["复查外墙厚度内的平行细线窗框，窗下的柜体不遮断窗洞。柱角短边不作门。灶眼、水龙头、排水口不单列。"] : []),
                    ...(kitchen || bathroom ? ["设备须填写 visibleName。可辨背面的设备使用 polygon，backEdge 取背面边，马桶取水箱一侧。方向看不清时省略。"] : []),
                    "按实际座面逐个数椅子，空隙不补椅。单把工作椅正对桌面并有工位特征时记书桌（table），按桌面外框全宽取点。台面内可辨灯罩、灯座或灯臂组合时把台灯（other）单列在桌面原位，孤立圆圈不推断用途。餐桌须有就餐依据，长方桌用途不明时记长桌。",
                    "rug 须有独立于家具的地毯轮廓，不按桌椅组合包围框估计。沿墙有柜深和分格的长柜先按柜体识别。只有明确电视柜文字或对应电视屏证据时用 tv-console。电视（tv）需独立证据，tvEvidence 用 label 表示电视文字，screen 表示薄屏轮廓，其余物件省略该字段。",
                    ...(repaintLayout ? [
                        "本次只为局部重绘读取平面摆位。遇到键盘符号、琴凳、带梯子的上下铺、餐边柜等具体家具，逐件按真实占地勾出，特别注意扶梯和琴凳的位置。用最接近的 kind，并在可选 visibleName 填写图上能确认的具体家具名称。名称与造型必须有图面依据。",
                        furnitureFocus ? `设计师希望重点核对的家具名称资料为 ${JSON.stringify(furnitureFocus)}。仅用作图面分类线索，逐件核对占地，没有读到的项目省略位置。` : "",
                    ] : []),
                    "沙发含靠背和扶手外缘，仅凭清晰坐面分段按序给 seatCenters，靠垫和装饰缝不算座位。椅、沙发仅在可辨时给 armrests 和靠背外边 backEdge，核对其与桌子和墙的关系。",
                    "有靠背的普通椅记 chair。仅根据独立座面和相邻吧台认定 bar-stool，同时描出相关 bar-counter（可在选区外）。圆凳按圆形座面外接框，普通单凳记 stool。其余用途不明的物体记 other。",
                    input.designDirection?.trim() ? `设计方向为「${input.designDirection.trim().slice(0, 1200)}」。对已识别家具一并拟定简短外观建议，只填写 appearanceSuggestion，写颜色、材质和可见构造。黑白户型不能证明既有家具颜色或材质，建议须明确属于设计建议，不改变家具类别、数量、位置或轮廓。` : "",
                    ...(manualFurniturePlan && !input.camera ? [`已有设计师家具清单，选机位时参考这些物件：${JSON.stringify(manualFurniturePlan)}。`] : []),
                    input.camera
                        ? input.cadCrop ? `采用已指定机位 ${JSON.stringify(input.camera)}，输出中省略 camera。` : "已有机位，输出中省略 camera。"
                        : repaintLayout ? "本次省略 camera。"
                            : "返回一个机位。只有明确的拍摄箭头才读取箭尾与箭尖并标为 plan。否则从入口附近或房内可站立的空地沿横轴或纵轴朝室内取景，标为 ai。视线不要穿过墙体，站点避开家具。",
                    '只返回 JSON：{"boundaries":[{"kind":"wall"|"window"|"glazing"|"door"|"open","from":点,"to":点,"glazingLabel":"可见的落地窗或零窗台原文"}],"furniture":[{"kind":"sofa"|"chair"|"stool"|"bar-stool"|"bar-counter"|"bed"|"table"|"coffee-table"|"side-table"|"tv"|"tv-console"|"low-cabinet"|"tall-cabinet"|"rug"|"other","shape":"ellipse"|"polygon","footprint":[点,点,...],"backEdge":整数,"seatCenters":[点,...],"armrests":布尔值,"visibleName":字符串,"appearanceSuggestion":字符串}],"camera":{"start":点,"end":点,"origin":"plan"|"ai"}}。点为 {"x":number,"y":number}，归一化到 0–1，最多保留三位小数。轮廓按边界顺序给点，末尾不重复首点。appearanceSuggestion 仅设计方向存在时填写，且只能是外观建议。glazingLabel 只在原图有明确依据时填写，其余可选字段均可省略。backEdge 为靠背或设备背面边的起点索引（从 0 开始），终点为下一顶点。无可确认结果的列表返回 []。',
                ].join("\n\n");
                phase = "vision";
                log("submitted", { model: config.model, scope: input.cadCrop ? "cad-crop" : input.imageScope ?? "legacy", imageDataUrlBytes: Buffer.byteLength(input.imageDataUrl),
                    fixedCamera: Boolean(input.camera), perspective: input.includePerspective === true, preparationMs: Math.round(performance.now() - started) });
                const payload = await callAiChat(layoutConfig, { model: layoutConfig.model, temperature: 0, messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: input.imageDataUrl, detail: "high" } }] }] }, connection.signal, (attempt) => {
                    lastAttempt = attempt;
                    log("attempt", attempt);
                });
                phase = "result";
                const parsed = parseAiJsonObject(responseText(payload));
                const proposedCamera = parsed.camera && typeof parsed.camera === "object" ? parsed.camera as Record<string, unknown> : undefined;
                // Repaint consumes only the plan-space descriptions. Its image retains the source view.
                const layoutOnlyCamera = repaintLayout ? { start: { x: 0.5, y: 0.5 }, end: { x: 0.5, y: 0.25 }, origin: "ai" } : undefined;
                const { camera } = normalizeRoomLayout({ furniturePlan: [], camera: input.camera ?? layoutOnlyCamera ?? (proposedCamera && {
                    ...proposedCamera, origin: proposedCamera.origin === "plan" ? "plan" : "ai",
                }) });
                const { perspective, ...layout } = describeRoomLayoutGeometry(parsed, outline, camera, input.imageAspect, edgeSamples);
                const result = normalizeRoomLayout({ ...layout, camera,
                    ...(manualFurniturePlan ? { furniturePlan: manualFurniturePlan } : {}),
                    ...(input.includePerspective === true ? { perspective, perspectiveVersion: roomPerspectiveVersion } : {}),
                });
                log("completed", { elapsedMs: Math.round(performance.now() - started), furnitureEntries: result.furniturePlan.length,
                    boundarySegments: perspective.boundaries.length,
                    wallSegments: perspective.boundaries.filter(({ kind }) => kind === "wall").length,
                    solidSamples: edgeSamples.filter(({ kind }) => kind === "solid").length,
                    furnitureFootprints: perspective.furniture.length });
                sendJson(res, 200, result);
            } catch (error) {
                const timeout = isAiTimeoutError(error);
                log(connection.signal.aborted ? "cancelled" : "failed", { phase, timeout, elapsedMs: Math.round(performance.now() - started),
                    upstreamStatus: lastAttempt?.upstreamStatus, outcome: lastAttempt?.outcome });
                if (connection.signal.aborted) return;
                const message = timeout && lastAttempt?.outcome === "timeout"
                    ? `视觉布局分析等待超时，${lastAttempt.headersMs === undefined ? "尚未收到上游响应头" : "已收到上游响应头，结果尚未读完"}。`
                    : error instanceof Error ? error.message : "房间家具与机位分析失败，请重试。";
                sendJson(res, timeout ? 504 : 502, { error: message });
            } finally {
                res.off("close", disconnect);
            }
        });
        server.middlewares.use("/api/ai/recognize-cad-room-furniture", async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            if (req.method !== "POST") return next();
            if (!config.apiKey) return sendJson(res, 503, { error: missingAiKeyMessage(config) });
            const connection = new AbortController();
            const disconnect = () => connection.abort();
            res.once("close", disconnect);
            try {
                const input = await readBody<CadRoomFurnitureInput>(req);
                const hasNumbers = (value: unknown, length: number) =>
                    Array.isArray(value) && value.length === length && value.every(Number.isFinite);
                if (!input || typeof input.imageDataUrl !== "string" || !input.imageDataUrl.startsWith("data:image/png;base64,")
                    || typeof input.roomName !== "string" || typeof input.roomType !== "string"
                    || !Array.isArray(input.boundary) || input.boundary.length < 3 || input.boundary.some((point) => !hasNumbers(point, 2))
                    || !Array.isArray(input.entities) || !input.entities.length || input.entities.length > 900
                    || input.entities.some((entity) => !entity || !Number.isInteger(entity.id) || typeof entity.type !== "string"
                        || typeof entity.layer !== "string" || !hasNumbers(entity.bounds, 4)
                        || (entity.vertices !== undefined && (!Array.isArray(entity.vertices) || entity.vertices.some((point) => !hasNumbers(point, 2)))))
                    || new Set(input.entities.map(({ id }) => id)).size !== input.entities.length) {
                    return sendJson(res, 400, { error: "请提供当前房间的 CAD 局部线稿和有效编号的图元。" });
                }
                const rules = [
                    "从 CAD 顶视图中逐件识别蓝色虚线范围内的家具，并返回构成每件家具的图元编号。绿色为已有的图元关联，跳过其对应对象。黑色是原图图元，图上的棕色数字标出部分轮廓与图块在表中的编号。蓝色虚线仅指示房间范围。",
                    "图像与表格坐标一一对应，单位是图片像素，左上为原点，X 向右，Y 向下。bounds 是 [左,上,右,下]，vertices 是按图元原顺序给出的部分图元顶点。根据轮廓和坐标核对应使用的编号，尤其是散线家具的外边和座位线。只返回表中的编号。",
                    "每件家具用且仅用一条记录。家具块以自身编号为一件。线条散开的同一件家具可使用多条线、圆弧或多段线。同心的内外轮廓属于同一件。不同圆心且图中各自完整的相叠圆可分别计件，保留两件的各自轮廓。不要将一件家具拆成多个部件上报，也不要把相邻的两件家具拼成一件。",
                    "排除墙体、门窗、相机或视线符号、标注、通道和相邻房间家具。只返回能在图上辨认且能对应到实际编号的家具，类别有歧义的圆形可用圆形家具。名称只写能确认的家具用途，例如圆茶几、边几或圆凳。只在能从靠背、座面、床头等明确看出朝向时给出 front。",
                    '只返回 JSON 对象 {"furniture":[{"ids":[整数],"symbol":"sofa"|"chair"|"bed"|"table"|"round"|"cabinet","name":"中文名称","front":[dx,dy]}]}。每个编号只能使用一次。front 是由家具中心指向正面的图像坐标方向向量，可省略，不能填写位置或尺寸。',
                ].join("\n");
                const table = input.entities.map(({ id, type, layer, bounds, vertices, block }) =>
                    JSON.stringify([id, type, layer, bounds, vertices ?? null, block ?? null])).join("\n");
                const text = [
                    JSON.stringify({ roomName: input.roomName, roomType: input.roomType, boundary: input.boundary }),
                    "类别：" + JSON.stringify(cadFurnitureSymbols),
                    "每行按 [编号, 类型, 图层, bounds, vertices, 块名] 排列。",
                    table,
                ].join("\n");
                const payload = await callAiChat(config, { model: config.model, temperature: 0, messages: [
                    { role: "system", content: rules },
                    { role: "user", content: [{ type: "text", text }, { type: "image_url", image_url: { url: input.imageDataUrl, detail: "high" } }] },
                ] }, connection.signal);
                sendJson(res, 200, normalizeCadFurniture(responseText(payload), input));
            } catch (error) {
                if (!connection.signal.aborted) sendJson(res, isAiTimeoutError(error) ? 504 : 502,
                    { error: error instanceof Error ? error.message : "CAD 家具识别失败，请稍后重试。" });
            } finally {
                res.off("close", disconnect);
            }
        });
        server.middlewares.use("/api/ai/match-room-furniture", async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
            if (req.method !== "POST") return next();
            if (!config.apiKey) return sendJson(res, 503, { error: missingAiKeyMessage(config) });
            try {
                const input = await readBody<FurnitureMatchRequest>(req);
                const isImage = (value: unknown) => typeof value === "string" && value.startsWith("data:image/");
                if (!input || typeof input.requirements !== "string"
                    || !Array.isArray(input.furniture) || !input.furniture.length
                    || !input.furniture.every((item) => item && Number.isInteger(item.slot) && typeof item.category === "string")
                    || !Array.isArray(input.images) || !input.images.length
                    || !input.images.every((image) => image && isImage(image.dataUrl) && Array.isArray(image.products) && image.products.length
                        && image.products.every((item) => item && typeof item.id === "string" && typeof item.description === "string"
                            && (item.category === undefined || typeof item.category === "string")
                            && (item.slots === undefined || (Array.isArray(item.slots) && item.slots.every(Number.isInteger)))))
                    || (input.floorPlan !== undefined && !isImage(input.floorPlan))) {
                    return sendJson(res, 400, { error: "请提供家具清单和有效的参考图片。" });
                }
                const rules = [
                    "逐条把户型家具与提供的实物图配对。户型决定家具类别、轮廓占位、位置和朝向。参考图决定款式、颜色、材质、扶手、柜脚等外观，忽略照片中的背景与道具。明确的用户外观要求必须满足。",
                    "先检查具体品类和形状。直排与转角沙发、边几与茶几、落地与悬挂电视柜不能互换。看不清安装方式或有几个候选且无法确定时返回 missing。用户已选了同类但关键特征有明确冲突时返回 conflict 并简短说明。无需凑数、发明商品或推断尺寸。只在图片可辨认且能明确对应时返回 matched。",
                    "每项必须返回一条，不改清单。商品的 category 字段来自家具目录，可用于确认品类；仍要检查是否符合该条目的外观要求。只允许返回给定的 id。带 slots 的候选只能用于这些条目。同张图只有在布局明确使用同款时才能匹配多项。detail 在 matched 时简述图中可确认且需要保留的外观特征，其他状态简述原因。",
                    '只返回 JSON：{"matches":[{"slot":number,"status":"matched"|"missing"|"conflict","id":string,"detail":string}]}。非 matched 可省略 id。',
                ].join("\n");
                const image = (url: string) => ({ type: "image_url", image_url: { url, detail: "high" } });
                const content = [
                    { type: "text", text: JSON.stringify({ requirements: input.requirements, furniture: input.furniture }) },
                    ...(input.floorPlan ? [{ type: "text", text: "带目标房间标注的户型参考" }, image(input.floorPlan)] : []),
                    ...input.images.flatMap(({ products, dataUrl }) => [{ type: "text", text: JSON.stringify(products) }, image(dataUrl)]),
                ];
                const payload = await callAiChat(config, { model: config.model, temperature: 0, messages: [
                    { role: "system", content: rules }, { role: "user", content },
                ] });
                const parsed = parseAiJsonObject(responseText(payload));
                sendJson(res, 200, { matches: parseFurnitureMatches(parsed, input) });
            } catch (error) {
                sendJson(res, 502, { error: error instanceof Error ? error.message : "家具匹配失败，请重试。" });
            }
        });
    };
    return { name: "canvas-room-detection", configureServer: install, configurePreviewServer: install };
}
