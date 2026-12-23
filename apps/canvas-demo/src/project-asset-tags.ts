import { databaseName } from "./hosted";
import localforage from "localforage";

export type ProjectAssetTags = Record<string, string[]>;

const store = localforage.createInstance({ name: databaseName, storeName: "project-asset-tags" });
const writes = new Map<string, Promise<unknown>>();

export function loadProjectAssetTags(projectId: string) {
    return (writes.get(projectId) || Promise.resolve()).catch(() => undefined).then(() => store.getItem<ProjectAssetTags>(projectId)).then((tags) => tags || {});
}

export function saveProjectAssetTags(projectId: string, tags: ProjectAssetTags) {
    const write = (writes.get(projectId) || Promise.resolve()).catch(() => undefined).then(() => store.setItem(projectId, structuredClone(tags)));
    writes.set(projectId, write);
    const clear = () => { if (writes.get(projectId) === write) writes.delete(projectId); };
    void write.then(clear, clear);
    return write;
}

export function deleteProjectAssetTags(projectId: string) {
    const write = (writes.get(projectId) || Promise.resolve()).catch(() => undefined).then(() => store.removeItem(projectId));
    writes.set(projectId, write);
    const clear = () => { if (writes.get(projectId) === write) writes.delete(projectId); };
    void write.then(clear, clear);
    return write;
}
