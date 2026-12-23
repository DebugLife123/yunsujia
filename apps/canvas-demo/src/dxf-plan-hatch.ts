import type { IEntity, IPoint } from "dxf-parser";
import type { default as DxfArrayScanner, IGroup } from "dxf-parser/dist/DxfArrayScanner.js";
import { checkCommonEntityProperties, parsePoint } from "dxf-parser/dist/ParseHelpers.js";
import type { DxfPoint } from "./dxf-floor-plan";

export type DxfPlanHatch = IEntity & { solid?: boolean; boundary?: DxfPoint[]; extrusionDirection?: IPoint };

export class DxfPlanHatchParser {
    readonly ForEntityName = "HATCH";

    parseEntity(scanner: DxfArrayScanner, start: IGroup): DxfPlanHatch {
        const hatch = { type: start.value } as DxfPlanHatch;
        let loops = 0;
        for (let group = scanner.next(); group.code !== 0 && !scanner.isEOF(); group = scanner.next()) {
            if (group.code === 210) hatch.extrusionDirection = parsePoint(scanner);
            else if (group.code === 70) hatch.solid = Number(group.value) === 1;
            else if (group.code === 91) loops = Number(group.value);
            else if (group.code === 92) {
                if (loops === 1 && (Number(group.value) & 2) !== 0) hatch.boundary = readStraightLoop(scanner);
                // Other HATCH tags describe patterns and background colors.
                while (scanner.hasNext() && scanner.peek().code !== 0) scanner.next();
            } else checkCommonEntityProperties(hatch, group, scanner);
        }
        return hatch;
    }
}

function readStraightLoop(scanner: DxfArrayScanner) {
    const read = (code: number) => scanner.hasNext() && scanner.peek().code === code ? scanner.next().value : undefined;
    const hasBulges = Number(read(72)) === 1;
    const closed = Number(read(73)) === 1;
    const count = Number(read(93));
    if (!closed || !Number.isSafeInteger(count) || count < 3 || count > 20_000) return;
    const points: DxfPoint[] = [];
    for (let i = 0; i < count; i++) {
        const x = Number(read(10)), y = Number(read(20));
        const bulge = Number(read(42) ?? 0);
        if (!Number.isFinite(x) || !Number.isFinite(y) || (hasBulges && bulge !== 0)) return;
        points.push({ x, y });
    }
    return points;
}
