import { roomCameraGeometry, type RoomCamera } from "../room-location";
import type { RoomFrame } from "../room-camera-frame";
import type { FrameBounds, RoomFrameVisibility } from "./frame-visibility";
import { planDistance, planEntityLabel, planFurnitureLabels, planSeatView, segmentIntersection, type PlanEntity } from "./layout";

function framePosition(box: FrameBounds) {
    const center = (box.left + box.right) / 2;
    const region = center < 0.36 ? "画面左侧" : center > 0.64 ? "画面右侧" : "画面中央";
    const edges = [
        box.left === 0 && "左", box.right === 1 && "右",
        box.top === 0 && "上", box.bottom === 1 && "下",
    ].filter(Boolean);
    return region + (edges.length ? `，沿${edges.join("、")}画边保持裁切` : "，轮廓位于画幅内");
}

export function describeRoomFrame(entities: PlanEntity[], unit: number, camera: RoomCamera, image: RoomFrame, visible: RoomFrameVisibility) {
    const { start, end } = roomCameraGeometry(camera, image.width, image.height);
    const length = planDistance(start, end);
    const forward = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
    const walls = entities.filter((entity) => entity.kind === "wall");
    const reach = Math.max(1, ...walls.map((wall) => Math.max(planDistance(start, wall.start), planDistance(start, wall.end)))) + 1;
    const far = { x: start.x + forward.x * reach, y: start.y + forward.y * reach };
    const front = walls.flatMap((wall) => {
        const hit = segmentIntersection(start, far, wall.start, wall.end);
        const distance = hit && planDistance(start, hit) * unit;
        return distance && distance > 50 ? [{ wall, distance }] : [];
    }).sort((a, b) => a.distance - b.distance)[0];
    const facts: string[] = [];
    if (front) facts.push(`从站位沿拍摄中轴，最近相交的已绘墙段约在前方 ${(front.distance / 1000).toFixed(1)} 米处，墙角与开口按底稿。`);
    const labels = planFurnitureLabels(entities);
    for (const entity of entities) {
        const box = visible.get(entity.id);
        if (!box) continue;
        if ("wallId" in entity) {
            const location = entity.wallId === front?.wall.id ? "中轴对向墙段的" : "";
            const span = Math.max(1, Math.round((box.right - box.left) * 100));
            facts.push(`${location}${planEntityLabel[entity.kind]}在${framePosition(box)}，可见部分横跨约 ${span}% 画宽。`);
        } else if (entity.kind === "furniture") {
            const depth = ((entity.center.x - start.x) * forward.x + (entity.center.y - start.y) * forward.y) * unit / 1000;
            const view = planSeatView(entity, camera, image.width, image.height).replace("若入画，从机位", "");
            const distance = depth > 0 ? `中心在机位前方约 ${depth.toFixed(1)} 米` : "贴近机位";
            const extent = `可见部分约在画宽的 ${Math.round(100 * box.left)}% 至 ${Math.round(100 * box.right)}%`;
            facts.push(`${labels.get(entity.id)}在${framePosition(box)}，${extent}，${distance}${view ? `，${view}` : ""}。`);
        }
    }
    return facts.join("\n");
}
