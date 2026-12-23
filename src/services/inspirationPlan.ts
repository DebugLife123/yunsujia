import { compressImageFile } from './showcases';
import { createId } from '../utils/id';

export type PlanImageMeta = { sourceWidth: number; sourceHeight: number; sentWidth: number; sentHeight: number; sourceBytes: number };

export function readImage(file: File) { return new Promise<{ data: string; meta: PlanImageMeta }>((resolve, reject) => {
  if (file.size > 24 * 1024 * 1024) return reject(new Error('图纸超过 24 MB，请压缩后重新选择。'));
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return reject(new Error('请上传 PNG、JPG 或 WEBP 户型图片；CAD/PDF 需先导出为图片。'));
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('图片读取失败，请重新选择。'));
  reader.onload = () => {
    const image = new Image();
    image.onerror = () => reject(new Error('图片无法解码，请另存为 PNG 或 JPG 后重试。'));
    image.onload = () => {
      const scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      if (!context) return reject(new Error('图片处理失败，请重新选择户型图。'));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve({ data: canvas.toDataURL('image/jpeg', 0.92), meta: { sourceWidth: image.naturalWidth, sourceHeight: image.naturalHeight, sentWidth: canvas.width, sentHeight: canvas.height, sourceBytes: file.size } });
    };
    image.src = String(reader.result);
  };
  reader.readAsDataURL(file);
}); }

type PreparedPlan = Awaited<ReturnType<typeof readImage>> & { name: string; bytes: number; styleReferenceImage?: string };
let pending: { token: string; plan: PreparedPlan } | undefined;

export async function prepareInspirationPlan(file: File, referenceUrl?: string) {
  const image = await readImage(file);
  let styleReferenceImage: string | undefined;
  if (referenceUrl) {
    const response = await fetch(referenceUrl);
    if (!response.ok) throw new Error('灵感参考图读取失败，请稍后重试。');
    const reference = await response.blob();
    styleReferenceImage = await compressImageFile(new File([reference], 'reference', { type: reference.type }));
  }
  const token = createId();
  pending = { token, plan: { ...image, styleReferenceImage, name: file.name, bytes: file.size } };
  return token;
}

// A refresh, back navigation or StrictMode replay must never start a second paid task.
export function takeInspirationPlan(token: string | null) {
  if (!pending || pending.token !== token) return undefined;
  const plan = pending.plan;
  pending = undefined;
  return plan;
}
