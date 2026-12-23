import type { CanvasVersionDocument } from "./contracts";

export function selectCanvasVersionId(versions: Array<Pick<CanvasVersionDocument, "versionId">>, currentVersionId: string | null): string {
    if (currentVersionId && versions.some((version) => version.versionId === currentVersionId)) return currentVersionId;
    return versions[0]?.versionId || "";
}

export function selectCanvasVersionAfterDelete(
    versions: Array<Pick<CanvasVersionDocument, "versionId" | "parentVersionId">>,
    deletedVersionId: string,
    currentVersionId: string | null,
): string | null {
    if (currentVersionId !== deletedVersionId) return currentVersionId;
    const deleted = versions.find((version) => version.versionId === deletedVersionId);
    const remaining = versions.filter((version) => version.versionId !== deletedVersionId);
    if (deleted?.parentVersionId && remaining.some((version) => version.versionId === deleted.parentVersionId)) return deleted.parentVersionId;
    return remaining[0]?.versionId || null;
}
