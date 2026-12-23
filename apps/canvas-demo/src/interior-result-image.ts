export async function readInteriorResultImage(url: string, name: string, signal: AbortSignal): Promise<File> {
    signal.throwIfAborted();
    const remote = /^https?:\/\//i.test(url);
    const gatewayRetry = /^(?:https?:\/\/[^/]+)?\/api\/ai\/image-results\/[0-9a-f]{32}$/.test(url);
    let response: Response;
    let blob: Blob;
    try {
        response = await fetch(url, { signal });
        if (!response.ok) {
            if (gatewayRetry && response.status === 410) throw new Error("本次成图的下载重试地址已过期，可尝试打开原地址。");
            if (gatewayRetry && response.status === 502) throw new Error("网关仍无法下载本次成图，可稍后再试或打开原地址。");
            throw new Error(`图片读取失败（HTTP ${response.status}）。`);
        }
        blob = await response.blob();
    } catch (cause) {
        signal.throwIfAborted();
        const detail = cause instanceof TypeError ? "网络连接中断或浏览器无法访问该地址。" : cause instanceof Error ? cause.message : "图片读取失败。";
        if (gatewayRetry) throw new Error(detail, { cause });
        throw new Error(`${remote ? "网关已返回图片地址，浏览器下载失败" : `读取图片「${name}」失败`}。${detail}`, { cause });
    }
    signal.throwIfAborted();
    if (!blob.size) throw new Error("生成结果图片为空，无法保存。");
    return new File([blob], name, { type: blob.type || "image/png" });
}
