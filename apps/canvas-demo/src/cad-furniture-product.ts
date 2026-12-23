import type { CanvasFurnitureCatalog, CanvasFurnitureCatalogItem } from "@infinite-canvas/core/furniture-catalog";
import type { CadRoomLink } from "./cad-room-links";

export type CadFurnitureProduct = { catalogId: string; name: string; variant: string; imageDataUrl: string };

export function cadFurnitureProductMime(dataUrl: string) {
    return /^data:(image\/(?:jpeg|png|webp));base64,[A-Za-z0-9+/]/.exec(dataUrl)?.[1];
}

export function isCadFurnitureProduct(value: unknown): value is CadFurnitureProduct {
    const product = value as CadFurnitureProduct | undefined;
    return Boolean(product && typeof product.catalogId === "string" && product.catalogId.trim()
        && typeof product.name === "string" && product.name.trim() && typeof product.variant === "string"
        && typeof product.imageDataUrl === "string" && cadFurnitureProductMime(product.imageDataUrl));
}

export function cadFurnitureReferenceId(catalogId: string) {
    return `cad-product-${catalogId}`;
}

export function cadFurnitureProductIds(links?: CadRoomLink[]) {
    return new Set(links?.flatMap((link) => link.role === "furniture" && link.catalogId ? [link.catalogId] : []));
}

export async function readCadFurnitureProduct(item: CanvasFurnitureCatalogItem, catalog: CanvasFurnitureCatalog): Promise<CadFurnitureProduct> {
    const blob = await catalog.readImage(item);
    const image = await createImageBitmap(blob).catch(() => { throw new Error("无法打开家具商品图，请检查家具库图片。"); });
    image.close();
    const imageDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error("无法读取家具商品图。"));
        reader.readAsDataURL(blob);
    });
    const product = { catalogId: item.id, name: item.name, variant: item.variant, imageDataUrl };
    if (!isCadFurnitureProduct(product)) throw new Error("家具商品图需要使用 JPEG、PNG 或 WebP。");
    return product;
}
