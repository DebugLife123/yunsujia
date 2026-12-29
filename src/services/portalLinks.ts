export type AppSurface = 'all' | 'user' | 'admin' | 'reseller';

export const appSurface = ((import.meta.env.VITE_APP_SURFACE as string | undefined)?.trim() || 'all') as AppSurface;

const destinations = {
  user: {
    path: '/login',
    origin: (import.meta.env.VITE_USER_ORIGIN as string | undefined)?.trim(),
  },
  reseller: {
    path: '/reseller/login',
    origin: (import.meta.env.VITE_RESELLER_ORIGIN as string | undefined)?.trim(),
  },
};

export function portalLoginUrl(target: keyof typeof destinations) {
  const { path, origin } = destinations[target];
  if (appSurface === 'all' || appSurface === target) return path;
  if (origin) {
    const configured = new URL(origin);
    if (configured.protocol !== 'http:' && configured.protocol !== 'https:') throw new Error('登录地址必须为 HTTP 或 HTTPS');
    return configured.origin + path;
  }
  const fallback = new URL(window.location.origin);
  if (target === 'user' && fallback.hostname.startsWith('reseller.')) {
    fallback.hostname = `www.${fallback.hostname.slice('reseller.'.length)}`;
  }
  return fallback.origin + path;
}
