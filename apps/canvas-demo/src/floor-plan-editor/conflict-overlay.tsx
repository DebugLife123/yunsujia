import { memo } from "react";
import { Group, Shape } from "react-konva";
import type { PlanConflict } from "./layout-conflicts";

export const ConflictOverlay = memo(function ConflictOverlay({ conflicts, focusedId, color }: {
    conflicts: PlanConflict[]; focusedId?: string; color: string;
}) {
    return <Group listening={false}>
        {conflicts.map(({ id, regions }) => <Shape key={id} fill={color} stroke={color} fillRule="evenodd"
            strokeScaleEnabled={false} strokeWidth={id === focusedId ? 3 : 1.5} opacity={id === focusedId ? 0.72 : 0.42}
            sceneFunc={(context, shape) => {
                for (const polygon of regions) {
                    context.beginPath();
                    for (const ring of polygon) {
                        context.moveTo(ring[0][0], ring[0][1]);
                        for (let index = 1; index < ring.length; index++) context.lineTo(ring[index][0], ring[index][1]);
                        context.closePath();
                    }
                    context.fillStrokeShape(shape);
                }
            }} />)}
    </Group>;
});
