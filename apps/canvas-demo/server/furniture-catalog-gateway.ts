import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

type FurnitureCatalogEntry = {
    id: string;
    name: string;
    type: string;
    group: string;
    variant: string;
    colorCodes?: string;
    style_tags?: string[];
    material_tags?: string[];
    color_tags?: string[];
    room_tags?: string[];
    function_tags?: string[];
    search_aliases?: string[];
    visual_description?: string;
    productUrl?: string;
    width_m?: number;
    depth_m?: number;
    height_m?: number;
    diameter_m?: number;
    shape?: string;
    image_rel: string;
};

function sendJson(res: ServerResponse, status: number, body: unknown) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
}

function numeric(value: unknown) {
    const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function stringList(value: unknown) {
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((item) => item.trim());
    if (typeof value === "string") return value.split(/[,，、;；|]/).map((item) => item.trim()).filter(Boolean);
    return [];
}

function resolveCatalogPath(root: string, relativePath: string) {
    const path = resolve(root, relativePath);
    return path === root || path.startsWith(`${root}${sep}`) ? path : undefined;
}

export function createFurnitureCatalogGateway(assetDirectory: string): Plugin {
    const root = assetDirectory ? resolve(assetDirectory) : "";
    let catalog: Promise<FurnitureCatalogEntry[]> | undefined;
    const install = (server: { middlewares: { use: (handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) => {
        server.middlewares.use(async (req, res, next) => {
            const pathname = new URL(req.url || "/", "http://localhost").pathname;
            if (req.method !== "GET" || !pathname.startsWith("/api/furniture/")) return next();
            if (!root) return sendJson(res, 503, { error: "未配置 FURNITURE_ASSET_DIR，请在画布模块本机环境中指定家具素材目录。" });
            try {
                if (pathname === "/api/furniture/catalog") {
                    catalog ||= readFile(resolve(root, "furniture_index_web.json"), "utf8").then((text) => {
                        const value: unknown = JSON.parse(text);
                        if (!Array.isArray(value)) throw new Error("家具索引格式无效。");
                        return value.flatMap((item): FurnitureCatalogEntry[] => {
                            if (!item || typeof item !== "object") return [];
                            const row = item as Record<string, unknown>;
                            if (typeof row.id !== "string" || typeof row.name !== "string" || typeof row.group !== "string" || typeof row.image_rel !== "string") return [];
                            const imagePath = resolveCatalogPath(root, row.image_rel);
                            if (!imagePath || ![".jpg", ".jpeg", ".png", ".webp"].includes(extname(imagePath).toLowerCase())) return [];
                            return [{
                                id: row.id,
                                name: row.name,
                                type: typeof row.type === "string" ? row.type : "家具",
                                group: row.group,
                                variant: typeof row.variant === "string" ? row.variant : "",
                                ...(stringList(row.colors).length ? { colorCodes: stringList(row.colors).join("、") } : {}),
                                ...(stringList(row.style_tags).length ? { style_tags: stringList(row.style_tags) } : {}),
                                ...(stringList(row.material_tags).length ? { material_tags: stringList(row.material_tags) } : {}),
                                ...(stringList(row.color_tags ?? row.colors).length ? { color_tags: stringList(row.color_tags ?? row.colors) } : {}),
                                ...(stringList(row.room_tags).length ? { room_tags: stringList(row.room_tags) } : {}),
                                ...(stringList(row.function_tags).length ? { function_tags: stringList(row.function_tags) } : {}),
                                ...(stringList(row.search_aliases).length ? { search_aliases: stringList(row.search_aliases) } : {}),
                                ...(typeof row.visual_description === "string" && row.visual_description.trim() ? { visual_description: row.visual_description.trim() } : {}),
                                ...(typeof row.product_url === "string" ? { productUrl: row.product_url } : {}),
                                ...(numeric(row.width_m) ? { width_m: numeric(row.width_m) } : {}),
                                ...(numeric(row.depth_m) ? { depth_m: numeric(row.depth_m) } : {}),
                                ...(numeric(row.height_m) ? { height_m: numeric(row.height_m) } : {}),
                                ...(numeric(row.diameter_m) ? { diameter_m: numeric(row.diameter_m) } : {}),
                                ...(typeof row.shape === "string" ? { shape: row.shape } : {}),
                                image_rel: row.image_rel,
                            }];
                        });
                    });
                    const items = await catalog;
                    res.setHeader("Cache-Control", "no-cache");
                    return sendJson(res, 200, { items });
                }
                const encodedPath = pathname.slice("/api/furniture/images/".length);
                const imagePath = resolveCatalogPath(root, decodeURIComponent(encodedPath));
                if (!imagePath || ![".jpg", ".jpeg", ".png", ".webp"].includes(extname(imagePath).toLowerCase())) return sendJson(res, 404, { error: "家具图片不存在。" });
                const image = await readFile(imagePath);
                const extension = extname(imagePath).toLowerCase();
                res.statusCode = 200;
                res.setHeader("Content-Type", extension === ".png" ? "image/png" : extension === ".webp" ? "image/webp" : "image/jpeg");
                res.setHeader("Cache-Control", "public, max-age=3600");
                res.end(image);
            } catch {
                catalog = undefined;
                sendJson(res, 503, { error: "家具素材目录读取失败，请检查本机目录和索引文件。" });
            }
        });
    };
    return { name: "canvas-furniture-catalog", configureServer: install, configurePreviewServer: install };
}
