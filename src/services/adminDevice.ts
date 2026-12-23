const hint = 'jyz-admin-device';
export function hasRememberedDevice() { return localStorage.getItem(hint) === '1'; }
export function deviceRequest(action: 'remember' | 'restore' | 'forget', token?: string, signal?: AbortSignal) {
  return fetch(`/api/admin-device/${action}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal, keepalive: action === 'forget', headers: { 'X-Admin-Device': '1', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
}
export async function rememberDevice(token: string) {
  if (!(await deviceRequest('remember', token)).ok) throw new Error('未能记住此设备，请重试或取消勾选后登录。');
  localStorage.setItem(hint, '1');
}
export function forgetDevice() {
  if (!hasRememberedDevice()) return;
  localStorage.removeItem(hint);
  void deviceRequest('forget').catch(() => {});
}
