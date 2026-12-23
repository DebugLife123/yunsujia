import polygonClipping, { type Polygon } from "polygon-clipping";
import { AmbientLight, CanvasTexture, Color, DirectionalLight, DoubleSide, ExtrudeGeometry, Frustum, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Path, PerspectiveCamera, PlaneGeometry, Scene, Shape, ShapeGeometry, SRGBColorSpace, Vector3, WebGLRenderer } from "three";
import { roomCameraGeometry, type RoomCamera, type RoomLocation } from "../room-location";
import { planDistance, planFurniturePaths, planInterpolate, pointInPlanPolygon, rotateFurniturePoint, wallFootprint, wallOpenings, type PlanEntity, type PlanFurniture, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";
import { planWallOutline } from "./wall-outline";
import { furnitureProfile } from "./furniture-symbols";

import { roomCameraLens } from "../room-camera-frame";
import { measureRoomFrame, type RoomFrameVisibility } from "./frame-visibility";

const wallHeight = 2.7;
const doorHeight = 2.1;
const sillHeight = 0.85;
const eyeHeight = 1.55;
const bounds: PlanPoint[] = [{ x: -0.5, y: -0.5 }, { x: 0.5, y: -0.5 }, { x: 0.5, y: 0.5 }, { x: -0.5, y: 0.5 }];
const furnitureColors = {
    sofa: "#a79b8f", chair: "#b5a285", bed: "#baa99f", table: "#bb9e7f", round: "#bb9e7f", cabinet: "#aaa39b",
};
const furnitureHeights = { sofa: 0.45, chair: 0.45, bed: 0.55, table: 0.75, round: 0.45, cabinet: 0.6 };

function windowDaylightTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 128;
    const context = canvas.getContext("2d");
    if (!context) return;
    const sky = context.createLinearGradient(0, 0, 0, canvas.height);
    sky.addColorStop(0, "#8fc1e3");
    sky.addColorStop(0.62, "#f5f9fa");
    sky.addColorStop(1, "#c9d6ce");
    context.fillStyle = sky;
    context.fillRect(0, 0, canvas.width, canvas.height);
    // A distant horizon makes the glazing read as a view, without specifying exterior architecture.
    context.fillStyle = "#a0b7ae";
    context.beginPath();
    context.moveTo(0, 98);
    context.bezierCurveTo(43, 75, 78, 108, 132, 95);
    context.bezierCurveTo(180, 81, 219, 98, 256, 89);
    context.lineTo(256, 128);
    context.lineTo(0, 128);
    context.fill();
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    return texture;
}

function furniturePart(outline: Polygon, left: number, top: number, right: number, bottom: number) {
    const part: Polygon = [[[left, top], [right, top], [right, bottom], [left, bottom]]];
    return polygonClipping.intersection(outline, part);
}

function furnitureOutline(furniture: PlanFurniture) {
    const paths = planFurniturePaths(furniture);
    const outer = paths?.find((path) => path.closed && path.points.length >= 3
        && paths.every((detail) => detail === path || detail.points.every((point) => pointInPlanPolygon(point, path.points))));
    if (furniture.symbol === "round") {
        return outer && outer.points.length >= 12 ? outer.points : furnitureProfile("round-coffee")?.paths[0]?.points;
    }
    if (outer) return outer.points;
    if (paths?.length) return;
    return furniture.symbol === "chair" ? furnitureProfile("chair-dining")?.paths[0]?.points : bounds;
}

export function createFloorPlanPerspectiveDraft(entities: PlanEntity[], unit: number, location: RoomLocation, roomCamera: RoomCamera,
    image: { width: number; height: number }, frame: { width: number; height: number }, signal: AbortSignal, onFrame?: (visibility: RoomFrameVisibility) => void) {
    signal.throwIfAborted();
    const walls = entities.filter((entity): entity is PlanWall => entity.kind === "wall");
    if (!walls.length) throw new Error("请先在当前房间绘制墙体或将 CAD 墙线转为可编辑墙体。");
    if (![unit, image.width, image.height, frame.width, frame.height].every((value) => Number.isFinite(value) && value > 0)) {
        throw new Error("当前户型比例或出图尺寸无效，请核对比例和生图设置。");
    }
    const { start, end } = roomCameraGeometry(roomCamera, image.width, image.height);
    const meters = unit / 1000;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2", { antialias: true, alpha: false, preserveDrawingBuffer: true });
    if (!context) throw new Error("当前浏览器无法使用 WebGL 2 绘制透视底稿。");
    const wallOpeningsById = new Map(walls.map((wall) => [wall.id, wallOpenings(wall, entities)]));
    const scene = new Scene();
    scene.background = new Color("#e2e6e6");
    const sun = new DirectionalLight("#fff6eb", 1.6);
    sun.position.set(-3, 7, 4);
    scene.add(new AmbientLight("#ffffff", 0.85), sun);

    const { width, height, focal } = roomCameraLens(frame);
    const labels = new Map<Mesh, string>();
    const portals: Mesh[] = [];
    const portalMaterial = onFrame ? new MeshBasicMaterial() : undefined;
    let entityId: string | undefined;
    const far = Math.max(10, ...walls.map((wall) => Math.max(planDistance(start, wall.start), planDistance(start, wall.end)) * meters + wallHeight)) * 2;
    const camera = new PerspectiveCamera(2 * Math.atan(height / (2 * focal)) * 180 / Math.PI, width / height, 0.05, far);
    camera.position.set(0, eyeHeight, 0);
    camera.lookAt(new Vector3((end.x - start.x) * meters, eyeHeight, (end.y - start.y) * meters));

    const geometries: (ExtrudeGeometry | ShapeGeometry | PlaneGeometry)[] = [];
    const materials = new Map<string, MeshLambertMaterial>();
    function addSolid(rings: PlanPoint[][], bottom: number, top: number, color: string) {
        const [outline, ...holes] = rings;
        if (!outline || outline.length < 3) return;
        const trace = (path: Path, points: PlanPoint[]) => {
            points.forEach(({ x, y }, index) => {
                const px = (x - start.x) * meters, py = (start.y - y) * meters;
                if (index === 0) path.moveTo(px, py);
                else path.lineTo(px, py);
            });
            path.closePath();
            return path;
        };
        const shape = new Shape();
        trace(shape, outline);
        shape.holes = holes.map((ring) => trace(new Path(), ring));
        const geometry = top > bottom ? new ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false }) : new ShapeGeometry(shape);
        geometry.rotateX(-Math.PI / 2);
        geometries.push(geometry);
        let material = materials.get(color);
        if (!material) {
            material = new MeshLambertMaterial({ color });
            materials.set(color, material);
        }
        const mesh = new Mesh(geometry, material);
        mesh.position.y = bottom;
        if (entityId) labels.set(mesh, entityId);
        scene.add(mesh);
        return mesh;
    }
    function addWalls(bottom: number, top: number, cutsOpening: (opening: PlanOpening) => boolean) {
        const cuts = new Map([...wallOpeningsById].map(([id, openings]) => [id, openings.filter(cutsOpening)]));
        for (const region of planWallOutline(walls, cuts, unit)) addSolid(region, bottom, top, "#d2ccc1");
    }

    let daylight: CanvasTexture | undefined;
    let glazing: MeshBasicMaterial | undefined;
    function addWindow(wall: PlanWall, opening: PlanOpening) {
        const lengthMm = planDistance(wall.start, wall.end) * unit;
        const widthMm = opening.widthMm;
        const heightMm = (doorHeight - sillHeight) * 1000;
        const frameMm = Math.min(55, widthMm / 5, heightMm / 5);
        const depth = Math.min(wall.thicknessMm, 65) / unit;
        const along = (offset: number) => planInterpolate(wall.start, wall.end, (opening.offsetMm + offset) / lengthMm);
        const frameBar = (from: number, to: number, low: number, high: number) =>
            addSolid([wallFootprint(along(from), along(to), depth)], low, high, "#465763");
        frameBar(0, widthMm, sillHeight, sillHeight + frameMm / 1000);
        frameBar(0, widthMm, doorHeight - frameMm / 1000, doorHeight);
        frameBar(0, frameMm, sillHeight, doorHeight);
        frameBar(widthMm - frameMm, widthMm, sillHeight, doorHeight);
        const panes = Math.ceil(widthMm / 1450);
        for (let index = 1; index < panes; index++) {
            const offset = widthMm * index / panes;
            frameBar(offset - frameMm / 2, offset + frameMm / 2, sillHeight, doorHeight);
        }
        if (!glazing) {
            daylight = windowDaylightTexture();
            glazing = new MeshBasicMaterial({
                color: daylight ? "#ffffff" : "#c8e3ef", map: daylight ?? null,
                side: DoubleSide, transparent: true, opacity: 0.76, depthWrite: false,
            });
        }
        const geometry = new PlaneGeometry(widthMm / 1000, heightMm / 1000);
        geometries.push(geometry);
        const pane = new Mesh(geometry, glazing);
        const center = along(widthMm / 2);
        pane.position.set((center.x - start.x) * meters, (sillHeight + doorHeight) / 2, (center.y - start.y) * meters);
        pane.rotation.y = -Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x);
        labels.set(pane, opening.id);
        scene.add(pane);
    }

    let renderer: WebGLRenderer | undefined;
    try {
        addWalls(0, sillHeight, ({ kind }) => kind !== "window");
        addWalls(sillHeight, doorHeight, () => true);
        addWalls(doorHeight, wallHeight, ({ kind }) => kind === "open");
        for (const wall of walls) {
            for (const opening of wallOpeningsById.get(wall.id) ?? []) {
                entityId = opening.id;
                if (opening.kind === "window") addWindow(wall, opening);
                else if (portalMaterial) {
                    const along = (opening.offsetMm + opening.widthMm / 2) / (planDistance(wall.start, wall.end) * unit);
                    const center = planInterpolate(wall.start, wall.end, along);
                    const height = opening.kind === "open" ? wallHeight : doorHeight;
                    const geometry = new PlaneGeometry(opening.widthMm / 1000, height);
                    geometries.push(geometry);
                    const portal = new Mesh(geometry, portalMaterial);
                    portal.position.set((center.x - start.x) * meters, height / 2, (center.y - start.y) * meters);
                    portal.rotation.y = -Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x);
                    portal.visible = false;
                    labels.set(portal, opening.id);
                    portals.push(portal);
                    scene.add(portal);
                }
                entityId = undefined;
            }
        }
        const structure = scene.children.filter((object): object is Mesh => object instanceof Mesh && object.visible);
        camera.updateMatrixWorld();
        scene.updateMatrixWorld();
        const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        if (!structure.some((mesh) => frustum.intersectsObject(mesh))) {
            throw new Error("机位前方没有可见的已编辑墙体。请调整拍摄方向或补充墙体。");
        }

        addSolid([location.points.map(({ x, y }) => ({ x: x * image.width, y: y * image.height }))], 0, 0, "#bcb19e");
        for (const entity of entities) {
            if (entity.kind !== "furniture") continue;
            entityId = entity.id;
            const toPlan = (point: PlanPoint) => {
                const { x, y } = rotateFurniturePoint(entity, point, unit);
                return { x: entity.center.x + x, y: entity.center.y + y };
            };
            const outline = furnitureOutline(entity);
            if (!outline) throw new Error(`「${entity.name}」缺少可用于透视底稿的闭合轮廓。请核对图元或使用平面布置。`);
            // Remove transform round-off before intersecting parts with coincident outline edges.
            const footprint: Polygon = [outline.map(({ x, y }) => [Math.round(x * 1e8) / 1e8, Math.round(y * 1e8) / 1e8])];
            const { symbol, profileId } = entity;
            const color = furnitureColors[symbol];
            const objectHeight = profileId === "round-dining" ? 0.75 : profileId === "cabinet-wardrobe" ? 2.05 : furnitureHeights[symbol];
            const raised = symbol === "table" || symbol === "round" || symbol === "chair";
            const seatOrTop = raised ? objectHeight - 0.07 : 0;
            addSolid([outline.map(toPlan)], seatOrTop, objectHeight, color);
            const addPart = (left: number, top: number, right: number, bottom: number, low: number, high: number, partColor = color) => {
                for (const region of furniturePart(footprint, left, top, right, bottom)) {
                    addSolid(region.map((ring) => ring.slice(0, -1).map(([x, y]) => toPlan({ x, y }))), low, high, partColor);
                }
            };
            if (symbol === "round" && profileId === "round-coffee") {
                addSolid([outline.map(({ x, y }) => toPlan({ x: x * 0.34, y: y * 0.34 }))], 0, seatOrTop, color);
            } else if (raised) {
                for (const x of [-0.27, 0.27]) for (const y of [-0.27, 0.27]) {
                    addPart(x - 0.04, y - 0.04, x + 0.04, y + 0.04, 0, seatOrTop);
                }
            }
            if (entity.frontUnknown) continue;
            if (symbol === "chair" || symbol === "sofa") {
                const hasArms = profileId === "chair-lounge" || profileId === "sofa-straight" || profileId === "sofa-chaise";
                const backEnd = symbol === "chair" && !hasArms ? -0.36 : -0.28;
                const seatHalf = hasArms ? 0.32 : 0.43;
                // The local front points toward +Y, so the back stays on the negative-Y end after rotation.
                addPart(-0.5, -0.5, 0.5, backEnd, objectHeight, 0.93, "#827768");
                addPart(-seatHalf, backEnd, seatHalf, 0.44, objectHeight, objectHeight + 0.055, "#d9cbb7");
                if (hasArms) {
                    addPart(-0.5, backEnd, -seatHalf, 0.36, objectHeight, 0.66, "#a29380");
                    addPart(seatHalf, backEnd, 0.5, 0.36, objectHeight, 0.66, "#a29380");
                }
            } else if (symbol === "bed") {
                addPart(-0.5, -0.5, 0.5, -0.3, objectHeight, 0.93);
            }
        }

        signal.throwIfAborted();
        renderer = new WebGLRenderer({ canvas, context });
        renderer.setSize(width, height, false);
        renderer.render(scene, camera);
        const url = canvas.toDataURL("image/png");
        if (onFrame) {
            try { onFrame(measureRoomFrame(renderer, scene, camera, labels, portals, width, height)); }
            catch { signal.throwIfAborted(); } // The saved draft remains usable if GPU readback fails.
        }
        return url;
    } finally {
        geometries.forEach((geometry) => geometry.dispose());
        materials.forEach((material) => material.dispose());
        portalMaterial?.dispose();
        glazing?.dispose();
        daylight?.dispose();
        renderer?.dispose();
        context.getExtension("WEBGL_lose_context")?.loseContext();
    }
}
