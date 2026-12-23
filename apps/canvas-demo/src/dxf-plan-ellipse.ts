import type { IEllipseEntity, IPoint } from "dxf-parser";
import type { default as DxfArrayScanner, IGroup } from "dxf-parser/dist/DxfArrayScanner.js";
import { checkCommonEntityProperties, parsePoint } from "dxf-parser/dist/ParseHelpers.js";

export type DxfPlanEllipse = IEllipseEntity & { extrusionDirection?: IPoint };

// The stock ellipse handler discards DXF group 210, which determines the direction of the minor axis.
export class DxfPlanEllipseParser {
    readonly ForEntityName = "ELLIPSE";

    parseEntity(scanner: DxfArrayScanner, start: IGroup): DxfPlanEllipse {
        const ellipse = { type: start.value } as DxfPlanEllipse;
        for (let group = scanner.next(); group.code !== 0 && !scanner.isEOF(); group = scanner.next()) {
            switch (group.code) {
                case 2: ellipse.name = String(group.value); break;
                case 10: ellipse.center = parsePoint(scanner); break;
                case 11: ellipse.majorAxisEndPoint = parsePoint(scanner); break;
                case 40: ellipse.axisRatio = Number(group.value); break;
                case 41: ellipse.startAngle = Number(group.value); break;
                case 42: ellipse.endAngle = Number(group.value); break;
                case 210: ellipse.extrusionDirection = parsePoint(scanner); break;
                default: checkCommonEntityProperties(ellipse, group, scanner);
            }
        }
        return ellipse;
    }
}
