import { request } from '../services/designerPlans';

function decode(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('无法读取编辑图片。'));
    im.src = src;
  });
}
// Do not trust provider inpainting to leave unselected pixels unchanged.
export async function generateLocalEdit(
  base: string,
  mask: string | undefined,
  instruction: string,
  project: { id: string; revision: string },
  image: string,
  lassoOnly = false,
) {
  if (!mask) throw new Error('请先圈选或涂抹需要修改的区域。');
  const result: { imageUrl: string; model: string } = await request(`/${project.id}/edit-preview`, {
    revision: project.revision, image, mask, instruction,
  });
  const [original, selection, edited] = await Promise.all([
    decode(base),
    decode(mask),
    decode(result.imageUrl),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = original.naturalWidth;
  canvas.height = original.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器无法合成修改区域。');
  if (edited.naturalWidth * canvas.height !== edited.naturalHeight * canvas.width)
    throw new Error('修改结果画幅与原图不符，原图未变更。');
  // Feather inside a filled lasso. Keep the original mask as the lower bound
  // of protection so no candidate pixels can leak outside the user's selection.
  let protection: CanvasImageSource = selection;
  if (lassoOnly) {
    const edge = document.createElement('canvas');
    edge.width = canvas.width;
    edge.height = canvas.height;
    const edgeCtx = edge.getContext('2d');
    if (edgeCtx && 'filter' in edgeCtx) {
      const radius = Math.max(1, Math.min(8, Math.min(edge.width, edge.height) / 160));
      edgeCtx.filter = `blur(${radius}px)`;
      edgeCtx.drawImage(selection, 0, 0);
      edgeCtx.filter = 'none';
      edgeCtx.drawImage(selection, 0, 0);
      protection = edge;
    }
  }
  ctx.drawImage(original, 0, 0);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(protection, 0, 0);
  ctx.globalCompositeOperation = 'destination-over';
  ctx.drawImage(edited, 0, 0, canvas.width, canvas.height);
  return { ...result, imageUrl: canvas.toDataURL('image/png') };
}
