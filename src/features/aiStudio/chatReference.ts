const storedImagePath = /^\/api\/v1\/ai-studio\/templates\/images\/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const readError = '读取对话参考图片失败，请重新上传图片或重新选择模板后重试。';

export async function readAiStudioChatImage(imageUrl: string, pageOrigin: string, apiBaseUrl: string): Promise<string> {
  // The backend validates inline data and reads stored assets directly, so model
  // providers never need access to our private/local application origin.
  if (imageUrl.startsWith('data:')) return imageUrl;
  if (!imageUrl.trim()) throw new Error(readError);
  const url = new URL(imageUrl, pageOrigin);
  const apiOrigin = new URL(apiBaseUrl || pageOrigin, pageOrigin).origin;
  if (storedImagePath.test(url.pathname) && (imageUrl.startsWith('/api/') || url.origin === apiOrigin)) {
    return url.pathname;
  }
  // Bundled/legacy template images and browser-local blobs must be inlined.
  const response = await fetch(url, { headers: { Accept: imageTypes.join(', ') } })
    .catch(() => { throw new Error(readError); });
  if (!response.ok) throw new Error(readError);
  const image = await response.blob();
  if (!imageTypes.includes(image.type) || !image.size || image.size > 10 * 1024 * 1024) {
    throw new Error('对话参考图必须是 PNG、JPG 或 WebP，且不超过 10 MB。');
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error(readError));
    reader.onerror = () => reject(new Error(readError));
    reader.readAsDataURL(image);
  });
}
