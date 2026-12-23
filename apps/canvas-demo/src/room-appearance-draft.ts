import { canvasFetch, databaseName } from "./hosted";
import type { RoomFurnitureMatch } from "./room-furniture-matching";
import localforage from "localforage";

export type AppearanceRequest = { requirements: string; items: { id: string; name: string; shape: string }[] };
export type AppearanceDraft = { id: string; name: string; description: string };

const store = localforage.createInstance({ name: databaseName, storeName: "room-appearance-drafts" });
type SavedAppearance = AppearanceDraft & { shape: string };

export async function deleteRoomAppearanceDrafts(projectId: string) {
    const prefix = JSON.stringify([projectId]).slice(0, -1) + ",";
    await Promise.all((await store.keys()).filter((key) => key.startsWith(prefix)).map((key) => store.removeItem(key)));
}

export async function roomAppearanceDrafts(matches: RoomFurnitureMatch[], requirements: string, projectId: string, roomId: string, signal: AbortSignal) {
    const items = matches.flatMap((item) => item.planMark && !item.reference
        && !item.designDescription?.trim()
        ? [{ id: item.planMark, name: item.category, shape: (item.appearance ?? "").split(/[，,；]/)
            .filter((part) => !/选区|图纸|清单|正面待确认|%/.test(part)).join("，").slice(0, 120) }] : []);
    if (!items.length) return { matches, warning: undefined };
    const key = JSON.stringify([projectId, roomId]);
    const saved = await store.getItem<{ requirements: string; drafts: SavedAppearance[] }>(key).catch(() => null);
    signal.throwIfAborted();
    const previous = saved?.requirements === requirements ? saved.drafts : [];
    const drafts = previous.filter((d) =>
        items.some((item) => item.id === d.id && item.name === d.name && item.shape === d.shape));
    const pending = items.filter((item) => !drafts.some((d) => d.id === item.id));
    if (pending.length) {
        try {
            const response = await canvasFetch("/api/ai/room-furniture-appearance", { method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ requirements, items: pending } satisfies AppearanceRequest), signal });
            if (!response.ok) throw new Error();
            const data = await response.json() as { drafts: AppearanceDraft[] };
            signal.throwIfAborted();
            for (const item of pending) {
                const draft = data.drafts.find((d) => d.id === item.id && d.name === item.name && d.description?.trim());
                if (draft) drafts.push({ ...item, description: draft.description });
            }
            // A camera change should not evict the drafts of items outside this frame.
            const offscreen = previous.filter((d) => !items.some((item) => item.id === d.id));
            if (drafts.length) await store.setItem(key, { requirements, drafts: [...offscreen, ...drafts] }).catch(() => undefined);
        } catch {
            signal.throwIfAborted();
        }
    }
    return { matches: matches.map((item) => {
        const draft = drafts.find((d) => d.id === item.planMark && d.name === item.category);
        return draft ? { ...item, designDescription: draft.description, designDescriptionSource: "ai" as const } : item;
    }), warning: drafts.length < items.length ? "部分家具未取得 AI 外观草案，按已指定的款式和风格生成。" : undefined };
}
