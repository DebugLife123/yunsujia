import { databaseName, hosted, workspaceKey } from "./hosted";
import localforage from "localforage";
import type { CanvasMockPersistence, CanvasMockPersistenceSnapshot } from "@infinite-canvas/core/mock";

const store = hosted ? localforage : localforage.createInstance({ name: databaseName, storeName: "canvas-projects" });
const STATE_KEY = hosted ? workspaceKey : "workspace";

export const canvasDemoPersistence: CanvasMockPersistence = {
    load() { return store.getItem<CanvasMockPersistenceSnapshot>(STATE_KEY); },
    async save(snapshot) { await store.setItem(STATE_KEY, snapshot); },
};
