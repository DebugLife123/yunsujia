import { AcEdPreviewJig, acapRunDatabaseEdit, type AcEdBaseView } from "@mlightcad/cad-simple-viewer";
import { AcDbBlockReference, AcDbBlockTableRecord, AcDbPolyline, AcGeMatrix3d, AcGePoint2d,
    type AcDbDatabase, type AcDbUnitsValue, type AcGePoint3d } from "@mlightcad/data-model";
import { dxfUnitMillimeters } from "./dxf-floor-plan";
import type { FurnitureProfile } from "./floor-plan-editor/furniture-symbols";
import type { RoomPoint } from "./room-location";

export function cadFurnitureDrawingUnit(db: AcDbDatabase) {
    const unitMm = dxfUnitMillimeters(db.insunits);
    if (!unitMm) throw new Error("请核对 INSUNITS 与实际绘图单位。家具图块支持毫米、厘米、米、英寸和英尺。");
    return unitMm;
}

function furnitureLinework(profile: FurnitureProfile, unitMm: number, rotation = 0) {
    const cos = Math.cos(rotation), sin = Math.sin(rotation);
    return profile.paths.map(({ points, closed }) => AcDbPolyline.from2dPoints(points.map(({ x, y }) => {
        const u = x * profile.widthMm / unitMm, v = y * profile.depthMm / unitMm;
        return new AcGePoint2d(u * cos - v * sin, u * sin + v * cos);
    }), closed));
}

export class CadFurniturePlacementPreview extends AcEdPreviewJig<AcGePoint3d> {
    private point: RoomPoint = { x: 0, y: 0 };
    private readonly paths: AcDbPolyline[];

    constructor(private readonly cadView: AcEdBaseView, profile: FurnitureProfile, unitMm: number, rotation: number) {
        super(cadView);
        this.paths = furnitureLinework(profile, unitMm, rotation);
    }

    override update({ x, y }: AcGePoint3d) {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const move = AcGeMatrix3d.makeTranslation(x - this.point.x, y - this.point.y, 0);
        for (const path of this.paths) path.transformBy(move);
        this.point = { x, y };
    }

    override render() { this.cadView.addTransientEntity(this.paths); }

    override end() {
        for (const path of this.paths) this.cadView.removeTransientEntity(path.objectId);
    }
}

export function insertCadFurnitureBlock(db: AcDbDatabase, profile: FurnitureProfile, point: RoomPoint, rotation: number) {
    const unitMm = cadFurnitureDrawingUnit(db);
    const layer = db.tables.layerTable.getAt(db.clayer);
    if (layer?.isOff || layer?.isFrozen || layer?.isLocked) throw new Error("当前图层已关闭、冻结或锁定，请切换到可编辑的可见图层。");
    const table = db.tables.blockTable;
    const name = `JYZ_FURN_V1_${profile.id.toUpperCase()}_U${db.insunits}`;
    const insert = new AcDbBlockReference(name);
    insert.position = { ...point, z: 0 };
    insert.rotation = rotation;
    insert.layer = db.clayer;
    acapRunDatabaseEdit(db, "INSERT", () => {
        if (!table.getAt(name)) {
            const record = new AcDbBlockTableRecord({ name, blockInsertUnits: db.insunits as AcDbUnitsValue });
            table.add(record);
            record.appendEntity(furnitureLinework(profile, unitMm));
        }
        table.modelSpace.appendEntity(insert);
    });
    return insert.objectId;
}
