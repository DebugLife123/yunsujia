import { afterEach, expect, test, vi } from "vitest";
import { roomAppearanceDrafts } from "../../../apps/canvas-demo/src/room-appearance-draft";

const saved = vi.hoisted(() => new Map<string, unknown>());
vi.mock("localforage", () => ({ default: { createInstance: () => ({
    getItem: async (key: string) => saved.get(key),
    setItem: async (key: string, value: unknown) => saved.set(key, value),
}) } }));

afterEach(() => {
    saved.clear();
    vi.unstubAllGlobals();
});

test("switching viewpoints does not evict another chair's appearance, changing style does", async () => {
    const requests: string[][] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
        const { items } = JSON.parse(String(init.body)) as { items: { id: string; name: string }[] };
        requests.push(items.map((item) => item.id));
        return { ok: true, json: async () => ({ drafts: items.map((item) => ({ ...item, description: "款式" + item.id })) }) };
    });
    const prepare = (mark: string, style = "原木") => roomAppearanceDrafts([
        { planMark: mark, category: "椅子", count: 1, relativePosition: "" },
    ], style, "project", "room", new AbortController().signal);
    await prepare("F02");
    await prepare("F05");
    expect((await prepare("F02")).matches[0].designDescription).toBe("款式F02");
    expect(requests).toEqual([["F02"], ["F05"]]);
    await prepare("F02", "工业风");
    expect(requests).toHaveLength(3);
});
