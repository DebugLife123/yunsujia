import { canvasFetch } from "./hosted";
export async function convertDwgToDxf(source: Blob | ArrayBuffer, signal?: AbortSignal) {
    const response = await canvasFetch("/api/cad/convert?to=dxf", { method: "POST", body: source, signal });
    if (!response.ok) {
        const detail = await response.text();
        throw new Error(detail || "DWG 转换失败。");
    }
    return response.arrayBuffer();
}
