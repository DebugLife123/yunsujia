import { defineComponent, h, ref, type PropType } from "vue";
import type { RoomPoint } from "./room-location";
import type { CadControlPoint, CadFloorPlanRegistration } from "./cad-floor-plan-registration";

export type CadReferenceImage = Pick<CadFloorPlanRegistration, "floorPlanId" | "width" | "height"> & { name: string; url: string };
export type CadControlDraft = Partial<CadControlPoint>;

export const CadFloorPlanPanel = defineComponent({
    props: {
        image: { type: Object as PropType<CadReferenceImage>, required: true },
        points: { type: Array as PropType<CadControlDraft[]>, required: true },
        check: Object as PropType<{ projectedCheck: RoomPoint; errorPixels: number }>,
        issue: String,
        picking: Boolean,
        busy: Boolean,
        saved: Boolean,
    },
    emits: {
        pickCad: (_index: number) => true,
        pickImage: (_index: number, _point: RoomPoint) => true,
        cancelPick: () => true,
        clear: () => true,
        close: () => true,
    },
    setup(props, { emit }) {
        const selected = ref(0);
        const originalSize = ref(false);
        return () => {
            const { width, height, name, url } = props.image;
            const locked = props.picking || props.busy;
            const checkPoint = props.points[2]?.image;
            const projection = props.check?.projectedCheck;
            return h("aside", { class: "cad-registration", "aria-label": "户型图配准" }, [
                h("div", { class: "cad-registration-bar" }, [
                    h("strong", "户型图配准"),
                    h("button", { disabled: props.busy, onClick: () => emit("close") }, "关闭"),
                ]),
                h("p", "在 CAD 和户型图上各取两个对应的墙角，再取连线之外的第三个点核对误差。"),
                h("ol", { class: "cad-registration-points" }, Array.from({ length: 3 }, (_, index) => {
                    const point = props.points[index];
                    return h("li", { key: index }, [
                        h("button", {
                            disabled: locked, "aria-pressed": selected.value === index,
                            onClick: () => { selected.value = index; },
                        }, index === 2 ? "核对点 3" : `控制点 ${index + 1}`),
                        h("button", {
                            disabled: locked,
                            title: point?.cad ? `CAD 坐标 ${point.cad.x}, ${point.cad.y}` : undefined,
                            onClick: () => { selected.value = index; emit("pickCad", index); },
                        }, point?.cad ? "重取 CAD 点" : "在 CAD 取点"),
                        h("span", point?.image ? "户型图已取点" : "户型图待取点"),
                    ]);
                })),
                h("p", { role: "status" }, props.picking ? `请在模型空间取点 ${selected.value + 1}，按 Esc 取消。`
                    : props.issue || (props.check
                        ? `核对点偏差 ${props.check.errorPixels.toFixed(1)} 原图像素。${props.saved ? "配准已保存。" : "核对后点击顶部的「保存到项目」。"}`
                        : `点击下方户型图，设置点 ${selected.value + 1} 的对应位置。`)),
                h("div", { class: "cad-registration-bar" }, [
                    h("span", { title: name }, name),
                    h("button", { disabled: locked, onClick: () => { originalSize.value = !originalSize.value; } }, originalSize.value ? "适应宽度" : "原图大小"),
                    props.picking
                        ? h("button", { onClick: () => emit("cancelPick") }, "取消取点")
                        : h("button", { disabled: props.busy || !props.points.some(({ cad, image }) => cad || image), onClick: () => emit("clear") }, "清除配准"),
                ]),
                h("div", { class: "cad-registration-scroll" }, [
                    h("div", {
                        class: "cad-registration-image",
                        style: { width: originalSize.value ? `${width}px` : "100%", cursor: locked ? undefined : "crosshair" },
                        onClick(event: MouseEvent) {
                            if (locked) return;
                            const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                            if (!rect.width || !rect.height) return;
                            emit("pickImage", selected.value, { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
                        },
                    }, [
                        h("img", { src: url, alt: name, width, height, draggable: false }),
                        projection && checkPoint ? h("svg", { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" }, [
                            h("line", {
                                x1: checkPoint.x * width, y1: checkPoint.y * height, x2: projection.x * width, y2: projection.y * height,
                                stroke: "var(--cad-check)", "stroke-width": 2, "vector-effect": "non-scaling-stroke",
                            }),
                        ]) : null,
                        ...props.points.map(({ image }, index) => image && h("span", {
                            class: "cad-registration-marker", key: index, style: { left: `${image.x * 100}%`, top: `${image.y * 100}%` },
                        }, String(index + 1))),
                        projection ? h("span", {
                            class: "cad-registration-marker cad-registration-projection",
                            title: "第 3 点的 CAD 投影", style: { left: `${projection.x * 100}%`, top: `${projection.y * 100}%` },
                        }, "+") : null,
                    ]),
                ]),
            ]);
        };
    },
});
