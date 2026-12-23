import { defineComponent, h, ref, type PropType } from "vue";
import { furnitureProfiles, type FurnitureProfile } from "./floor-plan-editor/furniture-symbols";
import type { InteriorWorkflowRoom } from "./interior-workflow-persistence";

export const CadFurnitureLibrary = defineComponent({
    props: {
        rooms: { type: Array as PropType<InteriorWorkflowRoom[]>, default: () => [] },
        initialRoomId: String,
        roomAvailability: String,
        busy: Boolean,
        picking: Boolean,
    },
    emits: {
        place: (_profile: FurnitureProfile, _rotation: number, _roomId: string) => true,
        viewRoom: (_roomId: string) => true,
        close: () => true,
    },
    setup(props, { emit }) {
        const selected = ref(furnitureProfiles[0].id);
        const room = ref(props.initialRoomId ?? "");
        const rotation = ref("0");
        return () => {
            const profile = furnitureProfiles.find(({ id }) => id === selected.value) ?? furnitureProfiles[0];
            return h("aside", { class: "cad-registration cad-furniture-library", "aria-label": "家具图块库" }, [
                h("div", { class: "cad-registration-bar" }, [
                    h("strong", "家具图块库"),
                    h("button", { disabled: props.busy, onClick: () => emit("close") }, "关闭"),
                ]),
                h("div", { class: "cad-furniture-block-grid", role: "group", "aria-label": "家具线稿" }, furnitureProfiles.map((item) => {
                    const { widthMm, depthMm } = item;
                    return h("button", {
                        type: "button", key: item.id, disabled: props.busy, "aria-pressed": item.id === selected.value,
                        onClick: () => { selected.value = item.id; },
                    }, [
                        h("svg", {
                            viewBox: `${-widthMm * 0.6} ${-depthMm * 0.6} ${widthMm * 1.2} ${depthMm * 1.2}`,
                            fill: "none", stroke: "currentColor", "aria-hidden": "true",
                        }, item.paths.map(({ points, closed }) => h(closed ? "polygon" : "polyline", {
                            points: points.map(({ x, y }) => `${x * widthMm},${-y * depthMm}`).join(" "),
                            "vector-effect": "non-scaling-stroke",
                        }))),
                        h("span", item.label),
                        h("small", `${widthMm} × ${depthMm} mm`),
                    ]);
                })),
                h("form", { class: "cad-furniture-placement", onSubmit: (event: Event) => {
                    event.preventDefault();
                    const degrees = Number(rotation.value);
                    if (!props.busy && Number.isFinite(degrees)) emit("place", profile, degrees % 360, room.value);
                } }, [
                    h("div", { class: "cad-room-link-toolbar" }, [
                        h("label", ["旋转（°）", h("input", {
                            type: "number", step: "any", value: rotation.value, disabled: props.busy, title: "0° 正面朝 CAD 的 +Y，正角度逆时针旋转",
                            onInput: (event: Event) => { rotation.value = (event.target as HTMLInputElement).value; },
                        })]),
                        props.rooms.length ? h("label", ["归属房间", h("select", {
                            value: room.value, disabled: props.busy,
                            onChange: (event: Event) => { room.value = (event.target as HTMLSelectElement).value; },
                        }, [h("option", { value: "" }, "仅插入图纸"),
                            ...props.rooms.map(({ id, name }) => h("option", { key: id, value: id }, name || "未命名房间"))])]) : null,
                    ]),
                    h("p", { role: "status" }, props.picking ? "在模型空间点取图块中心，按 Esc 取消。"
                        : props.roomAvailability || "以线稿中心为插入点，0° 时正面朝 CAD 的 +Y 方向。"),
                    h("button", { type: "submit", class: "cad-furniture-place-button", disabled: props.busy }, "在图中放置"),
                    room.value ? h("button", { type: "button", disabled: props.busy, onClick: () => emit("viewRoom", room.value) }, "查看房间家具与选品") : null,
                ]),
            ]);
        };
    },
});
