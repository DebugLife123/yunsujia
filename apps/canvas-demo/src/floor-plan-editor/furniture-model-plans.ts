import { databaseName } from "../hosted";
import localforage from "localforage";
import type { PlanFurniture } from "./layout";

type ModelPlan = Pick<PlanFurniture, "symbol" | "widthMm" | "depthMm" | "insertionPoint">
    & { cadPaths: NonNullable<PlanFurniture["cadPaths"]> };

const store = localforage.createInstance({ name: databaseName, storeName: "furniture-model-plans" });

export function readFurnitureModelPlan(catalogId: string) {
    return store.getItem<ModelPlan>(catalogId);
}

export async function saveFurnitureModelPlan(furniture: PlanFurniture) {
    const { product, symbol, widthMm, depthMm, cadPaths, insertionPoint } = furniture;
    if (!product || !cadPaths?.length || ![widthMm, depthMm].every((size) => Number.isFinite(size) && size > 0)) {
        throw new Error("请先绑定商品，并校准线稿的宽度和深度。");
    }
    await store.setItem<ModelPlan>(product.catalogId, { symbol, widthMm, depthMm, cadPaths, insertionPoint });
}
