import { canvasFetch } from "./hosted";
import type { CanvasFurnitureCatalog, CanvasFurnitureCatalogItem } from "@infinite-canvas/core/furniture-catalog";
import { furnitureGroup } from "@infinite-canvas/core/furniture-catalog";
export { FURNITURE_SEARCH_RESULT_LIMIT, furnitureCategory, furnitureDimensions, furnitureGroupLabels, furnitureGroups, furnitureImageUrl, searchFurnitureCatalog } from "@infinite-canvas/core/furniture-catalog";

export type FurnitureCatalogItem = CanvasFurnitureCatalogItem;

type LocalFurnitureIndexItem = Omit<FurnitureCatalogItem, "imageUrl" | "widthM" | "depthM" | "heightM" | "diameterM" | "colorCodes" | "styleTags" | "materialTags" | "colorTags" | "roomTags" | "functionTags" | "searchAliases" | "visualDescription"> & {
    colors?: string;
    colorCodes?: string;
    style_tags?: string[];
    material_tags?: string[];
    color_tags?: string[];
    room_tags?: string[];
    function_tags?: string[];
    search_aliases?: string[];
    visual_description?: string;
    width_m?: number;
    depth_m?: number;
    height_m?: number;
    diameter_m?: number;
    image_rel: string;
};

function localImageUrl(imageRel: string) {
    return `/api/furniture/images/${imageRel.split("/").map(encodeURIComponent).join("/")}`;
}

function fromLocalIndex(item: LocalFurnitureIndexItem): FurnitureCatalogItem {
    return {
        id: item.id,
        name: item.name,
        type: item.type,
        group: furnitureGroup(item),
        variant: item.variant,
        ...((item.colorCodes || item.colors) ? { colorCodes: item.colorCodes || item.colors } : {}),
        ...(item.style_tags?.length ? { styleTags: item.style_tags } : {}),
        ...(item.material_tags?.length ? { materialTags: item.material_tags } : {}),
        ...(item.color_tags?.length ? { colorTags: item.color_tags } : (item.colorCodes || item.colors) ? { colorTags: (item.colorCodes || item.colors)!.split(/[,，、;；|]/).map((value) => value.trim()).filter(Boolean) } : {}),
        ...(item.room_tags?.length ? { roomTags: item.room_tags } : {}),
        ...(item.function_tags?.length ? { functionTags: item.function_tags } : {}),
        ...(item.search_aliases?.length ? { searchAliases: item.search_aliases } : {}),
        ...(item.visual_description ? { visualDescription: item.visual_description } : {}),
        ...(item.productUrl ? { productUrl: item.productUrl } : {}),
        ...(item.width_m ? { widthM: item.width_m } : {}),
        ...(item.depth_m ? { depthM: item.depth_m } : {}),
        ...(item.height_m ? { heightM: item.height_m } : {}),
        ...(item.diameter_m ? { diameterM: item.diameter_m } : {}),
        ...(item.shape ? { shape: item.shape } : {}),
        imageUrl: localImageUrl(item.image_rel),
    };
}

export function createLocalFurnitureCatalog(): CanvasFurnitureCatalog {
    let items: FurnitureCatalogItem[] | undefined;
    let pending: Promise<FurnitureCatalogItem[]> | undefined;
    return {
        async list(signal) {
            signal?.throwIfAborted();
            if (items) return items;
            pending ||= canvasFetch("/api/furniture/catalog").then(async (response) => {
                const result = await response.json() as { items?: LocalFurnitureIndexItem[]; error?: string };
                if (!response.ok || !Array.isArray(result.items)) throw new Error(result.error || "家具素材库暂时不可用。");
                return result.items.map(fromLocalIndex);
            }).then((result) => { items = result; return result; }).finally(() => { pending = undefined; });
            const result = await pending;
            signal?.throwIfAborted();
            return result;
        },
        async readImage(item, signal) {
            const response = await fetch(item.imageUrl, { signal });
            if (!response.ok) throw new Error(`家具图片读取失败：${item.name}`);
            return response.blob();
        },
    };
}
