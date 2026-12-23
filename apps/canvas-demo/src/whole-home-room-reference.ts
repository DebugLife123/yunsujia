export async function createWholeHomeRoomReference(rooms: Array<{ name: string; url: string }>, signal: AbortSignal) {
    const decoded = await Promise.allSettled(rooms.map(async ({ url }) => {
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error("已采用房间效果图无法读取。");
        return createImageBitmap(await response.blob());
    }));
    try {
        signal.throwIfAborted();
        const columns = Math.ceil(Math.sqrt(rooms.length));
        const width = 384;
        const height = 288;
        const captionHeight = 30;
        const canvas = document.createElement("canvas");
        canvas.width = columns * width;
        canvas.height = Math.ceil(rooms.length / columns) * (height + captionHeight);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("无法绘制房间效果图总览。");
        context.fillStyle = "white";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.font = "18px sans-serif";
        decoded.forEach((result, index) => {
            if (result.status === "rejected") throw new Error(`无法读取${rooms[index].name}的已采用效果图。`);
            const bitmap = result.value;
            const x = (index % columns) * width;
            const y = Math.floor(index / columns) * (height + captionHeight);
            const scale = Math.min(width / bitmap.width, height / bitmap.height);
            const imageWidth = bitmap.width * scale;
            const imageHeight = bitmap.height * scale;
            context.drawImage(bitmap, x + (width - imageWidth) / 2, y + (height - imageHeight) / 2, imageWidth, imageHeight);
            context.fillStyle = "black";
            context.fillText(`${index + 1}. ${rooms[index].name}`, x + 8, y + height + 22, width - 16);
        });
        return canvas.toDataURL("image/jpeg", 0.85);
    } finally {
        for (const result of decoded) if (result.status === "fulfilled") result.value.close();
    }
}
