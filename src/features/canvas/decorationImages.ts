import { createCanvasHttpImageGeneration } from '@infinite-canvas/core/http-image-generation';
import type { CanvasImageGeneration } from '@infinite-canvas/core/image-generation';

// The decoration gateway supports one source photo and, for a local edit, one PNG mask.
export function createDecorationCanvasImages(headers: () => Record<string, string>, requestFetch?: typeof fetch): CanvasImageGeneration {
  const gateway = createCanvasHttpImageGeneration({ headers, fetch: requestFetch });
  return {
    async execute(request, signal) {
      signal.throwIfAborted();
      if (!request.references.length) throw new Error('请先添加一张空间图片作为生成依据。');
      if (request.references.length > 1) throw new Error('当前家装网关仅支持一张原图，请移除其他参考图后重试。');
      if (request.mask && request.operation !== 'edit') throw new Error('蒙版仅适用于局部编辑。');
      // Unmasked edits (e.g. changing the camera angle) use the existing photo route.
      return gateway.execute(request.operation === 'edit' && !request.mask ? { ...request, operation: 'generate' } : request, signal);
    },
  };
}
