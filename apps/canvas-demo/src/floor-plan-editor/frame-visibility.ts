import { Color, DoubleSide, Mesh, MeshBasicMaterial, WebGLRenderTarget, type PerspectiveCamera, type Scene, type WebGLRenderer } from "three";

export type FrameBounds = { left: number; right: number; top: number; bottom: number };
export type RoomFrameVisibility = Map<string, FrameBounds>;

// Use the draft's own meshes and depth buffer. A second pass measures openings
// without allowing a doorway marker to hide the furniture visible through it.
export function measureRoomFrame(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera,
    labels: ReadonlyMap<Mesh, string>, portals: Mesh[], width: number, height: number) {
    const ids = [...new Set(labels.values())];
    const numbers = new Map(ids.map((id, index) => [id, index + 1]));
    const materials = Array.from({ length: ids.length + 1 }, (_, id) => new MeshBasicMaterial({
        color: new Color().setRGB((id & 255) / 255, ((id >> 8) & 255) / 255, ((id >> 16) & 255) / 255),
        side: DoubleSide, toneMapped: false,
    }));
    const target = new WebGLRenderTarget(width, height);
    const pixels = new Uint8Array(width * height * 4);
    const originals = new Map<Mesh, Mesh["material"]>();
    const originalBackground = scene.background;
    const originalTarget = renderer.getRenderTarget();
    const bounds: RoomFrameVisibility = new Map();
    const portalIds = new Set(portals.map((mesh) => labels.get(mesh)!));
    function measure(portalPass: boolean) {
        renderer.render(scene, camera);
        pixels[3] = 0;
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
        if (!pixels[3]) throw new Error("无法读取底稿的可见范围。");
        for (let y = 0; y < height; y++) {
            const top = height - 1 - y;
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                const code = pixels[i] + pixels[i + 1] * 256 + pixels[i + 2] * 65536;
                const id = ids[code - 1];
                if (!id || portalIds.has(id) !== portalPass) continue;
                const box = bounds.get(id);
                if (!box) bounds.set(id, { left: x, right: x, top, bottom: top });
                else {
                    box.left = Math.min(x, box.left);
                    box.right = Math.max(x, box.right);
                    box.top = Math.min(top, box.top);
                    box.bottom = Math.max(top, box.bottom);
                }
            }
        }
    }
    try {
        scene.background = new Color(0);
        for (const mesh of scene.children) {
            if (!(mesh instanceof Mesh)) continue;
            originals.set(mesh, mesh.material);
            mesh.material = materials[numbers.get(labels.get(mesh) ?? "") ?? 0];
        }
        renderer.setRenderTarget(target);
        measure(false);
        if (portals.length) {
            for (const portal of portals) portal.visible = true;
            measure(true);
        }
        if (renderer.getContext().isContextLost()) throw new Error("无法读取当前机位底稿。");
        // Store normalized pixel edges, including the right/bottom edges of the last pixel.
        for (const box of bounds.values()) {
            box.left /= width;
            box.right = (box.right + 1) / width;
            box.top /= height;
            box.bottom = (box.bottom + 1) / height;
        }
        return bounds;
    } finally {
        renderer.setRenderTarget(originalTarget);
        scene.background = originalBackground;
        for (const [mesh, material] of originals) mesh.material = material;
        for (const portal of portals) portal.visible = false;
        materials.forEach((material) => material.dispose());
        target.dispose();
    }
}
