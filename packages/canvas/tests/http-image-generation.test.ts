import { expect, test, vi } from "vitest";
import { createCanvasHttpImageGeneration } from "../src/features/canvas/http-image-generation";
import { generateCanvasImage, type CanvasImageRequest } from "../src/features/canvas/image-generation";

const request: CanvasImageRequest = {
    projectId: "project",
    operation: "edit",
    editIntent: "fill",
    prompt: "把门换成黑色",
    settings: { model: "gateway", quality: "auto", size: "auto", background: "auto" },
    references: [
        { id: "source", name: "原图", type: "image/png", dataUrl: "data:image/png;base64,source" },
    ],
    mask: { id: "mask", name: "mask.png", type: "image/png", dataUrl: "data:image/png;base64,mask" },
};

test("sends the host-compatible edit body and returns an immediate image", async () => {
    const requestFetch = vi.fn().mockResolvedValue(Response.json({ imageUrl: "data:image/png;base64,result" }));
    const result = await createCanvasHttpImageGeneration({ fetch: requestFetch }).execute(request, new AbortController().signal);
    expect(result).toEqual({ dataUrl: "data:image/png;base64,result" });
    expect(requestFetch).toHaveBeenCalledWith("/api/ai/edit-room-image", expect.objectContaining({ method: "POST", signal: expect.any(AbortSignal) }));
    expect(JSON.parse(requestFetch.mock.calls[0][1].body)).toMatchObject({ image: request.references[0].dataUrl, mask: request.mask?.dataUrl, references: [], instruction: request.prompt, intent: "fill" });
});

test("multiple furniture references are sent in order without becoming a mask", async () => {
    const requestFetch = vi.fn().mockResolvedValue(Response.json({ imageUrl: "result" }));
    const furniture = ["chair", "table"].map((name) => ({ id: name, name, type: "image/png", dataUrl: `data:image/png;base64,${name}` }));
    await createCanvasHttpImageGeneration({ fetch: requestFetch }).execute({ ...request, mask: undefined, references: [...request.references, ...furniture] }, new AbortController().signal);
    const body = JSON.parse(requestFetch.mock.calls[0][1].body);
    expect(body.image).toBe(request.references[0].dataUrl);
    expect(body).not.toHaveProperty("mask");
    expect(body.references).toEqual(furniture.map(({ name, dataUrl }) => ({ name, dataUrl })));
});

test("an explicit mask stays separate when an edit also has a furniture reference", async () => {
    const requestFetch = vi.fn().mockResolvedValue(Response.json({ imageUrl: "result" }));
    const furniture = { id: "chair", name: "chair", type: "image/png", dataUrl: "data:image/png;base64,chair" };
    await generateCanvasImage(createCanvasHttpImageGeneration({ fetch: requestFetch }), { ...request, references: [...request.references, furniture] }, new AbortController().signal);
    expect(JSON.parse(requestFetch.mock.calls[0][1].body)).toMatchObject({ mask: request.mask?.dataUrl, references: [{ name: furniture.name, dataUrl: furniture.dataUrl }] });
});

test("delegates job results to the host poller without choosing timing policy", async () => {
    const requestFetch = vi.fn().mockResolvedValue(Response.json({ jobId: "job-1" }, { status: 202 }));
    const pollJob = vi.fn().mockResolvedValue("data:image/png;base64,polled");
    await expect(createCanvasHttpImageGeneration({ fetch: requestFetch, pollJob }).execute({ ...request, operation: "generate", references: [request.references[0]] }, new AbortController().signal)).resolves.toEqual({ dataUrl: "data:image/png;base64,polled" });
    expect(pollJob).toHaveBeenCalledWith("job-1", expect.objectContaining({ operation: "generate" }), expect.any(AbortSignal));
});

test("rejects a queued response when the host did not configure a poller", async () => {
    const requestFetch = vi.fn().mockResolvedValue(Response.json({ jobId: "job-1" }, { status: 202 }));
    await expect(createCanvasHttpImageGeneration({ fetch: requestFetch }).execute(request, new AbortController().signal)).rejects.toThrow("宿主未配置任务查询器");
});
