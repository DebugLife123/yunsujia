import type { CanvasFurnitureCatalog, CanvasFurnitureCatalogItem } from "@infinite-canvas/core/furniture-catalog";

// One labeled sheet per search preserves all categories without uploading each thumbnail separately.
export async function createFurnitureCatalogPreview(items: CanvasFurnitureCatalogItem[], catalog: CanvasFurnitureCatalog, signal: AbortSignal) {
    const decoded = await Promise.allSettled(items.map(async (item) => {
        const bitmap = await createImageBitmap(await catalog.readImage(item, signal));
        return { item, bitmap };
    }));
    const loaded = decoded.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    try {
        signal.throwIfAborted();
        if (!loaded.length) return;
        const columns = Math.ceil(Math.sqrt(loaded.length));
        const width = Math.max(...loaded.map(({ bitmap }) => bitmap.width));
        const height = Math.max(...loaded.map(({ bitmap }) => bitmap.height));
        const captionHeight = 36;
        const canvas = document.createElement("canvas");
        canvas.width = columns * width;
        canvas.height = Math.ceil(loaded.length / columns) * (height + captionHeight);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法生成家具候选预览。");
        context.fillStyle = "white";
        context.fillRect(0, 0, canvas.width, canvas.height);
        loaded.forEach(({ item, bitmap }, index) => {
            const x = index % columns * width;
            const y = Math.floor(index / columns) * (height + captionHeight);
            context.drawImage(bitmap, x + (width - bitmap.width) / 2, y + (height - bitmap.height) / 2);
            context.fillStyle = "black";
            context.font = "13px sans-serif";
            context.fillText(`${item.id} · ${item.name}`, x + 4, y + height + 15, width - 8);
            context.fillText(item.type, x + 4, y + height + 31, width - 8);
        });
        return { dataUrl: canvas.toDataURL("image/png"), catalogIds: loaded.map(({ item }) => item.id) };
    } finally {
        loaded.forEach(({ bitmap }) => bitmap.close());
    }
}
