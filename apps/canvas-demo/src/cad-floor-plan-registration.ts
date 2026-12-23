import type { RoomPoint } from "./room-location";

export type CadControlPoint = { cad: RoomPoint; image: RoomPoint };
export type CadControlPoints = [CadControlPoint, CadControlPoint, CadControlPoint];
export type CadFloorPlanRegistration = {
    floorPlanId: string;
    source?: "cad-crop";
    width: number;
    height: number;
    points: CadControlPoints;
};

function isPoint(value: unknown): value is RoomPoint {
    const point = value as RoomPoint | undefined;
    return !!point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function cadFloorPlanTransform(registration: CadFloorPlanRegistration) {
    const { width, height, points: [first, second, check] } = registration;
    const x = second.cad.x - first.cad.x;
    const y = second.cad.y - first.cad.y;
    const u = (second.image.x - first.image.x) * width;
    const v = (first.image.y - second.image.y) * height;
    const cadLength = Math.hypot(x, y);
    const imageLength = Math.hypot(u, v);
    if (!(cadLength > 0 && imageLength > 0)) throw new Error("控制点 1 和 2 需要取在不同位置。");

    const cadSide = x / cadLength * (check.cad.y - first.cad.y) - y / cadLength * (check.cad.x - first.cad.x);
    const imageSide = u / imageLength * ((first.image.y - check.image.y) * height)
        - v / imageLength * ((check.image.x - first.image.x) * width);
    if (!cadSide || !imageSide) throw new Error("核对点需要取在控制点 1 和 2 连线之外。");
    if (Math.sign(cadSide) !== Math.sign(imageSide)) throw new Error("两侧点位顺序或镜像方向不一致，请核对三个点。");

    const cos = x / cadLength * (u / imageLength) + y / cadLength * (v / imageLength);
    const sin = x / cadLength * (v / imageLength) - y / cadLength * (u / imageLength);
    const scale = imageLength / cadLength;
    if (![cos, sin, scale, 1 / scale].every(Number.isFinite)) throw new Error("控制点坐标无法配准。");

    function toImage(point: RoomPoint): RoomPoint {
        const dx = point.x - first.cad.x;
        const dy = point.y - first.cad.y;
        return {
            x: first.image.x + (cos * dx - sin * dy) * scale / width,
            y: first.image.y - (sin * dx + cos * dy) * scale / height,
        };
    }

    function toCad(point: RoomPoint): RoomPoint {
        const dx = (point.x - first.image.x) * width / scale;
        const dy = (first.image.y - point.y) * height / scale;
        return {
            x: first.cad.x + cos * dx + sin * dy,
            y: first.cad.y - sin * dx + cos * dy,
        };
    }

    const projectedCheck = toImage(check.cad);
    const errorPixels = Math.hypot((projectedCheck.x - check.image.x) * width, (projectedCheck.y - check.image.y) * height);
    if (!Number.isFinite(errorPixels)) throw new Error("核对点坐标无法投影。");
    return { toImage, toCad, projectedCheck, errorPixels };
}

export function isCadFloorPlanRegistration(value: unknown): value is CadFloorPlanRegistration {
    const registration = value as CadFloorPlanRegistration | undefined;
    if (!registration || typeof registration.floorPlanId !== "string" || !registration.floorPlanId
        || (registration.source !== undefined && registration.source !== "cad-crop")
        || ![registration.width, registration.height].every((size) => Number.isSafeInteger(size) && size > 0)
        || !Array.isArray(registration.points) || registration.points.length !== 3) return false;
    for (const point of registration.points) {
        if (!point || !isPoint(point.cad) || !isPoint(point.image)
            || ![point.image.x, point.image.y].every((coordinate) => coordinate >= 0 && coordinate <= 1)) return false;
    }
    try {
        cadFloorPlanTransform(registration);
        return true;
    } catch {
        return false;
    }
}
