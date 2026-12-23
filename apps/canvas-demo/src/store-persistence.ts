import type { CanvasStorePersistence } from "@infinite-canvas/core/canvas-store-persistence";
import type { PluginStorePersistence } from "@infinite-canvas/core/plugin-store-persistence";

const values = new Map<string, string>();
const storage = {
    async getItem(name: string) { return values.get(name) ?? null; },
    async setItem(name: string, value: string) { values.set(name, value); },
    async removeItem(name: string) { values.delete(name); },
};

export const mockCanvasStorePersistence: CanvasStorePersistence = { storage };
export const mockPluginStorePersistence: PluginStorePersistence = { storage };
