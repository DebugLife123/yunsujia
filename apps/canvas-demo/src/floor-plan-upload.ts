const maxFloorPlanUploadSide = 2048;

export async function readFloorPlanUpload(url: string, signal: AbortSignal, jpegMaxSide?: number) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error("无法读取户型图，请重新选择素材后重试。");
    const original = await response.blob();
    signal.throwIfAborted();
    const image = await createImageBitmap(original).catch(() => undefined);
    if (!image) {
        signal.throwIfAborted();
        return { upload: original, original };
    }
    try {
        signal.throwIfAborted();
        const side = Math.max(image.width, image.height);
        if (!jpegMaxSide && side <= maxFloorPlanUploadSide) return { upload: original, original };

        const scale = Math.min(1, (jpegMaxSide ?? maxFloorPlanUploadSide) / side);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法准备户型图的上传副本，请重试。");
        context.imageSmoothingQuality = "high";
        if (jpegMaxSide) {
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const type = jpegMaxSide ? "image/jpeg" : ["image/jpeg", "image/webp"].includes(original.type) ? original.type : "image/png";
        const upload = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.88));
        signal.throwIfAborted();
        if (!upload) throw new Error("无法保存户型图的上传副本，请重试。");
        return { upload, original };
    } finally {
        image.close();
    }
}
