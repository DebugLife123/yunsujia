import { databaseName } from "./hosted";
import localforage from "localforage";
import type { InteriorCandidate, InteriorRefinementTarget } from "./interior-candidates";
import { readInteriorResultImage } from "./interior-result-image";

export type InteriorResultReference = { id: string; name: string; type: string; dataUrl: string };

export type PendingInteriorResult = {
    id: string;
    floorPlanId: string;
    target: InteriorRefinementTarget;
    name: string;
    sourceAssetId: string;
    result: { dataUrl: string; retryUrl?: string };
    candidate: Omit<InteriorCandidate, "assetId">;
    archive: InteriorResultReference[];
    archived: Record<string, string>;
    assetId?: string;
    image?: Blob;
};

const store = localforage.createInstance({ name: databaseName, storeName: "interior-generation-results" });
const projectPrefix = (projectId: string) => `${projectId}/`;

function pendingResultKeys(projectId: string) {
    return store.keys().then((keys) => keys.filter((key) => key.startsWith(projectPrefix(projectId))));
}

export async function loadPendingInteriorResults(projectId: string) {
    const keys = await pendingResultKeys(projectId);
    const results = await Promise.all(keys.map((key) => store.getItem<PendingInteriorResult>(key)));
    return results.filter((result): result is PendingInteriorResult => result !== null);
}

export function readPendingInteriorResult(projectId: string, id: string) {
    return store.getItem<PendingInteriorResult>(projectPrefix(projectId) + id);
}

export function savePendingInteriorResult(projectId: string, result: PendingInteriorResult) {
    return store.setItem(projectPrefix(projectId) + result.id, result);
}

export function removePendingInteriorResult(projectId: string, id: string) {
    return store.removeItem(projectPrefix(projectId) + id);
}

export async function deletePendingInteriorResults(projectId: string) {
    const keys = await pendingResultKeys(projectId);
    await Promise.all(keys.map((key) => store.removeItem(key)));
}

export function interiorResultUrl(result?: PendingInteriorResult["result"]) {
    return result && /^https?:\/\//i.test(result.dataUrl) ? result.dataUrl : undefined;
}

export async function downloadPendingInteriorResult(pending: PendingInteriorResult, signal: AbortSignal, retry: boolean) {
    const { dataUrl, retryUrl } = pending.result;
    const name = pending.name + ".png";
    signal.throwIfAborted();
    if (pending.image) return new File([pending.image], name, { type: pending.image.type });
    const download = async (url: string) => {
        const deadline = AbortSignal.timeout(65_000);
        try {
            const file = await readInteriorResultImage(url, name, AbortSignal.any([signal, deadline]));
            if (!file.type.startsWith("image/")) throw new Error("成图地址返回的内容不是图片。");
            return file;
        } catch (cause) {
            signal.throwIfAborted();
            if (deadline.aborted) throw new Error("下载本次成图超过 65 秒，请稍后再试。", { cause });
            throw cause;
        }
    };
    if (!retry || !retryUrl || retryUrl === dataUrl) return download(dataUrl);
    try {
        return await download(retryUrl);
    } catch (cause) {
        signal.throwIfAborted();
        return download(dataUrl).catch((fallback) => {
            signal.throwIfAborted();
            const detail = cause instanceof Error ? cause.message : "网关未能下载成图。";
            const original = fallback instanceof Error ? fallback.message : "原地址下载也未完成。";
            throw new Error(`${detail} ${original}`, { cause: fallback });
        });
    }
}
