// Available only in local development. The backend session API has its own default-off switch.
export const studioPreviewEnabled =
  import.meta.env.DEV &&
  import.meta.env.VITE_AI_STUDIO_UI_PREVIEW === '1' &&
  ['127.0.0.1', 'localhost'].includes(window.location.hostname) &&
  window.location.port === '5173';

export function studioBusinessEnabled() {
  try {
    const raw = window.sessionStorage.getItem('decoration-auth-session');
    const session = raw ? JSON.parse(raw) as { user?: { accountType?: string } } : null;
    return session?.user?.accountType === 'personal';
  } catch {
    return false;
  }
}

export function studioAvailable() {
  return studioPreviewEnabled || studioBusinessEnabled();
}
