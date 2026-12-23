import { AcApDocManager, isModelSpaceDatabase, type AcApDocument } from "@mlightcad/cad-simple-viewer";
import { AcDb2dPolyline, AcDbBlockReference, AcDbCurve, AcDbPolyline, AcDbPoly2dType, AcGeBox2d } from "@mlightcad/data-model";
import type { CanvasFurnitureCatalog } from "@infinite-canvas/core/furniture-catalog";
import { defineComponent, h, ref, watch, type PropType } from "vue";
import { CadFurniturePicker } from "./cad-furniture-picker";
import { cadFurnitureDefaultFront } from "./cad-room-furniture";
import type { CadFurnitureProduct } from "./cad-furniture-product";
import { cadFloorPlanTransform, type CadFloorPlanRegistration } from "./cad-floor-plan-registration";
import { cadDataSourceLabels, cadRoomDataPosition, cadRoomOriginPosition, type CadRoomDataRow } from "./cad-room-data";
import type { CadRoomFurnitureReview, CadRoomScan, CadScannedRoom } from "./cad-room-scan";
import type { CadDivider } from "./cad-room-topology";
import { areCadRoomLinks, cadRoomLinkSources, cadRoomRoles, hasCadRoomLinkSources, isCadBoundaryType, isCadFurnitureLineType, isCadFurnitureType, isCadRoomEntity, resolveCadRoomEntity,
    type CadFurnitureLine, type CadFurnitureLink, type CadRoomLink, type CadRoomRole } from "./cad-room-links";
import { furniturePresets, type FurnitureSymbol, type PlanPoint } from "./floor-plan-editor/layout";
import { furnitureProfileFromCadBlock } from "./floor-plan-editor/furniture-symbols";
import type { FurnitureCatalogItem } from "./furniture-catalog";
import type { InteriorWorkflowRoom } from "./interior-workflow-persistence";
import { isRoomLocationValid } from "./room-location";

const roles = Object.keys(cadRoomRoles) as CadRoomRole[];

export const CadRoomLinksPanel = defineComponent({
    props: {
        doc: { type: Object as PropType<AcApDocument>, required: true },
        registration: { type: Object as PropType<CadFloorPlanRegistration>, required: true },
        rooms: { type: Array as PropType<InteriorWorkflowRoom[]>, required: true },
        initialRoomId: String,
        links: { type: Array as PropType<CadRoomLink[]>, required: true },
        products: { type: Array as PropType<CadFurnitureProduct[]>, required: true },
        catalog: { type: Object as PropType<CanvasFurnitureCatalog>, required: true },
        bindProduct: { type: Function as PropType<(link: CadFurnitureLink, item: FurnitureCatalogItem) => Promise<boolean>>, required: true },
        busy: Boolean,
        recognizing: Boolean,
        scan: Object as PropType<CadRoomScan>,
        furnitureReview: Object as PropType<CadRoomFurnitureReview>,
        progress: String,
        workspaceStatus: String,
        measurementsStale: Boolean,
        dividers: Array as PropType<CadDivider[]>,
        hasPlanVariant: Boolean,
        pickFurnitureFront: { type: Function as PropType<(link: CadFurnitureLink) => Promise<PlanPoint | undefined>>, required: true },
    },
    emits: {
        change: (_links: CadRoomLink[], _refreshMeasurements?: boolean, _refreshRoomId?: string) => true, openFurnitureLibrary: (_roomId: string) => true,
        scanRooms: (_useVision: boolean, _furnitureRoomId?: string) => true, cancelRecognition: () => true, close: () => true,
        addDivider: () => true, removeDivider: (_index: number) => true,
        pickRoomRange: (_room: CadScannedRoom) => true,
    },
    setup(props, { emit }) {
        const roomId = ref(props.rooms.find(({ id }) => id === props.initialRoomId)?.id ?? props.rooms[0]?.id ?? "");
        const status = ref("");
        const symbol = ref<FurnitureSymbol | "">("");
        const furnitureName = ref("");
        const editingFurniture = ref<string>();
        const editedCategory = ref<FurnitureSymbol | "">("");
        const editedName = ref("");
        const productHandle = ref<string>();
        const selectedSuggestions = ref(new Set<string>());
        watch(() => props.furnitureReview, () => selectedSuggestions.value.clear());
        watch(() => [props.rooms, props.scan?.rooms] as const, ([rooms, scanned]) => {
            if (![...rooms, ...(scanned ?? [])].some(({ id }) => id === roomId.value)) roomId.value = rooms[0]?.id ?? scanned?.find(({ labelPoint }) => labelPoint)?.id ?? "";
        }, { immediate: true });

        function withActiveModel(action: (manager: AcApDocManager) => void) {
            if (props.busy) return;
            const manager = AcApDocManager.instance;
            const { database } = props.doc;
            if (manager.curDocument !== props.doc || database.tilemode !== 1
                || !isModelSpaceDatabase(database) || manager.commandManager.activeCommand) {
                status.value = "请切换到当前图纸的 Model 标签，并结束正在执行的 CAD 命令。";
                return;
            }
            status.value = "";
            action(manager);
        }

        function focusRoom(room: InteriorWorkflowRoom) {
            withActiveModel(({ curView }) => {
                const boundary = props.links.find((link) => link.roomId === room.id && link.role === "boundary");
                const extents = boundary && resolveCadRoomEntity(props.doc, boundary)?.geometricExtents;
                if (extents && !extents.isEmpty()) {
                    curView.zoomTo(new AcGeBox2d().setFromPoints([extents.min, extents.max]));
                    return;
                }
                const { location } = room;
                if (!isRoomLocationValid(location, props.registration.floorPlanId)) return;
                const points = location.points.map(cadFloorPlanTransform(props.registration).toCad);
                if (points.some(({ x, y }) => !Number.isFinite(x) || !Number.isFinite(y))) {
                    status.value = "房间坐标超出配准范围，请重新核对控制点。";
                    return;
                }
                curView.zoomTo(new AcGeBox2d().setFromPoints(points));
            });
        }

        function addSelection(room: InteriorWorkflowRoom, role: CadRoomRole, measurement?: { handles: string[]; category: FurnitureSymbol | ""; name: string }) {
            withActiveModel(({ curView }) => {
                const model = props.doc.database.tables.blockTable.modelSpace;
                const selected = measurement?.handles ?? curView.selectionSet.ids;
                if (role === "boundary") {
                    const [handle] = selected;
                    const entity = handle && model.getIdAt(handle);
                    if (selected.length !== 1 || !(entity instanceof AcDbPolyline || entity instanceof AcDb2dPolyline)
                        || !entity.closed || (entity instanceof AcDb2dPolyline && entity.polyType !== AcDbPoly2dType.SimplePoly)
                        || entity.normal.x !== 0 || entity.normal.y !== 0 || entity.normal.z !== 1
                        || !isCadBoundaryType(entity.dxfTypeName)) {
                        status.value = "请选择一条位于模型空间 XY 平面上的二维闭合多段线。";
                        return;
                    }
                    if (props.links.some((link) => link.role === "boundary" && link.roomId !== room.id
                        && link.handle.toUpperCase() === handle.toUpperCase())) {
                        status.value = "此轮廓已关联到其他房间，请选择另一条轮廓或先移除原关联。";
                        return;
                    }
                    emit("change", [...props.links.filter((link) => link.roomId !== room.id || link.role !== "boundary"),
                        { roomId: room.id, role, handle, type: entity.dxfTypeName }]);
                    status.value = "已关联房间边界。保存到项目时校验并更新画布。";
                    return;
                }
                const existingFurniture = new Map(props.links.flatMap((link) =>
                    link.role === "furniture" ? [[link.handle.toUpperCase(), link] as const] : []));
                const groupedHandles = new Set(props.links.flatMap((link) => link.role === "furniture" && link.members
                    ? cadRoomLinkSources(link).map(({ handle }) => handle.toUpperCase()) : []));
                const added = selected.flatMap((handle): CadRoomLink[] => {
                    const entity = model.getIdAt(handle);
                    const type = entity?.dxfTypeName;
                    if (!type || !isCadRoomEntity(handle, type) || groupedHandles.has(handle.toUpperCase())) return [];
                    if (role !== "furniture") return [{ roomId: room.id, role, handle, type }];
                    if (!isCadFurnitureType(type)) return [];
                    if (type !== "INSERT" && (!(entity instanceof AcDbCurve) || !entity.closed)) return [];
                    const previous = existingFurniture.get(handle.toUpperCase());
                    const profile = entity instanceof AcDbBlockReference ? furnitureProfileFromCadBlock(entity.blockName) : undefined;
                    const category = measurement?.category || symbol.value || previous?.symbol || profile?.symbol;
                    if (!category || (previous && previous.roomId !== room.id)) return [];
                    return [{ roomId: room.id, role, handle, type, symbol: category,
                        name: measurement ? measurement.name.trim() || undefined : furnitureName.value.trim() || previous?.name,
                        front: previous?.front ?? (profile ? cadFurnitureDefaultFront : undefined), catalogId: previous?.catalogId }];
                });
                if (!added.length) {
                    status.value = !selected.length ? "请先在图纸中点选或框选图元。"
                        : role === "furniture" ? "请选择家具块、圆或闭合轮廓，并指定家具类别。已归属其他房间的家具需先移除原关联。"
                            : "选集没有可关联的模型空间线条、曲线或块。";
                    return;
                }
                const handles = new Set(added.map(({ handle }) => handle.toUpperCase()));
                emit("change", [...props.links.filter((link) => link.role === "boundary" || link.roomId !== room.id || !handles.has(link.handle.toUpperCase())), ...added],
                    Boolean(measurement));
                const skipped = selected.length - added.length;
                if (measurement) editingFurniture.value = undefined;
                if (role === "furniture") furnitureName.value = "";
                status.value = `已将 ${added.length} 个图元归为${cadRoomRoles[role]}。${skipped ? `跳过 ${skipped} 个不支持的图元。` : ""}保存到项目后生效。`;
            });
        }

        function addFurnitureGroup(room: InteriorWorkflowRoom) {
            withActiveModel(({ curView }) => {
                const category = symbol.value;
                if (!category) { status.value = "请先选择家具类别。"; return; }
                const model = props.doc.database.tables.blockTable.modelSpace;
                const selected = curView.selectionSet.ids;
                const sources = selected.flatMap((handle): CadFurnitureLine[] => {
                    const entity = model.getIdAt(handle);
                    const type = entity?.dxfTypeName;
                    return type && isCadFurnitureLineType(type) && isCadRoomEntity(handle, type) ? [{ handle, type }] : [];
                });
                if (sources.length < 2 || sources.length !== selected.length) {
                    status.value = "请选择同一件家具的两条或更多二维线条、圆弧或多段线。";
                    return;
                }
                const selectedHandles = new Set(sources.map(({ handle }) => handle.toUpperCase()));
                if (props.links.some((link) => (link.roomId === room.id || link.role === "furniture")
                    && cadRoomLinkSources(link).some(({ handle }) => selectedHandles.has(handle.toUpperCase())))) {
                    status.value = "选集包含已关联的图元，请先移除对应关联。";
                    return;
                }
                const [first, ...members] = sources;
                const name = furnitureName.value.trim() || undefined;
                emit("change", [...props.links, { ...first, members, roomId: room.id, role: "furniture", symbol: category, name }]);
                furnitureName.value = "";
                status.value = `已将 ${sources.length} 个图元关联为一件${name ?? furniturePresets[category].label}。保存到项目后生效。`;
            });
        }

        async function markFront(link: CadFurnitureLink) {
            showSelection([link]);
            const front = await props.pickFurnitureFront(link);
            if (front && props.links.includes(link)) {
                emit("change", props.links.map((item) => item === link ? { ...link, front } : item), true);
                status.value = "已标记家具正面。保存到项目后生效。";
            }
        }

        function showSelection(links: CadRoomLink[]) {
            withActiveModel(({ curView }) => {
                const sources = links.flatMap(cadRoomLinkSources);
                const handles = sources.filter((source) => resolveCadRoomEntity(props.doc, source)).map(({ handle }) => handle);
                curView.selectionSet.clear();
                curView.selectionSet.add(handles);
                const missing = sources.length - handles.length;
                status.value = `已选中 ${handles.length} 个关联图元。${missing ? `另有 ${missing} 个已删除或类型已变更。` : ""}`;
            });
        }

        function focusDataRow(row: CadRoomDataRow) {
            withActiveModel(({ curView }) => {
                const model = props.doc.database.tables.blockTable.modelSpace;
                const handles = row.handles.filter((handle) => model.getIdAt(handle));
                if (handles.length !== row.handles.length) {
                    status.value = "部分图元已变化，请重新读取房间。";
                    return;
                }
                curView.selectionSet.clear();
                curView.selectionSet.add(handles);
                const { width, height } = props.registration;
                const { toCad } = cadFloorPlanTransform(props.registration);
                const points = row.source === "unresolved" || (row.kind === "furniture" && row.source !== "candidate")
                    ? handles.flatMap((handle) => {
                        const extents = model.getIdAt(handle)?.geometricExtents;
                        return extents && !extents.isEmpty() ? [extents.min, extents.max] : [];
                    })
                    : [row.point, row.end ?? row.point].flatMap(({ x, y }) =>
                        [-0.065, 0.065].flatMap((dx) => [-0.065, 0.065].map((dy) => toCad({ x: x / width + dx, y: y / height + dy }))));
                if (points.length) curView.zoomTo(new AcGeBox2d().setFromPoints(points));
                status.value = `已定位「${row.name}」。`;
            });
        }

        function removeSelection(room: InteriorWorkflowRoom) {
            withActiveModel(({ curView }) => {
                const selection = curView.selectionSet;
                const links = props.links.filter((link) => link.role === "boundary" || link.roomId !== room.id
                    || !cadRoomLinkSources(link).some(({ handle }) => selection.has(handle)));
                const removed = props.links.length - links.length;
                if (removed) emit("change", links);
                status.value = removed ? `已移除 ${removed} 个关联。保存到项目后生效。` : "选中图元与当前房间无关联。";
            });
        }

        function removeUnresolvedLink(room: InteriorWorkflowRoom, row: CadRoomDataRow) {
            const link = props.links.find((item) => item.roomId === room.id && item.role === row.kind
                && item.handle.toUpperCase() === row.handles[0]);
            if (!link) return;
            emit("change", props.links.filter((item) => item !== link), true);
            status.value = "已移除该条关联。保存到项目后生效。";
        }

        function adoptFurniture(review: CadRoomFurnitureReview) {
            withActiveModel(() => {
                if (props.measurementsStale || props.furnitureReview !== review || review.roomId !== roomId.value) return;
                const chosen = review.suggestions.flatMap(({ link }) => selectedSuggestions.value.has(link.handle)
                    ? [{ ...link, identifiedBy: undefined }] : []);
                if (!chosen.length) return;
                const occupied = new Set(props.links.flatMap(cadRoomLinkSources).map(({ handle }) => handle.toUpperCase()));
                const next = [...props.links, ...chosen];
                if (chosen.some((link) => !hasCadRoomLinkSources(props.doc, link)
                    || cadRoomLinkSources(link).some(({ handle }) => occupied.has(handle.toUpperCase()))) || !areCadRoomLinks(next)) {
                    status.value = "所选家具的图元已变化或已有其他关联，请重新补识。";
                    return;
                }
                emit("change", next, true, review.roomId);
                status.value = `已采用 ${chosen.length} 件家具。保存到项目后生图可用。`;
            });
        }

        return () => {
            const room = props.rooms.find(({ id }) => id === roomId.value);
            const links = props.links.filter((link) => link.roomId === room?.id);
            const boundary = links.find((link) => link.role === "boundary");
            const hasRoomRange = Boolean(boundary) || isRoomLocationValid(room?.location, props.registration.floorPlanId);
            const scanned = props.scan?.rooms.find(({ id }) => id === roomId.value);
            const scanData = scanned?.data;
            const measured = scanData?.measured;
            const pending = props.scan?.rooms.filter(({ labelPoint, location }) => !!labelPoint && !location) ?? [];
            const located = props.rooms.filter(({ location }) => isRoomLocationValid(location, props.registration.floorPlanId));
            const unlocated = props.rooms.filter(({ id }) => !located.some((room) => room.id === id) && !pending.some((room) => room.id === id));
            const pendingCount = (pending.length || props.scan?.labelsWithoutRange?.length || 0) + unlocated.length;
            const selectRoom = (id: string) => { roomId.value = id; productHandle.value = undefined; editingFurniture.value = undefined; status.value = ""; };
            const target = scanned ?? room;
            const furnishings = links.filter((link): link is CadFurnitureLink => link.role === "furniture");
            const rangeChanged = measured && room?.location && scanned?.location
                && JSON.stringify(room.location.points) !== JSON.stringify(scanned.location.points);
            const dataStale = props.measurementsStale || rangeChanged;
            const shownData = measured && !dataStale ? measured : undefined;
            const review = !dataStale && props.furnitureReview?.roomId === roomId.value ? props.furnitureReview : undefined;
            const dataRow = (row: CadRoomDataRow) => {
                const linked = row.kind === "furniture" && furnishings.find((link) => link.handle.toUpperCase() === row.handles[0]);
                const canEdit = room && (linked || row.canAssociate);
                return h("li", { key: row.id }, [
                    h("div", { class: "cad-room-data-row" }, [
                        h("span", row.source === "unresolved" || row.id.startsWith("S-") ? row.name : `${row.id} ${row.name}`),
                        row.source === "unresolved" && room ? h("button", { disabled: props.busy,
                            onClick: () => removeUnresolvedLink(room, row), "aria-label": `移除 ${row.name} 的关联` }, "移除关联") : null,
                        h("button", { disabled: props.busy, onClick: () => focusDataRow(row),
                            "aria-label": `定位 ${row.id} ${row.name}`, title: row.handles.join("、") || undefined }, "定位"),
                    ]),
                    h("small", [row.size, row.shape, row.direction,
                        row.source === "candidate" && (shownData?.source === "derived" || shownData?.source === "vision")
                            ? "待核房间归属 · 图元候选" : cadDataSourceLabels[row.source]]
                        .filter(Boolean).join(" · ")),
                    row.source !== "unresolved" && shownData ? h("small", cadRoomDataPosition(row, shownData)) : null,
                    canEdit ? h("button", { disabled: props.busy, onClick: () => {
                        editingFurniture.value = editingFurniture.value === row.id ? undefined : row.id;
                        editedCategory.value = linked ? linked.symbol : "";
                        editedName.value = linked ? linked.name ?? "" : "";
                        status.value = "";
                    }, "aria-expanded": editingFurniture.value === row.id }, linked ? "修改类别" : "关联为家具") : null,
                    canEdit && editingFurniture.value === row.id ? h("div", [
                        h("div", { class: "cad-room-link-toolbar" }, [
                            h("select", { "aria-label": "家具类别", value: editedCategory.value, disabled: props.busy,
                                onChange: (event: Event) => { editedCategory.value = (event.target as HTMLSelectElement).value as FurnitureSymbol | ""; } }, [
                                h("option", { value: "" }, "选择类别"),
                                ...Object.entries(furniturePresets).map(([id, { label }]) => h("option", { key: id, value: id }, label)),
                            ]),
                            h("input", { "aria-label": "家具名称", placeholder: "名称（可选）", maxlength: 60, value: editedName.value,
                                disabled: props.busy, onInput: (event: Event) => { editedName.value = (event.target as HTMLInputElement).value; } }),
                        ]),
                        h("button", {
                            disabled: props.busy || !editedCategory.value,
                            onClick: () => {
                                const category = editedCategory.value;
                                if (!room || !category) return;
                                if (!linked) {
                                    addSelection(room, "furniture", { handles: row.handles, category, name: editedName.value });
                                    return;
                                }
                                emit("change", props.links.map((link) => link === linked
                                    ? { ...linked, symbol: category, name: editedName.value.trim() || undefined,
                                        identifiedBy: undefined, front: linked.identifiedBy === "vision" && linked.symbol !== category ? undefined : linked.front } : link), true);
                                editingFurniture.value = undefined;
                                status.value = "家具类别已更新，保存到项目后生图可用。";
                            },
                        }, "应用"),
                    ]) : null,
                ]);
            };
            const listed = shownData?.rows.filter(({ source }) => source !== "candidate" && source !== "unresolved") ?? [];
            const candidates = shownData?.rows.filter(({ source }) => source === "candidate" || source === "unresolved") ?? [];
            return h("aside", { class: "cad-registration cad-room-links cad-room-sidebar", "aria-label": "房间" }, [
                h("div", { class: "cad-registration-bar" }, [
                    h("strong", "房间"),
                    h("button", { disabled: props.busy, onClick: () => emit("close") }, "关闭"),
                ]),
                h("div", { class: "cad-room-link-toolbar cad-room-scan-controls" }, [
                    h("button", {
                        class: "cad-room-primary", disabled: props.busy,
                        onClick: () => withActiveModel(() => emit("scanRooms", false)),
                    }, props.recognizing ? "正在识别…" : "识别房间"),
                    props.recognizing ? h("button", { onClick: () => emit("cancelRecognition") }, "取消") : null,
                ]),
                props.recognizing ? h("p", { role: "status" }, props.progress) : props.scan
                    ? h("p", { class: "cad-room-scan-summary", role: "status" }, `${located.length} 个房间有范围${pendingCount ? ` · ${pendingCount} 个待圈定` : ""}`)
                    : h("p", "从当前户型版次读取房间范围和家具图元。"),
                props.workspaceStatus && !props.recognizing ? h("p", { class: "cad-room-secondary", role: "status" }, props.workspaceStatus) : null,
                target || located.length || pending.length ? h("div", { class: "cad-room-link-toolbar" }, [
                    h("select", {
                        "aria-label": "选择房间", value: roomId.value, disabled: props.busy,
                        onChange: (event: Event) => selectRoom((event.target as HTMLSelectElement).value),
                    }, [
                        located.length ? h("optgroup", { label: "已有范围" }, located.map(({ id, name, location }) =>
                            h("option", { key: id, value: id }, name + (location?.approximate ? " · 推算" : "")))) : null,
                        pending.length || unlocated.length ? h("optgroup", { label: "待圈定" },
                            [...pending, ...unlocated]
                                .map(({ id, name }) => h("option", { key: id, value: id }, name))) : null,
                    ]),
                    h("button", {
                        disabled: props.busy || (!hasRoomRange && !scanned?.labelPoint),
                        onClick: () => {
                            if (room && hasRoomRange) { focusRoom(room); return; }
                            if (!scanned?.labelPoint) return;
                            const { toCad } = cadFloorPlanTransform(props.registration);
                            const { x, y } = scanned.labelPoint;
                            withActiveModel(({ curView }) => curView.zoomTo(new AcGeBox2d().setFromPoints([
                                toCad({ x: x - 0.09, y: y - 0.09 }), toCad({ x: x + 0.09, y: y + 0.09 }),
                            ])));
                        },
                    }, "定位"),
                    target && !boundary ? h("button", {
                        disabled: props.busy, onClick: () => withActiveModel(() => emit("pickRoomRange", target)),
                    }, hasRoomRange ? "调整范围" : "圈定范围") : null,
                ]) : null,
                dataStale ? h("p", { class: "cad-room-secondary" }, "图纸或房间资料已变化，重新识别房间可更新量测和定位。")
                    : shownData ? h("section", { class: "cad-room-data" }, [
                    h("strong", "房间数据"),
                    h("p", [
                        { closed: "CAD 闭合范围", derived: "CAD 推算范围", vision: "AI 识别范围", manual: "手工选区" }[shownData.source],
                        shownData.size, shownData.area !== undefined ? `选区面积 ${shownData.area.toFixed(2)} m²` : "",
                    ].filter(Boolean).join(" · ")),
                    scanned?.location ? h("p", { class: "cad-room-secondary" },
                        "选区外接范围左上点 " + cadRoomOriginPosition(scanned.location, props.registration, shownData)) : null,
                    h("p", { class: "cad-room-secondary" }, "坐标从户型底图左上角起算，X 向右，Y 向下。保存到项目后，房间生图会读取最新 CAD 关联。"),
                    h("div", [
                        h("strong", "墙、门窗与开放分界"),
                        listed.some(({ kind }) => kind !== "furniture")
                            ? h("ul", listed.filter(({ kind }) => kind !== "furniture").map(dataRow))
                            : h("p", "暂无可量测的已关联墙门窗，生成时按户型图核对。"),
                    ]),
                    h("div", [
                        h("strong", "已读取的家具"),
                        listed.some(({ kind }) => kind === "furniture")
                            ? h("ul", listed.filter(({ kind }) => kind === "furniture").map(dataRow))
                            : h("p", "暂无可确认类别的家具。"),
                    ]),
                    h("div", { class: "cad-room-link-toolbar" }, [
                        h("button", { disabled: props.busy, onClick: () => withActiveModel(() => emit("scanRooms", true, roomId.value)) }, "AI 补识本房家具"),
                    ]),
                    review?.notice ? h("p", { class: "cad-room-secondary", role: "status" }, review.notice) : null,
                    review?.suggestions.length ? h("div", [
                        h("strong", "家具识别建议"),
                        h("p", { class: "cad-room-secondary" }, "勾选属于本房的家具。采用并保存到项目后供生图使用。"),
                        h("ul", review.suggestions.map(({ link, row }) => h("li", { key: link.handle }, [
                            h("div", { class: "cad-room-data-row" }, [
                                h("label", [
                                    h("input", {
                                        type: "checkbox", disabled: props.busy, checked: selectedSuggestions.value.has(link.handle),
                                        onChange: (event: Event) => {
                                            if ((event.target as HTMLInputElement).checked) selectedSuggestions.value.add(link.handle);
                                            else selectedSuggestions.value.delete(link.handle);
                                        },
                                    }),
                                    " " + row.name,
                                ]),
                                h("button", { disabled: props.busy, onClick: () => focusDataRow(row),
                                    "aria-label": `定位 ${row.name} ${row.handles[0]}` }, "定位"),
                            ]),
                            h("small", [row.size, row.shape, row.direction, cadRoomDataPosition(row, shownData)].filter(Boolean).join(" · ")),
                        ]))),
                        h("button", { disabled: props.busy || !selectedSuggestions.value.size, onClick: () => adoptFurniture(review) }, "采用所选"),
                    ]) : null,
                    candidates.length || scanData?.details.length ? h("details", { key: roomId.value, class: "cad-room-disclosure" }, [
                        h("summary", `候选与未读项${candidates.length ? ` · ${candidates.length}` : ""}`),
                        candidates.length ? h("ul", candidates.map(dataRow)) : null,
                        ...(scanData?.details.map((detail) => h("p", detail)) ?? []),
                    ]) : null,
                ]) : scanData ? h("details", { key: (props.scan?.id ?? "") + roomId.value, class: "cad-room-disclosure" }, [
                    h("summary", "房间数据"),
                    h("p", scanData.summary),
                    review?.notice ? h("p", review.notice) : null,
                    scanned?.location ? h("p", "重新识别可查看逐项量测并定位图元。")
                        : h("ul", scanData.details.map((detail, index) => h("li", { key: index }, detail))),
                ]) : null,
                h("details", { class: "cad-room-disclosure" }, [
                    h("summary", "高级工具"),
                    props.scan?.issue ? h("p", props.scan.issue) : null,
                    (props.scan?.labelsWithoutRange?.length && !pending.length) ? h("p", "待圈定 · " + props.scan.labelsWithoutRange.join("、")) : null,
                    h("div", { class: "cad-room-link-toolbar" }, [
                    h("button", { disabled: props.busy, onClick: () => withActiveModel(() => emit("scanRooms", true)) }, "AI 辅助识别全屋"),
                        props.hasPlanVariant ? h("button", { disabled: props.busy, onClick: () => withActiveModel(() => emit("addDivider")) }, "添加开放分界") : null,
                    ]),
                    props.dividers?.length ? h("details", [
                        h("summary", "开放分界 · " + props.dividers.length + " 条"),
                        h("ul", { class: "cad-registration-points" }, props.dividers.map(({ start, end }, index) => h("li", { key: index }, [
                            h("span", [start, end].map(({ x, y }) => "(" + x.toFixed(0) + ", " + y.toFixed(0) + ")").join(" → ")),
                            h("button", {
                                disabled: props.busy, "aria-label": "移除第 " + (index + 1) + " 条开放分界",
                                onClick: () => emit("removeDivider", index),
                            }, "移除"),
                        ]))),
                    ]) : null,
                    room ? h("div", [
                        h("p", "选中一条闭合多段线可设置房间边界。保存到项目后，画布自动使用该范围。"),
                        h("div", { class: "cad-room-link-toolbar" }, [
                            h("select", {
                                "aria-label": "家具类别", value: symbol.value, disabled: props.busy,
                                onChange(event: Event) { symbol.value = (event.target as HTMLSelectElement).value as FurnitureSymbol | ""; },
                            }, [h("option", { value: "" }, "自动识别库内图块"),
                                ...Object.entries(furniturePresets).map(([id, { label }]) => h("option", { key: id, value: id }, label))]),
                            h("button", { disabled: props.busy || !room, onClick: () => room && emit("openFurnitureLibrary", room.id) }, "插入家具"),
                        ]),
                        h("div", { class: "cad-room-link-toolbar" }, [
                            h("input", {
                                "aria-label": "家具名称", placeholder: "家具名称（可选）", maxlength: 60,
                                value: furnitureName.value, disabled: props.busy,
                                onInput(event: Event) { furnitureName.value = (event.target as HTMLInputElement).value; },
                            }),
                            h("button", { disabled: props.busy || !room, onClick: () => room && addFurnitureGroup(room) }, "合为一件家具"),
                        ]),
                        h("ul", { class: "cad-registration-points cad-room-link-list" }, roles.map((role) => {
                            const items = links.filter((link) => link.role === role);
                            return h("li", { key: role }, [
                                h("span", `${cadRoomRoles[role]} · ${items.length}`),
                                h("button", {
                                    disabled: props.busy || !room, "aria-label": `将选集加入${cadRoomRoles[role]}`,
                                    onClick: () => room && addSelection(room, role),
                                }, role === "boundary" && items.length ? "替换边界" : "关联选中"),
                                h("button", {
                                    disabled: props.busy || !items.length, "aria-label": `查看已关联的${cadRoomRoles[role]}`,
                                    onClick: () => showSelection(items),
                                }, "查看"),
                            ]);
                        })),
                        furnishings.length ? h("ul", { class: "cad-registration-points cad-room-link-list cad-furniture-links", "aria-label": "已关联家具" }, furnishings.map((link, index) => {
                            const entity = resolveCadRoomEntity(props.doc, link);
                            const profile = entity instanceof AcDbBlockReference ? furnitureProfileFromCadBlock(entity.blockName) : undefined;
                            const title = `F${index + 1} ${link.name ?? (profile?.symbol === link.symbol ? profile.label : furniturePresets[link.symbol].label)}`;
                            const product = props.products.find(({ catalogId }) => catalogId === link.catalogId);
                            const canMarkFront = link.type !== "CIRCLE" || Boolean(link.members);
                            const directionStatus = link.front ? "正面已指定" : "正面未指定";
                            const sourceStatus = link.members ? `${link.members.length + 1} 个图元 · ${directionStatus}`
                                : canMarkFront ? directionStatus : "取自闭合轮廓";
                            return h("li", { key: link.handle }, [
                                h("div", { class: "cad-furniture-actions" }, [
                                    h("button", { disabled: props.busy, onClick: () => showSelection([link]), title: `在图纸中选中 · ${link.handle}` }, title),
                                    h("span", sourceStatus),
                                    canMarkFront ? h("button", { disabled: props.busy, "aria-label": `指定 ${title} 的正面`, onClick: () => void markFront(link) }, link.front ? "重取正面" : "指定正面") : null,
                                ]),
                                h("div", { class: "cad-furniture-actions" }, [
                                    product ? h("img", { src: product.imageDataUrl, alt: "", class: "cad-furniture-thumbnail" }) : null,
                                    h("span", product ? `${product.name} · ${product.catalogId}` : "未绑定商品"),
                                    h("button", { disabled: props.busy, "aria-label": `为 ${title} ${product ? "换绑商品" : "选择商品"}`,
                                        "aria-expanded": productHandle.value === link.handle,
                                        onClick: () => { productHandle.value = link.handle; status.value = ""; } }, product ? "换绑" : "选择商品"),
                                    link.catalogId ? h("button", { disabled: props.busy, "aria-label": `解除 ${title} 的商品绑定`, onClick: () => {
                                        emit("change", props.links.map((item) => item === link ? { ...link, catalogId: undefined } : item));
                                        status.value = "已解除商品绑定。保存到项目后生效。";
                                    } }, "解绑") : null,
                                ]),
                                productHandle.value === link.handle ? h(CadFurniturePicker, {
                                    title, catalog: props.catalog, catalogId: link.catalogId, busy: props.busy,
                                    onClose: () => { productHandle.value = undefined; },
                                    onSelect: async (item: FurnitureCatalogItem) => {
                                        if (!await props.bindProduct(link, item)) return;
                                        productHandle.value = undefined;
                                        status.value = `已为 ${title} 绑定 ${item.name}。保存到项目后生效。`;
                                    },
                                }) : null,
                            ]);
                        })) : null,
                        boundary ? h("button", { disabled: props.busy, onClick: () => {
                            emit("change", props.links.filter((link) => link !== boundary));
                            status.value = "已移除房间边界，保存到项目后生效。";
                        } }, "移除房间边界") : null,
                        h("button", { disabled: props.busy || !links.some((link) => link.role !== "boundary"), onClick: () => room && removeSelection(room) }, "移除选中图元的关联"),
                    ]) : null,
                ]),
                status.value ? h("p", { role: "status" }, status.value) : null,
            ]);
        };
    },
});
