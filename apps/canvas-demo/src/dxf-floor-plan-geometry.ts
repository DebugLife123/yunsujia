import type { IArcEntity, ICircleEntity, IDxf, IEntity, IInsertEntity, ILineEntity, ILwpolylineEntity, IPolylineEntity } from "dxf-parser";
import type { DxfPlanEllipse } from "./dxf-plan-ellipse";
import type { DxfPlanHatch } from "./dxf-plan-hatch";
import type { DxfBlockInstance, DxfEntitySource, DxfInsertPath, DxfOutline, DxfPoint } from "./dxf-floor-plan";

const fullTurn = Math.PI * 2;

type OutlineGeometry = Omit<DxfOutline, "id" | "layer" | "area" | "blockId" | "source">;

function entitySource(entity: IEntity): DxfEntitySource | undefined {
    const { type } = entity;
    const handle = entity.handle as unknown;
    // dxf-parser assigns numeric placeholders to entities without group code 5.
    if (typeof handle !== "string" || !/^[0-9a-f]+$/i.test(handle)) return;
    if (type === "LINE" || type === "ARC" || type === "CIRCLE" || type === "ELLIPSE"
        || type === "LWPOLYLINE" || type === "POLYLINE" || type === "INSERT" || type === "HATCH") {
        return { handle: handle.toUpperCase(), type };
    }
}

const isFinitePoint = (point: DxfPoint | undefined): point is DxfPoint =>
    Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y));
const samePoint = (a: DxfPoint, b: DxfPoint) => a.x === b.x && a.y === b.y;

function arcPoints(center: DxfPoint, radius: number, start: number, sweep: number) {
    const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
    return Array.from({ length: steps + 1 }, (_, index) => {
        const angle = start + index / steps * sweep;
        return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
    });
}

function supportsPlane(entity: IEntity) {
    const normal = entity as Partial<IInsertEntity & IArcEntity>;
    const z = normal.extrusionDirection?.z ?? normal.extrusionDirectionZ ?? 1;
    return (normal.extrusionDirection?.x ?? normal.extrusionDirectionX ?? 0) === 0
        && (normal.extrusionDirection?.y ?? normal.extrusionDirectionY ?? 0) === 0
        && (z === 1 || (entity.type === "ELLIPSE" && z === -1));
}

function entityOutline(entity: IEntity): OutlineGeometry | undefined {
    if (entity.type === "HATCH") {
        const { solid, boundary } = entity as DxfPlanHatch;
        if (solid && boundary?.every(isFinitePoint)) return { points: boundary, closed: true };
        return;
    }
    if (entity.type === "CIRCLE") {
        const { center, radius } = entity as ICircleEntity;
        if (!isFinitePoint(center) || !Number.isFinite(radius) || radius <= 0) return;
        return { points: arcPoints(center, radius, 0, fullTurn).slice(0, -1), closed: true, straightEdges: [], circle: { center, radius } };
    }
    if (entity.type === "ELLIPSE") {
        const { center, majorAxisEndPoint: axis, axisRatio, startAngle = 0, endAngle = fullTurn, extrusionDirection } = entity as DxfPlanEllipse;
        if (!isFinitePoint(center) || !isFinitePoint(axis) || ![axisRatio, startAngle, endAngle].every(Number.isFinite)
            || axisRatio <= 0 || axisRatio > 1 || (axis.x === 0 && axis.y === 0)) return;
        const delta = endAngle - startAngle;
        const closed = Math.abs(delta) >= fullTurn - 1e-10;
        const sweep = closed ? fullTurn : (delta % fullTurn + fullTurn) % fullTurn;
        if (!sweep) return;
        const signedRatio = extrusionDirection?.z === -1 ? -axisRatio : axisRatio;
        // DXF ellipse center and major axis are in WCS. The normal controls the sign of the minor axis.
        const points = arcPoints({ x: 0, y: 0 }, 1, startAngle, sweep).map(({ x, y }) => ({
            x: center.x + axis.x * x - axis.y * signedRatio * y,
            y: center.y + axis.y * x + axis.x * signedRatio * y,
        }));
        if (closed) points.pop();
        return { points, closed, straightEdges: [] };
    }
    if (entity.type === "ARC") {
        const { center, radius, startAngle, endAngle } = entity as IArcEntity;
        if (!isFinitePoint(center) || !Number.isFinite(radius) || radius <= 0 || !Number.isFinite(startAngle) || !Number.isFinite(endAngle)) return;
        const sweep = ((endAngle - startAngle) % fullTurn + fullTurn) % fullTurn;
        if (sweep > 0) {
            const points = arcPoints(center, radius, startAngle, sweep);
            return { points, closed: false, straightEdges: [], arcs: [{ center, path: points, sweep }] };
        }
        return;
    }
    if (entity.type === "LINE") {
        const [start, end] = (entity as ILineEntity).vertices;
        if (isFinitePoint(start) && isFinitePoint(end) && !samePoint(start, end)) return { points: [start, end], closed: false };
        return;
    }
    if (entity.type !== "LWPOLYLINE" && entity.type !== "POLYLINE") return;
    const polyline = entity as ILwpolylineEntity & Partial<IPolylineEntity>;
    if (polyline.is3dPolyline || polyline.is3dPolygonMesh || polyline.isPolyfaceMesh || polyline.includesCurveFitVertices
        || polyline.includesSplineFitVertices || !polyline.vertices.every(isFinitePoint) || polyline.vertices.length < 2) return;
    const vertices = polyline.vertices;
    const hasClosingVertex = vertices.length > 2 && samePoint(vertices[0], vertices[vertices.length - 1]);
    const closed = Boolean(polyline.shape || hasClosingVertex);
    const count = hasClosingVertex ? vertices.length - 1 : vertices.length;
    const points: DxfPoint[] = [];
    const straightEdges: number[] = [];
    const sourceEdges: Record<number, number> = {};
    const arcs: NonNullable<DxfOutline["arcs"]> = [];
    for (let index = 0; index < count; index++) {
        const start = vertices[index];
        const end = index + 1 < count ? vertices[index + 1] : closed ? vertices[0] : undefined;
        const edgeIndex = points.length;
        points.push(start);
        if (!end || samePoint(start, end)) continue;
        const bulge = start.bulge ?? 0;
        if (!Number.isFinite(bulge)) return;
        if (Math.abs(bulge) < 1e-10) {
            straightEdges.push(edgeIndex);
            sourceEdges[edgeIndex] = index;
            continue;
        }
        // DXF bulge is tan(signed sweep / 4). Sample before applying block scale and rotation.
        const dx = end.x - start.x, dy = end.y - start.y;
        const offset = (1 / bulge - bulge) / 4;
        const center = { x: start.x + dx / 2 - dy * offset, y: start.y + dy / 2 + dx * offset };
        const radius = Math.hypot(start.x - center.x, start.y - center.y);
        const angle = Math.atan2(start.y - center.y, start.x - center.x);
        const sweep = 4 * Math.atan(bulge);
        const sampled = arcPoints(center, radius, angle, sweep);
        sampled[0] = start;
        sampled[sampled.length - 1] = end;
        points.push(...sampled.slice(1, -1));
        arcs.push({ center, path: sampled, sweep, sourceEdge: index });
    }
    return { points, closed, sourceEdges, ...(arcs.length ? { straightEdges, arcs } : {}) };
}

export function collectDxfOutlines(drawing: IDxf) {
    const outlines: DxfOutline[] = [];
    const blockInstances: DxfBlockInstance[] = [];
    const blocks = new Map(Object.entries(drawing.blocks ?? {}).map(([name, block]) => [name.toLowerCase(), block]));
    const blockStack = new Set<string>();
    let skippedEntities = 0;
    let remainingBlockGeometry = 500_000;
    const spend = (amount: number) => {
        remainingBlockGeometry -= amount;
        if (remainingBlockGeometry < 0) throw new Error("CAD 块展开的线稿过多，请在 CAD 软件中仅保留户型相关图层后重试。");
    };
    const visit = (entities: IEntity[], matrix: DOMMatrixReadOnly, inheritedLayer = "0", blockId?: string, within?: DxfInsertPath): boolean => {
        let complete = true;
        for (const entity of entities) {
            if (blockStack.size) spend(1);
            const ownLayer = entity.layer || "0";
            const layer = ownLayer === "0" ? inheritedLayer : ownLayer;
            const layerInfo = drawing.tables?.layer?.layers?.[layer];
            if (entity.inPaperSpace || entity.visible === false || layerInfo?.visible === false || layerInfo?.frozen) { complete = false; continue; }
            if (!supportsPlane(entity)) { skippedEntities++; complete = false; continue; }
            if (entity.type === "INSERT") {
                const insert = entity as IInsertEntity;
                const name = insert.name?.toLowerCase() ?? "";
                const block = blocks.get(name);
                const scaleX = insert.xScale ?? 1, scaleY = insert.yScale ?? 1;
                const angle = insert.rotation ?? 0, rowSpacing = insert.rowSpacing ?? 0, columnSpacing = insert.columnSpacing ?? 0;
                const rows = insert.rowCount ?? 1, columns = insert.columnCount ?? 1;
                if (!block || block.xrefPath || (block.type & 12) || blockStack.has(name) || !isFinitePoint(insert.position)
                    || ![scaleX, scaleY, angle, rowSpacing, columnSpacing].every(Number.isFinite) || !scaleX || !scaleY
                    || !Number.isSafeInteger(rows) || !Number.isSafeInteger(columns) || rows < 1 || columns < 1) { skippedEntities++; complete = false; continue; }
                if (!block.entities?.length || block.paperSpace) { complete = false; continue; }
                spend(rows * columns);
                blockStack.add(name);
                const array = rows > 1 || columns > 1;
                const distinctCells = (rows === 1 || rowSpacing !== 0) && (columns === 1 || columnSpacing !== 0);
                const insertSource = distinctCells ? entitySource(entity) : undefined;
                const base = block.position ?? { x: 0, y: 0 };
                const placement = matrix.translate(insert.position.x, insert.position.y).rotate(angle);
                for (let row = 0; row < rows; row++) {
                    for (let column = 0; column < columns; column++) {
                        if ((row > 0 && rowSpacing === 0) || (column > 0 && columnSpacing === 0)) continue;
                        const cell = array ? row * columns + column : undefined;
                        const childPath = insertSource && (!blockId || within)
                            ? [...(within ?? []), { handle: insertSource.handle, cell }] : undefined;
                        const transform = placement.translate(column * columnSpacing, row * rowSpacing)
                            .scale(scaleX, scaleY).translate(-base.x, -base.y);
                        // Nested outlines belong to the placed parent. Array cells are separate instances.
                        if (blockId) {
                            if (!visit(block.entities, transform, layer, blockId, childPath)) complete = false;
                        } else {
                            const id = `block-${blockInstances.length + 1}`;
                            const firstOutline = outlines.length;
                            const completeBlock = visit(block.entities, transform, layer, id, childPath);
                            if (outlines.length > firstOutline) {
                                const angle = Math.atan2(transform.c, transform.d) * 180 / Math.PI;
                                const source = completeBlock && insertSource ? { ...insertSource, cell } : undefined;
                                blockInstances.push({ id, layer, name: block.name || insert.name, angle, source });
                            }
                        }
                    }
                }
                blockStack.delete(name);
                continue;
            }
            const geometry = entityOutline(entity);
            if (!geometry) { skippedEntities++; complete = false; continue; }
            if (blockStack.size) spend(geometry.points.length);
            const transformPoint = ({ x, y }: DxfPoint) => {
                const point = matrix.transformPoint({ x, y });
                return { x: point.x, y: point.y };
            };
            const points = geometry.points.map(transformPoint);
            if (!points.every(isFinitePoint)) { skippedEntities++; complete = false; continue; }
            const first = points[0];
            // Use a local origin to avoid cancellation far from the drawing origin.
            const area = geometry.closed ? Math.abs(points.reduce((sum, point, index) => {
                const next = points[(index + 1) % points.length];
                return sum + (point.x - first.x) * (next.y - first.y) - (next.x - first.x) * (point.y - first.y);
            }, 0)) / 2 : 0;
            if (!Number.isFinite(area)) { skippedEntities++; complete = false; continue; }
            const arcs = geometry.arcs?.map((arc) => ({ ...arc, center: transformPoint(arc.center), path: arc.path.map(transformPoint) }))
                .filter(({ center, path }) => isFinitePoint(center) && path.every(isFinitePoint));
            let circle: DxfOutline["circle"];
            if (geometry.circle) {
                const xScale = Math.hypot(matrix.a, matrix.b), yScale = Math.hypot(matrix.c, matrix.d);
                const shear = Math.abs(matrix.a * matrix.c + matrix.b * matrix.d);
                if (Math.abs(xScale - yScale) <= Math.max(xScale, yScale) * 1e-8 && shear <= xScale * yScale * 1e-8) {
                    const center = transformPoint(geometry.circle.center);
                    const radius = geometry.circle.radius * xScale;
                    if (isFinitePoint(center) && Number.isFinite(radius) && radius > 0) circle = { center, radius };
                }
            }
            const source = !blockId || within ? entitySource(entity) : undefined;
            outlines.push({ ...geometry, id: `outline-${outlines.length + 1}`, layer, points, area, arcs, circle, blockId,
                source: source && { ...source, within } });
        }
        return complete;
    };
    visit(drawing.entities, new DOMMatrixReadOnly());
    return { outlines, blockInstances, skippedEntities };
}
