import { useCallback, useEffect, useRef } from 'react';
import { readGenerationImage, releaseProjectImage } from './workspaceData';
import type { DesignVersion } from './dataContracts';

// The editor/print dialog owns its object URLs; never write them into the list snapshot.
export function useProjectAssetReader() {
  const active = useRef(new Map<string, Promise<string>>());
  useEffect(() => () => {
    const previous = active.current;
    active.current = new Map();
    for (const result of previous.values()) void result.then(releaseProjectImage, () => {});
  }, []);
  return useCallback((path: string): Promise<string> => {
    if (!path.startsWith('/api/v1/projects/')) return Promise.resolve(path);
    const cache = active.current;
    let pending = cache.get(path);
    if (!pending) {
      pending = readGenerationImage(path).catch(error => { cache.delete(path); throw error; });
      cache.set(path, pending);
    }
    return pending;
  }, []);
}

export async function readProjectVersion(version: DesignVersion, read: (url: string) => Promise<string>, edits = true): Promise<DesignVersion> {
  const [coverImageUrl, images] = await Promise.all([
    read(version.coverImageUrl), Promise.all(version.images.map(async image => ({ ...image,
      imageUrl: await read(image.imageUrl),
      versions: edits && image.versions ? await Promise.all(image.versions.map(async edit => ({ ...edit, imageUrl: await read(edit.imageUrl) }))) : image.versions,
    }))),
  ]);
  return { ...version, coverImageUrl, images };
}
