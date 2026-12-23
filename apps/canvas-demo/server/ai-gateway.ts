import { setTimeout as delay } from "node:timers/promises";

export type AiGatewayConfig = { baseUrl: string; apiKey: string; model: string; timeoutMs?: number; thinking?: "enabled" | "disabled"; apiKeyVariable?: string; maxAttempts?: number };

export function missingAiKeyMessage(config: AiGatewayConfig) {
    return `请在画布模块根目录的 .env.local 填写 ${config.apiKeyVariable ?? "CODEX2API_API_KEY"}。`;
}
export type AiChatAttempt = {
    attempt: number;
    elapsedMs: number;
    headersMs?: number;
    upstreamStatus?: number;
    rejection?: string;
    outcome: "ok" | "upstream-http" | "timeout" | "cancelled" | "transport-error" | "response-error";
    retrying: boolean;
};

async function describeInvalidAiRequest(response: Response) {
    const body = await response.json().catch(() => undefined) as { error?: { message?: string; code?: string }; message?: string } | undefined;
    const message = [body?.error?.message, body?.message].filter((value): value is string => typeof value === "string").join(" ");
    if (/image|图片|图像/i.test(message)) {
        if (/size|bytes|dimensions|pixels|too large|大小|体积|分辨率|像素|过大/i.test(message)) return "image-size";
        if (/format|mime|decode|base64|格式|类型|解码/i.test(message)) return "image-format";
        return "image-input";
    }
    if (/context.length|token|上下文/i.test(message)) return "context-size";
    if (/message|role|content|消息|角色/i.test(message)) return "message-format";
    const code = body?.error?.code;
    return typeof code === "string" && /^[a-z][a-z_]{0,63}$/.test(code) ? code : "invalid-request";
}

const DEFAULT_TIMEOUT_MS = 90_000;
const RETRYABLE_STATUSES = new Set([408, 429, 502, 503, 504, 524]);
const TIMEOUT_STATUSES = new Set([408, 504, 524]);

class AiTimeoutError extends Error {}

export function isAiTimeoutError(error: unknown) {
    return error instanceof AiTimeoutError
        || (error instanceof Error && "status" in error && TIMEOUT_STATUSES.has(Number(error.status)));
}

export function parseAiJsonObject(text: string): Record<string, unknown> {
    const raw = text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, "").trim();
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end < start || raw.startsWith("[")) throw new SyntaxError("AI 未返回可解析的 JSON 对象。");
    return JSON.parse(raw.slice(start, end + 1)) as Record<string, unknown>;
}

function baseUrl(value: string) { return value.replace(/\/+$/, "").replace(/\/v1$/, ""); }

export function upstreamErrorMessage(status: number) {
    if (TIMEOUT_STATUSES.has(status)) return `模型服务响应超时（${status}），本次请求未完成，请稍后重试。`;
    if ([401, 403].includes(status)) return "AI 服务鉴权失败，请检查服务端密钥或模型权限。";
    if (status === 429) return "AI 服务当前繁忙，请稍后重试。";
    return `AI 服务暂时不可用（${status}），请稍后重试。`;
}

export async function callAiChat(config: AiGatewayConfig, body: Record<string, unknown>, signal?: AbortSignal, reportAttempt?: (attempt: AiChatAttempt) => void) {
    // Never ask the upstream vision provider to fetch client-controlled remote URLs.
    for (const message of Array.isArray(body.messages) ? body.messages : []) {
        for (const part of Array.isArray(message?.content) ? message.content : []) {
            if (part?.type === "image_url" && (typeof part.image_url?.url !== "string" || !/^data:image\/(png|jpeg|webp);base64,/i.test(part.image_url.url))) throw new Error("请上传有效的本地图片");
        }
    }
    const timeoutMs = config.timeoutMs || DEFAULT_TIMEOUT_MS;
    const maxAttempts = config.maxAttempts ?? 2;
    const requestBody = JSON.stringify(config.thinking ? {
        ...body, thinking: { type: config.thinking },
        ...(config.thinking === "enabled" ? { reasoning_effort: "high" } : {}),
    } : body);
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        signal?.throwIfAborted();
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);
        const started = performance.now();
        let upstreamStatus: number | undefined;
        let rejection: string | undefined;
        let headersMs: number | undefined;
        let outcome: AiChatAttempt["outcome"] = "transport-error";
        let retrying = false;
        try {
            const response = await fetch(`${baseUrl(config.baseUrl)}/v1/chat/completions`, {
                method: "POST",
                headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
                body: requestBody,
                signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
            });
            upstreamStatus = response.status;
            headersMs = Math.round(performance.now() - started);
            if (!response.ok) {
                if (reportAttempt && (response.status === 400 || response.status === 413 || response.status === 422)) {
                    rejection = await describeInvalidAiRequest(response);
                } else await response.body?.cancel();
                const error = new Error(upstreamErrorMessage(response.status));
                (error as Error & { status?: number }).status = response.status;
                throw error;
            }
            const payload = await response.json();
            outcome = "ok";
            return payload;
        } catch (error) {
            const timedOut = error instanceof Error && error.name === "AbortError";
            const status = typeof error === "object" && error && "status" in error ? Number((error as { status?: unknown }).status) : undefined;
            outcome = signal?.aborted ? (signal.reason instanceof Error && signal.reason.name === "TimeoutError" ? "timeout" : "cancelled")
                : timedOut ? "timeout" : status !== undefined ? "upstream-http"
                    : upstreamStatus === undefined ? "transport-error" : "response-error";
            signal?.throwIfAborted();
            lastError = error;
            retrying = attempt < maxAttempts && (status !== undefined ? RETRYABLE_STATUSES.has(status) : upstreamStatus === undefined && !timedOut);
            if (!retrying) {
                if (timedOut) throw new AiTimeoutError(`AI 请求超过 ${Math.round(timeoutMs / 1000)} 秒，本次请求未完成，请稍后重试。`);
                throw error instanceof Error ? error : new Error("AI 请求失败，请稍后重试。");
            }
        } finally {
            clearTimeout(timeout);
            reportAttempt?.({ attempt, elapsedMs: Math.round(performance.now() - started), headersMs, upstreamStatus, rejection, outcome, retrying });
        }
        await delay(700 * attempt, undefined, { signal });
    }
    throw lastError instanceof Error ? lastError : new Error("AI 请求失败，请稍后重试。");
}
