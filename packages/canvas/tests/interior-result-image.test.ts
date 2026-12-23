import { afterEach, expect, test, vi } from "vitest";
import { readInteriorResultImage } from "../../../apps/canvas-demo/src/interior-result-image";

afterEach(() => vi.unstubAllGlobals());

test.each(["blob:result", "https://images.invalid/result.png", "data:image/png;base64,aW1hZ2U="])("imports readable bytes from %s", async (url) => {
    const fetch = vi.fn().mockResolvedValue(new Response(new Blob(["image"], { type: "image/png" })));
    vi.stubGlobal("fetch", fetch);
    const signal = new AbortController().signal;
    const file = await readInteriorResultImage(url, "candidate.png", signal);
    expect(fetch).toHaveBeenCalledWith(url, { signal });
    expect(file.name).toBe("candidate.png");
    expect(file.size).toBe(5);
    expect(file.type).toBe("image/png");
});

test("rejects unreadable or empty results", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("", { status: 404 })).mockResolvedValueOnce(new Response(new Blob([]))));
    await expect(readInteriorResultImage("blob:missing", "result.png", new AbortController().signal)).rejects.toThrow("图片读取失败");
    await expect(readInteriorResultImage("blob:empty", "result.png", new AbortController().signal)).rejects.toThrow("图片为空");
});

test("cancellation after reading bytes cannot publish a file", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, blob: async () => { controller.abort(); return new Blob(["image"]); } }));
    await expect(readInteriorResultImage("blob:result", "result.png", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
});
