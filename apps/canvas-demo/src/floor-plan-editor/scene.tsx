import type { CanvasTheme } from "@infinite-canvas/core/canvas-theme";
import { Circle, Group, Line, Rect, Shape, Text } from "react-konva";
import { planDistance, planFurniturePaths, planInterpolate, wallPieces, type PlanEntity, type PlanFurniture, type PlanOpening, type PlanPoint, type PlanWall } from "./layout";
import type { PlanWallOutline } from "./wall-outline";
import { draftDash, lineweightPixels, type DraftingStyle } from "./drafting-style";
import { dimensionDrawing } from "./drawing";

export const linePoints = (points: PlanPoint[]) => points.flatMap(({ x, y }) => [x, y]);

export function PlanWallShape({ outline, stroke, unit, zoom, style }: {
    outline: PlanWallOutline; stroke: string; unit: number; zoom: number; style: DraftingStyle["layers"]["walls"];
}) {
    return <Shape listening={false} stroke={stroke} strokeWidth={lineweightPixels(style.lineweight) / zoom}
        dash={draftDash(style.lineType, unit)} lineJoin="round" sceneFunc={(context, shape) => {
        context.beginPath();
        for (const region of outline) for (const ring of region) {
            context.moveTo(ring[0].x, ring[0].y);
            for (let index = 1; index < ring.length; index++) context.lineTo(ring[index].x, ring[index].y);
            context.closePath();
        }
        context.strokeShape(shape);
    }} />;
}

function FurnitureShape({ furniture, unit, shapeStroke, fill, screenUnit, selected }: {
    furniture: PlanFurniture; unit: number; shapeStroke: { stroke: string; strokeWidth: number; dash: number[] }; fill: string; screenUnit: number; selected: boolean;
}) {
    const width = furniture.widthMm / unit, depth = furniture.depthMm / unit;
    const left = -width / 2, top = -depth / 2;
    const front = <Line points={[-5 * screenUnit, -top - 5 * screenUnit, 0, -top - screenUnit, 5 * screenUnit, -top - 5 * screenUnit]} {...shapeStroke} />;
    const paths = planFurniturePaths(furniture);
    const insertion = selected && furniture.insertionPoint ? <Circle x={furniture.insertionPoint.x * width} y={furniture.insertionPoint.y * depth}
        radius={screenUnit * 3} stroke={shapeStroke.stroke} strokeWidth={screenUnit} listening={false} /> : null;
    if (paths) return <>
        <Rect x={left} y={top} width={width} height={depth} fill="transparent" />
        {paths.map(({ points, closed }, index) => <Line key={index} closed={closed}
            points={points.flatMap(({ x, y }) => [x * width, y * depth])} {...shapeStroke} />)}
        {front}
        {insertion}
    </>;
    return <>
        {furniture.symbol === "round" ? <Circle radius={width / 2} fill={fill} {...shapeStroke} /> :
            <Rect x={left} y={top} width={width} height={depth} fill={fill} {...shapeStroke} />}
        {(furniture.symbol === "sofa" || furniture.symbol === "chair") && <>
            <Line points={[left, top + depth * 0.22, -left, top + depth * 0.22]} {...shapeStroke} />
            {furniture.symbol === "sofa" ? <Line points={[0, top + depth * 0.22, 0, -top]} {...shapeStroke} /> : null}
        </>}
        {furniture.symbol === "bed" ? <>
            <Rect x={left + width * 0.08} y={top + depth * 0.08} width={width * 0.84} height={depth * 0.19} {...shapeStroke} />
            <Line points={[left, top + depth * 0.34, -left, top + depth * 0.34]} {...shapeStroke} />
        </> : null}
        {furniture.symbol === "cabinet" ? <Line points={[0, top, 0, -top]} {...shapeStroke} /> : null}
        {front}
        {insertion}
    </>;
}

export function PlanEntityShape({ entity, walls, openings, unit, zoom, theme, selected, drafting, mergedWalls = false }: {
    entity: PlanEntity; walls: Map<string, PlanWall>; openings: Map<string, PlanOpening[]>;
    unit: number; zoom: number; theme: CanvasTheme; selected: boolean; drafting: DraftingStyle; mergedWalls?: boolean;
}) {
    const screen = 1 / zoom;
    const ink = selected ? theme.node.activeStroke : theme.node.label;
    const style = drafting.layers["wallId" in entity ? "openings" : entity.kind === "wall" ? "walls" : entity.kind === "dimension" ? "dimensions" : "furniture"];
    const shapeStroke = { stroke: ink, strokeWidth: lineweightPixels(style.lineweight) * screen, dash: draftDash(style.lineType, unit, entity.kind === "open") };
    if (entity.kind === "furniture") return <Group rotation={entity.angle}>
        <FurnitureShape furniture={entity} unit={unit} shapeStroke={shapeStroke} fill={selected ? theme.node.fill : theme.node.panel} screenUnit={screen} selected={selected} />
    </Group>;
    if (entity.kind === "wall") {
        return <>{wallPieces(entity, openings.get(entity.id) ?? [], unit).map(([start, end], index) => {
            const points = linePoints([start, end]);
            const width = Math.max(screen * 2, entity.thicknessMm / unit);
            return <Group key={index}>
                <Line points={points} stroke={mergedWalls ? "transparent" : ink} strokeWidth={width} hitStrokeWidth={Math.max(width, screen * 12)} />
                {mergedWalls && selected ? <Line points={points} stroke={ink} strokeWidth={Math.min(width, 2 * screen)} listening={false} /> : null}
            </Group>;
        })}</>;
    }
    if (entity.kind === "dimension") {
        const length = planDistance(entity.start, entity.end);
        if (!length) return null;
        const drawing = dimensionDrawing({ start: entity.start, end: entity.end, lengthMm: length * unit, offsetMm: entity.offsetMm, type: "dimension" }, drafting.dimensions, unit);
        const text = entity.sourceMissing ? "关联已失效" : drawing.text;
        const textSize = entity.sourceMissing ? Math.max(12 * screen, drawing.textSize) : drawing.textSize;
        const textWidth = textSize * text.length;
        const arrow = drafting.dimensions.marker === "arrow";
        return <Group>
            <Line points={linePoints(drawing.line)} stroke={theme.node.panel} strokeWidth={shapeStroke.strokeWidth + 2 * screen} listening={false} />
            <Line points={linePoints(drawing.line)} {...shapeStroke} hitStrokeWidth={12 * screen}
                dash={entity.sourceMissing ? [4 * screen, 3 * screen] : shapeStroke.dash} />
            {drawing.extensions.map((points, index) => <Line key={index} points={linePoints(points)} {...shapeStroke} />)}
            {drawing.markers.map((points, index) => <Line key={index} points={linePoints(points)} {...shapeStroke}
                dash={[]} closed={arrow} fill={arrow ? ink : undefined} />)}
            <Text {...drawing.textAt} width={textWidth} offsetX={textWidth / 2} offsetY={textSize / 2}
                rotation={drawing.angle * 180 / Math.PI} align="center" text={text} fill={ink} fontSize={textSize}
                stroke={theme.node.panel} strokeWidth={screen * 2} fillAfterStrokeEnabled />
        </Group>;
    }
    const wall = walls.get(entity.wallId);
    if (!wall) return null;
    const span = planDistance(wall.start, wall.end) * unit;
    if (!span) return null;
    const start = planInterpolate(wall.start, wall.end, entity.offsetMm / span);
    const width = entity.widthMm / unit;
    const rotation = Math.atan2(wall.end.y - wall.start.y, wall.end.x - wall.start.x) * 180 / Math.PI;
    const depth = wall.thicknessMm / unit;
    return <Group x={start.x} y={start.y} rotation={rotation}>
        <Rect y={-Math.max(depth, screen * 12) / 2} width={width} height={Math.max(depth, screen * 12)} fill="transparent" />
        {entity.kind === "window" ? <>
            <Line points={[0, -depth / 2, width, -depth / 2, width, depth / 2, 0, depth / 2]} closed {...shapeStroke} />
            <Line points={[0, 0, width, 0]} {...shapeStroke} />
        </> : entity.kind === "door" ? <Group x={entity.hinge === "end" ? width : 0} scaleX={entity.hinge === "end" ? -1 : 1} scaleY={entity.swing}>
            <Line points={[0, 0, 0, width]} {...shapeStroke} />
            <Shape {...shapeStroke} sceneFunc={(context, shape) => {
                context.beginPath();
                context.arc(0, 0, width, 0, Math.PI / 2);
                context.strokeShape(shape);
            }} />
        </Group> : <Line points={[0, 0, width, 0]} {...shapeStroke} />}
    </Group>;
}
