import { apiUrl } from './apiBase';
import { currentAccessToken } from './authSession';

export async function uploadAiStudioReference(file: File): Promise<{ url: string; label: string }> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || !file.size || file.size > 10 * 1024 * 1024) {
    throw new Error('请选择不超过 10 MB 的 JPG、PNG 或 WebP 图片。');
  }
  const form = new FormData();
  form.set('file', file);
  const response = await fetch(apiUrl('/api/v1/ai-studio/images'), {
    method: 'POST', headers: { Authorization: `Bearer ${currentAccessToken()}` }, body: form,
  });
  const payload = await response.json() as { message?: string; data?: { url: string; fileName: string } };
  if (!response.ok || !payload.data?.url) throw new Error(payload.message || '参考图片上传失败。');
  return { url: apiUrl(payload.data.url), label: payload.data.fileName };
}
