import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import type { Plugin } from "vite";
import { draftingLayerIds, draftingLayers, draftingLineweights, paperInsets, paperScales, paperSize, type PaperSettings } from "../src/floor-plan-editor/drafting-style";

const run = promisify(execFile);
const allowedLineweights = new Set(draftingLineweights.map((weight) => Math.round(weight * 100)));
const cadSourceTypes = new Set(["LINE", "ARC", "CIRCLE", "ELLIPSE", "LWPOLYLINE", "POLYLINE", "INSERT"]);
const isCadHandle = (handle: unknown): handle is string => typeof handle === "string" && /^[A-F0-9]+$/.test(handle);
const isCadIndex = (index: unknown) => typeof index === "number" && Number.isSafeInteger(index) && index >= 0;

function cadReplacements(value: unknown, hasOriginal: boolean) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || (value.length && !hasOriginal)) throw new Error("CAD 源图元记录与底图不匹配。");
    return value.map((source) => {
        const { handle, type, edge, cell, within } = source ?? {};
        const validPath = within === undefined || (type !== "INSERT" && Array.isArray(within) && within.length > 0
            && within.every((step) => step && isCadHandle(step.handle) && (step.cell === undefined || isCadIndex(step.cell))));
        if (!isCadHandle(handle) || !cadSourceTypes.has(type) || !validPath
            || (edge !== undefined && (!(type === "LWPOLYLINE" || type === "POLYLINE") || !isCadIndex(edge)))
            || (cell !== undefined && (type !== "INSERT" || !isCadIndex(cell)))) {
            throw new Error("CAD 源图元记录无效。");
        }
        const path = Array.isArray(within) ? within.map(({ handle, cell }) => ({ handle, cell })) : undefined;
        return { handle, type, edge, cell, within: path };
    });
}

async function readBody(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > 64 * 1024 * 1024) throw new Error("CAD 转换请求超过 64 MB。");
        chunks.push(buffer);
    }
    return Buffer.concat(chunks);
}

export function createCadConversionGateway(config: { converter: string; python: string; mergeScript: string }): Plugin {
    const install = (server: { middlewares: { use: (path: string, handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void } }) => {
        server.middlewares.use("/api/cad/convert", async (req, res, next) => {
            if (req.method !== "POST") return next();
            const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
            const host = req.headers.host ?? "";
            const trustedHost = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host);
            const origin = req.headers.origin;
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            if (!local || !trustedHost || (origin && origin !== `http://${host}` && origin !== `https://${host}`)) {
                res.writeHead(403).end("CAD 转换入口仅供本机画布使用。");
                return;
            }
            const destination = new URL(req.url ?? "/", "http://localhost").searchParams.get("to");
            if (destination !== "dxf" && destination !== "dwg") { res.writeHead(400).end("请选择转换为 DXF 或 DWG。"); return; }
            if (!config.converter) { res.writeHead(503).end("DWG 转换服务未配置。请配置 ODA_FILE_CONVERTER。"); return; }
            const controller = new AbortController();
            const abort = () => { if (!res.writableEnded) controller.abort(); };
            res.once("close", abort);
            const workspaceRoot = resolve(tmpdir());
            let workspace: string | undefined;
            try {
                const body = await readBody(req);
                controller.signal.throwIfAborted();
                workspace = await mkdtemp(join(workspaceRoot, "canvas-cad-"));
                const input = join(workspace, "input"), output = join(workspace, "output");
                await Promise.all([mkdir(input), mkdir(output)]);
                const options = { windowsHide: true, signal: controller.signal };
                const sourceType = destination === "dxf" ? "dwg" : "dxf";
                const inputFile = join(input, `plan.${sourceType}`);
                if (destination === "dxf") {
                    if (!/^AC10\d\d/.test(body.subarray(0, 6).toString("ascii"))) throw new Error("文件缺少有效的 DWG 文件头。");
                    await writeFile(inputFile, body);
                } else if (req.headers["content-type"] === "application/dxf") {
                    await writeFile(inputFile, body);
                } else {
                    const payload = JSON.parse(body.toString("utf8")) as {
                        overlay?: unknown; original?: unknown; lineweights?: Record<string, unknown>;
                        modelUnitsPerMm?: unknown; paper?: Partial<PaperSettings>; sources?: unknown;
                    };
                    if (typeof payload.overlay !== "string" || !payload.overlay.trim()) throw new Error("没有可导出的 DXF 图元。");
                    const overlay = join(workspace, "layout.dxf");
                    await writeFile(overlay, payload.overlay);
                    const source = join(workspace, "original.dxf");
                    const original = typeof payload.original === "string" && payload.original ? payload.original : undefined;
                    if (original) await writeFile(source, Buffer.from(original, "base64"));
                    const replacements = cadReplacements(payload.sources, Boolean(original));
                    const lineweights: Record<string, number> = {};
                    for (const { cadName } of draftingLayerIds.map((layer) => draftingLayers[layer])) {
                        const value = payload.lineweights?.[cadName];
                        if (typeof value === "number" && allowedLineweights.has(value)) lineweights[cadName] = value;
                    }
                    let paper;
                    if (payload.paper !== undefined) {
                        const { format, orientation, scale } = payload.paper;
                        const modelUnitsPerMm = payload.modelUnitsPerMm;
                        if ((format !== "A4" && format !== "A3") || (orientation !== "portrait" && orientation !== "landscape")
                            || !scale || !paperScales.includes(scale) || typeof modelUnitsPerMm !== "number"
                            || !Number.isFinite(modelUnitsPerMm) || modelUnitsPerMm <= 0) throw new Error("纸幅、出图比例或图纸单位无效。");
                        const size = paperSize({ format, orientation, scale });
                        if (!Number.isFinite(Math.max(...size) * scale * modelUnitsPerMm)) throw new Error("图纸单位超出可出图范围。");
                        paper = { format, scale, modelUnitsPerMm, size, ...paperInsets };
                    }
                    const settings = join(workspace, "layout-settings.json");
                    await writeFile(settings, JSON.stringify({ lineweights, paper, replacements }));
                    await run(config.python, [config.mergeScript, original ? source : "-", overlay, inputFile, settings], options);
                }
                await run(config.converter, [input, output, "ACAD2018", destination.toUpperCase(), "0", "1", `*.${sourceType}`], options);
                const data = await readFile(join(output, `plan.${destination}`));
                if (!data.length) throw new Error("CAD 转换器未生成文件。");
                res.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" }).end(data);
            } catch (cause) {
                if (controller.signal.aborted) return;
                const reason = cause as NodeJS.ErrnoException & { stderr?: string };
                const error = reason.code === "ENOENT"
                    ? "找不到 CAD 转换程序、Python 或转换结果，请检查本地配置与原始图纸。"
                    : reason.stderr?.includes("CANVAS_PAPER_TOO_SMALL") ? "该比例下图纸放不进所选纸幅，请选更大纸幅或更大的比例分母。"
                    : reason.stderr?.includes("CANVAS_PAPER_EMPTY") ? "没有可排入图纸的有效平面图元。"
                    : reason.stderr?.includes("CANVAS_SOURCE_MISMATCH") ? "有源图元已无法匹配到原 CAD 底图，请检查项目所用的图纸。"
                    : reason.stderr?.includes("No module named 'ezdxf'") ? "导出 DWG 需要 Python 的 ezdxf 依赖。"
                        : reason.stderr ? "转换器无法读取或保存此图纸。" : reason.message;
                res.writeHead(422, { "Content-Type": "text/plain; charset=utf-8" }).end(error || "CAD 转换失败。");
            } finally {
                res.removeListener("close", abort);
                const folder = workspace && relative(workspaceRoot, workspace);
                if (workspace && folder?.startsWith("canvas-cad-") && !folder.includes(sep)) {
                    await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
                }
            }
        });
    };
    return { name: "canvas-cad-conversion", configureServer: install, configurePreviewServer: install };
}
