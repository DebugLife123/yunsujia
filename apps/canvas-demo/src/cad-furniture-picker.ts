import type { CanvasFurnitureCatalog } from "@infinite-canvas/core/furniture-catalog";
import { computed, defineComponent, h, onMounted, onUnmounted, ref, shallowRef, type PropType } from "vue";
import { furnitureCategory, furnitureDimensions, searchFurnitureCatalog, type FurnitureCatalogItem } from "./furniture-catalog";

export const CadFurniturePicker = defineComponent({
    props: {
        catalog: { type: Object as PropType<CanvasFurnitureCatalog>, required: true },
        title: { type: String, required: true },
        catalogId: String,
        busy: Boolean,
    },
    emits: { select: (_item: FurnitureCatalogItem) => true, close: () => true },
    setup(props, { emit }) {
        const items = shallowRef<FurnitureCatalogItem[]>([]);
        const query = ref("");
        const error = ref("");
        const loading = ref(true);
        const controller = new AbortController();
        const matches = computed(() => searchFurnitureCatalog(items.value, { query: query.value }));

        async function load() {
            loading.value = true;
            error.value = "";
            try {
                items.value = await props.catalog.list(controller.signal);
            } catch (cause) {
                if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : "家具库读取失败。";
            } finally {
                loading.value = false;
            }
        }

        onMounted(load);
        onUnmounted(() => controller.abort());

        return () => h("section", { class: "cad-furniture-picker", "aria-label": `为 ${props.title} 选择商品` }, [
            h("div", { class: "cad-registration-bar" }, [
                h("strong", `${props.title} · 商品外观`),
                h("button", { disabled: props.busy, onClick: () => emit("close") }, "关闭"),
            ]),
            h("div", { class: "cad-room-link-toolbar" }, [h("input", {
                type: "search", value: query.value, disabled: props.busy, "aria-label": "搜索家具商品", placeholder: "按货号、名称或类别搜索",
                onInput: (event: Event) => { query.value = (event.target as HTMLInputElement).value; },
            })]),
            loading.value ? h("p", { role: "status" }, "正在读取家具库…")
                : error.value ? h("div", [h("p", { role: "alert" }, error.value), h("button", { onClick: load }, "重试")])
                    : matches.value.items.length ? h("p", { role: "status" }, matches.value.truncated ? `显示前 ${matches.value.items.length} 件，可用关键词缩小范围。` : `${matches.value.items.length} 件商品`)
                        : h("p", { role: "status" }, "没有匹配的商品。"),
            h("ul", { class: "cad-registration-points" }, matches.value.items.map((item) => h("li", { key: item.id, class: "cad-furniture-option" }, [
                h("img", { src: item.imageUrl, alt: "", loading: "lazy", class: "cad-furniture-thumbnail" }),
                h("div", [
                    h("strong", { title: `${item.name} · ${item.id}` }, `${item.name} · ${item.id}`),
                    h("small", [furnitureCategory(item), item.variant, furnitureDimensions(item)].filter(Boolean).join(" · ")),
                ]),
                h("button", { disabled: props.busy || item.id === props.catalogId, onClick: () => emit("select", item) },
                    item.id === props.catalogId ? "已绑定" : "绑定"),
            ]))),
        ]);
    },
});
