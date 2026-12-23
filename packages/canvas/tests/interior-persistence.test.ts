import { beforeEach, expect, test, vi } from "vitest";
import type { InteriorWorkflowState } from "../../../apps/canvas-demo/src/interior-workflow-persistence";

const storage = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn() }));
vi.mock("localforage", () => ({ default: { createInstance: () => storage } }));
import { loadInteriorWorkflow, saveInteriorWorkflow } from "../../../apps/canvas-demo/src/interior-workflow-persistence";

const state = (style: string): InteriorWorkflowState => ({ stage: 2, floorPlanId: "floor", style, rooms: [] });
beforeEach(() => { vi.resetAllMocks(); storage.setItem.mockImplementation(async (_key, value) => value); });

test("writes for a project are serialized and capture state when requested", async () => {
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    storage.setItem.mockImplementationOnce(async (_key, value) => { started(); await new Promise<void>((resolve) => { release = resolve; }); return value; });
    const original = state("木色");
    const first = saveInteriorWorkflow("serial", original);
    original.style = "未提交修改";
    await entered;
    const second = saveInteriorWorkflow("serial", state("石材"));
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
    expect(storage.setItem.mock.calls.map((call) => call[1].style)).toEqual(["木色", "石材"]);
});

test("reading a project waits for its pending write", async () => {
    let release!: () => void;
    let started!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    storage.setItem.mockImplementationOnce(async (_key, value) => { started(); await new Promise<void>((resolve) => { release = resolve; }); return value; });
    const write = saveInteriorWorkflow("read-after-write", state("木色"));
    await entered;
    const read = loadInteriorWorkflow("read-after-write");
    expect(storage.getItem).not.toHaveBeenCalled();
    release();
    await Promise.all([write, read]);
    expect(storage.getItem).toHaveBeenCalledWith("read-after-write");
});

test("a rejected save does not prevent an explicit retry", async () => {
    storage.setItem.mockRejectedValueOnce(new Error("quota"));
    await expect(saveInteriorWorkflow("retry", state("木色"))).rejects.toThrow("quota");
    await expect(saveInteriorWorkflow("retry", state("石材"))).resolves.toMatchObject({ style: "石材" });
});
