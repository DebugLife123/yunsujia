import type { RoomCamera, RoomPoint } from "./room-location";

export type RoomFrame = { width: number; height: number };

export function roomCameraLens(frame: RoomFrame, resolution = 1024) {
    const longSide = Math.max(frame.width, frame.height);
    const width = Math.max(1, Math.round(resolution * frame.width / longSide));
    const height = Math.max(1, Math.round(resolution * frame.height / longSide));
    const focal = Math.min(width * 0.53, height * 0.65);
    return { width, height, focal, halfAngle: Math.atan(width / (2 * focal)) };
}

export function roomCameraFan(camera: RoomCamera, image: RoomFrame, frame: RoomFrame): RoomPoint[] {
    const start = { x: camera.start.x * image.width, y: camera.start.y * image.height };
    const dx = (camera.end.x - camera.start.x) * image.width;
    const dy = (camera.end.y - camera.start.y) * image.height;
    const distance = Math.hypot(dx, dy);
    if (!distance) return [];
    const heading = Math.atan2(dy, dx);
    const { halfAngle } = roomCameraLens(frame);
    const arc = Array.from({ length: 25 }, (_, index) => {
        const angle = heading - halfAngle + index * halfAngle / 12;
        return { x: start.x + distance * Math.cos(angle), y: start.y + distance * Math.sin(angle) };
    });
    return [start, ...arc];
}

export function drawRoomCameraFan(ctx: CanvasRenderingContext2D, points: RoomPoint[], lineWidth: number) {
    if (!points.length) return;
    ctx.save();
    ctx.beginPath();
    points.forEach(({ x, y }, i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath();
    ctx.fillStyle = "rgba(239,68,68,0.09)";
    ctx.strokeStyle = "rgba(185,28,28,0.62)";
    ctx.lineWidth = lineWidth;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
}
