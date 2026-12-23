declare module "mammoth" {
    export function extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<{ value: string }>;
}

declare module "pdfjs-dist/legacy/build/pdf.mjs" {
    export const GlobalWorkerOptions: { workerSrc: string };
    export function getDocument(input: { data: ArrayBuffer }): { promise: Promise<{ numPages: number; getPage(pageNumber: number): Promise<{ getTextContent(): Promise<{ items: Array<{ str?: string }> }>; getViewport(input: { scale: number }): { width: number; height: number }; render(input: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): { promise: Promise<void> } }> }> };
}

declare module "pdfjs-dist/legacy/build/pdf.worker.mjs?url" {
    const workerUrl: string;
    export default workerUrl;
}
