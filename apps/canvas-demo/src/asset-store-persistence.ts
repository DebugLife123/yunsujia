import type { AssetStorePersistence } from "@infinite-canvas/core/asset-store-persistence";

const values = new Map<string, string>();

// The demo keeps generic asset-store state in memory and never reads browser-local media.
export const mockAssetStorePersistence: AssetStorePersistence = {
    async getItem(name) { return values.get(name) ?? null; },
    async setItem(name, value) { values.set(name, value); },
    async removeItem(name) { values.delete(name); },
    async restoreAssets(assets) { return assets; },
};
